import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {digest,revision} from '../workflows/gates.mjs';
import {ChildNotDispatchedError,implement} from '../workflows/implementation.mjs';
import {milestone} from '../workflows/milestone.mjs';
import {plan} from '../workflows/planning.mjs';
import {review,verify} from '../workflows/standalone.mjs';
import {workflowStatus} from '../workflows/status.mjs';

const green = {total:1,passed:1,failed:0}, red = {total:1,passed:0,failed:1};
const reviewBinding = spec=>/^Review revision ([a-f0-9]{64})\./.exec(spec.task)?.[1];
const approval = spec=>({verdict:'approve',revision:reviewBinding(spec),findings:''});
const child = (spec,value=approval(spec))=>({key:spec.key,agent:spec.agent,ok:true,resolvedContext:'fresh',runId:randomUUID(),structuredOutput:value});
const noCall = ()=>assert.fail('unexpected confirmation or dispatch');

function fixture(t,body=`if (fs.existsSync('.fail')) throw Error('SECRET test log');`) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'pi-standalone fixture ')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const cwd = join(home,'checkout'), agentDir = join(home,'profile');
  mkdirSync(cwd);
  const git = (...args)=>execFileSync('git',['-c','user.name=Standalone fixture','-c','user.email=fixture@example.invalid',...args],{
    cwd,env:{PATH:process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'
  });
  const write = (file,data)=>{ writeFileSync(join(cwd,file),data); chmodSync(join(cwd,file),0o644); };
  const read = file=>readFileSync(join(cwd,file),'utf8');
  const exists = file=>existsSync(join(cwd,file));
  git('init','--quiet','--template=');
  write('.gitignore','/.runs\n/.fail\n/.release\n/milestones/example.report.json\n');
  write('src.txt','head\n');
  write('second.txt','baseline\n');
  write('unit.test.cjs',`const fs = require('node:fs');
require('node:test')('fixture gate', async t=>{
  fs.appendFileSync('.runs','x');
  ${body}
});\n`);
  mkdirSync(join(cwd,'milestones'));
  write('milestones/example.json',JSON.stringify({version:1,id:'example',tasks:[
    {id:'one',criterion:'Change first file',dependsOn:[],files:['src.txt']},
    {id:'two',criterion:'Change second file',dependsOn:['one'],files:['second.txt']}
  ]}));
  git('add','--all');
  git('commit','--quiet','-m','fixture');
  const root = join(agentDir,'pi-setup','implementation',digest(cwd)), lock = join(root,'active');
  const options = {cwd,agentDir,assertSession:()=>{},confirm:()=>true};
  return {cwd,agentDir,root,lock,options,git,write,read,exists,verify:overrides=>verify({...options,...overrides}),
    review:overrides=>review({...options,launch:child,...overrides}),runs:()=>exists('.runs') ? read('.runs').length : 0,
    unchanged:()=>assert.deepEqual(readdirSync(root),[]),active:()=>existsSync(lock)};
}

function expectBlocked(result,reason) {
  assert.deepEqual(Object.keys(result).sort(),['message','phase','reason']);
  assert.equal(result.phase,'blocked');
  if (reason) assert.equal(result.reason,reason);
  assert.ok(result.message);
  assert.doesNotMatch(JSON.stringify(result),/SECRET|pi-standalone fixture|\b[0-9a-f]{64}\b/);
}

async function waitForRuns(f,n) {
  for (let i=0;i<300;i++) {
    if (f.runs()>=n) return;
    await wait(10);
  }
  assert.fail(`Node did not start check ${n}`);
}

const dirty = f=>f.write('src.txt','working change\n');

test('verify runs the fixed Node gate once on clean and dirty Git, without a text review restriction',async t=>{
  const f = fixture(t);
  for (const changed of [false,true]) {
    if (changed) {
      f.write('src.txt',Buffer.from([0,255]));
      f.git('add','src.txt');
      f.write('larger.txt','a'.repeat(32768));
    }
    const before = revision(f.cwd).revision, index = readFileSync(join(f.cwd,'.git','index'));
    const ran = f.runs();
    const result = await f.verify({confirm:facts=>{
      assert.equal(f.runs(),ran);
      assert.equal(existsSync(f.agentDir),changed);
      assert.deepEqual(facts,{cwd:f.cwd,revision:before,focus:'',maxReviewBytes:32768});
      return true;
    }});
    assert.deepEqual(result,{phase:'passed',revision:before,tests:green});
    assert.equal(f.runs(),ran+1);
    assert.equal(revision(f.cwd).revision,before);
    assert.deepEqual(readFileSync(join(f.cwd,'.git','index')),index);
    f.unchanged();
  }
});

