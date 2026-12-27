import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFileSync,chmodSync,cpSync,existsSync,linkSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,readlinkSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join,relative,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';

const checkout = realpathSync(resolve(import.meta.dirname,'..'));
const release = JSON.parse(readFileSync(join(checkout,'config/upgrades.json')));
const pi = '@earendil-works/pi-coding-agent';
const subagents = `npm:pi-subagents@${release.from.subagents}`;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const json = (file,value) => writeFileSync(file,JSON.stringify(value));
const moduleUrl = file => pathToFileURL(file).href;
const pkgPath = `node_modules/${pi}`;
const entryPath = `${pkgPath}/dist/bundle/cli.js`;
const binPath = 'node_modules/.bin/pi';
const binLink = relative(dirname(binPath),entryPath);

function runtime(root,version,script) {
  mkdirSync(root,{recursive:true,mode:0o700});
  mkdirSync(join(root,dirname(entryPath)),{recursive:true});
  mkdirSync(join(root,dirname(binPath)),{recursive:true});
  json(join(root,pkgPath,'package.json'),{name:pi,version,type:'module',bin:{pi:'dist/bundle/cli.js'}});
  writeFileSync(join(root,entryPath),script,{mode:0o755});
  symlinkSync(binLink,join(root,binPath));
}

function snapshot(root) {
  function walk(dir) {
    return readdirSync(dir).sort().map(name => {
      const path = join(dir,name);
      const info = lstatSync(path);
      const attrs = [name,info.ino,info.mode,info.mtimeMs,info.ctimeMs];
      if (info.isDirectory()) return [...attrs,walk(path)];
      if (info.isSymbolicLink()) return [...attrs,readlinkSync(path)];
      return [...attrs,createHash('sha256').update(readFileSync(path)).digest('hex')];
    });
  }
  return walk(root);
}

