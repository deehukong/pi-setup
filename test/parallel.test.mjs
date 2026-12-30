import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,
  symlinkSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {dirname,join} from 'node:path';
import {digest,revision} from '../workflows/gates.mjs';
import {ChildNotDispatchedError} from '../workflows/implementation.mjs';
import {milestone,resumeMilestone} from '../workflows/milestone.mjs';
import {parallelMilestone} from '../workflows/parallel.mjs';
import {workflowStatus} from '../workflows/status.mjs';

const id = 'pair', taskIds = ['alpha','beta'];
const unavailable = 'Workflow status unavailable.';
const claimed = 'Project claimed; workflow status withheld.';
const blocked = 'Parallel milestone blocked; not resumable.';
const approved = 'Parallel milestone approved.';
const put = (file,text) => { writeFileSync(file,text); chmodSync(file,0o644); };
const read = path => readFileSync(path,'utf8');
const diff = ['diff','--cached','--no-ext-diff','--no-textconv','--no-color','--no-renames','HEAD','--'];
const git = (cwd,...args) => execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',
  '-c','core.hooksPath=/dev/null','-c','commit.gpgSign=false',...args],{cwd,stdio:'pipe'});
// These settings only affect this test-file process and its disposable fixtures.
const oldMask = process.umask(0o022);
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_ATTR_NOSYSTEM = '1';
test.after(()=>process.umask(oldMask));

