import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,relative} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pins} from '../lib/bootstrap.mjs';
import {onPath} from '../lib/runtime.mjs';

const source = realpathSync.native(join(import.meta.dirname,'..'));
const git = realpathSync.native(onPath('git'));
const node = realpathSync.native(process.execPath);
const unavailable = 'Launch recipe unavailable; check the inputs and supported setup locally.\n';
const pending = 'Bootstrap pending; no launch recipe printed.\n';
const disclaimer = 'Static snapshot only; no launch or trust decision. Verify runtime, project and paths before manual use.\n';
const quote = path => `'${path.replaceAll("'", "'\\''")}'`;

function fixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(),'pi-launch-')));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const home = join(root,'home');
  const checkout = join(root,"setup's source");
  const project = join(root,"project's $(echo literal) `echo literal` ;$VAR");
  const dir = join(root,"agent's profile");
  const tools = join(root,'tools');
  const trace = join(root,'executed');
  const otherProfile = join(root,'unused-profile');
  for (const path of [home,project,dir,tools]) mkdirSync(path);
  for (const name of ['agents','bin','config','extensions','lib','prompts','skills','workflows','package.json','model-tiers.json','tiers.mjs']) {
    cpSync(join(source,name),join(checkout,name),{recursive:true});
  }
  symlinkSync(node,join(tools,'node'));
  symlinkSync(git,join(tools,'git'));
  const sentinel = '#!/bin/sh\nprintf "unexpected tool\\n" >> "$TRACE"\nexit 99\n';
  writeFileSync(join(tools,'npm'),sentinel,{mode:0o700});
  const env = {HOME:home,PATH:tools,TRACE:trace,LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',PI_CODING_AGENT_DIR:otherProfile};
  function spawn(program,args,{cwd=root,env:extra={}}={}) {
    const {error,status,stdout,stderr} = spawnSync(program,args,{cwd,env:{...env,...extra},encoding:'utf8',timeout:12000});
    assert.equal(error,undefined);
    return {status,stdout,stderr};
  }
  const runGit = (args,options={}) => {
    const result = spawn(git,args,{cwd:project,...options});
    assert.equal(result.status,0,result.stderr);
    return result.stdout;
  };
  runGit(['init','-q']);
  const args = ['launch-recipe','--project',project,'--agent-dir',dir];
  const cli = (argsForCli=args,options={}) => spawn(node,[join(checkout,'bin/pi-setup.mjs'),...argsForCli],options);
  const extension = join(checkout,'extensions/implementation.ts');
  const receipt = join(dir,'pi-setup/bootstrap.json');
  const packages = [checkout,`npm:${pins.subagents.package}@${pins.subagents.version}`];

  function installPi(layout,version=pins.pi.version) {
    const runtime = layout === 'private' ? join(dir,'pi-setup/runtime') : join(root,`${layout}'s runtime`);
    const modules = join(runtime,layout==='global' ? 'lib/node_modules' : 'node_modules');
    const pkg = join(modules,pins.pi.package);
    const entry = join(pkg,'dist/bundle/cli.js');
    const bin = layout === 'global' ? join(runtime,'bin') : join(modules,'.bin');
    const pi = join(bin,'pi');
    mkdirSync(dirname(entry),{recursive:true});
    mkdirSync(bin,{recursive:true});
    writeFileSync(entry,`#!/usr/bin/env node
require('node:fs').writeFileSync(process.env.TRACE,JSON.stringify({argv:process.argv.slice(2),cwd:process.cwd()}));\n`,{mode:0o700});
    writeFileSync(join(pkg,'package.json'),JSON.stringify({name:pins.pi.package,version,bin:{pi:'dist/bundle/cli.js'}}));
    symlinkSync(layout === 'global' ? entry : relative(bin,entry),pi);
    if (layout !== 'private') env.PATH = `${bin}:${tools}`;
    return {pi,bin,entry,pkg};
  }

  function seedPackages() {
    const pkg = join(dir,'npm/node_modules',pins.subagents.package);
    mkdirSync(join(pkg,'bundle'),{recursive:true});
    writeFileSync(join(pkg,'bundle/index.js'),'// synthetic extension\n');
    writeFileSync(join(pkg,'package.json'),JSON.stringify({name:pins.subagents.package,version:pins.subagents.version,pi:{extensions:['bundle/index.js']}}));
    writeFileSync(join(dir,'settings.json'),JSON.stringify({packages}));
  }

  // Create the real bootstrap fingerprint in a separate disposable process.
  // The fixture supplies metadata, not a synthetic version of the algorithm.
  function verify() {
    const url = file => JSON.stringify(pathToFileURL(join(checkout,file)).href);
    const result = spawn(node,['--input-type=module','--eval',`
      import {readFileSync} from 'node:fs';
      import {plan} from ${url('lib/bootstrap.mjs')};
      import {syncTiers} from ${url('tiers.mjs')};
      const dir = process.argv[1];
      const tiers = JSON.parse(readFileSync(new URL(${url('model-tiers.json')})));
      const catalog = new Set(Object.values(tiers).map(({model}) => model));
      syncTiers({dir,tiers,catalog,apply:true});
      const {guard} = plan({dir,tiers});
      guard.verified();
    `,dir]);
    assert.equal(result.status,0,result.stderr);
  }
  const recipe = pi => `([ -t 0 ] && [ -t 1 ] && cd -P ${quote(project)} && [ "$PWD" = ${quote(project)} ] && ${quote(pi)} --agent-dir ${quote(dir)} -e ${quote(extension)})\n`;
  return {root,home,checkout,project,dir,tools,trace,otherProfile,env,args,extension,receipt,cli,spawn,runGit,installPi,seedPackages,verify,recipe,sentinel};
}

