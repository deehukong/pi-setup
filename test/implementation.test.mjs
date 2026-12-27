import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ChildNotDispatchedError,implement} from '../workflows/implementation.mjs';
import {check,digest,maxReviewBytes,revision,testEvidence} from '../workflows/gates.mjs';

const green = `require('node:test')('real check',()=>{});`;
const red = `require('node:test')('broken',()=>{throw Error('expected')});`;
function fixture(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'managed test ')));
  t.after(()=>rmSync(home,{force:true,recursive:true}));
  const cwd = join(home,'repo');
  const agentDir = join(home,'agent');
  const git = (...args) => execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],{
    cwd:home,env:{PATH:process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'
  });
  git('init','--quiet','--template=',cwd);
  const write = (file,data) => {
    const path = join(cwd,file);
    const fresh = !existsSync(path);
    writeFileSync(path,data);
    if (fresh) chmodSync(path,0o644);
  };
  write('unit.test.cjs',green);
  git('-C',cwd,'add','unit.test.cjs');
  git('-C',cwd,'commit','--quiet','-m','fixture');
  const record = (id='case') => JSON.parse(readFileSync(join(agentDir,'pi-setup','implementation',digest(cwd),digest(id)+'.json')));
  const calls = [];
  const run = (step=()=>{},extra={}) => implement({cwd,agentDir,id:'case',task:'private synthetic requirement',confirm:()=>true,
    launch:spec=>{
      calls.push(spec.key);
      assert.equal(spec.agentScope,'user');
      assert.equal(spec.context,'fresh');
      assert.equal(record(extra.id).phase,spec.agent);
      const value = spec.agent==='worker' ? {status:'completed'} : {revision:revision(cwd).revision,verdict:'approve',findings:''};
      const response = {...spec,ok:true,resolvedContext:'fresh',runId:randomUUID(),structuredOutput:value};
      step(spec,response,value);
      return response;
    },...extra});
  return {cwd,write,calls,run,record,git};
}

test('approval binds new files, real tests and a fresh typed review; same task cannot replay',async t=>{
  const {cwd,write,calls,run,record} = fixture(t);
  const result = await run(({agent,task})=>{
    if (agent==='worker') write('new.txt','synthetic diff text');
    else {
      assert(task.includes(revision(cwd).revision) && task.includes('1/1 passed'));
      assert.deepEqual(JSON.parse(task.split('\n').at(-1)),[{
        path:'new.txt',headMode:null,indexMode:null,worktreeMode:'100644',worktreeEdits:[{line:1,remove:[],insert:['synthetic diff text']}]
      }]);
    }
  });
  assert.equal(result.phase,'approved');
  assert.deepEqual(result,record());
  assert.equal(result.finalTests.passed,1);
  assert.equal(result.revision,revision(cwd).revision);
  assert(!JSON.stringify(record()).includes('private synthetic'));
  assert(!JSON.stringify(record()).includes('synthetic diff text'));
  await assert.rejects(run(),/already used/);
  assert.deepEqual(calls,['worker-1','reviewer-1']);
});

test('one failed test and a review correction share a durable two-round budget',async t=>{
  const {write,calls,run,record} = fixture(t);
  const result = await run(({key},_,value)=>{
    if (key==='worker-1') write('unit.test.cjs',red);
    if (key==='worker-2') write('unit.test.cjs',green);
    if (key==='reviewer-2') Object.assign(value,{verdict:'changes_requested',findings:'add example'});
    if (key==='worker-3') write('example.txt','sample');
  });
  assert.deepEqual(calls,['worker-1','worker-2','reviewer-2','worker-3','reviewer-3']);
  assert.equal(record().attempt,3);
  assert.equal(result.phase,'approved');
});

test('third failed check blocks and cannot reset by retrying the same task',async t=>{
  const {write,run,calls,record} = fixture(t);
  const result = await run(()=>write('unit.test.cjs',red));
  assert.equal(result.reason,'corrections_exhausted');
  await assert.rejects(run());
  assert.equal(record().attempt,3);
  assert.deepEqual(calls,['worker-1','worker-2','worker-3']);
});

