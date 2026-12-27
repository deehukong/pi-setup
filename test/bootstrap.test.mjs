import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {validatePlatform,plan,prepare} from '../lib/bootstrap.mjs';
import {syncTiers} from '../tiers.mjs';

const checkout = resolve(import.meta.dirname,'..');
const cli = join(checkout,'bin/pi-setup.mjs');
const pin = 'npm:pi-subagents@0.91.0';
const verifyPathHelper = `
if (process.env.PATH_HELPER && (process.cwd()!=='/' || require('node:child_process').spawnSync('pi-setup-path-helper').status!==0)) process.exit(9);
`;
const fakePi = `#!${process.execPath}${verifyPathHelper}
const fs = require('node:fs'), path = require('node:path');
const {PI_CODING_AGENT_DIR:dir, TRACE, MODE} = process.env;
const args = process.argv.slice(2);
fs.appendFileSync(TRACE,JSON.stringify(args)+'\\n');
const settings = path.join(dir,'settings.json');
const pkg = path.join(dir,'npm/node_modules/pi-subagents');
const config = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings)) : {};
function collide(planner) {
  const file = path.join(dir,planner ? 'agents/planner.md' : 'agents/nested/local.md');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,'---\\nname: scout\\n---\\n');
}
function recheck(stage) {
  if (MODE===stage+'-collision') collide();
  if (MODE.startsWith(stage+'-planner-collision')) collide(true);
  if (MODE===stage+'-prompt-collision') {
    fs.mkdirSync(path.join(dir,'prompts'),{recursive:true});
    fs.writeFileSync(path.join(dir,'prompts/implement.md'),'SENSITIVE-MARKER');
  }
  if (MODE===stage+'-portable-drift') {
    const checkout = config.packages.find(p=>typeof p==='string' && path.isAbsolute(p));
    fs.appendFileSync(path.join(checkout,'prompts/implement.md'),'\\nPortable edit during recheck.\\n');
  }
  if (MODE===stage+'-planner-collision-with-record-edit') {
    const record = path.join(dir,'pi-setup/bootstrap.json');
    fs.writeFileSync(record,fs.readFileSync(record,'utf8')+'\\n');
  }
}
if (args.includes('--version')) {
  if (MODE==='version-collision') collide();
  console.log(MODE==='old' ? '1.10.0':'1.12.0');
}
else if (args[0]==='install') {
  if (MODE==='error') { console.error('confidential-stderr-value'); process.exit(1); }
  fs.mkdirSync(dir,{recursive:true});
  if (MODE==='unexpected') delete config.theme;
  (config.packages ??= []).push(MODE==='unpinned' && args[1]==='${pin}' ? 'npm:pi-subagents' : args[1]);
  if (args[1]==='${pin}') {
    fs.mkdirSync(path.join(pkg,'bundle'),{recursive:true});
    fs.writeFileSync(path.join(pkg,'package.json'), JSON.stringify({name:'pi-subagents',version:'0.91.0',pi:{extensions:['./bundle/index.js']}}));
    fs.writeFileSync(path.join(pkg,'bundle/index.js'),'');
  }
  fs.writeFileSync(settings,JSON.stringify(config));
} else if(args.includes('--list-models')) {
  if (MODE==='login') process.exit(0);
  if (MODE==='race') { config.packages.pop(); fs.writeFileSync(settings,JSON.stringify(config)); }
  recheck('catalog');
  console.log('provider model context max-out thinking images');
  console.log('demo deep 100K 10K yes yes');
  if(MODE!=='missing') console.log('demo quick 100K 10K yes yes');
} else if(args.includes('rpc')) {
  if (!args.includes('--no-session') || !args.includes('--offline') || !args.includes('--no-approve') || process.cwd()!=='/') process.exit(9);
  const resources = {implement:'package',milestone:'package','skill:change-verification':'package','skill:milestone-handoff':'package'};
  if (MODE==='missing-portable-report') delete resources.implement;
  if (MODE==='wrong-portable-source') resources.implement='wrong-source';
  if (MODE==='project-prompt') resources.milestone='wrong-source';
  if (MODE==='extension-prompt') resources.implement='shadowed';
  if (MODE==='competing-package-skill') resources['skill:change-verification']='wrong-source';
  if (MODE==='private-portable-report') resources['skill:milestone-handoff']='/SENSITIVE-MARKER';
  const input = JSON.parse(process.env.PI_SETUP_PROBE_INPUT);
  const checkout = config.packages.find(p=>typeof p==='string' && path.isAbsolute(p));
  if (input.checkoutSource!==checkout || input.checkout!==checkout || input.entry!==path.join(pkg,'bundle/index.js')) process.exit(9);
  const localPlanner = fs.existsSync(path.join(dir,'agents/planner.md')) && MODE!=='ignore-user-planner';
  const plannerBase = localPlanner ? dir : checkout;
  console.log('private-runtime-noise');
  console.log('PI_SETUP_PROBE:'+JSON.stringify({
    tool:MODE!=='shadowed',
    active:MODE!=='inactive',command:MODE!=='no-command',resources,
    agents:{
      planner:{source:localPlanner ? 'user' : 'package',model:'demo/deep:high',thinking:'high',expectedPath:input.planner===path.join(plannerBase,'agents/planner.md') && MODE!=='wrong-planner-path'},
      scout:MODE==='missing-agent' ? null : {source:MODE==='project-agent'?'project':MODE==='competing-package'?'package':'builtin',model:MODE==='stale-agent'?'demo/old:low':'demo/quick:low',thinking:'low'}
    },
    model:MODE==='stale'?'demo/old':'demo/deep',thinking:'high',
    windows:{'demo/deep':100000,'demo/quick':80000}
  }));
  recheck('runtime');
} else process.exit(3);
`;