function rejected(result) {
  assert.deepEqual(result,{status:2,stdout:'',stderr:unavailable});
}

for (const layout of ['private','staged','global']) test(`launch-recipe prints exactly one line for verified ${layout} npm Pi without touching state`, t => {
  const f = fixture(t);
  const {pi} = f.installPi(layout);
  f.seedPackages();
  f.verify();
  // An unborn Git root may have untracked files; neither status nor evidence
  // needs to be interpreted before printing its launch recipe.
  writeFileSync(join(f.project,'untracked'),'dirty\n');
  const state = join(f.dir,'pi-setup/implementation',createHash('sha256').update(f.project).digest('hex'));
  mkdirSync(state,{recursive:true});
  writeFileSync(join(state,'active'),'synthetic retained claim');
  symlinkSync(join(f.root,'must not be read'),join(state,'private milestone data'));
  symlinkSync(join(f.root,'must not be read'),join(f.dir,'auth.json'));
  const before = readdirSync(f.root,{recursive:true}).sort();
  const record = readFileSync(f.receipt);
  assert.deepEqual(f.cli(),{status:0,stdout:f.recipe(pi),stderr:disclaimer});
  assert.deepEqual(readdirSync(f.root,{recursive:true}).sort(),before);
  assert.deepEqual(readFileSync(f.receipt),record);
  assert(!existsSync(f.trace));
  assert(!existsSync(f.otherProfile));
});

test('launch-recipe shell line requires both terminals, enters the physical project, and passes literal argv', t => {
  const f = fixture(t);
  f.seedPackages();
  const {pi} = f.installPi('staged');
  const notDirectory = join(f.root,'not a directory');
  writeFileSync(notDirectory,'');
  f.env.PATH = `${notDirectory}:${join(f.root,'absent bin')}:${f.env.PATH}`;
  f.verify();
  const line = f.recipe(pi);
  assert.deepEqual(f.cli(),{status:0,stdout:line,stderr:disclaimer});
  const shell = text => f.spawn('/bin/sh',['-c',text],{env:{CDPATH:f.home}});
  for (const text of [line,line.replace('[ -t 0 ]','true'),line.replace('[ -t 1 ]','true')]) {
    assert.equal(shell(text).status,1);
    assert(!existsSync(f.trace));
  }
  // Substitute the two terminal tests only, keeping selection, quoting,
  // physical cd and argv execution in the real POSIX shell.
  const simulatedTerminal = line.replace('[ -t 0 ] && [ -t 1 ]','true');
  assert.deepEqual(shell(simulatedTerminal),{status:0,stdout:'',stderr:''});
  assert.deepEqual(JSON.parse(readFileSync(f.trace)),{cwd:f.project,argv:['--agent-dir',f.dir,'-e',f.extension]});
  rmSync(f.trace);
  const moved = join(f.root,'moved project');
  renameSync(f.project,moved);
  assert.notEqual(shell(simulatedTerminal).status,0);
  assert(!existsSync(f.trace));
  symlinkSync(moved,f.project);
  assert.equal(shell(simulatedTerminal).status,1);
  assert(!existsSync(f.trace));
});

test('launch-recipe distinguishes pending bootstrap and selection drift from incompatible Pi', t => {
  const f = fixture(t);
  const notReady = {status:1,stdout:'',stderr:pending};
  assert.deepEqual(f.cli(),notReady);
  const {pi} = f.installPi('private');
  assert.deepEqual(f.cli(),notReady);
  f.seedPackages();
  assert.deepEqual(f.cli(),notReady);
  f.verify();
  assert.equal(f.cli().stdout,f.recipe(pi));
  const stage = f.installPi('staged');
  assert.deepEqual(f.cli(),notReady);
  f.verify();
  assert.equal(f.cli().stdout,f.recipe(stage.pi));
  writeFileSync(join(stage.pkg,'package.json'),JSON.stringify({name:pins.pi.package,version:'0.0.0',bin:{pi:'dist/bundle/cli.js'}}));
  rejected(f.cli());
  rmSync(stage.pi);
  writeFileSync(stage.pi,f.sentinel,{mode:0o700});
  rejected(f.cli());
  assert(!existsSync(f.trace));
});

