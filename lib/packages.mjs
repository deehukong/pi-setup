import {lstatSync, realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseObject} from './json.mjs';
import {readLocal, safeDirectory} from './transactions.mjs';

const stat = path => lstatSync(path,{throwIfNoEntry:false});
const managed = /^(?:pi-setup|pi-model-tiers|pi-subagents)$/;
const example = /(?:^|\/)subagent(?:\/?|(?:\/index)?\.[jt]s)$/;

function installedPackage(root, entry, version) {
  if (!stat(safeDirectory(root))) return false;
  const text = readLocal(join(root,'package.json'));
  const pkg = parseObject(text ?? '{}','pi-subagents package.json');
  const extensions = pkg.pi?.extensions;
  safeDirectory(dirname(entry));
  const bundle = stat(entry);
  if (pkg.name !== 'pi-subagents' || pkg.version !== version || !Array.isArray(extensions) ||
      !extensions.some(path => path === './bundle/index.js' || path === 'bundle/index.js') ||
      !bundle?.isFile() || bundle.nlink !== 1) {
    throw new Error('Incompatible or incomplete pi-subagents installation; check version and bundle/index.js');
  }
  return true;
}

function localPath(source, dir) {
  let path = source;
  if (source.startsWith('file:')) path = source.startsWith('file:/') ? fileURLToPath(source) : decodeURIComponent(source.slice(5));
  else if (/^(?:[\w+.-]+:|git@)/.test(source)) return;
  path = resolve(dir,path.replace(/^~(?=\/|$)/,() => homedir()));
  return stat(path) ? realpathSync(path) : path;
}

// Compare canonical paths first: even a renamed checkout can be the right one.
// Only inspect package metadata, and never surface source paths from OS errors.
function packageIdentity(source, dir, checkout) {
  if (!source.startsWith('file:') && /^(?:[\w+.-]+:|git@)/.test(source)) {
    if (/(?:^|[/:])(?:pi-setup|pi-model-tiers|pi-subagents)(?:\.git)?\/?(?:[@?#].*)?$/.test(source)) return 'conflict';
    return;
  }
  try {
    const path = localPath(source,dir);
    if (path === realpathSync(checkout)) return 'checkout';
    if (managed.test(basename(path))) return 'conflict';
    if (stat(path)?.isDirectory()) {
      const text = readLocal(join(path,'package.json'));
      if (text && managed.test(parseObject(text,'package.json').name)) return 'conflict';
    }
  } catch {
    throw new Error('Cannot safely identify a local package in settings.json');
  }
}

// Standalone tier sync must not seed a second Planner once this checkout
// supplies agents as a local package. Ignore unrelated non-path declarations.
export function usesCheckout(packages, dir, checkout) {
  return Array.isArray(packages) && packages.some(item => {
    const source = typeof item === 'string' ? item : item?.source;
    try { return typeof source === 'string' && localPath(source,dir) === realpathSync(checkout); }
    catch { return false; }
  });
}

export function inspectPackages({dir, checkout, version, sources}) {
  const settings = parseObject(readLocal(join(dir,'settings.json')) ?? '{}','settings.json');
  const {packages = [], extensions = []} = settings;
  if (!Array.isArray(packages) || !Array.isArray(extensions)) throw new Error('Invalid packages or extensions in settings.json');
  const userExtensions = safeDirectory(join(dir,'extensions'));
  if (['subagent','subagent.ts','subagent.js'].some(name => stat(join(userExtensions,name))) ||
      extensions.some(path => typeof path === 'string' && !path.startsWith('!') && example.test(path))) {
    throw new Error('Conflict: remove the old subagent example extension before using pi-subagents');
  }

  const root = join(dir,'npm/node_modules/pi-subagents');
  const entry = join(root,'bundle/index.js');
  const installed = installedPackage(root,entry,version);
  let declared = false, registered = false, web = false;
  for (const item of packages) {
    const source = typeof item === 'string' ? item : item?.source;
    if (typeof source !== 'string' || !source.trim() || source !== source.trim()) throw new Error('Invalid package source in settings.json');
    const filtered = typeof item === 'object' && Object.keys(item).some(key => key !== 'source');
    if (/^npm:pi-web-access(?:@|$)/.test(source)) {
      web = true;
    } else if (/^npm:pi-subagents(?:@|$)/.test(source)) {
      if (declared || filtered) throw new Error('Duplicate or filtered pi-subagents declaration');
      if (source !== `npm:pi-subagents@${version}` && !(source === 'npm:pi-subagents' && installed)) {
        throw new Error(`Expected pi-subagents@${version}; review the existing declaration and installation`);
      }
      declared = true;
      if (sources) sources.subagents = source;
    } else {
      const identity = packageIdentity(source,dir,checkout);
      if (identity === 'checkout') {
        if (registered || filtered) throw new Error('Duplicate or filtered Pi Setup checkout');
        registered = true;
        if (sources) sources.checkout = source;
      } else if (identity === 'conflict' || example.test(source)) {
        throw new Error('Conflicting pi-subagents source or different or obsolete Pi Setup checkout');
      }
    }
  }
  return {declared,installed,registered,web,entry};
}
