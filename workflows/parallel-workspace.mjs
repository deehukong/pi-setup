// Validate the checkout and retained native worktrees; the host never allocates one.
import {spawnSync} from 'node:child_process';
import {lstatSync,realpathSync} from 'node:fs';
import {basename,dirname,isAbsolute,join,normalize,sep} from 'node:path';
import {safeDirectory} from '../lib/transactions.mjs';
import {digest,ignoredPaths,maxReviewBytes,revision} from './gates.mjs';
import {readWorkflowEvidence,requireWorkflowGitRoot} from './implementation.mjs';
import {admit,projectFile,validateOwnedPaths} from './milestone-plan.mjs';
import {milestoneWorkspace} from './milestone.mjs';

const stat = path => lstatSync(path,{throwIfNoEntry:false,bigint:true});
const identity = info => info && `${info.dev}:${info.ino}`;
const textMode = 0o100644n;
const textLimit = 8*1024*1024;
const patchLimit = 1024*1024;
const decode = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const inside = (path,root) => path===root || path.startsWith(root.endsWith(sep) ? root : root+sep);
const overlap = (a,b) => inside(a,b) || inside(b,a);
export const parallelPath = value => typeof value==='string' && isAbsolute(value) && normalize(value)===value &&
  (value==='/' || !value.endsWith(sep)) && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value);

function canonicalDirectory(path) {
  admit(safeDirectory(path)===path,'Unsafe parallel directory');
  // Check the actual spelling even if the native worktree base does not exist yet.
  for (let dir=path;;dir=dirname(dir)) {
    const info = stat(dir);
    if (!info) continue;
    admit(realpathSync.native(dir)===dir,'Unsafe parallel directory');
    return dir===path ? identity(info) : undefined;
  }
}

function git(cwd,args,{input,maxBuffer=textLimit,requireQuiet=false}={}) {
  const result = spawnSync('git',['--no-optional-locks','--no-replace-objects','-c','core.fsmonitor=false',...args],{
    cwd,env:{...process.env,GIT_NO_LAZY_FETCH:'1'},timeout:15000,killSignal:'SIGKILL',maxBuffer,input,
    stdio:[input ? 'pipe' : 'ignore','pipe','pipe']
  });
  admit(!result.error && result.status===0 && (!requireQuiet || !result.stderr.length),'Parallel Git evidence unavailable');
  return result.stdout;
}
const gitText = (cwd,...args) => decode.decode(git(cwd,args));

export function parallelGit(cwd,agentDir) {
  const root = canonicalDirectory(cwd);
  canonicalDirectory(agentDir);
  const worktrees = join(dirname(cwd),'worktrees',basename(cwd));
  admit(!overlap(cwd,agentDir) && !overlap(worktrees,cwd) && !overlap(worktrees,agentDir),'Unsafe parallel directory layout');
  canonicalDirectory(worktrees);
  admit(!Object.keys(process.env).some(key=>/^GIT_(?:ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|SHALLOW_FILE)$/.test(key)),
    'Unsafe Git object access');
  requireWorkflowGitRoot(cwd,{localObjects:true});
  const common = join(cwd,'.git');
  const local = canonicalDirectory(common);
  admit(root && local && gitText(cwd,'rev-parse','--absolute-git-dir','--path-format=absolute','--git-common-dir',
    '--is-bare-repository','--is-shallow-repository')===`${common}\n${common}\nfalse\nfalse\n` &&
    !stat(join(common,'objects','info','alternates')),'Parallel milestone requires a full ordinary Git checkout');
  return {common,worktrees,identity:`${root}:${local}`};
}

function ownedParents(cwd,files) {
  return [...new Set(files.map(file=>dirname(join(cwd,file))))].map(parent=>{
    const id = canonicalDirectory(parent);
    admit(id,'Owned files need existing parent directories');
    return id;
  });
}

