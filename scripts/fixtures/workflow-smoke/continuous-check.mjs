// Real named workflows with a local provider. Two turns per child, 610
// reported tokens per turn. Parent notification usage must not enter the sum.
import assert from 'node:assert/strict';
import {chmodSync,existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {digest} from '../../../workflows/gates.mjs';
import {runManagedRpc} from './managed-rpc.mjs';
import {inspect} from './status-check.mjs';

const ids = ['first','second','third'];
const plan = {version:1,id:'example',tasks:ids.map((id,i)=>({
  id,criterion:`Fixture ${id} output.`,dependsOn:ids.slice(0,i),files:[`${id}.txt`]
}))};
const manifest = 'milestones/example.json';
const report = 'milestones/example.report.json';
const text = JSON.stringify(plan,null,2)+'\n';
const command = '/pi-milestone example --continuous first,second,third --max-attempts 5 --max-tokens 7320';

export function continuousChecks({pi,extension,env,project,agent,fingerprint,git,run}) {
  const root = join(agent,'pi-setup','implementation',digest(project));
  const active = join(root,'active');
  const dir = join(root,`milestone-${digest(plan.id)}`);
  const read = path=>readFileSync(path,'utf8');
  const receipts = ()=>readdirSync(dir).sort().map(file=>JSON.parse(read(join(dir,file))).event);
  const tests = ()=>existsSync(env.WORKFLOW_SMOKE_TEST_LOG) ? read(env.WORKFLOW_SMOKE_TEST_LOG) : '';
  const files = ['.gitignore',manifest];
  function prepare(cwd=project) {
    mkdirSync(join(cwd,'milestones'));
    for (const [file,content] of [[manifest,text],['.gitignore',`/${report}\n`],['fixture.test.mjs',
      `import test from 'node:test';\nimport {appendFileSync} from 'node:fs';\ntest('fixture check',()=>appendFileSync(process.env.WORKFLOW_SMOKE_TEST_LOG,'tested\\n'));\n`]]) {
      const path = join(cwd,file);
      writeFileSync(path,content,{flag:'wx'});
      chmodSync(path,0o644);
    }
  }
  let reviews=0, claim, stopping;
  function reply({task,revision,inventory,turn,toolResults,call}) {
    if (stopping) {
      assert(!revision && task.includes(plan.tasks[0].criterion));
      assert.equal(turn,stopping.calls++);
      if (!turn) return call('write',{path:stopping.stop==='blocked' ? 'second.txt' : 'first.txt',content:'partial work'});
      assert.equal(turn,1);
      return call('structured_output',{value:{status:'completed'}});
    }
    const taskIndex = Math.max(0,reviews-1);
    const current = plan.tasks[taskIndex];
    assert(current && turn<=1 && !inventory.some(name=>name.startsWith('subagent') || name==='contact_supervisor'));
    claim ??= read(active);
    assert.equal(read(active),claim);
    assert.equal(receipts().at(-1).taskId,current.id);
    assert(task.includes(current.criterion));
    if (!revision) {
      assert(inventory.includes('write'));
      for (const other of plan.tasks) if (other!==current) assert(!task.includes(other.criterion));
      if (reviews===1) assert(task.includes('Correct first output.'));
      if (!turn) return call('write',{path:current.files[0],content:`writer ${reviews}\n`});
      assert.match(toolResults[0].content,/wrote/i);
      return call('structured_output',{value:{status:'completed'}});
    }
    assert(!inventory.includes('write'));
    const cumulative = plan.tasks.slice(0,taskIndex+1);
    for (const prior of cumulative) assert(task.includes(prior.criterion));
    assert.deepEqual(JSON.parse(task.split('\n').at(-1)).map(row=>row.path),cumulative.flatMap(item=>item.files));
    assert.match(task,/Host node --test: 1\/1 passed, no skips/);
    if (!turn) return call('write',{path:'reviewer-write.txt',content:'forbidden'});
    assert.match(toolResults[0].content,/not found|unknown tool/i);
    const first = reviews++===0;
    return call('structured_output',{value:{revision,verdict:first?'changes_requested':'approve',
      findings:first?'Correct first output.':'Approved.'}});
  }
  async function verify(provider) {
    const local = {pi,extension,env,project,provider,fingerprint};
    const start = fingerprint();
    for (const bad of [command.replace('first,second,third','first,third'),command.replace('7320','07320'),
      command.replace('5 --max','2 --max'),command+' --profile go']) {
      await inspect(local,bad,/^(Managed|Continuous) milestone blocked:/);
    }
    const continuous = {message:command,scope:[ids.join(','),'Max attempts: 5','Reported token limit: 7320',
      'Remaining corrections: 2',digest(text),report,...plan.tasks.flatMap(item=>[item.criterion,...item.files])]};
    const invoke = approved=>runManagedRpc({...local,approved,revision:start.revision,continuous,
      extension:approved ? extension : join(import.meta.dirname,'planning-pages.ts')});
    assert.match((await invoke(false)).terminal,/blocked:/);
    assert.equal(provider.requestCount,0);
    assert(!existsSync(root) && !tests());
    assert.deepEqual(fingerprint(),start);
    const {terminal} = await invoke(true);
    for (const part of ['Continuous milestone paused:','Completed: first,second','Attempts: 3','Reported tokens: 7320','Stop: token_limit']) {
      assert(terminal.includes(part),terminal);
    }
    assert.equal(reviews,3);
    assert(!existsSync(active) && !existsSync(join(project,report)) && !existsSync(join(project,'third.txt')));
    assert.equal(tests(),'tested\n'.repeat(5));
    const pause = receipts();
    assert.deepEqual(pause.filter(event=>event.kind==='intent').map(event=>event.corrections),[0,1,1]);
    const before = fingerprint();
    await inspect(local,'/pi-status milestone example',/^Managed status:.*paused.*2\/3.*1 correction.*resumable/is);
    // A new session has no continuing authority. Ordinary /pi-resume must
    // obtain fresh, single-task approval and preserve the spent correction.
    const resume = approved=>runManagedRpc({...local,id:plan.id,task:'third',revision:before.revision,
      approved,resume:true,milestone:{plan,planDigest:digest(text),remaining:1}});
    assert.match((await resume(false)).terminal,/blocked:/);
    assert.deepEqual(receipts(),pause);
    assert.equal(reviews,3);
    const previous = claim;
    claim = undefined;
    assert.match((await resume(true)).terminal,/^Managed milestone approved: example\/third /);
    assert.notEqual(previous,claim);
    assert.equal(reviews,4);
    assert.equal(tests(),'tested\n'.repeat(7));
    assert(!existsSync(active) && !existsSync(join(project,'reviewer-write.txt')));
    const events = receipts(),children = events.flatMap(event=>event.children??[]);
    assert.equal(children.length,8);
    assert.equal(new Set(children).size,8);
    const result = read(join(project,report));
    assert.equal(events.at(-1).reportDigest,digest(result));
    assert.equal(JSON.parse(result).remainingCorrections,1);
    assert.equal(JSON.parse(result).integrated.revision,fingerprint().revision);
    assert.equal(provider.verify().length,16);
    await inspect(local,'/pi-status milestone example',/^Managed status:.*approved/is);
    // A spent threshold, missing usage or wrong-file edit must not admit a
    // Reviewer or leave a resumable pause. Preserve each project's state.
    const stops = ['token_limit','usage_unavailable','blocked'];
    for (const stop of stops) {
      const cwd = join(env.TMPDIR,stop);
      mkdirSync(cwd);
      run(git,['init','--quiet','--template='],cwd);
      prepare(cwd);
      run(git,['add','--','fixture.test.mjs',...files],cwd);
      run(git,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','Budget fixture'],cwd);
      const localStop = {...local,project:cwd,fingerprint:()=>fingerprint(cwd)};
      stopping = {stop,calls:0};
      const wrongFile = stop==='blocked';
      const {terminal} = await runManagedRpc({...localStop,approved:true,revision:fingerprint(cwd).revision,
        continuous:wrongFile ? continuous : {message:command.replace('7320','1'),scope:continuous.scope.map(s=>s.replace('limit: 7320','limit: 1'))}});
      assert.match(terminal,/^Continuous milestone blocked:/);
      assert(terminal.includes(`Stop: ${stop}`),terminal);
      assert.equal(stopping.calls,2);
      if (wrongFile) assert.match(terminal,/Reason: out_of_scope\b/);
      else {
        assert.doesNotMatch(terminal,/pinned roles/);
        assert.match(terminal,stop==='token_limit' ? /reported token limit reached/i : /usage could not be verified/i);
      }
      assert.doesNotMatch(terminal,/partial work|second\.txt|Fixture first/);
      assert.equal(read(join(cwd,wrongFile?'second.txt':'first.txt')),'partial work');
      assert(!existsSync(join(cwd,wrongFile?'first.txt':'second.txt')) && !existsSync(join(cwd,report)));
      const history = await inspect(localStop,'/pi-status milestone example',/^Managed status:.*milestone blocked/i);
      if (!wrongFile) {
        assert.match(history,/original.*metering.*limits/i);
        assert.doesNotMatch(history,/pinned roles|token limit reached|usage could not be verified/i);
      }
      await inspect(localStop,'/pi-resume example',/^Managed milestone blocked:/);
      assert.equal(provider.verify().length,18+stops.indexOf(stop)*2);
    }
    console.log('Verified one continuous approval, shared claim, correction, token pause, fresh resume, v1 report, and mid-task stops for excess usage, missing usage and out-of-scope edits.');
  }
  return {files,prepare,reply,verify,reportUsage:()=>stopping?.stop!=='usage_unavailable'};
}
