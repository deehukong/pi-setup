import assert from 'node:assert/strict';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import test from 'node:test';
import {CheckInterruptedError,verificationProfile} from '../workflows/gates.mjs';
import {goEvidence} from '../workflows/profiles-go.mjs';

const passes = total=>({total,passed:total,failed:0});
const node = `'${process.execPath.replaceAll("'","'\\''")}'`;

function fixture(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(),'verification profiles ')));
  const cwd = join(dir,'project with spaces');
  const bin = join(dir,'bin');
  const home = join(dir,'home');
  for (const path of [cwd,bin,home]) mkdirSync(path);
  const setPath = path=>{process.env.PATH = path;};
  const saved = {...process.env};
  setPath(bin);
  process.env.HOME = home;
  t.after(()=>{
    for (const name of Object.keys(process.env)) if (!Object.hasOwn(saved,name)) delete process.env[name];
    Object.assign(process.env,saved);
    rmSync(dir,{recursive:true,force:true});
  });
  writeFileSync(join(cwd,'go.mod'),'module example.test/profiles\n\ngo 1.23\n');
  const program = (name,body,where=bin)=>{
    const path = join(where,name);
    // A synthetic executable, not a project test command or provider.
    writeFileSync(path,`#!/bin/sh\nexec ${node} "$0.mjs" "$@"\n`,{mode:0o755});
    writeFileSync(`${path}.mjs`,`import {appendFileSync,writeFileSync} from 'node:fs';\n${body}`);
    return path;
  };
  return {dir,cwd,bin,program,setPath};
}

const validReceipt = '{"version":1,"total":1,"passed":1,"failed":0}\n';
function python(t,body) {
  const {cwd,program} = fixture(t);
  const profile = () => verificationProfile(cwd,'python');
  return {cwd,profile,write:(receipt,exitCode=0)=>program('python3',`
    ${body ?? ''}
    ${receipt===undefined?'':`writeFileSync(3,${JSON.stringify(receipt)});`}
    process.exitCode = ${exitCode};
  `)};
}

test('verificationProfile defaults to the unsharded Node check and exposes a frozen fixed contract',async t=>{
  const {cwd} = fixture(t);
  writeFileSync(join(cwd,'test.cjs'),"require('node:test')('one',()=>{});\n");
  const profile = verificationProfile(cwd);
  assert.equal(profile.name,'node');
  assert.equal(profile.command,'node --test --test-reporter=tap');
  assert.equal(profile.identity,verificationProfile(cwd,'node').identity);
  assert.match(profile.identity,/^[0-9a-f]{64}$/);
  assert.ok(Object.isFrozen(profile));
  profile.assertCurrent();
  assert.deepEqual(await profile.run(),passes(1));
  for (const name of ['','Python','node --test','__proto__',null,{}]) {
    assert.throws(()=>verificationProfile(cwd,name),/Unknown verification profile/);
  }
});

test('verificationProfile refuses missing, non-executable, relative and project-local tools before execution',t=>{
  const {cwd,bin,program,setPath} = fixture(t);
  assert.throws(()=>verificationProfile(cwd,'python'),/profile unavailable/);
  assert.throws(()=>verificationProfile(cwd,'go'),/profile unavailable/);
  const path = program('python3',"writeFileSync('executed','');");
  chmodSync(path,0o644);
  assert.throws(()=>verificationProfile(cwd,'python'),/profile unavailable/);
  chmodSync(path,0o755);
  for (const prefix of ['.','relative','']) {
    setPath(`${prefix}${delimiter}${bin}`);
    assert.throws(()=>verificationProfile(cwd,'python'),/profile unavailable/);
  }
  setPath(cwd);
  symlinkSync(path,join(cwd,'python3'));
  assert.throws(()=>verificationProfile(cwd,'python'),/profile unavailable/);
  const localAlias = join(bin,'local alias');
  symlinkSync(cwd,localAlias);
  setPath(localAlias);
  assert.throws(()=>verificationProfile(cwd,'python'),/profile unavailable/);
  setPath(bin);
  rmSync(join(cwd,'python3'));
  program('python3',"writeFileSync('executed','');",cwd);
  rmSync(path);
  symlinkSync(join(cwd,'python3'),path);
  assert.throws(()=>verificationProfile(cwd,'python'),/profile unavailable/);
  assert.ok(!existsSync(join(cwd,'executed')));
});

