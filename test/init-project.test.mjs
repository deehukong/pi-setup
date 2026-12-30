import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const checkout = resolve(import.meta.dirname,'..');
const templates = join(checkout,'templates/project');
const files = ['AGENTS.md','REQUIREMENTS.md','ARCHITECTURE.md','DECISIONS.md','EXECUTION.md'];
const preload = text => ['--import',`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`];

function fixture(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'pi init ')));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const project = join(home,'project with spaces');
  const agent = join(home,'custom agent');
  const marker = join(home,'called');
  const bin = join(home,'tools');
  mkdirSync(project);
  mkdirSync(bin);
  const env = {HOME:home,PATH:bin,MARKER:marker,PI_CODING_AGENT_DIR:agent};
  let cli = join(checkout,'bin/pi-setup.mjs');
  const raw = (args, hook = '', envOverrides = {}) => spawnSync(process.execPath,[...(hook ? preload(hook) : []),cli,...args],{
    cwd:home,encoding:'utf8',timeout:5000,env:{...env,...envOverrides}
  });
  const run = (...args) => raw(['init-project','--project',project,...args]);
  const install = (name,body) => writeFileSync(join(bin,name),`#!${process.execPath}\n${body}`,{mode:0o700});
  const isolatedCheckout = (parent = home) => {
    const repo = join(parent,'isolated checkout');
    for (const file of ['bin','lib','templates','config/paths.mjs']) cpSync(join(checkout,file),join(repo,file),{recursive:true});
    cli = join(repo,'bin/pi-setup.mjs');
    return repo;
  };
  return {home,project,agent,marker,env,run,raw,install,isolatedCheckout};
}

function status(result, expected) {
  assert.equal(result.error,undefined);
  assert.equal(result.status,expected,result.stdout+result.stderr);
  return result.stdout+result.stderr;
}

function snapshot(dir) {
  return readdirSync(dir).sort().map(name => {
    const path = join(dir,name);
    const {ino,mtimeNs,ctimeNs,mode} = lstatSync(path,{bigint:true});
    return {name,bytes:readFileSync(path),ino,mtimeNs,ctimeNs,mode};
  });
}

function fsHook(body) {
  return `import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {basename, join} from 'node:path';
${body}
syncBuiltinESMExports();`;
}

test('init-project defaults to a no-tool preview, even in a terminal', t => {
  const {home,project,agent,marker,raw,install,isolatedCheckout} = fixture(t);
  isolatedCheckout(); // No bootstrap dependency manifest, package, tiers or model catalog.
  const args = ['init-project','--project','./project with spaces'];
  const before = readdirSync(home);
  const result = status(raw(args),1);
  assert(result.includes(`Project: ${project}`));
  for (const name of files) assert(result.includes(`Create: ${name}`));
  assert.match(result,/Preview only/);
  assert.deepEqual(readdirSync(home),before);
  const stub = "require('node:fs').appendFileSync(process.env.MARKER,'unexpected tool'); process.exit(9);";
  for (const tool of ['git','npm','pi','sh']) install(tool,stub);
  const tty = "for (const stream of [process.stdin,process.stdout]) Object.defineProperty(stream,'isTTY',{value:true});";
  assert.match(status(raw(args,tty),1),/Preview only/);
  status(raw([...args,'--dry-run'],tty),1);
  if (process.platform === 'darwin' && /^\/private\/(var|tmp)\//.test(project)) {
    assert(status(raw(['init-project','--project',project.slice('/private'.length)]),1).includes(`Project: ${project}`));
  }
  assert(!existsSync(marker));
  assert(!existsSync(agent));
  assert.deepEqual(readdirSync(project),[]);
});

test('init-project applies exact template bytes and repeated apply or preview does not touch files', t => {
  const {project,agent,run} = fixture(t);
  assert.match(status(run('--apply'),0),/Created: AGENTS\.md/);
  assert.deepEqual(readdirSync(project).sort(),[...files].sort());
  for (const name of files) assert.deepEqual(readFileSync(join(project,name)),readFileSync(join(templates,name)));
  const before = snapshot(project);
  status(run('--apply'),0);
  assert.match(status(run(),0),/Preserve: EXECUTION\.md/);
  assert.deepEqual(snapshot(project),before);
  assert(!existsSync(agent));
});

