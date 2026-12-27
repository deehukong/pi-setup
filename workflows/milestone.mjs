// One explicitly named task per invocation. Child execution and evidence
// correlation remain the native adapter's responsibility, just as in M4.
import {lstatSync,readdirSync,writeFileSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {readLocal} from '../lib/transactions.mjs';
import {CheckInterruptedError,digest,ignoredPaths,maxReviewBytes,revision} from './gates.mjs';
import {ChildNotDispatchedError,UncertainChildEvidenceError,claimImplementationProject,dispatchImplementationChild,
  implementationAttempt,implementationProjectRoot} from './implementation.mjs';
import {MilestoneCheckpointError,exactKeys,flushDirectory,maxCorrections,milestoneCheckpoint} from './milestone-state.mjs';

const token = value => typeof value==='string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
const fold = text => text.normalize('NFC').toLowerCase();
const manifestLimit = 24*1024;
class AdmissionError extends Error {}
class TaskBoundaryError extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}
function admit(ok,message) { if (!ok) throw new AdmissionError(message); }

function validatePlan(plan,id) {
  admit(exactKeys(plan,'version','id','tasks') && plan.version===1 && plan.id===id &&
    Array.isArray(plan.tasks) && plan.tasks.length>0 && plan.tasks.length<=32,'Invalid milestone plan');
  const earlier = new Set();
  const paths = new Map();
  let files = 0;
  for (const task of plan.tasks) {
    admit(exactKeys(task,'id','criterion','dependsOn','files') && token(task.id) && !earlier.has(task.id) &&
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
function projectFile(cwd,name,directories) {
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
    const info = lstatSync(dir);
    if (i===parts.length-1) {
      admit(info.isFile() && info.nlink===1,'Unsafe milestone file or link');
      return info;
    }
    admit(info.isDirectory(),'Unsafe milestone directory or link');
  }
}

function parseManifest(text) {
  let value;
  try { value = JSON.parse(text); } catch { throw new AdmissionError('Invalid milestone JSON'); }
  // JSON.parse accepts duplicate member names. Reject ambiguous commitments,
  // including keys that only coincide after decoding JSON escapes.
  const objects = [];
  for (const match of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]]/g)) {
    const [part] = match;
    if (part==='{') objects.push(new Set());
    else if (part==='[') objects.push(null);
    else if (part==='}' || part===']') objects.pop();
    else if (/^\s*:/.test(text.slice(match.index+part.length))) {
      const key = JSON.parse(part), members = objects.at(-1);
      admit(members && !members.has(key),'Duplicate milestone JSON member');
      members.add(key);
    }
  }
  return value;
}

function loadPlan(cwd,id) {
  const manifest = `milestones/${id}.json`;
  const info = projectFile(cwd,manifest,new Map());
  admit(info && info.size<=manifestLimit,'Missing or oversized milestone manifest');
  const text = readLocal(join(cwd,manifest));
  admit(typeof text==='string' && Buffer.byteLength(text)<=manifestLimit,'Invalid milestone manifest');
  const plan = parseManifest(text);
  const ownership = validatePlan(plan,id);
  return {plan,planDigest:digest(text),manifest,report:`milestones/${id}.report.json`,
    ownership,owned:plan.tasks.flatMap(task=>task.files)};
}

function workspace(cwd,input,{review=false,published=false}={}) {
  const {manifest,report,planDigest,owned,ownership} = input;
  const now = revision(cwd,{review,inventory:true});
  const paths = new Map();
  projectFile(cwd,manifest,paths);
  const entry = now.files.get(manifest);
  admit(entry?.tracked && entry.working?.endsWith(`:${planDigest}`),'Milestone manifest must match the committed plan');
  admit(Boolean(projectFile(cwd,report,paths))===published && !now.files.has(report),'Milestone report must be absent and untracked before publication');
  const ignored = ignoredPaths(cwd,[...owned,report]);
  admit(ignored.has(report),'Milestone report destination must already be Git-ignored');
  for (const file of owned) {
    admit(!ignored.has(file),'Owned files must not be Git-ignored');
    projectFile(cwd,file,paths);
  }
  for (const name of now.files.keys()) for (const [part,leaf] of pathPrefixes(name.split('/'))) {
    const owner = ownership.get(fold(part));
    admit(!owner || owner.name===part && owner.leaf===leaf,'Owned path aliases tracked or working files');
  }
  return now;
}

