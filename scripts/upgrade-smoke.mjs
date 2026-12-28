// Real release transition in a disposable checkout and profile. No provider requests.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {constants,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,join,resolve} from 'node:path';
import {onPath} from '../lib/runtime.mjs';
import {launchChecks} from './fixtures/launch-check.mjs';

const root = resolve(import.meta.dirname,'..');
const cache = process.argv[2];
assert(cache && existsSync(join(cache,'_cacache')),'Supply a disposable npm cache containing both Pi releases and pi-subagents');
const home = realpathSync.native(mkdtempSync(join(tmpdir(),'upgrade smoke ')));
try {
  const bin = join(home,'tools');
  const dir = join(home,'agent profile');
  const repo = join(home,'test checkout');
  const temp = join(home,'tmp');
  const copy = join(home,'cache');
  const stage = join(home,"new runtime's stage");
  for (const path of [bin,repo,temp]) mkdirSync(path);
  for (const file of ['agents','bin','config','extensions','lib','prompts','skills','workflows','model-tiers.json','package.json','tiers.mjs']) {
    cpSync(join(root,file),join(repo,file),{recursive:true});
  }
  cpSync(join(resolve(cache),'_cacache'),join(copy,'_cacache'),{recursive:true,mode:constants.COPYFILE_FICLONE});
  symlinkSync(process.execPath,join(bin,'node'));
  symlinkSync(onPath('git'),join(bin,'git'));
  symlinkSync(resolve(process.execPath,'../../lib/node_modules/npm/bin/npm-cli.js'),join(bin,'npm'));
  const env = {HOME:home,PATH:bin,TMPDIR:temp,PI_CODING_AGENT_DIR:dir,PI_OFFLINE:'1',
    npm_config_offline:'true',npm_config_cache:copy,npm_config_globalconfig:join(home,'npmrc'),
    npm_config_update_notifier:'false',npm_config_logs_max:'0',OPENAI_API_KEY:'synthetic-offline-only'};
  const run = (args,expected=0,diagnostic) => {
    const proc = spawnSync(process.execPath,args,{env,cwd:home,encoding:'utf8',timeout:180000});
    assert.equal(proc.status,expected,proc.error?.message ?? proc.stdout+proc.stderr);
    if (diagnostic) assert.match(proc.stderr,diagnostic);
    return proc.stdout;
  };
  const cli = (cmd,args,status) => run([join(repo,'bin/pi-setup.mjs'),cmd,'--agent-dir',dir,...args],status);
  const fromBin = join(dir,'pi-setup/runtime/node_modules/.bin');
  const toBin = join(stage,'runtime/node_modules/.bin');
  const manifest = join(repo,'config/dependencies.json');
  const current = readFileSync(manifest,'utf8');
  const {from,to} = JSON.parse(readFileSync(join(repo,'config/upgrades.json')));
  const prior = JSON.parse(current);
  assert.equal(to.pi,prior.pi.version);
  assert.equal(from.subagents,prior.subagents.version);
  assert.equal(to.subagents,from.subagents);
  prior.pi.version = from.pi;
  const old = JSON.stringify(prior);
  const runtime = () => assert.match(cli('doctor',['--runtime']),/PASS fresh runtime:/);
  const apply = () => assert.match(cli('bootstrap',['--apply']),/PASS fresh user package:/);
  const snapshot = () => ['settings.json','models.json','pi-setup/ownership.json','pi-setup/bootstrap.json']
    .map(file=>readFileSync(join(dir,file),'utf8'));
  const identity = file => {
    const {dev,ino,ctimeNs} = statSync(file,{bigint:true});
    return [dev,ino,ctimeNs];
  };
  // Same-path source fixture, not a claim that an older Pi Setup revision shipped these pins.
  writeFileSync(manifest,old);
  apply();
  runtime();
  assert.equal(run([join(fromBin,'pi'),'--version']).trim(),from.pi);
  const before = snapshot();
  const extension = join(dir,'npm/node_modules/pi-subagents/bundle/index.js');
  const retained = () => [identity(join(fromBin,'pi')),identity(extension)];
  const original = retained();
  const launch = launchChecks({repo,env,dir,home});
  launch.recipe(2); // The synthetic prior manifest cannot enable managed launch.
  writeFileSync(manifest,current);
  launch.recipe(2); // The active manifest still sees the old executable.
  cli('bootstrap',['--apply'],2); // Normal bootstrap must not upgrade the older executable.
  cli('upgrade',['--check','--stage-dir',stage],1);
  assert(!existsSync(stage));
  const request = ['--apply','--stage-dir',stage,'--cache',copy];
  // A nonexistent PATH entry must not silently start selecting an unfinished Pi.
  env.PATH = toBin+delimiter+bin;
  cli('upgrade',['--check','--stage-dir',stage],2);
  cli('upgrade',request,2);
  assert(!existsSync(stage));
  assert.deepEqual(snapshot(),before);
  env.PATH = bin;
  assert.match(cli('upgrade',request),/Staged ready:/);
  const ready = identity(join(stage,'ready.json'));
  cli('upgrade',['--check','--stage-dir',stage]);
  cli('upgrade',request);
  assert.deepEqual(identity(join(stage,'ready.json')),ready);
  launch.recipe(2); // Staging does not select or verify a different executable.
  assert.deepEqual(snapshot(),before);
  assert.deepEqual(retained(),original);

  // Separate selection, verification and explicit receipt migration, then rollback.
  env.PATH = toBin+delimiter+bin;
  assert.equal(run([join(toBin,'pi'),'--version']).trim(),to.pi);
  cli('bootstrap',['--dry-run'],1);
  launch.recipe(1);
  runtime();
  launch.recipe(1); // Doctor alone does not refresh a verification receipt.
  assert.deepEqual(snapshot(),before);
  apply();
  cli('bootstrap',['--dry-run']);
  runtime();
  const migrated = snapshot();
  assert.notEqual(migrated[3],before[3]);
  assert.deepEqual(migrated.slice(0,3),before.slice(0,3));
  launch.verify(join(toBin,'pi'));
  assert.deepEqual(snapshot(),migrated);
  env.PATH = bin;
  launch.recipe(2);
  writeFileSync(manifest,old);
  cli('bootstrap',['--dry-run'],1);
  runtime();
  apply();
  cli('bootstrap',['--dry-run']);
  assert.deepEqual(snapshot(),before);
  assert.deepEqual(retained(),original);
  launch.recipe(2);
  writeFileSync(manifest,current);
  cli('upgrade',['--check','--stage-dir',stage]);
  // Interactive Pi may update unrelated preferences. A rollback preserves
  // these; even a changelog marker invalidates the old stage's provenance.
  const preferences = JSON.stringify({...JSON.parse(before[0]),lastChangelogVersion:to.pi});
  writeFileSync(join(dir,'settings.json'),preferences);
  const afterPreference = snapshot();
  run([join(repo,'bin/pi-setup.mjs'),'upgrade','--agent-dir',dir,'--check','--stage-dir',stage],2,
    /Stage provenance does not match/);
  assert.deepEqual(snapshot(),afterPreference);
  assert.deepEqual(identity(join(stage,'ready.json')),ready);
  assert.deepEqual(retained(),original);
  console.log(`PASS private upgrade, profile migration and rollback: Pi ${from.pi} -> ${to.pi} -> ${from.pi}, pi-subagents ${from.subagents}; ${process.platform}/${process.arch} Node ${process.versions.node}`);
} finally {
  rmSync(home,{recursive:true,force:true});
}