for (const [umask,mode] of [[0o022,0o644],[0o077,0o600]]) {
  test(`init-project respects caller umask ${umask.toString(8)} without touching existing modes`, t => {
    const {project,raw} = fixture(t);
    writeFileSync(join(project,'AGENTS.md'),'existing',{mode:0o600});
    const [existing] = snapshot(project);
    status(raw(['init-project','--project',project,'--apply'],`process.umask(${umask});`),0);
    for (const name of files.slice(1)) assert.equal(lstatSync(join(project,name)).mode & 0o777,mode,name);
    assert.deepEqual(snapshot(project).find(({name}) => name === 'AGENTS.md'),existing);
  });
}

for (const name of ['CLAUDE.md','CLAUDE.MD','AGENTS.override.md','AGENTS.override.MD']) {
  test(`init-project keeps ${name} active and seeds only the other four documents`, t => {
    const {project,run} = fixture(t);
    writeFileSync(join(project,name),'PRIVATE_EXISTING_INSTRUCTIONS');
    const [existing] = snapshot(project);
    const checkNotice = text => {
      assert.match(text,/Skip: AGENTS\.md/);
      assert(text.includes(name),text);
      assert.doesNotMatch(text,/PRIVATE_EXISTING_INSTRUCTIONS/);
    };
    checkNotice(status(run(),1));
    assert.deepEqual(snapshot(project),[existing]);
    checkNotice(status(run('--apply'),0));
    assert.deepEqual(readdirSync(project).sort(),[name,...files.slice(1)].sort());
    const after = snapshot(project);
    assert.deepEqual(after.find(entry => entry.name === name),existing);
    checkNotice(status(run(),0));
    checkNotice(status(run('--apply'),0));
    assert.deepEqual(snapshot(project),after);
  });
}

test('init-project names the higher-priority override and still rejects an AGENTS.MD alias', t => {
  const {project,run} = fixture(t);
  writeFileSync(join(project,'CLAUDE.md'),'fallback');
  writeFileSync(join(project,'AGENTS.override.md'),'override');
  assert.match(status(run(),1),/Skip: AGENTS\.md.*AGENTS\.override\.md/);
  writeFileSync(join(project,'AGENTS.MD'),'alias');
  const before = snapshot(project);
  assert.match(status(run('--apply'),2),/Ambiguous filename.*AGENTS\.md/);
  assert.deepEqual(snapshot(project),before);
});

test('init-project revalidates alternative instructions before publication', t => {
  const {project,raw,run} = fixture(t);
  const hook = fsHook(`const flush = fs.fsyncSync;
fs.fsyncSync = fd => {
  flush(fd);
  fs.writeFileSync(join(${JSON.stringify(project)},'CLAUDE.MD'),'new instructions',{flag:'wx'});
};`);
  const text = status(raw(['init-project','--project',project,'--apply'],hook),2);
  assert.match(text,/Project instructions changed during apply/);
  assert.match(text,/No documents published/);
  assert.deepEqual(readdirSync(project),['CLAUDE.MD']);
  status(run('--apply'),0);
  assert.deepEqual(readdirSync(project).sort(),['CLAUDE.MD',...files.slice(1)].sort());
});

test('init-project preserves customized, empty, binary and unrelated project files', t => {
  const {project,raw} = fixture(t);
  writeFileSync(join(project,'AGENTS.md'),'PRIVATE_PROJECT_CONTENT');
  writeFileSync(join(project,'REQUIREMENTS.md'),'');
  writeFileSync(join(project,'ARCHITECTURE.md'),Buffer.from([255,0,254]));
  writeFileSync(join(project,'unrelated'),'keep me');
  const before = snapshot(project);
  const hook = fsHook(`const read = fs.readFileSync;
fs.readFileSync = (path,...args) => {
  if (typeof path === 'string' && path.startsWith(${JSON.stringify(project+'/')})) throw new Error('Read a project file');
  return read(path,...args);
};`);
  const run = option => raw(['init-project','--project',project,option],hook);
  assert.doesNotMatch(status(run('--dry-run'),1),/PRIVATE_PROJECT_CONTENT|keep me/);
  assert.doesNotMatch(status(run('--apply'),0),/PRIVATE_PROJECT_CONTENT|keep me/);
  assert.deepEqual(snapshot(project).filter(entry => before.some(({name}) => name === entry.name)),before);
  assert.deepEqual(readdirSync(project).sort(),[...files,'unrelated'].sort());
});

