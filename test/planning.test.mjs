import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest} from '../workflows/gates.mjs';
import {ChildNotDispatchedError,claimImplementationProject} from '../workflows/implementation.mjs';
import {milestone} from '../workflows/milestone.mjs';
import {plan,plannerSpec} from '../workflows/planning.mjs';

const goal = 'Reject empty input and preserve valid input';
const manifest = 'milestones/input.json';
const report = 'milestones/input.report.json';
const draft = () => ({id:'input',tasks:[
  {files:['src.js'],dependsOn:[],criterion:'Reject empty input with TypeError while preserving valid input.',id:'validate'}
],version:1});
const ready = (manifest=JSON.stringify(draft()),sources='["src.js","REQUIREMENTS.md"]') =>
  ({status:'ready',message:'Validate the input boundary',manifest,sources});
const question = 'Plan only input validation or include CLI errors as a separate milestone?';
const clarification = {status:'clarify',message:question,sources:'["unit.test.cjs"]',manifest:''};
const reviewRevision = spec=>/^Review revision ([a-f0-9]{64})\./.exec(spec.task)?.[1];
const child = (spec,structuredOutput) => ({key:spec.key,agent:spec.agent,ok:true,resolvedContext:'fresh',runId:randomUUID(),structuredOutput});
const approval = spec => ({verdict:'approve',revision:reviewRevision(spec),findings:''});

function fixture(t,ignore='/.test-ran\n') {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'pi-plan test ')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const cwd=join(home,'project'), agentDir=join(home,'profile');
  mkdirSync(cwd);
  const git = (...args)=>execFileSync('git',['-c','user.name=Planning fixture','-c','user.email=test@example.invalid',...args],{
    cwd,env:{PATH:process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'
  }).toString('utf8');
  const write = (path,data)=>{
    writeFileSync(join(cwd,path),data);
    chmodSync(join(cwd,path),0o644);
  };
  const read = path=>readFileSync(join(cwd,path),'utf8');
  const exists = path=>existsSync(join(cwd,path));
  git('init','--quiet','--template=');
  mkdirSync(join(cwd,'.git','info'),{recursive:true});
  write('.gitignore',ignore);
  write('REQUIREMENTS.md','Fixture requirements; do not replace.\n');
  write('src.js','module.exports = input => input;\n');
  write('unit.test.cjs',`require('node:test')('fixture',()=>{require('node:fs').writeFileSync('.test-ran','yes');});\n`);
  git('add','--','.gitignore','REQUIREMENTS.md','src.js','unit.test.cjs');
  git('commit','--quiet','-m','fixture');
  const head = git('rev-parse','HEAD');
  const root = join(agentDir,'pi-setup','implementation',digest(cwd));
  const calls = [], previews = [];
  const run = (overrides={})=>plan({cwd,agentDir,goal,assertSession:()=>{},
    confirm:facts=>{ calls.push('confirm'); assert.equal(facts.goal,goal); assert.equal(facts.cwd,cwd); return true; },
    clarify:()=>{assert.fail('Unexpected clarification');},
    launch:async spec=>{
      calls.push(spec.key);
      assert.equal(spec.agentScope,'user');
      assert.equal(spec.context,'fresh');
      assert.equal(spec.output,false);
      assert.equal(spec.worktree,false);
      assert.equal(spec.outputSchema.additionalProperties,false);
      assert.match(spec.agent,/^(planner|reviewer)$/);
      return child(spec,spec.agent==='planner' ? ready() : approval(spec));
    },
    confirmSave:facts=>{ calls.push('save'); previews.push(facts); return true; },...overrides});
  const active = ()=>existsSync(join(root,'active'));
  function unchanged() {
    assert.equal(git('rev-parse','HEAD'),head);
    assert.equal(git('diff','--cached','--name-only'),'');
    assert.equal(read('REQUIREMENTS.md'),'Fixture requirements; do not replace.\n');
    assert.equal(read('.gitignore'),ignore);
    assert.equal(exists(report),false);
    assert.equal(exists('.test-ran'),false);
  }
  return {cwd,agentDir,root,active,git,write,read,exists,run,calls,previews,unchanged};
}

