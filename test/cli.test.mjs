import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

function fixture(t, prefix='cli test ') {
  const root = mkdtempSync(join(tmpdir(),prefix));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const config = join(root,'source.json');
  const dir = join(root,'agent');
  const bin = join(root,'tools');
  const marker = join(root,'called');
  writeFileSync(config, JSON.stringify({solo:{model:'demo/small',contextWindow:10000,roles:{high:['supervisor']}}}));
  const runWithPath = (PATH,...args) => spawnSync(process.execPath,[fileURLToPath(new URL('../apply-tiers.mjs',import.meta.url)),'--config',config,...args],{
    encoding:'utf8', cwd:root, env:{PATH, HOME:root, PI_CODING_AGENT_DIR:dir, MARKER:marker}
  });
  const run = (...args) => runWithPath(bin,...args);
  const stub = () => {
    mkdirSync(bin);
    writeFileSync(join(bin,'pi'),`#!/bin/sh\necho "$@" >> "$MARKER"\nprintf 'provider  model  context\\ndemo  small  10K\\n'\n`,{mode:0o700});
  };
  return {bin,dir,root,config,run,runWithPath,stub,marker};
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
  mkdirSync(join(old,'config'));
  for (const file of ['apply-tiers.mjs','tiers.mjs','config/paths.mjs','lib/ownership.mjs','lib/transactions.mjs','lib/packages.mjs','lib/json.mjs','lib/runtime.mjs']) {
    copyFileSync(new URL('../'+file,import.meta.url),join(old,file));
  }
  renameSync(old,moved);
  const r = spawnSync(process.execPath,[join(moved,'apply-tiers.mjs'),'--dry-run','--agent-dir',dir,'--config',config],{
    cwd:moved,encoding:'utf8',env:{HOME:root,PATH:''}
  });
  assert.equal(r.status,0,r.stderr);
});

for (const [entry,folder] of [['./relative','relative'],['',''],['./linked/../tools','branch/tools']]) {
  test(`legacy Pi and its helper honor caller PATH entry ${JSON.stringify(entry)} from a neutral cwd`, t => {
    const {bin,root,runWithPath,stub,marker} = fixture(t);
    stub(); // A viable later Pi must not take precedence.
    const selected = join(root,folder);
    mkdirSync(selected,{recursive:true});
    const fallback = join(root,'fallback');
    renameSync(bin,fallback);
    if (entry.includes('linked')) {
      mkdirSync(join(root,'branch/nested'));
      symlinkSync('branch/nested',join(root,'linked'));
      assert(!existsSync(bin));
    }
    writeFileSync(join(selected,'pi'),`#!${process.execPath}
const {spawnSync} = require('node:child_process');
const child = spawnSync('pi-setup-cli-report',[],{stdio:'inherit'});
process.exit(child.status ?? 9);
`,{mode:0o700});
    writeFileSync(join(selected,'pi-setup-cli-report'),`#!${process.execPath}
require('node:fs').writeFileSync(process.env.MARKER,JSON.stringify([process.cwd(),process.env.PATH]));
console.log('provider model context\\ndemo small 10K');
`,{mode:0o700});
    const result = runWithPath(`${entry}:./absent/../tools:${fallback}`,'--check');
    assert.equal(result.status,1,result.stderr);
    const [cwd,path] = JSON.parse(readFileSync(marker,'utf8'));
    assert.equal(cwd,'/');
    assert.deepEqual(path.split(':').slice(1),[realpathSync.native(root)+'/./absent/../tools',fallback]);
  });
}

test('legacy Pi treats an empty PATH as the caller directory, unlike an unset PATH', t => {
  const {dir,root,bin,runWithPath,stub,marker} = fixture(t);
  stub();
  renameSync(join(bin,'pi'),join(root,'pi'));
  const unset = runWithPath(undefined,'--check');
  assert.equal(unset.status,2,unset.stderr);
  assert(!existsSync(marker));
  const empty = runWithPath('','--check');
  assert.equal(empty.status,1,empty.stderr);
  assert(existsSync(marker));
  assert(!existsSync(dir));
});

test('an unrepresentable relative PATH fails explicitly instead of falling back', t => {
  const {bin,root,runWithPath,stub,marker} = fixture(t,'cli test: ');
  stub();
  mkdirSync(join(root,'relative'));
  copyFileSync(join(bin,'pi'),join(root,'relative/pi'));
  const fallback = fixture(t);
  fallback.stub();
  const result = runWithPath(`./relative:${fallback.bin}`,'--check');
  assert.equal(result.status,2,result.stderr);
  assert.match(result.stderr,/Cannot preserve relative PATH/);
  assert(!existsSync(marker));
});

test('a PATH directory resolved through a symlink cannot add an unrepresentable colon entry', t => {
  const {root,runWithPath,bin,stub,marker} = fixture(t);
  stub();
  mkdirSync(join(root,'branch:other/nested'),{recursive:true});
  mkdirSync(join(root,'branch:other/tools'));
  copyFileSync(join(bin,'pi'),join(root,'branch:other/tools/pi'));
  symlinkSync('branch:other/nested',join(root,'linked'));
  const result = runWithPath(`./linked/../tools:${bin}`,'--check');
  assert.equal(result.status,2,result.stderr);
  assert.match(result.stderr,/Cannot preserve.*PATH/);
  assert(!existsSync(marker));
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
