// M5's v1 grammar and project path checks also govern M9 drafts.
import {lstatSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {DuplicateJsonMemberError,parseUniqueJson} from '../lib/json.mjs';
import {readLocal} from '../lib/transactions.mjs';
import {digest} from './gates.mjs';
import {exactKeys} from './milestone-state.mjs';
import {nativeFile,validChecks} from './check-contract.mjs';

export const milestoneId = value => typeof value==='string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
const fold = text => text.normalize('NFC').toLowerCase();
export const manifestLimit = 24*1024;
export class AdmissionError extends Error {}
export function admit(ok,message) { if (!ok) throw new AdmissionError(message); }

function validatePlan(plan,id) {
  const schema = plan?.version===1 ? exactKeys(plan,'version','id','tasks') :
    plan?.version===2 && exactKeys(plan,'version','id','checks','tasks') && validChecks(plan.checks) && plan.checks!=='node';
  admit(schema && plan.id===id &&
    Array.isArray(plan.tasks) && plan.tasks.length>0 && plan.tasks.length<=32,'Invalid milestone plan');
  const native = plan.checks?.split(',').some(name=>name==='swift' || name==='ios');
  const earlier = new Set();
  const paths = new Map();
  let files = 0;
  for (const task of plan.tasks) {
    admit(exactKeys(task,'id','criterion','dependsOn','files') && milestoneId(task.id) && !earlier.has(task.id) &&
      typeof task.criterion==='string' && task.criterion.trim() && Buffer.byteLength(task.criterion)<=1000 &&
      !/[\p{C}\p{Zl}\p{Zp}]/u.test(task.criterion) && Array.isArray(task.dependsOn) &&
      new Set(task.dependsOn).size===task.dependsOn.length && task.dependsOn.every(id=>earlier.has(id)) &&
      Array.isArray(task.files) && task.files.length>0 && (files+=task.files.length)<=128,'Invalid milestone task');
    earlier.add(task.id);
    for (const file of task.files) {
      admit(typeof file==='string' && file.length<=240,'Invalid owned path');
      const parts = file.split('/');
      admit(parts.every(part=>/^[A-Za-z0-9._-]+$/.test(part) && !part.endsWith('.') &&
        !['.git','.pi'].includes(fold(part))) && fold(parts[0])!=='milestones','Invalid owned path');
      admit(!native || fold(parts[0])!==nativeFile,'Native verification configuration is not a task output');
      addOwnedPath(parts,paths);
    }
  }
  return paths;
}

function* pathPrefixes(parts) {
  let name = '';
  for (let i=0;i<parts.length;i++) {
    name += (i ? '/' : '')+parts[i];
    yield [name,i===parts.length-1];
  }
}

function addOwnedPath(parts,paths) {
  for (const [name,leaf] of pathPrefixes(parts)) {
    const alias = fold(name), prior = paths.get(alias);
    admit(!prior || !leaf && !prior.leaf && prior.name===name,'Overlapping or aliased owned paths');
    paths.set(alias,{name,leaf});
  }
}

// Look at the actual directory spellings too, including ignored entries that
// are intentionally absent from the Git evidence inventory.
function projectEntry(cwd,name,directories,directoryLeaf) {
  const parts = name.split('/');
  let dir = cwd;
  for (let i=0;i<parts.length;i++) {
    const part = parts[i];
    if (!directories.has(dir)) {
      const aliases = new Map();
      for (const entry of readdirSync(dir)) {
        const key = fold(entry);
        aliases.set(key,aliases.has(key) ? null : entry);
      }
      directories.set(dir,aliases);
    }
    const spelling = directories.get(dir).get(fold(part));
    if (spelling===undefined) return;
    admit(spelling===part,'Aliased milestone path');
    dir = join(dir,part);
    const leaf = i===parts.length-1;
    const info = lstatSync(dir,{bigint:directoryLeaf && leaf});
    if (leaf && !directoryLeaf) {
      admit(info.isFile() && info.nlink===1,'Unsafe milestone file or link');
      return info;
    }
    admit(info.isDirectory(),'Unsafe milestone directory or link');
    if (leaf) return `${info.dev}:${info.ino}`;
  }
}

export const projectFile = (cwd,name,directories) => projectEntry(cwd,name,directories,false);
export const milestoneDirectory = (cwd,directories) => projectEntry(cwd,'milestones',directories,true);

function readPlan(text,id) {
  admit(typeof text==='string' && Buffer.byteLength(text)<=manifestLimit,'Invalid milestone manifest');
  const plan = parseManifest(text);
  id ??= plan?.id;
  admit(milestoneId(id),'Invalid milestone ID');
  const ownership = validatePlan(plan,id);
  return {plan,planDigest:digest(text),manifest:`milestones/${id}.json`,report:`milestones/${id}.report.json`,
    ownership,owned:plan.tasks.flatMap(task=>task.files)};
}

function parseManifest(text) {
  try { return parseUniqueJson(text); }
  catch (error) {
    throw new AdmissionError(error instanceof DuplicateJsonMemberError ? 'Duplicate milestone JSON member' : 'Invalid milestone JSON');
  }
}

export function loadPlan(cwd,id) {
  admit(milestoneId(id),'Invalid milestone ID');
  const manifest = `milestones/${id}.json`;
  const info = projectFile(cwd,manifest,new Map());
  admit(info && info.size<=manifestLimit,'Missing or oversized milestone manifest');
  return readPlan(readLocal(join(cwd,manifest)),id);
}

export function canonicalDraft(text) {
  const {plan:{version,id,checks,tasks}} = readPlan(text);
  const canonical = JSON.stringify({version,id,checks,tasks:tasks.map(({id,criterion,dependsOn,files})=>
    ({id,criterion,dependsOn,files}))},null,2)+'\n';
  return {...readPlan(canonical,id),text:canonical};
}

export function validateOwnedPaths(cwd,{owned,ownership},now,ignored,paths) {
  for (const file of owned) {
    admit(!ignored.has(file),'Owned files must not be Git-ignored');
    projectFile(cwd,file,paths);
  }
  for (const name of now.files.keys()) for (const [part,leaf] of pathPrefixes(name.split('/'))) {
    const owner = ownership.get(fold(part));
    admit(!owner || owner.name===part && owner.leaf===leaf,'Owned path aliases tracked or working files');
  }
}