function checkBlocked(result,reason) {
  assert.equal(result.phase,'blocked');
  assert.equal(result.reason,reason);
  assert.ok(result.message);
  assert.doesNotMatch(JSON.stringify(result),/SECRET|pi-plan test/);
}

const candidate = output=>async spec=>child(spec,spec.agent==='planner' ? output : approval(spec));

test('M19 planning cannot drop or add checks between consent and draft review',async t=>{
  const f = fixture(t), checks = 'python,swift';
  const mixed = {...draft(),version:2,checks};
  const output = ready(JSON.stringify(mixed));
  checkBlocked(await f.run({checks}),'invalid_manifest');
  checkBlocked(await f.run({launch:candidate(output)}),'invalid_manifest');
  const result = await f.run({checks,confirm:facts=>facts.checks===checks,launch:spec=>{
    assert.match(spec.task,/pytest.*swiftc/);
    return candidate(output)(spec);
  }});
  assert.equal(result.phase,'saved');
  assert.deepEqual(JSON.parse(f.read(manifest)),mixed);
  f.unchanged();
});

test('planning saves exactly the complete, independently reviewed preview, then M5 admits unchanged bytes',async t=>{
  const f = fixture(t);
  const result = await f.run();
  const text = f.read(manifest);
  assert.equal(result.phase,'saved');
  assert.deepEqual(f.calls,['confirm','planner-1','plan-review','save']);
  assert.deepEqual(readdirSync(f.root),[]);
  assert.deepEqual(Object.keys(JSON.parse(text)),['version','id','tasks']);
  assert.deepEqual(Object.keys(JSON.parse(text).tasks[0]),['id','criterion','dependsOn','files']);
  assert.deepEqual(JSON.parse(text),draft());
  assert.ok(text.endsWith('\n'));
  assert.deepEqual(result,{phase:'saved',manifest,report,id:'input',firstTask:'validate',needsIgnore:true,planDigest:digest(text),
    ...((statSync(join(f.cwd,manifest)).mode&0o777)===0o644 ? {} : {modeWarning:result.modeWarning})});
  assert.deepEqual(f.previews,[{cwd:f.cwd,revision:f.previews[0].revision,summary:ready().message,
    sources:['REQUIREMENTS.md','src.js'],manifest,text,bytes:Buffer.byteLength(text),planDigest:digest(text),report,needsIgnore:true}]);
  assert.match(f.previews[0].revision,/^[a-f0-9]{64}$/);
  assert.deepEqual(readdirSync(join(f.cwd,'milestones')),['input.json']);
  assert.equal(f.git('status','--porcelain'),'?? milestones/\n');
  f.unchanged();
  const execute = (confirm,launch=()=>assert.fail('M5 launched without admission'))=>
    milestone({cwd:f.cwd,agentDir:f.agentDir,id:result.id,taskId:result.firstTask,confirm,launch});
  await assert.rejects(execute(()=>assert.fail('Uncommitted draft admitted')),/committed plan/);

  // Only the fixture makes the operator's manual changes; planning neither stages nor launches M5.
  if (result.modeWarning) chmodSync(join(f.cwd,manifest),0o644);
  f.git('add','--',manifest);
  f.git('commit','--quiet','-m','approve the exact fixture plan');
  await assert.rejects(execute(()=>assert.fail('Missing ignore rule admitted')),/already be Git-ignored/);
  f.write('.gitignore',`/.test-ran\n/${report}\n`);
  f.git('add','--','.gitignore');
  f.git('commit','--quiet','-m','prepare the report ignore rule');
  assert.equal(f.git('show',`HEAD:${manifest}`),text);
  const executed = await execute(facts=>{
    assert.equal(facts.planDigest,result.planDigest);
    assert.equal(facts.taskId,result.firstTask);
    assert.deepEqual(facts.plan,draft());
    return true;
  },spec=>{
    if (spec.agent==='worker') {
      f.write('src.js','module.exports = input => { if (input === "") throw new TypeError("empty input"); return input; };\n');
      return child(spec,{status:'completed'});
    }
    return child(spec,{...approval(spec),revision:/Review revision ([a-f0-9]{64})\./.exec(spec.task)[1]});
  });
  assert.equal(executed.phase,'approved');
  assert.equal(f.read(manifest),text);
  assert.equal(f.exists(report),true);
});

