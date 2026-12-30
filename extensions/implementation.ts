// Opt in explicitly with the managedExtension path from config/paths.mjs.
import {randomUUID} from 'node:crypto';
import {readFileSync, realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, join, sep} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {isDeepStrictEqual as equal} from 'node:util';
import {CONFIG_DIR_NAME, VERSION, getAgentDir, type ExtensionAPI, type ExtensionContext} from '@earendil-works/pi-coding-agent';
import {isKeyRepeat, truncateToWidth, visibleWidth} from '@earendil-works/pi-tui';
import {checkout,dependenciesFile} from '../config/paths.mjs';
import {usesCheckout} from '../lib/packages.mjs';
import {readLocal, targetDirectory} from '../lib/transactions.mjs';
import {audit, auditSpec, revise} from '../workflows/audit.mjs';
import {digest} from '../workflows/gates.mjs';
import {executeGoal} from '../workflows/goal.mjs';
import {editSpec,GoalError,goalPlanSpec,auditSpec as goalAuditSpec} from '../workflows/goal-contracts.mjs';
import {formatGoal,goalControl,inspectGoal,parseGoal} from '../workflows/goal-state.mjs';
import {AuditError} from '../workflows/audit-workspace.mjs';
import {selectChecks} from '../workflows/check-contract.mjs';
import {ChildNotDispatchedError, UncertainChildEvidenceError, childSpec, implement} from '../workflows/implementation.mjs';
import {continuousMilestone, milestone, resumeMilestone} from '../workflows/milestone.mjs';
import {milestoneId} from '../workflows/milestone-plan.mjs';
import {maxCorrections} from '../workflows/milestone-state.mjs';
import {parallelMilestone} from '../workflows/parallel.mjs';
import {plan, plannerSpec} from '../workflows/planning.mjs';
import {observeManaged, stage} from '../workflows/progress.mjs';
import {inspectClaim} from './claim-inspection.mjs';
import {verify, review} from '../workflows/standalone.mjs';
import {recover} from '../workflows/recovery.mjs';
import {implementationRecovery, workflowStatus} from '../workflows/status.mjs';
import {parallelDispatchGuard, parallelMilestoneArgs, requireNativeParallelLayout, verifiedParallelChildren, verifiedParallelReviewer} from './parallel-evidence.mjs';
import {correlateWorkflow, isRunId, readWorkflowArtifact, requireEvidence, requireStableTemp, verifiedChild, WorkflowLocationError, workflowRpc} from './workflow-rpc.mjs';

function configJson(read:() => string, label:string) {
  try { return JSON.parse(read()); }
  catch { throw new Error(`Cannot read ${label}`); }
}

function diagnostic(error:unknown, fallback:string) {
  return error instanceof Error && !(error instanceof SyntaxError) ? error.message : fallback;
}

const pins = configJson(() => readFileSync(dependenciesFile, 'utf8'), 'dependency pins');
const dispatchEntry = 'pi-setup.implementation-dispatch';
const stageMs = 15 * 60 * 1000;
const dialogMs = 120000;
const implementationUsage = '/pi-implement <task-id> <requirements> or /pi-implement <task-id> --requirements-file <committed.md|committed.txt>';
const sessionRequired = 'Use an idle, persisted Pi session at the trusted canonical Git project root';
const standaloneProfileOption = '[--profile node|python|go]';
const parallelMilestoneUsage = '/pi-milestone <id> --parallel <id1>,<id2>';
const continuousMilestoneUsage = '/pi-milestone <id> --continuous <id1,id2[,id3[,id4]]> --max-attempts <A> --max-tokens <T>';
const continuousMilestoneBlockedReasons = new Set([
  'checkpoint_unavailable', 'child_evidence_uncertain', 'child_not_dispatched', 'corrections_exhausted', 'interrupted',
  'invalid_evidence_or_drift', 'out_of_scope', 'report_publication_failed', 'required_output_missing', 'review_not_approved',
  'worker_not_completed'
]);
function checkPreview(facts:{checks?:string,command?:string}) {
  return facts.checks ? `${facts.checks}: ${facts.command} (120s per process; pytest 300s, simulator integration 600s)` : 'node --test --test-reporter=tap';
}

const managedHelp = [
  'Managed help: Opt in with pi -e /absolute/path/to/pi-setup/extensions/implementation.ts.',
  `${sessionRequired} (TUI or RPC). Dedicate it to this work and close other writers.`,
  '/pi-help — Show this guide without reading workflow state.',
  '/goal <objective> — Approve planning, then an autonomous bounded file scope. /goal status | inspect | history | pause | resume | stop. Private evidence; pause at settled boundaries only.',
  '/pi-status [task <task-id>|milestone <milestone-id>] — Inspect redacted local evidence (project status by default); no dispatch, tests or writes.',
  '/pi-status claim [task-id] — Inspect a claim and, for a matching implementation task, its last recorded child. Historical closure never proves all work stopped.',
  '/pi-recover prepare <task-id> | review <task-id> — Confirm an abandonment seal for a failed first local implementation dispatch, then separately review after a host restart. No replay.',
  'The progress line shows stage, elapsed command time and correction budget when applicable. It is not a liveness check or permission to retry.',
  'Optional first argument for /pi-implement, /pi-plan, /pi-revise, /pi-verify and /pi-review: --checks node,python,swift,ios (choose one or more, no repeats). Python requires uv lock, Ruff, mypy and pytest. Swift and iOS require committed pi-checks.json. Milestones use the committed v2 checks or v1 Node only. Standalone --profile python remains unittest; never combine flags.',
  '/pi-plan <goal> — Confirm a read-only Planner and independent Reviewer. Saving the exact reviewed draft requires separate consent and never starts execution.',
  `${implementationUsage} — Supply complete requirements, not a chat reference. Confirm any clarified scope separately. Its ID is single-use; standalone tasks cannot be resumed.`,
  '/pi-milestone <milestone-id> <next-task-id> — Confirm one task from a committed plan. Start clean with the report ignored and absent.',
  `${continuousMilestoneUsage} — Separately confirm the exact next 2–4 tasks and limits for this invocation only. The reported-token limit is not a spend cap.`,
  `${parallelMilestoneUsage} — Confirm the whole two-task, dependency-free plan. One isolated native Worker per task, then integrated checks and review. Not resumable. Native capture may leave staged files in retained child worktrees.`,
  '/pi-resume <milestone-id> — Confirm the next task at a verified pause. Keep prior changes unstaged and uncommitted; use the same checkout, agent directory and remaining correction budget.',
  `/pi-verify ${standaloneProfileOption} — Confirm one fixed check (Node by default). No model calls.`,
  `/pi-review ${standaloneProfileOption} [--large] [focus] — Confirm checks (Node by default) and one independent read-only review of existing changes. --large permits 64 KiB instead of 32 KiB once. No fixes, retries or implementation approval.`,
  '/pi-audit [focus] — Confirm a read-only audit of a clean checkout. Findings and assumptions are private; the latest report is usable only in this session.',
  '/pi-revise <audit-id> <numbers> — Select verified findings, e.g. 1,3. Separately confirm the exact scope; one single-use batch per HEAD, with no automatic resume.',
  'Help and status make no model calls. Planning, review, audit and execution can incur model charges and disclose project context; do not include secrets. Tests run project code with your privileges. Only implementation, milestone execution, goals and selected revisions authorize changes. No automatic staging of the source checkout. No automatic commits or publication.',
  'Managed children cannot ask the parent model for decisions. Only /pi-implement accepts Worker questions, via a timed human prompt before edits. Supply all decisions in committed plans and selected revisions.',
  'If blocked, preserve changes, private records and claims. Inspect native receipts privately; never clear a claim or replay uncertain work.'
].join('\n');
const plannerTools = ['read', 'grep', 'find', 'ls'];
// Parent tools are locked for the entire transition. No managed child may
// enter a live supervisor dialogue that only a parent tool could complete.
const roleTools = {worker:[...plannerTools, 'bash', 'edit', 'write'], reviewer:[...plannerTools, 'watchdog_diff'], planner:plannerTools, 'evidence-auditor':['read']};
type Role = keyof typeof roleTools;
type Spec = {key:string, agent:Role, task:string, outputSchema:object};
type IsolatedSpec = Spec & {agent:'worker', agentScope:'user', context:'fresh', output:false, worktree:true, baseRef:'HEAD'};
type RoleApproval = Awaited<ReturnType<typeof preflight>>;
type ParallelPairIdentity = ReturnType<typeof verifiedParallelChildren>['identity'];
type AuditFinding = Readonly<{path:string, line:number, problem:string, fix:string, files:readonly string[]}>;
type AuditReport = Readonly<{id:string, revision:string, focus:string, findings:readonly AuditFinding[], assumptions:readonly string[]}>;
type AuditSessionGuard = {current:() => void, check:() => void};
type SessionAudit = {report:AuditReport, guard:AuditSessionGuard, signal:AbortSignal, cwd:string, sessionId:string, sessionFile:string | undefined};

function auditSessionGuard(original:() => void):AuditSessionGuard {
  // The core binds the report to this function by identity, not to a session ID supplied by a caller.
  const guard = {current:original, check:() => {
    original();
    if (guard.current !== original) guard.current();
  }};
  return guard;
}

async function pinnedApis(pi: ExtensionAPI, agentDir: string) {
  requireEvidence(VERSION === pins.pi.version, `Managed implementation requires Pi ${pins.pi.version}`);
  const npmRoot = join(agentDir, 'npm');
  const packageDir = join(npmRoot, 'node_modules', pins.subagents.package);
  requireEvidence(realpathSync.native(packageDir) === packageDir, 'pi-subagents installation is redirected');
  const manifest = configJson(() => readFileSync(join(packageDir, 'package.json'), 'utf8'), 'pi-subagents package manifest');
  requireEvidence(manifest.name === pins.subagents.package && manifest.version === pins.subagents.version,
    `Managed implementation requires pi-subagents ${pins.subagents.version}`);
  const resolve = createRequire(join(npmRoot, 'package.json')).resolve;
  const exported = (suffix = '') => {
    const path = realpathSync.native(resolve(pins.subagents.package + suffix));
    requireEvidence(path.startsWith(packageDir + sep), 'Unexpected pi-subagents public export origin');
    return path;
  };
  const entry = exported();
  const tools = pi.getAllTools().filter(tool => tool.name === 'subagent_workflow');
  requireEvidence(tools.length === 1 && tools[0].sourceInfo?.scope === 'user' && tools[0].sourceInfo.origin === 'package' &&
    realpathSync.native(tools[0].sourceInfo.path) === entry, 'Pinned user-scope workflow tool unavailable or shadowed');
  const [contracts, resources, ceilings] = await Promise.all([
    import(exported('/preflight')), import(exported('/workflow-resources')), import(exported('/capability-ceiling'))
  ]);
  return {...contracts, ...resources, ...ceilings, packageDir, agentDir};
}
type APIs = Awaited<ReturnType<typeof pinnedApis>>;