function fixture(t,{sourceVersion=release.from.pi,repo=checkout,action='good'} = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'upgrade fixture ')));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const dir = join(root,'agent profile');
  const home = join(root,'caller home');
  const tools = join(root,'caller tools');
  const cache = join(root,'offline cache');
  const stage = join(root,'stage result');
  const trace = join(root,'trace');
  [dir,home,tools,cache].forEach(path => mkdirSync(path));
  const source = join(dir,'pi-setup/runtime');
  runtime(source,sourceVersion,`#!/usr/bin/env node\nimport {appendFileSync} from 'node:fs';\nappendFileSync(${JSON.stringify(trace)},'source Pi\\n');\n`);
  const extension = join(dir,'npm/node_modules/pi-subagents');
  mkdirSync(join(extension,'bundle'),{recursive:true});
  json(join(extension,'package.json'),{name:'pi-subagents',version:release.from.subagents,pi:{extensions:['./bundle/index.js']}});
  writeFileSync(join(extension,'bundle/index.js'),'synthetic extension');
  const settings = join(dir,'settings.json');
  json(settings,{packages:[subagents,repo],theme:'preserve-me'});
  json(join(dir,'auth.json'),{synthetic:'never-read-or-copy'});
  json(join(dir,'pi-setup/bootstrap.json'),{version:1,managed:{subagents:hash(subagents),checkout:hash(repo)},verified:null});
  const payload = join(cache,'_cacache/content-v2/data');
  const index = join(cache,'_cacache/index-v5/data');
  [payload,index].forEach(path => mkdirSync(dirname(path),{recursive:true}));
  writeFileSync(payload,'synthetic package data');
  writeFileSync(index,'synthetic packument data');
  writeFileSync(join(cache,'.npmrc'),'CREDENTIAL-MARKER');
  writeFileSync(join(home,'.npmrc'),'CREDENTIAL-MARKER');
  for (const name of ['npm','git','npx']) {
    writeFileSync(join(tools,name),`#!/bin/sh\nprintf '%s\\n' ${name} >> '${trace}'\nexit 98\n`,{mode:0o755});
  }
  const env = {HOME:home,PATH:tools,TMPDIR:join(dir,'should-not-be-created'),PI_CODING_AGENT_DIR:dir,
    OPENAI_API_KEY:'CREDENTIAL-MARKER',npm_config_registry:'https://never-call.invalid',NPM_CONFIG_GLOBAL:'true',
    NPM_CONFIG_USERCONFIG:join(home,'.npmrc'),HTTPS_PROXY:'CREDENTIAL-MARKER',GIT_CONFIG_GLOBAL:join(home,'.gitconfig'),
    NODE_OPTIONS:'--trace-warnings'};
  const setup = `
    import {readFileSync} from 'node:fs';
    import {syncTiers} from ${JSON.stringify(moduleUrl(join(repo,'tiers.mjs')))};
    import {registration} from ${JSON.stringify(moduleUrl(join(repo,'lib/registration.mjs')))};
    const checkout = ${JSON.stringify(repo)}, dir = ${JSON.stringify(dir)};
    const tiers = JSON.parse(readFileSync(checkout+'/model-tiers.json'));
    const catalog = new Set(Object.values(tiers).map(t => t.model));
    syncTiers({dir,tiers,catalog,apply:true});
    registration({dir,checkout,tiers,version:${JSON.stringify(release.from.subagents)}}).verified();
  `;
  const registered = spawnSync(process.execPath,['--input-type=module','-e',setup],{env,cwd:root,encoding:'utf8'});
  assert.equal(registered.status,0,registered.stderr);

  // Give the CLI a disposable Node distribution layout without replacing the
  // actual Node/npm or adding a production environment/configuration override.
  const node = join(root,'node distribution/bin/node');
  const npm = join(root,'node distribution/lib/node_modules/npm/bin/npm-cli.js');
  [node,npm].forEach(path => mkdirSync(dirname(path),{recursive:true}));
  writeFileSync(node,`#!/bin/sh\nexec /usr/bin/env -u PWD -u SHLVL -u _ '${process.execPath}' "$@"\n`,{mode:0o755});
  const injection = join(root,'node-layout.mjs');
  writeFileSync(injection,`process.execPath = ${JSON.stringify(node)};\n`);
  const assertEnvironment = `
    const {env} = process;
    const inherited = Object.keys(env).filter(key => process.platform !== 'darwin' || key !== '__CF_USER_TEXT_ENCODING');
    assert.deepEqual(inherited.sort(),['HOME','NO_COLOR','PATH','PI_CODING_AGENT_DIR','PI_OFFLINE','TMPDIR']);
    assert.equal(env.PI_OFFLINE,'1');
    assert.deepEqual(readdirSync(env.PATH),['node']);
    assert.equal(realpathSync(env.PATH+'/node'),${JSON.stringify(node)});
    assert.equal(env.HOME,process.cwd()+'/home');
    assert.equal(env.TMPDIR,process.cwd());
    assert.equal(env.PI_CODING_AGENT_DIR,process.cwd()+'/agent');
    assert.deepEqual(readdirSync(env.HOME),[]);
  `;
  const verify = `#!/usr/bin/env node
    import assert from 'node:assert/strict';
    import {appendFileSync,readdirSync,realpathSync} from 'node:fs';
    ${assertEnvironment}
    assert.deepEqual(process.argv.slice(2),['--version']);
    appendFileSync(${JSON.stringify(trace)},'candidate Pi\\n');
    ${action === 'probe-change' ? `appendFileSync(new URL('./cli.js',import.meta.url),'// changed');` : ''}
    console.log(${JSON.stringify(action === 'bad-version' ? '0.0.0' : release.to.pi)});
  `;
  writeFileSync(npm,`
    const assert = require('node:assert/strict');
    const {appendFileSync,existsSync,mkdirSync,readFileSync,readdirSync,realpathSync,symlinkSync,writeFileSync} = require('node:fs');
    const {dirname,join} = require('node:path');
    ${assertEnvironment}
    const args = process.argv.slice(2);
    const arg = flag => args[args.indexOf(flag)+1];
    const root = arg('--prefix');
    const cache = arg('--cache');
    assert.deepEqual(args,['install','--global=false','--workspaces=false','--prefix',root,'--offline','--cache',cache,
      '--userconfig',process.cwd()+'/user.npmrc','--globalconfig',process.cwd()+'/global.npmrc','--no-save','--no-package-lock',
      '--ignore-scripts','--no-fund','--no-audit','--no-update-notifier',${JSON.stringify(`${pi}@${release.to.pi}`)}]);
    assert(!root.includes(${JSON.stringify(dir)}));
    assert.equal(cache,process.cwd()+'/cache');
    assert.deepEqual(readdirSync(cache),['_cacache']);
    assert.equal(readFileSync(join(cache,'_cacache/content-v2/data'),'utf8'),'synthetic package data');
    assert.equal(readFileSync(join(cache,'_cacache/index-v5/data'),'utf8'),'synthetic packument data');
    assert.equal(readFileSync(arg('--userconfig'),'utf8'),'');
    assert.equal(readFileSync(arg('--globalconfig'),'utf8'),'');
    appendFileSync(${JSON.stringify(trace)},'bundled npm\\n');
    ${action === 'install-fail' ? "console.error('CREDENTIAL-MARKER'); process.exit(70);" : ''}
    ${action === 'source-change' ? `appendFileSync(${JSON.stringify(settings)},'\\n');` : ''}
    ${action === 'cache-change' ? `appendFileSync(${JSON.stringify(payload)},'changed');` : ''}
    writeFileSync(join(cache,'npm-log'),'allowed disposable write');
    mkdirSync(join(root,${JSON.stringify(dirname(entryPath))}),{recursive:true});
    mkdirSync(join(root,${JSON.stringify(dirname(binPath))}),{recursive:true});
    writeFileSync(join(root,${JSON.stringify(`${pkgPath}/package.json`)}),${JSON.stringify(JSON.stringify({name:pi,type:'module',version:release.to.pi,bin:{pi:'dist/bundle/cli.js'}}))});
    writeFileSync(join(root,${JSON.stringify(entryPath)}),${JSON.stringify(verify)},{mode:0o755});
    writeFileSync(join(root,${JSON.stringify(`${pkgPath}/transitive-fixture.js`)}),'stage artifact');
    symlinkSync(${JSON.stringify(binLink)},join(root,${JSON.stringify(binPath)}));
  `);
  if (action === 'interrupt') appendFileSync(injection,`
    import fs from 'node:fs';
    import {syncBuiltinESMExports} from 'node:module';
    const write = fs.writeFileSync;
    fs.writeFileSync = (file,...args) => {
      if (file === ${JSON.stringify(join(stage,'ready.json'))}) process.exit(77);
      return write(file,...args);
    };
    syncBuiltinESMExports();
  `);
  function run(args,status,expected) {
    const result = spawnSync(process.execPath,['--import',injection,join(repo,'bin/pi-setup.mjs'),...args],{env,cwd:root,encoding:'utf8',timeout:20000});
    const output = result.stdout+result.stderr;
    assert.equal(result.status,status,result.error?.message ?? output);
    if (expected) assert.match(output,expected);
    assert.doesNotMatch(output,/CREDENTIAL-MARKER/);
    return output;
  }
  const cmd = (...args) => ['upgrade','--agent-dir',dir,...args];
  const apply = (status,expected,path=stage,cachePath=cache) => run(cmd('--apply','--cache',cachePath,'--stage-dir',path),status,expected);
  const check = (status,expected,...args) => run(cmd(...args),status,expected);
  return {root,dir,source,home,stage,cache,trace,tools,settings,payload,env,injection,check,apply,run};
}

