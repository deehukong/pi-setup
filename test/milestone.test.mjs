import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {devNull,tmpdir} from 'node:os';
import {join} from 'node:path';
import {ChildNotDispatchedError,implement} from '../workflows/implementation.mjs';
import {digest,revision} from '../workflows/gates.mjs';
import {milestone,resumeMilestone} from '../workflows/milestone.mjs';
import {workflowStatus} from '../workflows/status.mjs';

const green = `require('node:test')('real fixed check',()=>{});\n`;
const red = `require('node:test')('ordinary failure',()=>{throw Error('synthetic')});\n`;
const planFixture = () => ({version:1,id:'example',tasks:[
  {id:'one',criterion:'private synthetic criterion one',dependsOn:[],files:['first.txt']},
  {id:'two',criterion:'private synthetic criterion two',dependsOn:['one'],files:['second.txt']}
]});
const counts = {total:1,passed:1,failed:0};
function fixture(t,plan=planFixture(),ignore='/milestones/example.report.json\n/private.txt\n') {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'milestone fixture ')));
  t.after(()=>rmSync(home,{force:true,recursive:true}));
  const cwd = join(home,'repo'), agentDir = join(home,'agent');
  const git = (...args) => execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],{
    cwd,env:{PATH:process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'
  });
  const write = (file,data) => {
    const path = join(cwd,file);
    const fresh = !existsSync(path);
    writeFileSync(path,data);
    if (fresh) chmodSync(path,0o644);
  };
  const read = file => readFileSync(join(cwd,file),'utf8');
  const manifest = 'milestones/example.json', report = 'milestones/example.report.json';
  mkdirSync(join(cwd,'milestones'),{recursive:true});
  git('init','--quiet','--template=');
  write(manifest,JSON.stringify(plan));
  write('.gitignore',ignore);
  write('unit.test.cjs',green);
  write('first.txt','starting fixture text\n');
  git('add','--','.gitignore',manifest,'unit.test.cjs','first.txt');
  git('commit','--quiet','-m','fixture');
  const root = join(agentDir,'pi-setup','implementation',digest(cwd));
  const journal = join(root,`milestone-${digest('example')}`);
  const calls = [], approvals = [];
  let running = 0;
  const run = (taskId='one',step=()=>{},options={},resume=false) => (resume ? resumeMilestone : milestone)({cwd,agentDir,id:'example',
    ...(resume ? {} : {taskId}),
    confirm:facts=>{ approvals.push(facts); return true; },
    launch:async spec=>{
      assert.equal(++running,1,'child launches are serial');
      try {
        calls.push(`${taskId}:${spec.key}`);
        assert.equal(spec.agentScope,'user');
        assert.equal(spec.context,'fresh');
        assert.equal(spec.worktree,false);
        assert.equal(spec.output,false);
        const value = spec.agent==='worker' ? {status:'completed'} : {revision:revision(cwd).revision,verdict:'approve',findings:''};
        const child = {...spec,ok:true,resolvedContext:'fresh',runId:randomUUID(),structuredOutput:value};
        await step(spec,child,value);
        return child;
      } finally { running--; }
    },...options});
  return {cwd,agentDir,write,read,run,git,manifest,report,root,journal,calls,approvals,plan,
    resume:(step,options)=>run('two',step,options,true),
    status:()=>workflowStatus({cwd,agentDir,kind:'milestone',id:'example'}),
    active:()=>existsSync(join(root,'active')),
    records:()=>readdirSync(journal).sort().map(file=>JSON.parse(readFileSync(join(journal,file),'utf8')).event),
    one:()=>run('one',spec=>{if (spec.agent==='worker') write('first.txt','approved first\n');})};
}

const absent = (f,path) => assert.equal(existsSync(join(f.cwd,path)),false);
const only = (f,...calls) => assert.deepEqual(f.calls,calls);

function rewriteReceiptChain(f,events,encode=JSON.stringify) {
  const files = readdirSync(f.journal).sort();
  assert.equal(files.length,events.length);
  let previous = null;
  for (const [i,event] of events.entries()) {
    const text = encode({previous,event,digest:digest(JSON.stringify([previous,event]))});
    writeFileSync(join(f.journal,files[i]),text);
    previous = digest(text);
  }
  writeFileSync(`${f.journal}.tip`,previous);
}

async function rejectCheckpointBeforeConsent(f) {
  let requested = false;
  await assert.rejects(f.run('two',undefined,{confirm:()=>{requested=true; return false;}}),/Milestone checkpoint/);
  assert.equal(requested,false);
}