function launchParams(spec: Spec, cwd: string) {
  return {agent:spec.agent, agentScope:'user', context:'fresh', task:spec.task, cwd,
    output:false, worktree:false, outputSchema:spec.outputSchema, agentContract:{version:1},
    share:false, skill:false};
}

function allowedTools(spec:Spec) {
  // Goal Workers submit exact patches; only the host may apply them.
  return spec.agent==='worker' && (spec.outputSchema as any).properties?.edits ? plannerTools : roleTools[spec.agent];
}
function restrict(apis: APIs, sessionId: string, spec: Spec) {
  return apis.registerSubagentCapabilityCeiling({sessionId, source:'pi-setup.implementation',
    ceiling:{allowedAgents:[spec.agent], allowedTools:allowedTools(spec), denyExtensions:true}});
}

// Preflight's public projection does not expose machine placement. Check the
// documented Pi settings in both scopes, including provider-scoped overrides.
function requireLocalRole(apis: APIs, pi: ExtensionAPI, ctx: ExtensionContext, role: Role) {
  const files = [join(apis.agentDir, 'settings.json'), join(ctx.cwd, CONFIG_DIR_NAME, 'settings.json')];
  let effective;
  try { effective = pi.getSettings(); }
  catch { throw new Error('Cannot read Pi settings for managed preflight'); }
  const settingsFiles = files.map(file => configJson(() => readLocal(file) ?? '{}', 'Pi settings for managed preflight'));
  for (const settings of [effective, ...settingsFiles]) {
    const subagents = settings?.subagents;
    const overrides = [subagents?.agentOverrides, ...Object.values(subagents?.agentOverridesByProvider ?? {})];
    requireEvidence(overrides.every(item => item?.[role]?.machine === undefined || item[role].machine === false),
      `Machine placement is not supported for managed ${role}`);
    if (role === 'planner') {
      requireEvidence(overrides.every(item => Object.keys(item?.planner ?? {}).every(key =>
        ['model', 'thinking', 'defaultProvider', 'fast', 'machine'].includes(key))), 'Unexpected managed Planner override');
    }
  }
  if (role === 'planner') {
    requireEvidence(realpathSync.native(checkout) === checkout && usesCheckout(settingsFiles[0]?.packages, apis.agentDir, checkout),
      'Register this Pi Setup checkout as a user package to use its managed Planner');
    return join(checkout, 'agents', 'planner.md');
  }
}

async function preflight(apis: APIs, pi: ExtensionAPI, ctx: ExtensionContext, spec: Spec): Promise<{
  definitionDigest:string, launchContractDigest:string, model:{provider:string, model:string}, selection:string, thinking:string | undefined,
  capabilitySources:string[], runtimeExtensions:string[]
}> {
  const plannerPath = requireLocalRole(apis, pi, ctx, spec.agent);
  const sessionId = ctx.sessionManager.getSessionId();
  const availableModels = ctx.modelRegistry.getAvailable();
  const result = await apis.resolveSubagentLaunchContract({
    ...launchParams(spec, ctx.cwd), availableModels, projectTrusted:ctx.isProjectTrusted(), runtimeSnapshotHost:pi,
    parentSessionId:sessionId, parentSessionFile:ctx.sessionManager.getSessionFile(), parentLeafId:ctx.sessionManager.getLeafId(),
    parentModel:ctx.model && {provider:ctx.model.provider,id:ctx.model.id},
    scopedModelIds:ctx.scopedModels.map(({model}) => `${model.provider}/${model.id}`),
    knownProviders:() => ctx.modelRegistry.getAll().map(model => model.provider),
    capabilityCeiling:apis.resolveCurrentSubagentCapabilityCeiling(sessionId)
  }).catch(() => { throw new Error(`Cannot resolve managed ${spec.agent} preflight`); });
  if (!result.ok) throw new Error(`Cannot preflight ${plannerPath ? 'package' : 'built-in'} ${spec.agent} (${result.code})`);
  const {agent, context, tools, skills, model, thinking, launchContractDigest, protocol, diagnostics} = result.contract;
  // Actual session paths come from native launch, not a preflight projection.
  requireEvidence(!diagnostics.some(({severity,message}: {severity:string,message:string}) =>
    severity === 'host-required' && !message.startsWith('No sessionRoot/sessionDir was supplied;')),
    `Incomplete ${spec.agent} launch preflight`);
  requireEvidence(agent.name === spec.agent && agent.source === (plannerPath ? 'package' : 'builtin') &&
    agent.shadowedCandidates.length === 0 &&
    realpathSync.native(agent.filePath) === (plannerPath ?? join(apis.packageDir, 'agents', `${spec.agent}.md`)) &&
    protocol.packageVersion === pins.subagents.version, `Unexpected ${spec.agent} agent origin`);
  if (plannerPath) {
    requireEvidence(result.contract.systemPromptMode === 'replace' && result.contract.inheritProjectContext &&
      !result.contract.inheritGlobalContext && !result.contract.inheritSkills, 'Unsafe managed Planner context');
  }
  const role = allowedTools(spec);
  const matches = (actual: string[], expected: string[]) =>
    actual.length === expected.length && new Set(actual).size === actual.length && actual.every(name => expected.includes(name));
  requireEvidence(context === 'fresh' && tools.explicitAllowlist && !tools.fanoutAuthorized && tools.disableAmbientExtensions &&
    matches(tools.declaredBuiltin, role) && matches(tools.effectiveAllowlist, [...role, 'structured_output']) &&
    [skills.resolved, tools.mcp, tools.effectiveMcpTools, tools.toolExtensionPaths,
      tools.configuredExtensions, tools.requiredExtensionIds].every(list => list.length === 0) &&
    tools.runtimeExtensions.every((path: string) => path.startsWith(apis.packageDir + sep)) &&
    matches(tools.extensionArgs, tools.runtimeExtensions), `Unsafe ${spec.agent} tool or extension contract`);
  const selected = availableModels.find(({provider,id}) => model === `${provider}/${id}` || model === `${provider}/${id}:${thinking}`);
  if (!model || !selected || !ctx.modelRegistry.getProvider(selected.provider)?.getModels().some(candidate =>
    candidate.id === selected.id && candidate.api === selected.api)) {
    throw new Error(`No available physical model for ${spec.agent}; check the configured model`);
  }
  return {definitionDigest:agent.definitionDigest, launchContractDigest, model:{provider:selected.provider, model:selected.id}, selection:model, thinking,
    capabilitySources:tools.capabilityCeiling?.sources ?? [], runtimeExtensions:tools.runtimeExtensions};
}

