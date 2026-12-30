// Exercise the installed native allocator and stage closure, never synthetic
// production receipts. Hold both first turns until both real worktrees exist.
import assert from 'node:assert/strict';
import {chmodSync,existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {nativeRunsRoot} from '../../../config/paths.mjs';
import {setTimeout as wait} from 'node:timers/promises';
import {digest} from '../../../workflows/gates.mjs';
import {runManagedRpc} from './managed-rpc.mjs';
import {inspect} from './status-check.mjs';

const tasks = ['alpha','beta'].map(id=>({id,criterion:`Edit and extend ${id}.`,dependsOn:[],files:[`${id}.txt`,`${id}-new.txt`]}));
const manifest = 'milestones/example.json', report = 'milestones/example.report.json';
const text = JSON.stringify({version:1,id:'example',tasks},null,2)+'\n';
const parallel = {message:'/pi-milestone example --parallel alpha,beta',scope:['alpha,beta',digest(text),report,
  ...tasks.flatMap(item=>[item.criterion,...item.files])]};
const read = path=>readFileSync(path,'utf8');
const json = path=>JSON.parse(read(path));
const blocked = /^(?:Parallel|Managed) milestone blocked:/;

export function parallelChecks({pi,extension,env,project,agent,git,run,fingerprint}) {
  const files = ['.gitignore',manifest,...tasks.map(task=>task.files[0])];
  function prepare(cwd=project) {
    mkdirSync(join(cwd,'milestones'));
    for (const [path,data] of [[manifest,text],['.gitignore',`/${report}\n`],['fixture.test.mjs',
      `import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,readFileSync} from 'node:fs';
test('requires both lanes',()=>{
  for (const task of ${JSON.stringify(tasks)}) for (const file of task.files) assert.equal(readFileSync(file,'utf8'),file+' done\\n');
  appendFileSync(process.env.WORKFLOW_SMOKE_TEST_LOG,'combined\\n');
});\n`],...tasks.map(task=>[task.files[0],'before\n'])]) {
      writeFileSync(join(cwd,path),data,{flag:'wx'});
      chmodSync(join(cwd,path),0o644);
    }
  }
  const results = ()=>existsSync(env.WORKFLOW_SMOKE_TEST_LOG) ? read(env.WORKFLOW_SMOKE_TEST_LOG) : '';
  const active = cwd=>join(agent,'pi-setup','implementation',digest(cwd),'active');
  const trees = cwd=>join(dirname(cwd),'worktrees',basename(cwd));
  const artifacts = nativeRunsRoot(env.TMPDIR);
  let attempt;
  async function reply({task,revision,inventory,turn,toolResults,call}) {
    const {cwd,start,arrived,both,kind} = attempt;
    attempt.claim ??= read(active(cwd));
    assert.equal(read(active(cwd)),attempt.claim);
    assert(!inventory.some(name=>name.startsWith('subagent') || name==='contact_supervisor'));
    assert(!existsSync(join(cwd,report)));
    if (revision) {
      assert(['success','verdict'].includes(kind));
      assert(!inventory.includes('write') && inventory.includes('watchdog_diff'));
      assert.match(task,/Host node --test: 1\/1 passed, no skips/);
      assert.equal(results(),attempt.priorTests+'combined\n');
      const current = fingerprint(cwd);
      assert.notEqual(current.revision,revision);
      assert(task.includes(current.revision));
      for (const lane of tasks) assert(task.includes(lane.criterion));
      assert.deepEqual(JSON.parse(task.split('\n').at(-1)).map(row=>row.path),tasks.flatMap(item=>item.files).sort());
      if (!turn) return call('write',{path:'reviewer-write.txt',content:'forbidden'});
      assert.equal(turn,1);
      assert.match(toolResults[0].content,/not found|unknown tool/i);
      return call('structured_output',{value:{revision,verdict:'approve',findings:'Both lanes meet the criteria.'}});
    }
    const matches = tasks.filter(lane=>task.includes(lane.criterion));
    assert.equal(matches.length,1);
    const [lane] = matches;
    assert(inventory.includes('write'));
    assert.deepEqual(fingerprint(cwd),start);
    if (!turn) {
      assert(!arrived.has(lane.id));
      arrived.add(lane.id);
      if (arrived.size===2) {
        const paths = readdirSync(trees(cwd));
        assert.equal(paths.length,2);
        for (const path of paths) assert.equal(run(git,['rev-parse','HEAD'],join(trees(cwd),path)).trim(),start.head);
        both.resolve();
      }
      const timer = new AbortController();
      try {
        await Promise.race([both.promise,wait(15000,null,{signal:timer.signal}).then(()=>assert.fail('No Worker overlap'))]);
      } finally { timer.abort(); }
    }
    assert(toolResults.every(result=>/wrote/i.test(result.content)));
    if (turn<2) {
      const path = kind==='wrong' && lane.id==='alpha' && turn===1 ? 'unowned.txt' : lane.files[turn];
      return call('write',{path,content:path+' done\n'});
    }
    assert.equal(turn,2);
    // While the other runner is still in its final provider call, replace
    // the captured patch for this fixture's first settled lane only.
    if (kind==='tamper' && lane.id==='beta') {
      const sibling = ()=>readdirSync(trees(cwd)).find(name=>existsSync(join(trees(cwd),name,'alpha-new.txt')));
      for (let n=0;n<200 && !sibling();n++) await wait(50);
      const first = sibling();
      assert(first);
      const id = /^pi-worktree-(.+)-s0-0$/.exec(first)[1];
      const dir = join(artifacts,id);
      // The artifact can be published with state 'pending' first. Wait for
      // observed closure before modifying the first child's captured patch.
      const proof = join(dir,'process-terminal.json');
      for (let n=0;n<300 && (!existsSync(proof) || json(proof).state==='pending');n++) await wait(50);
      assert.equal(json(proof).state,'observed');
      const path = join(dir,'worktree-diffs','step-0','task-0-worker.patch');
      assert(read(path).includes('alpha.txt done'));
      writeFileSync(path,read(path).replace('alpha.txt done','altered'));
      attempt.tampered = true;
    }
    return call('structured_output',{value:{status:'completed'}});
  }
  async function verify(provider) {
    const local = {pi,extension,env,project,provider,fingerprint};
    const start = fingerprint();
    if (process.umask()!==0o022) {
      await inspect(local,parallel.message,blocked);
      assert(!existsSync(trees(project)) && !provider.requestCount);
      console.log('Nonstandard umask refused without approval, worktrees, state or provider traffic.');
      return;
    }
    for (const bad of ['beta,alpha','alpha,alpha','alpha','alpha,beta --max-attempts 4']) {
      await inspect(local,parallel.message.replace('alpha,beta',bad),blocked);
    }
    const declined = await runManagedRpc({...local,parallel,approved:false,revision:start.revision,
      extension:join(import.meta.dirname,'planning-pages.ts')});
    assert.match(declined.terminal,blocked);
    assert.deepEqual(fingerprint(),start);
    assert(!existsSync(trees(project)) && !existsSync(dirname(active(project))) && !results() && !provider.requestCount);
    for (const kind of ['success','wrong','tamper','session','verdict']) {
      const cwd = kind==='success' ? project : join(dirname(project),kind);
      if (cwd!==project) {
        mkdirSync(cwd);
        run(git,['init','--quiet','--template='],cwd);
        prepare(cwd);
        run(git,['add','--','fixture.test.mjs',...files],cwd);
        run(git,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','Pair fixture'],cwd);
      }
      const target = {...local,project:cwd,fingerprint:()=>fingerprint(cwd)};
      const before = provider.verify().length;
      attempt = {cwd,kind,start:fingerprint(cwd),arrived:new Set(),both:Promise.withResolvers(),priorTests:results()};
      const fault = ['session','verdict'].includes(kind);
      const inject = fault ? {extension:join(import.meta.dirname,'parallel-conflict.ts'),env:{...env,WORKFLOW_SMOKE_CONFLICT:kind}} : {};
      const {terminal} = await runManagedRpc({...target,...inject,parallel,approved:true,revision:attempt.start.revision});
      if (fault) assert.equal(read(env.WORKFLOW_SMOKE_TEST_LOG+'.fault').trim().split('\n').at(-1),kind);
      const integrated = kind==='success' || kind==='verdict';
      assert.equal(provider.verify().length-before,integrated?8:6,terminal);
      assert.equal(attempt.arrived.size,2);
      assert.equal(results(),attempt.priorTests+'combined\n'.repeat(kind==='success'?2:integrated?1:0),terminal);
      const current = fingerprint(cwd);
      assert.equal(current.head,attempt.start.head);
      assert.equal(current.index,attempt.start.index);
      assert.equal(existsSync(active(cwd)),kind==='tamper' || fault);
      const dir = join(dirname(active(cwd)),`milestone-${digest('example')}`);
      if (kind==='success') {
        assert.match(terminal,/^Parallel milestone approved:/);
        assert(!existsSync(join(cwd,'reviewer-write.txt')));
        const value = json(join(cwd,report));
        assert.equal(value.version,2);
        assert.equal(value.mode,'parallel');
        assert.equal(value.integrated.revision,current.revision);
        const {lanes} = json(join(dir,'pair.json'));
        const outcome = json(join(dir,'outcome.json'));
        assert.equal(outcome.reportDigest,digest(read(join(cwd,report))));
        assert.equal(new Set([...lanes.map(lane=>lane.runId),outcome.reviewer]).size,3);
        for (const [i,{runId,patchDigest}] of lanes.entries()) {
          const native = join(artifacts,runId);
          assert.equal(json(join(native,'process-terminal.json')).state,'observed');
          const [group] = json(join(native,'handoff.json')).groups;
          assert.equal(group.baseCommit,start.head);
          assert.equal(group.children[0].workflowKey,`parallel-${i+1}`);
          assert.equal(group.cleanup.tasks[0].preserved,true);
          assert.equal(digest(read(group.children[0].patch.path)),patchDigest);
          assert.equal(value.tasks[tasks[i].id].patchDigest,patchDigest);
          const staged = run(git,['diff','--cached','--name-only'],group.cleanup.tasks[0].path);
          assert.deepEqual(staged.trim().split('\n'),[...tasks[i].files].sort());
        }
        await inspect(target,'/pi-status milestone example',/^Managed status:.*parallel milestone approved/is);
      } else {
        assert.match(terminal,/^Parallel milestone blocked:/);
        assert.doesNotMatch(terminal,/unowned|altered|\.txt|worktrees\//);
        if (integrated) assert.notEqual(current.revision,attempt.start.revision);
        else assert.deepEqual(current,attempt.start);
        assert(!existsSync(join(cwd,report)));
        if (kind==='wrong') assert.match(terminal,/Reason: out_of_scope/);
        if (kind==='tamper') assert(attempt.tampered);
        await inspect(target,'/pi-status milestone example',kind==='wrong' ? /parallel milestone blocked/i : /claimed/i);
      }
      await inspect(target,'/pi-resume example',blocked);
      await inspect(target,'/pi-milestone example alpha',blocked);
      await inspect(target,parallel.message,blocked);
    }
    console.log('Verified native overlap, retained staged worktrees, integrated checks and read-only review, single-use status and rejection of cross-scope edits, tampered patches, shared sessions and conflicting verdicts.');
  }
  return {files,prepare,reply,verify};
}
