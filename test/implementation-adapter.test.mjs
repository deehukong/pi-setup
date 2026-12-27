import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {join} from 'node:path';
import {test} from 'node:test';
import {correlateWorkflow, verifiedChild, workflowRpc} from '../extensions/workflow-rpc.mjs';

function terminalEvidence() {
  const runId = randomUUID();
  const childId = randomUUID();
  const requestId = randomUUID();
  const toolCallId = `rpc-spawn-${requestId}`;
  const cwd = '/repo';
  const sessionFile = '/agent/session.jsonl';
  const asyncDir = join('/tmp', runId);
  const receiptPath = join(asyncDir, 'workflow-receipt.json');
  const resource = {kind:'workflow', version:1, name:'pi-setup.implementation.fixture', id:randomUUID(), invocation:'named', expansion:'resolved'};
  const launch = {requestId, data:{details:{runId, toolCallId, asyncDir, workflow:{resource}}}};
  const targeted = {success:true, data:{details:{runId, toolCallId, workflowReceiptPath:receiptPath}}};
  const agent = 'reviewer';
  const key = 'reviewer-1';
  const workflowChild = {workflowKey:key, runId:childId, agent};
  const structuredOutput = {verdict:'approve'};
  const childAsyncDir = join('/tmp', childId);
  const value = {key, runId:childId, agent, asyncDir:childAsyncDir, ok:true,
    requestedContext:'fresh', resolvedContext:'fresh', structuredOutput};
  const status = {runId, toolCallId, cwd, sessionId:sessionFile, state:'complete', workflowReceiptPath:receiptPath,
    steps:[{...workflowChild, async:true}], workflow:{resource, value, trace:[
      {key, operation:'run', state:'started', agent}, {key, operation:'run', state:'completed', agent, runId:childId}
    ]}};
  const receipt = {version:1, workflowRunId:runId, state:'complete', resource, entries:{[key]:{
    key, agent, latestRunId:childId, continuation:{runIds:[childId]}, requestedContext:'fresh', resolvedContext:'fresh'
  }}, workflowChildren:{workflowRunId:runId, parentToolCallId:toolCallId, inventoryComplete:true, workflowState:'completed',
    children:[{childId:key, runId:childId, agent, state:'completed'}]}};
  const completion = {runId, toolCallId, sessionId:sessionFile, state:'complete', success:true, workflow:{resource},
    workflowReceipt:{path:receiptPath, receipt:structuredClone(receipt)},
    results:[{...workflowChild, asyncDir:childAsyncDir, success:true, status:'completed', structuredOutput}]};
  const launchContractDigest = 'a'.repeat(64);
  const model = {provider:'fixture', model:'child'};
  const child = {cwd, state:'complete', parentWorkflowRunId:runId, workflowKey:key, runId:childId, launchContractDigest,
    steps:[{agent, context:'fresh', structuredOutput, launchContractDigest, resolvedModel:model}]};
  const runnerProcessInstanceId = randomUUID();
  const childProof = {version:1, runId:childId, state:'observed', runnerProcessInstanceId, observedAt:1,
    instances:[{kind:'runner', processInstanceId:runnerProcessInstanceId, closeObservedAt:1, exitCode:0, signal:null}]};
  const proof = {version:1, kind:'workflow', runId, state:'observed', dispatchClosed:true, children:[structuredClone(childProof)]};
  return {launch, completion, targeted, status, receipt, sessionFile, cwd, child, childProof, proof, spec:{agent,key}, launchContractDigest, model};
}

test('correlateWorkflow requires an exact run, receipt and resource', () => {
  correlateWorkflow(terminalEvidence());
  for (const corrupt of [
    facts => { facts.targeted.data.details.runId = randomUUID(); },
    facts => { facts.completion.workflowReceipt.path += '.foreign'; },
    facts => { facts.receipt.entries['reviewer-1'].latestRunId = randomUUID(); },
    facts => { facts.launch.data.details.workflow.resource = {...facts.receipt.resource, id:randomUUID()}; }
  ]) {
    const facts = terminalEvidence();
    corrupt(facts);
    assert.throws(() => correlateWorkflow(facts), /workflow (?:run|receipt location|evidence)/);
  }
});

test('verifiedChild rejects reuse, model substitution, contract drift and unproven process exit', () => {
  const facts = terminalEvidence();
  assert.equal(verifiedChild(facts), facts.status.workflow.value);
  for (const [corrupt, error] of [
    [data => { data.status.workflow.trace[1].reused = true; }, /reused workflow child/],
    [data => { data.child.steps[0].resolvedModel = {provider:'fixture', model:'fallback'}; }, /child contract/],
    [data => { data.child.launchContractDigest = 'b'.repeat(64); }, /child contract/],
    [data => { data.proof.state = 'unknown'; }, /process-terminal proof/],
    [data => { data.childProof.runnerProcessInstanceId = randomUUID(); }, /process-terminal proof/],
    [data => {
      data.proof.children[0].instances[0].exitCode = 1;
      data.childProof.instances[0].exitCode = 1;
    }, /process-terminal proof/]
  ]) {
    const data = terminalEvidence();
    corrupt(data);
    assert.throws(() => verifiedChild(data), error);
  }
});

test('workflowRpc removes its reply listener on invalid reply and abort', async () => {
  const bus = new EventEmitter();
  const pi = {events:{on(topic, handler) { bus.on(topic, handler); return () => bus.off(topic, handler); },
    emit:bus.emit.bind(bus)}};
  const requestId = randomUUID();
  const request = 'subagents:rpc:v1:request';
  const reply = `subagents:rpc:v1:reply:${requestId}`;
  bus.once(request, () => bus.emit(reply, {version:1, requestId:randomUUID(), success:true}));
  await assert.rejects(workflowRpc(pi, 'ping', {}, {requestId}), /Invalid pi-subagents ping reply/);
  assert.equal(bus.listenerCount(reply), 0);
  const controller = new AbortController();
  const pending = workflowRpc(pi, 'spawn', {}, {requestId, signal:controller.signal});
  controller.abort();
  await assert.rejects(pending, /Interrupted pi-subagents spawn/);
  assert.equal(bus.listenerCount(reply), 0);
});

test('workflowRpc checks dispatch admission before a request can reach a listener', async () => {
  const bus = new EventEmitter();
  const pi = {events:{on(topic, handler) { bus.on(topic, handler); return () => bus.off(topic, handler); },
    emit:bus.emit.bind(bus)}};
  const requestId = randomUUID();
  const reply = `subagents:rpc:v1:reply:${requestId}`;
  let sends = 0;
  bus.on('subagents:rpc:v1:request', () => { sends++; throw new Error('listener failed after receiving the request'); });
  await assert.rejects(workflowRpc(pi,'spawn',{}, {requestId,beforeEmit:() => { throw new Error('claim unavailable'); }}),/claim unavailable/);
  assert.equal(sends,0);
  assert.equal(bus.listenerCount(reply),0);
  let admitted = false;
  await assert.rejects(workflowRpc(pi,'spawn',{}, {requestId,beforeEmit:() => { admitted=true; }}),/listener failed/);
  assert(admitted);
  assert.equal(sends,1);
  assert.equal(bus.listenerCount(reply),0);
});