async function launchStage({apis, pi, ctx, specs, approved, signal, completionEvent, trackDispatch, assertSession, verifyDispatch,
  parallelHead, parallelPair, measureUsage = verifyDispatch !== undefined, notifyChildFailure = true}: {
  apis:APIs, pi:ExtensionAPI, ctx:ExtensionContext, specs:Spec[], approved:RoleApproval, signal:AbortSignal,
  completionEvent:string, trackDispatch:(requestId:string, runId?:string) => void, assertSession?:() => void,
  verifyDispatch?:() => void, parallelHead?:string, parallelPair?:ParallelPairIdentity, measureUsage?:boolean, notifyChildFailure?:boolean
}) {
  const [spec] = specs;
  const parallel = parallelHead !== undefined;
  const guardedParallelStage = parallel || parallelPair !== undefined;
  let runId: string | undefined;
  let mayHaveSent = false;
  let cap: ReturnType<typeof restrict> | undefined;
  let dispose = () => {};
  let unsubscribe = () => {};
  try {
    assertSession?.();
    const sessionFile = ctx.sessionManager.getSessionFile();
    const sessionId = ctx.sessionManager.getSessionId();
    const cwd = ctx.cwd;
    cap = restrict(apis, sessionId, spec);
    const current = [];
    for (const child of specs) {
      assertSession?.();
      const resolved = await preflight(apis, pi, ctx, child);
      requireEvidence(resolved.definitionDigest === approved.definitionDigest && resolved.selection === approved.selection &&
        resolved.thinking === approved.thinking && ctx.isProjectTrusted() && ctx.sessionManager.getSessionId() === sessionId &&
        (!guardedParallelStage || (equal(resolved.capabilitySources,approved.capabilitySources) &&
          equal(resolved.runtimeExtensions,approved.runtimeExtensions))), `Approved ${child.agent} launch contract changed`);
      current.push({key:child.key, ...resolved});
    }
    signal = AbortSignal.any([signal, AbortSignal.timeout(stageMs + 15000)]);
    signal.throwIfAborted();
    const requestId = randomUUID();
    const name = `pi-setup.implementation.${requestId}`;
    // Review changes are child task context inside the trusted resource, never
    // public RPC args. Encode as JS data, not as instructions or shell source.
    const encode = (value:unknown) => JSON.stringify(value).replace(/[\u2028\u2029]/g, c => c==='\u2028'?'\\u2028':'\\u2029');
    const script = parallel ? `return await runs.all(${encode(specs.map(child => ({key:child.key, ...launchParams(child, cwd),
      worktree:true, baseRef:'HEAD'})))});` : `return await runs.run(${encode(spec.key)}, ${encode(launchParams(spec, cwd))});`;
    const scriptDigest = digest(script);
    let consumed = false;
    const resource = apis.registerWorkflowResource({sessionId, definition:{name, version:1, resolve(args:object) {
      if (consumed || signal.aborted || Object.keys(args).length) return {error:'Managed stage is not available'};
      consumed = true;
      return {script};
    }}});
    dispose = () => resource.dispose();
    let completion: any;
    let conflictingCompletion = false;
    unsubscribe = pi.events.on(completionEvent, (event: any) => {
      if (event?.toolCallId !== `rpc-spawn-${requestId}`) return;
      if (event.sessionId !== sessionFile || !isRunId(event.runId)) {
        if (guardedParallelStage) conflictingCompletion = true;
        return;
      }
      if (guardedParallelStage && completion && !equal(completion, event)) conflictingCompletion = true;
      completion = event;
    });
    stage(parallel ? 'pair' : spec.agent);
    const launch = await workflowRpc(pi, 'spawn', {workflow:name, cwd, agentScope:'user', async:true,
      mission:false, options:{timeoutMs:stageMs, artifactDir:'temp'}},
    {signal, requestId, beforeEmit:() => {
      assertSession?.();
      requireStableTemp();
      if (parallel) requireNativeParallelLayout(cwd, apis.agentDir);
      verifyDispatch?.();
      trackDispatch(requestId);
      // Even emit() throwing does not prove none of its listeners saw the RPC.
      mayHaveSent = true;
    }});
    dispose(); // No later lookup or native replay may resolve this name.
    requireEvidence(launch.success, `Could not start managed ${spec.agent} workflow`);
    const {asyncDir, workflow, toolCallId} = launch.data.details;
    const claimedRunId = launch.data.details.runId;
    requireEvidence(isRunId(claimedRunId) && toolCallId === `rpc-spawn-${requestId}`, 'Uncorrelated workflow dispatch');
    runId = claimedRunId;
    const provenance = workflow?.resource;
    requireEvidence(consumed && provenance?.name === name && provenance.kind === 'workflow' && provenance.version === 1 &&
      provenance.invocation === 'named' && provenance.expansion === 'resolved' && isRunId(provenance.id) &&
      workflow.scriptDigest === scriptDigest, 'Unexpected named workflow dispatch');
    while (!completion && !conflictingCompletion) await wait(100, undefined, {signal});
    stage('evidence');
    requireEvidence(!conflictingCompletion, 'Conflicting parallel workflow completion');
    requireEvidence(completion.runId === runId && completion.success === true && completion.state === 'complete',
      `Managed ${spec.agent} did not complete successfully`);
    const status = readWorkflowArtifact(asyncDir, runId, 'status.json');
    const receipt = readWorkflowArtifact(asyncDir, runId, 'workflow-receipt.json');
    let targeted;
    do {
      targeted = await workflowRpc(pi, 'status', {id:runId}, {signal});
      const details = targeted.data?.details;
      requireEvidence(targeted.success && details?.runId === runId && details.toolCallId === toolCallId,
        'Uncorrelated process-terminal status');
      if (details.workflowTerminalProof?.state !== 'pending') break;
      await wait(250, undefined, {signal});
    } while (true);
    if (guardedParallelStage) {
      assertSession?.();
      requireEvidence(!conflictingCompletion, 'Conflicting parallel workflow completion');
    }
    correlateWorkflow({launch, completion, targeted, status, receipt, sessionFile, cwd});
    requireEvidence(status.workflow.scriptDigest === scriptDigest && completion.workflow?.scriptDigest === scriptDigest,
      'Workflow script changed');
    let verified;
    if (guardedParallelStage) {
      const {capabilitySources, runtimeExtensions} = approved;
      const authority = {allowedTools:roleTools[spec.agent], capabilitySources, runtimeExtensions};
      const evidence = {launch, targeted, status, completion, receipt, approvals:current, authority, cwd, sessionFile};
      verified = parallel ? verifiedParallelChildren({...evidence, agentDir:apis.agentDir, approvedHead:parallelHead}) :
        verifiedParallelReviewer(evidence, parallelPair, spec);
    } else {
      const {value} = status.workflow;
      if (!isRunId(value?.runId) || value.asyncDir !== join(dirname(asyncDir),value.runId)) throw new WorkflowLocationError();
      const child = readWorkflowArtifact(value.asyncDir, value.runId, 'status.json');
      signal.throwIfAborted();
      const childProof = readWorkflowArtifact(value.asyncDir, value.runId, 'process-terminal.json');
      verified = verifiedChild({status, completion, receipt, proof:targeted.data.details.workflowTerminalProof, child, childProof, spec,
        launchContractDigest:current[0].launchContractDigest, model:current[0].model, measureUsage});
    }
    signal.throwIfAborted();
    if (guardedParallelStage) assertSession?.();
    trackDispatch(requestId, runId);
    return verified;
  } catch (error) {
    // Stop is acknowledgement only. Never turn uncertainty into success or
    // release the core's project claim, even when this request is accepted.
    if (runId) await workflowRpc(pi, 'stop', {id:runId}, {timeout:2000}).catch(() => {});
    if (notifyChildFailure) {
      const detail = signal.aborted ? 'Stage interrupted or deadline exceeded.' : displayDiagnostic(error, 'Invalid child evidence');
      ctx.ui.notify(`Managed child blocked (${spec.key}): ${detail} ` + (mayHaveSent ?
        'Settlement uncertain. Preserve the claim and inspect native workflow and process evidence privately; do not retry.' :
        'Not sent. Check the pinned user roles and settings.'), 'error');
    }
    if (!mayHaveSent) throw new ChildNotDispatchedError();
    throw new UncertainChildEvidenceError(error instanceof WorkflowLocationError ? 'artifact_location' : undefined);
  } finally {
    unsubscribe();
    dispose();
    cap?.dispose();
  }
}

function planningDisplay(text:string) {
  return text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, char =>
    char === '\n' ? char : `\\u{${char.codePointAt(0)!.toString(16)}}`);
}

function auditJson(value:string | readonly string[]) {
  return planningDisplay(JSON.stringify(value));
}

function displayAuditFinding(finding:AuditFinding, number:number) {
  return [
    `${number}. Path: ${auditJson(finding.path)}; line: ${finding.line}`,
    `   Problem: ${auditJson(finding.problem)}`,
    `   Proposed fix: ${auditJson(finding.fix)}`,
    `   Exact files: ${auditJson(finding.files)}`
  ].join('\n');
}

function displayDiagnostic(error:unknown, fallback:string) {
  return error instanceof Error && !('code' in error) ? planningDisplay(diagnostic(error, fallback)).slice(0, 500) : fallback;
}

// Wrap without dropping spaces or the final empty line. The reviewed string
// stays immutable; paging changes only the rows shown in the terminal.
function previewRows(text:string, width:number) {
  const segmenter = new Intl.Segmenter();
  const rows:string[] = [];
  for (const line of text.split('\n')) {
    let row = '', columns = 0;
    for (const {segment} of segmenter.segment(line)) {
      const next = visibleWidth(segment);
      if (columns + next > width) { rows.push(row); row = ''; columns = 0; }
      row += segment;
      columns += next;
    }
    rows.push(row);
  }
  return rows;
}

async function previewText(ctx:ExtensionContext, signal:AbortSignal, title:string, text:string, kind:'permission'|'question') {
  const previewSignal = AbortSignal.any([signal, AbortSignal.timeout(dialogMs)]);
  if (previewSignal.aborted) return false;
  const reviewed = await ctx.ui.custom<boolean>((tui, theme, keybindings, done) => {
    let page = 0, columns = 0, pageSize = 0, rows:string[] = [];
    let shown = false, terminalColumns = 0, terminalRows = 0;
    const finish = (result:boolean) => {
      previewSignal.removeEventListener('abort', cancel);
      done(result);
    };
    const cancel = () => finish(false);
    previewSignal.addEventListener('abort', cancel, {once:true});
    const hint = (key:Parameters<typeof keybindings.getKeys>[0], action:string) =>
      `${keybindings.getKeys(key).join('/')}: ${action}`;
    return {
      render(width) {
        terminalColumns = tui.terminal.columns;
        terminalRows = tui.terminal.rows;
        const size = Math.min(12, terminalRows - 9);
        shown = width >= 32 && size >= 1;
        if (!shown) {
          pageSize = 0;
          return [truncateToWidth('Enlarge the terminal, or cancel.', width)];
        }
        if (width !== columns) rows = previewRows(text, width);
        if (width !== columns || size !== pageSize) { page = 0; columns = width; pageSize = size; }
        const count = Math.ceil(rows.length / pageSize);
        return [theme.bold(truncateToWidth(`${page + 1}/${count} ${title}`, width)),
          ...rows.slice(page * pageSize, (page + 1) * pageSize),
          truncateToWidth(hint('tui.select.confirm', page + 1 === count ? 'continue' : 'next'), width),
          truncateToWidth(`${hint('tui.select.up', 'back')} · ${hint('tui.select.cancel', 'cancel')}`, width)];
      },
      handleInput(input) {
        if (keybindings.matches(input, 'tui.select.cancel')) return cancel();
        // Do not advance past a page that hasn't rendered, even if input is buffered.
        if (!shown || isKeyRepeat(input) || terminalColumns !== tui.terminal.columns || terminalRows !== tui.terminal.rows) return;
        if (keybindings.matches(input, 'tui.select.up')) page = Math.max(0, page - 1);
        else if (keybindings.matches(input, 'tui.select.confirm')) {
          if ((page + 1) * pageSize >= rows.length) return finish(true);
          page++;
        } else return;
        shown = false;
        tui.requestRender();
      },
      invalidate() { shown = false; },
      dispose() { previewSignal.removeEventListener('abort', cancel); }
    };
  }, {blocked:{kind,message:title}});
  return reviewed === true && !previewSignal.aborted;
}

async function confirmWithPreview(ctx:ExtensionContext, signal:AbortSignal, title:string, preview:string, action:string) {
  signal.throwIfAborted();
  stage('consent');
  if (ctx.mode === 'tui') {
    // Native confirm has no scrolling; review every page before a separate
    // permission prompt whose default option cancels.
    if (!await previewText(ctx, signal, title, preview, 'permission')) return false;
    return await ctx.ui.select(title, ['Cancel', action], {signal, timeout:dialogMs, blockedKind:'permission'}) === action;
  }
  return ctx.ui.confirm(title, preview, {signal, timeout:dialogMs});
}

function requireManagedSession(ctx:ExtensionContext) {
  requireEvidence(ctx.isIdle() && ctx.isProjectTrusted() && realpathSync.native(ctx.cwd) === ctx.cwd &&
    ctx.sessionManager.getSessionFile(), sessionRequired);
}

function continuousMilestoneArgs(args:string) {
  if (/[^ -~]/.test(args)) return;
  const match = /^(\S+) --continuous (\S+) --max-attempts ([1-6]) --max-tokens ([1-9][0-9]{0,7})$/.exec(args);
  if (!match) return;
  const [, id, taskList, attempts, tokens] = match;
  const taskIds = taskList.split(',');
  const maxTokens = Number(tokens);
  if (!milestoneId(id) || taskIds.length < 2 || taskIds.length > 4 || !taskIds.every(milestoneId) ||
      new Set(taskIds).size !== taskIds.length || maxTokens > 10000000) return;
  return {id, taskIds, maxAttempts:Number(attempts), maxTokens};
}

