// Read-only descriptions of existing managed workflow evidence. These strings
// never carry private record contents and cannot authorize execution.
import {realpathSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {digest} from './gates.mjs';
import {failureSummary} from './progress.mjs';
import {implementationProjectClaimed,implementationProjectRoot,readWorkflowEvidence,requireWorkflowGitRoot} from './implementation.mjs';
import {inspectMilestoneBoundary} from './milestone.mjs';
import {milestoneId} from './milestone-plan.mjs';
import {exactKeys} from './milestone-state.mjs';
import {validContract,validGate} from './check-contract.mjs';
import {inspectParallelMilestone} from './parallel.mjs';

const claimed = 'Project claimed; workflow status withheld.';
const unavailable = 'Workflow status unavailable.';
const hex = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const runId = value => typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
// Only called after the complete count/contract validation in readTaskRecord.
const passed = counts => counts?.failed===0;
const taskPhases = new Set(['admitted','worker','tests','tested','reviewer','reviewed','final','checked','approved','blocked']);
const clarificationStops = new Map([
  ['clarification_cancelled','Clarification cancelled, timed out or not approved.'],
  ['clarification_invalid','Invalid answer. Use one printable line of at most 4000 UTF-8 bytes.'],
  ['clarifications_exhausted','Requirements remain unclear after two answers.']
]);
const taskBlockReasons = new Set(['worker_not_completed','review_not_approved','corrections_exhausted','child_evidence_uncertain',
  'interrupted','child_not_dispatched','invalid_evidence_or_drift',...clarificationStops.keys()]);

const recovery = new Map([
  ['corrections_exhausted','No corrections remain. Inspect failed checks and review evidence; do not reset the budget.'],
  ['tests_failed','Initial checks failed. Inspect failing assertions privately.'],
  ['final_tests_failed','Final checks failed. The review cannot establish approval.'],
  ['review_not_approved','No approval. Reconcile the requirements with the private review evidence.'],
  ['child_not_dispatched','The child request was not sent. Check pinned roles, settings and workspace identity.'],
  ['invalid_evidence_or_drift','Compare HEAD, index and working changes with the approved baseline; inspect check and review evidence.'],
  ['out_of_scope','Compare changes to exact file ownership; preserve unexpected edits.'],
  ['required_output_missing','Compare required outputs with the actual diff.'],
  ['report_publication_failed','Inspect the report destination and private records. Do not republish automatically.'],
  ['checkpoint_unavailable','Check the private receipt chain and tip; never recreate a missing checkpoint.']
]);

export function implementationRecovery(reason) {
  const clarification = clarificationStops.get(reason);
  if (clarification) return `${clarification} ID spent; not resumable. Inspect the diff and private evidence. Resolve scope before proposing new work.`;
  if (reason==='interrupted' || reason==='child_evidence_uncertain') return 'Preserve the claim. Check native and test processes privately. Never replay uncertain work.';
  if (reason==='worker_not_completed') return 'Worker stopped. Check the supplied requirements for missing decisions; no chat history is shared.';
  return recovery.get(reason) ?? 'Preserve the diff and inspect private evidence. Do not reuse the ID or reset corrections.';
}

// The journal retains children across attempts, but resets all gate fields
// before each Worker. Each earlier attempt spent one or two children.
function coherentAttempt({phase,attempt,children,tests,verdict,finalTests,reason}) {
  if (!attempt) return phase==='admitted' || ['interrupted','invalid_evidence_or_drift'].includes(reason);
  const count = children.length, previous = attempt-1;
  const possible = (min,max=min) => count>=previous+min && count<=2*previous+max;
  // All non-null gate fields and their prerequisites have been validated.
  switch (phase) {
    case 'worker': return !tests && (possible(0) || count===attempt); // settled clarification
    case 'tests': return !tests && possible(1);
    case 'tested': return tests && !verdict && possible(1);
    case 'reviewer': return passed(tests) && !verdict && possible(1);
    case 'reviewed': return verdict && !finalTests && possible(2);
    case 'final': return verdict==='approve' && !finalTests && possible(2);
    case 'checked': return finalTests && possible(2);
    case 'approved': return passed(finalTests) && possible(2);
    case 'blocked':
      if (reason==='worker_not_completed') return !tests && possible(1);
      if (reason==='review_not_approved') return ['changes_requested','blocked'].includes(verdict) && possible(2);
      if (reason==='child_evidence_uncertain' || reason==='child_not_dispatched') {
        return !verdict && (tests ? passed(tests) && possible(1) : possible(0));
      }
      if (verdict) return possible(2);
      if (tests) return possible(1,tests.failed ? 1 : 2);
      return possible(0,1);
    default: return false;
  }
}

export function readTaskRecord(root,id) {
  const file = join(root,`${digest(id)}.json`);
  const recordLimit = 4096;
  const text = readWorkflowEvidence(file,recordLimit);
  if (text===undefined) return;
  const value = JSON.parse(text);
  const modern = value?.version===3 && validContract(value.contract,value.contract?.checks);
  if (!(JSON.stringify(value)===text && (value?.version===1 || modern) && taskPhases.has(value.phase) && runId(value.run) &&
    [value.task,value.index,value.revision].every(hex) && typeof value.head==='string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value.head) &&
    Number.isInteger(value.attempt) && value.attempt>=0 && value.attempt<=3 && Array.isArray(value.children) &&
    value.children.length>=Math.max(0,value.attempt-1) && value.children.length<=2*value.attempt &&
    value.children.every(runId) && new Set(value.children).size===value.children.length)) return null;
  const {phase,attempt,children,tests,verdict,finalTests,reason} = value;
  if (!(exactKeys(value,'version','run','task','attempt','phase','head','index','revision','children',...(modern ? ['contract'] : []),
    ...(attempt ? ['tests','verdict','finalTests'] : []),...(phase==='blocked' ? ['reason'] : [])) &&
    (phase==='blocked' || (phase==='admitted')===(attempt===0)) &&
    (phase!=='blocked' || taskBlockReasons.has(reason)) &&
    (!attempt || (tests===null || validGate(tests,value.contract)) &&
      (verdict===null || ['approve','changes_requested','blocked'].includes(verdict) && passed(tests)) &&
      (finalTests===null || validGate(finalTests,value.contract) && verdict==='approve')) &&
    coherentAttempt(value) && readWorkflowEvidence(file,recordLimit)===text)) return null;
  if (phase==='blocked' && clarificationStops.has(reason)) {
    if (!attempt || children.length!==attempt || tests!==null || verdict!==null || finalTests!==null ||
        (reason==='clarifications_exhausted')!==(attempt===3)) return null;
  }
  if (phase==='blocked' && reason==='corrections_exhausted' && (attempt!==3 ||
      !(tests?.failed || verdict==='changes_requested' || finalTests?.failed))) return null;
  return value;
}

function taskStatus(root,id) {
  const record = readTaskRecord(root,id);
  if (record===undefined) return 'Task record not found.';
  if (!record) return unavailable;
  if (record.phase==='approved') return 'Task has a recorded approval (historical only); not resumable.'+
    (record.contract ? ` Checks: ${record.contract.checks}.` : '');
  if (clarificationStops.has(record.reason)) return `Task blocked. ${implementationRecovery(record.reason)}`;
  const failure = failureSummary(record);
  if (failure) return `Task blocked or incomplete; not resumable. Last recorded attempt: ${record.attempt}; ${3-record.attempt} corrections remaining. ${failure}`;
  return 'Task blocked or incomplete; not resumable. Inspect private evidence.';
}

function milestoneRecovery(stop) {
  // V1 receipts do not distinguish a continuous budget stop from other
  // dispatch or evidence failures. Only the live result carries that cause.
  const failure = failureSummary(stop);
  if (['child_not_dispatched','invalid_evidence_or_drift'].includes(stop.reason)) {
    const guidance = 'Exact stop cause not recorded. Check the original invocation, metering evidence and limits, then dispatch records and workspace identity.';
    return failure ? `${guidance} ${failure}` : guidance;
  }
  return failure ?? implementationRecovery(stop.reason);
}

function milestoneStatus(cwd,agentDir,root,id) {
  const parallel = inspectParallelMilestone(cwd,agentDir,root,id);
  if (parallel) return parallel==='approved' ? 'Parallel milestone approved.' : 'Parallel milestone blocked; not resumable.';
  const boundary = inspectMilestoneBoundary(cwd,root,id);
  switch (boundary.phase) {
    case 'not started': return 'Milestone not started.';
    case 'paused': {
      const {done,total,remaining} = boundary;
      return `Milestone paused (${done}/${total} complete; ${remaining} correction${remaining===1 ? '' : 's'} remaining); resumable with fresh approval.`;
    }
    case 'approved': return 'Milestone approved.';
    default: return boundary.stop ? `Milestone blocked; not resumable. Historical evidence: ${boundary.remaining} corrections remaining. `+
      milestoneRecovery(boundary.stop) : 'Milestone blocked; status unavailable.';
  }
}

export function workflowStatus({cwd,agentDir,kind='project',id}={}) {
  if (!['project','task','milestone'].includes(kind) || (kind==='project' ? id!==undefined : !milestoneId(id)) ||
    typeof cwd!=='string' || !isAbsolute(cwd) || typeof agentDir!=='string' || !isAbsolute(agentDir)) {
    throw new Error('Invalid workflow status options');
  }
  let root;
  let status = unavailable;
  try {
    if (realpathSync.native(cwd)!==cwd) return unavailable;
    root = implementationProjectRoot(cwd,agentDir);
    if (implementationProjectClaimed(root)) return claimed;
    requireWorkflowGitRoot(cwd,{localObjects:kind==='milestone'});
    if (kind==='project') status = 'Project unclaimed; this does not establish safety.';
    else if (kind==='task') status = taskStatus(root,id);
    else status = milestoneStatus(cwd,agentDir,root,id);
  } catch { /* Never echo errors from private evidence or Git. */ }
  try {
    if (!root || implementationProjectRoot(cwd,agentDir)!==root) return unavailable;
    if (implementationProjectClaimed(root)) return claimed;
    return status;
  } catch { return unavailable; }
}