// Inject at the same rename boundary used by the recovery crash fixture.
const tierCommitInjection = `
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
const {MODE, FIXTURE_DIR:dir, HOME:home} = process.env;
const receipt = join(dir,'pi-setup/ownership.json');
const lock = join(dir,'pi-setup/lock');
const rename = fs.renameSync;
let published = false;
fs.renameSync = (source,dest) => {
  rename(source,dest);
  if (dest === receipt) {
    published = true;
    if (MODE === 'tier-commit-earlier-pi') {
      fs.mkdirSync(join(home,'earlier'));
      const pi = join(home,'earlier/pi');
      fs.copyFileSync(join(home,'tools/pi'),pi);
      fs.appendFileSync(pi,'\\n// earlier Pi\\n');
    }
    if (MODE === 'tier-commit-record') fs.appendFileSync(join(dir,'pi-setup/bootstrap.json'),'\\n');
  }
  // Let the tier transaction finish checking its outputs before editing them.
  if (published && source === lock) {
    published = false;
    if (MODE === 'tier-commit-settings') fs.appendFileSync(join(dir,'settings.json'),'\\n');
    if (MODE === 'tier-commit-models') fs.appendFileSync(join(dir,'models.json'),'\\n');
  }
};
syncBuiltinESMExports();
`;

