import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chmodSync,existsSync,linkSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest,revision} from '../workflows/gates.mjs';
import {implement} from '../workflows/implementation.mjs';
import {workflowStatus} from '../workflows/status.mjs';

const id = 'private-task-id';
const claimed = 'Project claimed; workflow status withheld.';
const unavailable = 'Workflow status unavailable.';
const recorded = 'Task has a recorded approval (historical only); not resumable.';

function fixture(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'status fixture ')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const cwd = join(home,'private-working-tree'), agentDir = join(home,'private-agent');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],{
    cwd,env:{PATH:process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'
  });
  git('init','--quiet','--template=');
  const testFile = join(cwd,'unit.test.cjs');
  const marker = join(home,'node-check-ran');
  writeFileSync(testFile,`require('node:test')('status check probe',()=>require('node:fs').writeFileSync('../node-check-ran','1'));\n`);
  chmodSync(testFile,0o644);
  git('add','--','unit.test.cjs');
  git('commit','--quiet','-m','fixture');
  const root = join(agentDir,'pi-setup','implementation',digest(cwd));
  const file = join(root,`${digest(id)}.json`);
  const status = (kind='project',key=kind==='project' ? undefined : id) => workflowStatus({cwd,agentDir,kind,id:key});
  const run = ({key=id,blocked=false,correct=false,observe=()=>{}}={}) => implement({cwd,agentDir,id:key,
    task:'Private test criterion',confirm:()=>true,launch:async spec=>{
      observe(spec);
      const structuredOutput = spec.agent==='worker' ? {status:blocked ? 'blocked' : 'completed'} : {
        revision:revision(cwd).revision,verdict:correct && spec.key==='reviewer-1' ? 'changes_requested' : 'approve',
        findings:'private findings'};
      return {key:spec.key,agent:spec.agent,ok:true,resolvedContext:'fresh',runId:randomUUID(),structuredOutput};
    }});
  return {cwd,agentDir,root,file,status,run,git,marker};
}

test('workflowStatus reports a missing task without creating state and withholds all details under any claim',t=>{
  const f = fixture(t);
  const index = readFileSync(join(f.cwd,'.git/index'));
  assert.equal(f.status(),'Project unclaimed; this does not establish safety.');
  assert.equal(f.status('task'),'Task record not found.');
  assert.equal(f.status('milestone'),unavailable);
  assert.equal(existsSync(f.agentDir),false);
  assert.deepEqual(readFileSync(join(f.cwd,'.git/index')),index);
  assert.equal(existsSync(f.marker),false);
  mkdirSync(f.root,{recursive:true});
  const active = join(f.root,'active');
  for (const claim of [()=>writeFileSync(active,'private malformed claim'),()=>symlinkSync('missing-secret-target',active),()=>mkdirSync(active)]) {
    claim();
    const before = lstatSync(active);
    assert.equal(f.status(),claimed);
    assert.equal(f.status('task'),claimed);
    assert.equal(f.status('milestone'),claimed);
    assert.equal(lstatSync(active).ino,before.ino);
    rmSync(active,{recursive:true});
  }
  assert.equal(f.status(),'Project unclaimed; this does not establish safety.');
});

test('workflowStatus validates its selector and does not report unclaimed for a noncanonical project or unsafe profile',t=>{
  const f = fixture(t);
  for (const [kind,key] of [['unknown-private-kind',id],['task','../private-path'],['task','X'],['task','x'.repeat(65)],
    ['milestone','example\n'],['project','unexpected-id'],['milestone',null],['task',undefined]]) {
    assert.throws(()=>workflowStatus({cwd:f.cwd,agentDir:f.agentDir,kind,id:key}),{message:'Invalid workflow status options'});
  }
  const nested = join(f.cwd,'nested');
  mkdirSync(nested);
  assert.equal(workflowStatus({cwd:nested,agentDir:f.agentDir}),unavailable);
  assert.equal(workflowStatus({cwd:f.cwd,agentDir:nested}),unavailable);
  const alias = join(f.cwd,'../private-alias');
  symlinkSync(f.cwd,alias);
  assert.equal(workflowStatus({cwd:alias,agentDir:f.agentDir}),unavailable);
});