function requireSameTree(now,expected) {
  admit(now.head===expected.head && now.headRef===expected.headRef && now.index===expected.index &&
    now.indexFlags===expected.indexFlags,'Milestone HEAD or index changed');
  if (expected.revision) admit(now.revision===expected.revision,'Milestone revision changed');
}

function eligible(checkpoint,now,input,taskId) {
  const state = checkpoint.state;
  if (state) {
    admit(state.phase==='paused','Milestone is not at a resumable task boundary');
    requireSameTree(now,{...state.start,revision:state.revision});
  }
  const done = state?.tasks.length ?? 0;
  const task = input.plan.tasks[done];
  admit(task?.id===taskId,'Only the next milestone task can be invoked');
  const priorFiles = new Set(input.plan.tasks.slice(0,done).flatMap(task=>task.files));
  const changes = JSON.parse(now.changes);
  admit(changes.length===priorFiles.size && changes.every(row=>priorFiles.has(row.path)),
    state ? 'Milestone checkpoint does not match completed scope' : 'Milestone requires a clean committed baseline');
  return task;
}

const working = (now,path) => now.files.get(path)?.working ?? null;
function requireTaskDelta(before,after,taskStart,owned) {
  const paths = new Set([...before.files.keys(),...after.files.keys()]);
  for (const file of paths) if (!owned.has(file) && working(before,file)!==working(after,file)) {
    throw new TaskBoundaryError('out_of_scope');
  }
  for (const file of owned) if (working(taskStart,file)===working(after,file)) {
    throw new TaskBoundaryError('required_output_missing');
  }
}

function acceptanceReport(input,state) {
  const tasks = Object.fromEntries(input.plan.tasks.map(({id,criterion,dependsOn,files},i)=>{
    const {tests,finalTests,verdict,revision,corrections} = state.tasks[i];
    return [id,{criterionDigest:digest(criterion),dependsOn,files,tests,finalTests,verdict,revision,corrections}];
  }));
  const {tests,finalTests,verdict,revision} = state.tasks.at(-1);
  return {version:1,id:input.plan.id,tasks,integrated:{verdict,revision,tests,finalTests},
    corrections:state.corrections,remainingCorrections:maxCorrections-state.corrections};
}

function admissionFailure(error) {
  return new Error(error instanceof AdmissionError || error instanceof MilestoneCheckpointError ? error.message : 'Milestone input or workspace evidence is unsafe');
}

