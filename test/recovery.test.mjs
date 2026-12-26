import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {syncTiers} from '../tiers.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-recovery-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const tiers = {a:{model:'demo/model',contextWindow:50000,roles:{high:['supervisor','planner']}}};
  const settings = join(dir,'settings.json');
  writeFileSync(settings, '{"theme":"dark"}');
  const run = (opts={}) => syncTiers({dir,tiers,catalog:new Set(['demo/model']),apply:true,...opts});
  function crash(step) {
    const url = new URL('../tiers.mjs',import.meta.url).href;
    const child = spawnSync(process.execPath,['--input-type=module','-e',`
      import fs from 'node:fs';
      import {syncBuiltinESMExports} from 'node:module';
      import {syncTiers} from ${JSON.stringify(url)};
      const stop = ${JSON.stringify(step)};
      if (stop === 'publish-receipt') {
        for (const method of ['linkSync','renameSync']) {
          const original = fs[method];
          fs[method] = (source,dest) => {
            original(source,dest);
            if (dest.endsWith('/pi-setup/ownership.json')) process.exit(77);
          };
        }
        syncBuiltinESMExports();
      }
      syncTiers({dir:${JSON.stringify(dir)}, tiers:${JSON.stringify(tiers)}, catalog:new Set(['demo/model']),
        apply:true, onStep(name){ if(name===stop) process.exit(77); }});
    `], {encoding:'utf8'});
    assert.equal(child.status,77,child.stderr);
  }
  const recover = () => spawnSync(process.execPath,[fileURLToPath(new URL('../apply-tiers.mjs',import.meta.url)),'--recover','--agent-dir',dir],{encoding:'utf8',env:{PATH:'',HOME:dir}});
  return {dir,settings,run,crash,recover,tiers};
}

for (const step of ['journal','models.json','settings.json','agents/planner.md','before-receipt','receipt']) {
  test(`restart after ${step}: recover, apply and check idempotence`, t => {
    const {dir,settings,run,crash,recover} = fixture(t);
    crash(step);
    assert.throws(() => run(), /lock|recover/i);
    const result = recover();
    assert.equal(result.status,0,result.stderr);
    assert(!existsSync(join(dir,'pi-setup','pending.json')));
    if (step !== 'receipt') {
      assert.equal(readFileSync(settings,'utf8'), '{"theme":"dark"}');
      assert(!existsSync(join(dir,'models.json')));
      assert(!existsSync(join(dir,'agents/planner.md')));
    } else assert.deepEqual(run().files, []);
    run();
    assert.deepEqual(run().files, []);
  });
}

test('interrupted update restores previous receipt and managed settings byte for byte', t => {
  const {dir,run,crash,recover,tiers} = fixture(t);
  run();
  const snapshot = () => ['settings.json','models.json','pi-setup/ownership.json'].map(file => readFileSync(join(dir,file),'utf8'));
  const before = snapshot();
  tiers.a.roles = {medium:['supervisor','planner']};
  tiers.a.contextWindow++;
  crash('before-receipt');
  assert.notDeepEqual(snapshot(),before);
  assert.equal(recover().status,0);
  assert.deepEqual(snapshot(),before);
  assert.equal(recover().status,0);
  assert.equal(run().files.length,2);
  assert.equal(run().receiptChanged,false);
});

test('caught write failures roll back without requiring manual recovery', t => {
  const {dir,run,settings} = fixture(t);
  assert.throws(() => run({onStep(step){if(step==='settings.json') throw new Error('test interrupt');}}),/Rolled back/);
  assert.equal(readFileSync(settings,'utf8'),'{"theme":"dark"}');
  assert(!existsSync(join(dir,'models.json')));
  assert(!existsSync(join(dir,'pi-setup/pending.json')));
  assert(!existsSync(join(dir,'pi-setup/lock')));
});

test('recovery detects subsequent user edits before rolling anything back', t => {
  const {dir,settings,crash,recover} = fixture(t);
  crash('settings.json');
  writeFileSync(settings,'{"theme":"newer"}');
  const result = recover();
  assert.equal(result.status,2);
  assert.match(result.stderr,/changed|conflict/i);
  assert.equal(readFileSync(settings,'utf8'),'{"theme":"newer"}');
  assert(existsSync(join(dir,'models.json')));
  assert(existsSync(join(dir,'pi-setup','pending.json')));
});

test('recovery never claims a matching file created independently after journal publication', t => {
  const {dir,crash,recover} = fixture(t);
  crash('journal');
  mkdirSync(join(dir,'agents'));
  const local = join(dir,'agents/planner.md');
  const copy = readFileSync(new URL('../agents/planner.md',import.meta.url),'utf8');
  writeFileSync(local,copy);
  assert.equal(recover().status,2);
  assert.equal(readFileSync(local,'utf8'),copy);
});

test('post-publication identical replacement is not owned, even on inode reuse filesystems', t => {
  const {dir,crash,recover} = fixture(t);
  crash('agents/planner.md');
  const local = join(dir,'agents/planner.md');
  const copy = readFileSync(local);
  rmSync(local);
  writeFileSync(local,copy);
  assert.equal(recover().status,2);
  assert.deepEqual(readFileSync(local),copy);
});

test('receipt deleted immediately after its publication syscall never triggers rollback', t => {
  const {dir,settings,crash,recover} = fixture(t);
  crash('publish-receipt');
  rmSync(join(dir,'pi-setup/ownership.json'));
  const before = readFileSync(settings);
  assert.equal(recover().status,2);
  assert.deepEqual(readFileSync(settings),before);
  assert(existsSync(join(dir,'agents/planner.md')));
});

test('a leftover empty lock is recoverable', t => {
  const {dir,recover,run} = fixture(t);
  mkdirSync(join(dir,'pi-setup/lock'),{recursive:true});
  assert.equal(recover().status,0);
  run();
});

test('concurrent creation between writes is not overwritten or rolled back', t => {
  const {dir,run} = fixture(t);
  const file = join(dir,'agents/planner.md');
  assert.throws(() => run({onStep(step){
    if (step === 'settings.json') {
      mkdirSync(join(dir,'agents'));
      writeFileSync(file,'later edit');
    }
  }}),/conflict/i);
  assert.equal(readFileSync(file,'utf8'),'later edit');
});

test('another writer and recovery are refused while apply is live', t => {
  const {run,recover} = fixture(t);
  let checked = false;
  run({onStep(step){
    if(step !== 'journal') return;
    assert.throws(() => run(), /lock|busy/i);
    assert.equal(recover().status,2);
    checked = true;
  }});
  assert(checked);
});
