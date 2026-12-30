import {createHash} from 'node:crypto';
import {lstatSync, realpathSync} from 'node:fs';
import {basename, dirname, isAbsolute, join, normalize, sep} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {parseUniqueJson} from '../lib/json.mjs';
import {onPath} from '../lib/runtime.mjs';
import {safeDirectory} from '../lib/transactions.mjs';
import {milestoneId} from '../workflows/milestone-plan.mjs';
import {isRunId, readStableWorkflowBytes, readWorkflowArtifact, requireChildClosure, requireEvidence, requireWorkflowClosure, workflowArtifactDirectory} from './workflow-rpc.mjs';

const pairKeys = ['parallel-1', 'parallel-2'];
const maxHandoff = 256 * 1024;
const maxPatch = 1024 * 1024;
const retainedReason = 'retained child resume requires managed worktree cwd';
const inventoryError = 'Unexpected parallel workflow inventory';
const sessionError = 'Uncorrelated or aliased parallel session';
const contractError = 'Unexpected parallel child contract';
const capabilityError = 'Unexpected parallel capability evidence';
const runnerError = 'Unexpected parallel runner proof';
const handoffError = 'Invalid retained native worktree handoff';
const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const commit = value => typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const emptyList = value => Array.isArray(value) && value.length === 0;
const empty = value => value === undefined || emptyList(value);
const clear = (...flags) => flags.every(flag => flag === undefined || flag === false);
const contains = (root, path) => root === path || path.startsWith(root + sep);
const sameNames = (actual, expected) => Array.isArray(actual) && actual.length === expected.length &&
  new Set(actual).size === actual.length && actual.every(name => expected.includes(name));

function roleCapabilities({allowedTools, capabilitySources, runtimeExtensions}, agent) {
  requireEvidence(capabilitySources.length > 0, capabilityError);
  const ceiling = row => row?.version === 1 && row.denyExtensions === true && sameNames(row.allowedAgents,[agent]) &&
    sameNames(row.allowedTools,allowedTools) && sameNames(row.sources,capabilitySources);
  const effectiveTools = [...allowedTools,'structured_output'];
  const audit = row => ceiling(row?.ceiling) && row.extensionsDenied === true && row.agentAllowed === true &&
    sameNames(row.agentRestrictionSources,capabilitySources) && sameNames(row.requestedTools,[...allowedTools,'contact_supervisor']) &&
    sameNames(row.effectiveTools,effectiveTools) && sameNames(row.internalTools,['structured_output']) &&
    sameNames(row.removedTools,['contact_supervisor']) && empty(row.excludeTools) && row.removedExtensionCount === 0 &&
    row.requestedMcpToolCount === 0 && emptyList(row.effectiveMcpTools);
  // The pinned launch projection uses bounded hashes of normalized paths, not runtime acknowledgements.
  const runtime = runtimeExtensions.map(path => `sha256:${createHash('sha256').update(normalize(path.trim())).digest('hex').slice(0,16)}`);
  const extensions = row => row?.version === 1 && row.source === 'launch-resolved' && row.disableAmbientExtensions === true &&
    ['runtime','effective'].every(field => sameNames(row[field],runtime)) && ['configured','required'].every(field => emptyList(row[field])) &&
    ['runtime','effective','configured','required'].every(field => row.omitted?.[field] === 0);
  return {ceiling, child: row => ceiling(row.capabilityCeiling) && audit(row.capabilityAudit) &&
    extensions(row.launchResolvedExtensions) && row.runtimeAcknowledgedExtensions === undefined};
}

function unsteered(steering) {
  return emptyList(steering?.recent) && ['requested','scheduled','pending','delivered','failed','recovered']
    .every(field => steering[field] === 0) && steering.lastRequestedAt === undefined && steering.lastDeliveredAt === undefined;
}

function noAcceptance(ledger) {
  const config = ledger?.effectiveAcceptance;
  return ledger?.status === 'not-required' && ledger.evidenceStatus === 'not-required' && ledger.explicit === false &&
    config?.level === 'none' && config.explicit === false && config.review === undefined &&
    [config.criteria,config.evidence,config.verify,config.stopRules,ledger.criteria,ledger.runtimeChecks,ledger.verifyRuns].every(emptyList) &&
    [ledger.childReport,ledger.childReportParseError,ledger.recovery,ledger.reviewResult,ledger.parentDecision].every(field => field === undefined);
}