function fixture(t,{sha256=false,checks}={}) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'parallel fixture ')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const cwd = join(home,'source checkout'), agentDir = join(home,'private agent');
  const root = join(agentDir,'pi-setup','implementation',digest(cwd));
  const state = join(root,`milestone-${digest(id)}`), lock = join(root,'active');
  const report = join(cwd,'milestones','pair.report.json'), manifest = join(cwd,'milestones','pair.json');
  const worktrees = join(home,'worktrees','source checkout'), marker = join(home,'gate-runs');
  mkdirSync(join(cwd,'milestones'),{recursive:true});
  mkdirSync(join(cwd,'src'));
  git(cwd,'init','--quiet','--template=',...(sha256 ? ['--object-format=sha256'] : []));
  git(cwd,'config','core.attributesFile','/dev/null');
  const plan = {version:1,id,tasks:[
    {id:'alpha',criterion:'Change the alpha fixture only',dependsOn:[],files:['src/alpha.txt','src/alpha-new.txt']},
    {id:'beta',criterion:'Change the beta fixture only',dependsOn:[],files:['beta.txt']}
  ]};
  if (checks) {
    Object.assign(plan,{version:2,checks});
    const path = process.env.PATH;
    t.after(()=>{process.env.PATH=path;});
    process.env.PATH = `${home}:${path}`;
    writeFileSync(join(home,'swiftc'),`#!/bin/sh
while [ "$#" -gt 2 ]; do shift; done
printf '#!/bin/sh\\necho Probe passed\\n' > "$2"
chmod +x "$2"`,{mode:0o755});
    put(join(cwd,'pi-checks.json'),JSON.stringify({version:1,swift:{sources:['A.swift'],test:'Probe.swift'}}));
    for (const name of ['A.swift','Probe.swift']) put(join(cwd,name),'fixture');
  }
  put(manifest,JSON.stringify(plan));
  put(join(cwd,'.gitignore'),'/milestones/pair.report.json\n');
  put(join(cwd,'src/alpha.txt'),'old α\n');
  put(join(cwd,'beta.txt'),'old β\n');
  put(join(cwd,'test.cjs'),`require('node:test')('parallel fixture',()=>require('node:fs').appendFileSync('../gate-runs','check\\n'));\n`);
  const commit = () => { git(cwd,'add','-A'); git(cwd,'commit','--quiet','-m','synthetic fixture'); };
  commit();
  const captures = [], reviewed = [];
  const runs = () => existsSync(marker) ? read(marker).trim().split('\n').length : 0;
  const status = () => workflowStatus({cwd,agentDir,kind:'milestone',id});
  const head = () => git(cwd,'rev-parse','HEAD').toString().trim();
  const index = () => readFileSync(join(cwd,'.git/index'));
  const snapshot = {head:head(),index:index(),revision:revision(cwd).revision};
  const unchanged = () => {
    assert.equal(head(),snapshot.head);
    assert.deepEqual(index(),snapshot.index);
    assert.equal(revision(cwd).revision,snapshot.revision);
  };
  const captureLanes = (specs,{change,stage,start=0}={}) => specs.map((spec,offset)=>{
    const i = start+offset;
    const runId = randomUUID();
    const path = join(worktrees,`pi-worktree-${runId}-s0-0`);
    const branch = `pi-subagents/${spec.key}-${runId.slice(0,8)}-fixture-s0-t0`;
    assert.equal(spec.key,`parallel-${i+1}`);
    assert.equal(spec.agent,'worker');
    assert.equal(spec.agentScope,'user');
    assert.equal(spec.context,'fresh');
    assert.equal(spec.worktree,true);
    assert.equal(spec.baseRef,'HEAD');
    assert.ok(spec.task.includes(JSON.stringify(plan.tasks[i])));
    assert.ok(!spec.task.includes(plan.tasks[1-i].criterion));
    mkdirSync(worktrees,{recursive:true});
    git(cwd,'worktree','add','--quiet','-b',branch,path,'HEAD');
    if (i===0) {
      put(join(path,'src/alpha.txt'),'new α\n');
      put(join(path,'src/alpha-new.txt'),'addition\n');
    } else put(join(path,'beta.txt'),'new β without newline');
    change?.(path,i);
    if (stage) stage(path,i);
    else git(path,'add','-A'); // Models the pinned native patch capture, not a production host action.
    const lane = {key:spec.key,agent:'worker',ok:true,resolvedContext:'fresh',runId,structuredOutput:{status:'completed'},
      worktreePath:path,branch,baseCommit:head(),patchDigest:digest(git(path,...diff))};
    captures.push(lane);
    return lane;
  });
  const pair = async (specs,verify,opts) => {
    await Promise.resolve();
    verify();
    assert.equal(status(),claimed);
    assert.equal(existsSync(join(state,'intent.json')),true);
    assert.equal(existsSync(`${state}.tip`),false);
    const lanes = captureLanes(specs,opts);
    unchanged();
    assert.equal(runs(),0);
    return lanes;
  };
  const review = async (spec,verify) => {
    await Promise.resolve();
    verify();
    assert.equal(status(),claimed);
    assert.equal(spec.agent,'reviewer');
    assert.equal(spec.agentScope,'user');
    assert.equal(spec.context,'fresh');
    assert.equal(spec.worktree,false);
    assert.equal(runs(),1);
    assert.equal(existsSync(report),false);
    assert.equal(captures.length,2);
    assert.equal(read(join(cwd,'src/alpha-new.txt')),'addition\n');
    assert.deepEqual(index(),snapshot.index);
    const binding = /^Review revision ([a-f0-9]{64})\./.exec(spec.task)?.[1];
    assert.ok(binding);
    assert.notEqual(binding,revision(cwd).revision);
    assert.ok(spec.task.includes(`Actual Git workspace revision: ${revision(cwd).revision}.`));
    assert.ok(spec.task.includes('structured_output.revision'));
    assert.ok(spec.task.includes(checks ? 'swift-test: 1/1: 3/3 passed, no skips.' : 'Host node --test: 1/1 passed, no skips.'));
    for (const task of plan.tasks) assert.ok(spec.task.includes(task.criterion));
    const changes = JSON.parse(spec.task.split('\n').at(-1));
    assert.deepEqual(changes,JSON.parse(revision(cwd,{review:true}).changes));
    reviewed.push(binding);
    return {key:spec.key,agent:'reviewer',ok:true,resolvedContext:'fresh',runId:randomUUID(),
      structuredOutput:{revision:binding,verdict:'approve',findings:'private findings'}};
  };
  const reviewWith = async (spec,verify,overrides) => {
    const result = await review(spec,verify);
    return {...result,structuredOutput:{...result.structuredOutput,...overrides}};
  };
  const options = {cwd,agentDir,id,taskIds,confirm:()=>true,assertSession:()=>{},launchPair:pair,launch:review};
  const run = overrides => parallelMilestone({...options,...overrides});
  return {home,cwd,agentDir,root,state,lock,report,manifest,plan,worktrees,captures,reviewed,marker,runs,status,head,index,
    snapshot,unchanged,commit,captureLanes,pair,review,reviewWith,run,options};
}

