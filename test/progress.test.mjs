import assert from 'node:assert/strict';
import test from 'node:test';
import {observeManaged,stage,checkFailure,reviewFailure} from '../workflows/progress.mjs';

test('M18 progress is isolated per invocation; abort stops all late output and clears once',async ()=>{
  const a = [], b = [], errors = [];
  const controller = new AbortController();
  const finished = Promise.withResolvers();
  const pending = observeManaged({signal:controller.signal,status:text=>a.push(text),report:text=>errors.push(text)},async ()=>{
    stage('worker',1);
    await finished.promise;
    stage('final');
    reviewFailure('blocked');
    return 'original';
  });
  await observeManaged({status:text=>b.push(text)},async ()=>stage('reviewer',0));
  controller.abort();
  assert.equal(a.at(-1),undefined);
  finished.resolve();
  assert.equal(await pending,'original');
  assert.equal(a.length,3);
  assert.match(a[1],/Worker.*elapsed \d+s.*1 correction remaining/);
  assert.match(b[1],/Reviewer.*0 corrections remaining/);
  assert.equal(b.at(-1),undefined);
  assert.deepEqual(errors,[]);
});

test('M18 heartbeat measures elapsed command time and never repaints after cleanup',async t=>{
  let tick, elapsed = 0, cleared = false;
  const lines = [];
  const timer = {unref(){}};
  t.mock.method(globalThis,'setInterval',(callback,ms)=>{assert.equal(ms,5000); tick=callback; return timer;});
  t.mock.method(globalThis,'clearInterval',value=>{assert.equal(value,timer); cleared=true;});
  t.mock.method(performance,'now',()=>elapsed);
  await observeManaged({status:text=>lines.push(text)},async ()=>{
    elapsed=2500;
    stage('tests');
    elapsed=5001;
    tick();
  });
  tick();
  assert(cleared);
  assert.deepEqual(lines,['Preflight · elapsed 0s','Initial check · elapsed 2s','Initial check · elapsed 5s',undefined]);
});

test('M18 only renders known stages, verdicts and counts; UI failures cannot change execution',async ()=>{
  const events = [];
  const broken = value=>{events.push(value); throw Error('private UI error');};
  const stop = Error('original error');
  await assert.rejects(observeManaged({status:broken,report:broken},async ()=>{
    stage('private detail');
    stage('tests','private value');
    reviewFailure('private value');
    checkFailure({failed:1,total:'private count'});
    checkFailure({failed:1,total:3,passed:2},true);
    reviewFailure('changes_requested');
    throw stop;
  }),error=>error===stop);
  const text = events.join('\n');
  assert.doesNotMatch(text,/private (detail|value|count|UI)/);
  assert.match(text,/Final check: 1 of 3 failed/);
  assert.match(text,/Reviewer requested changes/);
  assert.equal(events.at(-1),undefined);
});