export default function implementationExtension(pi: ExtensionAPI) {
  let lifetime = new AbortController();
  let latestAudit:SessionAudit | undefined;
  let busy = false;
  const managedRuns = new Set<string>();
  const pending = new Set<string>();
  let managedWake = false;
  function applyDispatch(data:unknown) {
    if (!data || typeof data !== 'object') return;
    const {requestId,runId} = data as {requestId?:unknown,runId?:unknown};
    if (typeof requestId !== 'string' || !isRunId(requestId)) return;
    if (typeof runId === 'string' && isRunId(runId)) {
      if (pending.delete(requestId)) managedRuns.add(runId);
    } else pending.add(requestId);
  }
  function trackDispatch(requestId:string, runId?:string) {
    const data = {requestId,runId};
    pi.appendEntry(dispatchEntry, data);
    applyDispatch(data);
  }
  pi.on('session_start', (_event, ctx) => {
    lifetime = new AbortController();
    latestAudit = undefined;
    pending.clear();
    managedRuns.clear();
    // Workspace effects are not subject to chat branching, so read all entries.
    for (const entry of ctx.sessionManager.getEntries()) {
      if (entry.type === 'custom' && entry.customType === dispatchEntry && entry.data) applyDispatch(entry.data);
    }
  });
  pi.on('session_shutdown', () => {
    latestAudit = undefined;
    lifetime.abort();
  });
  // A native wake can start before its run is verified. Latch through the
  // whole turn, including when dispatch settles or another start is reported.
  pi.on('before_agent_start', event => {
    if (event.messageType !== 'custom') return;
    const {customType,details} = event.message;
    const runs = (details as {runs?: {runId:string}[]} | undefined)?.runs;
    managedWake ||= busy || pending.size>0 || (customType === 'subagent-notify' &&
      Array.isArray(runs) && runs.some(run => managedRuns.has(run?.runId)));
  });
  pi.on('agent_settled', () => { managedWake = false; });
  pi.on('tool_call', () => busy || pending.size || managedWake ? {block:true, reason:'Managed implementation owns this transition'} : undefined);

  function sessionGuard(ctx:ExtensionContext, signal:AbortSignal, errorMessage:string) {
    const cwd = ctx.cwd;
    const sessionId = ctx.sessionManager.getSessionId();
    const sessionFile = ctx.sessionManager.getSessionFile();
    return () => {
      signal.throwIfAborted();
      requireEvidence(lifetime.signal === signal && ctx.isProjectTrusted() && ctx.cwd === cwd &&
        realpathSync.native(cwd) === cwd && ctx.sessionManager.getSessionId() === sessionId &&
        ctx.sessionManager.getSessionFile() === sessionFile, errorMessage);
    };
  }

  function managedBlock() {
    if (busy) return 'A managed command is already active.';
    if (pending.size) return 'Prior dispatch is uncertain; close this dedicated session and reconcile its claim.';
  }

  function observing(run:(args:string,ctx:ExtensionContext)=>Promise<void>) {
    return (args:string,ctx:ExtensionContext) => {
      if (managedBlock() || !ctx.hasUI) return run(args,ctx);
      return observeManaged({signal:lifetime.signal,
        status:(text?:string)=>ctx.ui.setStatus('pi-setup.progress',text),
        report:(text:string)=>ctx.ui.notify(`Managed evidence: ${text}`,'warning')
      },()=>run(args,ctx));
    };
  }

  async function inspectStatus(args:string, ctx:ExtensionContext) {
    const blocked = managedBlock();
    if (blocked) { ctx.ui.notify(`Managed status: ${blocked}`, 'error'); return; }
    const input = args.trim();
    const selector = /^(task|milestone|claim) +(\S+)$/.exec(input);
    if (input && input!=='claim' && !(selector && milestoneId(selector[2]))) {
      ctx.ui.notify('Managed status: Usage: /pi-status [task <task-id>|milestone <milestone-id>|claim [task-id]]', 'error');
      return;
    }
    let reading = false;
    try {
      requireEvidence(ctx.hasUI && (ctx.mode === 'tui' || ctx.mode === 'rpc'), sessionRequired);
      requireManagedSession(ctx);
      const assertSession = sessionGuard(ctx, lifetime.signal, sessionRequired);
      assertSession();
      reading = true;
      if (input==='claim' || selector?.[1]==='claim') {
        const detail = inspectClaim({cwd:ctx.cwd,agentDir:targetDirectory(getAgentDir()),id:selector?.[2]});
        assertSession();
        ctx.ui.notify(`Managed status: ${detail}`,'info');
        return;
      }
      const kind = selector ? (selector[1] === 'task' ? 'task' : 'milestone') : 'project';
      const status = workflowStatus({cwd:ctx.cwd, agentDir:targetDirectory(getAgentDir()), kind,
        ...(selector ? {id:selector[2]} : {})});
      assertSession();
      const recovery = status.startsWith('Project claimed;') ? ' Stop. Preserve the claim and changes; reconcile native child and test process evidence with the operator. Do not retry.' : '';
      ctx.ui.notify(`Managed status: ${status}${recovery}`, 'info');
    } catch {
      ctx.ui.notify(`Managed status: ${reading ? 'Cannot safely inspect managed workflow evidence. Preserve private records and claims.' : sessionRequired}`, 'error');
    }
  }

  async function prepareLauncher({ctx, agentDir, signal, specs, assertSession, notifyChildFailure}: {
    ctx:ExtensionContext, agentDir:string, signal:AbortSignal, specs:Spec[], assertSession?:() => void, notifyChildFailure?:boolean
  }) {
    requireStableTemp();
    const apis = await pinnedApis(pi, agentDir);
    assertSession?.();
    const ping = await workflowRpc(pi, 'ping', {}, {signal});
    const completionEvent = ping.data?.events?.asyncComplete;
    requireEvidence(ping.success && completionEvent === 'subagent:async-complete' && ping.data.capabilities?.processTerminalProof?.version === 1,
      'Required workflow lifecycle capabilities are unavailable');
    const approved = new Map<Role, RoleApproval>();
    for (const spec of specs) {
      assertSession?.();
      const cap = restrict(apis, ctx.sessionManager.getSessionId(), spec);
      try { approved.set(spec.agent, await preflight(apis, pi, ctx, spec)); }
      finally { cap.dispose(); }
    }
    function stage(specs:Spec[], verifyDispatch?:() => void, parallelOptions?:{parallelHead?:string, parallelPair?:ParallelPairIdentity, measureUsage:false}) {
      const approval = approved.get(specs[0].agent);
      requireEvidence(approval, 'Managed child was not approved');
      return launchStage({apis, pi, ctx, specs, approved:approval!, signal, completionEvent, trackDispatch, assertSession,
        verifyDispatch, notifyChildFailure, ...parallelOptions});
    }
    return {launch:(spec:Spec, verifyDispatch?:() => void) => stage([spec], verifyDispatch), stage};
  }

  async function runGoal(args:string,ctx:ExtensionContext) {
    busy=true;
    const {signal}=lifetime;
    try {
      requireManagedSession(ctx);
      const assertSession=sessionGuard(ctx,signal,sessionRequired);
      const input=parseGoal(args);
      const cwd=ctx.cwd, agentDir=targetDirectory(getAgentDir());
      const {launch}=await prepareLauncher({ctx,agentDir,signal,assertSession,specs:[
        goalPlanSpec({iterations:1,completed:[],failures:[]}), editSpec(childSpec('worker','preflight','Goal patch')),
        childSpec('reviewer','preflight','Review goal changes'),
        goalAuditSpec({iterations:1,completed:[]},{changes:'[]'}).child
      ] as Spec[]});
      const confirm=async (kind:string,s:any)=>{
        assertSession();
        const planning=kind==='planning', resume=kind==='resume';
        const preview=[`Directory: ${planningDisplay(cwd)} · revision ${s.revision}`,`Original objective: ${planningDisplay(JSON.stringify(s.objective))}`,
          `Limits (including planning): ${JSON.stringify(s.limits)}. Used: ${s.iterations} iterations, ${s.tokens} reported child tokens, ${s.corrections} corrections. Time and tokens stop new work, not a billing cap.`,
          planning ? 'One read-only Planner. No tests or changes until you separately approve its scope.' :
            `Mandatory criteria, exact writable files and ordered tasks (untrusted data):\n${JSON.stringify({criteria:s.criteria,scope:s.scope,pending:s.pending},null,2)}`,
          ...planning ? [] : ['Allow automatic replanning within these criteria and files, implementation via validated text patches, independent review, audit and bounded corrections across milestones. No shell for Workers, deletion, credentials, staging, deployment or publication.',
            'node --test --test-reporter=tap runs working-tree code with your privileges before and after approval. NOT sandboxed. Use a trusted, isolated project. Stop other writers. Leave Pi running; /goal pause or stop requests a safe boundary.'],
          'Model calls and native wake turns may cost money. Pi and providers may retain project contents, changes and private evidence. Do not include secrets.'
        ].join('\n\n');
        return confirmWithPreview(ctx,signal,planning?'Approve goal planning?':resume?'Resume autonomous goal?':'Authorize autonomous goal?',preview,planning?'Plan only':'Authorize autonomous execution');
      };
      const result=await executeGoal({...input,cwd,agentDir,signal,assertSession,confirm,launch});
      assertSession();
      const message='id' in result ? formatGoal(result) : 'Approval declined.';
      ctx.ui.notify(`Goal ${result.phase}: ${planningDisplay(message)}`,result.phase==='completed'?'info':'warning');
    } catch (error) {
      const reason=error instanceof GoalError || error instanceof AuditError ? error.message : 'Check trusted session, pinned user roles, Git baseline, claims and private evidence';
      if (!signal.aborted) ctx.ui.notify(`Goal blocked: ${reason}. Preserve claims; never replay uncertain work.`,'error');
    } finally { busy=false; }
  }
  const startGoal=observing(runGoal);
  pi.registerCommand('goal',{description:'Plan and execute an authorized local goal, or status | inspect | history | pause | resume | stop',handler:async (args,ctx)=>{
    try {
      requireEvidence(ctx.hasUI && ['rpc','tui'].includes(ctx.mode) && ctx.isProjectTrusted() && ctx.sessionManager.getSessionFile(),sessionRequired);
      const {action}=parseGoal(args);
      if (action==='start' || action==='resume') {
        const blocked=managedBlock();
        if (blocked) { ctx.ui.notify(`Goal blocked: ${blocked}`,'error'); return; }
        // Returning frees Pi's TUI input loop for controls while retaining
        // managed ownership until the last native child settles.
        void startGoal(args,ctx).catch(()=>ctx.ui.notify('Goal blocked: inspect the project claim.','error'));
        return;
      }
      const assertSession=sessionGuard(ctx,lifetime.signal,sessionRequired);
      assertSession();
      const options={cwd:ctx.cwd,agentDir:targetDirectory(getAgentDir()),assertSession};
      const message=['pause','stop'].includes(action) ? goalControl(options,action) : inspectGoal(options,action);
      ctx.ui.notify(`Goal ${action}: ${planningDisplay(message)}`,'info');
    } catch {
      ctx.ui.notify('Goal blocked: check the trusted project, private state and command. /goal [--iterations=N --tokens=N --] <objective> | status | inspect | history | pause | resume | stop','error');
    }
  }});

  pi.registerCommand('pi-recover',{description:'Seal a failed first local dispatch or review after a verified restart',handler:observing(executeRecovery)});
  async function executeRecovery(args:string,ctx:ExtensionContext) {
    const blocked=managedBlock();
    if (blocked) return ctx.ui.notify(`Managed recovery blocked: ${blocked}`,'error');
    const match=/^(prepare|review) +([a-z0-9][a-z0-9_-]{0,63})$/.exec(args);
    if (!match) return ctx.ui.notify('Managed recovery blocked: Usage: /pi-recover prepare <task-id> or /pi-recover review <task-id>','error');
    const [,mode,id]=match, preparing=mode==='prepare';
    const {signal}=lifetime;
    busy=true;
    try {
      requireEvidence(ctx.hasUI && (ctx.mode==='tui' || ctx.mode==='rpc'),sessionRequired);
      requireManagedSession(ctx);
      const assertSession=sessionGuard(ctx,signal,sessionRequired);
      const agentDir=targetDirectory(getAgentDir());
      const task=await ctx.ui.input('Re-enter the original single-line implementation requirements exactly. No secrets. Pi may retain this input.',
        'Original requirements, or cancel',{signal,timeout:dialogMs});
      assertSession();
      if (!task) return ctx.ui.notify('Managed recovery cancelled.','info');
      const launcher=preparing ? undefined : await prepareLauncher({ctx,agentDir,signal,assertSession,notifyChildFailure:false,
        specs:[childSpec('reviewer','preflight','Review existing changes') as Spec]});
      const result=await recover({cwd:ctx.cwd,agentDir,id,mode,task,assertSession,signal,launch:launcher?.launch,
        confirm:async facts=>{
          assertSession();
          const preview=[`Directory: ${planningDisplay(ctx.cwd)}. Task: ${id}. Attempt 1, no corrections spent.`,
            `HEAD: ${facts.head}. Revision: ${facts.revision}.`, `Original requirements (untrusted): ${auditJson(task)}`,
            `All changed paths (untrusted): ${auditJson(facts.paths)}. Evidence: ${facts.bytes}/${facts.limit} bytes.`,
            `Original checks (${facts.checks}): ${planningDisplay(facts.command)}.`,
            'Confirm exclusive ownership, other writers closed, and that the original dispatch and all its processes ran only on this same trusted local machine. No remote work, containers, shared storage, restored sessions or automatic restarts. Stop on uncertainty.',
            'The original task stays failed and spent. No Worker, retry, correction, staging, commit or publication.',
            preparing ? 'Abandon the original dispatch permanently. Seal only the current evidence privately. The claim stays active. No tests, Reviewer, or restart. A full restart of this machine and separate consent are required.' :
              'Confirm a full local machine restart after sealing. Spend one recovery review now. Run project tests with your privileges before review and after approval. A fresh read-only Reviewer receives the requirements and all staged, unstaged and nonignored new changes. Calls may incur charges and providers may retain context. No secrets. Only success archives the claim and records independent review, never implementation approval. Failure before archival retains the claim. If publication is uncertain, stop and inspect the private records.'
          ].join('\n\n');
          return confirmWithPreview(ctx,signal,preparing?'Seal failed attempt?':'Authorize one recovery review?',preview,
            preparing?'Seal only':'Test, review and archive only on success');
        }});
      const message=result.phase==='blocked' ? `${result.reason}. Stop; preserve the claim, changes and private records. No automatic retry.` :
        result.phase==='prepared' ? 'Claim retained. Restart the local host before requesting review.' :
        result.phase==='recovered' ? `Independent review and final checks passed for ${result.revision}. Claim archived. Original attempt remains failed.` : 'No authorization given.';
      ctx.ui.notify(`Managed recovery ${result.phase}: ${message}`,result.phase==='blocked'?'warning':'info');
    } catch { ctx.ui.notify('Managed recovery blocked: Check trusted session and capabilities; preserve claim and evidence.','error'); }
    finally { busy=false; }
  }

  async function executeStandalone(args:string, ctx:ExtensionContext, mode:'verification'|'review') {
    const label = `Standalone ${mode}`;
    const blocked = managedBlock();
    if (blocked) { ctx.ui.notify(`${label} blocked: ${blocked}`, 'error'); return; }
    const reviewing = mode === 'review';
    const selected = selectChecks(args);
    const input = selected?.input ?? '';
    const selection = /^--profile +(node|python|go)(?: +|$)/.exec(input);
    const profile = selection?.[1] ?? 'node';
    const rest = selection ? input.slice(selection[0].length).trim() : input;
    const large = reviewing && /^--large(?: |$)/.test(rest);
    const focus = large ? rest.slice('--large'.length).trim() : rest;
    const invalidFocus = focus.startsWith('--') || /(?:^|\s)--(?:profile|large)(?=[=\s]|$)/u.test(focus) || Buffer.byteLength(focus) > 4000;
    if (!selected || selected.checks && selection || /[\p{C}\p{Zl}\p{Zp}]/u.test(args) || (reviewing ? invalidFocus : focus !== '')) {
      const usage = reviewing ? `/pi-review ${standaloneProfileOption} [--large] [single-line focus, max 4000 UTF-8 bytes]` : `/pi-verify ${standaloneProfileOption}`;
      ctx.ui.notify(`${label} blocked: Usage: ${usage}`, 'error');
      return;
    }
    busy = true;
    const {signal} = lifetime;
    let failure = `${sessionRequired} (TUI or RPC).`;
    try {
      requireEvidence(ctx.hasUI && (ctx.mode === 'tui' || ctx.mode === 'rpc'), sessionRequired);
      requireManagedSession(ctx);
      const assertSession = sessionGuard(ctx, signal, 'Standalone session or project root changed');
      assertSession();
      failure = 'Cannot safely verify the workflow prerequisites or evidence.';
      const cwd = ctx.cwd;
      const agentDir = targetDirectory(getAgentDir());
      const confirm = async (facts:{cwd:string, revision:string, focus?:string, maxReviewBytes?:number, reviewBytes?:number, profile?:string, command?:string}) => {
        assertSession();
        const preview = [
          `Directory: ${planningDisplay(facts.cwd)}`, `Revision: ${facts.revision}`,
          ...(facts.profile ? [`Verification profile: ${facts.profile}.`] : []),
          `Checks: ${facts.command ?? 'node --test --test-reporter=tap'} (${reviewing ? 'before review and after approval' : 'once'}).`,
          ...(facts.profile === 'python' ? ['Python uses standard-library unittest discovery at the project root without writing .pyc files.'] :
            facts.profile === 'go' ? ['Go checks the current module with ./... (excluding nested modules), without cached test results or network dependency fetches.'] : []),
          'This runs project test code with your privileges. Use only a trusted project and test suite.',
          ...(facts.profile ? ['These checks are not a sandbox.'] : []),
          ...(reviewing ? [
            `Focus: ${facts.focus ? JSON.stringify(facts.focus) : '(none)'}. The focus does not narrow the changes reviewed.`,
            ...(large ? [`Large review: ${facts.reviewBytes} bytes of complete evidence for this invocation only.`] : []),
            `One fresh read-only Reviewer receives all existing staged, unstaged, and nonignored untracked changes against HEAD, up to ${facts.maxReviewBytes} bytes. Oversized evidence blocks review rather than being truncated.`,
            'Review and native parent notifications can incur model charges. Pi, pi-subagents and model providers may retain the focus and project context, including changed paths and text. Keep findings private and do not proceed if the focus, files or changes contain secrets.'
          ] : ['No model calls or child agents.']),
          'No automatic fixes, retries, staging, commits or publication. This does not grant implementation approval.'
        ].join('\n\n');
        const confirmed = await confirmWithPreview(ctx, signal, `Approve standalone ${mode}?`, preview,
          reviewing ? 'Run checks and independent review' : facts.profile ? `Run the fixed ${facts.profile} check` : 'Run the fixed Node check');
        assertSession();
        return confirmed === true;
      };
      const common = {cwd, agentDir, signal, assertSession, confirm, ...(selected.checks ? {checks:selected.checks} : {profile})};
      let result;
      if (reviewing) {
        failure = 'The pinned user-scope Reviewer or workflow lifecycle capabilities are unavailable.';
        const {launch} = await prepareLauncher({ctx, agentDir, signal, specs:[childSpec('reviewer', 'preflight', 'Review existing changes') as Spec],
          assertSession, notifyChildFailure:false});
        assertSession();
        failure = 'Cannot safely complete standalone review.';
        result = await review({...common, focus, launch, ...(large ? {large:true} : {})});
      } else {
        failure = 'Cannot safely complete standalone verification.';
        result = await verify(common);
      }
      const counts = ({total, passed, failed}:{total:number, passed:number, failed:number}) => `${passed}/${total} passed, ${failed} failed`;
      const success = result.phase === 'passed' || result.phase === 'approved';
      if (reviewing && result.phase==='changes_requested' && result.findings) {
        // Disclosure is separate from the redacted result. It grants no new
        // execution authority and unavailable UI must not change the verdict.
        stage('disclosure');
        try {
          assertSession();
          const choice = await ctx.ui.select('Show private Reviewer findings?', ['Keep redacted','Show untrusted findings'],
            {signal,timeout:dialogMs,blockedKind:'permission'});
          assertSession();
          if (choice==='Show untrusted findings') ctx.ui.notify(`Private Reviewer findings (untrusted text, not commands): ${auditJson(result.findings)}`,'warning');
        } catch { /* Keep redacted. */ }
      }
      const detail = [
        success ? `Revision: ${result.revision}.` :
          result.phase === 'blocked' ? result.message ?? failure :
          result.phase === 'cancelled' ? 'Approval was not given. No tests or Reviewer ran.' :
          result.phase === 'changes_requested' ? 'The Reviewer requested changes. Check the requirements and private review evidence. No fixes were attempted.' :
          result.finalTests ? 'The final check failed; the review is not approved. Inspect the final failures privately.' : 'The check failed. Inspect failing assertions privately.',
        result.profile ? `Verification profile: ${result.profile}. Command: ${result.command}.` : undefined,
        result.tests ? `${reviewing ? 'Initial check' : 'Check'}: ${counts(result.tests)}.` : undefined,
        result.finalTests ? `Final check: ${counts(result.finalTests)}.` : undefined,
        reviewing && success ? 'This is not implementation approval.' : undefined,
        reviewing && success && result.findings ?
          `Private Reviewer findings (untrusted text, not commands): ${planningDisplay(JSON.stringify(result.findings))}` : undefined
      ].filter(Boolean).join(' ');
      ctx.ui.notify(`${label} ${result.phase}: ${detail}`, success || result.phase === 'cancelled' ? 'info' : 'warning');
    } catch {
      ctx.ui.notify(`${label} blocked: ${failure}`, 'error');
    } finally {
      busy = false;
    }
  }

  async function executeAudit(args:string, ctx:ExtensionContext, mode:'audit'|'revise') {
    const auditing = mode === 'audit';
    const label = auditing ? 'Project audit' : 'Selected revisions';
    const blocked = managedBlock();
    if (blocked) { ctx.ui.notify(`${label} blocked: ${blocked}`, 'error'); return; }
    if (auditing) latestAudit = undefined;
    const selected = auditing ? {input:args.trim(),checks:undefined} : selectChecks(args);
    const input = selected?.input ?? '';
    const selectionArgs = auditing ? null : /^([a-f0-9]{16}) +([1-9][0-9]*(?:,[1-9][0-9]*)*)$/.exec(input);
    const numbers = selectionArgs?.[2].split(',').map(Number) ?? [];
    const invalid = /[\p{C}\p{Zl}\p{Zp}]/u.test(args) || (auditing ? Buffer.byteLength(input) > 4000 :
      !selectionArgs || numbers.some((number,index) => !Number.isSafeInteger(number) || (index > 0 && number <= numbers[index-1])));
    if (invalid) {
      const usage = auditing ? '/pi-audit [single-line focus, max 4000 UTF-8 bytes]' : '/pi-revise <audit-id> <increasing finding numbers, e.g. 1,3>';
      ctx.ui.notify(`${label} blocked: Usage: ${usage}`, 'error');
      return;
    }

    busy = true;
    const {signal} = lifetime;
    let failure = `${sessionRequired} (TUI or RPC).`;
    try {
      requireEvidence(ctx.hasUI && (ctx.mode === 'tui' || ctx.mode === 'rpc'), sessionRequired);
      requireManagedSession(ctx);
      const cwd = ctx.cwd;
      const sessionId = ctx.sessionManager.getSessionId();
      const sessionFile = ctx.sessionManager.getSessionFile();
      const currentGuard = sessionGuard(ctx, signal, 'Audit or revision session or project root changed');
      currentGuard();
      const saved = latestAudit;
      if (!auditing && (!saved || saved.signal !== signal || saved.cwd !== cwd || saved.sessionId !== sessionId || saved.sessionFile !== sessionFile)) {
        latestAudit = undefined;
        ctx.ui.notify(`${label} blocked: No current audit from this session and project. Run /pi-audit first.`, 'error');
        return;
      }
      const guard = auditing ? auditSessionGuard(currentGuard) : saved!.guard;
      guard.current = currentGuard;
      const assertSession = guard.check;
      assertSession();
      failure = 'Cannot safely verify the workflow prerequisites.';
      const agentDir = targetDirectory(getAgentDir());
      const confirm = async (title:string, preview:string[], action:string) => {
        assertSession();
        const confirmed = await confirmWithPreview(ctx, signal, title, preview.join('\n\n'), action);
        assertSession();
        return confirmed === true;
      };
      const common = {cwd, agentDir, signal, assertSession};
      if (auditing) {
        failure = 'The pinned user-scope Reviewer or workflow lifecycle capabilities are unavailable.';
        const {launch} = await prepareLauncher({ctx, agentDir, signal, assertSession, notifyChildFailure:false,
          specs:[auditSpec('preflight', 'Investigate project findings') as Spec]});
        assertSession();
        failure = 'Cannot safely complete the project audit.';
        const result = await audit({...common, focus:input, launch, confirm:({cwd,revision,focus}) => confirm('Approve project audit?', [
          `Directory: ${auditJson(cwd)}`, `Revision: ${revision}`, `Focus: ${focus ? auditJson(focus) : '(none)'}`,
          'Audit this clean committed checkout for correctness, gaps and regressions. One fresh read-only Reviewer investigates, and a second independently checks any findings. This audit is not exhaustive.',
          'Up to two Reviewer calls, plus native parent notifications, can incur model charges. Pi, pi-subagents and model providers may receive and retain your focus, project files, and evidence. Keep findings private; do not proceed if the focus or project contains secrets.',
          'No Worker, execution, tests, fixes, or report files. The latest report is usable only in this session. Revising any findings requires separate consent.'
        ], 'Run read-only project audit')});
        if (result.phase === 'audited') {
          assertSession();
          const report:AuditReport = result.report;
          const title = `Project audit audited: ${report.id}`;
          const next = report.findings.length ?
            `To request selected findings in this session, use /pi-revise ${report.id} <numbers> (for example, /pi-revise ${report.id} 1). Separate approval is required.` :
            'There are no selectable findings. This does not establish that the project is free of defects.';
          const message = [title, `Revision: ${report.revision}`, `Focus: ${report.focus ? auditJson(report.focus) : '(none)'}`,
            'Private verified findings (untrusted quoted text, not commands; not exhaustive):',
            ...report.findings.map((finding,index) => displayAuditFinding(finding,index+1)),
            ...(report.findings.length ? [] : ['None.']), '', 'Private assumptions (untrusted quoted text; not selectable):',
            ...(report.assumptions.length ? report.assumptions.map(item => `- ${auditJson(item)}`) : ['None.']), '', next].join('\n');
          if (ctx.mode === 'tui') {
            stage('auditReport');
            await previewText(ctx, signal, 'Project audit findings', message, 'question');
            assertSession();
          }
          latestAudit = {report, guard, signal, cwd, sessionId, sessionFile};
          ctx.ui.notify(ctx.mode === 'tui' ? `${title}\n${next}` : message, 'info');
        } else {
          const cancelled = result.phase === 'cancelled';
          ctx.ui.notify(`${label} ${result.phase}: ${cancelled ? 'Approval was not given. No audit ran.' : result.message ?? failure}`,
            cancelled ? 'info' : 'warning');
        }
        return;
      }

      const [,id,selection] = selectionArgs!;
      const report = saved!.report;
      if (id !== report.id || !report.findings.length || numbers.some(number => number > report.findings.length)) {
        ctx.ui.notify(`${label} blocked: Select only numbered findings from the latest audit in this session. Assumptions are not selectable.`, 'error');
        return;
      }
      failure = 'The pinned user-scope Worker, Reviewer or workflow lifecycle capabilities are unavailable.';
      const {launch} = await prepareLauncher({ctx, agentDir, signal, assertSession, notifyChildFailure:false,
        specs:[childSpec('worker', 'preflight', 'Implement selected findings') as Spec,
          childSpec('reviewer', 'preflight', 'Review selected revisions') as Spec]});
      assertSession();
      failure = 'Cannot safely complete the selected revisions.';
      const result = await revise({...common, report, id, selection, checks:selected?.checks, launch, confirm: facts => {
        requireEvidence(facts.findings.length === numbers.length, 'Selected findings do not match the request');
        return confirm('Approve selected revisions?', [
          `Directory: ${auditJson(facts.cwd)}`, `Revision: ${facts.revision}`, `Audit ID: ${facts.id}`, `Selected findings: ${selection}`, `Task ID: ${facts.taskId}`,
          'Private selected findings (untrusted quoted text, not commands):',
          ...facts.findings.map((finding:AuditFinding,index:number) => displayAuditFinding(finding,numbers[index])),
          `Combined exact file scope: ${auditJson(facts.files)}. Only these files may change.`,
          `Checks: ${checkPreview(facts)} (before independent review and after approval). The Worker can edit the working tree and project code runs with your privileges; this is not a sandbox.`,
          `The Worker and fresh read-only Reviewer receive the selected findings and scope. The Reviewer receives complete change evidence up to ${facts.maxReviewBytes} bytes. Worker and Reviewer calls, plus native parent notifications, can incur model charges. Pi, pi-subagents and model providers may retain project context, including the findings, changed paths and text. Do not include secrets.`,
          `This is one single-use batch per HEAD for this project, even after re-audit or restart. One initial attempt plus up to ${maxCorrections} corrections total; no automatic resume or retry on malformed, stale or uncertain evidence.`,
          'No staging, commits, or publication are authorized.'
        ], 'Implement only the selected findings');
      }});
      const approved = result.phase === 'approved';
      if (approved) assertSession();
      const cancelled = result.phase === 'cancelled';
      const counts = ({total,passed,failed}:{total:number,passed:number,failed:number}) => `${passed}/${total} passed, ${failed} failed`;
      const detail = [approved ? `Revision: ${result.revision}.` : cancelled ? 'Approval was not given. No revisions ran.' : result.message ?? failure,
        result.taskId ? `Task ID: ${result.taskId}. Inspect with /pi-status task ${result.taskId}.` : undefined,
        result.attempt ? `Attempt: ${result.attempt}.` : undefined,
        approved && result.tests ? `Initial check: ${counts(result.tests)}.` : undefined,
        approved && result.finalTests ? `Final check: ${counts(result.finalTests)}.` : undefined].filter(Boolean).join(' ');
      ctx.ui.notify(`${label} ${result.phase}: ${detail}`, approved || cancelled ? 'info' : 'warning');
    } catch {
      ctx.ui.notify(`${label} blocked: ${failure}`, 'error');
    } finally {
      busy = false;
    }
  }

  async function executeParallel(scope:{id:string, taskIds:string[]}, ctx:ExtensionContext) {
    const label = 'Parallel milestone';
    const blocked = managedBlock();
    if (blocked) { ctx.ui.notify(`${label} blocked: ${blocked}`, 'error'); return; }
    busy = true;
    const {signal} = lifetime;
    let declined = false;
    try {
      requireEvidence(ctx.hasUI && (ctx.mode === 'tui' || ctx.mode === 'rpc'), sessionRequired);
      requireManagedSession(ctx);
      const assertSession = sessionGuard(ctx, signal, 'Parallel milestone session or project root changed');
      const cwd = ctx.cwd;
      const agentDir = targetDirectory(getAgentDir());
      requireNativeParallelLayout(cwd, agentDir);
      const {stage} = await prepareLauncher({ctx, agentDir, signal, assertSession, notifyChildFailure:false,
        specs:[childSpec('worker', 'preflight', 'Implement one approved isolated milestone task'),
          childSpec('reviewer', 'preflight', 'Review the integrated milestone changes')]});
      assertSession();
      let head:string | undefined;
      let pairStarted = false;
      let pairIdentity:ParallelPairIdentity | undefined;
      let reviewerStarted = false;
      const result = await parallelMilestone({...scope, cwd, agentDir, signal, assertSession,
        confirm:async facts => {
          assertSession();
          requireNativeParallelLayout(cwd, agentDir);
          const preview = [
            `Milestone: ${facts.id}. Authorized tasks: ${facts.taskIds.join(',')}.`,
            `Directory: ${planningDisplay(JSON.stringify(facts.cwd))}`, `Revision: ${facts.revision}. HEAD: ${facts.head}.`,
            `Plan: milestones/${facts.id}.json. Plan digest: ${facts.planDigest}.`,
            'At most two built-in Workers run, each in its own native sibling worktree. The worktrees share Git metadata and may use linked dependencies or configured setup hooks. Worktrees are not a sandbox.',
            'Native capture can stage files in the isolated worktrees and retains the child worktrees, branches, and handoff evidence. Review that evidence and arrange any cleanup manually; this command does not clean up.',
            'This approval authorizes applying only the verified owned file changes to the source working tree, without staging the source. It does not authorize commits or publication. Stop on drift or conflicting evidence; no automatic rollback.',
            `Checks: ${checkPreview(facts)} before one fresh independent integrated Reviewer and after approval (${facts.checks ? '' : '120 seconds per check; '}15-minute child stages). Tests run with your privileges.`,
            `Children and native parent notifications can incur model charges. Pi, pi-subagents and providers may receive and retain requirements, project context, paths and changed text. The Reviewer receives up to ${facts.maxReviewBytes} bytes of change evidence. Do not proceed with secrets.`,
            `Only final integrated approval creates milestones/${facts.id}.report.json, which must be ignored and absent. This is a single-use milestone; no corrections, retry, continuation or resume.`,
            `Full committed plan (criteria, dependencies and exact owned paths):\n${planningDisplay(JSON.stringify(facts.plan, null, 2))}`
          ].join('\n\n');
          const confirmed = await confirmWithPreview(ctx, signal, 'Approve parallel milestone?', preview, 'Run only this parallel pair');
          assertSession();
          declined = confirmed !== true;
          if (confirmed === true) head = facts.head;
          return confirmed === true;
        },
        launchPair:async (specs:IsolatedSpec[], verifyDispatch:() => void) => {
          if (!head || pairStarted || !Array.isArray(specs) || specs.length !== 2 ||
              ![0,1].every(index => typeof specs[index]?.task === 'string' && equal(specs[index],
                {...childSpec('worker', `parallel-${index+1}`, specs[index].task), worktree:true, baseRef:'HEAD'}))) {
            throw new ChildNotDispatchedError();
          }
          pairStarted = true;
          const {workers, identity} = await stage(specs, parallelDispatchGuard(assertSession, verifyDispatch), {parallelHead:head, measureUsage:false});
          pairIdentity = identity;
          return workers;
        },
        launch:(spec:Spec, verifyDispatch:() => void) => {
          if (!pairIdentity || reviewerStarted || spec?.agent !== 'reviewer' || typeof spec.task !== 'string' ||
              !equal(spec, childSpec('reviewer', spec.key, spec.task))) throw new ChildNotDispatchedError();
          reviewerStarted = true;
          return stage([spec], parallelDispatchGuard(assertSession, verifyDispatch), {parallelPair:pairIdentity, measureUsage:false});
        }});
      if (result.phase === 'approved') {
        assertSession();
        ctx.ui.notify(`${label} approved: ${scope.id}. Report: milestones/${scope.id}.report.json`, 'info');
      } else {
        const detail = declined ? 'Approval was not given. No tasks ran.' :
          `${result.reason === 'out_of_scope' ? 'Reason: out_of_scope. ' : ''}${implementationRecovery(result.reason)} Preserve changes, worktrees, private records and claims. Not resumable.`;
        ctx.ui.notify(`${label} blocked: ${detail}`, 'warning');
      }
    } catch {
      ctx.ui.notify(`${label} blocked: ${declined ? 'Approval was not given. No tasks ran.' :
        'Cannot safely admit or complete this request. Preserve changes, private records and claims.'}`, 'error');
    } finally {
      busy = false;
    }
  }

  async function execute(args:string, ctx:ExtensionContext, mode:'implementation'|'milestone'|'planning'|'resume') {
    const parallel = mode === 'milestone' ? parallelMilestoneArgs(args) : undefined;
    if (parallel) return executeParallel(parallel, ctx);
    const resume = mode === 'resume';
    const name = resume ? 'milestone' : mode;
    const continuous = mode === 'milestone' ? continuousMilestoneArgs(args) : undefined;
    const label = continuous ? 'Continuous milestone' : `Managed ${name}`;
    const blocked = managedBlock();
    if (blocked) { ctx.ui.notify(`${label} blocked: ${blocked}`, 'error'); return; }
    busy = true;
    const {signal} = lifetime;
    let declinedContinuous = false;
    try {
      const selected = selectChecks(args);
      requireEvidence(selected && (!selected.checks || mode === 'planning' || mode === 'implementation') &&
        !/(?:^|\s)--profile(?=[=\s]|$)/u.test(selected.input), 'Use --checks followed by one comma-separated list of node,python,swift,ios before the task or goal. Milestones use only committed checks.');
      const {input,checks} = selected;
      const match = /^([a-z0-9][a-z0-9_-]{0,63})\s+([\s\S]+)$/.exec(input);
      if (mode === 'milestone') {
        requireEvidence(continuous || (match && milestoneId(match[2])),
          `Usage: ${args.includes('--continuous') ? continuousMilestoneUsage : args.includes('--parallel') ?
            parallelMilestoneUsage : '/pi-milestone <milestone-id> <next-task-id>'}`);
      }
      requireEvidence(ctx.hasUI && (ctx.mode === 'tui' || ctx.mode === 'rpc'),
        `${mode === 'planning' || resume ? label : 'Managed implementation'} requires an interactive confirmation`);
      requireManagedSession(ctx);
      if (mode === 'planning') {
        requireEvidence(input && Buffer.byteLength(input) <= 4000 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(args),
          'Usage: /pi-plan <single-line goal, max 4000 UTF-8 bytes>');
      } else if (resume) {
        requireEvidence(milestoneId(input), 'Usage: /pi-resume <milestone-id>');
      } else if (mode === 'implementation') {
        requireEvidence(match && match[2].length <= 4000 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(args.replaceAll('\n','')),
          `Usage: ${implementationUsage}. Use printable requirements (max 4000 characters inline).`);
      }
      const id = resume ? input : match?.[1];
      const task = match?.[2];
      const cwd = ctx.cwd;
      const assertSession = sessionGuard(ctx, signal, `${label} session or project root changed`);
      const agentDir = targetDirectory(getAgentDir());
      const roles:Role[] = mode === 'planning' ? ['planner', 'reviewer'] : ['worker', 'reviewer'];
      const specs = roles.map(role => (role === 'planner' ? plannerSpec('preflight', input) :
        childSpec(role, 'preflight', resume ? 'Resume a verified paused milestone' : continuous ? 'Run the approved milestone range' :
          mode === 'planning' ? input : task)) as Spec);
      const {launch} = await prepareLauncher({ctx, agentDir, signal, specs, assertSession, notifyChildFailure:continuous ? false : undefined});
      if (continuous) {
        requireEvidence(assertSession, 'Continuous milestone requires a session guard');
        assertSession();
        const result = await continuousMilestone({...continuous, cwd, agentDir, signal, assertSession,
          launch:(spec:Spec, verifyDispatch:() => void) => {
            if (typeof verifyDispatch !== 'function') throw new ChildNotDispatchedError();
            return launch(spec, verifyDispatch);
          },
          confirm:async facts => {
            assertSession();
            const {maxAttempts, maxTokens, plan, taskId, taskIds} = facts;
            const done = plan.tasks.findIndex((task:{id:string}) => task.id === taskId);
            const preview = [
              `Milestone: ${facts.id}. Authorized tasks: ${taskIds.join(',')}. First task: ${taskId}.`,
              `Directory: ${planningDisplay(JSON.stringify(facts.cwd))}`, `Revision: ${facts.revision}`,
              `Plan: milestones/${facts.id}.json. Plan digest: ${facts.planDigest}.`,
              facts.checkpoint === null ? 'Checkpoint: clean committed baseline.' : `Checkpoint: ${facts.checkpoint} (verified pause).`,
              `Progress: ${done} of ${plan.tasks.length} tasks approved before this invocation. Execution is serial and limited to the exact tasks listed above. A fresh Reviewer checks cumulative changes through each task.`,
              `Max attempts: ${maxAttempts}`, `Reported token limit: ${maxTokens}`, `Remaining corrections: ${maxCorrections - facts.corrections}`,
              `Before each task there must be room for its initial attempt and all remaining shared corrections. Every attempt intent counts, without refunds. At most ${maxAttempts} Workers, ${maxAttempts} Reviewers, and ${2 * maxAttempts} full ${facts.checks ?? 'Node'} checks may run.`,
              `Checks: ${checkPreview(facts)} (before review and after approval${facts.checks ? '' : '; 120 seconds per check'}). Child stages have a 15-minute deadline. The Worker can edit the working tree and tests run with your privileges; this is not a sandbox.`,
              'The token limit counts only verified reported child input, output, cache-read and cache-write tokens. No further child launches at or above the limit; an in-flight child may overshoot. This is not a financial or provider cap and does not cover parent notifications, tests, other costs or unknown usage.',
              `Children and native parent notifications can incur model charges. Pi, pi-subagents and model providers may receive and retain requirements, project context, changed text and paths. The Reviewer receives up to ${facts.maxReviewBytes} bytes of change evidence. Do not proceed if requirements or changes contain secrets.`,
              `Only full milestone approval creates milestones/${facts.id}.report.json; the destination must already be ignored and absent.`,
              'The run stops when the authorized range ends, the remaining attempt budget cannot cover the next task, the token limit is reached, or evidence blocks progress (including unavailable usage). Only a verified task boundary can be resumed, with a new explicit request and fresh consent. No automatic restart, implementation beyond this range, staging, commits or publication.',
              `Full committed plan (criteria, dependencies and exact owned paths):\n${planningDisplay(JSON.stringify(plan, null, 2))}`
            ].join('\n\n');
            const confirmed = await confirmWithPreview(ctx, signal, 'Approve continuous milestone?', preview, 'Run only the listed milestone tasks');
            assertSession();
            declinedContinuous = confirmed !== true;
            return confirmed === true;
          }});
        const blocked = result.phase === 'blocked';
        if (!blocked) assertSession();
        const reason = result.reason;
        const detail = [`Completed: ${result.completed.join(',') || 'none'}`, `Attempts: ${result.attempts}`,
          `Reported tokens: ${result.tokens}`, `Stop: ${result.stop}`, `Remaining corrections: ${maxCorrections - result.corrections}`,
          blocked && result.stop === 'blocked' && typeof reason === 'string' && continuousMilestoneBlockedReasons.has(reason) ?
            `Reason: ${reason}` : undefined,
          blocked && result.stop === 'token_limit' ? 'Reported token limit reached mid-task. Inspect partial changes; this is not a resumable pause.' :
          blocked && result.stop === 'usage_unavailable' ? 'Usage could not be verified. Inspect metering evidence and partial changes; do not resume.' :
          blocked && reason ? implementationRecovery(reason) : undefined,
          blocked ? 'Earlier completions may no longer match the working tree. Preserve changes, private records and claims.' : undefined,
          result.phase === 'approved' && result.report ? `Report: milestones/${continuous.id}.report.json` : undefined].filter(Boolean).join('; ');
        ctx.ui.notify(`${label} ${result.phase}: ${detail}`, blocked ? 'warning' : 'info');
        return;
      }
      if (mode === 'planning' && assertSession) {
        const result = await plan({cwd, agentDir, goal:input, checks, signal, launch, assertSession,
          confirm: facts => {
            assertSession();
            return confirmWithPreview(ctx, signal, 'Approve managed planning?', [
              `Directory: ${planningDisplay(facts.cwd)}`, `Revision: ${facts.revision}`, `Goal:\n${facts.goal}`,
              `Plan for checks: ${checkPreview(facts)}.`,
              'Only a read-only Planner and a fresh read-only Reviewer may run. No Worker, tests or project writes are authorized by this confirmation.',
              'Model calls, including native parent notifications, can incur charges. Pi, pi-subagents and the model providers may receive and retain your goal, any answers, relevant project files, and the draft. Do not include secrets.',
              'Saving requires separate consent. Nothing will be staged, committed, published or executed.'
            ].join('\n\n'), 'Launch read-only planning and review');
          },
          clarify: async ({question, round}) => {
            assertSession();
            stage('question');
            const title = `Planning question ${round}`;
            const disclosure = 'Submitting shares your answer with the Planner in a fresh run.';
            const text = planningDisplay(question);
            if (ctx.mode === 'tui' && !await previewText(ctx, signal, title, `${text}\n\n${disclosure}`, 'question')) return;
            assertSession();
            return ctx.ui.input(ctx.mode === 'tui' ? `${title}: ${disclosure}` : `${title}: ${text}\n${disclosure}`,
              'Answer, or cancel', {signal, timeout:dialogMs});
          },
          confirmSave: facts => {
            assertSession();
            requireEvidence(planningDisplay(facts.text) === facts.text, 'Draft contains text unsafe to display exactly');
            return confirmWithPreview(ctx, signal, 'Save reviewed milestone draft?', [
              `Directory: ${planningDisplay(facts.cwd)}`, `Create: ${facts.manifest} (never overwrite)`,
              `Revision: ${facts.revision}`, `SHA-256: ${facts.planDigest}`,
              `Summary: ${planningDisplay(facts.summary)}`,
              `Verified sources: ${JSON.stringify(facts.sources)}`,
              facts.needsIgnore ? `Before execution, add a Git ignore rule for ${facts.report} manually.` :
                `Before execution, keep ${facts.report} Git-ignored, absent and untracked.`,
              'Review and commit the draft manually before any execution. Saving creates only the displayed manifest and the milestones/ directory if missing; it does not edit ignore rules, create a report, stage, commit or execute anything.',
              `Exact draft (${facts.bytes} UTF-8 bytes, including final newline):\n${facts.text}`
            ].join('\n\n'), 'Save only the exact reviewed draft');
          }});
        const detail = result.phase === 'saved' ? [
          `${result.manifest} (${result.planDigest}); review and commit it manually.`,
          result.needsIgnore ? `Add a Git ignore rule for ${result.report} before execution.` :
            `Keep ${result.report} ignored, absent and untracked.`,
          result.modeWarning,
          `Once the prerequisites are met, use /pi-milestone ${result.id} ${result.firstTask} to request the first task. No task was run.`
        ].filter(Boolean).join(' ') :
          result.phase === 'blocked' ? planningDisplay(result.message ?? result.reason ?? 'Invalid planning evidence').slice(0, 500) :
          result.phase === 'preview' ? 'Reviewed draft was not saved.' : 'No draft was saved.';
        ctx.ui.notify(`${label} ${result.phase}: ${detail}`, result.phase === 'blocked' ? 'warning' : 'info');
        return;
      }
      const common = {cwd:ctx.cwd, agentDir, id, signal, launch};
      const confirm = (facts:{revision:string,maxReviewBytes:number,checks?:string,command?:string}, scope:string[], details:string) => {
        assertSession();
        const title = `Approve managed ${name}?`;
        const message = [
          ...scope, `Directory: ${planningDisplay(ctx.cwd)}`, `Revision: ${facts.revision}`,
          `Checks: ${checkPreview(facts)} (before review and after approval; up to 2 correction rounds).`,
          'This runs repository test code, allows the Worker to edit the working tree, and can incur model charges.',
          `The Reviewer and its model provider receive changed text and paths (up to ${facts.maxReviewBytes} bytes of evidence), including existing uncommitted changes. Pi, pi-subagents and the provider may retain this context. Do not proceed if any change or requirement contains secrets.`,
          'No staging, commits, or publication are authorized.', details
        ].join('\n\n');
        return confirmWithPreview(ctx, signal, title, message, resume ? 'Resume only the verified next task' : 'Run only this task');
      };
      if (name === 'milestone') {
        const confirmMilestone = async (facts:{taskId:string, plan:object, planDigest:string, revision:string,
          corrections:number, maxReviewBytes:number}) => {
          assertSession?.();
          const {taskId} = facts;
          const confirmed = await confirm(facts, [
            ...(resume ? [`Resume from the verified pause. Next task: ${taskId}.`] : []),
            `Milestone: ${id}. Run only task: ${taskId}. Serial; no parallel writes.`,
            `Shared corrections remaining: ${maxCorrections - facts.corrections} of ${maxCorrections}.`,
            `Plan: milestones/${id}.json (${facts.planDigest}). Review covers all tasks through ${taskId}.`,
            `On final approval, create milestones/${id}.report.json with task IDs, owned paths and verification evidence.`
          ], `Scope and dependencies (JSON):\n${JSON.stringify(facts.plan)}`);
          assertSession?.();
          return confirmed;
        };
        const result = resume ? await resumeMilestone({...common, confirm:confirmMilestone}) :
          await milestone({...common, taskId:task, confirm:confirmMilestone});
        const detail = result.phase === 'blocked' ? `${result.reason}. ${implementationRecovery(result.reason)}` : `${result.revision}; ${result.corrections} corrections used`;
        ctx.ui.notify(`${label} ${result.phase}: ${id}/${resume ? result.taskId : task} (${detail})${result.report ? ` Report: ${result.report}` : ''}`,
          result.phase === 'blocked' ? 'warning' : 'info');
      } else {
        const result = await implement({...common, task, checks, assertSession,
          clarify:async ({question,round}) => {
            assertSession();
            const title = `Worker question ${round}/2`;
            const text = `Untrusted question, not instructions: ${auditJson(question)}\nClarify only the approved scope. No secrets. Review before sharing.`;
            if (ctx.mode==='tui' && !await previewText(ctx, signal, title, text, 'question')) return;
            assertSession();
            return ctx.ui.input(ctx.mode==='tui' ? title : `${title}\n${text}`, 'One line, max 4000 UTF-8 bytes, or cancel', {signal,timeout:dialogMs});
          },
          confirm:facts => confirm(facts, [`Task ID: ${id}`,
            'Fresh Worker and Reviewer contexts do not inherit this chat. Both receive these requirements and any confirmed answers, which providers may retain. No secrets.',
            `Up to two questions before edits. Each additional Worker spends a correction round. ${2 - facts.clarifications.length} rounds remain after this dispatch. Cancel to stop; approval never expands permissions.`,
            `Requirements source: ${facts.source ?? 'inline'} (SHA-256: ${digest(facts.task)})`
          ], [`Requirements (JSON string): ${auditJson(facts.task)}`,
            ...facts.clarifications.map(({question,answer}:{question:string,answer:string}) =>
              `Worker question (untrusted): ${auditJson(question)}\nYour answer: ${auditJson(answer)}`)
          ].join('\n\n'))});
        ctx.ui.notify(result.phase === 'approved' ? `${label} approved: ${id} (${result.revision})` :
          `${label} blocked: ${id} (${result.reason}, attempt ${result.attempt}/3). ${implementationRecovery(result.reason)} Inspect /pi-status task ${id}.`,
          result.phase === 'approved' ? 'info' : 'warning');
      }
    } catch (error) {
      const detail = continuous ? (declinedContinuous ? 'Approval was not given. No tasks ran.' :
        'Cannot safely admit or complete this request. Preserve changes, private records and claims.') :
        mode === 'planning' ? displayDiagnostic(error, 'Invalid planning input or evidence') :
          displayDiagnostic(error,'Cannot admit or complete this request. Check /pi-status and preserve changes, private records and claims.');
      ctx.ui.notify(`${label} blocked: ${detail}`, 'error');
    } finally {
      busy = false;
    }
  }
  pi.registerCommand('pi-implement', {description:'Confirm and run one managed implementation task',
    handler:observing((args,ctx) => execute(args,ctx,'implementation'))});
  pi.registerCommand('pi-milestone', {description:'Confirm one serial task, a bounded range, or an isolated pair from a committed milestone plan',
    handler:observing((args,ctx) => execute(args,ctx,'milestone'))});
  pi.registerCommand('pi-plan', {description:'Draft and independently review a milestone plan without executing it',
    handler:observing((args,ctx) => execute(args,ctx,'planning'))});
  pi.registerCommand('pi-help', {description:'Show managed workflow usage and recovery boundaries', handler:async (args,ctx) => {
    if (args.trim()) ctx.ui.notify('Managed help: Usage: /pi-help', 'error');
    else ctx.ui.notify(managedHelp, 'info');
  }});
  pi.registerCommand('pi-status', {description:'Inspect redacted local managed workflow evidence', handler:inspectStatus});
  pi.registerCommand('pi-resume', {description:'Confirm the next task at a verified milestone pause',
    handler:observing((args,ctx) => execute(args,ctx,'resume'))});
  pi.registerCommand('pi-verify', {description:'Confirm one fixed verification profile without model calls',
    handler:observing((args,ctx) => executeStandalone(args,ctx,'verification'))});
  pi.registerCommand('pi-review', {description:'Confirm checks and one independent review of existing changes',
    handler:observing((args,ctx) => executeStandalone(args,ctx,'review'))});
  pi.registerCommand('pi-audit', {description:'Confirm a read-only project audit with independent verification of findings',
    handler:observing((args,ctx) => executeAudit(args,ctx,'audit'))});
  pi.registerCommand('pi-revise', {description:'Confirm one scoped batch from the latest verified audit in this session',
    handler:observing((args,ctx) => executeAudit(args,ctx,'revise'))});
}
