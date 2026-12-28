// Read-only descriptions of existing managed workflow evidence. These strings
// never carry private record contents and cannot authorize execution.
import {realpathSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {digest} from './gates.mjs';
import {implementationProjectClaimed,implementationProjectRoot,readWorkflowEvidence,requireWorkflowGitRoot} from './implementation.mjs';
import {inspectMilestoneBoundary} from './milestone.mjs';
import {milestoneId} from './milestone-plan.mjs';
import {exactKeys,validTestCounts} from './milestone-state.mjs';
import {inspectParallelMilestone} from './parallel.mjs';

const claimed = 'Project claimed; workflow status withheld.';
const unavailable = 'Workflow status unavailable.';
const hex = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const runId = value => typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const passed = counts => validTestCounts(counts) && counts.failed===0;
const taskPhases = new Set(['admitted','worker','tests','tested','reviewer','reviewed','final','checked','approved','blocked']);
const taskBlockReasons = new Set(['worker_not_completed','review_not_approved','corrections_exhausted','child_evidence_uncertain',
  'interrupted','child_not_dispatched','invalid_evidence_or_drift']);

function taskStatus(root,id) {
  const file = join(root,`${digest(id)}.json`);
  const recordLimit = 4096;
  const text = readWorkflowEvidence(file,recordLimit);
  if (text===undefined) return 'Task record not found.';
  const value = JSON.parse(text);
  if (!(JSON.stringify(value)===text && value?.version===1 && taskPhases.has(value.phase) && runId(value.run) &&
    [value.task,value.index,value.revision].every(hex) && typeof value.head==='string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value.head) &&
    Number.isInteger(value.attempt) && value.attempt>=0 && value.attempt<=3 && Array.isArray(value.children) &&
    value.children.length>=Math.max(0,value.attempt-1) && value.children.length<=2*value.attempt &&
    value.children.every(runId) && new Set(value.children).size===value.children.length)) return unavailable;
  const {phase,attempt,children,tests,verdict,finalTests,reason} = value;
  if (!(exactKeys(value,'version','run','task','attempt','phase','head','index','revision','children',
    ...(attempt ? ['tests','verdict','finalTests'] : []),...(phase==='blocked' ? ['reason'] : [])) &&
    (phase==='blocked' || (phase==='admitted')===(attempt===0)) &&
    (phase!=='blocked' || taskBlockReasons.has(reason)) &&
    (!attempt || (tests===null || validTestCounts(tests)) &&
      (verdict===null || ['approve','changes_requested','blocked'].includes(verdict) && passed(tests)) &&
      (finalTests===null || validTestCounts(finalTests) && verdict==='approve')) &&
    readWorkflowEvidence(file,recordLimit)===text)) return unavailable;
  if (phase!=='approved') return 'Task blocked or incomplete; not resumable. Inspect private evidence.';
  // The final attempt needs both child roles and two passing checks. Each
  // previous attempt consumed at least one child and at most two.
  if (children.length<attempt+1 || verdict!=='approve' || !passed(tests) || !passed(finalTests)) return unavailable;
  return 'Task has a recorded approval (historical only); not resumable.';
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
    default: return 'Milestone blocked; status unavailable.';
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