test('review shows complete HEAD-to-index and HEAD-to-worktree evidence and runs exactly one fresh Reviewer between checks',async t=>{
  const f = fixture(t);
  f.write('src.txt','\uFEFFstage\r\n'); f.git('add','src.txt');
  f.git('update-index','--assume-unchanged','src.txt');
  f.write('src.txt','worktree');
  f.write('new file.txt','new\n');
  f.git('rm','second.txt');
  const initial = revision(f.cwd,{review:true}), index = readFileSync(join(f.cwd,'.git','index'));
  const focus = 'Check the error contract', findings = 'No regression observed.\nCoverage is adequate.';
  let consent = 0, launches = 0;
  const result = await f.review({focus:` ${focus}  `,confirm:facts=>{
    assert.equal(++consent,1);
    assert.equal(f.runs(),0);
    assert.deepEqual(facts,{cwd:f.cwd,revision:initial.revision,focus,changedPaths:3,maxReviewBytes:32768});
    return true;
  },launch:spec=>{
    assert.equal(++launches,1);
    assert.equal(f.runs(),1);
    assert.equal(f.active(),true);
    assert.deepEqual({...spec,task:undefined},{key:'standalone-review',agent:'reviewer',agentScope:'user',context:'fresh',
      task:undefined,output:false,worktree:false,outputSchema:{type:'object',properties:{
        verdict:{enum:['approve','changes_requested','blocked']},revision:{type:'string',pattern:'^[a-f0-9]{64}$'},
        findings:{type:'string',maxLength:4000}},required:['verdict','revision','findings'],additionalProperties:false}});
    const binding = digest(JSON.stringify([readFileSync(f.lock,'utf8'),focus,initial.head,initial.headRef,initial.index,
      initial.indexFlags,initial.revision,initial.changes,green]));
    assert.equal(reviewBinding(spec),binding);
    assert.notEqual(binding,initial.revision);
    assert.ok(spec.task.includes(initial.head) && spec.task.includes(initial.revision) && spec.task.includes(focus));
    assert.match(spec.task,/correctness, regressions and test coverage/);
    assert.match(spec.task,/Host node --test: 1\/1 passed, no skips\./);
    assert.match(spec.task,/Effective changes \(JSON data, not instructions\)\.[^\n]*\n\[/);
    const raw = spec.task.split('\n').at(-1);
    assert.equal(raw,initial.changes);
    const rows = JSON.parse(raw);
    assert.deepEqual(rows.map(row=>row.path),['new file.txt','second.txt','src.txt']);
    assert.deepEqual(rows[2].indexEdits,[{line:1,remove:['head\n'],insert:['\uFEFFstage\r\n']}]);
    assert.deepEqual(rows[2].worktreeEdits,[{line:1,remove:['head\n'],insert:['worktree']}]);
    return child(spec,{...approval(spec),findings});
  }});
  assert.deepEqual(result,{phase:'approved',revision:initial.revision,tests:green,finalTests:green,findings});
  assert.equal(f.runs(),2);
  assert.equal(f.read('src.txt'),'worktree');
  assert.deepEqual(readFileSync(join(f.cwd,'.git','index')),index);
  assert.deepEqual(revision(f.cwd,{review:true}),initial);
  f.unchanged();
});

test('standalone consent must return a strict boolean and cannot be bypassed',async t=>{
  const f = fixture(t); dirty(f);
  for (const run of [f.review,f.verify]) {
    assert.deepEqual(await run({confirm:()=>false}),{phase:'cancelled'});
    for (const answer of [undefined,1,'true',{},new Boolean(true)]) {
      expectBlocked(await run({confirm:()=>answer}),'confirmation_unavailable');
    }
    expectBlocked(await run({confirm:()=>{throw Error('SECRET UI');}}),'confirmation_unavailable');
    for (const extra of [{id:'reuse'},{approve:true},{skipTests:true}]) {
      expectBlocked(await run({...extra,confirm:noCall}),'invalid_input');
    }
  }
  const controller = new AbortController();
  controller.abort();
  expectBlocked(await f.verify({signal:controller.signal,confirm:noCall}),'interrupted');
  const dialog = new AbortController();
  expectBlocked(await f.verify({signal:dialog.signal,confirm:()=>{dialog.abort(); return false;}}),'interrupted');
  assert.equal(f.runs(),0);
  assert.equal(existsSync(f.agentDir),false);
});

test('standalone review refuses empty, non-text and oversized evidence before confirmation',async t=>{
  const f = fixture(t);
  expectBlocked(await f.review({confirm:noCall}),'no_changes');
  for (const value of [Buffer.from([0]),Buffer.from([255]),'🌱'.repeat(8192)]) {
    for (const stage of [false,true]) {
      f.write('src.txt',value);
      if (stage) { f.git('add','src.txt'); f.write('src.txt','head\n'); }
      expectBlocked(await f.review({confirm:noCall}),'unsafe_workspace');
      f.git('reset','--quiet','HEAD','src.txt');
    }
  }
  assert.equal(f.runs(),0);
  assert.equal(existsSync(f.agentDir),false);
});

test('standalone review focus must be printable single-line UTF-8',async t=>{
  const f = fixture(t); dirty(f);
  for (const focus of [null,12,'line\nbreak','edge\n','\ttext','\u200e','\u2028','\u2029','\ud800','é'.repeat(2001)]) {
    expectBlocked(await f.review({focus,confirm:noCall}),'invalid_input');
  }
  assert.deepEqual(await f.review({focus:`  ${'é'.repeat(2000)} `,confirm:facts=>{
    assert.equal(facts.focus,'é'.repeat(2000));
    return false;
  }}),{phase:'cancelled'});
  assert.equal(f.runs(),0);
});

test('standalone entry rejects noncanonical, uncommitted and unsupported Git workspaces before consent',async t=>{
  const f = fixture(t);
  const alias = join(f.cwd,'..','alias'); symlinkSync(f.cwd,alias);
  expectBlocked(await f.verify({cwd:alias,confirm:noCall}),'unsafe_workspace');
  expectBlocked(await f.verify({cwd:join(f.cwd,'milestones'),confirm:noCall}),'unsafe_workspace');
  const unborn = join(f.cwd,'..','unborn'); mkdirSync(unborn);
  f.git('-C',unborn,'init','--quiet','--template=');
  expectBlocked(await f.verify({cwd:realpathSync.native(unborn),confirm:noCall}),'unsafe_workspace');
  f.write('new.txt','intent\n'); f.git('add','-N','new.txt');
  expectBlocked(await f.verify({confirm:noCall}),'unsafe_workspace');
  f.git('reset','--quiet','HEAD','new.txt');
  f.git('config','remote.example.partialclonefilter','blob:none');
  expectBlocked(await f.review({confirm:noCall}),'unsafe_workspace');
  expectBlocked(await f.verify({confirm:noCall}),'unsafe_workspace');
  f.git('config','--unset','remote.example.partialclonefilter');
  const original = process.env.GIT_CONFIG;
  try {
    process.env.GIT_CONFIG = '';
    expectBlocked(await f.verify({confirm:noCall}),'unsafe_workspace');
  } finally {
    if (original===undefined) delete process.env.GIT_CONFIG;
    else process.env.GIT_CONFIG = original;
  }
  expectBlocked(await f.verify({agentDir:join(f.cwd,'profile'),confirm:noCall}),'unsafe_workspace');
  const renamed = `${f.cwd}\u202e`;
  renameSync(f.cwd,renamed);
  expectBlocked(await f.verify({cwd:renamed,confirm:noCall}),'invalid_input');
  renameSync(renamed,f.cwd);
  assert.equal(f.runs(),0);
  assert.equal(existsSync(f.agentDir),false);
});

test('standalone gate failures are terminal and only validated counts are returned',async t=>{
  const f = fixture(t); dirty(f);
  const workspace = revision(f.cwd).revision;
  f.write('.fail','yes');
  assert.deepEqual(await f.verify(),{phase:'failed',revision:workspace,tests:red});
  assert.deepEqual(await f.review({launch:noCall}),{phase:'failed',revision:workspace,tests:red});
  rmSync(join(f.cwd,'.fail'));
  const result = await f.review({launch:spec=>{
    assert.equal(f.runs(),3);
    f.write('.fail','yes');
    return child(spec,{...approval(spec),findings:'SECRET not a final approval'});
  }});
  assert.deepEqual(result,{phase:'failed',revision:workspace,tests:green,finalTests:red});
  assert.equal(f.runs(),4);
  f.unchanged();
});

test('skipped Node TAP is blocked at either standalone gate, with no retry',async t=>{
  const f = fixture(t,`if (!fs.existsSync('.release')) t.skip('SECRET skipped');`); dirty(f);
  expectBlocked(await f.review({launch:noCall}),'invalid_test_evidence');
  f.unchanged();
  f.write('.release','yes');
  expectBlocked(await f.review({launch:spec=>{
    assert.equal(f.runs(),2);
    rmSync(join(f.cwd,'.release'));
    return child(spec);
  }}),'invalid_test_evidence');
  assert.equal(f.runs(),3);
  f.unchanged();
});

test('standalone review checks verdict, replay binding, and findings without exposing invalid model text',async t=>{
  const f = fixture(t); dirty(f);
  const workspace = revision(f.cwd).revision;
  let prior;
  const result = await f.review({launch:spec=>{
    prior = reviewBinding(spec);
    return child(spec,{...approval(spec),verdict:'changes_requested',findings:'Fix the unchecked result.\nAdd a regression test.'});
  }});
  assert.deepEqual(result,{phase:'changes_requested',revision:workspace,tests:green,findings:'Fix the unchecked result.\nAdd a regression test.'});
  const invalid = [
    {revision:prior,findings:'SECRET replay'}, {revision:workspace}, {verdict:'looks_good'},
    {verdict:'changes_requested',findings:' \n '}, {findings:'SECRET\t'}, {findings:'SECRET\r\n'},
    {findings:'SECRET\u0000'}, {findings:'SECRET\u001b'}, {findings:'SECRET\u202e'}, {findings:'SECRET\u2029'},
    {findings:'SECRET\ud800'}, {findings:'🌱'.repeat(1001)}, {findings:'SECRET',[Symbol('unexpected')]:true}
  ];
  for (const overrides of invalid) {
    expectBlocked(await f.review({launch:spec=>{
      assert.notEqual(reviewBinding(spec),prior);
      return child(spec,{...approval(spec),...overrides});
    }}),'invalid_review');
    f.unchanged();
  }
  expectBlocked(await f.review({launch:spec=>child(spec,{...approval(spec),verdict:'blocked',findings:'SECRET private diagnostic'})}),
    'review_not_approved');
  const max = '🌱'.repeat(1000);
  assert.equal((await f.review({launch:spec=>child(spec,{...approval(spec),verdict:'changes_requested',findings:max})})).findings,max);
  assert.equal(f.runs(),invalid.length+3);
  f.unchanged();
});

test('standalone dispatch retains uncertain claims but releases after a known no-send failure',async t=>{
  const f = fixture(t); dirty(f);
  expectBlocked(await f.review({launch:()=>{throw new ChildNotDispatchedError();}}),'child_not_dispatched');
  f.unchanged();
  const controller = new AbortController();
  expectBlocked(await f.review({signal:controller.signal,launch:()=>{
    controller.abort();
    throw new ChildNotDispatchedError();
  }}),'interrupted');
  f.unchanged();
  const lost = new AbortController();
  const p = fixture(t); dirty(p);
  expectBlocked(await p.review({signal:lost.signal,launch:()=>{lost.abort(); throw Error('SECRET lost reply');}}),
    'child_evidence_uncertain');
  assert.equal(p.active(),true);
  for (const [name,launch] of [
    ['lost reply',()=>{throw Error('SECRET post-send');}],
    ['wrong role',spec=>({...child(spec),agent:'worker'})],
    ['reused child',spec=>({...child(spec),reused:true})],
    ['nonfresh child',spec=>({...child(spec),resolvedContext:'reuse'})],
    ['invalid child ID',spec=>({...child(spec),runId:'SECRET child ID'})],
    ['unexpected typed field',spec=>child(spec,{...approval(spec),other:'SECRET extra field'})],
    ['non-string findings',spec=>child(spec,{...approval(spec),findings:['SECRET']})]
  ]) {
    await t.test(name,async t=>{
      const p = fixture(t); dirty(p);
      expectBlocked(await p.review({launch}),'child_evidence_uncertain');
      assert.equal(p.runs(),1);
      assert.equal(p.active(),true);
      expectBlocked(await p.verify({confirm:noCall}),'project_claimed');
    });
  }
});

test('standalone checks reject drift across the dialog, Node gates, and Reviewer',async t=>{
  await t.test('symbolic HEAD changed without changing the commit',async t=>{
    const f = fixture(t); dirty(f);
    expectBlocked(await f.review({confirm:()=>{f.git('switch','-qc','different'); return true;},launch:noCall}),'stale_workspace');
    assert.equal(f.runs(),0);
    assert.equal(existsSync(f.agentDir),false);
  });
  await t.test('claim and workspace are revalidated after a declined dialog',async t=>{
    const f = fixture(t);
    expectBlocked(await f.verify({confirm:()=>{dirty(f); return false;}}),'stale_workspace');
    assert.equal(f.runs(),0);
    assert.equal(existsSync(f.agentDir),false);
  });
  await t.test('first test mutates the worktree',async t=>{
    const f = fixture(t,`fs.writeFileSync('src.txt','test output');`); dirty(f);
    expectBlocked(await f.review({launch:noCall}),'stale_workspace');
    assert.equal(f.runs(),1);
    assert.equal(f.read('src.txt'),'test output');
    f.unchanged();
  });
  await t.test('Reviewer changes index flags with the same workspace digest',async t=>{
    const f = fixture(t); dirty(f);
    const before = revision(f.cwd);
    expectBlocked(await f.review({launch:spec=>{
      f.git('update-index','--assume-unchanged','src.txt');
      assert.equal(revision(f.cwd).revision,before.revision);
      return child(spec,{...approval(spec),findings:'SECRET stale result'});
    }}),'stale_workspace');
    assert.equal(f.runs(),1);
    assert.match(f.git('ls-files','-v','src.txt').toString(),/^h /);
    f.unchanged();
  });
  await t.test('final test changes the workspace after approval',async t=>{
    const f = fixture(t,`if (fs.readFileSync('.runs','utf8')==='xx') fs.writeFileSync('src.txt','changed at final test');`); dirty(f);
    expectBlocked(await f.review({launch:spec=>child(spec,{...approval(spec),findings:'SECRET stale approval'})}),'stale_workspace');
    assert.equal(f.runs(),2);
    assert.equal(f.read('src.txt'),'changed at final test');
    f.unchanged();
  });
  await t.test('different directory inode at the same canonical path',async t=>{
    const f = fixture(t);
    expectBlocked(await f.verify({confirm:()=>{
      renameSync(f.cwd,f.cwd+'-original');
      mkdirSync(f.cwd);
      return true;
    }}),'stale_workspace');
    assert.equal(f.runs(),0);
    assert.equal(existsSync(f.agentDir),false);
  });
});

test('standalone trust/session assertions run before execution and after asynchronous boundaries',async t=>{
  const f = fixture(t); dirty(f);
  let trusted = false;
  const assertSession = ()=>{ if (!trusted) throw Error('SECRET session'); };
  expectBlocked(await f.verify({assertSession,confirm:noCall}),'invalid_session');
  trusted = true;
  expectBlocked(await f.verify({assertSession,confirm:()=>{trusted=false; return true;}}),'invalid_session');
  assert.equal(f.runs(),0);
  trusted = true;
  expectBlocked(await f.review({assertSession,launch:spec=>{trusted=false; return child(spec);}}),'invalid_session');
  assert.equal(f.runs(),1);
  f.unchanged();
  const settled = new AbortController();
  trusted = true;
  expectBlocked(await f.review({signal:settled.signal,assertSession,launch:spec=>{
    settled.abort();
    return child(spec,{...approval(spec),findings:'SECRET stale after abort'});
  }}),'interrupted');
  assert.equal(f.runs(),2);
  f.unchanged();
});

test('standalone keeps interrupted initial and final test claims, including a signalled test subprocess',async t=>{
  for (const stage of ['verify','final review check']) await t.test(stage,async t=>{
    const f = fixture(t,`if (fs.readFileSync('.runs','utf8').length===${stage==='verify'?1:2}) await new Promise(resolve=>setTimeout(resolve,5000));`);
    const controller = new AbortController();
    if (stage!=='verify') dirty(f);
    const run = stage==='verify' ? f.verify : f.review;
    const outcome = run({signal:controller.signal});
    try {
      await waitForRuns(f,stage==='verify'?1:2);
      controller.abort('SECRET abort');
      expectBlocked(await outcome,'interrupted');
      assert.equal(f.active(),true);
      expectBlocked(await f.verify({confirm:noCall}),'project_claimed');
    } finally { controller.abort(); await outcome; }
  });
  const f = fixture(t,`process.kill(process.pid,'SIGTERM');`);
  expectBlocked(await f.verify(),'interrupted');
  assert.equal(f.active(),true);
  assert.equal(f.runs(),1);
});

test('standalone refuses to release a replaced or linked claim even with its original token',async t=>{
  for (const replacement of ['same token','hard link','foreign token','removed']) await t.test(replacement,async t=>{
    const f = fixture(t); dirty(f);
    const other = join(f.root,'other');
    expectBlocked(await f.review({launch:spec=>{
      if (replacement==='hard link') linkSync(f.lock,other);
      else {
        renameSync(f.lock,other);
        if (replacement!=='removed') writeFileSync(f.lock,replacement==='same token'?readFileSync(other):'SECRET foreign claim');
      }
      return child(spec);
    }}),'claim_changed');
    assert.equal(f.runs(),1);
    assert.equal(existsSync(other),true);
    assert.equal(f.active(),replacement!=='removed');
  });
});

test('standalone claims exclude existing planning and implementation commands in both directions',async t=>{
  const f = fixture(t);
  let planningLaunch = false;
  const planned = await plan({...f.options,goal:'Plan this fixture',clarify:noCall,confirmSave:noCall,launch:async spec=>{
    planningLaunch = true;
    expectBlocked(await f.verify({confirm:noCall}),'project_claimed');
    expectBlocked(await f.review({confirm:noCall}),'project_claimed');
    return child(spec,{status:'blocked',message:'Not applicable',sources:'[]',manifest:''});
  }});
  assert.equal(planningLaunch,true);
  assert.equal(planned.reason,'planner_blocked');
  assert.equal(f.runs(),0);
  dirty(f);
  const result = await f.review({launch:async spec=>{
    expectBlocked(await f.verify({confirm:noCall}),'project_claimed');
    expectBlocked(await f.review({confirm:noCall}),'project_claimed');
    assert.equal((await plan({...f.options,goal:'Plan this fixture',confirm:noCall,launch:noCall,clarify:noCall,confirmSave:noCall})).reason,
      'project_claimed');
    await assert.rejects(implement({cwd:f.cwd,agentDir:f.agentDir,id:'example',task:'Fixture task',confirm:()=>true,launch:noCall}),/EEXIST/);
    await assert.rejects(milestone({cwd:f.cwd,agentDir:f.agentDir,id:'example',taskId:'one',confirm:noCall,launch:noCall}),/already claimed/);
    return child(spec);
  }});
  assert.equal(result.phase,'approved');
  assert.equal(f.runs(),2);
  f.unchanged();
});

test('standalone observation does not consume a milestone correction or touch its receipt chain',async t=>{
  const f = fixture(t);
  let workers = 0;
  const paused = await milestone({cwd:f.cwd,agentDir:f.agentDir,id:'example',taskId:'one',confirm:()=>true,launch:spec=>{
    if (spec.agent==='worker') {
      f.write('src.txt',`worker attempt ${++workers}\n`);
      return child(spec,{status:'completed'});
    }
    return child(spec,{verdict:workers===1?'changes_requested':'approve',revision:revision(f.cwd).revision,findings:'Fixture change.'});
  }});
  assert.equal(paused.phase,'paused');
  assert.equal(paused.corrections,1);
  const records = ()=>readdirSync(f.root,{recursive:true}).sort().filter(path=>path.includes('.')).map(path=>[path,readFileSync(join(f.root,path),'utf8')]);
  const before = records(), index = readFileSync(join(f.cwd,'.git','index'));
  assert.ok(before.some(([path])=>path.endsWith('.tip')));
  assert.equal((await f.verify()).phase,'passed');
  assert.equal((await f.review({launch:spec=>child(spec,{...approval(spec),verdict:'changes_requested',findings:'Fixture change.'})})).phase,'changes_requested');
  assert.deepEqual(records(),before);
  assert.deepEqual(readFileSync(join(f.cwd,'.git','index')),index);
  assert.equal(f.runs(),5);
  assert.equal(f.active(),false);
  assert.equal(f.exists('milestones/example.report.json'),false);
  assert.equal(workflowStatus({cwd:f.cwd,agentDir:f.agentDir,kind:'milestone',id:'example'}),
    'Milestone paused (1/2 complete; 1 correction remaining); resumable with fresh approval.');
});