test('verificationProfile binds tool identity and rejects replacement, removal, redirection and PATH drift',async t=>{
  const {cwd,dir,bin,program,setPath} = fixture(t);
  const body = "writeFileSync('executed','');";
  const path = program('python3',body);
  const first = verificationProfile(cwd,'python');
  assert.equal(first.identity,verificationProfile(cwd,'python').identity);
  renameSync(path,`${path}.old`);
  assert.throws(first.assertCurrent,/profile unavailable/);
  program('python3',body);
  assert.notEqual(first.identity,verificationProfile(cwd,'python').identity);
  await assert.rejects(first.run(),/profile changed/);
  const other = join(dir,'other');
  mkdirSync(other);
  const target = program('python3',body,other);
  const second = verificationProfile(cwd,'python');
  setPath(`${other}${delimiter}${bin}`);
  assert.throws(second.assertCurrent,/profile changed/);
  setPath(bin);
  second.assertCurrent();
  rmSync(path);
  symlinkSync(target,path);
  assert.throws(second.assertCurrent,/profile changed/);
  assert.ok(!existsSync(join(cwd,'executed')));
});

test('verificationProfile requires a regular go.mod at the selected root, not an ancestor or symlink',t=>{
  const {cwd,program} = fixture(t);
  program('go','');
  const nested = join(cwd,'nested');
  mkdirSync(nested);
  assert.throws(()=>verificationProfile(nested,'go'),/profile unavailable/);
  const profile = verificationProfile(cwd,'go');
  renameSync(join(cwd,'go.mod'),join(cwd,'real.mod'));
  symlinkSync(join(cwd,'real.mod'),join(cwd,'go.mod'));
  assert.throws(profile.assertCurrent,/profile unavailable/);
  assert.throws(()=>verificationProfile(cwd,'go'),/profile unavailable/);
});

test('verificationProfile Python uses fixed isolation flags, ignores incidental output and returns exact receipts',async t=>{
  const {cwd,profile,write} = python(t,`
    writeFileSync('args.json',JSON.stringify(process.argv.slice(2)));
    process.stdout.write(${JSON.stringify(validReceipt+validReceipt)});
    process.stderr.write('not evidence');
  `);
  write(validReceipt);
  const gate = profile();
  assert.equal(gate.command,'python3 -I -B -S <bundled unittest discovery runner>');
  assert.ok(!existsSync(join(cwd,'args.json')));
  assert.deepEqual(await gate.run(),passes(1));
  const args = JSON.parse(readFileSync(join(cwd,'args.json'),'utf8'));
  assert.deepEqual(args.slice(0,3),['-I','-B','-S']);
  assert.match(args[3],/\/workflows\/profiles-unittest\.py$/);
  assert.equal(args.length,4);
  write('{"version":1,"total":2,"passed":1,"failed":1}\n',1);
  assert.deepEqual(await profile().run(),{total:2,passed:1,failed:1});
});

test('verificationProfile Python rejects malformed, missing, forged stdout and inconsistent receipts',async t=>{
  const {profile,write} = python(t,`process.stdout.write(${JSON.stringify(validReceipt)});`);
  for (const [receipt,code] of [
    [undefined,0],[undefined,1],[validReceipt,1],[validReceipt+validReceipt,0],
    [validReceipt.trimEnd(),0],[validReceipt+'\n',0],['{}\n',0],
    ['{"version":1,"total":1,"passed":0,"failed":0}\n',0],
    ['{"version":1,"total":0,"passed":0,"failed":0}\n',0],
    ['{"version":1,"total":9007199254740992,"passed":9007199254740992,"failed":0}\n',0],
    ['{"version":1,"invalid":true}\n',2]
  ]) {
    write(receipt,code);
    await assert.rejects(profile().run(),receipt===undefined?CheckInterruptedError:/unittest/);
  }
});

