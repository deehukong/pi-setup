import assert from 'node:assert/strict';
import {readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join, sep} from 'node:path';
import type {ExtensionAPI, ExtensionContext} from '@earendil-works/pi-coding-agent';
import {resolveSubagentLaunchContract} from 'pi-subagents/preflight';
import {registerWorkflowResource, type WorkflowResourceDefinition} from 'pi-subagents/workflow-resources';
import {correlateWorkflow, readWorkflowArtifact, workflowRpc as rpc} from '../../../extensions/workflow-rpc.mjs';

const name = 'pi-setup.contract-smoke';
const command = (mode: string) => `node ./finite-check.mjs ${mode}`;
const host = (key: string, mode: string, timeoutMs = 5000) =>
  `await runs.host(${JSON.stringify(key)}, ${JSON.stringify({kind:'command', command:command(mode), timeoutMs})})`;
const schema = (key: string, value: string) => ({
  type:'object', properties:{[key]:{enum:[value]}}, required:[key], additionalProperties:false
});
const worker = {
  agent:'worker', agentScope:'user', context:'fresh', task:'FIXTURE:worker Write the synthetic test file.',
  outputSchema:schema('status', 'completed'), acceptance:{level:'none', reason:'Isolate the outputSchema protocol in this fixture.'}
} as const;
const reviewer = {
  agent:'reviewer', agentScope:'user', context:'fresh', task:'FIXTURE:reviewer Review the fixture.',
  outputSchema:schema('verdict', 'approved')
} as const;
const run = (key: string, params: object) => `await runs.run(${JSON.stringify(key)}, ${JSON.stringify(params)})`;
const gate = (mode: string) => ({
  agent:'reviewer', agentScope:'user', context:'fresh', task:`FIXTURE:${mode} Return the synthetic gate review report.`,
  gate:{command:command(mode), output:'json', schema:reviewer.outputSchema}
});

const definition: WorkflowResourceDefinition = {
  name, version:1,
  resolve(args) {
    if (Object.keys(args).length !== 1) return {error:'Only the fixture scenario is accepted'};
    switch (args.scenario) {
      case 'host-ok':
      case 'host-nonzero':
      case 'host-timeout':
        return {
          hostCommands:[{key:'check', command:command(args.scenario)}],
          script:`return ${host('check', args.scenario, args.scenario === 'host-timeout' ? 150 : 5000)}`
        };
      case 'host-wrong-pair':
        return {
          hostCommands:[{key:'check', command:command('host-ok')}, {key:'other', command:command('host-denied')}],
          script:`return ${host('check', 'host-denied')}`
        };
      case 'children':
        return {
          hostCommands:[{key:'check', command:command('host-worker')}],
          script:`
            const worker = ${run('implement', worker)};
            if (!worker.ok || worker.structuredOutput?.status !== 'completed') throw new Error('Worker did not complete');
            const check = ${host('check', 'host-worker')};
            const review = ${run('review', reviewer)};
            if (!review.ok || review.structuredOutput?.verdict !== 'approved') throw new Error('Reviewer did not approve');
            return {worker, check, review};`
        };
      case 'gate-ok':
      case 'gate-malformed':
      case 'gate-invalid':
        return {script:`return ${run('gate-review', gate(args.scenario))}`};
      case 'gate-conflict':
        return {script:`return ${run('gate-review', {...gate('gate-ok'), outputSchema:reviewer.outputSchema})}`};
      default:
        return {error:'Unknown fixture scenario'};
    }
  }
};

async function preflightChild(pi: ExtensionAPI, ctx: ExtensionContext, input: typeof worker | typeof reviewer) {
  const result = await resolveSubagentLaunchContract({
    ...input, cwd:ctx.cwd, projectTrusted:ctx.isProjectTrusted(),
    availableModels:ctx.modelRegistry.getAvailable(), runtimeSnapshotHost:pi,
    parentModel:ctx.model && {provider:ctx.model.provider, id:ctx.model.id},
    knownProviders:() => ctx.modelRegistry.getAll().map(model => model.provider)
  });
  assert(result.ok, JSON.stringify(result));
  const {agent, context, model, tools, launchContractDigest} = result.contract;
  assert.equal(agent.name, input.agent);
  assert.equal(agent.source, 'builtin');
  assert.deepEqual(agent.shadowedCandidates, []);
  assert.equal(context, 'fresh');
  assert.match(model ?? '', /^workflow-smoke\/child(?::|$)/);
  assert.equal(tools.fanoutAuthorized, false);
  assert.deepEqual(tools.effectiveMcpTools, []);
  return {agent:agent.name, source:agent.source, context, model, tools:tools.effectiveAllowlist, launchContractDigest};
}