const activity = trace => existsSync(trace) ? readFileSync(trace,'utf8').trim().split('\n') : [];

test('upgrade previews the exact old pair without invoking a tool or changing anything',t => {
  const {root,stage,check,trace} = fixture(t);
  const before = snapshot(root);
  check(1,/Upgrade pending: Pi 1\.11\.0 -> 1\.12\.0/);
  check(1,/Upgrade pending/,'--check','--stage-dir',stage);
  assert.deepEqual(activity(trace),[]);
  assert.deepEqual(snapshot(root),before);
});

test('upgrade stages private Pi only with bundled offline npm and an isolated environment, then is a no-op',t => {
  const {root,dir,cache,stage,trace,apply,check} = fixture(t);
  const before = [snapshot(dir),snapshot(cache)];
  const output = apply(0,/Staged ready: Pi 1\.12\.0/);
  assert.match(output,/same agent profile/);
  assert.match(output,/doctor --runtime --agent-dir/);
  assert.deepEqual(readdirSync(stage).sort(),['intent.json','ready.json','runtime']);
  assert.deepEqual(readdirSync(join(stage,'runtime')),['node_modules']);
  const entry = join(stage,'runtime',entryPath);
  assert.equal(realpathSync(join(stage,'runtime',binPath)),entry);
  assert.equal(lstatSync(stage).mode & 0o777,0o700);
  assert.equal(lstatSync(join(stage,'ready.json')).mode & 0o777,0o600);
  assert.deepEqual(activity(trace),['bundled npm','candidate Pi']);
  assert.deepEqual([snapshot(dir),snapshot(cache)],before);
  assert.ok(!readdirSync(root).some(name => name.startsWith('.pi-setup-upgrade-')));
  const completed = snapshot(root);
  check(0,/Staged ready/,'--stage-dir',stage);
  apply(0,/Staged ready/);
  assert.deepEqual(snapshot(root),completed);
});