const pkg = 'example.test/profiles';
const now = '2026-12-24T01:23:45.000012345-08:00';
const event = (Action,fields={},Package=pkg)=>({Time:now,Action,Package,...fields});
const out = (Output,fields={},name)=>event('output',{Output,...fields},name);
const run = Test=>event('run',{Test});
const result = (Action,Test)=>event(Action,{Elapsed:0,...(Test===undefined?{}:{Test})});
const trailer = (action,pack=pkg)=>out(`${action==='fail'?'FAIL':'ok  '}\t${pack}\t0.100s\n`,{},pack);
const simple = [event('start'),run('TestReady'),result('pass','TestReady'),out('PASS\n'),trailer('pass'),result('pass')];
const encodeEvents = events=>Buffer.from(events.map(event=>JSON.stringify(event)+'\n').join(''));
const modulePath = 'example.invalid/check/'+'packagesegment/'.repeat(72)+'last';
const pathOfLength = length=>('example.invalid/'+'packagesegment/'.repeat(300)).slice(0,length-4)+'last';
function splitTrailer(action,name,text=action==='skip' ? `?   \t${name}\t[no test files]\n` : trailer(action,name).Output) {
  // These fixtures use ASCII so 1024 characters are the 1024 native bytes.
  return text.match(/[\s\S]{1,1024}/g).map(part=>out(part,{},name));
}
function packageRun(name,action,outputs=splitTrailer(action,name),logs=[]) {
  const test = 'TestReady', marker = action.toUpperCase();
  return [event('start',{},name),...(action==='skip' ? [] : [event('run',{Test:test},name),out(`=== RUN   ${test}\n`,{Test:test},name),
    ...logs.map(log=>out(log,{Test:test},name)),out(`--- ${marker}: ${test} (0.00s)\n`,{Test:test},name),
    event(action,{Test:test,Elapsed:0},name),out(`${marker}\n`,{},name)]),...outputs,event(action,{Elapsed:0.100},name)];
}

const goSettings = ['GOFLAGS','GOENV','GOPROXY','GOPRIVATE','GONOPROXY','GOSUMDB','GOVCS',
  'GOTOOLCHAIN','GOWORK','GO111MODULE','GOOS','GOCACHEPROG'];

function golang(t) {
  const {cwd,program} = fixture(t);
  const profile = ()=>verificationProfile(cwd,'go');
  return {cwd,profile,write:(events,status=0)=>{
    const data = Buffer.concat(events.map(entry=>Buffer.isBuffer(entry) ? entry :
      Buffer.from(typeof entry==='string'?entry:JSON.stringify(entry)+'\n')));
    program('go',`
      const env = Object.fromEntries(${JSON.stringify(goSettings)}.map(key=>[key,process.env[key]]));
      writeFileSync('launch.json',JSON.stringify({args:process.argv.slice(2),env}));
      const data = Buffer.from(${JSON.stringify(data.toString('base64'))},'base64');
      process.stdout.write(data.slice(0,20));
      process.stdout.write(data.slice(20));
      process.exitCode = ${status};
    `);
  }};
}

test('verificationProfile Go validates interleaved packages, subtests, examples and fixed offline command',async t=>{
  const {cwd,profile,write} = golang(t);
  const noFiles = pkg+'/library';
  // Attempt external Go settings; development-shell variables are not written back.
  const overrides = {GOFLAGS:'-exec not-approved',GOENV:'/unused',GOPROXY:'direct',GONOPROXY:'*',GOPRIVATE:'*',
    GOSUMDB:'external',GOVCS:'*:all',GOTOOLCHAIN:'go99.9',GOWORK:'/unused',GO111MODULE:'off',GOOS:'other',GOCACHEPROG:'external'};
  Object.assign(process.env,overrides);
  write([event('start'),event('start',{},noFiles),run('TestParent'),run('TestParent/nested/name'),
    event('pause',{Test:'TestParent/nested/name'}),out(`?   \t${noFiles}\t[no test files]\n`,{},noFiles),event('skip',{Elapsed:0},noFiles),
    event('cont',{Test:'TestParent/nested/name'}),result('pass','TestParent/nested/name'),result('pass','TestParent'),
    run('Example'),out('not a summary: ∑\n',{Test:'Example'}),result('pass','Example'),out('PASS\n'),trailer('pass'),result('pass')]);
  const gate = profile();
  assert.equal(gate.command,'go test -json -count=1 -mod=readonly -buildvcs=false ./...');
  assert.deepEqual(await gate.run(),passes(3));
  const {args,env} = JSON.parse(readFileSync(join(cwd,'launch.json'),'utf8'));
  assert.deepEqual(args,['test','-json','-count=1','-mod=readonly','-buildvcs=false','./...']);
  for (const [key,value] of Object.entries({GOFLAGS:'',GOENV:'off',GOPROXY:'off',GOPRIVATE:'',GONOPROXY:'',
    GOSUMDB:'off',GOVCS:'*:off',GOTOOLCHAIN:'local',GOWORK:'off',GO111MODULE:'on'})) assert.equal(env[key],value);
  assert.ok(!Object.hasOwn(env,'GOOS') && !Object.hasOwn(env,'GOCACHEPROG'));
  for (const [key,value] of Object.entries(overrides)) assert.equal(process.env[key],value);

  write([event('start'),run('TestParent'),run('TestParent/sub'),result('fail','TestParent/sub'),result('fail','TestParent'),
    out('FAIL\n'),trailer('fail'),result('fail')],1);
  assert.deepEqual(await profile().run(),{total:2,passed:0,failed:2});
});

