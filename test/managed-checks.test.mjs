import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {checkSteps,selectChecks,validGate} from '../workflows/check-contract.mjs';
import {digest} from '../workflows/gates.mjs';
import {implement} from '../workflows/implementation.mjs';
import {managedChecks} from '../workflows/managed-checks.mjs';
import {canonicalDraft} from '../workflows/milestone-plan.mjs';
import {milestone,resumeMilestone} from '../workflows/milestone.mjs';
import {observeManaged} from '../workflows/progress.mjs';
import {verify} from '../workflows/standalone.mjs';
import {workflowStatus} from '../workflows/status.mjs';

const checks = 'node,python,swift,ios';
const names = ['node','uv-lock','ruff','mypy','pytest','swift-build','swift-test','ios-build','ios-integration'];
const plan = {version:2,id:'example',checks,tasks:['one','two'].map((id,i)=>({
  id,criterion:`Write ${id}`,files:[`${id}.txt`],dependsOn:i?['one']:[]
}))};
const native = {version:1,swift:{sources:['A.swift'],test:'Probe.swift'},ios:{sources:['App.swift'],test:'sim.py'}};
const pass = {total:1,passed:1,failed:0};
const never = ()=>assert.fail('Unexpected transition');
const child = (spec,value)=>({ok:true,key:spec.key,agent:spec.agent,runId:randomUUID(),resolvedContext:'fresh',structuredOutput:value});
const approve = spec=>child(spec,{verdict:'approve',findings:'',revision:/Review revision ([0-9a-f]{64})\./.exec(spec.task)[1]});

