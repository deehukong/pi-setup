// Serial execution of explicitly confirmed scope. Child execution and native
// evidence correlation remain the adapter's responsibility, just as in M4.
import {writeFileSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {CheckInterruptedError,digest,ignoredPaths,maxReviewBytes,revision,sameGitIdentity} from './gates.mjs';
import {stage} from './progress.mjs';
import {managedChecks} from './managed-checks.mjs';
import {ChildNotDispatchedError,UncertainChildEvidenceError,claimImplementationProject,dispatchImplementationChild,
  implementationAttempt,implementationProjectClaimed,implementationProjectRoot,readWorkflowEvidence,requireWorkflowGitRoot,
  workflowEvidenceStamp} from './implementation.mjs';
import {AdmissionError,admit,loadPlan,milestoneId,projectFile,validateOwnedPaths} from './milestone-plan.mjs';
import {MilestoneCheckpointError,exactKeys,flushDirectory,maxCorrections,milestoneCheckpoint} from './milestone-state.mjs';

class TaskBoundaryError extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

class ContinuousBoundaryError extends Error {}
class ReportedUsageError extends Error {}

function continuousLimits(options) {
  // Read only own data entries, not a caller-supplied iterator or accessor.
  const {taskIds:ids,maxAttempts,maxTokens,assertSession} = options;
  const length = Array.isArray(ids) && Object.getOwnPropertyDescriptor(ids,'length')?.value;
  admit(Number.isSafeInteger(length) && length>=2 && length<=4 && Number.isSafeInteger(maxAttempts) && maxAttempts>=1 &&
    maxAttempts<=6 && Number.isSafeInteger(maxTokens) && maxTokens>=1 && maxTokens<=10000000 &&
    typeof assertSession==='function','Invalid continuous milestone options');
  const taskIds = Array.from({length},(_,i)=>Object.getOwnPropertyDescriptor(ids,i)?.value);
  admit(taskIds.every(milestoneId) && new Set(taskIds).size===taskIds.length,'Invalid continuous milestone task scope');
  return {taskIds,maxAttempts,maxTokens,assertSession};
}

const correctionsLeft = state => maxCorrections-(state?.corrections ?? 0);

function requireContinuousScope(batch,input,checkpoint) {
  const offset = checkpoint.state?.tasks.length ?? 0;
  const remaining = correctionsLeft(checkpoint.state);
  admit(batch.taskIds.every((id,i)=>input.plan.tasks[offset+i]?.id===id),
    'Continuous milestone scope must be the next contiguous tasks');
  admit(batch.maxAttempts>=1+remaining && batch.maxAttempts<=batch.taskIds.length+remaining,
    'Invalid continuous milestone attempt limit for the remaining corrections and scope');
}

// Reuse M4/M5 child correlation before accepting any metering or verdict. The
// adapter must recheck at its send boundary; the closure grants no later use.
export async function dispatchContinuousChild(launch,spec,children,verify) {
  verify();
  let child, checked = false, active = true, refused;
  const verifyDispatch = () => {
    if (!active || checked || refused) throw new ContinuousBoundaryError();
    try { verify(); }
    catch (error) { refused = error; throw error; }
    checked = true;
  };
  let output;
  try {
    output = await dispatchImplementationChild(async spec=>{
      try { return child = await launch(structuredClone(spec),verifyDispatch); }
      catch (error) {
        if (refused && error===refused) throw new ChildNotDispatchedError();
        throw error;
      } finally { active = false; }
    },spec,children,{strictData:true});
  } catch (error) {
    if (error instanceof ChildNotDispatchedError) {
      if (refused) throw refused;
      verify();
    }
    throw error;
  }
  if (!checked || refused) throw new UncertainChildEvidenceError();
  return {output,child};
}

export function milestoneWorkspace(cwd,input,{review=false,published=false}={}) {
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
  const header = state.start.contract ? {version:3,contract:state.start.contract} : {version:1};
  return JSON.stringify({...header,id:input.plan.id,tasks,integrated:{verdict,revision,tests,finalTests},
    corrections:state.corrections,remainingCorrections:maxCorrections-state.corrections},null,2)+'\n';
}

// Inspection shares the M5 workspace, checkpoint and scope checks. Its result
// is informational only; execution always takes its own admission snapshot.
export function inspectMilestoneBoundary(cwd,root,id) {
  const input = loadPlan(cwd,id);
  const checkpoint = milestoneCheckpoint(root,input.plan,input.planDigest);
  const state = checkpoint.state;
  const phase = state?.phase ?? 'not started';
  if (!['not started','paused','approved'].includes(phase)) {
    checkpoint.verifySnapshot();
    return {phase:'blocked',stop:checkpoint.blockedEvent,remaining:maxCorrections-state.corrections};
  }
  const published = phase==='approved';
  const now = milestoneWorkspace(cwd,input,{review:true,published});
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

export const milestone = async options => executeMilestone(options,'single');
export const resumeMilestone = async options => executeMilestone(options,'resume');
export const continuousMilestone = async options => executeMilestone(options,'continuous');

async function executeMilestone(options,mode) {
  const resume = mode==='resume', continuous = mode==='continuous';
  const required = ['cwd','agentDir','id','confirm','launch',...(continuous ? ['taskIds','maxAttempts','maxTokens','assertSession'] :
    resume ? [] : ['taskId'])];
  let batch;
  const validOptions = value => exactKeys(value,...required) || exactKeys(value,...required,'signal');
  if (continuous) {
    try {
      admit(options && typeof options==='object' && !Array.isArray(options),'Invalid milestone options');
      const fields = Object.getOwnPropertyDescriptors(options);
      admit(validOptions(fields) && Object.values(fields).every(field=>Object.hasOwn(field,'value')),'Invalid continuous milestone options');
      options = Object.fromEntries(Object.entries(fields).map(([key,field])=>[key,field.value]));
      batch = continuousLimits(options);
    } catch (error) { throw admissionFailure(error); }
  } else admit(validOptions(options),'Invalid milestone options');
  const {cwd,agentDir,id,confirm,launch,signal} = options;
  const assertSession = batch?.assertSession;
  const requestedTaskId = resume ? undefined : batch ? batch.taskIds[0] : options.taskId;
  admit(typeof cwd==='string' && isAbsolute(cwd) && typeof agentDir==='string' && isAbsolute(agentDir) &&
    milestoneId(id) && (resume || milestoneId(requestedTaskId)) && typeof confirm==='function' && typeof launch==='function' &&
    (signal===undefined || signal instanceof AbortSignal),'Invalid milestone options');
  admit(!signal?.aborted,'Milestone interrupted before admission');
  const session = () => {
    if (signal?.aborted) throw new CheckInterruptedError();
    try {
      const checked = assertSession();
      if (checked instanceof Promise) void Promise.prototype.catch.call(checked,()=>{});
      admit(typeof checked?.then!=='function','Milestone session guard must be synchronous');
    } catch { throw new AdmissionError('Milestone session changed or is unavailable'); }
    if (signal?.aborted) throw new CheckInterruptedError();
  };
  let root,input,preview,initial,firstTaskId;
  try {
    if (batch) session();
    root = implementationProjectRoot(cwd,agentDir);
    admit(!implementationProjectClaimed(root),'Managed project is already claimed');
    if (resume || batch) requireWorkflowGitRoot(cwd,{localObjects:true});
    input = loadPlan(cwd,id);
    preview = milestoneCheckpoint(root,input.plan,input.planDigest);
    initial = milestoneWorkspace(cwd,input,{review:true});
    firstTaskId = eligible(preview,initial,input,requestedTaskId).id;
    if (batch) requireContinuousScope(batch,input,preview);
    preview.verifySnapshot();
    admit(!implementationProjectClaimed(root),'Managed project is already claimed');
  } catch (error) { throw admissionFailure(error); }

  const gate = managedChecks(cwd,input.plan.checks);
  admit(!preview.state || preview.state.start.contract?.identity===gate.contract?.identity,'Milestone verification profile changed');
  let confirmed;
  try { confirmed = await confirm({cwd,id,taskId:firstTaskId,...gate.facts,plan:structuredClone(input.plan),planDigest:input.planDigest,
    revision:initial.revision,corrections:preview.state?.corrections ?? 0,maxReviewBytes,...(batch ? {
      taskIds:[...batch.taskIds],maxAttempts:batch.maxAttempts,maxTokens:batch.maxTokens,checkpoint:preview.fingerprint
    } : {})}); }
  catch { throw new Error('Milestone confirmation unavailable'); }
  admit(confirmed===true,'Milestone approval required');
  gate.assertCurrent();
  admit(!signal?.aborted,'Milestone interrupted before admission');
  let claim;
  try {
    if (batch) session();
    admit(implementationProjectRoot(cwd,agentDir)===root,'Managed project state location changed');
    if (resume || batch) requireWorkflowGitRoot(cwd,{localObjects:true});
    claim = claimImplementationProject(root);
  } catch { throw new Error('Managed project claim unavailable'); }

  const lock = join(root,'active');
  let checkpoint,task,taskStart,claimStamp;
  const verifyClaim = () => {
    if (batch && (!claimStamp || workflowEvidenceStamp(lock)!==claimStamp)) throw new MilestoneCheckpointError();
    checkpoint.verify(claim);
  };
  try {
    if (batch) claimStamp = workflowEvidenceStamp(lock);
    checkpoint = milestoneCheckpoint(root,input.plan,input.planDigest);
    admit(checkpoint.fingerprint===preview.fingerprint,'Milestone checkpoint changed during confirmation');
    taskStart = milestoneWorkspace(cwd,input,{review:true});
    requireSameTree(taskStart,initial);
    task = eligible(checkpoint,taskStart,input,requestedTaskId);
    admit(task.id===firstTaskId,'Milestone task changed during confirmation');
    if (batch) requireContinuousScope(batch,input,checkpoint);
    admit(!signal?.aborted,'Milestone interrupted before admission');
    verifyClaim();
  } catch (error) {
    try {
      if (batch && (!claimStamp || workflowEvidenceStamp(lock)!==claimStamp)) throw new MilestoneCheckpointError();
      claim.release();
    } catch { throw new Error('Managed project claim changed'); }
    throw admissionFailure(error);
  }

  const completed = [];
  let attempts = 0, tokens = 0;
  const result = (phase,fields) => ({phase,revision:checkpoint.state?.revision ?? initial.revision,
    corrections:checkpoint.state?.corrections ?? 0,...(resume ? {taskId:firstTaskId} : {}),
    ...(batch ? {completed,attempts,tokens,stop:phase==='approved' ? 'approved' : 'blocked'} : {}),...fields});
  const retain = reason => result('blocked',{reason});
  const finish = (phase,fields) => { verifyClaim(); claim.release(); return result(phase,fields); };
  const append = event => {
    if (batch) verifyClaim();
    checkpoint.append(claim,event);
  };
  const stable = (expected,review=false,published=false) => {
    if (signal?.aborted) throw new CheckInterruptedError();
    gate.assertCurrent();
    if (gate.contract && !batch) verifyClaim();
    try {
      if (batch) {
        session();
        admit(implementationProjectRoot(cwd,agentDir)===root,'Managed project state location changed');
        verifyClaim();
        requireWorkflowGitRoot(cwd,{localObjects:true});
      }
      const now = milestoneWorkspace(cwd,input,{review,published});
      requireSameTree(now,{...taskStart,revision:expected});
      if (batch) verifyClaim();
      return now;
    } catch (error) {
      if (!batch || error instanceof MilestoneCheckpointError || error instanceof CheckInterruptedError) throw error;
      throw new ContinuousBoundaryError();
    }
  };
  const tokenLimit = () => batch && tokens>=batch.maxTokens;
  function recordUsage(child) {
    let usage;
    try { usage = Object.getOwnPropertyDescriptor(child,'reportedTokens')?.value; }
    catch { throw new ReportedUsageError(); }
    if (!Number.isSafeInteger(usage) || usage<=0 || !Number.isSafeInteger(tokens+usage)) throw new ReportedUsageError();
    tokens += usage;
  }

  // Each task uses the original attempt and receipts. Only the authorization
  // to enter another verified task boundary is specific to continuous mode.
  async function runTask() {
    const owned = new Set(task.files);
    const policy = 'Respect project instructions. No delegation, staging, commits, publication or deployment.';
    const brief = `Approved milestone task ${task.id} (JSON data): ${JSON.stringify(task)}\n${policy}\n`+
      'Edit only the exact owned files listed in this task; leave earlier tasks and all other paths unchanged.';
    const cumulative = input.plan.tasks.slice(0,checkpoint.state.tasks.length+1);
    const reviewBrief = `Approved cumulative milestone requirements through task ${task.id} (JSON data): ${JSON.stringify(cumulative)}\n${policy}`;
    let feedback = '';
    for (let attempt=1;;attempt++) {
      if (batch && (attempts>=batch.maxAttempts || tokenLimit())) throw new ContinuousBoundaryError();
      const current = checkpoint.state.revision;
      const before = stable(current);
      append({kind:'intent',taskId:task.id,attempt,revision:current,corrections:checkpoint.state.corrections+Number(attempt>1)});
      attempts++;
      const children = [...checkpoint.state.children];
      const receipt = {kind:'settled',revision:current,tests:null,verdict:null,finalTests:null};
      let outcome,stop;
      try {
        outcome = await implementationAttempt({gate,signal,attempt,stable,brief,reviewBrief,feedback,remaining:correctionsLeft(checkpoint.state),
          bindReview:gate.contract ? evidence=>digest(JSON.stringify([claim.token,input.planDigest,task.id,attempt,evidence])) : undefined,
          save:(_phase,facts)=>Object.assign(receipt,facts),
          run:batch ? async spec=>{
            const verify = () => stable(receipt.revision);
            if (tokenLimit()) {
              verify();
              stop = 'token_limit';
              throw new ChildNotDispatchedError();
            }
            const {output,child} = await dispatchContinuousChild(launch,spec,children,verify);
            try { recordUsage(child); }
            finally { stable(spec.agent==='worker' ? undefined : receipt.revision); }
            return output;
          } : spec=>{
            if (signal?.aborted) throw new CheckInterruptedError();
            checkpoint.verify(claim);
            const verify = () => { checkpoint.verify(claim); stable(receipt.revision); };
            return dispatchImplementationChild(gate.contract ? child=>launch(child,verify) : launch,spec,children);
          },afterWorker:after=>requireTaskDelta(before,after,taskStart,owned)});
      } catch (error) {
        if (error instanceof UncertainChildEvidenceError || error instanceof MilestoneCheckpointError ||
            error instanceof CheckInterruptedError || error instanceof ContinuousBoundaryError) throw error;
        if (error instanceof ReportedUsageError) stop = 'usage_unavailable';
        outcome = {reason:error instanceof TaskBoundaryError ? error.reason : error instanceof ChildNotDispatchedError ?
          'child_not_dispatched' : 'invalid_evidence_or_drift'};
      }
      if (signal?.aborted) throw new CheckInterruptedError();
      if (batch) stable(receipt.tests || outcome.approved ? receipt.revision : undefined);
      let reason = outcome.reason ?? null;
      if (outcome.feedback && !reason) {
        if (checkpoint.state.corrections===maxCorrections) reason = 'corrections_exhausted';
        else if (tokenLimit()) { reason = 'child_not_dispatched'; stop = 'token_limit'; }
      }
      append({...receipt,outcome:outcome.approved ? 'approved' : reason ? 'blocked' : 'correctable',
        children:children.slice(checkpoint.state.children.length),reason});
      if (reason) return {reason,...(stop ? {stop} : {})};
      if (!outcome.feedback) return;
      feedback = outcome.feedback;
    }
  }

  let publishing = false;
  try {
    if (!checkpoint.state) {
      const {head,headRef,index,indexFlags,revision} = taskStart;
      append({kind:'start',version:1,...gate.record,id,run:claim.token,planDigest:input.planDigest,head,headRef,index,indexFlags,revision});
    }
    for (;;) {
      const blocked = await runTask();
      if (blocked) return finish('blocked',blocked);
      if (batch) completed.push(task.id);
      if (checkpoint.state.phase==='paused') {
        if (!batch) return finish('paused');
        const next = batch.taskIds[completed.length];
        const boundary = stable(checkpoint.state.revision,true);
        task = eligible(checkpoint,boundary,input,next);
        // Reserve an initial intent and all still-available shared corrections
        // before starting another task, even if they may not all be needed.
        const stop = tokenLimit() ? 'token_limit' : !next ? 'scope' :
          batch.maxAttempts-attempts < 1+correctionsLeft(checkpoint.state) ? 'attempt_limit' : undefined;
        if (stop) return finish('paused',{stop});
        taskStart = boundary;
        continue;
      }

      stage('publication');
      publishing = true;
      const final = stable(checkpoint.state.revision,continuous);
      if (batch) requireCompletedScope(final,input,checkpoint.state);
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
    if (error instanceof UncertainChildEvidenceError) return retain('child_evidence_uncertain');
    if (signal?.aborted || error instanceof CheckInterruptedError) return retain('interrupted');
    if (error instanceof MilestoneCheckpointError) return retain('checkpoint_unavailable');
    if (error instanceof ContinuousBoundaryError) return retain('invalid_evidence_or_drift');
    return retain(publishing ? 'report_publication_failed' : 'invalid_evidence_or_drift');
  }
}