test('verificationProfile Go rejects unsupported events, skips, bailouts, malformed events and inconsistent closures',async t=>{
  const {profile,write} = golang(t);
  const empty = [event('start'),out(`?   \t${pkg}\t[no test files]\n`),result('skip')];
  const [start,begin,end,summary,finish,close] = simple;
  for (const [label,events,status=0] of [
    ['no packages',[]],['only packages without tests',empty],['no actual tests',[start,summary,finish,close]],
    ['no native marker',[start,begin,end,finish,close]],['missing close',simple.slice(0,-1)],
    ['another package not closed',[...simple,event('start',{},pkg+'/missing')]],
    ['duplicate close',[...simple,close]],['duplicate run',[start,begin,begin,end,summary,finish,close]],
    ['duplicate outcome',[start,begin,end,end,summary,finish,close]],
    ['duplicate package start',[start,...simple]],['unsupported action',[start,event('attr',{Key:'x',Value:'y'}),...simple.slice(1)]],
    ['unknown field',[{...start,Extra:true},...simple.slice(1)]],['malformed JSON',[...simple,'not JSON\n']],
    ['partial line',[...simple,'{}']],['duplicate member',[...simple,'{"Action":"skip","\\u0041ction":"pass"}\n']],
    ['status mismatch',simple,1],['test skip',[start,begin,result('skip','TestReady'),summary,finish,close]],
    ['orphan subtest',[start,run('TestReady/child'),result('pass','TestReady/child'),summary,finish,close]],
    ['unclosed subtest',[start,begin,run('TestReady/child'),end,summary,finish,close]],
    ['failed subtest reported under passing parent',[start,begin,run('TestReady/child'),result('fail','TestReady/child'),end,
      out('FAIL\n'),trailer('fail'),result('fail')],1],
    ['build failure',[{Action:'build-output',ImportPath:pkg,Output:'compiler diagnostic\n'},
      {Action:'build-fail',ImportPath:pkg},start,out(`FAIL\t${pkg} [build failed]\n`),{...result('fail'),FailedBuild:pkg}],1],
    ['aborted test executable',[start,begin,trailer('fail'),result('fail')],1]
  ]) {
    write(events,status);
    await assert.rejects(profile().run(),/Invalid Go test evidence/,label);
  }
});

test('goEvidence settles consistent Go test skips without accepting them as evidence',()=>{
  const parent = 'TestParent', subtest = `${parent}/skipped`, failing = 'TestFailure';
  const start = [event('start'),run(parent),run(subtest)];
  const skip = result('skip',subtest);
  const failure = [run(failing),out('SIGQUIT: quit\n',{Test:failing}),result('fail',failing),
    out('FAIL\n'),trailer('fail'),result('fail')];
  for (const [label,events,status,interrupted=false] of [
    ['passed parent and skipped subtest',[...start,skip,result('pass',parent),...failure],1],
    ['skipped parent with settled child',[...start,skip,result('skip',parent),...failure],1],
    ['otherwise passing suite',[...start,skip,result('pass',parent),out('PASS\n'),trailer('pass'),result('pass')],0],
    ['skip from a paused subtest',[...start,event('pause',{Test:subtest}),skip,result('pass',parent),...failure],1,true],
    ['skip with invalid elapsed time',[...start,{...skip,Elapsed:-1},result('pass',parent),...failure],1,true],
    ['skip with an open child',[...start,result('skip',parent),skip,...failure],1,true],
    ['skip cannot contradict a failed child',[...start,result('fail',subtest),result('skip',parent),...failure],1,true],
    ['inconsistent package marker after skip',[...start,skip,result('pass',parent),run(failing),
      out('SIGQUIT: quit\n',{Test:failing}),result('pass',failing),out('FAIL\n'),trailer('fail'),result('fail')],1,true]
  ]) {
    const reader = goEvidence();
    assert.equal(reader.write(encodeEvents(events)),interrupted,label);
    if (!interrupted) assert.throws(()=>reader.finish(status),/Invalid Go test evidence/,label);
  }
});

