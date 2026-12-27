// Opt in with pi -e /absolute/path/to/extensions/implementation.ts.
import {randomUUID} from 'node:crypto';
import {readFileSync, realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join, sep} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {CONFIG_DIR_NAME, VERSION, getAgentDir, type ExtensionAPI, type ExtensionContext} from '@earendil-works/pi-coding-agent';
import {readLocal, targetDirectory} from '../lib/transactions.mjs';
import {digest} from '../workflows/gates.mjs';
import {ChildNotDispatchedError, childSpec, implement} from '../workflows/implementation.mjs';
import {milestone} from '../workflows/milestone.mjs';
import {maxCorrections} from '../workflows/milestone-state.mjs';
import {correlateWorkflow, isRunId, readWorkflowArtifact, requireEvidence, verifiedChild, workflowRpc} from './workflow-rpc.mjs';

function configJson(read:() => string, label:string) {
  try { return JSON.parse(read()); }
  catch { throw new Error(`Cannot read ${label}`); }
}

function diagnostic(error:unknown, fallback:string) {
  return error instanceof Error && !(error instanceof SyntaxError) ? error.message : fallback;
}

const pins = configJson(() => readFileSync(new URL('../config/dependencies.json', import.meta.url), 'utf8'), 'dependency pins');
const dispatchEntry = 'pi-setup.implementation-dispatch';
const stageMs = 15 * 60 * 1000;
const readTools = ['read', 'grep', 'find', 'ls', 'contact_supervisor'];
const roleTools = {worker:[...readTools, 'bash', 'edit', 'write'], reviewer:[...readTools, 'watchdog_diff']};
type Role = keyof typeof roleTools;
type Spec = ReturnType<typeof childSpec> & {agent:Role};
type RoleApproval = Awaited<ReturnType<typeof preflight>>;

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

function restrict(apis: APIs, sessionId: string, role: Role) {
  return apis.registerSubagentCapabilityCeiling({sessionId, source:'pi-setup.implementation',
    ceiling:{allowedAgents:[role], allowedTools:roleTools[role], denyExtensions:true}});
}

// Preflight's public projection does not expose machine placement. Check the
// documented Pi settings in both scopes, including provider-scoped overrides.
function requireLocalRole(apis: APIs, pi: ExtensionAPI, ctx: ExtensionContext, role: Role) {
  const files = [join(apis.agentDir, 'settings.json'), join(ctx.cwd, CONFIG_DIR_NAME, 'settings.json')];
  let effective;
  try { effective = pi.getSettings(); }
  catch { throw new Error('Cannot read Pi settings for managed preflight'); }
  for (const settings of [effective, ...files.map(file => configJson(() => readLocal(file) ?? '{}', 'Pi settings for managed preflight'))]) {
    const subagents = settings?.subagents;
    const overrides = [subagents?.agentOverrides, ...Object.values(subagents?.agentOverridesByProvider ?? {})];
    requireEvidence(overrides.every(item => item?.[role]?.machine === undefined || item[role].machine === false),
      `Machine placement is not supported for managed ${role}`);
  }
}

async function preflight(apis: APIs, pi: ExtensionAPI, ctx: ExtensionContext, spec: Spec): Promise<{
  definitionDigest:string, launchContractDigest:string, model:{provider:string, model:string}, selection:string, thinking:string | undefined
}> {
  requireLocalRole(apis, pi, ctx, spec.agent);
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
  if (!result.ok) throw new Error(`Cannot preflight built-in ${spec.agent} (${result.code})`);
  const {agent, context, tools, skills, model, thinking, launchContractDigest, protocol, diagnostics} = result.contract;
  // Actual session paths come from native launch, not a preflight projection.
  requireEvidence(!diagnostics.some(({severity,message}: {severity:string,message:string}) =>
    severity === 'host-required' && !message.startsWith('No sessionRoot/sessionDir was supplied;')),
    `Incomplete ${spec.agent} launch preflight`);
  requireEvidence(agent.name === spec.agent && agent.source === 'builtin' && agent.shadowedCandidates.length === 0 &&
    realpathSync.native(agent.filePath) === join(apis.packageDir, 'agents', `${spec.agent}.md`) &&
    protocol.packageVersion === pins.subagents.version, `Unexpected ${spec.agent} agent origin`);
  const role = roleTools[spec.agent];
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
  return {definitionDigest:agent.definitionDigest, launchContractDigest, model:{provider:selected.provider, model:selected.id}, selection:model, thinking};
}