test('upgrade rejects a prospective stage reachable through PATH before creation',async t => {
  const cases = [
    ['absolute unpublished bin', f => join(f.stage,'runtime',dirname(binPath))],
    ['stage itself later on PATH', f => `${f.tools}:${f.stage}`],
    ['relative entry with dot components', f => `./${basename(f.stage)}//./runtime/${dirname(binPath)}`],
    ['parent traversal', f => `${f.tools}/../${basename(f.stage)}/runtime/${dirname(binPath)}`],
    ['physical parent traversal through a symlink', f => {
      const nested = join(f.root,'nested/child');
      mkdirSync(nested,{recursive:true});
      symlinkSync(nested,join(f.root,'path alias'));
      return `./path alias/../../${basename(f.stage)}/runtime/${dirname(binPath)}`;
    }],
    ['lexical normalization with a different physical destination', f => {
      const nested = join(f.root,'nested/child');
      mkdirSync(nested,{recursive:true});
      symlinkSync(nested,join(f.root,'path alias'));
      return `./path alias/../${basename(f.stage)}/runtime/${dirname(binPath)}`;
    }],
    ['dangling PATH directory symlink', f => {
      symlinkSync(`./${basename(f.stage)}/runtime/${dirname(binPath)}`,join(f.root,'path alias'));
      return './path alias';
    }],
    ['dangling PATH pi symlink to public bin', f => {
      symlinkSync(join(f.stage,'runtime',binPath),join(f.tools,'pi'));
      return f.tools;
    }],
    ['dangling PATH pi symlink chain to internal cli.js', f => {
      symlinkSync('../pi hop',join(f.tools,'pi'));
      symlinkSync(`./${basename(f.stage)}/runtime/${entryPath}`,join(f.root,'pi hop'));
      return f.tools;
    }]
  ];
  if (process.platform === 'darwin') cases.push(['macOS case alias', f => join(f.stage.toUpperCase(),'runtime',dirname(binPath))]);
  for (const [name,path] of cases) await t.test(name,async t => {
    const f = fixture(t);
    f.env.PATH = `${path(f)}:${f.env.PATH}`;
    const before = snapshot(f.root);
    const conflict = /Stage directory must not be reachable through PATH/;
    await t.test('check',() => {
      f.check(2,conflict,'--check','--stage-dir',f.stage);
      assert.deepEqual(snapshot(f.root),before);
    });
    await t.test('apply',() => {
      f.apply(2,conflict);
      assert(!existsSync(f.stage));
      assert.deepEqual(activity(f.trace),[]);
      assert.deepEqual(snapshot(f.root),before);
    });
  });
});

test('upgrade allows unrelated missing and dangling PATH entries',t => {
  const f = fixture(t);
  symlinkSync('unrelated/directory',join(f.root,'path alias'));
  symlinkSync('../unrelated/pi',join(f.tools,'pi'));
  f.env.PATH = `:./path alias:${f.root}/other missing/bin:${f.env.PATH}`;
  f.check(1,/Upgrade pending/,'--check','--stage-dir',f.stage);
  assert(!existsSync(f.stage));
  assert.deepEqual(activity(f.trace),[]);
  f.apply(0,/Staged ready/);
  assert.deepEqual(activity(f.trace),['bundled npm','candidate Pi']);
});

test('upgrade rechecks PATH after reservation and before npm runs',t => {
  const f = fixture(t);
  const runtime = join(f.stage,'runtime');
  appendFileSync(f.injection,`
    import fs from 'node:fs';
    import {syncBuiltinESMExports} from 'node:module';
    const mkdir = fs.mkdirSync;
    fs.mkdirSync = (path,...args) => {
      const result = mkdir(path,...args);
      if (path === ${JSON.stringify(runtime)}) fs.symlinkSync(${JSON.stringify(join(runtime,entryPath))},${JSON.stringify(join(f.tools,'pi'))});
      return result;
    };
    syncBuiltinESMExports();
  `);
  f.apply(2,/Stage directory must not be reachable through PATH/);
  assert(!existsSync(join(f.stage,'ready.json')));
  assert.deepEqual(readdirSync(runtime),[]);
  assert.deepEqual(activity(f.trace),[]);
});

