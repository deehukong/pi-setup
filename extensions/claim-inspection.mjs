// A claim is never a process handle. Inspect only an explicitly named task
// matching its token. Do not enumerate private state or invoke native status
// (which can itself write recovery artifacts on the pinned version).
import {nativeRunsRoot} from '../config/paths.mjs';
import {isAbsolute,join} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {implementationJournalPath,implementationProjectClaimed,implementationProjectRoot,readWorkflowEvidence,
  requireWorkflowGitRoot,workflowEvidenceStamp} from '../workflows/implementation.mjs';
import {milestoneId} from '../workflows/milestone-plan.mjs';
import {readTaskRecord} from '../workflows/status.mjs';
import {correlateRecordedChild,isRunId,readWorkflowArtifact,requireChildClosure,requireStableTemp,workflowArtifactDirectory} from './workflow-rpc.mjs';

const uncertain = 'Overall termination uncertain. Preserve the claim, changes and private evidence. Check native children and test processes with the operator; do not retry or clear the claim.';
const unknown = `Project claimed; cannot correlate this task. ${uncertain}`;

// Status may omit a model selection present in the receipt. Each projection
// must independently identify exactly the same completed parent and child.
function matchesInventory(inventory,parent,id,key,role) {
  const rows = inventory?.children;
  return inventory?.version===1 && inventory.workflowRunId===parent.runId &&
    inventory.parentToolCallId===parent.toolCallId && inventory.inventoryComplete===true &&
    inventory.workflowState==='completed' && Array.isArray(rows) && rows.length===1 &&
    rows[0]?.runId===id && rows[0].childId===key && rows[0].agent===role && rows[0].state==='completed';
}

// Match the pinned single-child session layout as strings only. Never open
// or resolve paths from private projections, even if all copies agree.
function matchesSession(status,receipt,child,value) {
  const {sessionRoot,sessionId} = status;
  if (!isAbsolute(sessionRoot) || sessionId!==`${sessionRoot}.jsonl` || child.sessionId!==sessionId) return false;
  const root = join(sessionRoot,child.runId), file = join(root,'run-0','session.jsonl');
  const name = child.steps[0].sessionName;
  return child.sessionFile===file && child.sessionDir===join(root,`async-${child.runId}`) &&
    typeof name==='string' && name.length>0 && Array.isArray(value.results) && value.results.length===1 &&
    [status.workflowChildren.children[0],receipt.workflowChildren.children[0],status.steps[0],child.steps[0],value.results[0]]
      .every(row=>row?.sessionFile===file && row.sessionName===name);
}

// Only the last *recorded* child, never a later possibly unacknowledged
// dispatch. This is not a substitute for the live adapter's complete proof.
export function recordedTermination(cwd,root,record,{child,childProof,status,receipt}) {
  try {
    const {attempt,children,phase,reason,tests,verdict} = record;
    const id = children.at(-1), parent = child.parentWorkflowRunId;
    if (!isRunId(id) || !isRunId(parent) || parent===id || children.length<attempt) return false;
    // Derive the expected role from the validated journal, never from the
    // child being checked. Withhold closure for ambiguous blocked snapshots.
    const role = verdict ? 'reviewer' : 'worker';
    const key = `${role}-${attempt}`;
    const value = correlateRecordedChild({status,receipt,child,spec:{key,agent:role}});
    if (verdict) {
      if (children.length<=attempt || value.structuredOutput.verdict!==verdict) return false;
    } else {
      const dispatched = ['tests','tested','reviewer'].includes(phase) || reason==='interrupted' && !tests ||
        tests && (tests.failed || ['child_evidence_uncertain','child_not_dispatched'].includes(reason));
      if (!dispatched || value.structuredOutput.status!=='completed') return false;
    }
    // The step snapshot predates closure. Compare the run-level projection
    // with the proof file, not the step or a fabricated live RPC response.
    requireChildClosure(child.processTerminal,childProof,id);
    const resource = receipt.resource;
    if (![status.workflowChildren,receipt.workflowChildren].every(row=>matchesInventory(row,status,id,key,role))) return false;
    const selection = status.workflowChildren.children[0].model;
    const request = /^rpc-spawn-(.+)$/.exec(status.toolCallId)?.[1];
    return Boolean(child.runId===id && child.cwd===cwd && status.runId===parent &&
      value.asyncDir===join(root,id) && status.workflowReceiptPath===join(root,parent,'workflow-receipt.json') &&
      receipt.version===1 && receipt.workflowRunId===parent && receipt.state==='complete' &&
      matchesSession(status,receipt,child,value) && (selection===undefined || selection===receipt.workflowChildren.children[0].model) &&
      isRunId(request) && resource?.name===`pi-setup.implementation.${request}` &&
      equal(status.workflow.resource,resource));
  } catch { return false; }
}

function lastClosure(cwd,record) {
  const id = record.children.at(-1);
  if (!id) return false;
  try {
    const root = nativeRunsRoot();
    const stamps = new Map();
    const read = (run,file) => {
      if (!isRunId(run)) throw new Error('Invalid native run');
      const dir = join(root,run), path = join(workflowArtifactDirectory(dir,run),file);
      stamps.set(path,workflowEvidenceStamp(path));
      return readWorkflowArtifact(dir,run,file);
    };
    const child = read(id,'status.json');
    const evidence = {child,childProof:read(id,'process-terminal.json'),status:read(child.parentWorkflowRunId,'status.json'),
      receipt:read(child.parentWorkflowRunId,'workflow-receipt.json')};
    const physical = nativeRunsRoot(requireStableTemp().physical);
    return (recordedTermination(cwd,root,record,evidence) ||
      physical!==root && recordedTermination(cwd,physical,record,evidence)) &&
      [...stamps].every(([path,stamp])=>stamp && workflowEvidenceStamp(path)===stamp);
  } catch { return false; }
}

export function inspectClaim({cwd,agentDir,id}) {
  try {
    if (id!==undefined && !milestoneId(id)) throw new Error('Invalid task selector');
    requireWorkflowGitRoot(cwd);
    const root = implementationProjectRoot(cwd,agentDir);
    if (!implementationProjectClaimed(root)) return 'Project unclaimed; this does not establish safety or termination.';
    if (!id) return `Project claimed. For an implementation or selected revision, use /pi-status claim <task-id>. ${uncertain}`;
    const lock = join(root,'active'), file = implementationJournalPath(root,id);
    const stamp = workflowEvidenceStamp(lock), token = readWorkflowEvidence(lock,36);
    if (!stamp || !isRunId(token)) return unknown;
    const journal = workflowEvidenceStamp(file);
    const record = readTaskRecord(root,id);
    if (!journal || record?.run!==token) return unknown;
    const verified = lastClosure(cwd,record);
    if (implementationProjectRoot(cwd,agentDir)!==root || workflowEvidenceStamp(file)!==journal ||
        readWorkflowEvidence(lock,36)!==token || workflowEvidenceStamp(lock)!==stamp) return unknown;
    const reason = record.reason==='child_evidence_uncertain' ? 'Dispatch uncertain; a child may still be running.' :
      record.reason==='interrupted' ? 'Interrupted; check test and child processes.' : 'No verified release.';
    const child = verified ? 'Last recorded child: runner termination verified (historical only).' :
      'No verified runner termination for this attempt.';
    return `Project claimed. Matching task, attempt ${record.attempt}. ${reason} ${child} ${uncertain}`;
  } catch { return `Claim evidence unavailable. ${uncertain}`; }
}
