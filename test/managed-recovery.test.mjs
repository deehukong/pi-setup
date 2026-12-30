import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {digest,revision} from '../workflows/gates.mjs';
import {implement,implementationProjectRoot,implementationJournalPath} from '../workflows/implementation.mjs';
import {verify} from '../workflows/standalone.mjs';

// Replace only the OS observation in this test process. The real command has
// no clock, machine, proof or reboot override. No operator data is opened.
const hooks=registerHooks({resolve(name,ctx,next){
  if (name==='./recovery-host.mjs' && ctx.parentURL.endsWith('/workflows/recovery.mjs')) {
    return {shortCircuit:true,url:'data:text/javascript,export const recoveryHost=()=>globalThis.testBoot()'};
  }
  return next(name,ctx);
}});
const {recover}=await import('../workflows/recovery.mjs');
hooks.deregister();
const noCall=()=>assert.fail('unexpected confirmation or child');
const body='Fix the synthetic baseline. Keep this private.';
const id='typed-baseline';
const text=file=>readFileSync(file,'utf8');
const approved=spec=>({key:spec.key,agent:'reviewer',resolvedContext:'fresh',ok:true,runId:randomUUID(),
  structuredOutput:{revision:/^Review revision (\w+)\./.exec(spec.task)[1],verdict:'approve',findings:''}});

async function fixture(t,checks) {
  const home=realpathSync.native(mkdtempSync(join(tmpdir(),'recover ')));
  const cwd=join(home,'project'),agentDir=join(home,'agent');
  t.after(()=>{delete globalThis.testBoot;rmSync(home,{recursive:true,force:true});});
  const now=Date.now();
  const host={machine:digest('fixture'),boot:digest('before'),started:now-60000};
  globalThis.testBoot=()=>({...host});
  const restart=()=>{
    Object.assign(host,{boot:digest('after'),started:now+10000});
    t.mock.method(Date,'now',()=>now+60000);
  };
  mkdirSync(cwd,{mode:0o700});mkdirSync(agentDir,{mode:0o700});
  const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',...args],{cwd,env:{PATH:process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'});
  // Pin Git file modes too: pi-checks.json must match its committed mode.
  const write=(path,data)=>{writeFileSync(join(cwd,path),data);chmodSync(join(cwd,path),0o644);};
  git('init','--template=','-q');chmodSync(join(cwd,'.git'),0o700);
  write('.gitignore','/.runs\n/.fail\n');write('file','original');
  write('gate.test.cjs',`const fs=require('node:fs');require('node:test')('test',()=>{
    fs.appendFileSync('.runs','x'); if(fs.existsSync('.fail')) throw Error('sensitive failure');
  });`);
  if (checks) {
    const bin=join(home,'bin'),path=process.env.PATH;
    mkdirSync(bin);process.env.PATH=`${bin}:${path}`;
    t.after(()=>{process.env.PATH=path;});
    const tool=(name,command)=>writeFileSync(join(bin,name),`#!/bin/sh\n${command}\n`,{mode:0o755});
    write('pyproject.toml','[project]\n');write('uv.lock','');
    write('pi-checks.json',JSON.stringify({version:1,swift:{sources:['A.swift'],test:'B.swift'}}));
    write('A.swift','fixture');write('B.swift','probe');
    tool('uv','echo "Resolved 1 package in 1ms" >&2');tool('ruff',`echo '[]'`);
    tool('mypy',`echo 'Success: no issues found in 1 source file'`);tool('pytest','exit 77');
    tool('python3',`printf x >> .runs; echo '{"total":1,"passed":1,"failed":0}' >&3`);
    tool('swiftc',`while [ "$#" -gt 2 ]; do shift; done
printf '#!/bin/sh\\necho B passed\\n' > "$2"; chmod +x "$2"`);
  }
  git('add','-A');git('commit','-qm','test');
  const project={cwd,agentDir,assertSession:()=>{},confirm:()=>true};
  const root=implementationProjectRoot(cwd,agentDir),active=join(root,'active'),journal=implementationJournalPath(root,id);
  await assert.rejects(implement({...project,id,task:body,checks,launch:()=>{
    write('file','big'.repeat(15000)+'END'); throw Error('lost');
  }}),/uncertain/);
  const failed=text(journal),token=text(active);
  // Recovery catches callback errors. Check forbidden calls outside that catch.
  const forbidden=t.mock.fn(noCall);
  t.after(()=>assert.equal(forbidden.mock.callCount(),0));
  const run=(mode,overrides={})=>recover({...project,id,mode,task:body,launch:mode==='review'?approved:forbidden,...overrides,
    ...(overrides.confirm===noCall?{confirm:forbidden}:{})});
  const file=name=>join(root,`recovery-${digest(id)}.${name}`);
  const runs=()=>existsSync(join(cwd,'.runs'))?text(join(cwd,'.runs')).length:0;
  const retained=()=>{assert.equal(text(active),token);assert.equal(text(journal),failed);};
  const prepare=async()=>{assert.equal((await run('prepare')).phase,'prepared');retained();assert.equal(runs(),0);};
  return {run,host,restart,prepare,project,file,active,journal,token,failed,retained,runs,git,write};
}

