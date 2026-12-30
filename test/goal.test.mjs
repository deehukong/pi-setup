import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {executeGoal} from '../workflows/goal.mjs';
import {goalControl,goalStore,inspectGoal,parseGoal} from '../workflows/goal-state.mjs';
import {claimImplementationProject,implementationProjectRoot,implement} from '../workflows/implementation.mjs';

const objective='Return the number 42 and explain the answer.';
const code='module.exports = 42;', docs='The answer is 42.';
const first={id:'answer',milestone:'code',criterion:'implement 42',files:['answer.cjs']};
const second={id:'explain',milestone:'docs',criterion:'explain 42',files:['README.md']};
const plan={criteria:['return 42','explain 42'],scope:['answer.cjs','README.md'],tasks:[first,second],sources:['unit.test.cjs']};
const edits=(path,before,after)=>JSON.stringify([{path,before,after}]);
const cite=(index,path,quote)=>({index,path,line:1,quote,reason:`Observed requirement ${index}`});
const audit={verdict:'satisfied',criteria:[cite(1,'answer.cjs',code),cite(2,'README.md',docs)],findings:[],limitations:['Local checks only']};

function fixture(t,suite=`require('node:test')('answer',()=>require('node:assert').equal(require('./answer.cjs'),42));`) {
  const home=realpathSync.native(mkdtempSync(join(tmpdir(),'goal ')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const cwd=join(home,'repo'), agentDir=join(home,'agent');
  mkdirSync(cwd);
  const git=(...args)=>execFileSync('git',args,{cwd,stdio:'pipe',env:{HOME:home,PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1'}});
  const write=(path,text)=>{ writeFileSync(join(cwd,path),text); chmodSync(join(cwd,path),0o644); };
  const read=path=>readFileSync(join(cwd,path),'utf8');
  git('init','--quiet','--template=');
  write('answer.cjs','module.exports = 0;\n');
  write('unit.test.cjs',suite);
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','fixture');
  const root=implementationProjectRoot(cwd,agentDir), active=join(root,'active');
  const calls=[],approvals=[];
  const options={cwd,agentDir,assertSession:()=>{},objective};
  const state=()=>goalStore(root).prior;
  const control=action=>goalControl(options,action);
  const run=(hook=()=>{},overrides={})=>executeGoal({...options,confirm:(kind,s)=>{
    approvals.push(kind);
    s.objective='mutated consent copy';
    return true;
  },launch:async (spec,verify)=>{
    verify();
    const {agent,task}=spec;
    calls.push(agent);
    assert.equal(spec.context,'fresh');
    assert.equal(spec.agentScope,'user');
    assert.match(task,/Return the number 42/);
    const s=state();
    assert.equal(s.phase,'running');
    assert.equal(s.stage,agent);
    assert.equal(s.run,readFileSync(active,'utf8'));
    const value=agent==='planner'?{plan:JSON.stringify(plan)}:agent==='worker'?{status:'completed',edits:s.pending[0].id==='answer'?
      edits('answer.cjs','module.exports = 0;',code):edits('README.md','',docs+'\n')}:
      agent==='reviewer'?{revision:/Review revision (\w+)/.exec(task)[1],verdict:'approve',findings:''}:
        {revision:/Audit binding (\w+)/.exec(task)[1],audit:JSON.stringify(audit)};
    const result={agent,key:spec.key,runId:randomUUID(),reportedTokens:10,ok:true,resolvedContext:'fresh',structuredOutput:value};
    await hook({spec,agent,value,result,s});
    return result;
  },...overrides});
  return {root,cwd,agentDir,active,options,calls,approvals,read,write,control,run,state};
}

test('goal grammar has finite limits and rejects accidental control typos and duplicate flags',()=>{
  for (const action of ['pause','resume','stop','history','inspect','status']) assert.deepEqual(parseGoal(action),{action});
  const {limits}=parseGoal('--iterations=3 --tokens=7 --seconds=60 --parallelism=2 --failures=1 --corrections=0 --stalls=4 -- test');
  assert.equal(limits.tokens,7);
  for (const arg of ['','status id','--tokens=0 -- test','--tokens=1 --tokens=2 -- test','--corrections=3 -- test','--parallelism=3 -- test','--time=5 -- test','--seconds=5 test','--iterations=Infinity -- test']) assert.throws(()=>parseGoal(arg));
});

test('two milestones, fresh cumulative reviews, immutable criteria and independent final audit survive loss of chat context',async t=>{
  const f=fixture(t);
  let messages=['chat'];
  const result=await f.run(({s,spec,agent})=>{
    messages=[]; // No agent depends on a conversation projection or earlier leaf.
    assert.match(inspectGoal(f.options),/Project claimed/);
    if (agent==='reviewer' && s.completed.length) assert.match(spec.task,/implement 42/);
  });
  assert.deepEqual(messages,[]);
  assert.equal(result.phase,'completed',result.reason);
  assert.deepEqual(f.approvals,['planning','execution']);
  assert.deepEqual(f.calls,['planner','worker','reviewer','worker','reviewer','evidence-auditor']);
  assert.deepEqual(result.milestones,['code','docs']);
  assert.equal(result.objective,objective);
  assert.equal(result.tokens,60);
  assert.deepEqual(result.completed.map(r=>[r.tests.passed,r.finalTests.passed]),[[1,1],[1,1]]);
  assert.deepEqual(result.audits[0].criteria,audit.criteria);
  assert.equal(f.state().revision,result.revision);
  assert.deepEqual(f.state().plans[0].tasks,plan.tasks);
  assert.deepEqual(f.state().pending,[]);
  assert.equal(existsSync(f.active),false);
  await assert.rejects(f.run(undefined,{action:'resume'}),/not_resumable/);
  assert.match(inspectGoal(f.options,'inspect'),/Local checks only/);
});

test('dynamic replanning after all planned work passes addresses a fresh acceptance gap',async t=>{
  const f=fixture(t);
  const s=await f.run(({agent,s,value,spec})=>{
    if (agent==='planner') {
      if (s.plans.length) assert.match(spec.task,/No explanation/);
      value.plan=JSON.stringify({...plan,tasks:s.plans.length?[second]:[first]});
    }
    if (agent==='evidence-auditor') {
      if (!s.audits.length) value.audit=JSON.stringify({verdict:'replan',criteria:[],findings:['No explanation'],limitations:[]});
      else {
        assert.match(spec.task,/No explanation/);
        value.audit=JSON.stringify({...audit,resolutions:[cite(1,'README.md',docs)]});
      }
    }
  });
  assert.equal(s.phase,'completed',s.reason);
  assert.deepEqual(f.state().plans.map(p=>p.tasks),[[first],[second]]);
  assert.equal(s.corrections,1);
  assert.deepEqual(s.audits.map(a=>a.verdict),['replan','satisfied']);
  assert.equal(s.iterations,6);
});

test('a partial correction cannot drop unresolved prior audit findings on a subsequent approval',async t=>{
  const f=fixture(t);
  const result=await f.run(({agent,value,s,spec})=>{
    if (agent==='planner') value.plan=JSON.stringify({...plan,tasks:s.plans.length?[second]:[first]});
    if (agent!=='evidence-auditor') return;
    if (!s.audits.length) {
      value.audit=JSON.stringify({verdict:'replan',criteria:[],findings:['Missing docs','Missing example'],limitations:[]});
    } else {
      assert.match(spec.task,/Missing example/);
      value.audit=JSON.stringify({...audit,resolutions:[cite(1,'README.md',docs)]});
    }
  });
  assert.equal(result.phase,'blocked');
  assert.equal(result.reason,'missing_evidence');
  assert.equal(result.completed.length,2);
});

test('a reordered, renamed first task with a different tail does not evade the stall budget',async t=>{
  const f=fixture(t);
  const s=await f.run(({agent,value,s})=>{
    if (agent==='worker') value.edits='[]';
    if (agent==='planner' && s.plans.length) value.plan=JSON.stringify({...plan,tasks:[
      {files:first.files,criterion:' Implement  42 ',id:'different',milestone:'other'},{...second,criterion:'new docs'}]});
  },{limits:{stalls:2}});
  assert.equal(s.reason,'no_progress');
  assert.equal(s.failures.at(-1).kind,'repeated_strategy');
  assert.deepEqual(f.calls,['planner','worker','planner']);
});

test('failed real tests and an actionable rejection share two correction rounds and require new reviews',async t=>{
  const f=fixture(t);
  const s=await f.run(({agent,s,value,spec})=>{
    if (s.completed.length) return;
    if (agent==='worker') {
      if (!s.corrections) value.edits=edits('answer.cjs','0','17');
      if (s.corrections===1) {
        assert.match(spec.task,/required Node tests failed/);
        value.edits=edits('answer.cjs','17','6 * 7');
      }
      if (s.corrections===2) {
        assert.match(spec.task,/Use the literal/);
        value.edits=edits('answer.cjs','6 * 7','42');
      }
    }
    if (agent==='reviewer' && s.corrections===1) Object.assign(value,{verdict:'changes_requested',findings:'Use the literal'});
  });
  assert.equal(s.phase,'completed',s.reason);
  assert.equal(s.attempts[0].tests.failed,1);
  assert.equal(s.attempts[0].reviewer,undefined);
  assert.equal(s.attempts[1].findings,'Use the literal');
  assert.equal(s.corrections,2);
  assert.deepEqual(s.failures.map(x=>x.kind),['tests_failed','review_rejected']);
});

test('an approved task resets the stall comparison, but not the shared correction budget',async t=>{
  const f=fixture(t,`require('node:test')('answer and documentation',()=>{
    require('node:assert').equal(require('./answer.cjs'),42);
    const fs=require('node:fs');
    if (fs.existsSync('README.md')) require('node:assert').match(fs.readFileSync('README.md','utf8'),/42/);
  });`);
  const s=await f.run(({agent,s,value})=>{
    if (agent!=='worker') return;
    const fix=s.correcting;
    value.edits=s.pending[0].id==='answer' ? edits('answer.cjs',fix?'41':'0',fix?'42':'41') :
      edits('README.md',fix?'wrong':'',fix?docs:'wrong');
  },{limits:{stalls:1}});
  assert.equal(s.phase,'completed',s.reason);
  assert.deepEqual(s.failures.map(f=>f.kind),['tests_failed','tests_failed']);
  assert.equal(s.corrections,2);
  assert.equal(s.stalls,0);
});

test('pause persists, stale checkout or claim cannot resume, explicit reauthorization continues only remaining work',async t=>{
  const f=fixture(t);
  const paused=await f.run(({agent})=>{ if (agent==='worker') f.control('pause'); });
  assert.equal(paused.phase,'paused',paused.reason);
  assert.equal(paused.completed.length,1);
  assert.equal(existsSync(f.active),false);
  const resume=()=>f.run(undefined,{action:'resume',assertSession:()=>true});
  await assert.rejects(f.run(),/unfinished_goal/);
  f.write('answer.cjs','external');
  await assert.rejects(resume(),{reason:'stale_workspace'});
  f.write('answer.cjs',code+'\n');
  const other=claimImplementationProject(f.root);
  await assert.rejects(resume(),/project_claimed/);
  other.release();
  const done=await resume();
  assert.equal(done.phase,'completed',done.reason);
  assert.equal(done.id,paused.id);
  assert.equal(done.started,paused.started);
  assert.equal(done.tokens,60);
  assert.deepEqual(f.approvals,['planning','execution','resume']);
  assert.equal(f.calls.filter(x=>x==='worker').length,2);
});

test('no authority on decline; stop prevents applying a pending proposal; archived history remains available',async t=>{
  const f=fixture(t);
  assert.equal((await f.run(undefined,{confirm:()=>false})).phase,'cancelled');
  assert.equal(f.state(),undefined);
  const refused=await f.run(undefined,{confirm:kind=>kind==='planning'});
  assert.equal(refused.phase,'cancelled');
  const stopped=await f.run(({agent})=>{ if (agent==='worker') f.control('stop'); });
  assert.equal(stopped.phase,'stopped');
  assert.equal(f.read('answer.cjs'),'module.exports = 0;\n');
  assert.match(inspectGoal(f.options,'history'),new RegExp(refused.id));
  await assert.rejects(f.run(undefined,{action:'resume'}),/not_resumable/);
});

test('M4 and another goal cannot conflict; lost or replayed receipt retains intent and claim',async t=>{
  const f=fixture(t);
  const result=await f.run(async ({agent,s,result})=>{
    if (agent!=='worker') return;
    await assert.rejects(f.run(),/project_claimed/);
    await assert.rejects(implement({...f.options,id:'other',task:'unrelated',confirm:()=>true,launch:assert.fail}));
    result.runId=s.children[0].id;
  });
  assert.equal(result.reason,'child_evidence_uncertain');
  assert(existsSync(f.active));
  await assert.rejects(f.run(undefined,{action:'resume'}),/project_claimed/);
});

test('interruption during a child leaves an uncertain non-replayable operation across session restart',async t=>{
  const f=fixture(t);
  const abort=new AbortController();
  const result=await f.run(({agent})=>{ if (agent==='worker') { abort.abort(); throw Error('lost'); } },{signal:abort.signal});
  assert.equal(result.phase,'blocked');
  assert.equal(f.state().stage,'worker');
  assert(existsSync(f.active));
  await assert.rejects(f.run(),/project_claimed/);
});

for (const [reason,limits] of [['iteration_limit',{iterations:1}],['token_limit',{tokens:10}],['time_limit',{seconds:1}],
  ['correction_limit',{corrections:0}],['failure_limit',{failures:1}],['no_progress',{stalls:2}]]) {
  test(`bounded execution: ${reason}`,async t=>{
    const f=fixture(t);
    let clock=1;
    const s=await f.run(({agent,value})=>{
      clock+=1001;
      if (agent==='worker') value.edits='[]';
    },{limits,now:()=>clock});
    assert.equal(s.reason,reason);
    assert.equal(s.phase,reason==='no_progress'?'blocked':'exhausted');
    assert(!s.completed.length);
    if (reason==='no_progress') assert.deepEqual(f.calls,['planner','worker','planner']);
    assert(!existsSync(f.active));
  });
}

for (const [name,change,reason] of [
  ['empty audit',(v)=>v.audit=JSON.stringify({...audit,criteria:[]}),'missing_evidence'],
  ['false citation',v=>v.audit=JSON.stringify({...audit,criteria:[{...audit.criteria[0],quote:'not present'},audit.criteria[1]]}),'missing_evidence'],
  ['wrong binding',v=>v.revision='a'.repeat(64),'invalid_audit'],
  ['unresolved findings',v=>v.audit=JSON.stringify({...audit,findings:['unverified']}),'missing_evidence']
]) test(`all tasks approved cannot complete with ${name}`,async t=>{
  const f=fixture(t);
  const result=await f.run(({agent,value})=>{ if (agent==='evidence-auditor') change(value); });
  assert.equal(result.completed.length,2);
  assert.equal(result.reason,reason);
  assert.equal(result.phase,'blocked');
});

test('a skipped check is not pass evidence and no reviewer sees it',async t=>{
  const f=fixture(t,"require('node:test').skip('not run',()=>{});");
  const s=await f.run();
  assert.equal(s.phase,'blocked');
  assert.deepEqual(f.calls,['planner','worker']);
});

test('a worker cannot write another authorized task path; a replan cannot expand consent',async t=>{
  for (const replan of [false,true]) {
    const f=fixture(t);
    const s=await f.run(({agent,s,value})=>{
      if (agent==='worker') value.edits=replan?'[]':edits('README.md','','wrong');
      if (agent==='planner' && s.authorized) value.plan=JSON.stringify({...plan,scope:['another.txt']});
    });
    assert.equal(s.reason,replan?'authorization_change':'out_of_scope');
    assert.equal(existsSync(join(f.cwd,'README.md')),false);
  }
});

test('SIGKILL after persisted launch intent blocks even a new process without a session history',async t=>{
  const f=fixture(t);
  const url=new URL('../workflows/goal.mjs',import.meta.url).href;
  const result=spawnSync(process.execPath,['--input-type=module','-e',`
    import {executeGoal} from ${JSON.stringify(url)};
    await executeGoal({...${JSON.stringify(f.options)},assertSession:()=>{},confirm:()=>true,
      launch:(_,verify)=>{verify(); process.kill(process.pid,'SIGKILL');}});`],{timeout:10000});
  assert.equal(result.signal,'SIGKILL');
  assert.equal(f.state().stage,'planner');
  assert.equal(f.state().iterations,1);
  await assert.rejects(f.run(undefined,{action:'resume'}),/project_claimed/);
  assert(existsSync(f.active));
});

test('a stop crossing publication of a pause remains binding even during resume confirmation',async t=>{
  const f=fixture(t);
  const paused=await f.run(({agent})=>{ if (agent==='planner') f.control('pause'); });
  assert.equal(paused.phase,'paused');
  const s=await f.run(undefined,{action:'resume',confirm:()=>{
    // A second session observed running just before the pause and published
    // its already-admitted stop request just before the new claim.
    writeFileSync(join(f.root,`goal-${paused.id}.stop`),paused.id,{flag:'wx'});
    return true;
  }});
  assert.equal(s.phase,'stopped');
  assert.equal(f.state().phase,'stopped');
  assert.deepEqual(f.calls,['planner']);
});

test('a partial stop publication cannot consume or permanently strand a paused goal',async t=>{
  const f=fixture(t);
  const paused=await f.run(({agent})=>{ if (agent==='planner') f.control('pause'); });
  const stop=join(f.root,`goal-${paused.id}.stop`);
  await assert.rejects(f.run(undefined,{action:'resume',confirm:()=>{
    writeFileSync(stop,'',{flag:'wx'});
    return true;
  }}),/invalid_control/);
  assert.equal(f.state().phase,'paused');
  assert(!existsSync(f.active));
  assert(!existsSync(join(f.root,`goal-${paused.run}.consumed`)));
  writeFileSync(stop,paused.id);
  assert.equal(f.control('stop'),'stopped');
  assert.equal(f.state().phase,'stopped');
  assert.deepEqual(f.calls,['planner']);
});

test('stopping a paused goal cannot revive it or trigger new work',async t=>{
  const f=fixture(t);
  const s=await f.run(({agent})=>{ if (agent==='planner') f.control('pause'); });
  assert.equal(s.phase,'paused');
  const path=join(f.root,'goal.json'), previous=readFileSync(path);
  assert.equal(f.control('stop'),'stopped');
  assert.equal(f.state().phase,'stopped');
  await assert.rejects(f.run(undefined,{action:'resume'}),/not_resumable/);
  writeFileSync(path,previous);
  await assert.rejects(f.run(undefined,{action:'resume'}),/pause_already_consumed/);
  assert.deepEqual(f.calls,['planner']);
});

test('two optional auditors must both settle and agree; a single blocker vetoes completion',async t=>{
  const f=fixture(t);
  const both=Promise.withResolvers();
  const s=await f.run(async ({agent,spec,value})=>{
    if (agent!=='evidence-auditor') return;
    if (spec.key.endsWith('-second')) {
      both.resolve();
      value.audit=JSON.stringify({verdict:'blocked',criteria:[],findings:['cannot verify'],limitations:[]});
    } else await both.promise;
  },{limits:{parallelism:2}});
  assert.equal(s.reason,'unverified');
  assert.equal(s.audits.length,2);
  assert.equal(s.tokens,70);
  assert(!existsSync(f.active));
});

test('a corrupted checkpoint cannot resume, claim historical completion or reset counters',async t=>{
  const f=fixture(t);
  await f.run(({agent})=>{ if (agent==='planner') f.control('pause'); });
  const path=join(f.root,'goal.json'), doc=JSON.parse(readFileSync(path));
  doc.state.tokens=0;
  writeFileSync(path,JSON.stringify(doc));
  await assert.rejects(f.run(undefined,{action:'resume'}),/invalid_checkpoint/);
  assert.throws(()=>inspectGoal(f.options),/invalid_checkpoint/);
});