test('milestone resumes at a verified boundary and publishes the cumulative acceptance matrix',async t=>{
  const f = fixture(t);
  const start = revision(f.cwd).revision;
  const head = f.git('rev-parse','HEAD');
  const first = await f.one();
  assert.equal(first.phase,'paused');
  assert.equal(first.corrections,0);
  assert.notEqual(first.revision,start);
  assert.equal(f.active(),false);
  assert.deepEqual(f.approvals[0].plan,f.plan);
  assert.equal(f.approvals[0].planDigest,digest(f.read(f.manifest)));
  assert.equal(f.approvals[0].revision,start);
  assert.deepEqual(f.records().map(x=>x.kind),['start','intent','settled']);
  absent(f,f.report);
  await assert.rejects(f.run('one'),/next milestone task/);
  const final = await f.run('two',(spec)=>{
    if (spec.agent==='worker') {
      assert(!spec.task.includes(f.plan.tasks[0].criterion));
      f.write('second.txt','second synthetic edit\n');
    } else {
      for (const {criterion} of f.plan.tasks) assert(spec.task.includes(criterion));
      const rows = JSON.parse(spec.task.split('\n').at(-1));
      assert.deepEqual(rows.map(row=>row.path),['first.txt','second.txt']);
      assert.deepEqual(rows.map(row=>row.worktreeEdits[0].insert[0]),['approved first\n','second synthetic edit\n']);
    }
  });
  assert.deepEqual(final,{phase:'approved',revision:revision(f.cwd).revision,corrections:0,report:f.report});
  assert.equal(f.approvals[1].revision,first.revision);
  const raw = f.read(f.report);
  const evidence = (task,revision) => ({criterionDigest:digest(task.criterion),dependsOn:task.dependsOn,files:task.files,
    tests:counts,finalTests:counts,verdict:'approve',revision,corrections:0});
  const expected = {version:1,id:'example',tasks:{one:evidence(f.plan.tasks[0],first.revision),
    two:evidence(f.plan.tasks[1],final.revision)},integrated:{verdict:'approve',revision:final.revision,tests:counts,finalTests:counts},
    corrections:0,remainingCorrections:2};
  assert.equal(raw,JSON.stringify(expected,null,2)+'\n');
  assert.deepEqual(f.records().at(-1),{kind:'published',revision:final.revision,reportDigest:digest(raw)});
  for (const text of [raw,...f.records().map(x=>JSON.stringify(x))]) assert.doesNotMatch(text,/private synthetic|second synthetic edit|approved first|\/private\/|\/tmp\//);
  assert.deepEqual(f.git('rev-parse','HEAD'),head);
  assert.equal(f.git('diff','--cached','--name-only').length,0);
  assert.equal(f.active(),false);
  await assert.rejects(f.run('two'));
  assert.equal(f.read(f.report),raw);
  only(f,'one:worker-1','one:reviewer-1','two:worker-1','two:reviewer-1');
});

test('resumeMilestone cannot start a plan even from inherited taskId; decline and abort leave a pause intact',async t=>{
  const f = fixture(t);
  const no = ()=>assert.fail('unexpected consent or launch');
  const options = {cwd:f.cwd,agentDir:f.agentDir,id:'example',confirm:no,launch:no};
  await assert.rejects(resumeMilestone(options),/not at a resumable task boundary/);
  await assert.rejects(resumeMilestone(Object.assign(Object.create({taskId:'one'}),options)),/not at a resumable task boundary/);
  await assert.rejects(resumeMilestone({...options,taskId:'one'}),/Invalid milestone options/);
  await assert.rejects(resumeMilestone({...options,id:'missing'}),/manifest/);
  only(f);
  assert.equal(existsSync(f.root),false);
  const first = await f.one();
  const history = f.records();
  const tip = readFileSync(`${f.journal}.tip`);
  await assert.rejects(resumeMilestone({...options,confirm:facts=>{
    assert.equal(facts.taskId,'two');
    assert.equal(facts.revision,first.revision);
    assert.equal(f.active(),false);
    return false;
  }}),/approval required/);
  const controller = new AbortController();
  await assert.rejects(resumeMilestone({...options,signal:controller.signal,confirm:()=>{
    controller.abort();
    return true;
  }}),/interrupted before admission/);
  await assert.rejects(resumeMilestone({...options,signal:controller.signal}),/interrupted before admission/);
  assert.deepEqual(f.records(),history);
  assert.deepEqual(readFileSync(`${f.journal}.tip`),tip);
  absent(f,f.report);
  assert.equal(f.active(),false);
  only(f,'one:worker-1','one:reviewer-1');
});

test('resumeMilestone revalidates the paused identity and still requires the exclusive claim after consent',async t=>{
  const f = fixture(t);
  const no = ()=>assert.fail('unexpected consent or launch');
  await f.one();
  const active = join(f.root,'active');
  const tip = `${f.journal}.tip`;
  const witness = readFileSync(tip);
  const ref = f.git('symbolic-ref','HEAD').toString().trim();
  f.git('branch','same-commit');
  const consent = change=>({confirm:facts=>{assert.equal(facts.taskId,'two');change();return true;}});
  f.write('first.txt','unapproved user edit');
  await assert.rejects(f.resume(no,{confirm:no}),/Milestone revision changed/);
  assert.equal(f.read('first.txt'),'unapproved user edit');
  f.write('first.txt','approved first\n');
  await assert.rejects(f.resume(no,consent(()=>f.git('symbolic-ref','HEAD','refs/heads/same-commit'))),/HEAD or index changed/);
  f.git('symbolic-ref','HEAD',ref);
  await assert.rejects(f.resume(no,consent(()=>f.git('update-index','--assume-unchanged','first.txt'))),/HEAD or index changed/);
  f.git('update-index','--no-assume-unchanged','first.txt');
  await assert.rejects(f.resume(no,consent(()=>writeFileSync(tip,'f'.repeat(64)))),/checkpoint unavailable/);
  writeFileSync(tip,witness);
  await assert.rejects(f.resume(no,consent(()=>symlinkSync('missing-active-target',active))),/claim unavailable/);
  await assert.rejects(f.resume(no,{confirm:no}),/already claimed/);
  assert.equal(f.status(),'Project claimed; workflow status withheld.');
  assert.equal(readdirSync(f.root).includes('active'),true);
  rmSync(active);
  await assert.rejects(f.resume(no,consent(()=>f.git('config','remote.fixture.promisor','true'))),/claim unavailable/);
  await assert.rejects(f.resume(no,{confirm:no}),/workspace evidence is unsafe/);
  f.git('config','--unset','remote.fixture.promisor');
  assert.deepEqual(f.records().map(row=>row.kind),['start','intent','settled']);
  assert.equal(f.active(),false);
  only(f,'one:worker-1','one:reviewer-1');
});

test('workflowStatus and resumeMilestone refuse Git promisor indicators and config overrides without writes',async t=>{
  const f = fixture(t);
  await f.one();
  assert.match(f.status(),/paused/);
  const snapshot = dir => readdirSync(dir,{recursive:true,withFileTypes:true}).map(entry=>{
    const path = join(entry.parentPath,entry.name);
    return [path,entry.isFile() ? readFileSync(path) : null];
  }).sort(([a],[b])=>a.localeCompare(b));
  const filter = ['ReMoTe.Fixture.Mixed.PartialCloneFilter','blob:none','remote.Fixture.Mixed.partialclonefilter'];
  for (const [key,value,canonical,configOverride] of [
    ['ExTensions.PartialClone','Fixture.Mixed','extensions.partialclone'],
    ['ReMoTe.Fixture.Mixed.Promisor','true','remote.Fixture.Mixed.promisor'],
    filter,[...filter,devNull],[...filter,'']
  ]) await t.test(configOverride===undefined ? canonical : `${canonical} with GIT_CONFIG=${JSON.stringify(configOverride)}`,async()=>{
    const originalConfig = process.env.GIT_CONFIG;
    f.git('config',key,value);
    try {
      assert.equal(f.git('config','--local','--name-only','--get-regexp',
        '^(extensions\\.partialclone|remote\\..*\\.(promisor|partialclonefilter))$').toString().trim(),canonical);
      const before = [snapshot(f.cwd),snapshot(f.agentDir)];
      if (configOverride!==undefined) process.env.GIT_CONFIG = configOverride;
      let confirmations = 0;
      const status = f.status();
      const result = await f.resume(()=>assert.fail('resume dispatched in a promisor repository'),{
        confirm:()=>{confirmations++;return false;}
      }).catch(error=>error);
      assert.deepEqual([status,confirmations],['Workflow status unavailable.',0]);
      assert.match(result.message,/workspace evidence is unsafe/);
      assert.deepEqual([snapshot(f.cwd),snapshot(f.agentDir)],before);
      assert.equal(f.active(),false);
      only(f,'one:worker-1','one:reviewer-1');
    } finally {
      if (originalConfig===undefined) delete process.env.GIT_CONFIG;
      else process.env.GIT_CONFIG = originalConfig;
      f.git('config','--unset',key);
    }
  });
});

test('resumeMilestone executes only one verified next task and cannot resume a published milestone',async t=>{
  const f = fixture(t);
  await f.one();
  const final = await f.resume(({agent,task})=>{
    if (agent==='worker') {
      assert.doesNotMatch(task,/private synthetic criterion one/);
      f.write('second.txt','verified second output\n');
    } else assert.match(task,/private synthetic criterion one.+private synthetic criterion two/);
  });
  assert.deepEqual(final,{phase:'approved',revision:revision(f.cwd).revision,corrections:0,taskId:'two',report:f.report});
  const report = f.read(f.report);
  assert.equal(f.records().at(-1).reportDigest,digest(report));
  assert.equal(f.status(),'Milestone approved.');
  const no = ()=>assert.fail('published milestone must not confirm or launch');
  await assert.rejects(f.resume(no,{confirm:no}),/not at a resumable task boundary|report/);
  assert.equal(f.read(f.report),report);
  only(f,'one:worker-1','one:reviewer-1','two:worker-1','two:reviewer-1');
});

test('resumeMilestone interruption during tests keeps the claim and forbids another dispatch',{timeout:10000},async t=>{
  const plan = planFixture();
  plan.tasks[1].files=['unit.test.cjs'];
  const f = fixture(t,plan);
  await f.one();
  const controller = new AbortController();
  const marker = join(f.cwd,'../test-started');
  const timer = setInterval(()=>{ if (existsSync(marker)) controller.abort(); },20);
  t.after(()=>clearInterval(timer));
  const result = await f.resume(({agent})=>{
    assert.equal(agent,'worker');
    f.write('unit.test.cjs',`require('fs').writeFileSync('../test-started','1'); setTimeout(()=>{},5000);`);
  },{signal:controller.signal});
  assert.deepEqual({phase:result.phase,reason:result.reason,taskId:result.taskId},{phase:'blocked',reason:'interrupted',taskId:'two'});
  assert.equal(existsSync(marker),true);
  assert.equal(f.active(),true);
  assert.equal(f.records().at(-1).kind,'intent');
  assert.equal(f.status(),'Project claimed; workflow status withheld.');
  await assert.rejects(f.resume(()=>assert.fail('uncertain resume dispatched'),{
    confirm:()=>assert.fail('uncertain resume requested consent')}),/already claimed/);
  only(f,'one:worker-1','one:reviewer-1','two:worker-1');
  absent(f,f.report);
});

test('workflowStatus recognizes only current milestone evidence without running tests or writing evidence',async t=>{
  const f = fixture(t);
  const marker = '../status-ran-tests';
  f.write('unit.test.cjs',green+`require('fs').writeFileSync('${marker}','ran');\n`);
  f.git('add','unit.test.cjs');
  f.git('commit','-qm','read-only probe');
  const index = () => readFileSync(join(f.cwd,'.git/index'));
  const originalIndex = index();
  assert.equal(f.status(),'Milestone not started.');
  assert.deepEqual(index(),originalIndex);
  assert.equal(existsSync(f.root),false);
  absent(f,marker);
  f.write('first.txt','unapproved first change');
  assert.match(f.status(),/unavailable/);
  f.write('first.txt','starting fixture text\n');
  f.write(f.report,'report alone is not evidence');
  assert.match(f.status(),/unavailable/);
  rmSync(join(f.cwd,f.report));
  await f.one();
  rmSync(join(f.cwd,marker));
  const rawState = () => [readFileSync(`${f.journal}.tip`),...readdirSync(f.journal).sort().map(name=>readFileSync(join(f.journal,name)))];
  const paused = rawState();
  assert.equal(f.status(),'Milestone paused (1/2 complete; 2 corrections remaining); resumable with fresh approval.');
  const ref = f.git('symbolic-ref','HEAD').toString().trim();
  f.git('branch','private-same-commit-branch');
  f.git('symbolic-ref','HEAD','refs/heads/private-same-commit-branch');
  assert.equal(f.status(),'Workflow status unavailable.');
  f.git('symbolic-ref','HEAD',ref);
  f.git('update-index','--assume-unchanged','first.txt');
  const flaggedIndex = index();
  assert.equal(f.status(),'Workflow status unavailable.');
  assert.deepEqual(index(),flaggedIndex);
  f.git('update-index','--no-assume-unchanged','first.txt');
  f.write(f.manifest,f.read(f.manifest)+'\n');
  assert.equal(f.status(),'Workflow status unavailable.');
  f.write(f.manifest,JSON.stringify(f.plan));
  f.git('config','remote.fixture.promisor','true');
  assert.equal(f.status(),'Workflow status unavailable.');
  f.git('config','--unset','remote.fixture.promisor');
  assert.deepEqual(rawState(),paused);
  absent(f,marker);
  absent(f,f.report);
  only(f,'one:worker-1','one:reviewer-1');
  const final = await f.resume(spec=>{if (spec.agent==='worker') f.write('second.txt','approved second\n');});
  assert.equal(final.phase,'approved');
  rmSync(join(f.cwd,marker));
  const report = f.read(f.report);
  const publishedState = rawState();
  assert.equal(f.status(),'Milestone approved.');
  assert.deepEqual(rawState(),publishedState);
  assert.equal(f.read(f.report),report);
  absent(f,marker);
  assert.equal(f.active(),false);
  f.write('second.txt','later unapproved edit');
  assert.equal(f.status(),'Workflow status unavailable.');
  assert.equal(f.read('second.txt'),'later unapproved edit');
});

test('workflowStatus rejects incomplete chains and reports without both exact replayed bytes and published digest',async t=>{
  const f = fixture(t);
  await f.one();
  const settledPath = join(f.journal,'002.json');
  const settledText = readFileSync(settledPath);
  const pausedTip = readFileSync(`${f.journal}.tip`);
  rmSync(settledPath);
  writeFileSync(`${f.journal}.tip`,digest(readFileSync(join(f.journal,'001.json'))));
  assert.match(f.status(),/blocked|unavailable/);
  await assert.rejects(f.resume(()=>assert.fail('incomplete checkpoint dispatched'),{
    confirm:()=>assert.fail('incomplete checkpoint requested consent')}),/not at a resumable task boundary/);
  writeFileSync(settledPath,settledText);
  writeFileSync(`${f.journal}.tip`,pausedTip);
  const pausedEvents = f.records();
  const tampered = structuredClone(pausedEvents);
  tampered[2].children[1] = tampered[2].children[0];
  rewriteReceiptChain(f,tampered);
  assert.equal(f.status(),'Workflow status unavailable.');
  await assert.rejects(f.resume(()=>assert.fail('tampered checkpoint dispatched'),{
    confirm:()=>assert.fail('tampered checkpoint requested consent')}),/checkpoint unavailable/);
  rewriteReceiptChain(f,pausedEvents);
  assert.equal((await f.resume(spec=>{if (spec.agent==='worker') f.write('second.txt','final');})).phase,'approved');
  const events = f.records();
  const raw = f.read(f.report);
  const changed = raw.replace('"remainingCorrections": 2','"remainingCorrections": 1');
  f.write(f.report,changed);
  assert.equal(f.status(),'Workflow status unavailable.');
  events.at(-1).reportDigest = digest(changed);
  rewriteReceiptChain(f,events);
  assert.equal(f.status(),'Workflow status unavailable.');
  f.write(f.report,raw);
  assert.equal(f.status(),'Workflow status unavailable.');
  events.at(-1).reportDigest = digest(raw);
  rewriteReceiptChain(f,events);
  assert.equal(f.status(),'Milestone approved.');
  const reportPath = join(f.cwd,f.report);
  const reportAlias = join(f.cwd,'../private-report');
  linkSync(reportPath,reportAlias);
  assert.equal(f.status(),'Workflow status unavailable.');
  rmSync(reportPath);
  symlinkSync(reportAlias,reportPath);
  assert.equal(f.status(),'Workflow status unavailable.');
  assert.equal(readFileSync(reportAlias,'utf8'),raw);
});

test('milestone rejects invalid plan scope before consent or journal creation',async t=>{
  for (const [name,modify] of [
    ['unknown manifest option',p=>{p.parallel=true;}],
    ['unknown task option',p=>{p.tasks[0].script='node command';}],
    ['forward dependency',p=>{p.tasks[0].dependsOn=['two'];}],
    ['duplicate dependency',p=>{p.tasks[1].dependsOn=['one','one'];}],
    ['duplicate task id',p=>{p.tasks[1].id='one';}],
    ['unsafe id',p=>{p.tasks[1].id='Task';}],
    ['nonprintable criterion',p=>{p.tasks[1].criterion='line\nbreak';}],
    ['oversized criterion',p=>{p.tasks[1].criterion='x'.repeat(1001);}],
    ['no files',p=>{p.tasks[1].files=[];}],
    ...['first.txt','FIRST.txt','first.txt/child','../outside','nested/./file','/absolute','.Git/config','nested/.pi/file',
      'Milestones/another.json','private.txt','nonascii-é.txt','back\\slash','first.txt.'].map(file=>[file,p=>{p.tasks[1].files=[file];}]),
    ['aliased directory',p=>{p.tasks[0].files=['Src/first'];p.tasks[1].files=['src/second'];}]
  ]) await t.test(name,async sub=>{
    const plan = planFixture();
    modify(plan);
    const f = fixture(sub,plan);
    await assert.rejects(f.run());
    assert.deepEqual(f.approvals,[]);
    only(f);
    assert.equal(existsSync(f.root),false);
  });
});

test('milestone refuses options, unapproved scope, uncommitted manifest and dirty baselines',async t=>{
  const f = fixture(t);
  await assert.rejects(f.run('one',undefined,{parallel:false}),/options/);
  await assert.rejects(f.run('one',undefined,{plan:f.plan}),/options/);
  await assert.rejects(f.run('one',undefined,{agentDir:join(f.cwd,'local-agent')}));
  absent(f,'local-agent');
  await assert.rejects(f.run('two'),/next milestone task/);
  await assert.rejects(f.run('one',undefined,{confirm:()=>false}),/approval required/);
  await assert.rejects(f.run('one',undefined,{confirm:()=>{throw Error('private diagnostic');}}),
    error=>error.message==='Milestone confirmation unavailable');
  assert.equal(existsSync(f.root),false);
  f.write('first.txt','user working file\n');
  await assert.rejects(f.run(),/clean committed baseline/);
  f.git('add','first.txt');
  await assert.rejects(f.run(),/clean committed baseline/);
  assert.equal(f.read('first.txt'),'user working file\n');
  f.git('commit','-qm','user edit');
  f.git('rm','--cached',f.manifest);
  f.git('commit','-qm','untrack manifest');
  await assert.rejects(f.run(),/committed plan/);
  assert.deepEqual(f.approvals,[]);
  only(f);
});

test('milestone rejects duplicate manifest members even when JSON spellings differ',async t=>{
  const f = fixture(t);
  f.write(f.manifest,f.read(f.manifest).replace(/^\{/, '{"\\u0076ersion":1,'));
  f.git('add',f.manifest);
  f.git('commit','-qm','ambiguous JSON');
  await assert.rejects(f.run(),/Duplicate milestone JSON member/);
  assert.deepEqual(f.approvals,[]);
  only(f);
});

test('milestone confirmation is bound to exact manifest bytes and does not grant scope from callback edits',async t=>{
  const f = fixture(t);
  await assert.rejects(f.run('one',undefined,{confirm:()=>{f.write(f.manifest,JSON.stringify(f.plan)+'\n');return true;}}),/committed plan/);
  only(f);
  assert.equal(f.active(),false);
  f.git('add',f.manifest);
  f.git('commit','-qm','new exact manifest');
  const result = await f.run('one',spec=>{if (spec.agent==='worker') f.write('second.txt','not owned');},
    {confirm:({plan})=>{plan.tasks[0].files=['second.txt'];return true;}});
  assert.equal(result.reason,'out_of_scope');
  assert.equal(f.read('second.txt'),'not owned');
});

test('milestone refuses symlink, hard-link and case-aliased ownership or manifest',async t=>{
  for (const name of ['linked owner','hard-linked owner','linked ancestor','aliased ancestor','linked manifest']) await t.test(name,async sub=>{
    const plan = planFixture();
    if (name.includes('ancestor')) plan.tasks[0].files=['sub/owned.txt'];
    const f = fixture(sub,plan);
    switch (name) {
    case 'linked owner': rmSync(join(f.cwd,'first.txt')); symlinkSync('unit.test.cjs',join(f.cwd,'first.txt')); break;
    case 'hard-linked owner': linkSync(join(f.cwd,'first.txt'),join(f.cwd,'alias.txt')); break;
    case 'linked ancestor': symlinkSync('milestones',join(f.cwd,'sub')); break;
    case 'aliased ancestor': mkdirSync(join(f.cwd,'Sub')); break;
    case 'linked manifest': rmSync(join(f.cwd,f.manifest)); symlinkSync('../unit.test.cjs',join(f.cwd,f.manifest)); break;
    }
    await assert.rejects(f.run());
    assert.deepEqual(f.approvals,[]);
    only(f);
  });
});

test('milestone blocks exact scope conflicts and missing outputs before invoking the Node suite',async t=>{
  for (const name of ['prior owner edit','prior owner deletion','future owner edit','new unowned file','required output missing','index flags changed']) {
    await t.test(name,async sub=>{
      const plan = planFixture();
      plan.tasks[1].files.push('unit.test.cjs');
      if (name==='future owner edit') plan.tasks.push({id:'three',dependsOn:['two'],criterion:'third',files:['later.txt']});
      const f = fixture(sub,plan);
      assert.equal((await f.one()).phase,'paused');
      const result = await f.run('two',spec=>{
        assert.equal(spec.agent,'worker');
        f.write('unit.test.cjs',green+`require('fs').writeFileSync('../tests-ran','unexpected');\n`);
        if (name!=='required output missing') f.write('second.txt','second');
        if (name==='prior owner edit') f.write('first.txt','attempt to edit approved owner');
        if (name==='prior owner deletion') rmSync(join(f.cwd,'first.txt'));
        if (name==='future owner edit') f.write('later.txt','future');
        if (name==='new unowned file') f.write('other.txt','unowned');
        if (name==='index flags changed') f.git('update-index','--assume-unchanged','first.txt');
      });
      const reason = name==='required output missing' ? 'required_output_missing' : name==='index flags changed' ? 'invalid_evidence_or_drift' : 'out_of_scope';
      assert.equal(result.reason,reason);
      absent(f,'../tests-ran');
      absent(f,f.report);
      only(f,'one:worker-1','one:reviewer-1','two:worker-1');
      await assert.rejects(f.run('two'),/not at a resumable task boundary/);
    });
  }
});

test('milestone accepts an explicitly owned tracked deletion as an effective change',async t=>{
  const f = fixture(t);
  const first = await f.run('one',spec=>{
    if (spec.agent==='worker') rmSync(join(f.cwd,'first.txt'));
    else assert.equal(JSON.parse(spec.task.split('\n').at(-1))[0].worktreeMode,null);
  });
  assert.equal(first.phase,'paused');
  const next = await f.run('two',spec=>{if (spec.agent==='worker') f.write('second.txt','new');});
  assert.equal(next.phase,'approved');
});

for (const exhaust of [false,true]) test(`milestone carries test and review corrections across tasks (${exhaust ? 'exhausted' : 'approved'})`,async t=>{
  const plan = planFixture();
  plan.tasks[0].files=['unit.test.cjs'];
  const f = fixture(t,plan);
  const first = await f.run('one',({key,task})=>{
    if (key==='worker-1') f.write('unit.test.cjs',red);
    if (key==='worker-2') {
      assert.match(task,/1 of 1 required Node tests failed/);
      f.write('unit.test.cjs',green+'// changed baseline\n');
    }
  });
  assert.equal(first.phase,'paused');
  assert.equal(first.corrections,1);
  assert.deepEqual(f.records().filter(x=>x.kind==='intent').map(x=>x.corrections),[0,1]);
  assert.match(f.status(),/paused \(1\/2 complete; 1 correction remaining\); resumable/);
  const final = await f.resume(({agent,key,task},_child,value)=>{
    if (agent==='worker') {
      const intents = f.records().filter(x=>x.kind==='intent');
      assert.equal(intents.at(-1).corrections,key==='worker-1' ? 1 : 2);
      if (key==='worker-2') assert.match(task,/private synthetic finding/);
      f.write('second.txt',key);
    } else if (exhaust || key==='reviewer-1') {
      Object.assign(value,{verdict:'changes_requested',findings:'private synthetic finding'});
    }
  });
  assert.equal(f.approvals.at(-1).corrections,1);
  assert.equal(f.approvals.at(-1).taskId,'two');
  assert.equal(final.taskId,'two');
  assert.equal(final.corrections,2);
  assert.deepEqual(f.records().filter(x=>x.kind==='intent').map(x=>x.corrections),[0,1,1,2]);
  assert.doesNotMatch(JSON.stringify(f.records()),/private synthetic finding|ordinary failure/);
  assert.equal(f.active(),false);
  only(f,'one:worker-1','one:worker-2','one:reviewer-2','two:worker-1','two:reviewer-1','two:worker-2','two:reviewer-2');
  if (exhaust) {
    assert.equal(final.reason,'corrections_exhausted');
    assert.match(f.status(),/blocked/);
    await assert.rejects(f.resume(undefined,{confirm:()=>assert.fail('blocked milestone asked for consent')}),/not at a resumable task boundary/);
    absent(f,f.report);
  } else {
    assert.equal(final.phase,'approved');
    const {tasks,remainingCorrections} = JSON.parse(f.read(f.report));
    assert.equal(tasks.one.corrections,1);
    assert.equal(tasks.two.corrections,1);
    assert.equal(remainingCorrections,0);
    assert.equal(f.status(),'Milestone approved.');
  }
});

test('milestone consumes a correction at intent even if the adapter refuses before dispatch',async t=>{
  const plan = planFixture();
  plan.tasks[0].files=['unit.test.cjs'];
  const f = fixture(t,plan);
  const result = await f.run('one',({key})=>{
    if (key==='worker-1') f.write('unit.test.cjs',red);
    else throw new ChildNotDispatchedError();
  });
  assert.equal(result.reason,'child_not_dispatched');
  assert.equal(result.corrections,1);
  assert.deepEqual(f.records().at(-1).children,[]);
  assert.equal(f.active(),false);
  await assert.rejects(f.run(),/not at a resumable task boundary/);
  only(f,'one:worker-1','one:worker-2');
});

test('milestone preserves drifted user files, flags or HEAD on resume and accepts the exact prior checkpoint',async t=>{
  const f = fixture(t);
  const first = await f.one();
  f.write('first.txt','local follow-up beyond approval');
  await assert.rejects(f.run('two'),/revision changed/);
  assert.equal(f.read('first.txt'),'local follow-up beyond approval');
  f.write('first.txt','approved first\n');
  f.git('update-index','--skip-worktree','first.txt');
  await assert.rejects(f.run('two'),/HEAD or index changed/);
  f.git('update-index','--no-skip-worktree','first.txt');
  const head = f.git('rev-parse','HEAD').toString('utf8').trim();
  const ref = f.git('symbolic-ref','HEAD').toString('utf8').trim();
  f.git('branch','same-commit');
  f.git('symbolic-ref','HEAD','refs/heads/same-commit');
  await assert.rejects(f.run('two'),/HEAD or index changed/);
  f.git('symbolic-ref','HEAD',ref);
  f.git('commit','--allow-empty','-qm','different commit, same tree');
  await assert.rejects(f.run('two'),/HEAD or index changed/);
  f.git('reset','--soft',head);
  assert.equal(revision(f.cwd).revision,first.revision);
  const final = await f.run('two',spec=>{if (spec.agent==='worker') f.write('second.txt','safe resumed output');});
  assert.equal(final.phase,'approved');
  assert.equal(f.approvals.length,2);
});

test('milestone refuses hidden intent-to-add for a committed empty path at admission and resume',async t=>{
  const f = fixture(t);
  f.write('empty','');
  f.git('add','empty');
  f.git('commit','-qm','tracked empty file');
  const index = f.git('ls-files','--stage','-z');
  const markIntent = () => {
    f.git('rm','--cached','empty');
    f.git('add','-N','empty');
    assert.deepEqual(f.git('ls-files','--stage','-z'),index);
  };
  markIntent();
  await assert.rejects(f.one(),/workspace evidence is unsafe/);
  assert.equal(f.approvals.length,0);
  only(f);
  assert.equal(f.active(),false);
  f.git('add','empty');
  assert.equal((await f.one()).phase,'paused');
  markIntent();
  await assert.rejects(f.run('two'),/workspace evidence is unsafe/);
  assert.equal(f.approvals.length,1);
  only(f,'one:worker-1','one:reviewer-1');
  assert.equal(f.active(),false);
  f.git('add','empty');
  const final = await f.run('two',spec=>{if (spec.agent==='worker') f.write('second.txt','verified output');});
  assert.equal(final.phase,'approved');
});

test('milestone validates receipts against truncation, replay, shape and removed intent',async t=>{
  for (const fault of ['truncated','missing approval','missing scope','replayed','missing tip','changed counts',
    'duplicate child ids','duplicate contradictory verdict']) await t.test(fault,async sub=>{
    const f = fixture(sub);
    assert.equal((await f.one()).phase,'paused');
    const path = join(f.journal,'002.json');
    if (fault==='missing approval') rmSync(path);
    else if (fault==='missing scope') rmSync(join(f.journal,'001.json'));
    else if (fault==='truncated') {
      const text = '{"event":';
      writeFileSync(path,text);
      writeFileSync(`${f.journal}.tip`,digest(text));
    } else if (fault==='missing tip') rmSync(`${f.journal}.tip`);
    else {
      const events = f.records();
      if (fault==='replayed') events[2] = events[1];
      if (fault==='changed counts') events[2].finalTests.passed = 2;
      if (fault==='duplicate child ids') events[2].children[1] = events[2].children[0];
      rewriteReceiptChain(f,events,record=>{
        const text = JSON.stringify(record);
        if (fault!=='duplicate contradictory verdict' || record.event.kind!=='settled') return text;
        const ambiguous = text.replace('"verdict":"approve"','"verdict":"blocked","verdict":"approve"');
        assert.notEqual(ambiguous,text);
        assert.deepEqual(JSON.parse(ambiguous),record);
        return ambiguous;
      });
    }
    await rejectCheckpointBeforeConsent(f);
    assert.equal(f.active(),false);
    only(f,'one:worker-1','one:reviewer-1');
  });
});

for (const gate of ['initial tests','review','final tests']) test(`milestone validates a paused correction from ${gate}`,async t=>{
  const plan = planFixture();
  plan.tasks[0].files=['unit.test.cjs'];
  const f = fixture(t,plan);
  const failsFinal = `const fs=require('node:fs');
    require('node:test')('fails on final check',()=>{
      if (fs.existsSync('../first-check')) throw Error('synthetic final test failure');
      fs.writeFileSync('../first-check','1');
    });`;
  const first = await f.run('one',({key},_child,value)=>{
    if (key==='worker-1') f.write('unit.test.cjs',gate==='initial tests' ? red : gate==='final tests' ? failsFinal : green+'// review input');
    if (key==='reviewer-1' && gate==='review') Object.assign(value,{verdict:'changes_requested',findings:'synthetic correction'});
    if (key==='worker-2') f.write('unit.test.cjs',green+'// corrected\n');
  });
  assert.equal(first.phase,'paused');
  assert.equal(first.corrections,1);
  const events = f.records();
  const correctable = events[2];
  assert.equal(correctable.outcome,'correctable');
  const calls = ['one:worker-1',...(gate==='initial tests' ? [] : ['one:reviewer-1']),'one:worker-2','one:reviewer-2'];
  only(f,...calls);
  const faults = gate==='initial tests' ? ['extra child','unchanged revision'] : gate==='review' ? ['premature final tests'] : ['missing approval'];
  for (const fault of faults) await t.test(fault,async()=>{
    const changed = structuredClone(events);
    const receipt = changed[2];
    if (fault==='extra child') {
      assert.equal(receipt.tests.failed,1);
      assert.equal(receipt.children.length,1);
      const used = new Set(events.flatMap(event=>event.children ?? []));
      const extra = Array.from({length:used.size+1},(_,i)=>`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`).find(id=>!used.has(id));
      receipt.children.push(extra);
    } else if (fault==='unchanged revision') receipt.revision = changed[3].revision = changed[0].revision;
    else if (fault==='premature final tests') receipt.finalTests = counts;
    else receipt.verdict = null;
    rewriteReceiptChain(f,changed);
    await rejectCheckpointBeforeConsent(f);
    assert.equal(f.active(),false);
    only(f,...calls);
  });
  rewriteReceiptChain(f,events);
  const final = await f.run('two',spec=>{if (spec.agent==='worker') f.write('second.txt','resumed after a valid correction');});
  assert.equal(final.phase,'approved');
  assert.equal(final.corrections,1);
  only(f,...calls,'two:worker-1','two:reviewer-1');
});

test('milestone refuses a missing receipt suffix even when the workspace matches the earlier checkpoint',async t=>{
  const f = fixture(t);
  const first = await f.one();
  const result = await f.run('two',({key},_child,value)=>{
    if (key==='worker-1') f.write('second.txt','to be removed');
    if (key==='reviewer-1') Object.assign(value,{verdict:'changes_requested',findings:'synthetic correction'});
    if (key==='worker-2') throw new ChildNotDispatchedError();
  });
  assert.equal(result.corrections,1);
  assert.equal(f.active(),false);
  rmSync(join(f.cwd,'second.txt'));
  assert.equal(revision(f.cwd).revision,first.revision);
  for (const file of readdirSync(f.journal).sort().slice(3)) rmSync(join(f.journal,file));
  await assert.rejects(f.run('two'),/checkpoint/);
  assert.equal(f.approvals.length,2);
});

test('milestone lost or replayed child results cannot authorize another writer or task',async t=>{
  for (const fault of ['lost reply','cross-task duplicate id']) await t.test(fault,async sub=>{
    const f = fixture(sub);
    let prior;
    await f.run('one',(spec,child)=>{
      if (spec.agent==='worker') { f.write('first.txt','first change'); prior = child.runId; }
    });
    const result = await f.run('two',(spec,child)=>{
      assert.equal(spec.agent,'worker');
      f.write('second.txt','preserve uncertain writer output');
      if (fault==='lost reply') throw new Error('secret transport details');
      child.runId = prior;
    });
    assert.equal(result.reason,'child_evidence_uncertain');
    assert.equal(f.active(),true);
    assert.equal(f.records().at(-1).kind,'intent');
    await assert.rejects(f.run('two'),/already claimed/);
    await assert.rejects(implement({cwd:f.cwd,agentDir:f.agentDir,id:'standalone',task:'other task',confirm:()=>true,
      launch:()=>assert.fail('M4 writer entered during unresolved M5 writer')}));
    assert.equal(f.read('second.txt'),'preserve uncertain writer output');
    absent(f,f.report);
  });
});

test('milestone interruption during the fixed Node check leaves intent and claim', {timeout:10000},async t=>{
  const plan = planFixture();
  plan.tasks[0].files=['unit.test.cjs'];
  const f = fixture(t,plan);
  const controller = new AbortController();
  const marker = join(f.cwd,'../test-started');
  const timer = setInterval(()=>{ if (existsSync(marker)) controller.abort(); },20);
  t.after(()=>clearInterval(timer));
  const result = await f.run('one',()=>f.write('unit.test.cjs',
    `require('fs').writeFileSync('../test-started','1'); setTimeout(()=>{},5000);`),{signal:controller.signal});
  assert.equal(result.reason,'interrupted');
  assert(existsSync(marker));
  assert.equal(f.active(),true);
  assert.equal(f.records().at(-1).kind,'intent');
  only(f,'one:worker-1');
  await assert.rejects(f.run(),/already claimed/);
});

test('milestone retains interrupted intent for oversized Node stdout', {timeout:10000},async t=>{
  const plan = planFixture();
  plan.tasks[0].files=['unit.test.cjs'];
  const f = fixture(t,plan);
  const result = await f.run('one',()=>f.write('unit.test.cjs',
    `console.log('o'.repeat(9*1024*1024)); setTimeout(()=>{},5000);`));
  assert.equal(result.reason,'interrupted');
  assert(f.active());
  assert.equal(f.records().at(-1).kind,'intent');
  assert.equal(result.corrections,0);
  only(f,'one:worker-1');
  await assert.rejects(f.run(),/already claimed/);
  absent(f,f.report);
});

test('milestone shares M4 serialization even while a confirmed attempt is still running',async t=>{
  const f = fixture(t);
  const result = await implement({cwd:f.cwd,agentDir:f.agentDir,id:'standalone',task:'parallel writer prohibited',confirm:()=>true,
    launch:async spec=>{
      await assert.rejects(f.run(),/already claimed/);
      return {ok:true,key:spec.key,agent:spec.agent,resolvedContext:'fresh',runId:randomUUID(),structuredOutput:{status:'blocked'}};
    }});
  assert.equal(result.reason,'worker_not_completed');
  assert.equal(f.active(),false);
  assert.equal((await f.one()).phase,'paused');
});

test('milestone never clobbers a report or uses an unapproved destination',async t=>{
  for (const name of ['preexisting report','preexisting link','already tracked report','not ignored','appeared during final check']) {
    await t.test(name,async sub=>{
      const plan = planFixture();
      if (name==='appeared during final check') plan.tasks[1].files=['unit.test.cjs'];
      const f = fixture(sub,plan,name==='not ignored' ? '' : undefined);
      const sentinel = 'preserve me';
      if (name==='appeared during final check') {
        await f.one();
        const result = await f.run('two',spec=>{
          if (spec.agent==='worker') f.write('unit.test.cjs',green+`const fs=require('fs');
            if (fs.existsSync('../seen')) fs.writeFileSync('${f.report}','${sentinel}'); else fs.writeFileSync('../seen','1');`);
        });
        assert.equal(result.reason,'invalid_evidence_or_drift');
        assert.equal(f.read(f.report),sentinel);
        assert.equal(f.records().at(-1).outcome,'blocked');
        return;
      }
      if (name==='preexisting link') {
        f.write('private.txt',sentinel);
        symlinkSync('../private.txt',join(f.cwd,f.report));
      } else if (name!=='not ignored') f.write(f.report,sentinel);
      if (name==='already tracked report') {
        f.git('add','-f',f.report);
        f.git('commit','-qm','tracked report');
        rmSync(join(f.cwd,f.report));
      }
      await assert.rejects(f.run());
      only(f);
      assert.deepEqual(f.approvals,[]);
      if (['preexisting report','preexisting link'].includes(name)) assert.equal(f.read(f.report),sentinel);
      else absent(f,f.report);
    });
  }
});