test('planning binds clarified scope, verified sources, exact candidate and Git baseline to a distinct fresh review',async t=>{
  const f = fixture(t);
  const ids = [], review = [];
  const run = ()=>f.run({clarify:facts=>{
    assert.deepEqual(facts,{question,round:1});
    return 'Plan input validation first; defer CLI errors.';
  },launch:spec=>{
    f.calls.push(spec.key);
    assert.equal(f.active(),true);
    let response;
    if (spec.key==='planner-1') response=clarification;
    else if (spec.key==='planner-2') {
      assert.ok(spec.task.includes(goal));
      assert.ok(spec.task.includes('Plan input validation first; defer CLI errors.'));
      assert.ok(spec.task.includes('unit.test.cjs'));
      response=ready();
    } else {
      assert.ok(spec.task.includes(goal));
      assert.ok(spec.task.includes('Plan input validation first; defer CLI errors.'));
      assert.ok(spec.task.includes(f.git('rev-parse','HEAD').trim()));
      assert.ok(spec.task.includes('"unit.test.cjs"'));
      review.push(spec);
      response=approval(spec);
    }
    const result = child(spec,response);
    ids.push(result.runId);
    return result;
  },confirmSave:facts=>{
    assert.ok(review.at(-1).task.endsWith(facts.text));
    assert.ok(review.at(-1).task.includes(facts.planDigest));
    assert.ok(review.at(-1).task.includes(facts.revision));
    assert.deepEqual(facts.sources,['REQUIREMENTS.md','src.js','unit.test.cjs']);
    return false;
  }});
  assert.equal((await run()).phase,'preview');
  assert.equal((await run()).phase,'preview');
  assert.deepEqual(f.calls,['confirm','planner-1','planner-2','plan-review','confirm','planner-1','planner-2','plan-review']);
  assert.equal(new Set(ids).size,6);
  assert.notEqual(reviewRevision(review[0]),reviewRevision(review[1]));
  assert.equal(f.exists('milestones'),false);
  assert.equal(f.active(),false);
  f.unchanged();
});

test('planning does not claim, launch or write on initial refusal',async t=>{
  const f = fixture(t);
  const result = await f.run({confirm:()=>false});
  assert.deepEqual(result,{phase:'cancelled'});
  assert.equal(existsSync(f.agentDir),false);
  assert.equal(f.exists('milestones'),false);
  assert.deepEqual(f.calls,[]);
  f.unchanged();
});

test('planning respects caller umask without changing existing project modes',async t=>{
  const f = fixture(t,`/.test-ran\n/${report}\n`);
  const prior = process.umask(0o077);
  try {
    const result = await f.run();
    assert.equal(result.phase,'saved');
    assert.equal(result.needsIgnore,false);
    assert.match(result.modeWarning,/M5 checks exact working file modes/);
    assert.equal(statSync(join(f.cwd,manifest)).mode&0o777,0o600);
    assert.equal(statSync(join(f.cwd,'milestones')).mode&0o777,0o700);
    assert.equal(statSync(join(f.cwd,'REQUIREMENTS.md')).mode&0o777,0o644);
  } finally { process.umask(prior); }
  f.unchanged();
});