for (const [name,step] of [
  ['skipped tests',({write})=>write('unit.test.cjs',`require('node:test').skip('skip',()=>{});`)],
  ['index change',({git,cwd,write})=>{write('staged','bad');git('-C',cwd,'add','staged');}],
  ['test changes workspace',({write})=>write('unit.test.cjs',green+`require('fs').writeFileSync('unexpected','change')`)],
  ['blocked worker',(_,value)=>{value.status='blocked';}]
]) test(`${name} cannot reach review`,async t=>{
  const f = fixture(t);
  const result = await f.run((_,__,value)=>step(f,value));
  assert.equal(result.phase,'blocked');
  assert.deepEqual(f.calls,['worker-1']);
});

for (const [name,change] of [
  ['reviewer writes new file',({write})=>write('new','bad')],
  ['reviewer edits tracked file',({write})=>write('unit.test.cjs','bad')],
  ['wrong revision',(_,v)=>{v.revision='a'.repeat(64);}],
  ['unrecognized verdict',(_,v)=>{v.verdict='probably';}],
  ['changes without evidence',(_,v)=>{v.verdict='changes_requested';}]
]) test(`${name} cannot authorize completion`, async t=>{
  const f = fixture(t);
  const result = await f.run(({agent},_,value)=>{ if(agent==='reviewer') change(f,value); });
  assert.equal(result.phase,'blocked');
  assert.deepEqual(f.calls,['worker-1','reviewer-1']);
});

for (const bad of [{state:'running'},{reused:true},{interrupted:true},{structuredOutput:null},{ok:false},{resolvedContext:'fork'},{detached:true}]) {
  test(`uncertain child ${Object.keys(bad)[0]} stops and retains the project claim`, async t=>{
    const {run,record,calls} = fixture(t);
    await assert.rejects(run((_,response)=>Object.assign(response,bad)),/uncertain/);
    assert.equal(record().phase,'blocked');
    await assert.rejects(run(undefined,{id:'different'}));
    assert.equal(calls.length,1);
  });
}

test('only confirmed pre-dispatch rejection releases the claim; the admitted task ID is still consumed',async t=>{
  const {run,record,calls} = fixture(t);
  const blocked = await run(({agent})=>{ if (agent==='reviewer') throw new ChildNotDispatchedError(); });
  assert.equal(blocked.reason,'child_not_dispatched');
  assert.equal(record().children.length,1);
  await assert.rejects(run(),/already used/);
  assert.equal((await run(undefined,{id:'another-approved-task'})).phase,'approved');
  assert.deepEqual(calls,['worker-1','reviewer-1','worker-1','reviewer-1']);
});

test('changes during confirmation invalidate consent',async t=>{
  const {run,write,calls} = fixture(t);
  await assert.rejects(run(undefined,{confirm:()=>{write('new','drift');return true;}}),/Stale/);
  await assert.rejects(run(undefined,{confirm:()=>false}),/Approval/);
  assert.deepEqual(calls,[]);
});

test('a mutation by final tests invalidates the reviewed revision',async t=>{
  const {write,run} = fixture(t);
  const result = await run(({agent})=>{
    if (agent==='worker') write('unit.test.cjs',green+`const fs=require('fs');if(fs.existsSync('../ran'))fs.writeFileSync('new','bad');else fs.writeFileSync('../ran','1');`);
  });
  assert.equal(result.reason,'invalid_evidence_or_drift');
});

test('deadline during a real running test stops the group before review', {timeout:10000}, async t=>{
  const {run,cwd,write,calls} = fixture(t);
  const controller = new AbortController();
  const marker = join(cwd,'../started');
  const poll = setInterval(()=>{ if (existsSync(marker)) controller.abort(); },20);
  t.after(()=>clearInterval(poll));
  const result = await run(()=>write('unit.test.cjs',
    `require('fs').writeFileSync('../started','1'); setTimeout(()=>{},5000);`),{signal:controller.signal});
  assert(existsSync(marker));
  assert.equal(result.phase,'blocked');
  assert.deepEqual(calls,['worker-1']);
});

test('restarting after a lost second correction cannot admit another writer', async t=>{
  const {run,write,record,calls} = fixture(t);
  await assert.rejects(run(({key})=>{
    write('unit.test.cjs',red);
    if (key==='worker-3') throw new Error('lost acknowledgement');
  }),/uncertain/);
  assert.equal(record().attempt,3);
  await assert.rejects(run());
  assert.deepEqual(calls,['worker-1','worker-2','worker-3']);
});