test('launch-recipe refuses the reviewed upgrade source even with a matching bootstrap fingerprint', t => {
  const f = fixture(t);
  const old = JSON.parse(readFileSync(join(f.checkout,'config/upgrades.json'))).from.pi;
  writeFileSync(join(f.checkout,'config/dependencies.json'),JSON.stringify({...pins,pi:{...pins.pi,version:old}}));
  f.installPi('private',old);
  f.seedPackages();
  f.verify();
  rejected(f.cli());
  assert(!existsSync(f.trace));
});

test('launch-recipe does not disclose malformed arguments and requires the command first', t => {
  const f = fixture(t);
  const marker = 'secret\x1b[4mvariant';
  const valid = f.args.slice(1);
  for (const args of [[],['--project'],['--project',marker],['--auto-approve',marker],
    [...valid,'--project',marker],[...valid,'--agent-dir',marker],[...valid,'--config',marker],
    [...valid,'--'],[...valid,'--help'],[...valid,marker],...['--runtime','--apply','--adopt','--dry-run','--check'].map(flag=>[...valid,flag])]) {
    rejected(f.cli(['launch-recipe',...args]));
  }
  for (const args of [['--help',...f.args],['--',...f.args],[...valid,'launch-recipe'],['--'+marker,...f.args]]) rejected(f.cli(args));
  assert.match(f.cli(['launch-recipe','--help']).stdout,/^node bin\/pi-setup\.mjs launch-recipe --project ABS --agent-dir ABS\n$/);
  assert.equal(f.cli(['--help']).status,0);
  assert(!existsSync(f.trace));
});

test('launch-recipe rejects unsafe directories, extension paths and Git metadata', t => {
  const f = fixture(t);
  f.seedPackages();
  f.installPi('private');
  f.verify();
  const at = (project,dir=f.dir) => f.cli(['launch-recipe','--project',project,'--agent-dir',dir]);
  const aliased = join(f.root,'symlink');
  symlinkSync(f.project,aliased);
  const nested = join(f.project,'nested');
  mkdirSync(nested);
  for (const project of ['relative',aliased,nested,f.root,f.dir,f.checkout,`${nested}/..`,`${f.project}/`,`${f.root}//missing`]) rejected(at(project));
  for (const dir of ['relative',join(f.root,'missing'),f.project,f.root,nested,f.checkout]) rejected(at(f.project,dir));
  for (const control of ['\x1b','\n','\x7f','\u0085','\u2028','\u202e','\u200d','\ufe0f']) {
    const dir = join(f.root,`private${control}name`);
    mkdirSync(dir);
    rejected(at(f.project,dir));
  }
  const metadata = join(f.project,'.git');
  const realMetadata = join(f.root,'moved git');
  renameSync(metadata,realMetadata);
  writeFileSync(metadata,`gitdir: ${realMetadata}\n`);
  rejected(f.cli());
  rmSync(metadata);
  renameSync(realMetadata,metadata);
  f.runGit(['config','remote.origin.promisor','true']);
  rejected(f.cli());
  f.runGit(['config','--unset','remote.origin.promisor']);
  rejected(f.cli(f.args,{env:{GIT_DIR:metadata}}));
  const original = join(f.root,'known nonempty extension');
  renameSync(f.extension,original);
  rejected(f.cli());
  symlinkSync(original,f.extension);
  rejected(f.cli());
  rmSync(f.extension);
  writeFileSync(f.extension,'');
  rejected(f.cli());
  assert(!existsSync(f.trace));
});

test('launch-recipe rejects project-local or mismatched tools before invoking Git', t => {
  const f = fixture(t);
  f.seedPackages();
  f.installPi('private');
  f.verify();
  // Catch any attempted Git execution, independently of the tool that fails.
  rmSync(join(f.tools,'git'));
  writeFileSync(join(f.tools,'git'),f.sentinel,{mode:0o700});
  const projectBin = join(f.project,'bin');
  mkdirSync(projectBin);
  const alias = join(f.root,'bin alias');
  symlinkSync(projectBin,alias);
  for (const PATH of [`:${f.tools}`,`${f.tools}:`,`${f.tools}:relative`,`/dev/fd:${f.tools}`,`${f.tools}:${projectBin}`,`${f.tools}:${alias}`]) {
    rejected(f.cli(f.args,{env:{PATH}}));
  }
  const alternate = join(f.root,'earlier bin');
  mkdirSync(alternate);
  const PATH = `${alternate}:${f.tools}`;
  for (const [name,target] of [['node',node],['git',git],['pi',f.sentinel]]) {
    const inside = join(projectBin,name);
    if (name === 'pi') writeFileSync(inside,target,{mode:0o700});
    else symlinkSync(target,inside);
    symlinkSync(inside,join(alternate,name));
    rejected(f.cli(f.args,{env:{PATH}}));
    rmSync(join(alternate,name));
  }
  writeFileSync(join(alternate,'node'),f.sentinel,{mode:0o700});
  rejected(f.cli(f.args,{env:{PATH}}));
  assert(!existsSync(f.trace));
});