export function parallelMilestoneArgs(args) {
  if (/[^ -~]/.test(args)) return;
  const match = /^(\S+) --parallel ([^ ,]+),([^ ,]+)$/.exec(args);
  if (!match || !match.slice(1).every(milestoneId) || match[2] === match[3]) return;
  return {id:match[1], taskIds:[match[2], match[3]]};
}

// Verify only the permitted native layout; this is not an allocator or cleanup API.
export function parallelWorktreeRoot(cwd, agentDir, override) {
  const base = join(dirname(cwd), 'worktrees');
  const root = join(base, basename(cwd));
  requireEvidence(safeDirectory(root) === root && (override === undefined || override === base) &&
    [base,root].every(dir => !lstatSync(dir, {throwIfNoEntry:false}) || realpathSync.native(dir) === dir) &&
    ![cwd,agentDir].some(dir => contains(dir, root) || contains(root, dir)), 'Use the default native sibling worktree layout');
  return root;
}

export function parallelDispatchGuard(assertSession, verifyDispatch) {
  let checked = false;
  return () => {
    requireEvidence(!checked && typeof verifyDispatch === 'function', 'Missing or reused parallel dispatch guard');
    checked = true;
    assertSession();
    const result = verifyDispatch();
    if (typeof result?.then === 'function') {
      Promise.resolve(result).catch(() => {});
      throw new Error('Parallel dispatch guard must be synchronous');
    }
    assertSession();
  };
}

export function requireNativeParallelLayout(cwd, agentDir) {
  requireEvidence(process.umask() === 0o022, 'Parallel milestones require a process umask of 022');
  const override = process.env.PI_SUBAGENTS_WORKTREE_DIR;
  const root = parallelWorktreeRoot(cwd, agentDir, override);
  const config = join(agentDir, 'extensions', 'subagent', 'config.json');
  safeDirectory(dirname(config));
  const settings = lstatSync(config, {throwIfNoEntry:false}) ?
    parseUniqueJson(new TextDecoder('utf-8', {fatal:true}).decode(readStableWorkflowBytes(config, maxHandoff))) : {};
  requireEvidence(record(settings) && [undefined,'auto','native'].includes(settings.worktreeProvider) &&
    (settings.worktreeBaseDir === undefined || settings.worktreeBaseDir === dirname(root)) &&
    [undefined,'pi-subagents','pi-subagents/'].includes(settings.worktreeBranchPrefix), 'Use the default native sibling worktree layout');
  requireEvidence(override !== undefined || settings.worktreeBaseDir !== undefined || settings.worktreeProvider === 'native' ||
    !onPath('wt'), 'Configure native worktrees when Worktrunk is installed');
  return root;
}

function keyed(rows, field, keys) {
  requireEvidence(Array.isArray(rows) && rows.length === keys.length, inventoryError);
  const byKey = new Map();
  for (const row of rows) {
    requireEvidence(record(row) && keys.includes(row[field]) && !byKey.has(row[field]), inventoryError);
    byKey.set(row[field], row);
  }
  return byKey;
}

function inventory(summary, parent, keys) {
  requireEvidence(summary?.version === 1 && summary.workflowRunId === parent.runId &&
    summary.parentToolCallId === parent.toolCallId && summary.inventoryComplete === true &&
    summary.workflowState === 'completed', inventoryError);
  return keyed(summary.children, 'childId', keys);
}

function sessionIdentity(path, allowAbsent = false) {
  try {
    if (typeof path === 'string' && isAbsolute(path) && path.endsWith('.jsonl')) {
      const stat = lstatSync(path, {bigint:true, throwIfNoEntry:false});
      if (stat?.isFile() && stat.nlink === 1n && realpathSync.native(path) === path) return `${stat.dev}:${stat.ino}`;
      // Pi can assign the parent file before persisting its first turn. Only
      // that trusted parent path may be absent; its directory must be real.
      const dir = dirname(path);
      if (!stat && allowAbsent && join(dir,basename(path)) === path && realpathSync.native(dir) === dir) return;
    }
  } catch { /* Reject unusable metadata without exposing paths or reading session contents. */ }
  throw new Error(sessionError);
}