test('init-project preserves UTF-8 BOM, CRLF and missing final newline without printing templates', t => {
  const {project,run,isolatedCheckout} = fixture(t);
  const repo = isolatedCheckout();
  const bytes = Buffer.from('\ufeffPRIVATE_TEMPLATE_CONTENT\r\nπ');
  writeFileSync(join(repo,'templates/project/EXECUTION.md'),bytes);
  assert.doesNotMatch(status(run(),1),/PRIVATE_TEMPLATE_CONTENT/);
  assert.doesNotMatch(status(run('--apply'),0),/PRIVATE_TEMPLATE_CONTENT/);
  assert.deepEqual(readFileSync(join(project,'EXECUTION.md')),bytes);
});

test('init-project rejects missing, repeated, mixed, unrelated and positional arguments', t => {
  const {project,raw} = fixture(t);
  const args = ['init-project','--project',project];
  for (const invalid of [
    ['init-project'],['init-project','--apply'],['init-project','--project'],['init-project','--project',''],
    ['init-project','--project','   '],['init-project','--project','--apply'],['init-project',project],
    [...args,'--project',project],[...args,'--apply','--dry-run'],[...args,'--dry-run','--dry-run'],
    [...args,'--apply','--apply'],[...args,'--help','--apply'],[...args,'extra'],[...args,'--runtime'],
    [...args,'--adopt'],[...args,'--agent-dir',project],[...args,'--config','config.json'],[...args,'--bogus'],
    ['bootstrap','--project',project],['doctor','--help','--project',project]
  ]) status(raw(invalid),2);
  assert.deepEqual(readdirSync(project),[]);
  for (const args of [['--help'],['init-project','--help']]) {
    assert.match(status(raw(args),0),/init-project --project DIR \[--dry-run \| --apply\]/);
  }
});

test('legacy bootstrap and doctor still accept repeated booleans and last-value-wins strings', t => {
  const {home,agent,raw,install} = fixture(t);
  assert.match(status(raw(['doctor','--help','--help']),0),/npm run doctor/);
  const config = join(home,'tiers.json');
  writeFileSync(config,JSON.stringify({solo:{model:'demo/small',contextWindow:10000,roles:{high:['supervisor']}}}));
  const stub = 'process.exit(9);';
  for (const tool of ['git','npm']) install(tool,stub);
  const options = ['--config',join(home,'missing.json'),'--config',config,'--agent-dir',home,'--agent-dir',agent];
  assert(status(raw(['bootstrap','--dry-run','--dry-run',...options]),1).includes(`Target: ${agent}`));
  assert(status(raw(['doctor',...options]),1).includes(`Target: ${agent}`));
  assert(!existsSync(agent));
});

test('init-project blocks special locations, directory aliases and ambiguous traversal before writes', t => {
  const {home,project,agent,raw,isolatedCheckout} = fixture(t);
  const target = path => raw(['init-project','--project',path,'--apply']);
  status(raw(['init-project','--project','/','--dry-run']),2);
  const repoParent = join(home,'checkout parent');
  mkdirSync(repoParent);
  const repo = isolatedCheckout(repoParent);
  const folders = [join(project,'.git/hooks'),join(project,'.Pi/nested'),join(home,'.pi/agent'),
    join(home,'.config/pi/nested'),join(agent,'nested'),join(home,'xdg/pi/nested')];
  for (const dir of folders) mkdirSync(dir,{recursive:true});
  const alias = join(home,'linked project');
  const agentAlias = join(home,'linked agent');
  symlinkSync(project,alias);
  symlinkSync(agent,agentAlias);
  writeFileSync(join(home,'regular file'),'keep');
  for (const dir of [home,repo,repoParent,join(repo,'templates/project'),...folders.slice(0,-1),
    agent,alias,join(alias,'.git'),`${alias}/../${basename(project)}`,`missing/../${basename(project)}`,
    `${project}/../${basename(project)}`,join(home,'nonexistent'),join(home,'regular file')]) status(target(dir),2);
  for (const override of [agentAlias,`missing/../${basename(agent)}`]) {
    status(raw(['init-project','--project',agent,'--apply'],'',{PI_CODING_AGENT_DIR:override}),2);
  }
  status(raw(['init-project','--project',folders.at(-1),'--apply'],'',{XDG_CONFIG_HOME:join(home,'xdg')}),2);
  assert.deepEqual(readdirSync(project).sort(),['.Pi','.git'].sort());
  for (const dir of folders) assert.deepEqual(readdirSync(dir),[]);
  assert.deepEqual(readdirSync(agent),['nested']);
  assert.deepEqual(readdirSync(repoParent),[basename(repo)]);
  assert.deepEqual(readdirSync(repo).sort(),['bin','config','lib','templates']);
  assert.deepEqual(readdirSync(join(repo,'config')),['paths.mjs']);
});