function verifyChild(parent, key: string, agent: string, expectedOutput?: object) {
  const result = parent.completion.results.find(row => row.workflowKey === key);
  const entry = parent.receipt.entries[key];
  const summary = parent.receipt.workflowChildren.children.find(row => row.childId === key);
  const step = parent.status.steps.find(row => row.workflowKey === key);
  const child = parent.childStatuses[key];
  const {runId, launchContractDigest} = child;
  const success = expectedOutput !== undefined;
  for (const row of [result, entry, summary, step, child.steps[0]]) assert.equal(row.agent, agent);
  assert.deepEqual([result.runId, entry.latestRunId, summary.runId, step.runId], Array(4).fill(runId));
  assert.equal(entry.key, key);
  assert.equal(entry.requestedContext, 'fresh');
  assert.equal(entry.resolvedContext, 'fresh');
  assert.deepEqual(entry.continuation.runIds, [runId]);
  assert.equal(child.workflowKey, key);
  assert.equal(child.parentWorkflowRunId, parent.status.runId);
  assert.equal(child.state, success ? 'complete' : 'failed');
  assert.equal(summary.state, success ? 'completed' : 'rejected');
  assert.equal(result.status, success ? 'completed' : 'failed');
  assert.equal(result.success, success);
  assert.deepEqual(result.structuredOutput, expectedOutput);
  assert.deepEqual(child.steps[0].structuredOutput, expectedOutput);
  assert.match(launchContractDigest, /^[0-9a-f]{64}$/);
  assert.equal(child.steps[0].launchContractDigest, launchContractDigest);
  return {key, agent, runId, state:child.state, summaryState:summary.state, resolvedContext:entry.resolvedContext,
    structuredOutput:result.structuredOutput, launchContractDigest, digestInCompletionResult:result.launchContractDigest ?? null};
}

