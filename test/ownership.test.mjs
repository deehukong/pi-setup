import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {syncTiers} from '../tiers.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'pi ownership '));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const dir = join(root, 'agent');
  mkdirSync(dir);
  const tiers = {one:{model:'test/org/model', contextWindow:50000, roles:{high:['supervisor','planner','worker']}}};
  const args = {dir, tiers, catalog:new Set(['test/org/model'])};
  const run = (options = {}) => syncTiers({...args, apply:true, ...options});
  const set = (data, file='settings.json') => writeFileSync(join(dir,file), JSON.stringify(data));
  const get = (file='settings.json') => JSON.parse(readFileSync(join(dir,file),'utf8'));
  return {dir, tiers, run, set, get};
}

for (const value of ['private-local-choice', null]) {
  test(`unowned ${value === null ? 'null' : 'different'} value blocks every file, even with adoption`, t => {
    const {dir,run,set,get} = fixture(t);
    set({defaultModel:value});
    assert.throws(() => run({adopt:true}), e => /conflict/i.test(e.message) && !e.message.includes('private-local-choice'));
    assert.deepEqual(readdirSync(dir), ['settings.json']);
    assert.deepEqual(get(), {defaultModel:value});
  });
}

test('matching pre-existing leaves need explicit adoption; receipt only, then no-op', t => {
  const {dir,run,set,get} = fixture(t);
  set({defaultModel:'org/model', theme:'personal-marker'});
  const first = run();
  assert.match(first.notices.join(' '), /defaultModel/);
  const before = readFileSync(join(dir,'settings.json'),'utf8');
  assert.deepEqual(run().files, []);
  assert.equal(run({adopt:true}).receiptChanged, true);
  assert.equal(readFileSync(join(dir,'settings.json'),'utf8'), before);
  const names = readdirSync(join(dir,'pi-setup'));
  assert.equal(run({adopt:true}).receiptChanged, false);
  assert.deepEqual(readdirSync(join(dir,'pi-setup')), names);
  assert(!JSON.stringify(get('pi-setup/ownership.json')).includes('personal-marker'));
});

for (const op of ['edit','delete','both']) {
  test(`preserve intervening ${op} of one managed leaf, even across files`, t => {
    const {run,tiers,get,set} = fixture(t);
    run();
    const s = get();
    const w = s.subagents.agentOverrides.worker;
    if (op === 'delete') delete w.thinking;
    else w.thinking = 'low';
    set(s);
    if (op === 'both') {tiers.one.roles.high.pop(); tiers.one.roles.medium=['worker'];}
    tiers.one.contextWindow++;
    const receipt = get('pi-setup/ownership.json');
    const models = get('models.json');
    assert.throws(() => run(), /conflict.*worker/i);
    assert.deepEqual(get(), s);
    assert.deepEqual(get('models.json'), models);
    assert.deepEqual(get('pi-setup/ownership.json'), receipt);
  });
}

test('removing a role releases ownership without deleting local values; receipt is portable', t => {
  const {dir,run,tiers,get} = fixture(t);
  run();
  const moved = dir + ' moved';
  renameSync(dir, moved);
  assert.deepEqual(run({dir:moved}).files, []);
  renameSync(moved,dir);
  const s = get();
  tiers.one.roles.high.pop();
  const removed = run();
  assert.match(removed.notices.join(' '), /worker/);
  assert.deepEqual(get(),s);
  assert.equal(run().receiptChanged, false);
  tiers.one.roles.medium = ['worker'];
  assert.throws(() => run(), /conflict.*worker/i);
});

test('declare a user Planner collision rather than replacing it', t => {
  const {dir,run} = fixture(t);
  mkdirSync(join(dir,'agents'));
  writeFileSync(join(dir,'agents/planner.md'),'custom planner');
  assert.throws(() => run(), /planner/i);
  assert(!existsSync(join(dir,'settings.json')));
  assert.equal(readFileSync(join(dir,'agents/planner.md'),'utf8'), 'custom planner');
});

