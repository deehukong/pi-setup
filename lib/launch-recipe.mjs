import {lstatSync,readlinkSync,realpathSync,statfsSync,statSync} from 'node:fs';
import {basename,delimiter,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {checkout,pins,plan,validatePlatform} from './bootstrap.mjs';
import {parseUniqueJson} from './json.mjs';
import {onPath} from './runtime.mjs';
import {readLocal,safeDirectory} from './transactions.mjs';
import {disjoint} from './upgrade-files.mjs';
import {requireWorkflowGitRoot} from '../workflows/implementation.mjs';

const stat = path => lstatSync(path,{bigint:true,throwIfNoEntry:false});
const unsafeText = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\uFFFD]/u;
const quote = path => "'"+path.replaceAll("'","'\\''")+"'";
function requireSafe(ok) {
  if (!ok) throw new Error('Unsupported launch recipe inputs or setup');
}

function absolutePath(path) {
  requireSafe(isAbsolute(path) && resolve(path) === path && !unsafeText.test(path));
  return path;
}

function directory(path) {
  absolutePath(path);
  requireSafe(safeDirectory(path) === path && realpathSync.native(path) === path && stat(path)?.isDirectory());
  return path;
}

// Check intermediate hops too: an external alias may enter the project and
// then link out again. PATH remains unchanged for bootstrap and Git lookup.
function outsideProject(path,root) {
  let parent = sep, links = 0;
  const parts = path.split(sep).reverse();
  while (parts.length) {
    const name = parts.pop();
    if (!name || name === '.') continue;
    if (name === '..') {
      parent = dirname(parent);
      continue;
    }
    const next = join(parent,name);
    // Do not resolve magic links from the setup process: their targets can
    // change in the Git child (or the shell that later runs the recipe).
    requireSafe(!/^\/(?:proc|dev\/(?:fd|stdin|stdout|stderr))$/i.test(next));
    const info = stat(next);
    requireSafe(info?.dev !== root.dev || info.ino !== root.ino);
    if (info?.isSymbolicLink()) {
      const target = readlinkSync(next);
      requireSafe(++links <= 40 && !unsafeText.test(target));
      if (isAbsolute(target)) parent = sep;
      parts.push(...target.split(sep).reverse());
    } else {
      // PROC_SUPER_MAGIC also catches procfs mounted outside /proc.
      if (info && process.platform === 'linux') requireSafe(statfsSync(next).type !== 0x9fa0);
      parent = next;
    }
  }
}

function inspectPath(projectIdentity) {
  const entries = (process.env.PATH ?? '').split(delimiter).map(absolutePath).filter(entry => {
    outsideProject(entry,projectIdentity);
    return statSync(entry,{throwIfNoEntry:false})?.isDirectory();
  });
  const node = onPath('node');
  requireSafe(node);
  // Git's native search may continue past an executable with a missing
  // interpreter. Check every Git candidate without changing the child's PATH.
  for (const [name,selected] of [['git',undefined],['node',node],['pi',onPath('pi')]]) {
    for (const entry of entries) {
      const candidate = join(entry,name);
      if (stat(candidate)) {
        outsideProject(candidate,projectIdentity);
        // Reject dangling links rather than silently accepting a later match.
        realpathSync.native(candidate);
      }
      if (candidate === selected) break;
    }
  }
  outsideProject(absolutePath(process.execPath),projectIdentity);
  requireSafe(realpathSync.native(node) === realpathSync.native(process.execPath));
}

function inspectPi(pi,projectIdentity) {
  outsideProject(absolutePath(pi),projectIdentity);
  const bin = realpathSync.native(dirname(pi));
  const entry = absolutePath(realpathSync.native(pi));
  const suffix = sep+join('node_modules',pins.pi.package,'dist/bundle/cli.js');
  requireSafe(entry.endsWith(suffix));
  const prefix = entry.slice(0,-suffix.length) || sep;
  const modules = join(prefix,'node_modules');
  requireSafe(bin === join(modules,'.bin') || (basename(prefix) === 'lib' && bin === join(dirname(prefix),'bin')));
  const link = readlinkSync(pi);
  requireSafe(link === entry || link === relative(bin,entry));
  const executable = stat(entry);
  requireSafe(executable?.isFile() && executable.size > 0n && executable.nlink === 1n);
  const pkg = parseUniqueJson(readLocal(join(modules,pins.pi.package,'package.json')));
  requireSafe(pkg?.name === pins.pi.package && pkg.version === pins.pi.version &&
    ['dist/bundle/cli.js','./dist/bundle/cli.js'].includes(pkg.bin?.pi));
}

function inspectGitProject(project) {
  requireSafe(stat(join(project,'.git'))?.isDirectory());
  requireSafe(!Object.keys(process.env).some(key => key.startsWith('GIT_TRACE')));
  // Trace2 can write even for metadata queries, including through global Git
  // config. Disable its sinks while the synchronous helper spawns Git.
  const sinks = ['GIT_TRACE2','GIT_TRACE2_EVENT','GIT_TRACE2_PERF'];
  try {
    for (const name of sinks) process.env[name] = '0';
    requireWorkflowGitRoot(project,{localObjects:true});
  } finally {
    for (const name of sinks) delete process.env[name];
  }
}

// Return only a static snapshot; undefined means bootstrap is pending.
export function launchRecipe(project,dir) {
  validatePlatform();
  directory(project);
  directory(dir);
  directory(checkout);
  disjoint(project,dir,'Project and agent directory');
  disjoint(project,checkout,'Project and Pi Setup checkout');
  disjoint(dir,checkout,'Agent directory and Pi Setup checkout');
  const extension = join(checkout,'extensions/implementation.ts');
  directory(dirname(extension));
  const file = stat(extension);
  requireSafe(file?.isFile() && file.size > 0n && file.nlink === 1n && realpathSync.native(extension) === extension);

  const {to} = parseUniqueJson(readLocal(join(checkout,'config/upgrades.json')));
  requireSafe(to?.pi === pins.pi.version && to.subagents === pins.subagents.version);
  const projectIdentity = stat(project);
  inspectPath(projectIdentity);
  const tiers = parseUniqueJson(readLocal(join(checkout,'model-tiers.json')));
  const {pi,guard,pending} = plan({dir,tiers});
  if (pi) inspectPi(pi,projectIdentity);
  inspectGitProject(project);
  guard.check();
  if (pending || guard.pending) return;
  return `([ -t 0 ] && [ -t 1 ] && cd -P ${quote(project)} && [ "$PWD" = ${quote(project)} ] && ${quote(pi)} --agent-dir ${quote(dir)} -e ${quote(extension)})`;
}