test('a failing final suite consumes a correction and requires new review',async t=>{
  const {run,write,calls} = fixture(t);
  const result = await run(({key})=>{
    if (key==='worker-1') write('unit.test.cjs',`const fs=require('fs');require('node:test')('flaky',()=>{
      if(fs.existsSync('../once')) throw Error('failed final');fs.writeFileSync('../once','1');});`);
    if (key==='worker-2') write('unit.test.cjs',green);
  });
  assert.deepEqual(calls,['worker-1','reviewer-1','worker-2','reviewer-2']);
  assert.equal(result.phase,'approved');
});

test('raw review covers filters, staging, assume-unchanged, modes, deletion and nonignored files without unchanged text',t=>{
  const {cwd,git,write} = fixture(t);
  write('.gitattributes','raw.txt text eol=lf\n');
  write('.gitignore','ignored.txt\n');
  write('raw.txt','old\nkeep-private\nlast\n');
  write('gone.txt','delete me\n');
  write('staged.txt','base\n');
  git('-C',cwd,'add','.gitattributes','.gitignore','raw.txt','gone.txt','staged.txt');
  git('-C',cwd,'commit','-qm','base');
  git('-C',cwd,'update-index','--assume-unchanged','raw.txt');
  write('raw.txt','new\nkeep-private\nlast\r\n');
  chmodSync(join(cwd,'raw.txt'),0o755);
  write('staged.txt','index only\n');
  git('-C',cwd,'add','staged.txt');
  write('staged.txt','effective\n');
  rmSync(join(cwd,'gone.txt'));
  write('another.txt','new without newline');
  write('ignored.txt','not disclosed');
  const {changes,...facts} = revision(cwd,{review:true});
  assert.deepEqual(facts,revision(cwd));
  assert.deepEqual(JSON.parse(changes),[
    {path:'another.txt',headMode:null,indexMode:null,worktreeMode:'100644',worktreeEdits:[{line:1,remove:[],insert:['new without newline']}]},
    {path:'gone.txt',headMode:'100644',indexMode:'100644',worktreeMode:null,worktreeEdits:[{line:1,remove:['delete me\n'],insert:[]}]},
    {path:'raw.txt',headMode:'100644',indexMode:'100644',worktreeMode:'100755',worktreeEdits:[
      {line:1,remove:['old\n'],insert:['new\n']},{line:3,remove:['last\n'],insert:['last\r\n']}]},
    {path:'staged.txt',headMode:'100644',indexMode:'100644',worktreeMode:'100644',
      worktreeEdits:[{line:1,remove:['base\n'],insert:['effective\n']}],indexEdits:[{line:1,remove:['base\n'],insert:['index only\n']}]}
  ]);
});

test('a leading U+FEFF in the first Git filename is fingerprinted and sent in review',t=>{
  const {cwd,git,write} = fixture(t);
  const name = '\uFEFFunit.test.cjs';
  git('-C',cwd,'mv','unit.test.cjs',name);
  git('-C',cwd,'commit','-qm','BOM path');
  const before = revision(cwd);
  write(name,green+'\n');
  const after = revision(cwd,{review:true});
  assert.equal(after.index,before.index);
  assert.notEqual(after.revision,before.revision);
  assert.equal(JSON.parse(after.changes)[0].path,name);
  const untracked = '\uFEFFfresh.txt';
  write(untracked,'one');
  const first = revision(cwd);
  write(untracked,'two');
  const second = revision(cwd,{review:true});
  assert.notEqual(second.revision,first.revision);
  assert(JSON.parse(second.changes).some(row=>row.path===untracked));
});

test('changing a file into a directory or vice versa records both removal and addition',t=>{
  const {cwd,git,write} = fixture(t);
  mkdirSync(join(cwd,'old-dir'));
  write('old-dir/file','nested\n');
  write('old-file','flat\n');
  git('-C',cwd,'add','old-dir','old-file');
  git('-C',cwd,'commit','-qm','paths');
  rmSync(join(cwd,'old-dir'),{recursive:true});
  write('old-dir','replacement');
  rmSync(join(cwd,'old-file'));
  mkdirSync(join(cwd,'old-file'));
  write('old-file/file','descendant');
  assert.deepEqual(JSON.parse(revision(cwd,{review:true}).changes).map(({path,headMode,worktreeMode})=>[path,headMode,worktreeMode]),[
    ['old-dir',null,'100644'],['old-dir/file','100644',null],['old-file','100644',null],['old-file/file',null,'100644']
  ]);
});