test('parallelMilestone integrates two staged native-layout worktrees, runs two full gates and publishes a bound v2 report',async t=>{
  const f = fixture(t);
  const result = await f.run({confirm:facts=>{
    assert.deepEqual(Object.keys(facts),['cwd','id','taskIds','plan','planDigest','revision','head','maxReviewBytes']);
    assert.deepEqual(facts.plan,f.plan);
    assert.equal(facts.planDigest,digest(read(f.manifest)));
    assert.equal(facts.head,f.snapshot.head);
    assert.equal(facts.revision,f.snapshot.revision);
    assert.equal(facts.maxReviewBytes,32*1024);
    facts.taskIds.reverse();
    facts.plan.tasks[0].files.length = 0; // The preview cannot change the admitted scope.
    return true;
  }});
  assert.deepEqual(result,{phase:'approved',revision:revision(f.cwd).revision,report:'milestones/pair.report.json'});
  assert.equal(f.runs(),2);
  assert.equal(f.reviewed.length,1);
  assert.equal(f.status(),approved);
  assert.equal(existsSync(f.lock),false);
  assert.equal(f.head(),f.snapshot.head);
  assert.deepEqual(f.index(),f.snapshot.index);
  assert.deepEqual(readdirSync(f.state).sort(),['intent.json','outcome.json','pair.json']);
  const text = read(f.report);
  const report = JSON.parse(text);
  assert.equal(report.version,2);
  assert.equal(report.mode,'parallel');
  assert.equal(report.planDigest,digest(read(f.manifest)));
  for (const [i,task] of f.plan.tasks.entries()) {
    const lane = f.captures[i];
    assert.deepEqual(report.tasks[task.id],{criterionDigest:digest(task.criterion),files:task.files,patchDigest:lane.patchDigest});
    assert.ok(existsSync(lane.worktreePath));
    assert.ok(git(lane.worktreePath,'diff','--cached','--name-only').toString().trim());
    assert.ok(!text.includes(lane.worktreePath) && !text.includes(lane.runId) && !text.includes(task.criterion));
  }
  const {evidenceDigest,...integrated} = report.integrated;
  assert.match(evidenceDigest,/^[a-f0-9]{64}$/);
  assert.deepEqual(integrated,{revision:result.revision,tests:{total:1,passed:1,failed:0},
    finalTests:{total:1,passed:1,failed:0},verdict:'approve'});
  assert.ok(!text.includes('private findings'));
  const outcomeFile = join(f.state,'outcome.json');
  const outcome = read(outcomeFile);
  put(outcomeFile,JSON.stringify({...JSON.parse(outcome),reviewer:randomUUID()}));
  assert.equal(f.status(),unavailable);
  put(outcomeFile,outcome);
  assert.equal(f.status(),approved);
  put(f.report,text+' ');
  assert.equal(f.status(),unavailable);
  put(f.report,text);
  git(f.cwd,'branch','same-commit');
  git(f.cwd,'symbolic-ref','HEAD','refs/heads/same-commit');
  assert.equal(f.status(),unavailable);
});

test('M19 parallel pair binds both gates to the committed selection',async t=>{
  const f = fixture(t,{checks:'node,swift'});
  const result = await f.run({confirm:facts=>facts.checks==='node,swift'});
  assert.equal(result.phase,'approved');
  const report = JSON.parse(read(f.report));
  assert.equal(report.version,3);
  assert.equal(report.checks,'node,swift');
  assert.deepEqual(report.integrated.tests,report.integrated.finalTests);
  assert.equal(f.status(),'Parallel milestone approved.');
});

test('parallelMilestone supports the same raw patch and report contract with SHA-256 Git objects',async t=>{
  const f = fixture(t,{sha256:true});
  assert.equal(f.head().length,64);
  assert.equal((await f.run()).phase,'approved');
  assert.equal(f.status(),approved);
});

test('parallelMilestone cannot inspect or create work before admissible consent',async t=>{
  const f = fixture(t);
  const never = ()=>assert.fail('must not dispatch');
  const invalid = [
    {confirm:()=>false},{confirm:()=>1},{taskIds:['beta','alpha']},{taskIds:['alpha','alpha']},
    {taskIds:['alpha','beta ','gamma']},{taskIds:['alpha','beta\n']},{cwd:f.cwd+'/.'},{agentDir:f.cwd},
    {assertSession:async()=>{}},{extra:true},{taskIds:Object.defineProperty(['alpha','beta'],'1',{get:()=>assert.fail('accessor')})}
  ];
  for (const overrides of invalid) await assert.rejects(f.run({launchPair:never,...overrides}));
  assert.equal(existsSync(f.agentDir),false);
  assert.equal(existsSync(f.worktrees),false);
  assert.equal(f.runs(),0);
  f.unchanged();
  const mask = process.umask(0o077);
  try { await assert.rejects(f.run({confirm:never}),/umask 022/); }
  finally { process.umask(mask); }
});

