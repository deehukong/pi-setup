// Opt-in real upstream test. Requires a populated offline npm cache. No host
// Pi binary, provider environment, home directory or project data is inherited.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {constants,copyFileSync,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {onPath} from '../lib/runtime.mjs';
import {launchChecks} from './fixtures/launch-check.mjs';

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
  const scratch = join(home,'tmp');
  mkdirSync(scratch);
  const copy = join(home,'cache');
  cpSync(join(resolve(cache),'_cacache'),join(copy,'_cacache'),{recursive:true,mode:constants.COPYFILE_FICLONE});
  const env = {HOME:home,PATH:bin,TMPDIR:scratch,PI_CODING_AGENT_DIR:dir,PI_OFFLINE:'1',npm_config_offline:'true',
    npm_config_cache:copy,npm_config_globalconfig:join(home,'npmrc'),npm_config_logs_max:'0',npm_config_update_notifier:'false'};
  function run(args,status=0,expected,cwd=home) {
    const result = spawnSync(process.execPath,args,{env,cwd,timeout:90000,encoding:'utf8'});
    const output = result.stdout+result.stderr;
    assert.equal(result.status,status,result.error?.message ?? output);
    assert.doesNotMatch(output,/PRIVATE-SMOKE-FIXTURE/);
    if (expected) assert.match(output,expected);
    console.log(`${args.slice(1).join(' ')}: ${status}${expected ? ` (${output.match(expected)[0]})` : ''}`);
    return output;
  }
  const portable = /PASS fresh user package: \/implement, \/milestone, \/skill:change-verification, \/skill:milestone-handoff/;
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
  const launch = launchChecks({repo:root,env,dir,home});
  launch.verify(join(dir,'pi-setup/runtime/node_modules/.bin/pi'));
  assert.deepEqual(snapshot(),before);
  const clean = run([cli,'doctor','--runtime'],0,portable);
  assert.match(clean,/planner \(package\)/);
  run([cli,'bootstrap','--apply']);
  run([cli,'bootstrap','--dry-run']);
  run([join(root,'apply-tiers.mjs'),'--check']);
  assert.deepEqual(snapshot(),before);
  assert(!existsSync(join(dir,'agents/planner.md')));
  assert(!existsSync(join(dir,'AGENTS.md')));
  // Resolve the SDK's public ESM export from the fixture, not a global Pi.
  const precedence = join(dir,'pi-setup/runtime/resource-precedence.mjs');
  copyFileSync(join(root,'scripts/resource-precedence.mjs'),precedence);
  run([precedence,root]);

  const project = join(home,'synthetic project');
  mkdirSync(join(project,'.pi/prompts'),{recursive:true});
  writeFileSync(join(project,'.pi/prompts/implement.md'),'PRIVATE-SMOKE-FIXTURE');
  run([cli,'doctor','--runtime'],0,portable,project);
  assert(!existsSync(join(dir,'trust.json')));

  const promptDir = join(dir,'prompts');
  mkdirSync(promptDir);
  const localPrompt = join(promptDir,'implement.md');
  writeFileSync(localPrompt,'PRIVATE-SMOKE-FIXTURE');
  run([cli,'bootstrap','--apply','--adopt'],2,/Conflict: \/implement \(1 conventional user definition\)/);
  assert.equal(readFileSync(localPrompt,'utf8'),'PRIVATE-SMOKE-FIXTURE');
  rmSync(promptDir,{recursive:true});

  const competitor = join(home,'PRIVATE-SMOKE-FIXTURE-package');
  mkdirSync(join(competitor,'skills/change-verification'),{recursive:true});
  writeFileSync(join(competitor,'package.json'),JSON.stringify({name:'synthetic-competitor',pi:{skills:['./skills/change-verification']}}));
  writeFileSync(join(competitor,'skills/change-verification/SKILL.md'),'---\nname: change-verification\ndescription: PRIVATE-SMOKE-FIXTURE\n---\n');
  const settingsFile = join(dir,'settings.json');
  const settingsWithCompetitor = JSON.parse(before[0]);
  settingsWithCompetitor.packages.unshift(competitor);
  writeFileSync(settingsFile,JSON.stringify(settingsWithCompetitor));
  run([cli,'bootstrap','--dry-run'],1);
  run([cli,'doctor','--runtime'],2,/Runtime \/skill:change-verification not from the expected user package/);
  writeFileSync(settingsFile,before[0]);

  const extensions = join(dir,'extensions');
  mkdirSync(extensions,{recursive:true});
  const shadow = join(extensions,'PRIVATE-SMOKE-FIXTURE.ts');
  writeFileSync(shadow,`export default pi => pi.registerCommand('implement', {handler: async () => {throw new Error('Never invoke');}});`);
  run([cli,'doctor','--runtime'],2,/Runtime \/implement shadowed or ambiguous/);
  const managedPrompt = join(root,'prompts/implement.md');
  writeFileSync(shadow,`export default pi => pi.on('resources_discover', () => ({promptPaths:[${JSON.stringify(managedPrompt)}]}));`);
  run([cli,'doctor','--runtime'],2,/Runtime \/implement not from the expected user package/);
  rmSync(shadow);
  assert.deepEqual(snapshot(),before);
  // Reuse the isolated installation on PATH, never the machine's Pi. Move
  // only this fixture's npm tree to simulate a pre-existing compatible install.
  symlinkSync(join(dir,'pi-setup/runtime/node_modules/.bin/pi'),join(bin,'pi'));
  const other = join(home,'unrelated package');
  mkdirSync(other);
  writeFileSync(join(other,'package.json'),JSON.stringify({name:'fixture',pi:{skills:[]}}));
  const filter = {source:other,skills:[]};
  const {subagents} = JSON.parse(readFileSync(join(root,'config/dependencies.json')));
  const pin = `npm:${subagents.package}@${subagents.version}`;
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
    const migrated = run([cli,'bootstrap','--apply'],0,portable);
    assert.match(migrated,/User Planner shadows package Planner; preserved/);
    assert.match(migrated,/Preserving locally customized planner/);
    assert.match(migrated,/planner \(user\)/);
    const settings = JSON.parse(readFileSync(file));
    assert.equal(settings.theme,'dark');
    assert.deepEqual(settings.packages.slice(0,2),[filter,source ?? pin]);
    assert.equal(settings.packages.length,3);
    assert.equal(realpathSync(resolve(existing,settings.packages[2])),root);
    assert.equal(readFileSync(planner,'utf8'),plannerText);
    assert(!existsSync(join(existing,'pi-setup/runtime')));
    launch.recipe(2,undefined,existing); // A chain of aliases is not a supported npm bin layout.
    assert.equal(statSync(entry).ino,original.ino,'Compatible package replaced');
    const state = JSON.parse(readFileSync(join(existing,'pi-setup/bootstrap.json')));
    assert.equal(Object.hasOwn(state.managed,'subagents'),!source);
    run([cli,'bootstrap','--dry-run']);
    run([cli,'bootstrap','--apply']);
    assert.deepEqual(JSON.parse(readFileSync(file)),settings);
    assert.equal(statSync(entry).ino,original.ino);
  }
  // Reproduce a conventional global npm layout inside this disposable home.
  // The new selection must be freshly verified even though Pi itself is unchanged.
  renameSync(join(dir,'pi-setup/runtime'),join(home,'lib'));
  rmSync(join(bin,'pi'));
  const {pi} = JSON.parse(readFileSync(join(root,'config/dependencies.json')));
  symlinkSync(`../lib/node_modules/${pi.package}/dist/bundle/cli.js`,join(bin,'pi'));
  launch.recipe(1,undefined,env.PI_CODING_AGENT_DIR);
  run([cli,'bootstrap','--apply'],0,portable);
  launch.recipe(0,join(bin,'pi'),env.PI_CODING_AGENT_DIR);
  console.log(`PASS offline upstream smoke: ${process.platform}/${process.arch} Node ${process.versions.node}`);
} finally { rmSync(home,{recursive:true,force:true}); }