async function exercise(pi: ExtensionAPI, ctx: ExtensionContext) {
  assert.equal(`${ctx.model?.provider}/${ctx.model?.id}`, 'workflow-smoke/parent');
  const tool = pi.getAllTools().find(tool => tool.name === 'subagent_workflow');
  assert(tool && tool.sourceInfo.scope === 'user' && tool.sourceInfo.origin === 'package');
  assert.equal(realpathSync(tool.sourceInfo.path), realpathSync(createRequire(import.meta.url).resolve('pi-subagents')));
  const workerPreflight = await preflightChild(pi, ctx, worker);
  const reviewerPreflight = await preflightChild(pi, ctx, reviewer);
  const ping = await rpc(pi, 'ping');
  assert(ping.success && ping.data.events.asyncComplete, JSON.stringify(ping));
  const completions = new Map<string, any>();
  const unsubscribe = pi.events.on(ping.data.events.asyncComplete, (event: any) => {
    if (event.runId) completions.set(event.runId, event);
  });
  const read = (path: string, under: string) => {
    assert(realpathSync(path).startsWith(realpathSync(under) + sep), `Artifact outside fixture: ${path}`);
    return readFileSync(path, 'utf8');
  };
  const statusAt = (dir: string, id: string) => readWorkflowArtifact(dir, id, 'status.json');
  const spawn = (input: object) => rpc(pi, 'spawn', {
    ...input, async:true, agentScope:'user', cwd:ctx.cwd, mission:false, options:{timeoutMs:25000}
  });
  try {
    async function execute(scenario: string, state: 'complete' | 'failed', failure?: [string, RegExp]) {
      const raw = scenario === 'raw';
      const launch = await spawn(raw ? {script:`return ${host('check', 'host-denied')}`} : {workflow:name, args:{scenario}});
      assert(launch.success, JSON.stringify(launch));
      const {runId, asyncDir, toolCallId, workflow} = launch.data.details;
      assert.match(runId, /^[0-9a-f-]{36}$/);
      assert.equal(toolCallId, `rpc-spawn-${launch.requestId}`);
      const deadline = Date.now() + 32000;
      while (!completions.has(runId)) {
        assert(Date.now() < deadline, `No completion for ${scenario}: ${JSON.stringify(statusAt(asyncDir, runId))}`);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      const completion = completions.get(runId);
      const status = statusAt(asyncDir, runId);
      const targeted = await rpc(pi, 'status', {id:runId});
      correlateWorkflow({launch, completion, targeted, status, receipt:readWorkflowArtifact(asyncDir, runId, 'workflow-receipt.json'),
        sessionFile:ctx.sessionManager.getSessionFile(), cwd:ctx.cwd});
      const receiptPath = join(asyncDir, 'workflow-receipt.json');
      const receipt = completion.workflowReceipt.receipt;
      const details = targeted.data.details;
      assert.equal(status.state, state, `${scenario}: ${status.error}`);
      if (raw) assert.equal(receipt.resource, undefined);
      else assert.deepEqual(receipt.resource, {kind:'workflow', name, version:1, invocation:'named', expansion:'resolved', id:workflow.resource.id});
      if (failure) {
        assert.equal(status.workflow.failureKind, failure[0]);
        assert.match(status.error, failure[1]);
        assert.equal(status.workflow.value, undefined);
      }
      const childStatuses = Object.fromEntries(completion.results.filter(result => result.asyncDir).map(result => [
        result.workflowKey, statusAt(result.asyncDir, result.runId)
      ]));
      const evidence = {runId, toolCallId, state, receiptPath, resource:receipt.resource,
        failureKind:status.workflow.failureKind, error:status.error?.split('\n')[0], hostSteps:receipt.hostSteps,
        terminalProof:details.workflowTerminalProof?.state, terminalProofReason:details.workflowTerminalProof?.reason};
      return {evidence, status, receipt, completion, childStatuses};
    }

    const cases: Record<string, unknown> = {};
    const passedHost = await execute('host-ok', 'complete');
    const {outputPath, durationMs, ...value} = passedHost.status.workflow.value;
    assert.deepEqual(value, {key:'check', kind:'command', ok:true, state:'passed', exitCode:0,
      stdout:'fixture stdout\n', stderr:'fixture stderr\n'});
    assert(Number.isFinite(durationMs) && durationMs >= 0);
    const log = read(outputPath, process.env.PI_CODING_AGENT_DIR!);
    assert.match(log, /fixture stdout/);
    assert.match(log, /fixture stderr/);
    const [passedStep] = passedHost.receipt.hostSteps;
    assert.equal(passedStep.state, 'done');
    assert.equal(passedStep.verdict, 'pass');
    assert.equal(passedStep.exitCode, 0);
    assert.equal(passedStep.reportPath, 'check.log');
    assert.equal(passedHost.evidence.terminalProof, 'unknown');
    cases['host-ok'] = {...passedHost.evidence, value:{...value, outputPath, durationMs}};

    for (const [scenario, reason, exitCode, error] of [
      ['host-nonzero', 'command_failed', 7, /exited with code 7/],
      ['host-timeout', 'timed_out', null, /timed out after 150ms/],
      ['host-wrong-pair', 'execution_failed', undefined, /not allowed for workflow resource/]
    ] as const) {
      const parent = await execute(scenario, 'failed', ['script', error]);
      const [step] = parent.receipt.hostSteps;
      assert.equal(step.state, 'error');
      assert.equal(step.reasonCode, reason);
      assert.equal(step.exitCode, exitCode);
      cases[scenario] = parent.evidence;
    }
    cases.raw = (await execute('raw', 'failed', ['script', /runs\.host is unavailable/])).evidence;
    const invalidArgs = await spawn({workflow:name, args:{scenario:'host-ok', command:'not a fixture argument'}});
    assert.equal(invalidArgs.success, false);
    assert.match(invalidArgs.error.message, /Only the fixture scenario is accepted/);
    cases.invalidArgs = {error:invalidArgs.error.message};

    const children = await execute('children', 'complete');
    const {worker:writerResult, check, review:reviewerResult} = children.status.workflow.value;
    const childEvidence = [
      verifyChild(children, 'implement', 'worker', {status:'completed'}),
      verifyChild(children, 'review', 'reviewer', {verdict:'approved'})
    ];
    for (const [index, result] of [writerResult, reviewerResult].entries()) {
      const child = childEvidence[index];
      const preflight = index === 0 ? workerPreflight : reviewerPreflight;
      assert.equal(result.ok, true);
      for (const field of ['key', 'agent', 'runId', 'resolvedContext', 'structuredOutput'] as const) {
        assert.deepEqual(result[field], child[field]);
      }
      assert.equal(child.launchContractDigest, preflight.launchContractDigest);
    }
    assert.notEqual(childEvidence[0].runId, childEvidence[1].runId);
    assert.equal(check.stdout, 'worker change verified\n');
    const trace = children.status.workflow.trace.map(({operation, key, state}) => `${operation}:${key}:${state}`);
    assert.deepEqual(trace, [
      'run:implement:started', 'run:implement:completed', 'host:check:started', 'host:check:completed',
      'run:review:started', 'run:review:completed'
    ]);
    cases.children = {...children.evidence, trace, children:childEvidence, runsRunFields:Object.keys(reviewerResult).sort()};

    for (const [scenario, error] of [
      ['gate-ok', undefined], ['gate-malformed', /stdout is not valid JSON/], ['gate-invalid', /does not match gate\.schema/]
    ] as const) {
      const verdict = error ? undefined : {verdict:'approved'};
      const parent = await execute(scenario, error ? 'failed' : 'complete', error && ['child', error]);
      const child = verifyChild(parent, 'gate-review', 'reviewer', verdict);
      const [verify] = parent.childStatuses[child.key].steps[0].acceptance.verifyRuns;
      assert.equal(verify.id, 'gate');
      assert.equal(verify.exitCode, 0);
      assert.equal(verify.status, error ? 'failed' : 'passed');
      assert.deepEqual(verify.structuredOutput, verdict);
      if (error) assert.match(verify.structuredOutputError, error);
      else assert.deepEqual(parent.status.workflow.value.structuredOutput, verdict);
      cases[scenario] = {...parent.evidence, child, verify};
    }
    const conflict = await execute('gate-conflict', 'failed', ['child', /cannot be combined with outputSchema/]);
    assert.deepEqual(conflict.childStatuses, {});
    cases['gate-conflict'] = conflict.evidence;
    return {workflowTool:{scope:tool.sourceInfo.scope, origin:tool.sourceInfo.origin},
      projectTrusted:ctx.isProjectTrusted(), workerPreflight, reviewerPreflight, cases};
  } finally {
    unsubscribe();
  }
}

export default function smokeExtension(pi: ExtensionAPI) {
  let registration: ReturnType<typeof registerWorkflowResource> | undefined;
  let startupChecked = false;
  pi.on('session_start', (_event, ctx) => {
    const input = {sessionId:ctx.sessionManager.getSessionId(), definition};
    registration = registerWorkflowResource(input);
    assert.throws(() => registerWorkflowResource(input), /already|duplicate/i);
    startupChecked = true;
  });
  pi.on('session_shutdown', () => registration?.dispose());
  pi.registerCommand('workflow-smoke', {
    handler: async (_args, ctx) => {
      const path = process.env.WORKFLOW_SMOKE_REPORT!;
      try {
        assert(startupChecked, 'Named workflow registration or duplicate check failed');
        writeFileSync(path, JSON.stringify({duplicateRegistrationRejected:true, ...await exercise(pi, ctx)}), {flag:'wx'});
      } catch (error) {
        writeFileSync(path, JSON.stringify({error:error instanceof Error ? error.stack : String(error)}), {flag:'wx'});
      }
      finally { ctx.shutdown(); }
    }
  });
}
