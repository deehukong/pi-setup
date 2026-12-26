import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cli test '));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const config = join(root,'source.json');
  const dir = join(root,'agent');
  const bin = join(root,'tools');
  const marker = join(root,'called');
  writeFileSync(config, JSON.stringify({solo:{model:'demo/small',contextWindow:10000,roles:{high:['supervisor']}}}));
  const run = (...args) => spawnSync(process.execPath,[fileURLToPath(new URL('../apply-tiers.mjs',import.meta.url)),'--config',config,...args],{
    encoding:'utf8', cwd:root, env:{PATH:bin, HOME:root, PI_CODING_AGENT_DIR:dir, MARKER:marker}
  });
  const stub = () => {
    mkdirSync(bin);
    writeFileSync(join(bin,'pi'),`#!/bin/sh\necho "$@" >> "$MARKER"\nprintf 'provider  model  context\\ndemo  small  10K\\n'\n`,{mode:0o700});
  };
  return {dir,root,config,run,stub,marker};
}

test('static dry run before Pi or target exists; invalid model IDs never invoke Pi', t => {
  const {root,config,run,stub,marker} = fixture(t);
  const before = readdirSync(root);
  const r = run('--dry-run');
  assert.equal(r.status,1,r.stderr);
  assert.match(r.stdout,/unverified/i);
  assert.deepEqual(readdirSync(root),before);
  stub();
  writeFileSync(config,'{"tier":{"model":"missing-provider","contextWindow":10,"roles":{"high":["supervisor"]}}}');
  for(const mode of ['--dry-run','--check','--apply']) assert.equal(run(mode).status,2);
  assert(!existsSync(marker));
});

test('invalid UTF-8 in source stops before catalog lookup or writes', t => {
  const {config,dir,marker,stub,run} = fixture(t);
  stub();
  const bytes = readFileSync(config);
  bytes[2] = 255;
  writeFileSync(config,bytes);
  const result = run('--apply');
  assert.equal(result.status,2);
  assert.match(result.stderr,/UTF-8/);
  assert(!existsSync(marker));
  assert(!existsSync(dir));
});

test('empty options and targets overlapping the checkout fail before Pi is called', t => {
  const {run,stub,marker} = fixture(t);
  stub();
  for (const target of ['', '  ', fileURLToPath(new URL('..',import.meta.url)), fileURLToPath(new URL('../..',import.meta.url))]) {
    const result = run('--check','--agent-dir',target);
    assert.equal(result.status,2);
  }
  assert(!existsSync(marker));
});

test('receipt identities survive moving the checkout and its CLI', t => {
  const {root,dir,config,run,stub} = fixture(t);
  stub();
  assert.equal(run('--apply').status,0);
  const old = join(root,'pi-setup');
  const moved = join(root,'new checkout');
  mkdirSync(join(old,'lib'), {recursive:true});
  for (const file of ['apply-tiers.mjs','tiers.mjs','lib/ownership.mjs','lib/transactions.mjs']) {
    copyFileSync(new URL('../'+file,import.meta.url),join(old,file));
  }
  renameSync(old,moved);
  const r = spawnSync(process.execPath,[join(moved,'apply-tiers.mjs'),'--dry-run','--agent-dir',dir,'--config',config],{
    cwd:moved,encoding:'utf8',env:{HOME:root,PATH:''}
  });
  assert.equal(r.status,0,r.stderr);
});

test('legacy default check, custom directory, apply, dry-run and repeated check', t => {
  const {root,dir,run,stub,marker} = fixture(t);
  stub();
  const target = join(root,'with spaces');
  const args = ['--agent-dir',target];
  assert.equal(run(...args).status,1);
  assert(!existsSync(target));
  assert.equal(run('--apply',...args).status,0);
  assert.equal(run('--check',...args).status,0);
  assert.equal(run('--dry-run',...args).status,0);
  assert.equal(readFileSync(marker,'utf8').trim().split('\n').length,3);
  assert(!existsSync(dir));
  assert.equal(run('--apply','--dry-run').status,2);
});