// Fake process output only; the opt-in --languages smoke runs real tools.
function fixture(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'m19 fixture ')));
  const cwd = join(home,'project'), agentDir = join(home,'agent'), bin = join(home,'bin');
  const path = process.env.PATH;
  t.after(()=>{process.env.PATH=path; rmSync(home,{recursive:true,force:true});});
  mkdirSync(join(cwd,'milestones'),{recursive:true});
  mkdirSync(bin);
  const sdk = join(home,'iPhoneSimulator27.0.sdk');
  mkdirSync(sdk);
  process.env.PATH = `${bin}:${path}`;
  const write = (name,value)=>{writeFileSync(join(cwd,name),value); chmodSync(join(cwd,name),0o644);};
  const git = (...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',...args],
    {cwd,env:{PATH:path,HOME:home,GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'});
  const commit = ()=>{git('add','-A'); git('commit','-qm','fixture');};
  const tool = (name,script)=>{
    const file = join(bin,name);
    writeFileSync(file,`#!/bin/sh\necho ${name} >> ../calls\n${script}\n`,{mode:0o755});
  };
  tool('uv','echo "Resolved 1 package in 1ms" >&2');
  tool('ruff',`[ "$1" = check ] && echo '[]'`);
  tool('mypy','echo "Success: no issues found in 1 source file"');
  tool('pytest','exit 77');
  tool('python3',`[ "$1" = -I ] && [ "$2" = -B ] || exit 77\necho '${JSON.stringify(pass)}' >&3`);
  tool('xcrun',`echo '${sdk}'`);
  tool('swiftc',`while [ "$#" -gt 2 ]; do shift; done
[ "$1" = -o ] || exit 77
printf '#!/bin/sh\\necho Probe passed\\n' > "$2"
chmod +x "$2"`);
  git('init','-q','--template=');
  write('test.cjs',`require('node:test')('node',()=>require('node:fs').appendFileSync('../calls','node\\n'));\n`);
  write('milestones/example.json',JSON.stringify(plan));
  write('.gitignore','/milestones/example.report.json\n');
  write('pi-checks.json',JSON.stringify(native));
  for (const name of ['uv.lock','pyproject.toml','A.swift','Probe.swift','App.swift','sim.py']) write(name,'fixture\n');
  commit();
  const calls = ()=>existsSync(join(home,'calls'))?readFileSync(join(home,'calls'),'utf8').trim().split('\n'):[];
  const root = join(agentDir,'pi-setup','implementation',digest(cwd));
  const status = (kind='task',id='work')=>workflowStatus({cwd,agentDir,kind,id});
  const opts = {cwd,agentDir,id:'work',task:'Write one',checks,confirm:()=>true};
  return {cwd,agentDir,root,bin,write,git,commit,tool,calls,status,opts};
}

test('M19 selection and v2 grammar reject downgrade, duplicate, malformed and shell inputs',()=>{
  assert.deepEqual(selectChecks('--checks python,swift work fix'),{input:'work fix',checks:'python,swift'});
  for (const arg of ['--checks','--checks go','--checks swift,','--checks python,python','--checks node;ls',
    '--checks=python','--checks swift --checks ios','work --checks ios']) assert.equal(selectChecks(arg),undefined);
  assert.deepEqual(checkSteps(checks),names);
  assert.deepEqual(canonicalDraft(JSON.stringify(plan)).plan,plan);
  for (const fields of [{version:1},{checks:'node'},{checks:undefined},{checks:['swift']},{checks:'python,mycmd'},{command:'ls'}]) {
    assert.throws(()=>canonicalDraft(JSON.stringify({...plan,...fields})));
  }
  for (const file of ['pi-checks.json','PI-CHECKS.json','pi-checks.json/file']) {
    const draft = structuredClone(plan);
    draft.tasks[0].files = [file];
    assert.throws(()=>canonicalDraft(JSON.stringify(draft)),/not a task output/);
  }
  const contract = {checks,identity:digest('tool')};
  const steps = names.map(check=>({check,...pass}));
  const full = {total:9,passed:9,failed:0,identity:contract.identity,steps};
  assert(validGate(full,contract));
  for (const gate of [pass,{...full,identity:digest('other')},{...full,steps:steps.toReversed()},
    {...full,total:8,passed:8,steps:steps.slice(1)},{...full,failed:1},{...full,extra:true}]) assert(!validGate(gate,contract));
  assert(!validGate(full));
});

test('M19 mixed task reruns the entire selection, binds review, reports progress and validates the journal',async t=>{
  const f = fixture(t), stages = [], roles = [];
  const result = await observeManaged({status:text=>stages.push(text)},()=>implement({...f.opts,
    confirm:facts=>{
      assert.equal(facts.checks,checks);
      assert.match(facts.command,/node --test.*uv lock --check.*ruff check.*mypy.*pytest.*swiftc.*simulator.*sim.py/);
      assert.deepEqual(f.calls(),[]);
      return true;
    },launch:(spec,verify)=>{
      verify();
      roles.push(spec.agent);
      assert.equal(spec.agentScope,'user');
      if (spec.agent==='worker') { f.write('one.txt','done'); return child(spec,{status:'completed'}); }
      assert.match(spec.task,/ios-integration: 1\/1.*9\/9 passed/);
      return approve(spec);
    }}));
  assert.equal(result.phase,'approved');
  assert.deepEqual(roles,['worker','reviewer']);
  assert.deepEqual(result.tests.steps.map(s=>s.check),names);
  assert.deepEqual(result.tests,result.finalTests);
  const order = ['node','uv','ruff','mypy','python3','swiftc','xcrun','swiftc','python3'];
  assert.deepEqual(f.calls(),[...order,...order]);
  assert.match(stages.join('\n'),/Initial check: ruff.*2 corrections remaining.*Final check: ios-integration/s);
  assert.match(f.status(),/historical only.*python,swift,ios/);
  const file = join(f.root,digest('work')+'.json');
  const value = JSON.parse(readFileSync(file));
  value.finalTests.steps.pop();
  writeFileSync(file,JSON.stringify(value));
  assert.match(f.status(),/unavailable/);
});

test('M19 milestone correction and resume preserve tool identity, receipts and one budget',async t=>{
  const f = fixture(t);
  let workers = 0, reviews = 0;
  f.tool('ruff',`if [ ! -f ../failed ]; then echo yes > ../failed; echo '[{"code":"E1","message":"private-diagnostic"}]'; exit 1; fi; echo '[]'`);
  const options = {cwd:f.cwd,agentDir:f.agentDir,id:plan.id,confirm:facts=>facts.checks===checks,
    launch:(spec,verify)=>{
      verify();
      if (spec.agent==='reviewer') { reviews++; return approve(spec); }
      workers++;
      if (workers===2) { assert.match(spec.task,/ruff/); assert.doesNotMatch(spec.task,/private-diagnostic/); }
      f.write(workers<3?'one.txt':'two.txt',`done ${workers}`);
      return child(spec,{status:'completed'});
    }};
  const pause = await milestone({...options,taskId:'one'});
  assert.equal(pause.phase,'paused',JSON.stringify({pause,workers,reviews,calls:f.calls()}));
  assert.equal(pause.corrections,1);
  assert.match(f.status('milestone',plan.id),/paused.*1 correction/);
  const path = process.env.PATH;
  process.env.PATH += ':/usr/bin';
  await assert.rejects(resumeMilestone({...options,confirm:never}),/profile changed/);
  process.env.PATH = path;
  assert.equal((await resumeMilestone(options)).phase,'approved');
  assert.deepEqual([workers,reviews],[3,2]);
  const file = join(f.cwd,'milestones/example.report.json');
  const report = JSON.parse(readFileSync(file));
  assert.equal(report.remainingCorrections,1);
  assert.equal(report.contract.checks,checks);
  assert.deepEqual(report.integrated.tests,report.integrated.finalTests);
  assert.match(f.status('milestone',plan.id),/approved/);
  writeFileSync(file,'{}');
  assert.match(f.status('milestone',plan.id),/unavailable/);
});

test('M19 checks block unsafe native inputs and tool changes before any dispatch',async t=>{
  const f = fixture(t);
  await assert.rejects(implement({...f.opts,confirm:()=>{f.tool('ruff','exit 0'); return true;},launch:never}));
  for (const test of ['../Probe.swift','-o.swift','A.swift','$(pwd).swift']) {
    f.write('pi-checks.json',JSON.stringify({...native,swift:{...native.swift,test}}));
    f.commit();
    assert.throws(()=>managedChecks(f.cwd,'swift'));
  }
  assert.deepEqual(f.calls(),[]);
});

test('M19 blocks a Worker hiding an initially visible untracked native probe from review',async t=>{
  const f = fixture(t);
  f.git('rm','--cached','Probe.swift');
  f.git('commit','-qm','leave the test probe untracked');
  const roles = [];
  const result = await implement({...f.opts,checks:'swift',launch:spec=>{
    roles.push(spec.agent);
    f.write('.gitignore','/Probe.swift\n');
    f.write('Probe.swift','unreviewable replacement');
    return child(spec,{status:'completed'});
  }});
  assert.deepEqual(roles,['worker']);
  assert.equal(result.phase,'blocked');
  assert.equal(result.reason,'invalid_evidence_or_drift');
  assert.deepEqual(f.calls(),[]);
  assert.throws(()=>managedChecks(f.cwd,'swift'));
});

test('M19 missing, contradictory and interrupted evidence cannot launch a Reviewer or correction',async t=>{
  const f = fixture(t);
  const options = {cwd:f.cwd,agentDir:f.agentDir,checks:'python',assertSession:()=>{},confirm:()=>true};
  for (const script of ['echo null >&3; exit 3',`echo '${JSON.stringify(pass)}' >&3; exit 1`,`echo '${JSON.stringify(pass)}'`]) {
    f.tool('python3',script);
    const result = await verify(options);
    assert.equal(result.phase,'blocked');
    assert.equal(result.reason,script.endsWith('>&3; exit 1') || script.endsWith('exit 3') ? 'invalid_test_evidence' : 'interrupted');
  }
  assert.match(f.status(),/claimed/);
  assert(!f.calls().includes('node'));
});