test('parallelMilestone rejects unsupported Git workspaces and task ownership before confirmation',async t=>{
  for (const [name,change] of [
    ['dependency',f=>{ f.plan.tasks[1].dependsOn = ['alpha']; put(f.manifest,JSON.stringify(f.plan)); f.commit(); }],
    ['extra task',f=>{ f.plan.tasks.push({id:'gamma',dependsOn:[],criterion:'third',files:['third.txt']}); put(f.manifest,JSON.stringify(f.plan)); f.commit(); }],
    ['overlap',f=>{ f.plan.tasks[1].files = ['src/alpha.txt']; put(f.manifest,JSON.stringify(f.plan)); f.commit(); }],
    ['alias',f=>{ f.plan.tasks[1].files = ['BETA.txt']; put(f.manifest,JSON.stringify(f.plan)); f.commit(); }],
    ['ignored',f=>{ put(join(f.cwd,'.gitignore'),read(join(f.cwd,'.gitignore'))+'src/alpha-new.txt\n'); f.commit(); }],
    ['absent parent',f=>{ f.plan.tasks[1].files = ['missing/file.txt']; put(f.manifest,JSON.stringify(f.plan)); f.commit(); }],
    ['hardlink',f=>linkSync(join(f.cwd,'beta.txt'),join(f.home,'linked-beta'))],
    ['executable preimage',f=>{ chmodSync(join(f.cwd,'beta.txt'),0o755); f.commit(); }],
    ['binary preimage',f=>{ put(join(f.cwd,'beta.txt'),Buffer.from([0,1,2])); f.commit(); }],
    ['dirty',f=>put(join(f.cwd,'beta.txt'),'unapproved edit')],
    ['staged',f=>{ put(join(f.cwd,'beta.txt'),'unapproved edit'); git(f.cwd,'add','beta.txt'); }],
    ['existing report',f=>put(f.report,'private prior report')],
    ['linked source',f=>{
      const linked = join(f.home,'linked checkout');
      git(f.cwd,'worktree','add','--quiet','--detach',linked,'HEAD');
      f.options.cwd = linked;
    }],
    ['promisor',f=>git(f.cwd,'config','remote.fixture.promisor','true')],
    ['redirected native parent',f=>symlinkSync(f.cwd,dirname(f.worktrees))]
  ]) await t.test(name,async child=>{
    const f = fixture(child);
    change(f);
    let confirmed = false;
    await assert.rejects(f.run({confirm:()=>{confirmed=true; return false;}}));
    assert.equal(confirmed,false);
    assert.equal(existsSync(f.agentDir),false);
  });
});

test('parallelMilestone rejects owned Git attributes files before confirmation',async t=>{
  for (const file of ['.gitattributes','src/.gitattributes','src/.GitAttributes']) await t.test(file,async child=>{
    const f = fixture(child);
    f.plan.tasks[0].files.push(file);
    put(f.manifest,JSON.stringify(f.plan));
    f.commit();
    await assert.rejects(f.run({confirm:()=>assert.fail('confirmed attributes deliverable')}),/own.*\.gitattributes/);
    assert.equal(existsSync(f.agentDir),false);
  });
});

test('parallelMilestone rejects effective checkout transformations before confirmation, including on absent owned files',async t=>{
  for (const [name,attrs] of [
    ['new file CRLF','text eol=crlf'],['automatic text','text=auto'],['explicit LF','eol=lf'],
    ['legacy crlf','crlf'],['ident','ident'],['encoding','working-tree-encoding=UTF-16LE'],
    ['filter named unspecified','filter=unspecified'],['filter named unset','filter=unset']
  ]) await t.test(name,async child=>{
    const f = fixture(child);
    put(join(f.cwd,'src/.gitattributes'),`alpha-new.txt ${attrs}\n`);
    f.commit();
    if (attrs.startsWith('filter=')) {
      const driver = attrs.slice('filter='.length);
      git(f.cwd,'config',`filter.${driver}.required`,'true');
      git(f.cwd,'config',`filter.${driver}.smudge`,'false');
    }
    await assert.rejects(f.run({confirm:()=>assert.fail('confirmed checkout transformation')}),/Git checkout transformations/);
    assert.equal(existsSync(f.agentDir),false);
    assert.equal(existsSync(join(f.cwd,'src/alpha-new.txt')),false);
  });
  for (const value of ['true','input']) await t.test(`core.autocrlf=${value}`,async child=>{
    const f = fixture(child);
    git(f.cwd,'config','core.autocrlf',value);
    await assert.rejects(f.run({confirm:()=>assert.fail('confirmed core.autocrlf')}),/Git checkout transformations/);
    assert.equal(existsSync(f.agentDir),false);
    f.unchanged();
  });
});

