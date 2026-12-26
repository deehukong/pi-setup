import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncTiers } from '../tiers.mjs';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-tiers-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  // The tests should still pass after the user replaces the example models or tiers.
  const tiers = {
    analysis: {model: 'demo/deep', contextWindow: 320000, roles: {
      high: ['supervisor', 'planner', 'oracle', 'reviewer', 'researcher', 'evidence-auditor']
    }},
    execution: {model: 'demo/fast', contextWindow: 200000, roles: {
      high: ['worker'], low: ['scout', 'delegate']
    }}
  };
  const catalog = new Set(Object.values(tiers).map(t => t.model));
  const run = (apply = true) => syncTiers({dir, tiers, catalog, apply});
  const read = file => JSON.parse(readFileSync(join(dir, file), 'utf8'));
  return {dir, tiers, catalog, run, read};
}

test('clean install, dry run, then repeat apply without more writes', t => {
  const {dir, run, read} = setup(t);
  assert.equal(run(false).files.length, 3);
  assert.deepEqual(readdirSync(dir), []);
  run();
  const settings = read('settings.json');
  assert.equal(settings.defaultModel, 'deep');
  assert.equal(settings.modelThinkingLevels['demo/deep'], 'high');
  assert.equal(Object.keys(settings.subagents.agentOverrides).length, 8);
  assert.equal(settings.subagents.agentOverrides.worker.model, 'demo/fast');
  assert.equal(read('models.json').providers.demo.modelOverrides.deep.contextWindow, 320000);
  assert.match(readFileSync(join(dir, 'agents/planner.md'), 'utf8'), /acceptanceRole: read-only/);
  const before = readdirSync(dir);
  assert.deepEqual(run().files, []);
  assert.deepEqual(readdirSync(dir), before);
});

test('changing one tier updates all its roles; preserves other settings, backups and custom planner', t => {
  const {dir, tiers, catalog, run, read} = setup(t);
  run();
  const settings = read('settings.json');
  settings.theme = 'dark';
  settings.subagents.agentOverrides.oracle.tools = ['read'];
  settings.subagents.agentOverrides.custom = {thinking: 'medium'};
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings));
  writeFileSync(join(dir, 'agents/planner.md'), 'locally customized');
  tiers.analysis.model = 'demo/family/next';
  catalog.add(tiers.analysis.model);
  tiers.analysis.contextWindow = 400000;
  tiers.analysis.roles.high.push('worker');
  delete tiers.execution.roles.high;
  const {backup} = run();
  assert.deepEqual(JSON.parse(readFileSync(join(backup, 'settings.json'))), settings);
  const after = read('settings.json');
  assert.equal(after.defaultProvider, 'demo');
  assert.equal(after.defaultModel, 'family/next');
  assert.equal(after.theme, 'dark');
  const roles = after.subagents.agentOverrides;
  for (const name of ['planner','worker','oracle','reviewer','researcher','evidence-auditor']) {
    assert.equal(roles[name].model, 'demo/family/next');
  }
  assert.deepEqual(roles.oracle.tools, ['read']);
  assert.equal(roles.custom.thinking, 'medium');
  assert.equal(roles.scout.model, tiers.execution.model);
  assert.equal(read('models.json').providers.demo.modelOverrides['family/next'].contextWindow, 400000);
  assert.equal(readFileSync(join(dir, 'agents/planner.md'), 'utf8'), 'locally customized');
});

for (const [name, change] of Object.entries({
  'duplicate role': tiers => tiers.analysis.roles.high.push('worker'),
  'missing supervisor': tiers => tiers.analysis.roles.high.shift(),
  'unknown model': tiers => tiers.execution.model = 'invalid/model',
  'conflicting windows': tiers => tiers.execution.model = tiers.analysis.model,
  'invalid thinking': tiers => tiers.execution.roles.huge = ['helper'],
  'unsafe role': tiers => tiers.analysis.roles.high.push('__proto__'),
  'invalid context': tiers => tiers.execution.contextWindow = -1
})) {
  test(`reject ${name} before writing`, t => {
    const {dir, tiers, run} = setup(t);
    change(tiers);
    assert.throws(() => run());
    assert.deepEqual(readdirSync(dir), []);
  });
}

test('malformed local JSON is never replaced or printed in errors', t => {
  const {dir, run} = setup(t);
  const file = join(dir, 'models.json');
  writeFileSync(file, 'invalid-private-value');
  assert.throws(() => run(), err => !err.message.includes('private-value') && err.message.includes('models.json'));
  assert.equal(readFileSync(file,'utf8'), 'invalid-private-value');
  assert.deepEqual(readdirSync(dir), ['models.json']);
});