test('goEvidence settles an oversized Go test name only when its lifecycle is consistent',()=>{
  const name = `Test${'x'.repeat(4200)}`;
  const begin = [event('start'),run(name),out('SIGQUIT: quit\n',{Test:name})];
  const reports = [out('FAIL\n'),trailer('fail'),result('fail')];
  const settled = goEvidence();
  assert.equal(settled.write(encodeEvents([...begin,result('fail',name),...reports])),false);
  assert.throws(()=>settled.finish(1),/Invalid Go test evidence/);
  const stopped = goEvidence();
  assert.equal(stopped.write(encodeEvents([...begin,out('SIGQUIT: quit\n',{Test:name}),...reports.slice(1)])),true);
});

test('goEvidence accepts real Go timestamp forms but rejects impossible calendar and clock fields',()=>{
  const read = Time=>{
    const reader = goEvidence();
    reader.write(Buffer.from(simple.map(event=>JSON.stringify({...event,Time})+'\n').join('')));
    return reader.finish(0);
  };
  for (const Time of [now,'2024-02-29T00:00:00Z','2000-02-29T23:59:59.1+05:45','0000-02-29T00:00:00Z']) {
    assert.deepEqual(read(Time),passes(1),Time);
  }
  for (const Time of ['2026-02-31T12:00:00Z','2024-04-31T12:00:00Z','1900-02-29T12:00:00Z','2024-01-00T12:00:00Z',
    '2024-13-01T12:00:00Z','2024-01-01T24:00:00Z','2024-01-01T00:60:00Z','2024-01-01T00:00:60Z',
    '2024-01-01T00:00:00.Z','2024-01-01T00:00:00.0000000001Z','2024-01-01T00:00:00+24:00','2024-01-01T00:00:00-08:60']) {
    assert.throws(()=>read(Time),/Invalid Go test evidence/,Time);
  }
});

test('goEvidence reassembles native split trailers across interleaved Go packages',()=>{
  const names = ['a','b','c'].map(segment=>`${modulePath}/${(segment+'/').repeat(950)}last`);
  const [pass,fail,skip] = ['pass','fail','skip'].map((action,i)=>{
    const events = packageRun(names[i],action,undefined,action==='fail' ? ['partialsignal: killed\n','SIGQUIT: ignored\n'] : []);
    assert.deepEqual(events.slice(-4,-2).map(event=>event.Output.length),[1024,1024]);
    return events;
  });
  const runs = [pass,fail,skip];
  const events = [...runs.flatMap(run=>run.slice(0,-4)),...Array.from({length:4},(_,i)=>runs.map(run=>run.at(i-4))).flat()];
  const reader = goEvidence();
  for (const event of events) assert.equal(reader.write(encodeEvents([event])),false);
  assert.deepEqual(reader.finish(1),{total:2,passed:1,failed:1});
});

const failureFragments = name=>{
  const text = trailer('fail',name).Output;
  // test2json can expose the framing marker when its input buffer splits
  // before it gets to process a whole marked line.
  return splitTrailer('fail',name,text.length+1>4096 ? '\x16'+text : text);
};

test('goEvidence settles native Go passes and failures at and across the converter boundaries',()=>{
  for (const length of [1011,1012,1017,1018,1019,modulePath.length,4096,4200]) {
    const name = pathOfLength(length);
    for (const action of ['pass','fail']) {
      const parts = action==='fail' ? failureFragments(name) : splitTrailer(action,name);
      assert.equal(parts.length===1,length===1011);
      const reader = goEvidence(), code = Number(action==='fail');
      assert.equal(reader.write(encodeEvents(packageRun(name,action,parts,['SIGQUIT: ignored\n','signal: killed\n']))),false);
      if (length>4096) assert.throws(()=>reader.finish(code),/Invalid Go test evidence/);
      else assert.deepEqual(reader.finish(code),{total:1,passed:1-code,failed:code});
    }
  }
});