test('planning bounds clarification and never dispatches after cancellation or a malformed answer',async t=>{
  for (const [name,answer,reason,rounds] of [
    ['cancel',undefined,undefined,1], ['blank',' ','invalid_answer',1],
    ['control','SECRET\u202e','invalid_answer',1],['bytes','é'.repeat(2001),'invalid_answer',1],
    ['unresolved','Select the first scope','clarifications_exhausted',2]
  ]) await t.test(name,async sub=>{
    const f = fixture(sub);
    const asked = [], launched = [];
    const result = await f.run({launch:spec=>{launched.push(spec.key); return child(spec,clarification);},
      clarify:facts=>{asked.push(facts); return answer;}});
    if (reason) checkBlocked(result,reason);
    else assert.equal(result.phase,'cancelled');
    assert.deepEqual(asked,Array.from({length:rounds},(_,i)=>({round:i+1,question})));
    assert.deepEqual(launched,Array.from({length:reason==='clarifications_exhausted' ? 3 : 1},(_,i)=>`planner-${i+1}`));
    assert.equal(f.previews.length,0);
    assert.equal(f.active(),false);
    assert.equal(f.exists('milestones'),false);
    f.unchanged();
  });
});

test('planning validates semantic typed output, exact tracked sources and shared M5 grammar',async t=>{
  const wire = mutate=>{ const data=draft(); mutate(data); return JSON.stringify(data); };
  for (const [name,output,reason] of [
    ['unknown status',{...ready(),status:'pass'},'invalid_planner_output'],
    ['blank summary',{...ready(),message:' '},'invalid_planner_output'],
    ['control in summary',{...ready(),message:'SECRET\u202e'},'invalid_planner_output'],
    ['non-ready with manifest',{...ready(),status:'clarify'},'invalid_planner_output'],
    ['no sources',ready(undefined,'[]'),'invalid_sources'],
    ['duplicate sources',ready(undefined,'["src.js","src.js"]'),'invalid_sources'],
    ['malformed sources',ready(undefined,'SECRET invalid'),'invalid_sources'],
    ['source alias',ready(undefined,'["SRC.JS"]'),'invalid_sources'],
    ['untracked citation',ready(undefined,'["SECRET.txt"]'),'invalid_sources'],
    ['path traversal citation',ready(undefined,'["../project/src.js"]'),'invalid_sources'],
    ['planner blocked',{status:'blocked',message:'SECRET provider data',sources:'[]',manifest:''},'planner_blocked'],
    ['multiple milestones',ready(JSON.stringify([draft(),draft()])),'invalid_manifest'],
    ['unsafe ID',ready(wire(p=>p.id='../SECRET')),'invalid_manifest'],
    ['unrecognized option',ready(wire(p=>p.parallel=true)),'invalid_manifest'],
    ['duplicate key',ready(JSON.stringify(draft()).replace('"version":1','"version":2,"v\\u0065rsion":1')),'invalid_manifest'],
    ['invalid JSON',ready('private SECRET fragment'),'invalid_manifest'],
    ['forward dependency',ready(wire(p=>p.tasks[0].dependsOn=['later'])),'invalid_manifest'],
    ['owned file alias',ready(wire(p=>p.tasks[0].files=['src.js','SRC.js'])),'invalid_manifest'],
    ['oversized UTF-8 criterion',ready(wire(p=>p.tasks[0].criterion='é'.repeat(501))),'invalid_manifest'],
    ['oversized wire manifest',ready(' '.repeat(24*1024)+JSON.stringify(draft())),'invalid_manifest'],
    ['oversized canonical manifest',ready(wire(p=>p.tasks=Array.from({length:32},(_,i)=>
      ({id:`task-${i}`,criterion:'x'.repeat(670),dependsOn:[],files:[`file-${i}.js`]})))),'invalid_manifest']
  ]) await t.test(name,async sub=>{
    const f = fixture(sub);
    const result = await f.run({launch:spec=>{assert.equal(spec.key,'planner-1'); return candidate(output)(spec);}});
    checkBlocked(result,reason);
    assert.equal(f.previews.length,0);
    assert.equal(f.active(),false);
    assert.equal(f.exists('milestones'),false);
  });
});

test('planning accepts the exact criterion UTF-8 byte limit',async t=>{
  const f = fixture(t);
  const input = draft();
  input.tasks[0].criterion='é'.repeat(500);
  const result = await f.run({launch:candidate(ready(JSON.stringify(input)))});
  assert.equal(result.phase,'saved');
  assert.equal(JSON.parse(f.read(manifest)).tasks[0].criterion,input.tasks[0].criterion);
});