test('M20 seals only after consent; reboot and new permission are separate; never replays a Worker',async t=>{
  const f=await fixture(t), initial=revision(f.project.cwd);
  assert.equal((await f.run('prepare',{confirm:()=>false})).phase,'cancelled');
  assert(!existsSync(f.file('seal')));
  await f.prepare();
  assert.equal((await f.run('prepare',{confirm:noCall})).phase,'blocked');
  assert.equal((await f.run('review',{confirm:noCall})).phase,'blocked');
  f.restart();
  assert.equal((await f.run('review',{confirm:()=>false})).phase,'cancelled');
  assert(!existsSync(f.file('intent')));
  let reviewer,preview;
  const result=await f.run('review',{confirm:facts=>{preview=facts;return true;},launch:(spec,guard)=>{
    guard();reviewer=spec;assert(existsSync(f.file('intent')));assert.equal(f.runs(),1);f.retained();return approved(spec);
  }});
  assert.equal(result.phase,'recovered');assert.equal(preview.revision,initial.revision);
  assert.equal(reviewer.agent,'reviewer');assert.equal(reviewer.context,'fresh');assert.equal(reviewer.agentScope,'user');
  assert(reviewer.task.includes(body)&&reviewer.task.includes('big'.repeat(15000)+'END'));
  assert.match(reviewer.task,/block unless.*original requirements/i);
  assert.equal(f.runs(),2);assert(!existsSync(f.active));assert.equal(text(f.file('claim')),f.token);
  assert.equal(text(f.journal),f.failed);assert.deepEqual(revision(f.project.cwd),initial);
  const receipt=JSON.parse(text(f.file('result')));
  assert.equal(receipt.verdict,'approve');assert.equal(receipt.tests.passed,1);assert.equal(receipt.finalTests.passed,1);
  for (const name of ['seal','intent','result']) assert.doesNotMatch(text(f.file(name)),/synthetic baseline|bigbig|sensitive failure|recover /);
  assert.equal((await f.run('review',{confirm:noCall})).phase,'blocked');
  f.write('file','original'); // Reach journal admission, not the 32 KiB guard.
  await assert.rejects(implement({...f.project,id,task:body,launch:noCall}),/Task ID already used/);
  assert.equal(text(f.journal),f.failed);assert(!existsSync(f.active));
});

test('M20 checks the original composite contract twice even above the default review limit',async t=>{
  const f=await fixture(t,'python,swift');await f.prepare();f.restart();
  const result=await f.run('review');
  assert.equal(result.phase,'recovered');assert.equal(f.runs(),2);
  for(const gate of [result.tests,result.finalTests]) {
    assert.equal(gate.identity,JSON.parse(f.failed).contract.identity);
    assert.deepEqual(gate.steps.map(s=>s.check),['uv-lock','ruff','mypy','pytest','swift-build','swift-test']);
  }
});

for (const when of ['prepare','review']) test(`M20 rejects changed Python identity before ${when}`,async t=>{
  const f=await fixture(t,'python');
  if(when==='review') {await f.prepare();f.restart();}
  writeFileSync(join(f.project.cwd,'../bin/ruff'),'#!/bin/sh\nexit 0');
  assert.equal((await f.run(when,{confirm:noCall})).reason,'checks_unavailable');
  f.retained();assert.equal(f.runs(),0);assert(!existsSync(f.file('intent')));
});

test('M20 recovery overflow blocks before asking to seal',async t=>{
  const f=await fixture(t);f.write('file','é'.repeat(32768));
  assert.equal((await f.run('prepare',{confirm:noCall})).reason,'evidence_unavailable');
  f.retained();assert(!existsSync(f.file('seal')));assert.equal(f.runs(),0);
});