export async function milestone(options) {
  const required = ['cwd','agentDir','id','taskId','confirm','launch'];
  admit((exactKeys(options,...required) || exactKeys(options,...required,'signal')), 'Invalid milestone options');
  const {cwd,agentDir,id,taskId,confirm,launch,signal} = options;
  admit(typeof cwd==='string' && isAbsolute(cwd) && typeof agentDir==='string' && isAbsolute(agentDir) &&
    token(id) && token(taskId) && typeof confirm==='function' && typeof launch==='function' &&
    (signal===undefined || signal instanceof AbortSignal),'Invalid milestone options');
  admit(!signal?.aborted,'Milestone interrupted before admission');
  let root,input,preview,initial;
  try {
    root = implementationProjectRoot(cwd,agentDir);
    admit(!lstatSync(join(root,'active'),{throwIfNoEntry:false}),'Managed project is already claimed');
    input = loadPlan(cwd,id);
    preview = milestoneCheckpoint(root,input.plan,input.planDigest);
    initial = workspace(cwd,input,{review:true});
    eligible(preview,initial,input,taskId);
  } catch (error) { throw admissionFailure(error); }

  let confirmed;
  try { confirmed = await confirm({cwd,id,taskId,plan:structuredClone(input.plan),planDigest:input.planDigest,
    revision:initial.revision,corrections:preview.state?.corrections ?? 0,maxReviewBytes}); }
  catch { throw new Error('Milestone confirmation unavailable'); }
  admit(confirmed===true,'Milestone approval required');
  admit(!signal?.aborted,'Milestone interrupted before admission');
  let claim;
  try { claim = claimImplementationProject(root); }
  catch { throw new Error('Managed project claim unavailable'); }

  let checkpoint,task,taskStart;
  try {
    checkpoint = milestoneCheckpoint(root,input.plan,input.planDigest);
    admit(checkpoint.fingerprint===preview.fingerprint,'Milestone checkpoint changed during confirmation');
    taskStart = workspace(cwd,input,{review:true});
    requireSameTree(taskStart,initial);
    task = eligible(checkpoint,taskStart,input,taskId);
    admit(!signal?.aborted,'Milestone interrupted before admission');
    checkpoint.verify(claim);
  } catch (error) {
    try { claim.release(); } catch { throw new Error('Managed project claim changed'); }
    throw admissionFailure(error);
  }

  const result = (phase,fields) => ({phase,revision:checkpoint.state?.revision ?? initial.revision,
    corrections:checkpoint.state?.corrections ?? 0,...fields});
  const retain = reason => result('blocked',{reason});
  const finish = (phase,fields) => { checkpoint.verify(claim); claim.release(); return result(phase,fields); };
  const append = event => checkpoint.append(claim,event);
  let publishing = false;
  try {
    if (!checkpoint.state) {
      const {head,headRef,index,indexFlags,revision} = taskStart;
      append({kind:'start',version:1,id,run:claim.token,planDigest:input.planDigest,head,headRef,index,indexFlags,revision});
    }
    const owned = new Set(task.files);
    const policy = 'Respect project instructions. No delegation, staging, commits, publication or deployment.';
    const brief = `Approved milestone task ${task.id} (JSON data): ${JSON.stringify(task)}\n${policy}\n`+
      'Edit only the exact owned files listed in this task; leave earlier tasks and all other paths unchanged.';
    const cumulative = input.plan.tasks.slice(0,checkpoint.state.tasks.length+1);
    const reviewBrief = `Approved cumulative milestone requirements through task ${task.id} (JSON data): ${JSON.stringify(cumulative)}\n${policy}`;
    const stable = (expected,review=false,published=false) => {
      if (signal?.aborted) throw new CheckInterruptedError();
      const now = workspace(cwd,input,{review,published});
      requireSameTree(now,{...taskStart,revision:expected});
      return now;
    };
    let feedback = '';
    for (let attempt=1;;attempt++) {
      const current = checkpoint.state.revision;
      const before = stable(current);
      append({kind:'intent',taskId,attempt,revision:current,corrections:checkpoint.state.corrections+Number(attempt>1)});
      const children = [...checkpoint.state.children];
      const receipt = {kind:'settled',revision:current,tests:null,verdict:null,finalTests:null};
      let outcome;
      try {
        outcome = await implementationAttempt({cwd,signal,attempt,stable,brief,reviewBrief,feedback,
          save:(_phase,facts)=>Object.assign(receipt,facts),
          run:spec=>{
            if (signal?.aborted) throw new CheckInterruptedError();
            checkpoint.verify(claim);
            return dispatchImplementationChild(launch,spec,children);
          },afterWorker:after=>requireTaskDelta(before,after,taskStart,owned)});
      } catch (error) {
        if (error instanceof UncertainChildEvidenceError) return retain('child_evidence_uncertain');
        if (signal?.aborted || error instanceof CheckInterruptedError) return retain('interrupted');
        if (error instanceof MilestoneCheckpointError) return retain('checkpoint_unavailable');
        outcome = {reason:error instanceof TaskBoundaryError ? error.reason : error instanceof ChildNotDispatchedError ?
          'child_not_dispatched' : 'invalid_evidence_or_drift'};
      }
      if (signal?.aborted) return retain('interrupted');
      const reason = outcome.reason ?? (outcome.feedback && checkpoint.state.corrections===maxCorrections ? 'corrections_exhausted' : null);
      append({...receipt,outcome:outcome.approved ? 'approved' : reason ? 'blocked' : 'correctable',
        children:children.slice(checkpoint.state.children.length),reason});
      if (reason) return finish('blocked',{reason});
      if (outcome.feedback) { feedback = outcome.feedback; continue; }
      if (checkpoint.state.phase==='paused') return finish('paused');

      publishing = true;
      stable(checkpoint.state.revision);
      const text = JSON.stringify(acceptanceReport(input,checkpoint.state),null,2)+'\n';
      const file = join(cwd,input.report);
      writeFileSync(file,text,{flag:'wx',mode:0o600,flush:true});
      flushDirectory(dirname(file));
      stable(checkpoint.state.revision,false,true);
      admit(readLocal(file)===text,'Milestone report changed during publication');
      append({kind:'published',revision:checkpoint.state.revision,reportDigest:digest(text)});
      return finish('approved',{report:input.report});
    }
  } catch (error) {
    if (signal?.aborted || error instanceof CheckInterruptedError) return retain('interrupted');
    if (error instanceof MilestoneCheckpointError) return retain('checkpoint_unavailable');
    return retain(publishing ? 'report_publication_failed' : 'invalid_evidence_or_drift');
  }
}