test('goEvidence detects stopped Go tests with split trailers at each field boundary even for invalid evidence',()=>{
  for (const length of [1012,1017,1018,1019,modulePath.length,3072,4096,4200]) {
    const name = pathOfLength(length);
    const fields = {Test:length===3072 ? 'TestReady/'+'x'.repeat(4096) : 'TestReady'};
    const parts = failureFragments(name).map(part=>({...part,
      ...(length===modulePath.length ? {Time:'invalid'} : length===4200 ? fields : {})}));
    assert.ok(parts.length>1);
    for (const diagnostic of ['l: killed\n','UIT: quit\n']) {
      const reader = goEvidence();
      const prefix = diagnostic.startsWith('l') ? 'signa' : 'SIGQ';
      const events = [event('start',{},name),event('run',fields,name),out('#'.repeat(1024-prefix.length)+prefix,fields,name),
        out(diagnostic,fields,name),...(prefix==='SIGQ' ? [out('goroutine 1 [running]:\n',fields,name)] : []),parts[0],
        ...simple,...parts.slice(1,-1)];
      assert.equal(reader.write(encodeEvents(events)),false,`${length}: still waiting for the full failure trailer`);
      assert.equal(reader.write(encodeEvents(parts.slice(-1))),true,`${length}: ${diagnostic}`);
    }
  }
});

test('goEvidence does not turn mismatched, malformed or test-attributed split trailers into valid evidence',()=>{
  const [first,last] = splitTrailer('pass',modulePath);
  assert.ok(first.Output.length===1024 && last.Output.endsWith('\n'));
  const wrongPackage = pkg+'/other';
  for (const [label,parts] of [
    ['missing fragment',[first]],['mismatched path',[first,{...last,Output:'not-the-package\t0.100s\n'}]],
    ['wrong Package field',[first,{...last,Package:wrongPackage}]],['reordered fragments',[last,first]],
    ['extra newline',[first,{...last,Output:last.Output+'\n'}]],['intervening output',[first,out('log\n',{},modulePath),last]],
    ['ambiguous line start',[out('partial',{},modulePath),first,last]],
    ['attributed start',[{...first,Test:'TestReady'},last]],['attributed end',[first,{...last,Test:'TestReady'}]],
    ['malformed event',[first,{...last,Extra:true}]],['invalid timestamp',[{...first,Time:'not a time'},last]],
    ['wrong trailer kind',splitTrailer('fail',modulePath)]
  ]) {
    const reader = goEvidence();
    assert.equal(reader.write(encodeEvents(packageRun(modulePath,'pass',parts))),false,label);
    assert.throws(()=>reader.finish(0),/Invalid Go test evidence/,label);
  }
  const [failureStart,failureEnd] = splitTrailer('fail',modulePath);
  for (const parts of [[{...failureStart,Test:'TestReady'},failureEnd],[failureStart,{...failureEnd,Test:'TestReady'}]]) {
    const reader = goEvidence();
    assert.equal(reader.write(encodeEvents(packageRun(modulePath,'fail',parts))),false);
    assert.throws(()=>reader.finish(1),/Invalid Go test evidence/);
  }
});

test('goEvidence does not associate a stop with a mismatched split failure trailer',()=>{
  const [first,last] = splitTrailer('fail',modulePath), other = pkg+'/other';
  const start = event('start',{},modulePath), signal = out('signal: killed\n',{},modulePath);
  for (const parts of [[first,{...last,Package:other}],[first,{...last,Output:'wrong\t0.100s\n'}],
    [first,out('unrelated output\n',{},modulePath),last],splitTrailer('fail',other)]) {
    const reader = goEvidence();
    assert.equal(reader.write(encodeEvents([start,signal,...parts,event('fail',{Elapsed:0.100},modulePath)])),false);
    assert.throws(()=>reader.finish(1),/Invalid Go test evidence/);
  }
});

test('goEvidence accepts a 64 KiB JSON line and immediately interrupts on an extra byte',()=>{
  const [start,begin,...rest] = simple;
  const recordLength = Buffer.byteLength(JSON.stringify(out('é')));
  const record = Buffer.from(JSON.stringify(out('é'+'x'.repeat(65536-recordLength))));
  assert.equal(record.length,65536);

  const reader = goEvidence();
  assert.equal(reader.write(encodeEvents([start,begin])),false);
  assert.equal(reader.write(record.subarray(0,4096)),false);
  assert.equal(reader.write(record.subarray(4096)),false);
  assert.equal(reader.write(Buffer.concat([Buffer.from('\n'),encodeEvents(rest)])),false);
  assert.deepEqual(reader.finish(0),passes(1));

  const split = goEvidence();
  assert.equal(split.write(record.subarray(0,4096)),false);
  assert.equal(split.write(record.subarray(4096)),false);
  assert.equal(split.write(Buffer.from('x')),true,'overflow must interrupt without waiting for a newline');
  assert.equal(goEvidence().write(Buffer.concat([record,Buffer.from('x\n')])),true,'overflow in a framed line must interrupt');
});