function worktreeHandoff({child, childStep, value, cwd, root, approvedHead}) {
  const {runId, workflowKey:key} = child;
  const {asyncDir} = value;
  const worktreePath = join(root, `pi-worktree-${runId}-s0-0`);
  const {branch} = childStep;
  const branchPrefix = 'pi-subagents/';
  const handoffPath = join(asyncDir, 'handoff.json');
  const patchFile = join('worktree-diffs', 'step-0', 'task-0-worker.patch');
  const patchPath = join(asyncDir, patchFile);
  const ref = child.parallelHandoff;
  requireEvidence(childStep.worktreePath === worktreePath && realpathSync.native(worktreePath) === worktreePath &&
    lstatSync(worktreePath).isDirectory() && childStep.provider === 'native' && typeof branch === 'string' &&
    new RegExp(`^${branchPrefix}${key}-${runId.slice(0,7)}-[0-9a-f]{4}-s0-t0$`).test(branch) &&
    ref?.path === handoffPath && ref.version === 1 && ref.cleanupState === 'partial' &&
    ref.groupCount === 1 && ref.childCount === 1 && empty(ref.keptBranches) && ref.cleanupEligibility === undefined,
  handoffError);
  const naming = {requestedBranch:branch,branchPrefix,label:key,sanitizedPathComponent:branch.slice(branchPrefix.length)};
  requireEvidence(equal(childStep.naming,naming), handoffError);
  // Keep native paths exact in the receipt; read only via the verified physical run.
  const read = (name,limit) => readStableWorkflowBytes(join(workflowArtifactDirectory(asyncDir,runId),name),limit);
  const handoffText = () => new TextDecoder('utf-8', {fatal:true}).decode(read('handoff.json',maxHandoff));
  const text = handoffText();
  let handoff;
  try { handoff = parseUniqueJson(text); }
  catch { throw new Error(handoffError); }
  requireEvidence(handoff?.version === 1 && handoff.runId === runId && handoff.cwd === cwd &&
    handoff.mode === 'single' && handoff.source === 'async' && handoff.merge === undefined &&
    handoff.supersession === undefined && handoff.cleanupEligibility === undefined &&
    Array.isArray(handoff.groups) && handoff.groups.length === 1, handoffError);
  const [group] = handoff.groups;
  requireEvidence(group?.stepIndex === 0 && group.baseCommit === approvedHead && group.repoRoot === cwd &&
    Array.isArray(group.children) && group.children.length === 1 && empty(group.laneBindings) &&
    group.cleanup?.state === 'partial' && group.cleanup.pruned === true && empty(group.cleanup.errors) &&
    Array.isArray(group.cleanup.tasks) && group.cleanup.tasks.length === 1, handoffError);
  const [lane] = group.children;
  const [cleanup] = group.cleanup.tasks;
  const patch = lane?.patch;
  requireEvidence(lane?.index === 0 && lane.taskIndex === 0 && lane.workflowKey === key && lane.runId === runId &&
    lane.agent === 'worker' && lane.status === 'completed' && lane.sessionPath === child.sessionFile &&
    equal(lane.structuredOutput, value.structuredOutput) &&
    patch?.path === patchPath && patch.branch === branch && patch.error === undefined && typeof patch.changed === 'boolean' &&
    ref.changedPatches === Number(patch.changed) && cleanup?.index === 0 && cleanup.provider === 'native' && equal(cleanup.naming,naming) &&
    cleanup.path === worktreePath && cleanup.recordedBaseDir === root && cleanup.branch === branch &&
    cleanup.worktreeRemoved === false && cleanup.branchRemoved === false && cleanup.preserved === true &&
    cleanup.reason === retainedReason && cleanup.keptBranchTip === undefined && empty(cleanup.errors), handoffError);
  const patchBytes = read(patchFile,maxPatch);
  requireEvidence(patch.changed === (patchBytes.length > 0) && handoffText() === text, handoffError);
  return {worktreePath, branch, baseCommit:group.baseCommit, patchDigest:createHash('sha256').update(patchBytes).digest('hex')};
}

