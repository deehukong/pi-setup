import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import test from 'node:test';
import {CheckInterruptedError,check,checkCiSuite} from '../workflows/gates.mjs';

const files = [
  'root.test.cjs','test-root.cjs','nested/one.test.cjs','nested/deep-folder/two.test.cjs',
  'test/three.cjs','test/deep-folder/four.cjs','test/five.test.cjs',
  'other-folder/six-test.test.cjs','other-folder/seven.test.cjs'
];

function fixture(t,body="test('fixture',()=>{});",paths=files) {
  const cwd = mkdtempSync(join(tmpdir(),'ci gate '));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const log = join(cwd,'markers.log');
  writeFileSync(log,'');
  for (const name of paths) {
    const path = join(cwd,name);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,`const test = require('node:test');
      require('node:fs').appendFileSync('markers.log',JSON.stringify([${JSON.stringify(name)},process.ppid])+'\\n');
      ${body}`);
  }
  return {
    cwd,
    markers:()=>readFileSync(log,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line)),
    clearMarkers:()=>writeFileSync(log,'')
  };
}

const counts = total=>({total,passed:total,failed:0});
const markedFiles = markers=>markers.map(([name])=>name).sort();
const coordinators = markers=>new Set(markers.map(([,pid])=>pid));

test('checkCiSuite runs five sequential default-discovery shards, while check stays unsharded',async t=>{
  const {cwd,markers,clearMarkers} = fixture(t);
  const result = await checkCiSuite(cwd);
  const groups = [2,2,2,2,1].map((total,index)=>({shard:`${index+1}/5`,...counts(total)}));
  assert.deepEqual(result,{...counts(files.length),groups});
  const runs = markers();
  const shardedFiles = markedFiles(runs);
  assert.equal(coordinators(runs).size,groups.length);
  for (const {total} of groups) assert.equal(coordinators(runs.splice(0,total)).size,1);

  clearMarkers();
  assert.deepEqual(await check(cwd),counts(files.length));
  const full = markers();
  const unshardedFiles = markedFiles(full);
  assert.deepEqual(unshardedFiles,[...files].sort());
  assert.deepEqual(shardedFiles,unshardedFiles);
  assert.equal(coordinators(full).size,1);
});

for (const [name,body,error] of [
  ['a failed assertion',"test('fixture',()=>require('node:assert/strict').fail('intentional'));",/CI test shard 1\/5 failed/],
  ['a skip',"test.skip('fixture',()=>{});",/Missing, skipped or interrupted test evidence/],
  ['an interruption',"test('fixture',()=>process.kill(process.pid,'SIGKILL'));",CheckInterruptedError]
]) test(`checkCiSuite rejects ${name} without running later shards or retrying`,async t=>{
  const {cwd,markers} = fixture(t,body);
  await assert.rejects(checkCiSuite(cwd),error);
  const runs = markers();
  assert.equal(coordinators(runs).size,1);
  if (error===CheckInterruptedError) assert.ok(runs.length<=2);
  else assert.equal(runs.length,2);
});

test('checkCiSuite rejects an empty shard after a passing shard',async t=>{
  const {cwd,markers} = fixture(t,undefined,files.slice(0,1));
  await assert.rejects(checkCiSuite(cwd),/Inconsistent test evidence/);
  assert.deepEqual(markedFiles(markers()),files.slice(0,1));
});

test('checkCiSuite does not start an already aborted run',async t=>{
  const {cwd,markers} = fixture(t);
  await assert.rejects(checkCiSuite(cwd,AbortSignal.abort()),CheckInterruptedError);
  assert.deepEqual(markers(),[]);
});
