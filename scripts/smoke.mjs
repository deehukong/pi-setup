// Opt-in real upstream test. Requires a populated offline npm cache. No host
// Pi binary, provider environment, home directory or project data is inherited.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {onPath} from '../lib/runtime.mjs';

const root = resolve(import.meta.dirname,'..');
const cli = join(root,'bin/pi-setup.mjs');
const cache = process.argv[2];
assert(cache && existsSync(join(cache,'_cacache')),'Supply a prepared npm cache directory');
const home = realpathSync(mkdtempSync(join(tmpdir(),'offline smoke ')));
try {
  const bin = join(home,'bin');
  const dir = join(home,'agent dir');
  mkdirSync(bin);
  symlinkSync(process.execPath,join(bin,'node'));
  symlinkSync(onPath('git'),join(bin,'git'));
  // Use Node's bundled npm, not a host package-manager wrapper.
  symlinkSync(resolve(process.execPath,'../../lib/node_modules/npm/bin/npm-cli.js'),join(bin,'npm'));
  const env = {HOME:home,PATH:bin,PI_CODING_AGENT_DIR:dir,PI_OFFLINE:'1',npm_config_offline:'true',
    npm_config_cache:resolve(cache),npm_config_logs_max:'0',npm_config_update_notifier:'false'};
  function run(args,status=0) {
    const result = spawnSync(process.execPath,args,{env,cwd:home,timeout:90000,encoding:'utf8'});
    assert.equal(result.status,status,result.error?.message ?? result.stdout+result.stderr);
    console.log(`${args.slice(1).join(' ')}: ${status}`);
  }
  run([cli,'bootstrap','--dry-run'],1);
  assert(!existsSync(dir));
  run([cli,'bootstrap','--apply'],1);
  assert(!existsSync(join(dir,'models.json')));
  // Exercise Pi's own catalog only. This placeholder cannot authenticate.
  env.OPENAI_API_KEY = 'synthetic-offline-only';
  run([cli,'bootstrap','--apply']);
  const snapshot = () => ['settings.json','models.json','pi-setup/ownership.json','pi-setup/bootstrap.json']
    .map(file=>readFileSync(join(dir,file),'utf8'));
  const before = snapshot();
  run([cli,'doctor','--runtime']);
  run([cli,'bootstrap','--apply']);
  run([cli,'bootstrap','--dry-run']);
  run([join(root,'apply-tiers.mjs'),'--check']);
  assert.deepEqual(snapshot(),before);
  assert(!existsSync(join(dir,'agents/planner.md')));
  // Reuse the isolated installation on PATH, never the machine's Pi. Move
  // only this fixture's npm tree to simulate a pre-existing compatible install.
  symlinkSync(join(dir,'pi-setup/runtime/node_modules/.bin/pi'),join(bin,'pi'));
  const other = join(home,'unrelated package');
  mkdirSync(other);
  writeFileSync(join(other,'package.json'),JSON.stringify({name:'fixture',pi:{skills:[]}}));
  const filter = {source:other,skills:[]};
  const pin = 'npm:pi-subagents@0.91.0';
  for (const source of ['npm:pi-subagents',undefined]) {
    const existing = join(home,source ? 'already declared' : 'not declared');
    mkdirSync(existing);
    renameSync(join(env.PI_CODING_AGENT_DIR,'npm'),join(existing,'npm'));
    env.PI_CODING_AGENT_DIR = existing;
    const entry = join(existing,'npm/node_modules/pi-subagents/bundle/index.js');
    const original = statSync(entry);
    const file = join(existing,'settings.json');
    const packages = source ? [filter,source] : [filter];
    writeFileSync(file,JSON.stringify({theme:'dark',packages}));
    // Standalone M1 seeds the user Planner. Package registration must preserve it.
    run([join(root,'apply-tiers.mjs'),'--apply']);
    const planner = join(existing,'agents/planner.md');
    const plannerText = readFileSync(planner,'utf8')+'\nFixture customization.\n';
    writeFileSync(planner,plannerText);
    run([cli,'bootstrap','--apply']);
    const settings = JSON.parse(readFileSync(file));
    assert.equal(settings.theme,'dark');
    assert.deepEqual(settings.packages.slice(0,2),[filter,source ?? pin]);
    assert.equal(settings.packages.length,3);
    assert.equal(realpathSync(resolve(existing,settings.packages[2])),root);
    assert.equal(readFileSync(planner,'utf8'),plannerText);
    assert(!existsSync(join(existing,'pi-setup/runtime')));
    assert.equal(statSync(entry).ino,original.ino,'Compatible package replaced');
    const state = JSON.parse(readFileSync(join(existing,'pi-setup/bootstrap.json')));
    assert.equal(Object.hasOwn(state.managed,'subagents'),!source);
    run([cli,'bootstrap','--dry-run']);
    run([cli,'bootstrap','--apply']);
    assert.deepEqual(JSON.parse(readFileSync(file)),settings);
    assert.equal(statSync(entry).ino,original.ino);
  }
  console.log(`PASS offline upstream smoke: ${process.platform}/${process.arch} Node ${process.versions.node}`);
} finally { rmSync(home,{recursive:true,force:true}); }
