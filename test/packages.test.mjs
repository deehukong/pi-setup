import assert from 'node:assert/strict';
import {cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join, relative} from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {inspectPackages} from '../lib/packages.mjs';
import {registration} from '../lib/registration.mjs';

const version = '0.91.0';
const pin = `npm:pi-subagents@${version}`;
function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(),'package test ')));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const checkout = join(home,'local checkout');
  mkdirSync(checkout);
  const dir = join(home,'agent');
  const settings = join(dir,'settings.json');
  const root = join(dir,'npm/node_modules/pi-subagents');
  const entry = join(root,'bundle/index.js');
  function seed(packages, extensions = []) {
    mkdirSync(dir,{recursive:true});
    writeFileSync(settings,JSON.stringify({packages,extensions,theme:'private'}));
  }
  function install(overrides = {}) {
    mkdirSync(join(root,'bundle'),{recursive:true});
    writeFileSync(join(root,'package.json'),JSON.stringify({name:'pi-subagents',version,pi:{extensions:['./bundle/index.js']},...overrides}));
    writeFileSync(entry,'throw new Error("must not load")');
  }
  const inspect = () => inspectPackages({dir,checkout,version});
  return {dir,checkout,settings,entry,seed,install,inspect};
}

test('inspectPackages distinguishes missing, declared and installed without writing', t => {
  const {dir,entry,seed,install,inspect,settings} = fixture(t);
  assert.deepEqual(inspect(),{declared:false,installed:false,registered:false,web:false,entry});
  assert(!existsSync(dir));
  seed([{source:pin}]);
  assert.deepEqual(inspect(),{declared:true,installed:false,registered:false,web:false,entry});
  seed(['npm:pi-subagents',{source:'npm:pi-web-access@1'},{source:'npm:other',extensions:[]}]);
  const before = readFileSync(settings);
  assert.throws(inspect,/pi-subagents/);
  install();
  assert.deepEqual(inspect(),{declared:true,installed:true,registered:false,web:true,entry});
  assert.deepEqual(readFileSync(settings),before);
});

test('inspectPackages matches canonical local paths and rejects aliases registered twice', t => {
  const {checkout,seed,inspect} = fixture(t);
  for (const source of [checkout,'../local checkout','file:../local checkout',pathToFileURL(checkout).href,`~/${relative(homedir(),checkout)}`]) {
    seed([{source}]);
    assert(inspect().registered);
    seed([source,checkout]);
    assert.throws(inspect,/Duplicate/);
  }
});

test('inspectPackages blocks competing sources, filters and stale examples without printing sources', t => {
  const {checkout,dir,seed,inspect} = fixture(t);
  const other = join(dir,'SECRET');
  mkdirSync(other,{recursive:true});
  writeFileSync(join(other,'package.json'),JSON.stringify({name:'pi-setup'}));
  for (const source of [other,'../SECRET/pi-model-tiers','git:https://SECRET@example.org/repo/pi-subagents.git',
    'npm:pi-subagents@SECRET',{source:checkout,prompts:[]},'file://SECRET/invalid']) {
    seed([source]);
    assert.throws(inspect,error => !error.message.includes('SECRET'));
  }
  seed([],['../examples/extensions/subagent/index.ts']);
  assert.throws(inspect,/example/);
  seed([]);
  mkdirSync(join(dir,'extensions/subagent'),{recursive:true});
  writeFileSync(join(dir,'extensions/subagent/index.ts'),'');
  assert.throws(inspect,/example/);
});

test('moving an arbitrarily named managed checkout does not register a second copy', t => {
  const {checkout,dir,seed,settings} = fixture(t);
  const home = process.env.HOME;
  process.env.HOME = join(dir,'..');
  t.after(()=>{ if (home === undefined) delete process.env.HOME; else process.env.HOME = home; });
  for (const item of ['agents','prompts','skills','package.json']) {
    cpSync(join(import.meta.dirname,'..',item),join(checkout,item),{recursive:true});
  }
  mkdirSync(join(dir,'pi-setup'),{recursive:true});
  const tiers = {solo:{model:'test/small',contextWindow:10000,roles:{high:['supervisor']}}};
  const guard = registration({dir,checkout,version,tiers});
  writeFileSync(settings,JSON.stringify({packages:[checkout]}));
  guard.installed('checkout');
  const moved = join(dir,'..','new path');
  renameSync(checkout,moved);
  assert.throws(()=>registration({dir,checkout:moved,version,tiers}),/moved/);
  assert.deepEqual(JSON.parse(readFileSync(settings)).packages,[checkout]);
  seed([moved]);
  assert.throws(()=>registration({dir,checkout:moved,version,tiers}),/changed/);
});

test('inspectPackages rejects incompatible or redirected npm installs', t => {
  const {dir,entry,install,inspect} = fixture(t);
  for (const bad of [{version:'0.90.0'},{name:'other'},{pi:{extensions:['./other.js']}}]) {
    install(bad);
    assert.throws(inspect,/Incompatible/);
  }
  install();
  linkSync(entry,join(dir,'copy'));
  assert.throws(inspect);
  rmSync(join(dir,'npm'),{recursive:true});
  symlinkSync('missing',join(dir,'npm'));
  assert.throws(inspect,/Unsafe/);
});
