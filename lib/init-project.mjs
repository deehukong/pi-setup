import {constants, closeSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdtempSync, openSync, readdirSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkout,defaultAgentDirectory} from '../config/paths.mjs';
import {readLocal, safeDirectory, targetDirectory} from './transactions.mjs';

const documents = ['AGENTS.md','REQUIREMENTS.md','ARCHITECTURE.md','DECISIONS.md','EXECUTION.md'];
const alternativeInstructions = ['AGENTS.override.md','AGENTS.override.MD','CLAUDE.md','CLAUDE.MD'];
const templates = join(checkout,'templates/project');
const lstat = path => lstatSync(path,{bigint:true,throwIfNoEntry:false});
const identity = info => info && `${info.dev}:${info.ino}`;
const directoryId = info => info?.isDirectory() ? identity(info) : undefined;
const stamp = info => info && `${identity(info)}:${info.ctimeNs}`;

function protectedDirectoryId(path) {
  // Resolve aliases, including a symlinked custom agent directory.
  try { return directoryId(statSync(path,{bigint:true,throwIfNoEntry:false})); }
  catch (error) { if (!['ENOTDIR','ELOOP'].includes(error.code)) throw error; }
}

function agentDirectoryForms(agent, home) {
  // Tier commands use filesystem paths; Pi also accepts home-relative paths and file URLs.
  const paths = [agent,resolve(agent)];
  if (agent === '~') paths.push(home);
  else if (agent.startsWith('~/')) {
    const expanded = home+agent.slice(1);
    paths.push(expanded,resolve(expanded));
  } else if (/^file:\/\//i.test(agent)) {
    try {
      const path = fileURLToPath(agent);
      if (path.includes('\0')) throw new Error();
      paths.push(path);
    } catch { throw new Error('Invalid PI_CODING_AGENT_DIR file URL'); }
  }
  return paths;
}

function markedPiProfile(dir) {
  const state = join(dir,'pi-setup');
  // Receipts identify prior CLI targets even with no current environment override.
  return lstat(state)?.isDirectory() && ['ownership.json','bootstrap.json'].some(name => lstat(join(state,name))?.isFile());
}

function projectDirectory(project) {
  if (!project?.trim()) throw new Error('Select an existing directory with --project DIR');
  if (project.split('/').includes('..')) throw new Error('Ambiguous project traversal: use a path without ..');
  const selected = targetDirectory(project);
  const id = directoryId(lstat(selected));
  if (!id) throw new Error('Project must be an existing directory');
  const dir = realpathSync.native(selected);
  const home = homedir();
  if (dir === dirname(dir) || id === protectedDirectoryId(home)) throw new Error('Project must not be the filesystem root or home');

  const configDirs = [join(home,'.pi'),defaultAgentDirectory(),join(home,'.config','pi')];
  const agent = process.env.PI_CODING_AGENT_DIR;
  if (agent) configDirs.push(...agentDirectoryForms(agent,home));
  if (process.env.XDG_CONFIG_HOME) configDirs.push(join(process.env.XDG_CONFIG_HOME,'pi'));
  const configIds = new Set([...new Set(configDirs)].map(protectedDirectoryId).filter(Boolean));
  for (let part = dir; ; part = dirname(part)) {
    if (['.git','.pi'].includes(basename(part).toLowerCase()) || configIds.has(directoryId(lstat(part))) || markedPiProfile(part)) {
      throw new Error('Project must not be within a .git, .pi or Pi configuration directory');
    }
    if (part === dirname(part)) break;
  }
  return {dir,id};
}

function inspectDocuments(dir, names = new Set(readdirSync(dir))) {
  const aliases = new Set([...names].filter(name => !documents.includes(name)).map(name => name.toUpperCase()));
  return new Map(documents.map(name => {
    const info = lstat(join(dir,name));
    if (aliases.has(name.toUpperCase()) || names.has(name) !== Boolean(info)) throw new Error(`Ambiguous filename or concurrent change: ${name}`);
    if (info && (!info.isFile() || info.nlink !== 1n)) throw new Error(`Unsafe file or link: ${name}`);
    return [name,stamp(info)];
  }));
}

function inspectProjectDocuments(dir) {
  const names = new Set(readdirSync(dir));
  const state = inspectDocuments(dir,names);
  if (!state.get('AGENTS.md')) {
    for (const name of alternativeInstructions) {
      const info = lstat(join(dir,name));
      // Do not follow project instruction links or read their contents.
      if (info?.isFile() || info?.isSymbolicLink()) {
        const alternative = names.has(name) ? name : [...names].find(entry => entry.toLowerCase() === name.toLowerCase()) ?? name;
        return {state,alternative};
      }
    }
  }
  return {state};
}