// M15 uses the same strict terminal evidence for the two Workers and the
// integrated Reviewer. Serial and continuous stages use their existing reader.
function verifiedParallelStage({launch, targeted, status, completion, receipt, approvals, authority, cwd, sessionFile}, agent, keys, prior) {
  requireEvidence(Array.isArray(approvals) && approvals.length === keys.length &&
    approvals.every((approval,index) => approval?.key === keys[index] && hex(approval.launchContractDigest) &&
      typeof approval.selection === 'string' && record(approval.model)) &&
    new Set(approvals.map(row => row.launchContractDigest)).size === keys.length, inventoryError);
  const {asyncDir:flowDir, workflowChildren:launched, mode} = launch.data.details;
  const details = targeted.data.details;
  const capabilities = roleCapabilities(authority,agent);
  requireEvidence([status,completion].every(row => capabilities.ceiling(row.admissionCapabilityCeiling)), capabilityError);
  const proof = details.workflowTerminalProof;
  requireWorkflowClosure(proof, status.runId, keys.length);
  const {value:statusValue, ...workflow} = status.workflow;
  const {value:completionValue, ...completedWorkflow} = completion.workflow;
  requireEvidence(status.state === 'complete' && completion.state === 'complete' && completion.success === true &&
    status.cwd === cwd && completion.cwd === cwd && completion.asyncDir === flowDir &&
    [mode,status.mode,completion.mode].every(value => value === 'workflow') && empty(details.results) &&
    [status,details].every(row => row.runFanoutBudget?.used === keys.length) &&
    (status.steering === undefined || unsteered(status.steering)) &&
    isRunId(status.completionOwnerId) && completion.completionOwnerId === status.completionOwnerId &&
    launched?.version === 1 && launched.workflowRunId === status.runId && launched.parentToolCallId === status.toolCallId &&
    launched.workflowState === 'running' && launched.inventoryComplete === false && Array.isArray(launched.children) &&
    launched.children.length === 0 && equal(completedWorkflow, workflow) &&
    [workflow.failureKind,workflow.reusedFrom,workflow.stopCause,workflow.resumeOrigin,workflow.terminalOutcome,
      receipt.terminalOutcome,receipt.workflowResolution].every(value => value === undefined) &&
    empty(receipt.recovery) && empty(receipt.hostSteps) && record(receipt.entries) && Object.keys(receipt.entries).length === keys.length &&
    keys.every(key => Object.hasOwn(receipt.entries,key)) && Array.isArray(workflow.trace) &&
    workflow.trace.length === 2 * keys.length && Number.isSafeInteger(proof.observedAt), inventoryError);
  const values = keyed(agent === 'worker' ? statusValue : [statusValue], 'key', keys);
  const completionValues = keyed(agent === 'worker' ? completionValue : [completionValue], 'key', keys);
  const steps = keyed(status.steps, 'workflowKey', keys);
  const results = keyed(completion.results, 'workflowKey', keys);
  keyed(completion.results, 'index', keys.map((_,i) => i));
  const inventories = [status.workflowChildren, receipt.workflowChildren, completion.workflowChildren, details.workflowChildren]
    .map(summary => inventory(summary, status, keys));
  const runIds = [status.runId, ...keys.map(key => values.get(key).runId)];
  requireEvidence(runIds.every(id => isRunId(id) && !prior?.runIds.includes(id)) && new Set(runIds).size === runIds.length, inventoryError);
  const processes = keyed(proof.children, 'runId', runIds.slice(1));
  const runnerIds = new Set(prior?.runnerIds);
  const parentIdentity = sessionIdentity(sessionFile, true);
  const sessionRoot = sessionFile.slice(0,-'.jsonl'.length);
  // Native `sessionId` is the originating parent's file (not Pi's session UUID).
  // Fresh child files have their own run-specific paths beneath the session root.
  requireEvidence(status.sessionId === sessionFile && completion.sessionId === sessionFile && status.sessionRoot === sessionRoot &&
    (!prior || (prior.parentFile === sessionFile && (prior.parentIdentity === undefined || prior.parentIdentity === parentIdentity) &&
      prior.sessions.every(({file,identity}) => identity !== parentIdentity && sessionIdentity(file) === identity))), sessionError);
  const sessions = [...(prior?.sessions ?? [])];
  const sessionIds = new Set([parentIdentity, ...sessions.map(row => row.identity)]);
  const children = approvals.map(({key, launchContractDigest, model, selection, thinking}) => {
    const value = values.get(key), step = steps.get(key), result = results.get(key), entry = receipt.entries[key];
    const {runId, structuredOutput} = value;
    const dir = join(dirname(flowDir), runId);
    const trace = workflow.trace.filter(row => row?.key === key);
    const summaries = inventories.map(index => index.get(key));
    requireEvidence(trace.length === 2 && trace.every(row => row.operation === 'run' && row.agent === agent && clear(row.reused)) &&
      trace[0].state === 'started' && trace[0].runId === undefined && trace[1].state === 'completed' && trace[1].runId === runId &&
      equal(value, completionValues.get(key)) && [value,step,result,entry].every(row => row?.agent === agent) &&
      summaries.every((summary,i) => {
        // Terminal receipt and completion carry the resolved selection; status projections omit it.
        return summary.runId === runId && summary.agent === agent && summary.state === 'completed' &&
          (i === 1 || i === 2 ? summary.model === selection : summary.model === undefined || summary.model === selection);
      }) && result.runId === runId && step.runId === runId && entry.latestRunId === runId && entry.key === key &&
      step.parentWorkflowRunId === status.runId && step.cwd === cwd && step.label === key && step.async === true && step.status === 'completed' &&
      result.success === true && result.status === 'completed' && result.model === selection && [step,result].every(row => empty(row.children)) &&
      (step.steering === undefined || unsteered(step.steering)) &&
      clear(step.reused,step.stopRequested,result.reused,result.detached,result.interrupted,result.stopped,
        value.reused,value.interrupted,value.detached,value.stopped) &&
      [entry.terminalOutcome,entry.externalAdapter,entry.acceptanceRecovery,value.state,value.error,value.terminalOutcome,
        value.externalAdapter,value.recovery,result.recovery,result.revival,result.error,result.terminalOutcome].every(field => field === undefined) &&
      equal(entry.continuation?.runIds, [runId]) && equal(value.continuation?.runIds, [runId]) &&
      value.resumability?.state === 'resumable' && equal(entry.resumability,value.resumability) &&
      value.asyncDir === dir && result.asyncDir === dir && value.ok === true &&
      [value.requestedContext,value.resolvedContext,entry.requestedContext,entry.resolvedContext].every(context => context === 'fresh') &&
      record(structuredOutput) && equal(result.structuredOutput, structuredOutput), inventoryError);
    const nested = value.results?.[0];
    requireEvidence(Array.isArray(value.results) && value.results.length === 1 && nested?.index === 0 && nested.agent === agent &&
      nested.exitCode === 0 && nested.model === selection && nested.outputState === 'present' && result.outputState === 'present' &&
      clear(nested.timedOut,nested.stopped,nested.contextOverflow) && nested.error === undefined && noAcceptance(nested.acceptance) &&
      equal(nested.structuredOutput, structuredOutput) && (nested.runId === undefined || nested.runId === runId), contractError);
    const child = readWorkflowArtifact(dir, runId, 'status.json');
    const childProof = readWorkflowArtifact(dir, runId, 'process-terminal.json');
    const childStep = child.steps?.[0];
    const physicalModel = `${model.provider}/${model.model}`;
    // When a reply reports a different level, the pin preserves the selected level separately.
    const launchThinking = childStep?.launchThinking === undefined ? childStep?.thinking : childStep.launchThinking ?? undefined;
    requireEvidence(child.runId === runId && child.parentWorkflowRunId === status.runId && child.workflowKey === key &&
      child.cwd === cwd && child.state === 'complete' && child.mode === 'single' && child.completionOwnerId === status.completionOwnerId &&
      child.revivedFrom === undefined && (child.pendingAppends ?? 0) === 0 && child.chainStepCount === 1 && child.currentStep === 0 &&
      emptyList(child.parallelGroups) && child.runFanoutBudget?.used === keys.length && unsteered(child.steering) &&
      Array.isArray(child.steps) && child.steps.length === 1 && childStep?.agent === agent && childStep.context === 'fresh' &&
      empty(childStep.children) && emptyList(childStep.skills) && (childStep.steering === undefined || unsteered(childStep.steering)) &&
      equal(childStep.agentContract,{version:1}) && childStep.status === 'complete' && childStep.exitCode === 0 &&
      clear(child.timedOut,child.stopped,childStep.reused,childStep.stopRequested,childStep.timedOut,childStep.stopped) &&
      child.error === undefined && childStep.error === undefined &&
      childStep.execution?.status === 'completed' && childStep.execution.success === true && childStep.execution.exitCode === 0 &&
      clear(childStep.execution.interrupted,childStep.execution.timedOut,childStep.execution.stopped,childStep.execution.detached) &&
      childStep.execution.error === undefined && childStep.review?.status === 'not-requested' && noAcceptance(childStep.acceptance) &&
      equal(childStep.structuredOutput,structuredOutput) && child.launchContractDigest === launchContractDigest &&
      childStep.launchContractDigest === launchContractDigest && equal(childStep.resolvedModel,model) && childStep.model === physicalModel &&
      (childStep.launchModel === undefined ? childStep.model : childStep.launchModel) === selection && launchThinking === thinking &&
      childStep.requestedModel === nested.requestedModel && [undefined,physicalModel,selection].includes(nested.requestedModel), contractError);
    requireEvidence([child,childStep].every(capabilities.child), capabilityError);
    const childRoot = join(sessionRoot,runId);
    const file = join(childRoot,'run-0','session.jsonl');
    const sessionName = childStep.sessionName;
    requireEvidence(child.sessionId === sessionFile && child.sessionDir === join(childRoot,`async-${runId}`) &&
      child.sessionFile === file && result.sessionPath === file && typeof sessionName === 'string' && sessionName.length > 0 &&
      [childStep,nested,step,result,...summaries].every(row => row.sessionFile === file && row.sessionName === sessionName), sessionError);
    const identity = sessionIdentity(file);
    requireEvidence(!sessionIds.has(identity), sessionError);
    sessionIds.add(identity);
    sessions.push({file,identity});
    const process = processes.get(runId);
    requireChildClosure(process, childProof, runId);
    const runnerId = process.runnerProcessInstanceId;
    const stepProcess = childStep.processTerminal;
    // The pinned step snapshot is pre-closure. Only the child's run-level
    // status, proof file and targeted workflow proof establish observed exit.
    requireEvidence(equal(child.processTerminal, childProof) && process.instances.length === 1 &&
      process.resumeDisposition === 'resumable' && process.observedAt <= proof.observedAt && !runnerIds.has(runnerId) &&
      stepProcess?.version === 1 && stepProcess.state === 'not-started' && stepProcess.runId === runId &&
      stepProcess.childIndex === 0 && stepProcess.runnerProcessInstanceId === runnerId &&
      stepProcess.resumeDisposition === process.resumeDisposition, runnerError);
    runnerIds.add(runnerId);
    return {child, childStep, value};
  });
  return {children, identity:{runIds, runnerIds, parentFile:sessionFile, parentIdentity, sessions}};
}