test('parallelMilestone supports non-converting Git attributes and effective config on owned paths',async t=>{
  const f = fixture(t);
  put(join(f.cwd,'.gitattributes'),
    'other.txt text eol=crlf ident filter=other working-tree-encoding=UTF-16LE\n'+
    'src/alpha*.txt -text -eol -ident -crlf diff merge=union\n');
  f.commit();
  Object.assign(f.snapshot,{head:f.head(),index:f.index(),revision:revision(f.cwd).revision});
  git(f.cwd,'config','--add','core.autocrlf','true');
  git(f.cwd,'config','--add','core.autocrlf','off');
  git(f.cwd,'config','core.eol','crlf'); // No effect without text conversion.
  assert.equal((await f.run()).phase,'approved');
  assert.equal(f.runs(),2);
});

test('parallelMilestone rechecks checkout transformations immediately before source apply and in retained worktrees',async t=>{
  for (const [name,when,mutate] of [
    ['source local attributes',2,f=>put(join(f.cwd,'.git/info/attributes'),'src/alpha-new.txt text eol=crlf\n')],
    ['source core.autocrlf',2,f=>git(f.cwd,'config','core.autocrlf','true')],
    ['retained worktree attributes',1,f=>put(join(f.captures[0].worktreePath,'src/.gitattributes'),'alpha-new.txt ident\n')],
    ['retained worktree config',1,f=>{
      git(f.cwd,'config','extensions.worktreeConfig','true');
      git(f.captures[0].worktreePath,'config','--worktree','core.autocrlf','true');
    }]
  ]) await t.test(name,async child=>{
    const f = fixture(child);
    mkdirSync(join(f.cwd,'.git/info'),{recursive:true});
    put(join(f.cwd,'.git/info/exclude'),'/src/.gitattributes\n');
    let afterCheck = 0;
    const result = await f.run({assertSession:()=>{
      // The first guard after the recorded pair is after git apply --check.
      // The second is after re-observing the retained trees, just before apply.
      if (existsSync(join(f.state,'pair.json')) && ++afterCheck===when) mutate(f);
    },launch:()=>assert.fail('reviewed despite transformation drift')});
    assert.ok(afterCheck>=when);
    assert.equal(existsSync(join(f.cwd,'src/alpha-new.txt')),false,'source apply must not write even a new path');
    assert.equal(result.reason,'invalid_evidence_or_drift');
    assert.equal(f.status(),claimed);
    assert.equal(f.runs(),0);
    assert.equal(existsSync(f.report),false);
    f.unchanged();
  });
});

test('parallelMilestone rechecks plan, Git identity and the shared claim after confirmation or native preflight',async t=>{
  for (const [name,mutate] of [
    ['plan changed',f=>put(f.manifest,read(f.manifest)+'\n')],
    ['index flag changed',f=>git(f.cwd,'update-index','--assume-unchanged','beta.txt')],
    ['checkout transformation introduced',f=>git(f.cwd,'config','core.autocrlf','input')],
    ['HEAD reference changed',f=>{git(f.cwd,'branch','new'); git(f.cwd,'symbolic-ref','HEAD','refs/heads/new');}],
    ['claim introduced',f=>{mkdirSync(f.root,{recursive:true}); put(f.lock,'external lock');}]
  ]) await t.test(name,async child=>{
    const f = fixture(child);
    let confirmations = 0;
    await assert.rejects(f.run({confirm:()=>{confirmations++; mutate(f); return true;},launchPair:()=>assert.fail('dispatched')}));
    assert.equal(confirmations,1);
    assert.equal(existsSync(f.state),false);
  });
  const f = fixture(t);
  let sent = false;
  const result = await f.run({launchPair:async (_specs,verify)=>{
    await Promise.resolve();
    put(join(f.cwd,'beta.txt'),'external preflight edit');
    try { verify(); } catch { throw new ChildNotDispatchedError(); }
    sent = true;
  }});
  assert.equal(sent,false);
  assert.equal(result.phase,'blocked');
  assert.equal(f.status(),claimed);
  assert.equal(existsSync(f.report),false);
  await t.test('identity drift under the newly acquired claim is retained',async child=>{
    const owned = fixture(child);
    let mutated = false, dispatched = false;
    const result = await owned.run({assertSession:()=>{
      if (!mutated && existsSync(owned.lock)) {
        mutated = true;
        git(owned.cwd,'update-index','--assume-unchanged','beta.txt');
      }
    },launchPair:()=>{dispatched=true;}});
    assert.equal(mutated,true);
    assert.equal(dispatched,false);
    assert.equal(result.reason,'invalid_evidence_or_drift');
    assert.equal(owned.status(),claimed);
    assert.equal(existsSync(owned.state),false);
  });
});

