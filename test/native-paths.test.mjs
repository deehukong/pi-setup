import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkSync,mkdirSync,mkdtempSync,realpathSync,renameSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {agentDirectory,checkout,managedExtension,nativeRunsRoot,tierFile} from '../config/paths.mjs';

// Each fresh module pins a synthetic OS prefix before any evidence exists.
async function fixture(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(),'native paths ')));
  const alias = join(dir,'alias'), physical = join(dir,'physical');
  mkdirSync(physical);
  symlinkSync(physical,alias,'dir');
  const before = process.env.TMPDIR;
  t.after(()=>{
    if (before===undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(dir,{recursive:true,force:true});
  });
  process.env.TMPDIR = alias;
  const id = randomUUID();
  const {readWorkflowArtifact:read} = await import(`../extensions/workflow-rpc.mjs?${id}`);
  const suffix = join('pi-subagents-uid-'+process.getuid(),'async-subagent-runs',id);
  const reported = join(alias,suffix), actual = join(physical,suffix);
  const file = 'status.json';
  const populate = path=>{ mkdirSync(path,{recursive:true}); writeFileSync(join(path,file),'{}'); };
  populate(actual);
  return {alias,physical,id,read,suffix,reported,actual,file,populate};
}

test('native TMPDIR alias and physical paths read the same three stable artifacts',async t=>{
  const {actual,reported,id,read} = await fixture(t);
  for (const name of ['status.json','workflow-receipt.json','process-terminal.json']) {
    writeFileSync(join(actual,name),JSON.stringify({name}));
    assert.deepEqual(read(actual,id,name),{name});
    assert.deepEqual(read(reported,id,name),{name});
  }
});

test('no other alias, traversal, link below TMPDIR, or malformed evidence qualifies',async t=>{
  const {alias,physical,id,read,suffix,reported,actual,file,populate} = await fixture(t);
  const sibling = alias+'-other';
  symlinkSync(physical,sibling,'dir');
  const other = join(physical,'other',id);
  populate(other);
  for (const path of [join(sibling,suffix),alias+'/other/'+id,alias+'/other/../'+suffix,reported+'/',reported+'/../'+id]) {
    assert.throws(()=>read(path,id,file),/native evidence path/);
  }
  assert.throws(()=>read(reported,randomUUID(),file));
  assert.throws(()=>read(reported,id,'../status.json'));
  const path = join(actual,file);
  writeFileSync(path,'{"value":1,"value":2}');
  assert.throws(()=>read(reported,id,file),/Invalid workflow artifact JSON/);
  unlinkSync(path);
  symlinkSync(join(other,file),path);
  assert.throws(()=>read(reported,id,file));
  unlinkSync(path);
  linkSync(join(other,file),path);
  assert.throws(()=>read(reported,id,file));
  renameSync(actual,actual+'-old');
  symlinkSync(other,actual,'dir');
  assert.throws(()=>read(reported,id,file),/native evidence path/);
  assert.throws(()=>read(actual,id,file),/native evidence path/);
});

test('retargeting TMPDIR blocks even a complete second layout',async t=>{
  const {alias,id,read,suffix,reported,file,populate} = await fixture(t);
  const other = alias+'-private';
  populate(join(other,suffix));
  unlinkSync(alias);
  symlinkSync(other,alias,'dir');
  assert.throws(()=>read(reported,id,file),/native evidence path/);
  assert.throws(()=>read(join(other,suffix),id,file),/native evidence path/);
});

test('replacing the physical directory at the same path invalidates the pinned identity',async t=>{
  const {physical,id,read,actual,reported,file,populate} = await fixture(t);
  renameSync(physical,physical+'-old');
  populate(actual);
  assert.throws(()=>read(reported,id,file),/native evidence path/);
});

test('setup paths derive from the checkout, selected profile and runtime, not the working project',()=>{
  assert.equal(checkout,realpathSync.native(join(import.meta.dirname,'..')));
  assert.equal(managedExtension,join(checkout,'extensions/implementation.ts'));
  assert.equal(tierFile,join(checkout,'model-tiers.json'));
  assert.equal(agentDirectory('explicit'),'explicit');
  assert.equal(agentDirectory(''),''); // the caller must reject, never fall back
  assert.equal(nativeRunsRoot(tmpdir()),join(tmpdir(),`pi-subagents-uid-${process.getuid()}`,'async-subagent-runs'));
});