test('workflowStatus treats generated M4 approvals as historical and reports a blocked task without private reasons',async t=>{
  const f = fixture(t);
  const result = await f.run({correct:true,observe:()=>{
    assert.equal(f.status(),claimed);
    assert.equal(f.status('task'),claimed);
  }});
  assert.equal(result.phase,'approved');
  assert.equal(result.attempt,2);
  assert.equal(result.children.length,4);
  assert.equal(existsSync(f.marker),true);
  rmSync(f.marker);
  const before = readFileSync(f.file);
  const index = () => readFileSync(join(f.cwd,'.git/index'));
  const originalIndex = index();
  assert.equal(f.status('task'),recorded);
  assert.deepEqual(index(),originalIndex);
  f.git('branch','private-same-commit');
  f.git('symbolic-ref','HEAD','refs/heads/private-same-commit');
  f.git('update-index','--assume-unchanged','unit.test.cjs');
  writeFileSync(join(f.cwd,'private-new-file'),'private later edit');
  const flaggedIndex = index();
  assert.equal(f.status('task'),recorded);
  assert.deepEqual(index(),flaggedIndex);
  f.git('update-index','--no-assume-unchanged','unit.test.cjs');
  assert.deepEqual(readFileSync(f.file),before);
  assert.equal(existsSync(f.marker),false);
  const blocked = await f.run({key:'blocked-private-id',blocked:true});
  assert.equal(blocked.reason,'worker_not_completed');
  assert.equal(f.status('task','blocked-private-id'),'Task blocked or incomplete; not resumable. Inspect private evidence.');
  assert.equal(existsSync(f.marker),false);
});

test('workflowStatus refuses malformed, contradictory, linked and oversized M4 evidence without echoing it',async t=>{
  const f = fixture(t);
  await f.run();
  const raw = readFileSync(f.file,'utf8');
  for (const [name,change] of [
    ['missing final gate',value=>{value.finalTests=null;}],
    ['failing gate',value=>{value.tests={total:2,passed:1,failed:1};}],
    ['inconsistent counts',value=>{value.tests.passed=value.tests.total+1;}],
    ['unbounded counts',value=>{value.finalTests.total=Number.MAX_VALUE;}],
    ['bad verdict',value=>{value.verdict='blocked';}],
    ['missing reviewer',value=>{value.children.pop();}],
    ['duplicate child',value=>{value.children[1]=value.children[0];}],
    ['impossible attempt',value=>{value.attempt=3;}],
    ['invalid attempt',value=>{value.attempt=0;}],
    ['unknown phase',value=>{value.phase='private secret phase';}],
    ['unsupported schema',value=>{value.version=2;}],
    ['extra fields',value=>{value.privatePath=f.cwd;}],
    ['unvalidated revision',value=>{value.revision=f.agentDir;}]
  ]) {
    const value = JSON.parse(raw);
    change(value);
    writeFileSync(f.file,JSON.stringify(value));
    assert.equal(f.status('task'),unavailable,name);
  }
  for (const text of [raw.replace('"verdict":"approve"','"verdict":"blocked","\\u0076erdict":"approve"'),
    `${raw}\n`,'{"phase":"private corrupt record"','x'.repeat(8192),Buffer.from([0xff])]) {
    writeFileSync(f.file,text);
    assert.equal(f.status('task'),unavailable);
  }
  rmSync(f.file);
  const external = join(f.cwd,'../private-evidence');
  writeFileSync(external,raw);
  for (const link of [symlinkSync,linkSync]) {
    link(external,f.file);
    assert.equal(f.status('task'),unavailable);
    rmSync(f.file);
  }
  execFileSync('mkfifo',[f.file]);
  assert.equal(f.status('task'),unavailable);
  assert.equal(lstatSync(f.file).isFIFO(),true);
  assert.equal(readFileSync(external,'utf8'),raw);
});
