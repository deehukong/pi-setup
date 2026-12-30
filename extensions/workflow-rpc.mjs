import {randomUUID} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, isAbsolute, join, resolve, sep} from 'node:path';
import {nativeRunsRoot} from '../config/paths.mjs';
import {isDeepStrictEqual as equal} from 'node:util';
import {parseUniqueJson} from '../lib/json.mjs';

export function requireEvidence(ok, label) {
  if (!ok) throw new Error(label);
}

export function workflowRpc(pi, method, params = {}, {signal, requestId = randomUUID(), timeout = 10000, beforeEmit} = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const finish = (error, reply) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      unsubscribe();
      if (error) reject(error);
      else resolve(reply);
    };
    const abort = () => finish(new Error(`Interrupted pi-subagents ${method}`));
    const unsubscribe = pi.events.on(`subagents:rpc:v1:reply:${requestId}`, reply => {
      if (reply?.version !== 1 || reply.requestId !== requestId || typeof reply.success !== 'boolean') {
        finish(new Error(`Invalid pi-subagents ${method} reply`));
      } else finish(null, reply);
    });
    const timer = setTimeout(() => finish(new Error(`No pi-subagents ${method} reply`)), timeout);
    signal?.addEventListener('abort', abort, {once:true});
    try {
      signal?.throwIfAborted();
      beforeEmit?.();
      pi.events.emit('subagents:rpc:v1:request', {version:1, requestId, method, params});
    } catch (error) { finish(error); }
  });
}

export const isRunId = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

export class WorkflowLocationError extends Error {
  constructor() { super('Unsafe or changed native evidence path. Check the temporary directory and native run layout.'); }
}

// Pin the trusted OS prefix before dispatch. Do not prevent Pi from loading
// (including its inspection commands) if the environment is unsupported.
function tempIdentity() {
  try {
    const reported = tmpdir();
    const physical = realpathSync.native(reported);
    const info = lstatSync(physical,{bigint:true});
    if (reported === resolve(reported) && physical !== sep && info.isDirectory()) {
      return Object.freeze({reported,physical,dev:info.dev,ino:info.ino});
    }
  } catch { /* Missing or inaccessible root. */ }
}
const initialTemp = tempIdentity();

export function requireStableTemp() {
  if (!initialTemp || !equal(initialTemp,tempIdentity())) throw new WorkflowLocationError();
  return initialTemp;
}

// Only translate the OS prefix of an exact native default path. Never
// canonicalize an arbitrary receipt path into an acceptable one. Canonical
// paths under the physical temp root retain their prior contract.
export function workflowArtifactDirectory(dir,id) {
  requireEvidence(isRunId(id) && typeof dir === 'string' && isAbsolute(dir), 'Invalid workflow artifact identity');
  const {reported,physical} = requireStableTemp();
  const expected = dir === join(nativeRunsRoot(reported),id) ? join(nativeRunsRoot(physical),id) : dir;
  try {
    if (expected.startsWith(physical + sep) && expected.endsWith(sep + id) &&
        realpathSync.native(dir) === expected && realpathSync.native(expected) === expected) return expected;
  } catch { /* Do not surface a private path. */ }
  throw new WorkflowLocationError();
}

export function readWorkflowArtifact(dir, id, file) {
  const path = workflowArtifactDirectory(dir,id);
  requireEvidence(['status.json', 'workflow-receipt.json', 'process-terminal.json'].includes(file), 'Unknown workflow artifact');
  const bytes = readStableWorkflowBytes(join(path, file), 16 * 1024 * 1024);
  workflowArtifactDirectory(dir,id);
  try { return parseUniqueJson(new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes)); }
  catch { throw new Error('Invalid workflow artifact JSON'); }
}

export function readStableWorkflowBytes(path, maxBytes) {
  requireEvidence(realpathSync.native(path) === path, 'Redirected workflow artifact');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd, {bigint:true});
    requireEvidence(before.isFile() && before.nlink === 1n && before.size <= BigInt(maxBytes), 'Invalid workflow artifact file');
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let read = 0;
    while (read < bytes.length) {
      const count = readSync(fd, bytes, read, bytes.length - read);
      if (count === 0) break;
      read += count;
    }
    const unchanged = after => after.isFile() && ['dev','ino','nlink','mode','size','mtimeNs','ctimeNs'].every(key => before[key] === after[key]);
    requireEvidence(read === Number(before.size) && unchanged(fstatSync(fd, {bigint:true})) &&
      realpathSync.native(path) === path && unchanged(lstatSync(path, {bigint:true})), 'Workflow artifact changed while reading');
    return bytes.subarray(0, read);
  } finally { closeSync(fd); }
}