test('upgrade reports a verified active-pin runtime as current without launching it or creating a stage',t => {
  const {root,trace,check,apply} = fixture(t,{sourceVersion:release.to.pi});
  const before = snapshot(root);
  check(0,/Current: private Pi already matches/);
  apply(0,/Current: private Pi already matches/);
  assert.deepEqual(activity(trace),[]);
  assert.deepEqual(snapshot(root),before);
});

test('upgrade rejects incompatible options and requires an explicit profile before mutation',t => {
  const {dir,stage,trace,run} = fixture(t);
  for (const args of [[],['--check','--apply'],['--apply'],['--cache',stage],['--agent-dir',dir,'--check','--check'],
    ['--agent-dir',dir,'--dry-run'],['--agent-dir',dir,'--config',stage],['--agent-dir',dir,'--stage-dir',''],['--agent-dir',dir,'extra']]) {
    run(['upgrade',...(args.includes('--agent-dir') || args.length === 0 ? [] : ['--agent-dir',dir]),...args],2);
  }
  run(['doctor','--stage-dir',stage],2,/only supported by upgrade/);
  run(['upgrade','--help'],0,/upgrade --agent-dir DIR/);
  assert(!existsSync(stage));
  assert.deepEqual(activity(trace),[]);
});

test('upgrade rejects unsupported versions, executable layouts and foreign PATH selections',async t => {
  for (const [name,change,expected] of [
    ['unknown source', f => json(join(f.source,pkgPath,'package.json'),{name:pi,version:'1.10.0',bin:{pi:'dist/bundle/cli.js'}}),/Unsupported private Pi source version/],
    ['wrong bin metadata', f => json(join(f.source,pkgPath,'package.json'),{name:pi,version:release.from.pi,bin:{pi:'other.js'}}),/redirected private Pi/],
    ['foreign first Pi', f => symlinkSync(join(f.tools,'npm'),join(f.tools,'pi')),/foreign Pi on PATH/],
    ['wrong internal bin target', f => {rmSync(join(f.source,binPath)); symlinkSync(`../${pi}/package.json`,join(f.source,binPath));},/redirected private Pi/],
    ['nonprivate source runtime', f => chmodSync(f.source,0o755),/user-owned private bootstrap runtime/],
    ['shared executable via hard link', f => linkSync(join(f.source,entryPath),join(f.root,'shared CLI')),/redirected private Pi/]
  ]) await t.test(name,t => {
    const f = fixture(t);
    change(f);
    f.apply(2,expected);
    assert(!existsSync(f.stage));
    assert.deepEqual(activity(f.trace),[]);
  });
});

test('upgrade requires clean managed registrations, ownership and idle state',async t => {
  for (const [name,change,expected] of [
    ['bootstrap record absent', f => rmSync(join(f.dir,'pi-setup/bootstrap.json')),/Missing bootstrap or tier/],
    ['tier receipt absent', f => rmSync(join(f.dir,'pi-setup/ownership.json')),/Missing bootstrap or tier/],
    ['unpinned subagents', f => json(f.settings,{packages:['npm:pi-subagents',checkout]}),/managed subagents registration changed/],
    ['unowned registrations', f => json(join(f.dir,'pi-setup/bootstrap.json'),{version:1,managed:{},verified:null}),/requires bootstrap-managed/],
    ['filtered checkout', f => json(f.settings,{packages:[subagents,{source:checkout,prompts:[]}]}),/filtered Pi Setup checkout/],
    ['different subagents installation', f => json(join(f.dir,'npm/node_modules/pi-subagents/package.json'),{name:'pi-subagents',version:'0.90.0'}),/Incompatible or incomplete pi-subagents/],
    ['portable collision', f => {mkdirSync(join(f.dir,'prompts')); writeFileSync(join(f.dir,'prompts/implement.md'),'locally defined');},/conventional user definition/],
    ['tier drift', f => json(f.settings,{...JSON.parse(readFileSync(f.settings)),defaultModel:'locally changed'}),/Conflict:/],
    ['runtime identity changed since bootstrap', f => appendFileSync(join(f.source,entryPath),'// later edit'),/verification or tier state is pending or drifted/],
    ['tier lock', f => mkdirSync(join(f.dir,'pi-setup/lock')),/locked or interrupted/],
    ['tier journal', f => writeFileSync(join(f.dir,'pi-setup/pending.json'),'unresolved'),/locked or interrupted/],
    ['implementation or milestone claim', f => {const work = join(f.dir,'pi-setup/implementation','a'.repeat(64)); mkdirSync(work,{recursive:true}); writeFileSync(join(work,'active'),'claimed');},/managed implementation\/milestone/]
  ]) await t.test(name,t => {
    const f = fixture(t);
    change(f);
    const before = snapshot(f.root);
    f.apply(2,expected);
    assert.deepEqual(snapshot(f.root),before);
  });
});

