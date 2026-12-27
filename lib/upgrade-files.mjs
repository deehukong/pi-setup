import {createHash} from 'node:crypto';
import {accessSync,closeSync,constants,copyFileSync,fstatSync,lstatSync,mkdirSync,openSync,readdirSync,readlinkSync,readSync,realpathSync,statSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename,delimiter,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseObject} from './json.mjs';
import {readLocal,safeDirectory,targetDirectory} from './transactions.mjs';

export const stat = path => lstatSync(path,{bigint:true,throwIfNoEntry:false});
export const id = info => info && `${info.dev}:${info.ino}`;
export const stamp = info => info && `${id(info)}:${info.mode}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const text = value => JSON.stringify(value,null,2)+'\n';

export function directory(path,label) {
  if (!path?.trim() || path.split(sep).includes('..')) throw new Error(`Use an unambiguous ${label} path without ..`);
  return targetDirectory(path);
}

function contains(parent, child) {
  const outer = id(stat(parent));
  for (let p = child;; p = dirname(p)) {
    if (p === parent || (outer && id(stat(p)) === outer)) return true;
    if (p === dirname(p)) return false;
  }
}

export function disjoint(a,b,label) {
  if (contains(a,b) || contains(b,a)) throw new Error(`${label} must not overlap`);
}

function checkStageNotOnPath({stage,parentId,stageId}) {
  const path = process.env.PATH;
  if (path === undefined) return;
  const cwd = process.cwd();
  const key = name => process.platform === 'darwin' ? name.normalize('NFD').toUpperCase() : name;
  const stageName = key(basename(stage));
  const conflict = () => { throw new Error('Stage directory must not be reachable through PATH; remove the entry or choose a different --stage-dir'); };

  // realpath alone cannot see into a missing stage or through a dangling
  // symlink. Walk components without collapsing `..` before following links.
  function walk(path) {
    let directory = sep;
    let links = 0;
    const parts = path.split(sep).reverse();
    while (parts.length) {
      const name = parts.pop();
      if (!name || name === '.') continue;
      if (name === '..') {
        directory = dirname(directory);
        continue;
      }
      if (key(name) === stageName && id(stat(directory)) === parentId) conflict();
      const next = join(directory,name);
      const info = stat(next);
      if (stageId && id(info) === stageId) conflict();
      if (info?.isSymbolicLink()) {
        if (++links > 40) throw new Error('Cannot safely inspect PATH: too many symbolic links');
        const target = readlinkSync(next);
        if (isAbsolute(target)) directory = sep;
        parts.push(...target.split(sep).reverse());
      } else if (info && !info.isDirectory()) return;
      else directory = next;
    }
    return directory;
  }

  try {
    for (const entry of path.split(delimiter)) {
      const absolute = isAbsolute(entry) ? entry : cwd+sep+entry;
      // Also check the spelling used by callers that normalize PATH entries.
      for (const spelling of new Set([absolute,resolve(absolute)])) {
        const directory = walk(spelling);
        const executable = directory && join(directory,'pi');
        if (executable && stat(executable)?.isSymbolicLink()) walk(executable);
      }
    }
  } catch (error) {
    if (!error.code) throw error;
    throw new Error('Cannot safely inspect PATH for the stage directory');
  }
}

export function inspectStage(path,agent) {
  const selected = directory(path,'stage');
  const parent = dirname(selected);
  const parentId = id(stat(parent));
  if (!parentId) throw new Error('The stage directory must have an existing parent');
  const stage = join(realpathSync.native(parent),basename(selected));
  disjoint(stage,agent,'Stage directory and agent profile');

  // Also keep stages out of other recognizable Pi profiles, not just the
  // explicitly selected source. Do not open any of their settings.
  const home = homedir();
  const profiles = [join(home,'.pi'),join(home,'.pi/agent'),join(home,'.config/pi')];
  const override = process.env.PI_CODING_AGENT_DIR;
  if (override) {
    profiles.push(override);
    if (/^file:\/\//i.test(override)) {
      try {
        const local = fileURLToPath(override);
        if (local.includes('\0')) throw new Error();
        profiles.push(local);
      } catch { throw new Error('Invalid PI_CODING_AGENT_DIR file URL'); }
    } else if (override === '~' || override.startsWith('~/')) profiles.push(home+override.slice(1));
  }
  if (process.env.XDG_CONFIG_HOME) profiles.push(join(process.env.XDG_CONFIG_HOME,'pi'));
  const forms = new Set(profiles.flatMap(profile => [profile,resolve(profile)]));
  const protectedIds = new Set();
  for (const profile of forms) {
    try {
      const info = statSync(profile,{bigint:true,throwIfNoEntry:false});
      if (info?.isDirectory()) protectedIds.add(id(info));
    } catch (error) {
      if (!['ENOTDIR','ELOOP'].includes(error.code)) throw new Error('Cannot safely identify the configured Pi profile');
    }
  }
  for (let p = stage;; p = dirname(p)) {
    if (['.git','.pi'].includes(basename(p).toLowerCase()) || forms.has(p) || protectedIds.has(id(stat(p))) ||
        (stat(join(p,'pi-setup'))?.isDirectory() && ['ownership.json','bootstrap.json'].some(file => stat(join(p,'pi-setup',file))))) {
      throw new Error('Stage directory must be outside Pi profiles and Git metadata');
    }
    if (p === dirname(p)) break;
  }
  const name = basename(stage);
  const found = stat(stage);
  if (readdirSync(parent).some(entry => entry !== name && entry.toLowerCase() === name.toLowerCase())) {
    throw new Error('Ambiguous stage directory spelling; choose a fresh --stage-dir');
  }
  const location = {stage,parentId,stageId:id(found)};
  checkStageNotOnPath(location);
  return location;
}

export function assertPrivate(path,kind) {
  const info = stat(path);
  if (!info || info.uid !== BigInt(process.getuid()) || info.mode & 0o077n ||
      (kind === 'directory' ? !info.isDirectory() : !info.isFile() || info.nlink !== 1n)) {
    throw new Error(`Expected private stage ${kind}; choose a fresh --stage-dir`);
  }
}

export function inspectPi(root,packageName) {
  const modules = safeDirectory(join(root,'node_modules'));
  const packageRoot = safeDirectory(join(modules,packageName));
  const bundle = safeDirectory(join(packageRoot,'dist/bundle'));
  const entry = join(bundle,'cli.js');
  const bin = join(safeDirectory(join(modules,'.bin')),'pi');
  const metadata = parseObject(readLocal(join(packageRoot,'package.json')) ?? '{}','Pi package.json');
  const executable = stat(entry);
  if (metadata.name !== packageName || !['dist/bundle/cli.js','./dist/bundle/cli.js'].includes(metadata.bin?.pi) ||
      !executable?.isFile() || executable.nlink !== 1n || !stat(bin)?.isSymbolicLink() ||
      readlinkSync(bin) !== relative(dirname(bin),entry) || realpathSync.native(bin) !== entry) {
    throw new Error('Incomplete, ambiguous or redirected private Pi installation; expected node_modules/.bin/pi and dist/bundle/cli.js');
  }
  accessSync(bin,constants.X_OK);
  return {version:metadata.version,bin,entry,fingerprint:treeFingerprint(root,{runtime:true})};
}

// Runtime receipts bind content and local file identity (including transitive
// files). Cache copies only admit real files/directories and never use links.
function treeFingerprint(root,{runtime=false,copyTo} = {}) {
  const digest = createHash('sha256');
  const bytes = runtime && Buffer.alloc(128*1024);
  const populated = new Set();
  const rootInfo = stat(root);
  if (!rootInfo?.isDirectory()) throw new Error('Missing runtime or npm _cacache directory');
  function walk(path,name,dest) {
    const info = stat(path);
    const before = stamp(info);
    if (!info || info.dev !== rootInfo.dev) throw new Error('Missing or mounted entry in runtime or npm cache');
    digest.update(JSON.stringify([name,before]));
    if (info.isDirectory()) {
      if (dest) mkdirSync(dest,{mode:0o700});
      for (const entry of readdirSync(path).sort()) walk(join(path,entry),name ? join(name,entry) : entry,dest && join(dest,entry));
    } else if (info.isFile() && info.nlink === 1n) {
      if (runtime) {
        const fd = openSync(path,constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          if (stamp(fstatSync(fd,{bigint:true})) !== before) throw new Error('Runtime file changed while opening');
          const content = createHash('sha256');
          for (let n; (n = readSync(fd,bytes,0,bytes.length,null));) content.update(bytes.subarray(0,n));
          digest.update(content.digest());
        } finally { closeSync(fd); }
      } else {
        if (dest) copyFileSync(path,dest,constants.COPYFILE_EXCL);
        if (info.size > 0n && name.includes(sep)) populated.add(name.split(sep,1)[0]);
      }
    } else if (runtime && info.isSymbolicLink()) {
      const link = readlinkSync(path);
      if (isAbsolute(link) || !join(dirname(path),link).startsWith(root+sep) || !realpathSync.native(path).startsWith(root+sep)) {
        throw new Error('Runtime contains an external link');
      }
      digest.update(JSON.stringify(link));
    } else throw new Error('Unsafe link or special file in runtime or npm cache');
    if (stamp(stat(path)) !== before) throw new Error('Runtime or npm cache changed during inspection');
  }
  try { walk(root,'',copyTo); }
  catch (error) {
    if (!error.code) throw error;
    throw new Error('Cannot safely inspect or copy runtime/npm cache entries');
  }
  if (stamp(stat(root)) !== stamp(rootInfo)) throw new Error('Runtime or npm cache root changed during inspection');
  if (!runtime && !['content-v2','index-v5'].every(name => populated.has(name))) throw new Error('Supply a populated offline npm cache (missing content-v2 or index-v5 data)');
  return digest.digest('hex');
}

export function inspectCache(path,agent,stage) {
  const selected = directory(path,'cache');
  if (!stat(selected)?.isDirectory()) throw new Error('Supply an existing, populated offline npm cache');
  const cache = realpathSync.native(selected);
  disjoint(cache,agent,'Cache and agent profile');
  disjoint(cache,stage,'Cache and stage directory');
  return {cache,id:id(stat(cache)),fingerprint:treeFingerprint(join(cache,'_cacache'))};
}

export function copyCache({cache,fingerprint},dest) {
  const source = safeDirectory(join(cache,'_cacache'));
  if (treeFingerprint(source,{copyTo:dest}) !== fingerprint) throw new Error('Offline npm cache changed during staging');
}