test('planning rejects invalid, mismatched or replayed reviews with no correction or save',async t=>{
  for (const [name,alter,reason,held] of [
    ['negative verdict',value=>{value.structuredOutput.verdict='changes_requested';value.structuredOutput.findings='SECRET finding';},'review_not_approved',false],
    ['stale digest',value=>value.structuredOutput.revision=digest('SECRET'),'invalid_review',false],
    ['wrong verdict',value=>value.structuredOutput.verdict='pass','invalid_review',false],
    ['malformed findings',value=>value.structuredOutput.findings='SECRET\u001b','invalid_review',false],
    ['bad typed fields',value=>value.structuredOutput.extra='SECRET','child_evidence_uncertain',true],
    ['child receipt reuse',(value,runId)=>value.runId=runId,'child_evidence_uncertain',true],
    ['reused context',value=>value.reused=true,'child_evidence_uncertain',true]
  ]) await t.test(name,async sub=>{
    const f = fixture(sub);
    let runId;
    const result = await f.run({launch:spec=>{
      f.calls.push(spec.key);
      if (spec.agent==='planner') {
        const first = child(spec,ready());
        runId=first.runId;
        return first;
      }
      const value=child(spec,approval(spec));
      alter(value,runId);
      return value;
    }});
    checkBlocked(result,reason);
    assert.deepEqual(f.calls,['confirm','planner-1','plan-review']);
    assert.equal(f.active(),held);
    assert.equal(f.exists('milestones'),false);
  });
  await t.test('prior invocation approval',async sub=>{
    const f = fixture(sub);
    let previous;
    const first = await f.run({launch:spec=>child(spec,spec.agent==='planner' ? ready() : (previous=approval(spec))),confirmSave:()=>false});
    assert.equal(first.phase,'preview');
    checkBlocked(await f.run({launch:spec=>child(spec,spec.agent==='planner' ? ready() : previous)}),'invalid_review');
    assert.equal(f.active(),false);
    assert.equal(f.exists('milestones'),false);
  });
});

test('planning fails before consent on invalid workspace or concurrent project claim',async t=>{
  await t.test('already claimed',async sub=>{
    const f = fixture(sub);
    const claim = claimImplementationProject(f.root);
    checkBlocked(await f.run(),'project_claimed');
    assert.deepEqual(f.calls,[]);
    claim.release();
  });
  await t.test('uncommitted change',async sub=>{
    const f = fixture(sub);
    f.write('src.js','SECRET not committed\n');
    checkBlocked(await f.run(),'dirty_workspace');
    assert.deepEqual(f.calls,[]);
    assert.equal(existsSync(f.agentDir),false);
  });
  await t.test('noncanonical root',async sub=>{
    const f = fixture(sub);
    const alias = `${f.cwd}-alias`;
    symlinkSync(f.cwd,alias);
    checkBlocked(await f.run({cwd:alias}),'unsafe_workspace');
    assert.deepEqual(f.calls,[]);
  });
  await t.test('interrupted before admission',async sub=>{
    const f = fixture(sub);
    checkBlocked(await f.run({signal:AbortSignal.abort('SECRET')}),'interrupted');
    assert.deepEqual(f.calls,[]);
    assert.equal(existsSync(f.agentDir),false);
  });
  await t.test('unprintable goal',async sub=>{
    const f = fixture(sub);
    await assert.rejects(f.run({goal:'SECRET\u202e'}),error=>!error.message.includes('SECRET'));
    assert.deepEqual(f.calls,[]);
    assert.equal(existsSync(f.agentDir),false);
  });
});