test('binary and oversized changes fail closed before consent or before review',async t=>{
  const {cwd,write,run,calls} = fixture(t);
  write('binary',Buffer.from([0,255]));
  await assert.rejects(run(undefined,{confirm:()=>assert.fail('Unsupported evidence reached consent')}),/Unsupported review text/);
  rmSync(join(cwd,'binary'));
  const result = await run(({agent})=>{ if (agent==='worker') write('huge', 'x'.repeat(maxReviewBytes)); });
  assert.equal(result.phase,'blocked');
  assert.deepEqual(calls,['worker-1']);
});

test('native nested TAP uses a top-level plan beside test and suite totals',async t=>{
  const {cwd,write} = fixture(t);
  write('unit.test.cjs',`const {describe,it}=require('node:test');
    describe('outer',()=>describe('inner',()=>{it('one # TODO is a literal label',()=>{});it('two',()=>{});}));
    describe('empty A',()=>{});describe('empty B',()=>{});`);
  assert.deepEqual(await check(cwd),{total:2,passed:2,failed:0});
  write('unit.test.cjs',`const {describe,it}=require('node:test');const assert=require('node:assert/strict');
    describe('outer',()=>describe('inner',()=>{
      it('one',()=>assert.deepEqual({text:'before\\nnot ok 1 - literal # TODO\\n1..99'},{text:'after'}));
      it('two',()=>{});
    }));`);
  assert.deepEqual(await check(cwd),{total:2,passed:1,failed:1});
});

const tapResult = (label, type='test', indent='') => `${indent}${label}\n${indent}  ---\n${indent}  duration_ms: 1\n${indent}  type: '${type}'\n${indent}  ...\n`;
const tapSummary = ({plan=1,total=1,suites=0,passed=total,failed=0}={}) =>
  `1..${plan}\n# tests ${total}\n# suites ${suites}\n# pass ${passed}\n# fail ${failed}\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1.25\n`;
const passingTap = `TAP version 13\n${tapResult('ok 1 - sample')}${tapSummary()}`;

test('summary counts, duration and top-level TAP plan must be numeric and consistent',()=>{
  const valid = passingTap;
  assert.deepEqual(testEvidence({status:0,stdout:valid}),{total:1,passed:1,failed:0});
  for (const [from,to] of [['1..1','1..0'],['1..1','1..2'],['ok 1','ok 2'],['ok 1','not ok 1'],['1..1','1..01'],
    ['# suites 0','# suites 9007199254740992'],['# tests 1','# tests 2'],['1.25','.'],['1.25','1.2.3'],['1.25','9'.repeat(310)]]) {
    assert.throws(()=>testEvidence({status:0,stdout:valid.replace(from,to)}));
  }
  assert.throws(()=>testEvidence({status:0,stdout:valid+'\n'}));
});