test('M5 v1 and parallel intents exclude each other even when no run is claimed or outputs remain',async t=>{
  await t.test('existing M5 pause and orphan v1 tip both preclude parallel consent',async child=>{
    const f = fixture(child);
    const result = await milestone({cwd:f.cwd,agentDir:f.agentDir,id,taskId:'alpha',confirm:()=>true,launch:async spec=>{
      if (spec.agent==='worker') {
        put(join(f.cwd,'src/alpha.txt'),'serial edit');
        put(join(f.cwd,'src/alpha-new.txt'),'serial addition');
      }
      return {key:spec.key,agent:spec.agent,ok:true,resolvedContext:'fresh',runId:randomUUID(),structuredOutput:spec.agent==='worker' ?
        {status:'completed'} : {revision:revision(f.cwd).revision,verdict:'approve',findings:''}};
    }});
    assert.equal(result.phase,'paused');
    assert.match(f.status(),/resumable with fresh approval/);
    put(join(f.cwd,'src/alpha.txt'),'old α\n');
    unlinkSync(join(f.cwd,'src/alpha-new.txt'));
    f.unchanged();
    await assert.rejects(f.run({confirm:()=>assert.fail('reused v1 ID')}));
    rmSync(f.state,{recursive:true});
    await assert.rejects(f.run({confirm:()=>assert.fail('ignored orphan tip')}));
  });
  await t.test('proven no-send releases the claim, not the occupied v1 namespace',async child=>{
    const f = fixture(child);
    const result = await f.run({launchPair:async (_specs,verify)=>{verify(); throw new ChildNotDispatchedError();}});
    assert.equal(result.reason,'child_not_dispatched');
    assert.equal(f.status(),blocked);
    assert.equal(existsSync(f.lock),false);
    assert.equal(existsSync(`${f.state}.tip`),false);
    f.unchanged();
    const reject = ()=>assert.fail('must not request fresh consent for the spent ID');
    await assert.rejects(f.run({confirm:reject}));
    const {cwd,agentDir} = f;
    const opts = {cwd,agentDir,id,confirm:reject,launch:reject};
    await assert.rejects(milestone({...opts,taskId:'alpha'}),/checkpoint/);
    await assert.rejects(resumeMilestone(opts),/checkpoint/);
    // Losing a suffix is not permission to replay, including a manual lock resolution.
    unlinkSync(join(f.state,'outcome.json'));
    assert.equal(f.status(),unavailable);
    await assert.rejects(f.run({confirm:reject}));
  });
});