test('planning revalidates Git, session, and claim after host and child boundaries',async t=>{
  for (const boundary of ['confirm','planner','clarify','reviewer','confirmSave']) await t.test(boundary,async sub=>{
    const f = fixture(sub);
    const controller = new AbortController();
    let invalid = false;
    const alter = ()=>{
      if (boundary==='confirm') f.git('switch','-q','-c','same-commit');
      else if (boundary==='planner') f.git('update-index','--assume-unchanged','src.js');
      else if (boundary==='clarify') invalid=true;
      else if (boundary==='reviewer') controller.abort('SECRET');
      else writeFileSync(join(f.root,'active'),'SECRET replaced claim');
    };
    const result = await f.run({signal:controller.signal,assertSession:()=>{if (invalid) throw new Error('SECRET');},
      confirm:()=>{if (boundary==='confirm') alter(); return true;},
      launch:spec=>{
        f.calls.push(spec.key);
        if (boundary===spec.agent) alter();
        return child(spec,spec.agent==='planner' ? boundary==='clarify' ? clarification : ready() : approval(spec));
      },clarify:()=>{alter(); return 'Only input validation';},
      confirmSave:()=>{alter(); return true;}});
    checkBlocked(result,{confirm:'stale_workspace',planner:'stale_workspace',clarify:'invalid_session',reviewer:'interrupted',confirmSave:'claim_changed'}[boundary]);
    assert.equal(f.active(),boundary==='confirmSave');
    assert.deepEqual(f.calls,boundary==='confirm' ? [] : ['planner-1',...(['reviewer','confirmSave'].includes(boundary) ? ['plan-review'] : [])]);
    assert.equal(f.exists('milestones'),false);
  });
});

test('planning releases an unsent claim but retains an uncertain claim and never retries',async t=>{
  for (const uncertain of [false,true]) await t.test(uncertain ? 'uncertain' : 'unsent',async sub=>{
    const f = fixture(sub);
    const result = await f.run({launch:spec=>{f.calls.push(spec.key); throw uncertain ? new Error('SECRET') : new ChildNotDispatchedError();}});
    checkBlocked(result,uncertain ? 'child_evidence_uncertain' : 'child_not_dispatched');
    assert.deepEqual(f.calls,['confirm','planner-1']);
    assert.equal(f.active(),uncertain);
    assert.equal(f.exists('milestones'),false);
    if (uncertain) checkBlocked(await f.run(),'project_claimed');
  });
});

test('planning plannerSpec declares exact fresh user-scoped typed output',()=>{
  const spec = plannerSpec('planner-1','goal');
  assert.deepEqual({...spec,outputSchema:undefined},{key:'planner-1',agent:'planner',agentScope:'user',context:'fresh',task:'goal',
    output:false,worktree:false,outputSchema:undefined});
  assert.deepEqual(spec.outputSchema.required,['status','message','sources','manifest']);
  assert.equal(spec.outputSchema.additionalProperties,false);
  assert.deepEqual(spec.outputSchema.properties.status.enum,['ready','clarify','blocked']);
  for (const schema of Object.values(spec.outputSchema.properties)) assert.equal(schema.type,'string');
});
test('planning refuses collisions, aliases, unsafe files, ignored destinations and consumed IDs before review',async t=>{
  for (const [name,setup,reason] of [
    ['existing manifest',f=>{mkdirSync(join(f.cwd,'milestones')); f.write(manifest,'preserve me');},'manifest_exists'],
    ['existing report',f=>{mkdirSync(join(f.cwd,'milestones')); f.write(report,'preserve me');},'report_exists'],
    ['ignored manifest',f=>f.write('.git/info/exclude',`/${manifest}\n`),'manifest_ignored'],
    ['ignored output',f=>f.write('.git/info/exclude','/src.js\n'),'unsafe_draft_workspace'],
    ['case directory alias',f=>mkdirSync(join(f.cwd,'Milestones')),'unsafe_draft_workspace'],
    ['case manifest alias',f=>{mkdirSync(join(f.cwd,'milestones')); f.write('milestones/Input.json','preserve me');},'unsafe_draft_workspace'],
    ['symlinked directory',f=>{mkdirSync(join(f.cwd,'outside')); symlinkSync('outside',join(f.cwd,'milestones'));},'unsafe_draft_workspace'],
    ['report hard link',f=>{mkdirSync(join(f.cwd,'milestones')); f.write('untouched','preserve me');
      linkSync(join(f.cwd,'untouched'),join(f.cwd,report));},'unsafe_draft_workspace'],
    ['consumed identity',f=>{mkdirSync(f.root,{recursive:true}); writeFileSync(join(f.root,`milestone-${digest('input')}.tip`),'bad evidence');},'unsafe_draft_workspace']
  ]) await t.test(name,async sub=>{
    const f = fixture(sub,'/.test-ran\n/milestones\n/Milestones\n/outside/\n/untouched\n');
    // Keep collision probes out of the Git diff, except the explicit ignore check.
    if (name==='ignored manifest' || name==='ignored output' || name==='consumed identity') {
      f.write('.gitignore','/.test-ran\n');
      f.git('add','--','.gitignore');
      f.git('commit','--quiet','-m','use only explicit excludes');
    }
    setup(f);
    let first=0;
    const result = await f.run({launch:spec=>{assert.equal(spec.key,'planner-1'); first++; return child(spec,ready());}});
    checkBlocked(result,reason);
    assert.equal(first,1);
    assert.equal(f.active(),false);
    assert.equal(f.exists('.test-ran'),false);
    for (const path of [manifest,report,'milestones/Input.json','untouched']) {
      if (f.exists(path)) assert.equal(f.read(path),'preserve me');
    }
  });
});