test('upgrade refuses missing, redirected, populated, overlapping or unsafe staging and cache paths',t => {
  const {root,dir,stage,cache,trace,apply,check} = fixture(t);
  const other = join(root,'other');
  const redirected = join(root,'redirected');
  const empty = join(root,'empty');
  const explicitProfile = join(root,'other profile');
  [other,empty,explicitProfile].forEach(path => mkdirSync(path));
  mkdirSync(join(explicitProfile,'pi-setup'));
  writeFileSync(join(explicitProfile,'pi-setup/bootstrap.json'),'marker only');
  symlinkSync(other,redirected);
  apply(2,/existing parent/,join(root,'missing parent','stage'));
  apply(2,/Unsafe directory/,join(redirected,'stage'));
  apply(2,/must not overlap/,join(dir,'stage'));
  apply(2,/outside Pi profiles/,join(explicitProfile,'stage'));
  apply(2,/must not overlap/,join(cache,'stage'));
  apply(2,/populated offline npm cache|_cacache directory/,stage,empty);
  apply(2,/Unsafe directory/,stage,redirected);
  mkdirSync(stage,{mode:0o700});
  writeFileSync(join(stage,'keep'),'pre-existing');
  check(2,/fresh --stage-dir/,'--stage-dir',stage);
  apply(2,/fresh --stage-dir/);
  assert.equal(readFileSync(join(stage,'keep'),'utf8'),'pre-existing');
  const cacheDir = join(cache,'_cacache');
  symlinkSync(join(root,'caller home/.npmrc'),join(cacheDir,'content-v2/unsafe'));
  apply(2,/Unsafe link/,join(root,'new stage'));
  assert(!existsSync(join(root,'new stage')));
  assert.deepEqual(activity(trace),[]);
});

test('upgrade rejects physical default Pi profiles and override path forms without exposing malformed values',t => {
  const f = fixture(t);
  const physical = join(f.root,'default agent physical path');
  mkdirSync(physical);
  mkdirSync(join(f.home,'.pi'));
  symlinkSync(physical,join(f.home,'.pi/agent'));
  f.apply(2,/outside Pi profiles/,join(physical,'stage'));
  const override = join(f.root,'override physical path');
  const normalized = join(f.root,'normalized override');
  mkdirSync(override);
  mkdirSync(normalized);
  mkdirSync(join(override,'normalized override'));
  mkdirSync(join(override,'nested'));
  symlinkSync(join(override,'nested'),join(f.root,'redirected traversal'));
  f.env.PI_CODING_AGENT_DIR = './redirected traversal/../normalized override';
  f.apply(2,/outside Pi profiles/,join(override,'normalized override','stage'));
  f.apply(2,/outside Pi profiles/,join(normalized,'stage'));
  f.env.PI_CODING_AGENT_DIR = pathToFileURL(override).href;
  f.apply(2,/outside Pi profiles/,join(override,'stage'));
  f.env.PI_CODING_AGENT_DIR = 'file://CREDENTIAL-MARKER/invalid-local-profile';
  f.apply(2,/Invalid PI_CODING_AGENT_DIR file URL/);
  assert.deepEqual(activity(f.trace),[]);
  assert(!existsSync(f.stage));
});

test('upgrade does not replace a competing stage reservation',t => {
  const f = fixture(t);
  appendFileSync(f.injection,`
    import fs from 'node:fs';
    import {syncBuiltinESMExports} from 'node:module';
    const mkdir = fs.mkdirSync;
    fs.mkdirSync = (path,...args) => {
      if (path === ${JSON.stringify(f.stage)}) {
        mkdir(path,{mode:0o700});
        fs.writeFileSync(path+'/existing','preserve');
      }
      return mkdir(path,...args);
    };
    syncBuiltinESMExports();
  `);
  f.apply(2,/appeared during staging.*fresh --stage-dir/);
  assert.deepEqual(readdirSync(f.stage),['existing']);
  assert.equal(readFileSync(join(f.stage,'existing'),'utf8'),'preserve');
  assert.deepEqual(activity(f.trace),[]);
});