test('verificationProfile Go detects terminated test executables despite partial output and invalid test evidence',async t=>{
  const [start,begin] = simple;
  const reports = [trailer('fail'),result('fail')];
  const subtest = {Test:'TestReady/child'};
  const longTest = {Test:`TestReady/${'x'.repeat(4200)}`};
  const other = `${pkg}/other`;
  const {profile,write} = golang(t);
  for (const [label,events] of [
    ['signal',[start,begin,out('signal: killed\n',{Test:'TestReady'})]],
    ['appended signal',[start,begin,out('partialsignal: killed\n',{Test:'TestReady'})]],
    ['split signal in a nested subtest',[start,begin,run(subtest.Test),out('#'.repeat(1019)+'signa',subtest),
      event('start',{},other),out('unrelated output\n',{},other),out('l: killed\n',subtest)]],
    ['oversized subtest name',[start,begin,run(longTest.Test),out('signal: killed\n',longTest)]],
    ['malformed earlier event',[start,Buffer.from([255,10]),out('signal: killed\n',{Test:'TestWithoutRun'})]],
    ['runtime stack trace before test completion',[start,begin,out('SIGQUIT: quit\n'),out('goroutine 1 [running]:\n'),out('FAIL\n')]],
    ['inconsistent completion marker',[start,begin,out('SIGQUIT: quit\n'),result('pass','TestReady'),out('FAIL\n')]],
    ['driver stop after completion',[start,begin,result('pass','TestReady'),out('PASS\n'),out('*** Test I/O incomplete 2s after exiting.\n')]],
    ['signal after completion',[start,begin,result('pass','TestReady'),out('PASS\n'),out('partialsig'),out('nal: killed\n')]]
  ]) {
    write([...events,...reports],1);
    await assert.rejects(profile().run(),CheckInterruptedError,label);
  }
  for (const events of [[out('signa\n'),out('l: killed\n')],[out('signa',{},other),out('l: killed\n')]]) {
    write([start,begin,...events,...reports],1);
    await assert.rejects(profile().run(),/Invalid Go test evidence/);
  }
});

test('verificationProfile Go recognizes runtime diagnostics appended to or split across Go output events',async t=>{
  const {profile,write} = golang(t);
  const [start,begin] = simple;
  const subtest = {Test:'TestReady/child'}, other = `${pkg}/other`;
  for (const [label,fragments] of [
    ['appended SIGQUIT',[out('partialSIGQUIT: quit\n',subtest)]],
    ['split SIGQUIT',[out('#'.repeat(1020)+'SIGQ',subtest),out('other package\n',{},other),out('UIT: quit\n',subtest)]],
    ['split timeout',[out('#'.repeat(1004)+'panic: test timed ou',subtest),out('t after 10m0.001s\n',subtest)]],
    ['split driver diagnostic',[out('#'.repeat(1013)+'*** Test I/',subtest),out('O incomplete 2s after exiting.\n',subtest)]]
  ]) {
    write([start,event('start',{},other),begin,run(subtest.Test),...fragments,out('goroutine 1 [running]:\n',subtest),
      trailer('fail'),result('fail')],1);
    await assert.rejects(profile().run(),CheckInterruptedError,label);
  }
  for (const fragments of [[out('SIGQ\n',subtest),out('UIT: quit\n',subtest)],
    [out('SIGQ',{},other),out('UIT: quit\n',subtest)]]) {
    write([start,event('start',{},other),begin,run(subtest.Test),...fragments,trailer('fail'),result('fail')],1);
    await assert.rejects(profile().run(),/Invalid Go test evidence/);
  }
});