test('parallelMilestone verifies lane ownership and terminal safety before any integration',async t=>{
  for (const [name,opts,reasons,retained] of [
    ['extra file', {change:(p,i)=>{if (!i) put(join(p,'unowned.txt'),'do not integrate');}}, ['out_of_scope'],false],
    ['other lane file', {change:(p,i)=>{if (!i) put(join(p,'beta.txt'),'other owner');}}, ['out_of_scope'],false],
    ['missing required file', {change:(p,i)=>{if (!i) unlinkSync(join(p,'src/alpha-new.txt'));}}, ['required_output_missing'],false],
    ['unstaged content', {stage:(p,i)=>{git(p,'add','-A'); if (!i) put(join(p,'src/alpha.txt'),'not staged');}}, ['invalid_evidence_or_drift'],true],
    ['hardlink', {change:(p,i)=>{if (!i) linkSync(join(p,'src/alpha.txt'),join(p,'src/ignored-not-safe'));},
      stage:(p,i)=>{if (!i) { const linked=join(p,'src/ignored-not-safe'); renameSync(linked,join(p,'..','hardlinked')); } git(p,'add','-A'); }},
      ['invalid_evidence_or_drift'],true],
    ['deletion', {change:(p,i)=>{if (!i) unlinkSync(join(p,'src/alpha.txt'));}}, ['invalid_evidence_or_drift'],true],
    ['binary', {change:(p,i)=>{if (!i) put(join(p,'src/alpha.txt'),Buffer.from([1,0,2]));}}, ['invalid_evidence_or_drift'],true],
    ['mode change', {change:(p,i)=>{if (!i) chmodSync(join(p,'src/alpha.txt'),0o755);}}, ['invalid_evidence_or_drift'],true],
    ['oversized combined review', {change:(p,i)=>put(join(p,i ? 'beta.txt' : 'src/alpha.txt'),'x'.repeat(17*1024))},
      ['invalid_evidence_or_drift'],true]
  ]) await t.test(name,async child=>{
    const f = fixture(child);
    const result = await f.run({launchPair:(specs,verify)=>f.pair(specs,verify,opts),launch:()=>assert.fail('unverified review')});
    assert.ok(reasons.includes(result.reason),JSON.stringify(result));
    assert.equal(existsSync(f.lock),retained);
    assert.equal(f.status(),retained ? claimed : blocked);
    assert.equal(f.runs(),0);
    assert.equal(existsSync(f.report),false);
    f.unchanged();
  });
  await t.test('settled typed Worker rejection is not a retry or a pause',async child=>{
    const f = fixture(child);
    const result = await f.run({launchPair:async (specs,verify)=>{
      const lanes = await f.pair(specs,verify);
      lanes[0].structuredOutput.status = 'blocked';
      return lanes;
    }});
    assert.equal(result.reason,'worker_not_completed');
    assert.equal(f.status(),blocked);
    assert.equal(f.runs(),0);
    await assert.rejects(f.run());
    f.unchanged();
  });
});

test('parallelMilestone fails closed on missing or inconsistent dispatch, worktree, patch or claim evidence',async t=>{
  for (const [name,modify,expected] of [
    ['reversed pair',(_f,lanes)=>lanes.reverse(),'child_evidence_uncertain'],
    ['reused ID',(_f,lanes)=>{lanes[1].runId=lanes[0].runId;},'child_evidence_uncertain'],
    ['source path', (f,lanes)=>{lanes[1].worktreePath=f.cwd;},'child_evidence_uncertain'],
    ['unproven branch',(_f,lanes)=>{lanes[1].branch='pi-subagents/not-the-checked-out-branch';},'invalid_evidence_or_drift'],
    ['patch mismatch',(_f,lanes)=>{lanes[1].patchDigest='a'.repeat(64);},'invalid_evidence_or_drift'],
    ['unexpected retained commit',(_f,lanes)=>git(lanes[1].worktreePath,'commit','--quiet','-m','extra commit'),'invalid_evidence_or_drift'],
    ['intent rewrite',f=>put(join(f.state,'intent.json'),'{}'),'invalid_evidence_or_drift'],
    ['claim replacement',f=>{const token=read(f.lock); unlinkSync(f.lock); put(f.lock,token);},'invalid_evidence_or_drift']
  ]) await t.test(name,async child=>{
    const f = fixture(child);
    const result = await f.run({launchPair:async (specs,verify)=>{
      const lanes = await f.pair(specs,verify);
      modify(f,lanes);
      return lanes;
    }});
    assert.equal(result.reason,expected);
    assert.equal(f.status(),claimed);
    assert.equal(f.runs(),0);
    f.unchanged();
  });
  for (const hooks of [0,2]) await t.test(`send hook called ${hooks} times`,async child=>{
    const f = fixture(child);
    const result = await f.run({launchPair:async (specs,verify)=>{
      if (hooks) { verify(); try { verify(); } catch { /* Even a swallowed duplicate invalidates the boundary. */ } }
      return f.captureLanes(specs);
    }});
    assert.equal(result.reason,'child_evidence_uncertain');
    assert.equal(f.status(),claimed);
    f.unchanged();
  });
});