async function launchStage({apis, pi, ctx, spec, approved, signal, completionEvent, trackDispatch}: {
  apis:APIs, pi:ExtensionAPI, ctx:ExtensionContext, spec:Spec, approved:RoleApproval, signal:AbortSignal,
  completionEvent:string, trackDispatch:(requestId:string, runId?:string) => void
}) {
  let runId: string | undefined;
  let mayHaveSent = false;
  let cap: ReturnType<typeof restrict> | undefined;
  let dispose = () => {};
  let unsubscribe = () => {};
  try {
    const sessionFile = ctx.sessionManager.getSessionFile();
    const sessionId = ctx.sessionManager.getSessionId();
    const cwd = ctx.cwd;
    cap = restrict(apis, sessionId, spec.agent);
    const current = await preflight(apis, pi, ctx, spec);
    requireEvidence(current.definitionDigest === approved.definitionDigest && current.selection === approved.selection &&
      current.thinking === approved.thinking && ctx.isProjectTrusted() && ctx.sessionManager.getSessionId() === sessionId,
      `Approved ${spec.agent} launch contract changed`);
    signal = AbortSignal.any([signal, AbortSignal.timeout(stageMs + 15000)]);
    signal.throwIfAborted();
    const requestId = randomUUID();
    const name = `pi-setup.implementation.${requestId}`;
    // Review changes are child task context inside the trusted resource, never
    // public RPC args. Encode as JS data, not as instructions or shell source.
    const encode = (value:unknown) => JSON.stringify(value).replace(/[\u2028\u2029]/g, c => c==='\u2028'?'\\u2028':'\\u2029');
    const script = `return await runs.run(${encode(spec.key)}, ${encode(launchParams(spec, cwd))});`;
    const scriptDigest = digest(script);
    let consumed = false;
    const resource = apis.registerWorkflowResource({sessionId, definition:{name, version:1, resolve(args:object) {
      if (consumed || signal.aborted || Object.keys(args).length) return {error:'Managed stage is not available'};
      consumed = true;
      return {script};
    }}});
    dispose = () => resource.dispose();
    let completion: any;
    unsubscribe = pi.events.on(completionEvent, (event: any) => {
      if (event?.toolCallId === `rpc-spawn-${requestId}` && event.sessionId === sessionFile && isRunId(event.runId)) {
        completion = event;
      }
    });
    const launch = await workflowRpc(pi, 'spawn', {workflow:name, cwd, agentScope:'user', async:true,
      mission:false, options:{timeoutMs:stageMs, artifactDir:'temp'}}, {signal, requestId, beforeEmit:() => {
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
    while (!completion) await wait(100, undefined, {signal});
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
    correlateWorkflow({launch, completion, targeted, status, receipt, sessionFile, cwd});
    requireEvidence(status.workflow.scriptDigest === scriptDigest && completion.workflow?.scriptDigest === scriptDigest,
      'Workflow script changed');
    const {value} = status.workflow;
    const child = readWorkflowArtifact(value?.asyncDir, value?.runId, 'status.json');
    signal.throwIfAborted();
    const childProof = readWorkflowArtifact(value.asyncDir, value.runId, 'process-terminal.json');
    const verified = verifiedChild({status, completion, receipt, proof:targeted.data.details.workflowTerminalProof, child, childProof, spec,
      launchContractDigest:current.launchContractDigest, model:current.model});
    signal.throwIfAborted();
    trackDispatch(requestId, runId);
    return verified;
  } catch (error) {
    // Stop is acknowledgement only. Never turn uncertainty into success or
    // release the core's project claim, even when this request is accepted.
    if (runId) await workflowRpc(pi, 'stop', {id:runId}, {timeout:2000}).catch(() => {});
    ctx.ui.notify(`Managed child blocked${runId ? ` (${runId})` : ''}: ${diagnostic(error,'Invalid child evidence')}`, 'error');
    if (!mayHaveSent) throw new ChildNotDispatchedError();
    throw new Error('Managed child settlement is not established');
  } finally {
    unsubscribe();
    dispose();
    cap?.dispose();
  }
}

export default function implementationExtension(pi: ExtensionAPI) {
  let lifetime = new AbortController();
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
    pending.clear();
    managedRuns.clear();
    // Workspace effects are not subject to chat branching, so read all entries.
    for (const entry of ctx.sessionManager.getEntries()) {
      if (entry.type === 'custom' && entry.customType === dispatchEntry && entry.data) applyDispatch(entry.data);
    }
  });
  pi.on('session_shutdown', () => { lifetime.abort(); });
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

  // Both entry points share the same session guard, preflight and native launcher.
  async function execute(args:string, ctx:ExtensionContext, mode:'implementation'|'milestone') {
    const label = `Managed ${mode}`;
    if (busy) { ctx.ui.notify(`${label} blocked: A managed command is already active.`, 'error'); return; }
    if (pending.size) {
      ctx.ui.notify(`${label} blocked: Prior dispatch is uncertain; close this dedicated session and reconcile its claim.`, 'error');
      return;
    }
    busy = true;
    const {signal} = lifetime;
    try {
      requireEvidence(ctx.hasUI && (ctx.mode === 'tui' || ctx.mode === 'rpc'), 'Managed implementation requires an interactive confirmation');
      requireEvidence(ctx.isIdle() && ctx.isProjectTrusted() && realpathSync.native(ctx.cwd) === ctx.cwd &&
        ctx.sessionManager.getSessionFile(), 'Use an idle, persisted Pi session at the trusted canonical Git project root');
      const match = /^([a-z0-9][a-z0-9_-]{0,63})\s+([\s\S]+)$/.exec(args.trim());
      if (mode === 'milestone') {
        requireEvidence(match && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(match[2]), 'Usage: /pi-milestone <milestone-id> <next-task-id>');
      } else {
        requireEvidence(match && match[2].length <= 4000 && !/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(match[2]),
          'Usage: /pi-implement <task-id> <requirements, max 4000 characters>');
      }
      const [,id,task] = match!;
      const agentDir = targetDirectory(getAgentDir());
      const apis = await pinnedApis(pi, agentDir);
      const ping = await workflowRpc(pi, 'ping', {}, {signal});
      const completionEvent = ping.data?.events?.asyncComplete;
      requireEvidence(ping.success && completionEvent === 'subagent:async-complete' && ping.data.capabilities?.processTerminalProof?.version === 1,
        'Required workflow lifecycle capabilities are unavailable');
      const approved = new Map<Role, RoleApproval>();
      for (const role of Object.keys(roleTools) as Role[]) {
        const cap = restrict(apis, ctx.sessionManager.getSessionId(), role);
        try { approved.set(role, await preflight(apis, pi, ctx, childSpec(role, 'preflight', task) as Spec)); }
        finally { cap.dispose(); }
      }
      const common = {cwd:ctx.cwd, agentDir, id, signal,
        launch:(spec: Spec) => launchStage({apis, pi, ctx, spec, approved:approved.get(spec.agent)!, signal, completionEvent, trackDispatch})};
      const confirm = (facts:{revision:string,maxReviewBytes:number}, scope:string[], details:string) => {
        signal.throwIfAborted();
        return ctx.ui.confirm(`Approve managed ${mode}?`, [
          ...scope, `Directory: ${ctx.cwd}`, `Revision: ${facts.revision}`,
          'Checks: node --test --test-reporter=tap (before review and after approval; up to 2 correction rounds).',
          'This runs repository test code, allows the Worker to edit the working tree, and can incur model charges.',
          `The Reviewer and its model provider receive changed text and paths (up to ${facts.maxReviewBytes} bytes of evidence), including existing uncommitted changes. Pi, pi-subagents and the provider may retain this context. Do not proceed if any change or requirement contains secrets.`,
          'No staging, commits, or publication are authorized.', details
        ].join('\n\n'), {signal, timeout:120000});
      };
      if (mode === 'milestone') {
        const result = await milestone({...common, taskId:task, confirm:facts => confirm(facts, [
          `Milestone: ${id}. Run only task: ${task}. Serial; no parallel writes.`,
          `Shared corrections remaining: ${maxCorrections - facts.corrections} of ${maxCorrections}.`,
          `Plan: milestones/${id}.json (${facts.planDigest}). Review covers all tasks through ${task}.`,
          `On final approval, create milestones/${id}.report.json with task IDs, owned paths and verification evidence.`
        ], `Scope and dependencies (JSON):\n${JSON.stringify(facts.plan)}`)});
        const detail = result.phase === 'blocked' ? result.reason : `${result.revision}; ${result.corrections} corrections used`;
        ctx.ui.notify(`${label} ${result.phase}: ${id}/${task} (${detail})${result.report ? ` Report: ${result.report}` : ''}`,
          result.phase === 'blocked' ? 'warning' : 'info');
      } else {
        const result = await implement({...common, task, confirm:facts => confirm(facts, [`Task ID: ${id}`], `Requirements:\n${task}`)});
        ctx.ui.notify(result.phase === 'approved' ? `${label} approved: ${id} (${result.revision})` :
          `${label} blocked: ${id} (${result.reason})`, result.phase === 'approved' ? 'info' : 'warning');
      }
    } catch (error) {
      ctx.ui.notify(`${label} blocked: ${diagnostic(error,'Invalid managed input or evidence')}`, 'error');
    } finally {
      busy = false;
    }
  }
  pi.registerCommand('pi-implement', {description:'Confirm and run one managed implementation task',
    handler:(args,ctx) => execute(args,ctx,'implementation')});
  pi.registerCommand('pi-milestone', {description:'Confirm the next serial task in a committed milestone plan',
    handler:(args,ctx) => execute(args,ctx,'milestone')});
}