const conversionAttributes = new Set(['text','eol','crlf','ident']);
function requireUnconvertedPaths(cwd,files) {
  const message = 'Parallel owned paths must not use Git checkout transformations';
  const config = (...args) => decode.decode(git(cwd,['config','--null',...args],{maxBuffer:8192,requireQuiet:true}));
  admit(config('--type=bool-or-str','--default=false','--get','core.autocrlf')==='false\0',message);
  // core.eol can select an ending only after text conversion is enabled.
  admit(['native\0','lf\0','crlf\0'].includes(config('--default=native','--get','core.eol').toLowerCase()),message);

  // --all omits truly unspecified attributes, but includes literal values
  // such as filter=unspecified. Reject ambiguous `unset` for string drivers too.
  const fields = decode.decode(git(cwd,['check-attr','--all','-z','--stdin'],{
    input:files.join('\0')+'\0',maxBuffer:patchLimit,requireQuiet:true
  })).split('\0');
  const owned = new Set(files), seen = new Set();
  const invalid = 'Invalid parallel Git attribute evidence';
  admit(fields.pop()==='' && fields.length%3===0,invalid);
  for (let i=0;i<fields.length;i+=3) {
    const [file,name,value] = fields.slice(i,i+3), key = `${file}\0${name}`;
    admit(owned.has(file) && /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/.test(name) && !seen.has(key),invalid);
    seen.add(key);
    admit(name!=='filter' && name!=='working-tree-encoding' &&
      (!conversionAttributes.has(name) || value==='unset'),message);
  }
}

function textFile(cwd,file,expected) {
  const path = join(cwd,file);
  const info = stat(path);
  if (!info && !expected) return;
  admit(info?.mode===textMode && info.nlink===1n,'Parallel outputs must be regular 0644 text files');
  const text = readWorkflowEvidence(path,textLimit);
  admit(typeof text==='string' && !text.includes('\0') && `${textMode}:${digest(text)}`===expected,'Unsupported parallel text evidence');
}

export function parallelSource(cwd,input,{published=false,baseline=false}={}) {
  admit(input.owned.every(file=>basename(file).toLowerCase()!=='.gitattributes'),'Parallel tasks cannot own .gitattributes files');
  const now = milestoneWorkspace(cwd,input,{review:true,published});
  const parents = ownedParents(cwd,input.owned);
  if (baseline) {
    admit(now.changes==='[]','Parallel milestone requires a clean committed baseline');
    for (const file of input.owned) textFile(cwd,file,now.files.get(file)?.working);
  }
  requireUnconvertedPaths(cwd,input.owned);
  return {...now,parents};
}

// Compare the raw source postimages, independently of Git apply's interpretation.
export const outputDigest = (now,task) => digest(JSON.stringify(task.files.map(file=>[file,now.files.get(file)?.working])));
export function requireParallelOutputs(cwd,input,now,ready) {
  admit(ready && digest(now.changes)===ready.changesDigest && input.plan.tasks.every((task,i)=>
    outputDigest(now,task)===ready.outputs[i]),'Parallel outputs changed');
  for (const file of input.owned) textFile(cwd,file,now.files.get(file)?.working);
}

export const lanePath = (gitRoot,runId) => join(gitRoot.worktrees,`pi-worktree-${runId}-s0-0`);

function laneProvenance(cwd,gitRoot,lane) {
  const {worktreePath:path,branch,baseCommit} = lane;
  const linked = join(gitRoot.common,'worktrees',basename(path));
  const worktreeIdentity = canonicalDirectory(path);
  const linkedIdentity = canonicalDirectory(linked);
  admit(worktreeIdentity && linkedIdentity && readWorkflowEvidence(join(path,'.git'),8192)===`gitdir: ${linked}\n` &&
    readWorkflowEvidence(join(linked,'gitdir'),8192)===`${join(path,'.git')}\n`,'Invalid native worktree location');
  requireWorkflowGitRoot(path,{localObjects:true});
  const ref = `refs/heads/${branch}`;
  admit(gitText(path,'rev-parse','--absolute-git-dir','--path-format=absolute','--git-common-dir',
    '--symbolic-full-name','HEAD')===`${linked}\n${gitRoot.common}\n${ref}\n` &&
    gitText(path,'rev-parse','--verify','HEAD^{commit}')===`${baseCommit}\n`,'Invalid native worktree Git identity');
  const record = `worktree ${path}\0HEAD ${baseCommit}\0branch ${ref}`;
  const registered = gitText(cwd,'worktree','list','--porcelain','-z').split('\0\0');
  admit(registered.filter(entry=>entry.startsWith(`worktree ${path}\0`)).length===1 && registered.includes(record),
    'Invalid native worktree registration');
  return `${worktreeIdentity}:${linkedIdentity}`;
}