test('M20 refuses wrong task, scope, malformed consent and unsupported requests before any write',async t=>{
  const f=await fixture(t);
  for (const extra of [{id:'other'},{task:'different'},{checks:'node'},{mode:'force'},{id:'../escape'},{boot:'override'}]) {
    assert.equal((await f.run('prepare',{confirm:noCall,...extra})).phase,'blocked');
  }
  for(const answer of [undefined,'true',1]) assert.notEqual((await f.run('prepare',{confirm:()=>answer})).phase,'prepared');
  f.retained();assert.equal(f.runs(),0);assert(!existsSync(f.file('seal')));
});

for(const [name,alter] of [
  ['other host',f=>{f.host.machine=digest('other');}],
  ['unsupported host observation',f=>{f.host.boot=undefined;}],
  ['clock alone',f=>{f.host.boot=digest('before');}],
  ['boot before seal',f=>{f.host.started=1;}],
  ['workspace',f=>f.write('file','other')],
  ['branch',f=>f.git('checkout','-qb','another')],
  ['index flags',f=>f.git('update-index','--assume-unchanged','file')],
  ['claim replaced',f=>{renameSync(f.active,f.active+'.old');writeFileSync(f.active,f.token,{mode:0o600});}],
  ['journal replaced',f=>{renameSync(f.journal,f.journal+'.old');writeFileSync(f.journal,f.failed,{mode:0o600});}],
  ['corrupt seal',f=>writeFileSync(f.file('seal'),'{}')],
  ['archive exists',f=>writeFileSync(f.file('claim'),'unrelated')],
  ['spent intent',f=>writeFileSync(f.file('intent'),'partial')],
  ['partial result',f=>writeFileSync(f.file('result'),'partial')]
]) test(`M20 rejects ${name} before recovery review`,async t=>{
  const f=await fixture(t);await f.prepare();f.restart();alter(f);let asked=false;
  assert.equal((await f.run('review',{confirm:()=>{asked=true;return true;}})).phase,'blocked');
  assert(!asked);assert.equal(f.runs(),0);f.retained();
});

for (const mode of ['before consent drift','first gate','declined','wrong binding','lost','send drift','aborted','final gate','reviewer writes','intent replaced']) {
  test(`M20 ${mode} retains the original failed attempt and never retries`,async t=>{
    const f=await fixture(t);await f.prepare();f.restart();const controller=new AbortController();
    if (mode==='first gate') f.write('.fail','');
    const result=await f.run('review',{signal:controller.signal,confirm:()=>{
      if(mode==='before consent drift') f.write('other','unexpected');return true;
    },launch:(spec,guard)=>{
      if(mode==='send drift') {f.write('other','unexpected');guard();}
      if(mode==='lost') throw Error('secret');
      if(mode==='aborted') controller.abort();
      if(mode==='final gate') f.write('.fail','');
      if(mode==='reviewer writes') f.write('file','drift');
      if(mode==='intent replaced') writeFileSync(f.file('intent'),'other');
      const value=approved(spec);
      if(mode==='declined') Object.assign(value.structuredOutput,{verdict:'changes_requested',findings:'secret'});
      if(mode==='wrong binding') value.structuredOutput.revision='0'.repeat(64);
      return value;
    }});
    assert.equal(result.phase,'blocked');assert.doesNotMatch(JSON.stringify(result),/secret|sensitive/);
    assert.equal(f.runs(),mode==='before consent drift'?0:mode==='final gate'?2:1);
    assert.equal(existsSync(f.file('intent')),mode!=='before consent drift');
    assert.equal((await f.run('review',{confirm:noCall})).phase,'blocked');f.retained();
  });
}

test('M20 concurrent approvals spend only one durable intent; ordinary verification remains excluded',async t=>{
  const f=await fixture(t);await f.prepare();f.restart();let approvals=0,unlock;
  const barrier=new Promise(resolve=>{unlock=resolve;});
  const confirm=async()=>{if(++approvals===2)unlock();await barrier;return true;};
  const launch=async spec=>{assert.equal((await verify(f.project)).reason,'project_claimed');return approved(spec);};
  const results=await Promise.all([1,2].map(()=>f.run('review',{confirm,launch})));
  assert.deepEqual(results.map(x=>x.phase).sort(),['blocked','recovered']);assert.equal(f.runs(),2);
});