test('upgrade rejects an unsupported OS, architecture or Node version before reserving a stage',t => {
  const f = fixture(t);
  const original = readFileSync(f.injection,'utf8');
  for (const [field,value,expected] of [["platform","win32",/Supported platforms/],["arch","arm",/Unsupported upgrade environment/],
    ["node","20.19.0",/Use Node 22\.19\.0 or later/]]) {
    const object = field === 'node' ? 'process.versions' : 'process';
    writeFileSync(f.injection,`${original}Object.defineProperty(${object},${JSON.stringify(field)},{value:${JSON.stringify(value)}});`);
    f.apply(2,expected);
    assert(!existsSync(f.stage));
  }
  assert.deepEqual(activity(f.trace),[]);
});

test('upgrade preserves incomplete stages and does not attempt automatic recovery',async t => {
  for (const [action,code,expected,activityExpected] of [
    ['install-fail',2,/Offline Pi installation failed.*fresh --stage-dir/,['bundled npm']],
    ['bad-version',2,/unexpected version.*fresh --stage-dir/,['bundled npm','candidate Pi']],
    ['interrupt',77,undefined,['bundled npm','candidate Pi']],
    ['probe-change',2,/Staged runtime changed.*fresh --stage-dir/,['bundled npm','candidate Pi']],
    ['source-change',2,/source changed.*fresh --stage-dir/,['bundled npm','candidate Pi']],
    ['cache-change',2,/Offline npm cache changed.*fresh --stage-dir/,['bundled npm','candidate Pi']]
  ]) await t.test(action,t => {
    const f = fixture(t,{action});
    f.apply(code,expected);
    assert(existsSync(join(f.stage,'intent.json')));
    assert(!existsSync(join(f.stage,'ready.json')));
    assert.deepEqual(activity(f.trace),activityExpected);
    const before = snapshot(f.root);
    f.check(2,/fresh --stage-dir/,'--stage-dir',f.stage);
    f.apply(2,/fresh --stage-dir/);
    assert.deepEqual(snapshot(f.root),before);
  });
});

test('upgrade refuses stage drift even when the binary, version and receipts still match',t => {
  const f = fixture(t);
  f.apply(0,/Staged ready/);
  const transitive = join(f.stage,'runtime',pkgPath,'transitive-fixture.js');
  writeFileSync(transitive,'same version!!');
  const before = snapshot(f.root);
  f.check(2,/Staged runtime or ready receipt changed.*fresh --stage-dir/,'--stage-dir',f.stage);
  f.apply(2,/Staged runtime or ready receipt changed.*fresh --stage-dir/);
  assert.deepEqual(snapshot(f.root),before);
});

test('upgrade validates malformed, mixed, downgraded and non-active manifest pins before writing',async t => {
  for (const [name,change,expected] of [
    ['range', config => {config.from.pi = '^1.11.0';},/Invalid reviewed upgrade/],
    ['leading zero', config => {config.from.pi = '1.011.0';},/Invalid reviewed upgrade/],
    ['mixed pair', config => {config.from.subagents = '0.90.0';},/Invalid reviewed upgrade/],
    ['override URL', config => {config.to.url = 'https://never-call.invalid';},/Invalid reviewed upgrade/],
    ['downgrade', config => {config.from.pi = '1.13.0';},/downgrade/],
    ['does not match active', config => {config.to.pi = '1.13.0';},/does not match the active pins/]
  ]) await t.test(name,t => {
    const scratch = realpathSync(mkdtempSync(join(tmpdir(),'upgrade checkout ')));
    t.after(() => rmSync(scratch,{recursive:true,force:true}));
    for (const name of ['bin','lib','config','model-tiers.json','tiers.mjs','package.json','agents','prompts','skills']) {
      cpSync(join(checkout,name),join(scratch,name),{recursive:true});
    }
    const f = fixture(t,{repo:scratch});
    const config = structuredClone(release);
    change(config);
    json(join(scratch,'config/upgrades.json'),config);
    f.apply(2,expected);
    assert(!existsSync(f.stage));
    assert.deepEqual(activity(f.trace),[]);
  });
});