const diffArgs = ['--cached','--no-ext-diff','--no-textconv','--no-color','--no-renames'];
export function observeParallelLane(cwd,gitRoot,input,task,lane) {
  const path = lane.worktreePath;
  const location = laneProvenance(cwd,gitRoot,lane);
  requireUnconvertedPaths(path,task.files);
  const now = revision(path,{review:true,inventory:true});
  const patch = git(path,['diff',...diffArgs,'HEAD','--'],{maxBuffer:patchLimit});
  admit(patch.length<=patchLimit && digest(patch)===lane.patchDigest && now.head===lane.baseCommit,
    'Native patch does not match the retained worktree');
  const rows = JSON.parse(now.changes), owned = new Set(task.files);
  const stamp = digest(JSON.stringify([location,now.head,now.headRef,now.index,now.indexFlags,now.revision]));
  // Known scope violations are terminal, but do not make dispatch uncertain.
  const stopped = reason => ({stamp,reason});
  if (rows.some(row=>!owned.has(row.path))) return stopped('out_of_scope');
  if (lane.structuredOutput.status!=='completed') return stopped('worker_not_completed');
  if (rows.length!==owned.size) return stopped('required_output_missing');
  admit(rows.every(row=>(row.headMode===null || row.headMode==='100644') && row.indexMode==='100644' &&
    row.worktreeMode==='100644' && row.indexEdits==='same as worktree' && Array.isArray(row.worktreeEdits)),
    'Unsupported native output');
  const ignored = ignoredPaths(path,task.files);
  if (ignored.size) return stopped('out_of_scope');
  validateOwnedPaths(path,{...input,owned:task.files},now,ignored,new Map());
  for (const file of task.files) {
    admit(projectFile(path,file,new Map()),'Missing native output');
    textFile(path,file,now.files.get(file)?.working);
  }
  // Insist the captured ordinary diff is already a standard text patch.
  // This rules out binary-only summaries and nonstandard prefixes without
  // interpreting paths or hunks from the patch artifact.
  const standard = git(path,['-c','diff.suppressBlankEmpty=false','diff',...diffArgs,'--text','--no-relative',
    '--src-prefix=a/','--dst-prefix=b/','--line-prefix=','HEAD','--'],{maxBuffer:patchLimit});
  admit(patch.length && patch.equals(standard),'Unsupported native text patch');
  const changes = rows.map(({path,headMode,worktreeMode,worktreeEdits})=>({path,headMode,indexMode:headMode,worktreeMode,worktreeEdits}));
  return {stamp,patch,changes,output:outputDigest(now,task)};
}

export function combinedParallelOutput(observed) {
  const changes = JSON.stringify(observed.flatMap(lane=>lane.changes).sort((a,b)=>a.path<b.path ? -1 : a.path>b.path ? 1 : 0));
  admit(Buffer.byteLength(changes)<=maxReviewBytes,'Combined parallel review evidence is too large');
  return {patch:Buffer.concat(observed.map(lane=>lane.patch)),ready:{changesDigest:digest(changes),outputs:observed.map(lane=>lane.output)}};
}

export function applyParallelPatch(cwd,patch,checkOnly) {
  git(cwd,['-c','apply.ignoreWhitespace=false','apply','--whitespace=nowarn',...(checkOnly ? ['--check'] : []),'-'],{input:patch});
}