test('verificationProfile Go trusts normal test completion over incidental signal-like output',async t=>{
  const {profile,write} = golang(t);
  const [start,begin,end,summary,finish,close] = simple;
  write([start,begin,out('signal: killed\n',{Test:'TestReady'}),end,summary,finish,close]);
  assert.deepEqual(await profile().run(),passes(1));
  write([start,begin,out('SIGTERM: ignored\n',{Test:'TestReady'}),out('partialSIGQ'),out('UIT: quit\n'),
    out('fixture_test.go:8: ordinary failure\n'),result('fail','TestReady'),out('FAIL\n'),trailer('fail'),result('fail')],1);
  assert.deepEqual(await profile().run(),{total:1,passed:0,failed:1});
});

test('verificationProfile Go settles ordinary failure after signal-like TestMain cleanup logs',async t=>{
  const {profile,write} = golang(t);
  for (const name of [pkg,modulePath]) {
    const records = packageRun(name,'fail');
    const marker = records.findIndex(event=>event.Output==='FAIL\n');
    for (const diagnostic of ['SIGTERM: ignored\n','DESIGN: cleanup\n','SIGQUIT: ignored\n','signal: no jobs\n',
      'SIGQUIT: quit is disabled here\n','panic: test timed out after cleanup\n','*** Test killed: cleanup log\n']) {
      write([...records.slice(0,marker+1),out(diagnostic,{},name),...records.slice(marker+1)],1);
      assert.deepEqual(await profile().run(),{total:1,passed:0,failed:1},diagnostic);
    }
  }
});

test('goEvidence detects native stops after a Go FAIL marker and before its split trailer',()=>{
  const name = modulePath, records = packageRun(name,'fail');
  const marker = records.findIndex(event=>event.Output==='FAIL\n');
  for (const [label,fragments] of [
    ['runtime header',[out('partialSIGQUIT: qu',{},name),out('it\n',{},name),out('goroutine 1 [running]:\n',{},name)]],
    ['runtime fatal fault',[out('SIGSEGV: segmentation violation\n',{},name)]],
    ['operating-system kill',[out('partialsigna',{},name),out('l: killed\n',{},name)]],
    ['operating-system termination',[out('signal: terminated\n',{},name)]],
    ['macOS core dump',[out('signal: abort trap (core dumped)\n',{},name)]],
    ['Linux core dump',[out('signal: trace/breakpoint trap (core dumped)\n',{},name)]],
    ['unmapped Linux real-time signal',[out('signal: signal 35\n',{},name)]],
    ['runtime timeout',[out('panic: test timed out after 1h10m0.001s\n',{},name)]],
    ['driver timeout with SIGQUIT',[out('*** Test killed with quit: ran too long (11m0s).\n',{},name)]],
    ['driver timeout without a trace signal',[out('*** Test killed: ran too long (11m0s).\n',{},name)]],
    ['driver I/O stop',[out('*** Test I/O incomplete 2s after exiting.\n',{},name)]]
  ]) {
    const reader = goEvidence();
    assert.equal(reader.write(encodeEvents([...records.slice(0,marker+1),...fragments,...records.slice(marker+1)])),true,label);
  }
});

test('verificationProfile cancels before launch, bounds all pipes, and treats runner signals as interruptions',async t=>{
  const {cwd,program} = fixture(t);
  for (const [name,body] of [
    ['python3',"writeFileSync('marker',''); process.kill(process.pid,'SIGKILL');"],
    ['go',"writeFileSync('marker',''); process.stderr.write(Buffer.alloc(9*1024*1024)); setInterval(()=>{},1000);"]
  ]) {
    program(name,body);
    const marker = join(cwd,'marker');
    const gate = verificationProfile(cwd,name==='python3'?'python':'go');
    await assert.rejects(gate.run(AbortSignal.abort()),CheckInterruptedError);
    assert.ok(!existsSync(marker));
    await assert.rejects(gate.run(AbortSignal.timeout(4000)),CheckInterruptedError);
    assert.ok(existsSync(marker));
    rmSync(marker);
  }
});

test('verificationProfile treats a group member surviving leader exit as uncertain even without inherited pipes',async t=>{
  const {cwd,program} = fixture(t);
  const child = JSON.stringify("setTimeout(()=>require('node:fs').writeFileSync('escaped',''),350);");
  program('python3',`
    import {spawn} from 'node:child_process';
    const child = spawn(process.execPath,['-e',${child}],{stdio:'ignore'});
    child.unref();
    writeFileSync(3,${JSON.stringify(validReceipt)});
  `);
  await assert.rejects(verificationProfile(cwd,'python').run(),CheckInterruptedError);
  await sleep(400);
  assert.ok(!existsSync(join(cwd,'escaped')));
});