if (process.platform === 'linux') for (const via of ['a PATH directory','an earlier Git link']) test(`launch-recipe rejects Linux /proc/self/cwd through ${via} before executing Git`, t => {
  const f = fixture(t);
  f.seedPackages();
  f.installPi('private');
  f.verify();
  const name = 'project-only-bin';
  const bin = join(f.project,name);
  mkdirSync(bin);
  writeFileSync(join(bin,'git'),f.sentinel,{mode:0o700});
  assert(!existsSync(join(f.root,name,'git')));
  let earlier = `/proc/self/cwd/${name}`;
  if (via === 'an earlier Git link') {
    earlier = join(f.root,'earlier bin');
    mkdirSync(earlier);
    symlinkSync('/proc/self/cwd',join(f.root,'process cwd'));
    symlinkSync(`../process cwd/${name}/git`,join(earlier,'git'));
  }
  const result = f.cli(f.args,{env:{PATH:`${earlier}:${f.tools}`}});
  assert(!existsSync(f.trace),'project Git sentinel ran after the child changed directories');
  rejected(result);
});

for (const name of ['git','node','pi']) {
  for (const alias of ['missing tool','/dev/fd/99','/proc/self/cwd/project-only-bin']) {
    const linuxOnly = alias.startsWith('/proc/');
    if (linuxOnly && process.platform !== 'linux') continue;
    test(`launch-recipe rejects an earlier ${name} link through ${alias} before invoking Git`, t => {
      const f = fixture(t);
      f.seedPackages();
      f.installPi('private');
      f.verify();
      rmSync(join(f.tools,'git'));
      writeFileSync(join(f.tools,'git'),f.sentinel,{mode:0o700});
      const earlier = join(f.root,'earlier bin');
      mkdirSync(earlier);
      if (linuxOnly) {
        const bin = join(f.project,'project-only-bin');
        mkdirSync(bin);
        writeFileSync(join(bin,name),f.sentinel,{mode:0o700});
      }
      symlinkSync(alias,join(earlier,'alias'));
      symlinkSync(`alias/${name}`,join(earlier,name));
      const result = f.cli(f.args,{env:{PATH:`${earlier}:${f.tools}`}});
      assert(!existsSync(f.trace),`Git ran before rejecting the earlier ${name} link`);
      rejected(result);
    });
  }
}

test('launch-recipe checks Git candidates after the first executable, before native lookup can fall back', t => {
  const f = fixture(t);
  f.seedPackages();
  f.installPi('private');
  f.verify();
  rmSync(join(f.tools,'git'));
  writeFileSync(join(f.tools,'git'),`#!${join(f.root,'missing-interpreter')}\n`,{mode:0o700});
  const later = join(f.root,'later bin');
  mkdirSync(later);
  const inside = join(f.project,'git');
  writeFileSync(inside,f.sentinel,{mode:0o700});
  symlinkSync(inside,join(later,'git'));
  const result = f.cli(f.args,{env:{PATH:`${f.tools}:${later}`}});
  assert(!existsSync(f.trace),'Git lookup fell back to the project Git sentinel');
  rejected(result);
});

test('launch-recipe blocks Git trace output and existing bootstrap conflicts without echoing diagnostics', t => {
  const f = fixture(t);
  f.seedPackages();
  f.installPi('private');
  f.verify();
  const traceTarget = join(f.home,'git-event-log');
  f.runGit(['config','--global','trace2.eventTarget',traceTarget]);
  f.runGit(['rev-parse','--show-toplevel']);
  assert(existsSync(traceTarget));
  rmSync(traceTarget);
  assert.equal(f.cli().status,0);
  assert(!existsSync(traceTarget));
  rejected(f.cli(f.args,{env:{GIT_TRACE:traceTarget}}));
  assert(!existsSync(traceTarget));
  mkdirSync(join(f.dir,'pi-setup/lock'));
  rejected(f.cli());
  rmSync(join(f.dir,'pi-setup/lock'),{recursive:true});
  writeFileSync(join(f.dir,'settings.json'),'{"SECRET\u001b[0m":bad}');
  rejected(f.cli());
  assert(lstatSync(f.receipt).isFile());
  assert(!existsSync(f.trace));
});