for (const kind of ['default symlink','tilde override','file URL override','raw override']) {
  test(`init-project blocks a physical Pi profile and descendants via ${kind}`, t => {
    const {home,agent,raw} = fixture(t);
    const dir = join(agent,'project');
    mkdirSync(dir,{recursive:true});
    let overrides;
    switch (kind) {
      case 'default symlink':
        mkdirSync(join(home,'.pi'));
        symlinkSync(agent,join(home,'.pi/agent'));
        overrides = [undefined,join(home,'other profile')];
        break;
      case 'tilde override': overrides = [`~/${basename(agent)}`,'~']; break;
      case 'file URL override': overrides = [pathToFileURL(agent).href]; break;
      case 'raw override':
        mkdirSync(join(agent,'sibling/deep'),{recursive:true});
        mkdirSync(join(home,'links/nested'),{recursive:true});
        symlinkSync(join(agent,'sibling/deep'),join(home,'links/nested/redirect'));
        overrides = ['links/nested/redirect/../..'];
        break;
    }
    const before = readdirSync(agent);
    for (const PI_CODING_AGENT_DIR of overrides) {
      for (const path of [agent,dir]) {
        for (const mode of ['--dry-run','--apply']) {
          const result = raw(['init-project','--project',path,mode],'',{PI_CODING_AGENT_DIR});
          assert.match(status(result,2),/Pi configuration directory/);
        }
      }
    }
    assert.deepEqual(readdirSync(agent),before);
    assert.deepEqual(readdirSync(dir),[]);
  });
}