test('actual TAP records cannot contradict a clean summary, even in nested suites',()=>{
  const child = tapResult('ok 1 - child', 'test', '    ');
  const suite = tapResult('ok 1 - suite', 'suite');
  const nested = `TAP version 13\n${child}    1..1\n${suite}${tapSummary({suites:1})}`;
  assert.deepEqual(testEvidence({status:0,stdout:nested}),{total:1,passed:1,failed:0});
  for (const [name,stdout] of [
    ...['ok 1 - sample # SKIP','ok 1 - sample # tOdO not yet','ok 1 # skip why','ok 1 # TODO'].map(label=>
      [label,passingTap.replace('ok 1 - sample',label)]),
    ...['ok 1 - child # sKiP','ok 1 - child # TODO reason','ok 1 # Skip reason','ok 1 # tOdO'].map(label=>
      [`nested ${label}`,nested.replace('ok 1 - child',label)]),
    ['bailout',passingTap.replace('ok 1 - sample','Bail out! interrupted\nok 1 - sample')],
    ['nested bailout',nested.replace(child,`    Bail out!\n${child}`)],
    ['negative result',nested.replace('ok 1 - child','ok -1 - child')],
    ['malformed result',nested.replace('ok 1 - child','ok 1child')],
    ['extra result after plan',nested.replace(suite,`${child}${suite}`)],
    ['duplicate result',nested.replace(child,`${child}${child}`)],
    ['duplicate outer result',passingTap.replace(tapSummary(),`${tapResult('ok 1 - duplicate')}${tapSummary({plan:2})}`)],
    ['missing result',nested.replace(child,'')],
    ['missing plan',nested.replace('    1..1\n','')],
    ['missing outer plan',passingTap.replace('1..1\n','')],
    ['negative plan',nested.replace('    1..1','    1..-1')],
    ['duplicate plan',nested.replace('    1..1','    1..1\n    1..1')],
    ['extra outer plan',passingTap.replace('1..1','1..1\n1..1')],
    ['malformed plan',nested.replace('    1..1','    1..1junk')],
    ['wrong child plan',nested.replace('    1..1','    1..2')],
    ['wrong test count',nested.replace(tapSummary({suites:1}),tapSummary({total:2,suites:1}))],
    ['wrong suite count',nested.replace('# suites 1','# suites 2')],
    ['missing result type',nested.replace("      type: 'test'\n",'')],
    ['duplicate result type',nested.replace("      type: 'test'\n","      type: 'test'\n      type: 'suite'\n")],
    ['missing result end marker',nested.replace('      ...\n','')],
    ['contradictory nested failure',nested.replace('ok 1 - child','not ok 1 - child')]
  ]) assert.throws(()=>testEvidence({status:0,stdout}),name);
});

test('successful Node TAP diagnostics allow only a framed duration and type at every nesting',async t=>{
  for (const [name,diagnostic] of [
    ['missing duration',d=>d.replace('  duration_ms: 1\n','')],
    ['duplicate duration',d=>d.replace('  duration_ms: 1\n','  duration_ms: 1\n  duration_ms: 1\n')],
    ...['NaN','Infinity','9'.repeat(310),'invalid','1.2.3','-1','1 # TODO'].map(value=>
      [`invalid duration ${value.slice(0,12)}`,d=>d.replace('duration_ms: 1',`duration_ms: ${value}`)]),
    ['failure metadata',d=>d.replace('  ...',"  failureType: 'testCodeFailure'\n  error: 'failed'\n  ...")],
    ['unknown field',d=>d.replace('  ...','  extra: 1\n  ...')],
    ['nested failure and plan',d=>d.replace('  ...',`${tapResult('not ok 1 - hidden # TODO','test','    ')}    1..1\n  ...`)],
    ['contradictory plan',d=>d.replace('  ...','    1..99\n  ...')],
    ['hidden directive',d=>d.replace('  ...','    # SKIP hidden\n  ...')],
    ['missing type',d=>d.replace(/  type:.*\n/,'')],
    ['invalid type',d=>d.replace(/type: '[^']+'/,'type: test')],
    ['duplicate type',d=>d.replace('  ...',"  type: 'test'\n  ...")],
    ['malformed start marker',d=>d.replace('  ---','  --- extra')],
    ['malformed end marker',d=>d.replace('  ...','   ...')]
  ]) await t.test(name,()=>{
    for (const [level,type] of [[0,'test'],[0,'suite'],[1,'test']]) {
      const indent = '    '.repeat(level);
      const valid = tapResult('ok 1 - sample',type);
      const malformed = diagnostic(valid).replace(/^./gm,first=>indent+first);
      const body = level ? `${malformed}    1..1\n${tapResult('ok 1 - parent','suite')}` :
        type==='suite' ? `${tapResult('ok 1 - child','test','    ')}    1..1\n${malformed}` : malformed;
      const stdout = `TAP version 13\n${body}${tapSummary({suites:Number(level>0 || type==='suite')})}`;
      assert.throws(()=>testEvidence({status:0,stdout}),/Invalid Node TAP result or plan/,`${type} at level ${level}`);
    }
  });
});

test('timeout, interruption, prose, missing and empty test evidence never pass',()=>{
  for (const result of [{error:{code:'ETIMEDOUT'},stdout:passingTap},{signal:'SIGTERM',stdout:passingTap},{stdout:'PASS'},{},{stdout:'\n1..0\n# tests 0\n# suites 0\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1\n'}]) {
    assert.throws(()=>testEvidence({status:0,...result}));
  }
});
