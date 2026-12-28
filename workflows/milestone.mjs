// One explicitly confirmed task per invocation. Child execution and evidence
// correlation remain the native adapter's responsibility, just as in M4.
import {writeFileSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {CheckInterruptedError,digest,ignoredPaths,maxReviewBytes,revision,sameGitIdentity} from './gates.mjs';
import {ChildNotDispatchedError,UncertainChildEvidenceError,claimImplementationProject,dispatchImplementationChild,
  implementationAttempt,implementationProjectClaimed,implementationProjectRoot,readWorkflowEvidence,requireWorkflowGitRoot} from './implementation.mjs';
import {AdmissionError,admit,loadPlan,milestoneId,projectFile,validateOwnedPaths} from './milestone-plan.mjs';
import {MilestoneCheckpointError,exactKeys,flushDirectory,maxCorrections,milestoneCheckpoint} from './milestone-state.mjs';

class TaskBoundaryError extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

function workspace(cwd,input,{review=false,published=false}={}) {
  const {manifest,report,planDigest,owned} = input;
  const paths = new Map();
  projectFile(cwd,manifest,paths);
  const hasReport = Boolean(projectFile(cwd,report,paths));
  const now = revision(cwd,{review,inventory:true});
  const entry = now.files.get(manifest);
  admit(entry?.tracked && entry.working?.endsWith(`:${planDigest}`),'Milestone manifest must match the committed plan');
  admit(hasReport===published && !now.files.has(report),'Milestone report must be absent and untracked before publication');
  const ignored = ignoredPaths(cwd,[...owned,report]);
  admit(ignored.has(report),'Milestone report destination must already be Git-ignored');
  validateOwnedPaths(cwd,input,now,ignored,paths);
  return now;
}

function requireSameTree(now,expected) {
  admit(sameGitIdentity(now,expected),'Milestone HEAD or index changed');
  if (expected.revision) admit(now.revision===expected.revision,'Milestone revision changed');
}

function requireCompletedScope(now,input,state) {
  const done = state?.tasks.length ?? 0;
  const priorFiles = new Set(input.plan.tasks.slice(0,done).flatMap(task=>task.files));
  const changes = JSON.parse(now.changes);
  admit(changes.length===priorFiles.size && changes.every(row=>priorFiles.has(row.path) &&
    row.indexMode===row.headMode && !Object.hasOwn(row,'indexEdits')),
    state ? 'Milestone checkpoint does not match completed scope' : 'Milestone requires a clean committed baseline');
}

function eligible(checkpoint,now,input,requestedTaskId) {
  const state = checkpoint.state;
  // An omitted task ID selects a task only from an existing verified pause.
  if (state || requestedTaskId===undefined) {
    admit(state?.phase==='paused','Milestone is not at a resumable task boundary');
    requireSameTree(now,{...state.start,revision:state.revision});
  }
  const task = input.plan.tasks[state?.tasks.length ?? 0];
  admit(task && (requestedTaskId===undefined || task.id===requestedTaskId),'Only the next milestone task can be invoked');
  requireCompletedScope(now,input,state);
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
  return JSON.stringify({version:1,id:input.plan.id,tasks,integrated:{verdict,revision,tests,finalTests},
    corrections:state.corrections,remainingCorrections:maxCorrections-state.corrections},null,2)+'\n';
}

// Inspection shares the M5 workspace, checkpoint and scope checks. Its result
// is informational only; execution always takes its own admission snapshot.
export function inspectMilestoneBoundary(cwd,root,id) {
  const input = loadPlan(cwd,id);
  const checkpoint = milestoneCheckpoint(root,input.plan,input.planDigest);
  const state = checkpoint.state;
  const phase = state?.phase ?? 'not started';
  if (!['not started','paused','approved'].includes(phase)) return {phase:'blocked'};
  const published = phase==='approved';
  const now = workspace(cwd,input,{review:true,published});
  if (published) {
    requireSameTree(now,{...state.start,revision:state.revision});
    requireCompletedScope(now,input,state);
    const expected = acceptanceReport(input,state);
    const report = readWorkflowEvidence(join(cwd,input.report),Buffer.byteLength(expected));
    admit(report===expected && digest(report)===state.reportDigest,'Milestone report does not match published evidence');
  } else eligible(checkpoint,now,input,state ? undefined : input.plan.tasks[0].id);
  checkpoint.verifySnapshot();
  return phase==='paused' ? {phase,done:state.tasks.length,total:input.plan.tasks.length,
    remaining:maxCorrections-state.corrections} : {phase};
}

function admissionFailure(error) {
  return new Error(error instanceof AdmissionError || error instanceof MilestoneCheckpointError ? error.message : 'Milestone input or workspace evidence is unsafe');
}

export const milestone = async options => executeMilestone(options,false);
export const resumeMilestone = async options => executeMilestone(options,true);

async function executeMilestone(options,resume) {
  const required = ['cwd','agentDir','id',...(resume ? [] : ['taskId']),'confirm','launch'];
  admit((exactKeys(options,...required) || exactKeys(options,...required,'signal')), 'Invalid milestone options');
  const {cwd,agentDir,id,confirm,launch,signal} = options;
  const requestedTaskId = resume ? undefined : options.taskId;
  admit(typeof cwd==='string' && isAbsolute(cwd) && typeof agentDir==='string' && isAbsolute(agentDir) &&
    milestoneId(id) && (resume || milestoneId(requestedTaskId)) && typeof confirm==='function' && typeof launch==='function' &&
    (signal===undefined || signal instanceof AbortSignal),'Invalid milestone options');
  admit(!signal?.aborted,'Milestone interrupted before admission');
  let root,input,preview,initial,taskId;
  try {
    root = implementationProjectRoot(cwd,agentDir);
    admit(!implementationProjectClaimed(root),'Managed project is already claimed');
    if (resume) requireWorkflowGitRoot(cwd,{localObjects:true});
    input = loadPlan(cwd,id);
    preview = milestoneCheckpoint(root,input.plan,input.planDigest);
    initial = workspace(cwd,input,{review:true});
    taskId = eligible(preview,initial,input,requestedTaskId).id;
    preview.verifySnapshot();
    admit(!implementationProjectClaimed(root),'Managed project is already claimed');
  } catch (error) { throw admissionFailure(error); }

  let confirmed;
  try { confirmed = await confirm({cwd,id,taskId,plan:structuredClone(input.plan),planDigest:input.planDigest,
    revision:initial.revision,corrections:preview.state?.corrections ?? 0,maxReviewBytes}); }
  catch { throw new Error('Milestone confirmation unavailable'); }
  admit(confirmed===true,'Milestone approval required');
  admit(!signal?.aborted,'Milestone interrupted before admission');
  let claim;
  try {
    admit(implementationProjectRoot(cwd,agentDir)===root,'Managed project state location changed');
    if (resume) requireWorkflowGitRoot(cwd,{localObjects:true});
    claim = claimImplementationProject(root);
  } catch { throw new Error('Managed project claim unavailable'); }

  let checkpoint,task,taskStart;
  try {
    checkpoint = milestoneCheckpoint(root,input.plan,input.planDigest);
    admit(checkpoint.fingerprint===preview.fingerprint,'Milestone checkpoint changed during confirmation');
    taskStart = workspace(cwd,input,{review:true});
    requireSameTree(taskStart,initial);
    task = eligible(checkpoint,taskStart,input,requestedTaskId);
    admit(task.id===taskId,'Milestone task changed during confirmation');
    admit(!signal?.aborted,'Milestone interrupted before admission');
    checkpoint.verify(claim);
  } catch (error) {
    try { claim.release(); } catch { throw new Error('Managed project claim changed'); }
    throw admissionFailure(error);
  }

  const result = (phase,fields) => ({phase,revision:checkpoint.state?.revision ?? initial.revision,
    corrections:checkpoint.state?.corrections ?? 0,...(resume ? {taskId} : {}),...fields});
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
      const text = acceptanceReport(input,checkpoint.state);
      const file = join(cwd,input.report);
      writeFileSync(file,text,{flag:'wx',mode:0o600,flush:true});
      flushDirectory(dirname(file));
      stable(checkpoint.state.revision,false,true);
      admit(readWorkflowEvidence(file,Buffer.byteLength(text))===text,'Milestone report changed during publication');
      append({kind:'published',revision:checkpoint.state.revision,reportDigest:digest(text)});
      return finish('approved',{report:input.report});
    }
  } catch (error) {
    if (signal?.aborted || error instanceof CheckInterruptedError) return retain('interrupted');
    if (error instanceof MilestoneCheckpointError) return retain('checkpoint_unavailable');
    return retain(publishing ? 'report_publication_failed' : 'invalid_evidence_or_drift');
  }
}