export function verifiedParallelChildren(input) {
  const {cwd, agentDir, approvedHead} = input;
  requireEvidence(commit(approvedHead), inventoryError);
  const {children, identity} = verifiedParallelStage(input, 'worker', pairKeys);
  const root = parallelWorktreeRoot(cwd, agentDir, process.env.PI_SUBAGENTS_WORKTREE_DIR);
  const branches = new Set();
  const workers = children.map(({child,childStep,value}) => {
    const {key, runId, structuredOutput} = value;
    requireEvidence(Object.keys(structuredOutput).length === 1 && Object.hasOwn(structuredOutput,'status') &&
      ['completed','blocked'].includes(structuredOutput.status), contractError);
    const handoff = worktreeHandoff({child,childStep,value,cwd,root,approvedHead});
    requireEvidence(!branches.has(handoff.branch), handoffError);
    branches.add(handoff.branch);
    return {key, agent:'worker', ok:true, resolvedContext:'fresh', runId, structuredOutput:{status:structuredOutput.status}, ...handoff};
  });
  return {workers, identity};
}

export function verifiedParallelReviewer(input, pairIdentity, spec) {
  requireEvidence(pairIdentity && spec.agent === 'reviewer', inventoryError);
  const {children:[{child,childStep,value}]} = verifiedParallelStage(input, spec.agent, [spec.key], pairIdentity);
  const {key, runId, structuredOutput} = value;
  const fields = spec.outputSchema.required;
  requireEvidence(child.parallelHandoff === undefined && [childStep.worktreePath,childStep.branch,childStep.provider,childStep.naming,
    childStep.effects?.fileMutation].every(field => field === undefined) && Object.keys(structuredOutput).length === fields.length &&
    fields.every(field => Object.hasOwn(structuredOutput,field) && typeof structuredOutput[field] === 'string'), contractError);
  return {key, agent:'reviewer', ok:true, resolvedContext:'fresh', runId, structuredOutput};
}