export function correlateWorkflow({launch, completion, targeted, status, receipt, sessionFile, cwd}) {
  const {runId, asyncDir, toolCallId, workflow} = launch.data.details;
  const details = targeted.data?.details;
  const receiptPath = join(asyncDir, 'workflow-receipt.json');
  const state = status.state;
  requireEvidence(targeted.success && [completion.runId, status.runId, details?.runId, receipt.workflowRunId].every(id => id === runId) &&
    toolCallId === `rpc-spawn-${launch.requestId}` && [completion.toolCallId, status.toolCallId, details?.toolCallId,
      receipt.workflowChildren?.parentToolCallId].every(id => id === toolCallId), 'Uncorrelated workflow run');
  requireEvidence(status.cwd === cwd && status.sessionId === sessionFile && completion.sessionId === sessionFile &&
    (completion.asyncDir === undefined || completion.asyncDir === asyncDir) &&
    [completion.workflowReceipt?.path, status.workflowReceiptPath, details.workflowReceiptPath].every(path => path === receiptPath),
    'Uncorrelated workflow receipt location');
  requireEvidence(receipt.version === 1 && equal(completion.workflowReceipt.receipt, receipt) &&
    completion.state === state && receipt.state === state && completion.success === (state === 'complete') &&
    receipt.workflowChildren?.inventoryComplete === true && receipt.workflowChildren.workflowRunId === runId &&
    [status.workflow?.resource, completion.workflow?.resource, receipt.resource].every(resource => equal(resource, workflow?.resource)),
    'Inconsistent terminal workflow evidence');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isObservedProcessClosure(instance) {
  if (!isRecord(instance) || typeof instance.processInstanceId !== 'string' || !instance.processInstanceId.trim() ||
      !Number.isSafeInteger(instance.closeObservedAt) || (instance.exitCode !== null && !Number.isSafeInteger(instance.exitCode)) ||
      (instance.signal !== null && (typeof instance.signal !== 'string' || !instance.signal))) return false;
  if (instance.kind === 'runner') return instance.attempt === undefined;
  if (instance.kind !== 'pi-writer' || !Number.isSafeInteger(instance.attempt) || instance.attempt < 0) return false;
  const tree = instance.processTree;
  if (!isRecord(tree) || tree.state !== 'observed' || !Number.isSafeInteger(tree.verifiedAt)) return false;
  const pid = tree.mechanism === 'posix-process-group' ? tree.processGroupId :
    tree.mechanism === 'windows-taskkill' ? tree.pid : undefined;
  return Number.isSafeInteger(pid) && pid > 0;
}

function correlatedReportedTokens(value, result) {
  // The awaited workflow value's own result row has no run ID on this pin.
  // Its containing value and the completion result are correlated below.
  if (!Array.isArray(value.results) || value.results.length !== 1) return;
  const [row] = value.results;
  if (!isRecord(row) || row.index !== 0 || row.exitCode !== 0 || row.agent !== value.agent ||
      (row.runId !== undefined && row.runId !== value.runId)) return;
  const statusUsage = row.usage;
  const completionUsage = result.usage;
  if (!isRecord(statusUsage) || !isRecord(completionUsage)) return;
  let total = 0;
  for (const component of ['input', 'output', 'cacheRead', 'cacheWrite', 'turns']) {
    if (!Object.hasOwn(statusUsage, component) || !Object.hasOwn(completionUsage, component)) return;
    const count = statusUsage[component];
    if (!Number.isSafeInteger(count) || count < (component === 'turns' ? 1 : 0) || count !== completionUsage[component]) return;
    if (component !== 'turns') total += count;
  }
  return Number.isSafeInteger(total) && total > 0 ? total : undefined;
}

// The local archive and the live adapter must agree on step/trace identity.
// This subset cannot authorize execution without the additional live checks.
export function correlateRecordedChild({status,receipt,child,spec}) {
  const {key, agent} = spec;
  const value = status.workflow?.value;
  const runId = value?.runId;
  const entry = receipt.entries?.[key];
  const [summary] = receipt.workflowChildren?.children ?? [];
  const [step] = status.steps ?? [];
  const [childStep] = child.steps ?? [];
  requireEvidence(status.state === 'complete' && receipt.workflowChildren.workflowState === 'completed' &&
    !status.workflow.failureKind && !status.workflow.reusedFrom && !status.workflow.stopCause && !status.workflow.resumeOrigin &&
    !receipt.hostSteps?.length && Object.keys(receipt.entries).length === 1 &&
    [status.steps, receipt.workflowChildren.children, child.steps].every(rows => Array.isArray(rows) && rows.length === 1),
    'Unexpected workflow terminal inventory');
  const trace = status.workflow.trace;
  requireEvidence(trace?.length === 2 && trace.every(row => row.operation === 'run' && row.key === key && row.agent === agent && !row.reused) &&
    trace[0].state === 'started' && trace[1].state === 'completed' && trace[1].runId === runId &&
    [value, entry, summary, step, childStep].every(row => row?.agent === agent) && isRunId(runId) &&
    [entry.latestRunId, summary.runId, step.runId, child.runId].every(id => id === runId) &&
    [entry.key, summary.childId, step.workflowKey, child.workflowKey].every(id => id === key) &&
    equal(entry.continuation?.runIds, [runId]) && child.parentWorkflowRunId === status.runId &&
    child.cwd === status.cwd && child.state === 'complete' && step.async === true && !step.reused &&
    summary.state === 'completed' && !child.revivedFrom && (child.pendingAppends ?? 0) === 0,
    'Uncorrelated or reused workflow child');
  requireEvidence(value.key === key && value.ok === true && !value.reused && !value.state && !value.interrupted &&
    !value.detached && !value.stopped && !value.error && !value.terminalOutcome &&
    [value.requestedContext, value.resolvedContext, entry.requestedContext, entry.resolvedContext, childStep.context].every(context => context === 'fresh') &&
    value.structuredOutput && typeof value.structuredOutput === 'object' && !Array.isArray(value.structuredOutput) &&
    equal(value.structuredOutput, childStep.structuredOutput) && /^[0-9a-f]{64}$/.test(child.launchContractDigest) &&
    childStep.launchContractDigest === child.launchContractDigest,'Unexpected child contract or typed output');
  return value;
}

export function verifiedChild({status, completion, receipt, proof, child, childProof, spec, launchContractDigest, model, measureUsage = false}) {
  const value = correlateRecordedChild({status,receipt,child,spec});
  const {runId} = value;
  const [process] = proof?.children ?? [];
  const [childStep] = child.steps;
  const [result] = completion.results ?? [];
  requireEvidence(Array.isArray(completion.results) && completion.results.length === 1 && result?.agent === spec.agent &&
    result.runId === runId && result.workflowKey === spec.key && result.status === 'completed' && result.success === true &&
    (completion.workflow?.value?.asyncDir === undefined || completion.workflow.value.asyncDir === value.asyncDir) &&
    value.asyncDir === result.asyncDir && value.asyncDir === join(dirname(dirname(status.workflowReceiptPath)), runId),
    'Uncorrelated or reused workflow child');
  requireEvidence(equal(value.structuredOutput, result.structuredOutput) &&
    /^[0-9a-f]{64}$/.test(launchContractDigest) && child.launchContractDigest === launchContractDigest &&
    childStep.launchContractDigest === launchContractDigest && equal(childStep.resolvedModel, model),
    'Unexpected child contract or typed output');
  requireWorkflowClosure(proof, status.runId, 1);
  requireChildClosure(process, childProof, runId);
  return measureUsage ? {...value, reportedTokens:correlatedReportedTokens(value, result)} : value;
}

const terminalError = 'No exact observed workflow process-terminal proof';

export function requireWorkflowClosure(proof, runId, count) {
  requireEvidence(proof?.version === 1 && proof.kind === 'workflow' && proof.runId === runId &&
    proof.dispatchClosed === true && proof.state === 'observed' && proof.children?.length === count, terminalError);
}

export function requireChildClosure(process, childProof, runId) {
  requireEvidence(process?.version === 1 && process.runId === runId && process.state === 'observed' && equal(process, childProof) &&
    isRunId(process.runnerProcessInstanceId) && Number.isSafeInteger(process.observedAt) && Array.isArray(process.instances), terminalError);
  const closuresById = new Map();
  for (const instance of process.instances) {
    requireEvidence(isObservedProcessClosure(instance) && !closuresById.has(instance.processInstanceId), terminalError);
    closuresById.set(instance.processInstanceId, instance);
  }
  const runner = closuresById.get(process.runnerProcessInstanceId);
  requireEvidence(runner?.kind === 'runner' && runner.exitCode === 0 && runner.signal === null, terminalError);
}