test('planning blocks save if consent-time filesystem or ignore facts changed',async t=>{
  for (const [name,change,reason] of [
    ['manifest created during preview',f=>f.write(manifest,'competing write'),'stale_workspace'],
    ['report appears during preview',f=>f.write(report,'competing report'),'report_exists'],
    ['ignore rule removed during preview',f=>f.write('.git/info/exclude',''),'destination_changed'],
    ['manifest ignored during preview',f=>f.write('.git/info/exclude',`/${report}\n/${manifest}\n`),'manifest_ignored'],
    ['existing directory replaced during preview',f=>{
      renameSync(join(f.cwd,'milestones'),join(f.cwd,'displaced'));
      mkdirSync(join(f.cwd,'milestones'));
    },'destination_changed']
  ]) await t.test(name,async sub=>{
    const f = fixture(sub);
    mkdirSync(join(f.cwd,'milestones'));
    f.write('.git/info/exclude',`/${report}\n`);
    const result = await f.run({confirmSave:facts=>{assert.equal(facts.needsIgnore,false);change(f);return true;}});
    checkBlocked(result,reason);
    assert.equal(f.active(),false);
    if (f.exists(manifest)) assert.equal(f.read(manifest),'competing write');
    if (f.exists(report)) assert.equal(f.read(report),'competing report');
    assert.equal(f.exists('.test-ran'),false);
  });
});

test('planning excludes a competing managed run even while awaiting clarification',async t=>{
  const f = fixture(t);
  const result = await f.run({launch:spec=>child(spec,clarification),clarify:async ()=>{
    const competitor = await f.run({confirm:()=>assert.fail('Competing confirmation')});
    checkBlocked(competitor,'project_claimed');
    return undefined;
  }});
  assert.equal(result.phase,'cancelled');
  assert.equal(f.active(),false);
  assert.equal(f.exists('milestones'),false);
});

test('planning leaves an already linked manifest intact if post-publication verification is interrupted',async t=>{
  const f = fixture(t);
  const signal = new AbortController();
  let approved;
  const result = await f.run({signal:signal.signal,assertSession:()=>{
    if (f.exists(manifest)) signal.abort('SECRET');
  },confirmSave:facts=>{approved=facts.text;return true;}});
  checkBlocked(result,'publication_unverified');
  assert.match(result.message,/destination may have been created.*Do not retry blindly/);
  assert.equal(f.read(manifest),approved);
  assert.deepEqual(readdirSync(join(f.cwd,'milestones')),['input.json']);
  assert.equal(f.active(),false);
  f.unchanged();
});