test('init-project rejects malformed file URL overrides without exposing the value', t => {
  const {project,raw} = fixture(t);
  for (const PI_CODING_AGENT_DIR of ['file://PRIVATE_HOST/profile','file:///PRIVATE_PATH%2Fprofile','file:///PRIVATE_PATH%00']) {
    const text = status(raw(['init-project','--project',project,'--apply'],'',{PI_CODING_AGENT_DIR}),2);
    assert.match(text,/Invalid PI_CODING_AGENT_DIR file URL/);
    assert.doesNotMatch(text,/PRIVATE_|file:\/\//);
  }
  assert.deepEqual(readdirSync(project),[]);
});

test('init-project blocks a bootstrap-marked profile without reading its receipts or settings', t => {
  const {agent,raw} = fixture(t);
  const dir = join(agent,'nested/project');
  mkdirSync(dir,{recursive:true});
  mkdirSync(join(agent,'pi-setup'));
  writeFileSync(join(agent,'pi-setup/bootstrap.json'),Buffer.from([255]));
  writeFileSync(join(agent,'settings.json'),'PRIVATE_SETTINGS');
  const hook = fsHook(`const read = fs.readFileSync;
fs.readFileSync = (path,...args) => {
  if (typeof path === 'string' && path.startsWith(${JSON.stringify(agent+'/')})) throw new Error('Read profile contents');
  return read(path,...args);
};`);
  for (const path of [agent,dir]) {
    const text = status(raw(['init-project','--project',path,'--apply'],hook,{PI_CODING_AGENT_DIR:undefined}),2);
    assert.match(text,/Pi configuration directory/);
    assert.doesNotMatch(text,/Read profile contents|PRIVATE_SETTINGS/);
  }
  assert.deepEqual(readdirSync(agent).sort(),['nested','pi-setup','settings.json']);
  assert.deepEqual(readdirSync(dir),[]);
});

test('init-project accepts an ordinary project with generic configuration files', t => {
  const {project,run} = fixture(t);
  mkdirSync(join(project,'pi-setup'));
  mkdirSync(join(project,'CLAUDE.md'));
  writeFileSync(join(project,'pi-setup/readme.md'),'unrelated');
  writeFileSync(join(project,'settings.json'),'project settings');
  status(run('--apply'),0);
  assert.deepEqual(readdirSync(project).sort(),[...files,'CLAUDE.md','pi-setup','settings.json'].sort());
});

function invalidFile(kind, path, referent) {
  switch (kind) {
    case 'symlink': symlinkSync(referent,path); break;
    case 'dangling symlink': symlinkSync(`${referent}.missing`,path); break;
    case 'hard link': linkSync(referent,path); break;
    case 'directory': mkdirSync(path); break;
    case 'FIFO': status(spawnSync('mkfifo',[path],{encoding:'utf8'}),0); break;
    case 'case alias': writeFileSync(join(dirname(path),'execution.md'),'keep'); break;
    case 'invalid UTF-8': writeFileSync(path,Buffer.from([255])); break;
    case 'empty': writeFileSync(path,''); break;
    case 'missing': break;
  }
}

const unsafeKinds = ['symlink','dangling symlink','hard link','directory','FIFO','case alias'];
for (const kind of unsafeKinds) {
  test(`init-project preflights a late destination ${kind} without creating any file`, t => {
    const {home,project,run} = fixture(t);
    const referent = join(home,'protected');
    writeFileSync(referent,'keep');
    invalidFile(kind,join(project,'EXECUTION.md'),referent);
    const before = readdirSync(project);
    assert.match(status(run('--apply'),2),/EXECUTION\.md/);
    assert.deepEqual(readdirSync(project),before);
    assert.equal(readFileSync(referent,'utf8'),'keep');
  });
}
for (const kind of [...unsafeKinds,'invalid UTF-8','empty','missing']) {
  test(`init-project preflights a late source ${kind} without creating any file`, t => {
    const {home,project,run,isolatedCheckout} = fixture(t);
    const repo = isolatedCheckout();
    const source = join(repo,'templates/project/EXECUTION.md');
    const referent = join(home,'protected');
    writeFileSync(referent,'keep');
    unlinkSync(source);
    invalidFile(kind,source,referent);
    assert.match(status(run('--apply'),2),/EXECUTION\.md/);
    assert.deepEqual(readdirSync(project),[]);
    assert.equal(readFileSync(referent,'utf8'),'keep');
  });
}

test('init-project does not replace a file created at the atomic publication boundary', t => {
  const {project,raw,run} = fixture(t);
  const hook = fsHook(`const link = fs.linkSync;
fs.linkSync = (src,dest) => {
  if (basename(dest) === 'AGENTS.md') fs.writeFileSync(dest,'competitor',{flag:'wx'});
  link(src,dest);
};`);
  assert.match(status(raw(['init-project','--project',project,'--apply'],hook),2),/No documents published/);
  assert.deepEqual(readdirSync(project),['AGENTS.md']);
  const [competing] = snapshot(project);
  status(run('--apply'),0);
  assert.deepEqual(snapshot(project).find(({name}) => name === 'AGENTS.md'),competing);
});

test('init-project stops after project directory replacement and does not clean redirected paths', t => {
  const {project,raw,run} = fixture(t);
  const moved = `${project}-moved`;
  const hook = fsHook(`const flush = fs.fsyncSync;
fs.fsyncSync = fd => {
  flush(fd);
  const project = ${JSON.stringify(project)};
  const stage = fs.readdirSync(project).find(name => name.startsWith('.pi-setup-init-'));
  fs.renameSync(project,project+'-moved');
  fs.mkdirSync(join(project,stage),{recursive:true});
  fs.writeFileSync(join(project,stage,'AGENTS.md'),'unrelated');
};`);
  assert.match(status(raw(['init-project','--project',project,'--apply'],hook),2),/Project directory changed during apply/);
  const [stage] = readdirSync(moved);
  assert.match(stage,/^\.pi-setup-init-/);
  assert.deepEqual(readdirSync(project),[stage]);
  assert.equal(readFileSync(join(project,stage,'AGENTS.md'),'utf8'),'unrelated');
  assert.deepEqual(readdirSync(moved),[stage]);
  assert.deepEqual(readFileSync(join(moved,stage,'AGENTS.md')),readFileSync(join(templates,'AGENTS.md')));
  status(run(),1);
});

test('init-project reports partial publication, removes only owned staging, and retries missing files', t => {
  const {project,raw,run} = fixture(t);
  const hook = fsHook(`const link = fs.linkSync;
fs.linkSync = (src,dest) => {
  if (basename(dest) === 'REQUIREMENTS.md') throw new Error('injected publication failure');
  link(src,dest);
};`);
  const text = status(raw(['init-project','--project',project,'--apply'],hook),2);
  assert.match(text,/injected publication failure/);
  assert.match(text,/Published before stopping: AGENTS\.md/);
  assert.deepEqual(readdirSync(project),['AGENTS.md']);
  assert.deepEqual(readFileSync(join(project,'AGENTS.md')),readFileSync(join(templates,'AGENTS.md')));
  writeFileSync(join(project,'AGENTS.md'),'project-owned edit');
  const [edit] = snapshot(project);
  status(run('--dry-run'),1);
  status(run('--apply'),0);
  assert.deepEqual(snapshot(project).find(({name}) => name === 'AGENTS.md'),edit);
});

test('init-project fails closed after interruption between publication and staging unlink', t => {
  const {project,raw,run} = fixture(t);
  const hook = fsHook(`const link = fs.linkSync;
fs.linkSync = (src,dest) => { link(src,dest); process.exit(9); };`);
  status(raw(['init-project','--project',project,'--apply'],hook),9);
  const file = join(project,'AGENTS.md');
  const stage = readdirSync(project).find(name => name.startsWith('.pi-setup-init-'));
  assert(stage);
  assert.equal(lstatSync(file).nlink,2);
  assert.match(status(run('--apply'),2),/Unsafe file or link: AGENTS\.md/);
  assert.deepEqual(readFileSync(file),readFileSync(join(templates,'AGENTS.md')));
  assert(!existsSync(join(project,'REQUIREMENTS.md')));
  rmSync(join(project,stage),{recursive:true}); // Only the known synthetic staging name.
  status(run('--apply'),0);
});

test('standalone tier apply changes its synthetic agent target but never touches seeded project documents', t => {
  const {home,project,agent,marker,env,run,raw,install} = fixture(t);
  status(run('--apply'),0);
  const edited = join(project,'AGENTS.md');
  const deleted = join(project,'EXECUTION.md');
  writeFileSync(edited,'project-owned instructions');
  unlinkSync(deleted);
  const before = snapshot(project);
  const config = join(home,'tiers.json');
  writeFileSync(config,JSON.stringify({solo:{model:'demo/small',contextWindow:10000,roles:{high:['supervisor']}}}));
  install('pi',`if (!process.argv.includes('--list-models')) process.exit(9);
require('node:fs').writeFileSync(process.env.MARKER,process.env.PI_CODING_AGENT_DIR);
console.log('provider model context\\ndemo small 10K');`);
  const result = spawnSync(process.execPath,[join(checkout,'apply-tiers.mjs'),'--config',config,'--agent-dir',agent,'--apply'],{
    cwd:project,encoding:'utf8',timeout:5000,env
  });
  assert.match(status(result,0),/Updated: .*settings\.json/);
  assert.equal(readFileSync(marker,'utf8'),agent);
  assert.equal(JSON.parse(readFileSync(join(agent,'settings.json'),'utf8')).defaultModel,'small');
  assert(existsSync(join(agent,'pi-setup/ownership.json')));
  const nested = join(agent,'nested project');
  mkdirSync(nested);
  const agentBefore = readdirSync(agent);
  for (const path of [agent,nested]) {
    for (const mode of ['--dry-run','--apply']) {
      assert.match(status(raw(['init-project','--project',path,mode],'',{PI_CODING_AGENT_DIR:undefined}),2),/Pi configuration directory/);
    }
  }
  assert.deepEqual(readdirSync(agent),agentBefore);
  assert.deepEqual(readdirSync(nested),[]);
  assert.deepEqual(snapshot(project),before);
  assert(!existsSync(deleted));
  status(run('--apply'),0);
  assert.deepEqual(readFileSync(deleted),readFileSync(join(templates,'EXECUTION.md')));
  assert.equal(readFileSync(edited,'utf8'),'project-owned instructions');
});