function isolateEnv(t, values) {
  for (const [key,value] of Object.entries(values)) {
    const previous = process.env[key];
    t.after(()=>{
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
}

function fixture(t,folder='agent dir') {
  const home = mkdtempSync(join(tmpdir(),'pi setup '));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const bin = join(home,'tools');
  const dir = join(home,folder);
  const trace = join(home,'trace');
  const config = join(home,'custom tiers.json');
  mkdirSync(bin);
  writeFileSync(config,JSON.stringify({a:{model:'demo/deep',contextWindow:100000,roles:{high:['supervisor','planner']}},b:{model:'demo/quick',contextWindow:80000,roles:{low:['scout']}}}));
  const install = (name,source) => writeFileSync(join(bin,name),source,{mode:0o700});
  const tool = () => install('pi',fakePi);
  const calls = () => existsSync(trace) ? readFileSync(trace,'utf8').trim().split('\n').map(line=>JSON.parse(line)) : [];
  let cliPath = cli;
  const isolateCheckout = () => {
    const repo = join(home,'fixture checkout');
    for (const item of ['agents','bin','config','lib','prompts','skills','package.json','tiers.mjs']) {
      cpSync(join(checkout,item),join(repo,item),{recursive:true});
    }
    cliPath = join(repo,'bin/pi-setup.mjs');
    return repo;
  };
  const run = (args, mode='normal', path) => {
    const atCommit = mode.startsWith('tier-commit-');
    const preload = atCommit ? ['--import',`data:text/javascript;base64,${Buffer.from(tierCommitInjection).toString('base64')}`] : [];
    const r = spawnSync(process.execPath,[...preload,cliPath,...args,'--config',config,'--agent-dir',dir],{
      cwd:home,encoding:'utf8',timeout:12000,env:{HOME:home,PATH:path ?? (atCommit ? `${join(home,'earlier')}:${bin}` : bin),
        PATH_HELPER:path ? '1' : '',TRACE:trace,MODE:mode,FIXTURE_DIR:join(realpathSync.native(home),folder),
        PI_CODING_AGENT_DIR:join(home,'wrong target')}
    });
    assert.equal(r.error,undefined);
    const text = r.stdout+r.stderr;
    assert.doesNotMatch(text,/confidential-stderr-value|private-runtime-noise|SENSITIVE-MARKER/);
    assert(!existsSync(join(home,'wrong target')));
    return {text,status:r.status};
  };
  const settings = () => JSON.parse(readFileSync(join(dir,'settings.json')));
  const seed = data => {mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'settings.json'),JSON.stringify(data));};
  const stub = `#!${process.execPath}\nrequire('node:fs').appendFileSync(process.env.TRACE,JSON.stringify(process.argv.slice(2))+'\\n');`;
  install('git',stub);
  install('npm',stub+verifyPathHelper+`\nconst a=process.argv.slice(2),fs=require('node:fs'),p=require('node:path');
    if(!a.includes('--prefix')||!a.includes('@earendil-works/pi-coding-agent@1.12.0')||a.includes('-g')) process.exit(8);
    const b=p.join(a[a.indexOf('--prefix')+1],'node_modules/.bin');fs.mkdirSync(b,{recursive:true});fs.writeFileSync(p.join(b,'pi'),${JSON.stringify(fakePi)},{mode:0o700});`);
  return {home,dir,tool,run,calls,settings,seed,config,isolateCheckout};
}

const apply = ['bootstrap','--apply'];
const probe = ['doctor','--runtime'];

test('static plan and doctor do not invoke any tool, access login, or create a target', t => {
  const {home,dir,run,calls,tool} = fixture(t);
  const before = readdirSync(home);
  for(const args of [['bootstrap','--dry-run'],['doctor'],['bootstrap']]) {
    const r = run(args);
    assert.equal(r.status,1,r.text);
    assert.match(r.text,/1\.12\.0/);
    assert.match(r.text,/unverified/i);
  }
  assert.deepEqual(readdirSync(home),before);
  tool();
  assert.equal(run(['bootstrap','--dry-run']).status,1);
  assert.deepEqual(calls(),[]);
  assert(!existsSync(dir));
});

test('missing Pi: user-scoped install, pinned registration, login pause, resume, repeat with no reinstall', t => {
  const {dir,run,calls,settings} = fixture(t);
  const pending = run(apply,'login');
  assert.equal(pending.status,1,pending.text);
  assert.match(pending.text,/\/login/);
  assert.equal(settings().defaultModel,undefined);
  assert(!existsSync(join(dir,'models.json')));
  const ok = run(apply);
  assert.equal(ok.status,0,ok.text);
  assert.match(ok.text,/web.*optional|optional.*web/i);
  assert.match(ok.text,/user scope.*scout.*builtin/i);
  assert.match(ok.text,/PASS fresh user package.*\/implement.*\/milestone.*\/skill:change-verification.*\/skill:milestone-handoff/);
  assert.equal(settings().defaultModel,'deep');
  assert.equal(settings().subagents.agentOverrides.scout.model,'demo/quick');
  assert(!existsSync(join(dir,'agents/planner.md')));
  const receipt = readFileSync(join(dir,'pi-setup/ownership.json'));
  assert.equal(run(apply).status,0);
  assert.equal(run(['bootstrap','--dry-run']).status,0);
  assert.equal(run(['doctor']).status,0);
  assert.equal(run(probe).status,0);
  assert.deepEqual(readFileSync(join(dir,'pi-setup/ownership.json')),receipt);
  assert.equal(calls().filter(a=>a.includes('--prefix')).length,1);
  assert.deepEqual(calls().filter(a=>a[0]==='install' && !a.includes('--prefix')).map(a=>a[1]),[pin,checkout]);
});

for (const privateInstall of [false,true]) test(`bootstrap ${privateInstall ? 'installs private Pi' : 'reuses Pi'} through a symlink-parent PATH entry`, t => {
  const {home,dir,run,tool,calls} = fixture(t);
  if (!privateInstall) tool();
  const branch = join(home,'branch');
  const selected = join(branch,'tools');
  const fallback = join(home,'fallback');
  mkdirSync(join(branch,'nested'),{recursive:true});
  mkdirSync(fallback);
  renameSync(join(home,'tools'),selected);
  symlinkSync('branch/nested',join(home,'linked'));
  assert(!existsSync(join(home,'tools')));
  if (!privateInstall) {
    renameSync(join(selected,'pi'),join(selected,'pi.cjs'));
    symlinkSync('pi.cjs',join(selected,'pi'));
  }
  for (const name of (privateInstall ? ['npm','pi-setup-path-helper'] : ['pi','pi-setup-path-helper'])) {
    writeFileSync(join(fallback,name),`#!${process.execPath}\nprocess.exit(8);`,{mode:0o700});
  }
  writeFileSync(join(selected,'pi-setup-path-helper'),`#!${process.execPath}\nprocess.exit(process.cwd()==='/' ? 0 : 7);`,{mode:0o700});
  const path = `./linked/../tools:${fallback}`;
  const pending = run(apply,'login',path);
  assert.equal(pending.status,1,pending.text);
  assert.match(pending.text,/\/login/);
  const pi = privateInstall ? join(realpathSync.native(dir),'pi-setup/runtime/node_modules/.bin/pi') : join(realpathSync.native(selected),'pi');
  const target = realpathSync.native(dir);
  const command = `'${pi}' --agent-dir '${target}'`;
  assert(pending.text.split('\n').includes(command),pending.text);
  assert(pending.text.split('\n').includes(`${command} --offline --list-models`),pending.text);
  const resumed = run(apply,'normal',path);
  assert.equal(resumed.status,0,resumed.text);
  const receipts = ['pi-setup/ownership.json','pi-setup/bootstrap.json'].map(file=>join(dir,file));
  const verified = receipts.map(file=>readFileSync(file,'utf8'));
  for (const args of [probe,apply,['bootstrap','--dry-run']]) {
    const result = run(args,'normal',path);
    assert.equal(result.status,0,result.text);
    assert.deepEqual(receipts.map(file=>readFileSync(file,'utf8')),verified);
  }
  assert.equal(calls().filter(a=>a.includes('--prefix')).length,privateInstall ? 1 : 0);
  assert.deepEqual(calls().filter(a=>a[0]==='install' && !a.includes('--prefix')).map(a=>a[1]),[pin,checkout]);
});

test('supported Node and OS floor; newer unsupported platforms fail closed', () => {
  for (const platform of ['darwin','linux']) {
    for (const version of ['22.19.0','24.0.0']) validatePlatform(platform,version);
    assert.throws(() => validatePlatform(platform,'22.18.99'),/Node/);
  }
  assert.throws(() => validatePlatform('win32','24.0.0'),/platform/);
});

test('an existing tier conflict blocks even the dependency installer', t => {
  const {seed,run,calls,settings} = fixture(t);
  seed({defaultModel:'SENSITIVE-MARKER'});
  assert.equal(run(apply).status,2);
  assert.deepEqual(calls(),[]);
  assert.deepEqual(settings(),{defaultModel:'SENSITIVE-MARKER'});
});

test('existing compatible Pi reused, unrelated local settings and packages preserved', t => {
  const {tool,seed,run,settings,calls} = fixture(t);
  tool();
  const other = {source:'npm:another',skills:[]};
  seed({theme:'SENSITIVE-MARKER',packages:[other]});
  const r = run(apply);
  assert.equal(r.status,0,r.text);
  assert(!calls().some(a=>a.includes('--prefix')));
  assert.equal(settings().theme,'SENSITIVE-MARKER');
  assert.deepEqual(settings().packages,[other,pin,checkout]);
});

test('incompatible Pi is not replaced or used to install a package', t => {
  const {tool,run,dir,calls} = fixture(t);
  tool();
  const r = run(apply,'old');
  assert.equal(r.status,2,r.text);
  assert.match(r.text,/version|incompatible/i);
  assert(!existsSync(dir));
  assert(!calls().some(a=>a.includes('install')));
});

for (const packages of [[pin,pin],['npm:pi-subagents@0.80.0'],[{source:pin,extensions:[]}],[checkout,checkout]]) {
  test(`conflicting declaration blocks mutation: ${JSON.stringify(packages)}`, t => {
    const {tool,seed,run,settings,calls} = fixture(t);
    tool();seed({packages});
    assert.equal(run(apply).status,2);
    assert.deepEqual(settings().packages,packages);
    assert.deepEqual(calls(),[]);
  });
}

test('missing model does not mutate tiers; upstream error output stays private', t => {
  const {tool,run,dir} = fixture(t);
  tool();
  assert.equal(run(apply,'error').status,2);
  const r = run(apply,'missing');
  assert.equal(r.status,1,r.text);
  assert.match(r.text,/demo\/quick/);
  assert(!existsSync(join(dir,'models.json')));
});

test('a changed approval snapshot blocks registration', t => {
  const {dir,config,tool,seed,calls,home} = fixture(t);
  isolateEnv(t,{HOME:home,PATH:join(home,'tools')});
  tool();seed({theme:'green'});
  const params = {dir,tiers:JSON.parse(readFileSync(config))};
  const approved = plan(params);
  seed({theme:'new'});
  assert.throws(()=>prepare(params,approved),/changed|preview/i);
  assert.deepEqual(calls(),[]);
});

test('prepare rejects a newly shadowed tier role after preview', t => {
  const {dir,config,tool,calls,home} = fixture(t);
  isolateEnv(t,{HOME:home,PATH:join(home,'tools'),TRACE:join(home,'trace')});
  tool();
  const params = {dir,tiers:JSON.parse(readFileSync(config))};
  const approved = plan(params);
  mkdirSync(join(dir,'agents'),{recursive:true});
  writeFileSync(join(dir,'agents/local.md'),'---\nname: scout\n---\n');
  assert.throws(()=>prepare(params,approved),/user agent local\.md shadows a tier role/);
  assert.deepEqual(calls(),[]);
  assert.deepEqual(readdirSync(dir),['agents']);
});

test('a user-agent collision during version check blocks native mutation', t => {
  const {tool,run,dir,calls} = fixture(t);
  tool();
  const result = run(apply,'version-collision');
  assert.equal(result.status,2,result.text);
  assert.match(result.text,/user agent local\.md shadows a tier role/);
  assert.deepEqual(calls(),[['--version']]);
  assert.deepEqual(readdirSync(dir),['agents']);
});

test('a malformed tier role list is diagnosed before executable calls', t => {
  const {tool,run,config,dir,calls} = fixture(t);
  tool();
  writeFileSync(config,JSON.stringify({solo:{model:'demo/deep',contextWindow:100000,roles:{high:null}}}));
  const result = run(apply);
  assert.equal(result.status,2,result.text);
  assert.match(result.text,/solo\/high: expected a list of roles/);
  assert.deepEqual(calls(),[]);
  assert(!existsSync(dir));
});

for (const binary of ['pi','npm']) test(`replacing ${binary} after preview blocks execution`, t => {
  const {dir,config,tool,home} = fixture(t);
  isolateEnv(t,{HOME:home,PATH:join(home,'tools')});
  if (binary==='pi') tool();
  const params = {dir,tiers:JSON.parse(readFileSync(config))};
  const approved = plan(params);
  writeFileSync(join(home,'tools',binary),'#!/bin/sh\nexit 42\n');
  assert.throws(()=>prepare(params,approved),/changed|preview/i);
  assert(!existsSync(dir));
});

test('a new registration must use the requested exact version', t => {
  const {run,tool,calls} = fixture(t);
  tool();
  assert.equal(run(apply,'unpinned').status,2);
  assert.equal(calls().filter(a=>a[0]==='install').length,1);
});

test('changed package registration during model discovery blocks all tier writes', t => {
  const {tool,run,dir,settings} = fixture(t);
  tool();
  const result = run(apply,'race');
  assert.equal(result.status,2,result.text);
  assert.equal(settings().defaultModel,undefined);
  for(const path of ['agents/planner.md','models.json','pi-setup/ownership.json']) assert(!existsSync(join(dir,path)));
});

test('unexpected installer edits stop before the next operation', t => {
  const {tool,run,seed,calls} = fixture(t);
  tool();seed({theme:'blue'});
  const result = run(apply,'unexpected');
  assert.equal(result.status,2,result.text);
  const backup = result.text.match(/Package settings backup: (.+)/)?.[1];
  assert(backup);
  assert.equal(readFileSync(join(backup,'settings.json'),'utf8'),JSON.stringify({theme:'blue'}));
  assert.equal(calls().filter(a=>a[0]==='install').length,1);
});

for (const source of [pin,checkout]) test(`deleted managed package requires manual resolution: ${source}`, t => {
  const {tool,run,calls,settings,seed} = fixture(t);
  tool();assert.equal(run(apply).status,0);
  const current = settings();
  current.packages = current.packages.filter(p=>p!==source);
  seed(current);
  const before = calls();
  assert.equal(run(apply).status,2);
  assert.deepEqual(calls(),before);
  assert.deepEqual(settings(),current);
});

test('unowned existing registration stays unowned', t => {
  const {tool,run,settings,seed} = fixture(t);
  tool();seed({packages:[checkout]});
  assert.equal(run(apply).status,0);
  seed({...settings(),packages:[pin]});
  assert.equal(run(['doctor']).status,1);
});

test('failed initial verification leaves resumable pending status, not a verified bootstrap', t => {
  const {tool,run} = fixture(t);
  tool();assert.equal(run(apply,'inactive').status,2);
  assert.equal(run(['bootstrap','--dry-run']).status,1);
  assert.equal(run(apply).status,0);
  assert.equal(run(['doctor']).status,0);
});

for (const [mode,status] of [['inactive',2],['login',1]]) test(`failed ${mode} re-verification invalidates only approved bootstrap`, t => {
  const {tool,run} = fixture(t);
  tool();assert.equal(run(apply).status,0);
  assert.equal(run(probe,mode).status,status);
  assert.equal(run(['doctor']).status,0);
  assert.equal(run(apply,mode).status,status);
  assert.equal(run(['bootstrap','--dry-run']).status,1);
  assert.equal(run(apply).status,0);
  assert.equal(run(['doctor']).status,0);
});

test('a user-agent collision during initial runtime verification blocks recording success', t => {
  const {tool,run,dir} = fixture(t);
  tool();
  const failed = run(apply,'runtime-collision');
  assert.equal(failed.status,2,failed.text);
  assert.match(failed.text,/user agent local\.md shadows a tier role/);
  assert.doesNotMatch(failed.text,/PASS fresh runtime/);
  const record = JSON.parse(readFileSync(join(dir,'pi-setup/bootstrap.json'),'utf8'));
  assert.equal(record.verified,null);
  assert(existsSync(join(dir,'pi-setup/ownership.json')));
});

for (const mode of ['catalog-collision','runtime-collision']) test(`a ${mode} invalidates prior verification only on approved recheck`, t => {
  const {tool,run,dir} = fixture(t);
  const collision = join(dir,'agents/nested/local.md');
  tool();
  assert.equal(run(apply).status,0);
  for (const [args,pending] of [[probe,0],[apply,1]]) {
    const failed = run(args,mode);
    assert.equal(failed.status,2,failed.text);
    assert.match(failed.text,/user agent local\.md shadows a tier role/);
    assert.equal(run(['doctor']).status,2);
    rmSync(collision);
    const preview = run(['bootstrap','--dry-run']);
    assert.equal(preview.status,pending,preview.text);
  }
});

for (const stage of ['catalog','runtime']) {
  test(`agents/planner.md collision during ${stage} invalidates verified bootstrap but not doctor`, t => {
    const {tool,run,dir} = fixture(t);
    tool();
    assert.equal(run(apply).status,0);
    const collision = join(dir,'agents/planner.md');
    assert(!existsSync(collision));
    const record = join(dir,'pi-setup/bootstrap.json');
    const original = readFileSync(record,'utf8');
    const userFiles = ['settings.json','models.json','pi-setup/ownership.json'];
    const snapshots = userFiles.map(file=>readFileSync(join(dir,file),'utf8'));
    assert.match(JSON.parse(original).verified,/^[0-9a-f]{64}$/);
    for (const [args,pending] of [[probe,0],[apply,1]]) {
      const failed = run(args,`${stage}-planner-collision`);
      assert.equal(failed.status,2,failed.text);
      assert.doesNotMatch(failed.text,/PASS fresh runtime/);
      assert.equal(readFileSync(collision,'utf8'),'---\nname: scout\n---\n');
      assert.deepEqual(userFiles.map(file=>readFileSync(join(dir,file),'utf8')),snapshots);
      const state = readFileSync(record,'utf8');
      if (pending) assert.deepEqual(JSON.parse(state),{...JSON.parse(original),verified:null});
      else assert.equal(state,original);
      rmSync(collision);
      const preview = run(['bootstrap','--dry-run']);
      assert.equal(preview.status,pending,preview.text);
    }
  });

  test(`approved ${stage} recheck preserves a concurrent bootstrap record edit`, t => {
    const {tool,run,dir} = fixture(t);
    tool();
    assert.equal(run(apply).status,0);
    const record = join(dir,'pi-setup/bootstrap.json');
    const original = readFileSync(record,'utf8');
    mkdirSync(join(dir,'agents'),{recursive:true});
    writeFileSync(join(dir,'agents/planner.md'),readFileSync(join(checkout,'agents/planner.md')));
    assert.equal(run(['bootstrap','--dry-run']).status,1);
    const result = run(apply,`${stage}-planner-collision-with-record-edit`);
    assert.equal(result.status,2,result.text);
    assert.equal(readFileSync(record,'utf8'),original+'\n');
  });
}

for (const scenario of ['earlier-pi','record','settings','models']) test(`bootstrap rejects ${scenario} drift at the tier commit boundary`, t => {
  const {home,dir,tool,run,calls,seed,settings} = fixture(t);
  tool();
  seed({defaultModel:'deep',theme:'SENSITIVE-MARKER'});
  assert.equal(run(apply).status,0);
  const ownership = join(dir,'pi-setup/ownership.json');
  const record = join(dir,'pi-setup/bootstrap.json');
  const models = join(dir,'models.json');
  const beforeOwnership = readFileSync(ownership,'utf8');
  const beforeRecord = readFileSync(record,'utf8');
  const beforeModels = readFileSync(models,'utf8');
  assert.match(JSON.parse(beforeRecord).verified,/^[0-9a-f]{64}$/);
  // This initially matching setting stayed unowned; its deletion allows a
  // second commit, with new settings and ownership but unchanged models.
  const pendingSettings = settings();
  delete pendingSettings.defaultModel;
  seed(pendingSettings);
  const from = calls().length;
  const failed = run(apply,`tier-commit-${scenario}`);
  assert.equal(failed.status,2,failed.text);
  assert.match(failed.text,/changed; inspect the target and preview again/);
  assert.doesNotMatch(failed.text,/PASS fresh runtime/);
  const attempt = calls().slice(from);
  assert.equal(attempt.length,2);
  assert.deepEqual(attempt[0],['--version']);
  assert(attempt[1].includes('--list-models'));
  assert.notEqual(readFileSync(ownership,'utf8'),beforeOwnership);
  assert.equal(settings().defaultModel,'deep');
  if (scenario==='earlier-pi') assert.match(readFileSync(join(home,'earlier/pi'),'utf8'),/\/\/ earlier Pi/);
  assert.equal(readFileSync(models,'utf8'),beforeModels+(scenario==='models'?'\n':''));
  if (scenario==='settings') assert.match(readFileSync(join(dir,'settings.json'),'utf8'),/\n\n$/);
  if (scenario==='record') assert.equal(readFileSync(record,'utf8'),beforeRecord+'\n');
  else assert.deepEqual(JSON.parse(readFileSync(record,'utf8')),{...JSON.parse(beforeRecord),verified:null});
  for (const name of ['lock','pending.json']) assert(!existsSync(join(dir,'pi-setup',name)));
  assert.equal(run(['bootstrap','--dry-run']).status,1);
  const resumed = run(apply);
  assert.equal(resumed.status,0,resumed.text);
  const files = [ownership,record,models,join(dir,'settings.json')];
  const snapshot = files.map(file=>readFileSync(file,'utf8'));
  assert.equal(run(apply).status,0);
  assert.equal(run(['bootstrap','--dry-run']).status,0);
  assert.deepEqual(files.map(file=>readFileSync(file,'utf8')),snapshot);
});

for (const [mode,status] of [['catalog-planner-collision',2],['runtime-planner-collision',2],['login',1]]) {
  test(`approved ${mode} clears an earlier verification while the fingerprint is already pending`, t => {
    const {tool,run,dir} = fixture(t);
    tool();
    assert.equal(run(apply).status,0);
    const local = join(dir,'agents/planner.md');
    const record = join(dir,'pi-setup/bootstrap.json');
    const original = readFileSync(record,'utf8');
    const template = readFileSync(join(checkout,'agents/planner.md'));
    assert.match(JSON.parse(original).verified,/^[0-9a-f]{64}$/);
    mkdirSync(join(dir,'agents'),{recursive:true});
    for (const [args,pending] of [[probe,0],[apply,1]]) {
      writeFileSync(local,template);
      assert.equal(run(['bootstrap','--dry-run']).status,1);
      const result = run(args,mode);
      assert.equal(result.status,status,result.text);
      assert.doesNotMatch(result.text,/PASS fresh runtime/);
      if (status===2) assert.equal(readFileSync(local,'utf8'),'---\nname: scout\n---\n');
      else assert.deepEqual(readFileSync(local),template);
      if (!pending) assert.equal(readFileSync(record,'utf8'),original);
      rmSync(local);
      const preview = run(['bootstrap','--dry-run']);
      assert.equal(preview.status,pending,preview.text);
      if (pending) assert.deepEqual(JSON.parse(readFileSync(record,'utf8')),{...JSON.parse(original),verified:null});
    }
    assert.equal(run(apply).status,0);
    assert.equal(run(['bootstrap','--dry-run']).status,0);
  });
}

test('a modified extension requires re-verification even when the declared version matches', t => {
  const {tool,run,dir} = fixture(t);
  tool();assert.equal(run(apply).status,0);
  writeFileSync(join(dir,'npm/node_modules/pi-subagents/bundle/index.js'),'// updated');
  assert.equal(run(['doctor']).status,1);
  assert.equal(run(apply).status,0);
  assert.equal(run(['doctor']).status,0);
});

test('login guidance safely quotes executable and explicit target for both commands', t => {
  const {run} = fixture(t,"a b'$(example)`test`");
  const result = run(apply,'login');
  assert.equal(result.status,1,result.text);
  const commands = result.text.split('\n').filter(line=>line.includes('--agent-dir'));
  assert.equal(commands.length,2);
  for (const line of commands) assert(line.includes("a b'\\''$(example)`test`"),line);
});

test('standalone tier planning ignores malformed unrelated package manifests', t => {
  const {home,dir,config,seed} = fixture(t);
  writeFileSync(join(home,'package.json'),'{');
  seed({packages:['..']});
  const planned = syncTiers({dir,tiers:JSON.parse(readFileSync(config)),dryRun:true});
  assert(planned.files.includes('agents/planner.md'));
});

for(const mode of ['shadowed','inactive','stale','no-command','missing-agent','project-agent','competing-package','stale-agent']) {
  test(`runtime diagnosis rejects ${mode} even when settings match`, t => {
    const {tool,run} = fixture(t);
    tool();
    assert.equal(run(apply).status,0);
    const r = run(probe,mode);
    assert.equal(r.status,2,r.text);
    assert.match(r.text,/subagent|model|runtime/i);
  });
}

for (const [label,files,command,count] of [
  ['identical prompt copy',{'prompts/implement.md':readFileSync(join(checkout,'prompts/implement.md'))},'implement',1],
  ['modified prompt',{'prompts/milestone.md':'SENSITIVE-MARKER'},'milestone',1],
  ['nested skills sharing a declared name',{
    'skills/SENSITIVE-MARKER/first/SKILL.md':'---\nname: change-verification\ndescription: Synthetic\n---\n',
    'skills/second/SKILL.md':'---\nname: "change-verification" # same name\ndescription: Synthetic\n---\n'
  },'skill:change-verification',2],
  ['home Agent Skills directory',{'../.agents/skills/milestone-handoff/SKILL.md':'---\ndescription: Synthetic\n---\n'},'skill:milestone-handoff',1],
  ['standalone Markdown skill',{'skills/local.md':'---\nname: milestone-handoff\ndescription: Synthetic\n---\n'},'skill:milestone-handoff',1]
]) test(`portable migration preserves ${label} and blocks before any Pi call, including with --adopt`, t => {
  const {dir,tool,run,calls,seed} = fixture(t);
  tool();
  seed({theme:'dark'});
  const before = readFileSync(join(dir,'settings.json'),'utf8');
  for (const [name,body] of Object.entries(files)) {
    const path = join(dir,name);
    mkdirSync(resolve(path,'..'),{recursive:true});
    writeFileSync(path,body);
  }
  for (const args of [['bootstrap','--dry-run','--adopt'],[...apply,'--adopt'],probe]) {
    const result = run(args);
    assert.equal(result.status,2,result.text);
    assert(result.text.includes(`/${command}`),result.text);
    if (count>1) assert.match(result.text,/2 conventional user definitions/);
    assert.match(result.text,/resolve.*manually/i);
  }
  assert.deepEqual(calls(),[]);
  assert.equal(readFileSync(join(dir,'settings.json'),'utf8'),before);
  for (const [path,body] of Object.entries(files)) assert.deepEqual(readFileSync(join(dir,path)),Buffer.from(body));
  assert(!existsSync(join(dir,'pi-setup')));
});

test('an ambiguously named user skill blocks portable migration without exporting its name or contents', t => {
  const {dir,run,calls} = fixture(t);
  mkdirSync(join(dir,'skills/SENSITIVE-MARKER'),{recursive:true});
  writeFileSync(join(dir,'skills/SENSITIVE-MARKER/SKILL.md'),'---\nname: >-\n  change-verification\ndescription: Synthetic\n---\n');
  const failed = run(apply);
  assert.equal(failed.status,2,failed.text);
  assert.match(failed.text,/ambiguous.*user skill/i);
  assert.deepEqual(calls(),[]);
  assert(!existsSync(join(dir,'pi-setup')));
});

for (const [mode,command] of [
  ['missing-portable-report','implement'],['wrong-portable-source','implement'],['extension-prompt','implement'],
  ['competing-package-skill','skill:change-verification'],['project-prompt','milestone'],['private-portable-report','skill:milestone-handoff']
]) test(`portable runtime rejects ${mode} without claiming successful verification`, t => {
  const {tool,run,dir} = fixture(t);
  tool();
  assert.equal(run(apply).status,0);
  const file = join(dir,'pi-setup/bootstrap.json');
  const verified = readFileSync(file,'utf8');
  const failed = run(probe,mode);
  assert.equal(failed.status,2,failed.text);
  assert(failed.text.includes(`/${command}`),failed.text);
  assert.doesNotMatch(failed.text,/PASS fresh user package/);
  assert.equal(readFileSync(file,'utf8'),verified);
  assert.equal(run(apply,mode).status,2);
  assert.equal(JSON.parse(readFileSync(file)).verified,null);
});

test('bootstrap approval and verification follow portable files without affecting tier ownership', t => {
  const {dir,tool,run,isolateCheckout} = fixture(t);
  const repo = isolateCheckout();
  tool();
  assert.equal(run(apply).status,0);
  const ownership = readFileSync(join(dir,'pi-setup/ownership.json'),'utf8');
  const record = join(dir,'pi-setup/bootstrap.json');
  let verified = JSON.parse(readFileSync(record)).verified;
  for (const path of ['prompts/milestone.md','skills/change-verification/SKILL.md','agents/planner.md','package.json']) {
    const file = join(repo,path);
    writeFileSync(file,readFileSync(file,'utf8')+'\n');
    assert.equal(run(['bootstrap','--dry-run']).status,1,path);
    assert.equal(run(apply).status,0,path);
    const next = JSON.parse(readFileSync(record)).verified;
    assert.notEqual(next,verified,path);
    verified = next;
  }
  for (const stage of ['catalog','runtime']) {
    const failed = run(apply,stage+'-portable-drift');
    assert.equal(failed.status,2,failed.text);
    assert.match(failed.text,/changed.*preview/i);
    assert.equal(JSON.parse(readFileSync(record)).verified,null);
    assert.equal(run(['bootstrap','--dry-run']).status,1);
    assert.equal(run(apply).status,0);
  }
  assert.equal(readFileSync(join(dir,'pi-setup/ownership.json'),'utf8'),ownership);
});

for (const stage of ['catalog','runtime']) test(`a portable user conflict during ${stage} prevents verified bootstrap`, t => {
  const {dir,tool,run} = fixture(t);
  tool();
  assert.equal(run(apply).status,0);
  const failed = run(apply,stage+'-prompt-collision');
  assert.equal(failed.status,2,failed.text);
  assert.match(failed.text,/Conflict.*\/implement/);
  assert.equal(readFileSync(join(dir,'prompts/implement.md'),'utf8'),'SENSITIVE-MARKER');
  assert.equal(JSON.parse(readFileSync(join(dir,'pi-setup/bootstrap.json'))).verified,null);
});

test('approved adoption claims matching tier leaves, not an existing package or user Planner', t => {
  const {dir,tool,run,seed} = fixture(t);
  tool();
  seed({defaultModel:'deep',packages:[checkout]});
  const planner = join(dir,'agents/planner.md');
  const original = readFileSync(join(checkout,'agents/planner.md'));
  mkdirSync(join(dir,'agents'));
  writeFileSync(planner,original);
  const ownership = () => JSON.parse(readFileSync(join(dir,'pi-setup/ownership.json')));
  const leaf = JSON.stringify(['settings.json','defaultModel']);
  const normal = run(apply);
  assert.equal(normal.status,0,normal.text);
  assert.match(normal.text,/User Planner shadows package Planner; preserved/);
  assert.match(normal.text,/planner \(user\)/);
  assert(!Object.hasOwn(ownership().leaves,leaf));
  const preview = run(['bootstrap','--dry-run','--adopt']);
  assert.equal(preview.status,1,preview.text);
  assert(!Object.hasOwn(ownership().leaves,leaf));
  const adopted = run([...apply,'--adopt']);
  assert.equal(adopted.status,0,adopted.text);
  assert(Object.hasOwn(ownership().leaves,leaf));
  assert.deepEqual(readFileSync(planner),original);
  assert(!Object.hasOwn(JSON.parse(readFileSync(join(dir,'pi-setup/bootstrap.json'))).managed,'checkout'));
  for (const mode of ['ignore-user-planner','wrong-planner-path']) {
    const wrong = run(probe,mode);
    assert.equal(wrong.status,2,wrong.text);
    assert.match(wrong.text,/Unexpected runtime Planner origin/);
  }
});

test('a missing reviewed package file blocks bootstrap before writing', t => {
  const {tool,dir,isolateCheckout,run,calls} = fixture(t);
  tool();
  const repo = isolateCheckout();
  rmSync(join(repo,'skills/milestone-handoff/SKILL.md'));
  const result = run(apply);
  assert.equal(result.status,2,result.text);
  assert.match(result.text,/Missing or unsafe portable package file: skills\/milestone-handoff\/SKILL\.md/);
  assert.deepEqual(calls(),[]);
  assert(!existsSync(dir));
});