function applyMissing(dir, id, {before, alternative, missing, sources}) {
  function checkDestinations() {
    const current = inspectProjectDocuments(dir);
    if (current.alternative !== alternative) throw new Error('Project instructions changed during apply');
    for (const [file,existing] of current.state) {
      if (existing !== before.get(file)) throw new Error(`Destination changed during apply: ${file}`);
    }
  }
  function checkProject() {
    if (safeDirectory(dir) !== dir || directoryId(lstat(dir)) !== id) throw new Error('Project directory changed during apply');
  }
  let stage, stageId, temp, projectFd, failure;
  const created = [];
  function checkStage() {
    checkProject();
    if (!stageId || directoryId(lstat(stage)) !== stageId) throw new Error('Staging directory changed during apply');
  }
  function removeTemp() {
    if (!temp) return;
    checkStage();
    if (identity(lstat(temp.path)) !== temp.id) throw new Error('Staged file changed during apply');
    unlinkSync(temp.path);
    temp = undefined;
  }
  try {
    checkProject();
    // Keep the original inode alive so a replaced directory cannot reuse it.
    projectFd = openSync(dir,constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    if (directoryId(fstatSync(projectFd,{bigint:true})) !== id) throw new Error('Project directory changed during apply');
    checkProject();
    checkDestinations();
    checkProject();
    stage = mkdtempSync(join(dir,'.pi-setup-init-'));
    stageId = directoryId(lstat(stage));
    for (const name of missing) {
      checkStage();
      const path = join(stage,name);
      const fd = openSync(path,'wx',0o644);
      try {
        temp = {path,id:identity(fstatSync(fd,{bigint:true}))};
        writeFileSync(fd,sources.get(name));
        fsyncSync(fd);
      } finally { closeSync(fd); }

      checkStage();
      checkDestinations();
      checkStage();
      const staged = lstat(path);
      if (identity(staged) !== temp.id || staged.nlink !== 1n) throw new Error('Staged file changed during apply');
      const dest = join(dir,name);
      linkSync(path,dest); // Atomic no-replace; the staged bytes are complete.
      created.push(name);
      const publishedId = temp.id;
      removeTemp();
      const published = lstat(dest);
      if (identity(published) !== publishedId || published.nlink !== 1n) throw new Error(`Destination changed during apply: ${name}`);
      before.set(name,stamp(published));
    }
  } catch (error) { failure = error.message; }
  finally {
    try {
      if (stage) {
        removeTemp();
        checkStage();
        rmdirSync(stage);
      }
    } catch (error) {
      failure = [failure,`Could not safely clean staging directory ${stage}: ${error.message}`].filter(Boolean).join('. ');
    } finally { if (projectFd !== undefined) closeSync(projectFd); }
  }
  if (failure) {
    const published = created.length ? `Published before stopping: ${created.join(', ')}.` : 'No documents published.';
    throw new Error(`${failure}\n${published} Preserve project files, inspect any remaining staging directory, and preview before retrying.`);
  }
  console.log(`Created: ${created.join(', ')}`);
}

export function initProject(project, apply) {
  const {dir,id} = projectDirectory(project);
  const sourceDir = safeDirectory(templates);
  const sourceFiles = inspectDocuments(sourceDir);
  const sources = new Map([...sourceFiles].map(([name,found]) => {
    const text = found && readLocal(join(sourceDir,name));
    if (!text) throw new Error(`Missing or empty template: ${name}`);
    return [name,text]; // readLocal verifies a lossless UTF-8 round trip.
  }));
  const {state:before,alternative} = inspectProjectDocuments(dir);
  const missing = [];
  console.log(`Project: ${dir}`);
  for (const [name,existing] of before) {
    if (existing) console.log(`Preserve: ${name}`);
    else if (name === 'AGENTS.md' && alternative) console.log(`Skip: ${name}; existing project instructions in ${alternative}`);
    else {
      console.log(`Create: ${name}`);
      missing.push(name);
    }
  }
  if (!missing.length) return 0;
  if (!apply) {
    console.log('Preview only. Use --apply to create missing project documents.');
    return 1;
  }
  applyMissing(dir,id,{before,alternative,missing,sources});
  return 0;
}