test('parallelMilestone releases only verified failures and retains uncertain integrated evidence without rollback',async t=>{
  for (const [name,modify,expected,checks,retained] of [
    ['first gate fails',f=>({launchPair:(specs,verify)=>f.pair(specs,verify,{change:(p,i)=>{
      if (i) put(join(p,'beta.txt'),'fail');
    }})}),'tests_failed',1,false],
    ['Reviewer changes requested',f=>({launch:(spec,verify)=>f.reviewWith(spec,verify,{verdict:'changes_requested'})}),'review_not_approved',1,false],
    ['wrong review binding',f=>({launch:(spec,verify)=>f.reviewWith(spec,verify,{revision:revision(f.cwd).revision})}),
      'invalid_evidence_or_drift',1,true],
    ['recycled Reviewer',f=>({launch:async (spec,verify)=>({...await f.review(spec,verify),runId:f.captures[0].runId})}),
      'child_evidence_uncertain',1,true],
    ['Reviewer writes',f=>({launch:async (spec,verify)=>{
      const result=await f.review(spec,verify); put(join(f.cwd,'beta.txt'),'unreviewed'); return result;
    }}),'invalid_evidence_or_drift',1,true],
    ['interrupted',f=>{
      const controller = new AbortController();
      return {signal:controller.signal,launch:async (spec,verify)=>{
        const result=await f.review(spec,verify); controller.abort(); return result;
      }};
    },'interrupted',1,true],
    ['final gate fails',f=>({launch:async (spec,verify)=>{
      const result=await f.review(spec,verify); put(join(f.home,'fail-final'),'fixture switch'); return result;
    }}),'final_tests_failed',2,false],
    ['report collision',f=>({launch:async (spec,verify)=>{
      const result=await f.review(spec,verify); put(join(f.home,'collide-final'),'fixture switch'); return result;
    }}),'invalid_evidence_or_drift',2,true]
  ]) await t.test(name,async child=>{
    const f = fixture(child);
    put(join(f.cwd,'test.cjs'),`const fs=require('node:fs'); require('node:test')('parallel gate',()=>{
      fs.appendFileSync('../gate-runs','check\\n');
      if (fs.existsSync('../collide-final')) fs.writeFileSync('milestones/pair.report.json','preserve this');
      if (fs.readFileSync('beta.txt','utf8')==='fail' || fs.existsSync('../fail-final')) throw Error('fixture failure');
    });\n`);
    f.commit();
    Object.assign(f.snapshot,{head:f.head(),index:f.index(),revision:revision(f.cwd).revision});
    const result = await f.run(modify(f));
    assert.equal(result.reason,expected);
    assert.equal(f.runs(),checks);
    assert.equal(f.status(),retained ? claimed : blocked);
    assert.equal(existsSync(f.report),name==='report collision');
    if (name==='report collision') assert.equal(read(f.report),'preserve this');
    assert.equal(read(join(f.cwd,'src/alpha.txt')),'new α\n');
    assert.deepEqual(f.index(),f.snapshot.index);
  });
});

test('parallelMilestone leaves the source untouched until the trusted pair launcher settles both children',async t=>{
  const f = fixture(t);
  let reached, settle;
  const first = new Promise(resolve=>{reached=resolve;});
  const both = new Promise(resolve=>{settle=resolve;});
  const running = f.run({launchPair:async (specs,verify)=>{
    verify();
    const alpha = f.captureLanes([specs[0]])[0];
    reached();
    await both;
    // Build both lanes in native layout; the helper handles per-task outputs.
    const beta = f.captureLanes(specs.slice(1),{start:1})[0];
    return [alpha,beta];
  }});
  try {
    await Promise.race([first,running.then(()=>assert.fail('settled before both closures were available'))]);
    assert.equal(f.captures.length,1);
    assert.equal(f.status(),claimed);
    assert.equal(f.runs(),0);
    assert.equal(f.reviewed.length,0);
    assert.equal(existsSync(f.report),false);
    f.unchanged();
  } finally { settle(); }
  assert.equal((await running).phase,'approved');
});

test('parallelMilestone retains its claim on interruption during the real integrated Node gate',async t=>{
  const f = fixture(t);
  put(join(f.cwd,'test.cjs'),`require('node:test')('waiting gate',async()=>{
    require('node:fs').appendFileSync('../gate-runs','check\\n');
    await new Promise(resolve=>setTimeout(resolve,30000));
  });\n`);
  f.commit();
  Object.assign(f.snapshot,{head:f.head(),index:f.index(),revision:revision(f.cwd).revision});
  const controller = new AbortController();
  const running = f.run({signal:controller.signal});
  let finished = false;
  void running.then(()=>{finished=true;},()=>{finished=true;});
  try {
    for (let i=0;!finished && !f.runs() && i<500;i++) await wait(20);
    assert.equal(f.runs(),1);
  } finally { controller.abort(); }
  assert.equal((await running).reason,'interrupted');
  assert.equal(f.status(),claimed);
  assert.equal(f.reviewed.length,0);
  assert.equal(existsSync(f.report),false);
  assert.equal(read(join(f.cwd,'src/alpha.txt')),'new α\n');
  assert.deepEqual(f.index(),f.snapshot.index);
});