for (const change of [false,true]) test(`package mode preserves a deleted Planner seed ${change ? 'across a tier change' : 'on a no-op'}`, t => {
  const {dir,run,tiers,get,set} = fixture(t);
  const planner = join(dir,'agents/planner.md');
  const receipt = 'pi-setup/ownership.json';
  run();
  assert(existsSync(planner));
  const seeded = get(receipt);
  assert.equal(seeded.plannerSeeded,true);
  rmSync(planner);
  set({...get(), packages:[resolve(import.meta.dirname,'..')]});
  if (change) tiers.one.contextWindow++;
  const result = run();
  assert.deepEqual(result.files,change ? ['models.json'] : []);
  assert.equal(result.receiptChanged,change);
  if (!change) assert.deepEqual(get(receipt),seeded);
  assert(!existsSync(planner));
  const {packages,...standalone} = get();
  set(standalone);
  assert.throws(() => run(),/previously seeded planner is missing/);
  assert.equal(get(receipt).plannerSeeded,true);
  assert(!existsSync(planner));
});

for (const [path,name] of [['worker.md','worker'], ['nested/custom.md','planner']]) {
  test(`reject user-agent collision in ${path}`, t => {
    const {dir,run} = fixture(t);
    mkdirSync(join(dir,'agents/nested'),{recursive:true});
    writeFileSync(join(dir,'agents',path),`---\nname: "${name}"\ndescription: User\n---\nCustom`);
    assert.throws(() => run(), /conflict/i);
    assert.deepEqual(readdirSync(dir),['agents']);
  });
}

test('do not round unrelated numeric identifiers during a merge', t => {
  const {dir,run} = fixture(t);
  const path = join(dir,'settings.json');
  const text = '{"other":9007199254740993}';
  writeFileSync(path,text);
  assert.throws(() => run(), /numeric|integer/i);
  assert.equal(readFileSync(path,'utf8'),text);
});

test('reject invalid UTF-8 instead of corrupting unrelated values and backups', t => {
  const {dir,run} = fixture(t);
  const file = join(dir,'settings.json');
  const bytes = Buffer.concat([Buffer.from('{"theme":"'),Buffer.from([255]),Buffer.from('"}')]);
  writeFileSync(file,bytes);
  assert.throws(() => run(), /UTF-8/);
  assert.deepEqual(readFileSync(file), bytes);
  assert.deepEqual(readdirSync(dir),['settings.json']);
});

test('a locally edited Planner cannot assume another managed name', t => {
  const {dir,run} = fixture(t);
  run();
  writeFileSync(join(dir,'agents/planner.md'),'---\nname: worker\n---\nNot a planner');
  assert.throws(() => run({apply:false}),/conflict/i);
});

for (const when of ['catalog','before-receipt']) {
  test(`revalidate names when a new collision appears at ${when}`, t => {
    const {dir,run} = fixture(t);
    const collision = () => {
      mkdirSync(join(dir,'agents'),{recursive:true});
      writeFileSync(join(dir,'agents/local.md'),'---\nname: worker\n---\n');
    };
    assert.throws(() => run({
      catalog(){if (when==='catalog') collision(); return new Set(['test/org/model']);},
      onStep(step){if (step===when) collision();}
    }),/conflict/i);
    assert(!existsSync(join(dir,'settings.json')));
    assert(!existsSync(join(dir,'pi-setup/ownership.json')));
  });
}

test('a late agent collision also blocks an otherwise unchanged check', t => {
  const {dir,run} = fixture(t);
  run();
  assert.throws(() => run({apply:false,catalog(){
    writeFileSync(join(dir,'agents/worker.md'),'---\nname: worker\n---\n');
    return new Set(['test/org/model']);
  }}),/conflict/i);
});

test('reject redirected parents before touching other files', t => {
  const {dir,run} = fixture(t);
  const elsewhere = dir + ' private';
  mkdirSync(elsewhere);
  symlinkSync(elsewhere,join(dir,'agents'));
  assert.throws(() => run(), /link|unsafe/i);
  assert.deepEqual(readdirSync(dir), ['agents']);
  assert.deepEqual(readdirSync(elsewhere), []);
});
