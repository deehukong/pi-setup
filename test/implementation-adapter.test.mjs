import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {correlateWorkflow, readWorkflowArtifact, verifiedChild, workflowRpc} from '../extensions/workflow-rpc.mjs';

function terminalEvidence() {
  const runId = randomUUID();
  const childId = randomUUID();
  const requestId = randomUUID();
  const toolCallId = `rpc-spawn-${requestId}`;
  const cwd = '/repo';
  const sessionFile = '/agent/session.jsonl';
  const asyncDir = join('/tmp', runId);
  const receiptPath = join(asyncDir, 'workflow-receipt.json');
  const resource = {kind:'workflow', version:1, name:`pi-setup.implementation.${requestId}`, id:randomUUID(), invocation:'named', expansion:'resolved'};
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

function historicalEvidence() {
  const f = terminalEvidence();
  const inventory = f.receipt.workflowChildren;
  inventory.version = 1;
  const sessionRoot = f.status.sessionId.slice(0,-'.jsonl'.length);
  const childRoot = join(sessionRoot,f.child.runId);
  const session = {sessionFile:join(childRoot,'run-0','session.jsonl'),sessionName:'Reviewer: fixture'};
  f.status.sessionRoot = sessionRoot;
  Object.assign(f.child,{sessionId:f.status.sessionId,sessionFile:session.sessionFile,sessionDir:join(childRoot,`async-${f.child.runId}`)});
  Object.assign(f.child.steps[0],session);
  Object.assign(f.status.steps[0],session);
  f.status.workflow.value.results = [{...session}];
  Object.assign(inventory.children[0],session,{model:'fixture/child'});
  f.status.workflowChildren = structuredClone(inventory);
  delete f.status.workflowChildren.children[0].model; // the status projection can omit selection
  f.child.processTerminal = structuredClone(f.childProof);
  f.child.steps[0].processTerminal = {version:1,state:'not-started',runId:f.child.runId,
    runnerProcessInstanceId:f.childProof.runnerProcessInstanceId};
  return f;
}

test('M18 historical closure requires matching run-level proof and both native inventories',async t=>{
  const {recordedTermination} = await import('../extensions/claim-inspection.mjs');
  for (const [name,alter] of [
    ['pre-closure step is not the terminal projection',null],
    ['missing run projection',f=>{delete f.child.processTerminal;}],
    ['pending run projection',f=>{f.child.processTerminal.state='pending';}],
    ['different runner',f=>{f.child.processTerminal.runnerProcessInstanceId=randomUUID();}],
    ['different observation',f=>{f.child.processTerminal.observedAt++;}],
    ['absent status inventory',f=>{delete f.status.workflowChildren;}],
    ['incomplete status inventory',f=>{f.status.workflowChildren.inventoryComplete=false;}],
    ['wrong parent',f=>{f.status.workflowChildren.workflowRunId=randomUUID();}],
    ['wrong tool call',f=>{f.status.workflowChildren.parentToolCallId=randomUUID();}],
    ['nonterminal parent',f=>{f.status.workflowChildren.workflowState='running';}],
    ['additional child',f=>{f.status.workflowChildren.children.push({});}],
    ['different run',f=>{f.status.workflowChildren.children[0].runId=randomUUID();}],
    ['different key',f=>{f.status.workflowChildren.children[0].childId='reviewer-2';}],
    ['different role',f=>{f.status.workflowChildren.children[0].agent='worker';}],
    ['pending child',f=>{f.status.workflowChildren.children[0].state='running';}],
    ['conflicting selection',f=>{f.status.workflowChildren.children[0].model='other';}],
    ['sibling status session',f=>{f.status.workflowChildren.children[0].sessionFile=join(f.status.sessionRoot,randomUUID(),'run-0','session.jsonl');}],
    ['different receipt session',f=>{f.receipt.workflowChildren.children[0].sessionFile='/other';}],
    ['different child session',f=>{f.child.sessionFile='/other';}],
    ['different parent session',f=>{f.child.sessionId='/other';}],
    ['different parent step session',f=>{f.status.steps[0].sessionFile='/other';}],
    ['different result session',f=>{f.status.workflow.value.results[0].sessionFile='/other';}],
    ['different session name',f=>{f.child.steps[0].sessionName='other';}],
    ['missing inventory session',f=>{delete f.receipt.workflowChildren.children[0].sessionFile;}],
    ['unknown receipt format',f=>{f.receipt.workflowChildren.version=2;}]
  ]) await t.test(name,()=>{
    const f = historicalEvidence();
    const record = {attempt:1,phase:'final',tests:{total:1,passed:1,failed:0},verdict:'approve',finalTests:null,
      children:[randomUUID(),f.child.runId]};
    alter?.(f);
    assert.equal(recordedTermination(f.cwd,'/tmp',record,f),!alter);
  });
});

test('M18 native termination inspection requires correlated observed closure, not just a completed status',async ()=>{
  const {recordedTermination} = await import('../extensions/claim-inspection.mjs');
  for (const alter of [null,f=>{f.childProof.state='pending';},f=>{f.childProof.state='unknown';},
    f=>{f.childProof.instances.push({...f.childProof.instances[0]});},f=>{f.childProof.runId=randomUUID();},
    f=>{f.child.cwd='/other';},f=>{f.child.state='running';},f=>{f.child.workflowKey='reviewer-2';},
    f=>{f.receipt.entries['reviewer-1'].latestRunId=randomUUID();},f=>{f.receipt.state='failed';},
    f=>{f.status.workflow.value.asyncDir=join('/tmp',randomUUID());},
    f=>{f.status.steps[0].runId=randomUUID();},f=>{f.status.workflow.trace[1].runId=randomUUID();},
    f=>{f.receipt.workflowChildren.parentToolCallId=`rpc-spawn-${randomUUID()}`;},
    f=>{f.status.steps.push(f.status.steps[0]);},f=>{f.status.workflow.trace[0].reused=true;},
    f=>{f.status.workflow.value.interrupted=true;},f=>{f.child.pendingAppends=1;},
    f=>{f.child.steps[0].structuredOutput={status:'secret'};},
    f=>{f.status.workflow.value.reused=true;},f=>{f.status.workflow.value.runId=randomUUID();}]) {
    const f = historicalEvidence();
    const id = f.child.runId;
    alter?.(f);
    const journal = {attempt:1,phase:'blocked',reason:'interrupted',tests:{total:1,passed:1,failed:0},
      verdict:'approve',finalTests:null,children:[randomUUID(),id]};
    assert.equal(recordedTermination(f.cwd,'/tmp',journal,f),!alter);
  }
});

test('M18 claim closure binds the last role and verdict to the journal independently of native identity',async ()=>{
  const {recordedTermination} = await import('../extensions/claim-inspection.mjs');
  const f = historicalEvidence(), id = f.child.runId, worker = randomUUID();
  const record = {attempt:1,phase:'blocked',reason:'interrupted',tests:{total:1,passed:1,failed:0},
    verdict:'approve',finalTests:null,children:[worker,id]};
  for (const change of [{children:[id,worker]},{verdict:'blocked',reason:'review_not_approved'},
    {children:[id],verdict:null,tests:null},{children:[id],phase:'reviewer',verdict:null,reason:undefined}]) {
    assert.equal(recordedTermination(f.cwd,'/tmp',{...record,...change},f),false);
  }
});

test('correlateWorkflow requires an exact run, receipt and resource', () => {
  correlateWorkflow(terminalEvidence());
  for (const corrupt of [
    facts => { facts.targeted.data.details.runId = randomUUID(); },
    facts => { facts.completion.workflowReceipt.path += '.foreign'; },
    facts => { facts.completion.asyncDir = '/foreign'; },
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
    [data => { data.completion.workflow.value = {asyncDir:'/foreign'}; }, /reused workflow child/],
    [data => {
      const other = join('/another-root',data.child.runId);
      data.status.workflow.value.asyncDir = data.completion.results[0].asyncDir = other;
    }, /reused workflow child/],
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

function terminalUsageEvidence() {
  const facts = terminalEvidence();
  const usage = {input:1000, output:220, cacheRead:0, cacheWrite:0, cost:0, turns:2};
  const {value} = facts.status.workflow;
  // Pi 1.12.0 / pi-subagents 0.91.0 return a native result row without a
  // run ID inside the awaited value. The completion row does have a run ID.
  value.results = [{index:0, agent:value.agent, exitCode:0, usage:{...usage}}];
  facts.completion.results[0].usage = {...usage};
  return facts;
}

function measureUsage(facts) {
  return verifiedChild({...facts, measureUsage:true});
}

test('verifiedChild measures only correlated native result usage when requested', () => {
  const facts = terminalUsageEvidence();
  const {value} = facts.status.workflow;
  assert.equal(verifiedChild(facts), value);
  assert.equal(Object.hasOwn(value, 'reportedTokens'), false);
  assert.deepEqual(measureUsage(facts), {...value, reportedTokens:1220});
  assert.equal(Object.hasOwn(value, 'reportedTokens'), false);

  Object.assign(value.results[0].usage, {cacheRead:30, cacheWrite:10, cost:0.1});
  Object.assign(facts.completion.results[0].usage, {cacheRead:30, cacheWrite:10});
  assert.equal(measureUsage(facts).reportedTokens, 1260);
  Object.assign(value.results[0].usage, {input:Number.MAX_SAFE_INTEGER, output:0, cacheRead:0, cacheWrite:0});
  Object.assign(facts.completion.results[0].usage, {input:Number.MAX_SAFE_INTEGER, output:0, cacheRead:0, cacheWrite:0});
  assert.equal(measureUsage(facts).reportedTokens, Number.MAX_SAFE_INTEGER);
});

test('verifiedChild leaves reportedTokens unavailable for missing, invalid or mismatched usage', async t => {
  for (const [name, corrupt] of [
    ['missing verified value result', (_status, _completion, value) => { delete value.results; }],
    ['ambiguous value result inventory', (status, _completion, value) => { value.results.push(status); }],
    ['non-array value result inventory', (status, _completion, value) => { value.results = {0:status, length:1}; }],
    ['wrong value result agent', status => { status.agent = 'worker'; }],
    ['wrong value result index', status => { status.index = 1; }],
    ['nonzero value result exit code', status => { status.exitCode = 1; }],
    ['foreign value result run ID', status => { status.runId = randomUUID(); }],
    ['missing status usage', status => { delete status.usage; }],
    ['missing completion usage', (_status, completion) => { delete completion.usage; }],
    ['missing cache count', status => { delete status.usage.cacheRead; }],
    ['malformed usage object', status => { status.usage = []; }],
    ['string token counts', (status, completion) => { status.usage.input = completion.usage.input = '1000'; }],
    ['fractional token counts', (status, completion) => { status.usage.input = completion.usage.input = 0.5; }],
    ['negative token counts', (status, completion) => { status.usage.cacheWrite = completion.usage.cacheWrite = -1; }],
    ['unsafe token counts', (status, completion) => { status.usage.input = completion.usage.input = Number.MAX_SAFE_INTEGER + 1; }],
    ['infinite token counts', (status, completion) => { status.usage.input = completion.usage.input = Infinity; }],
    ['unsafe sum', (status, completion) => { status.usage.input = completion.usage.input = Number.MAX_SAFE_INTEGER; }],
    ['zero turns', (status, completion) => { status.usage.turns = completion.usage.turns = 0; }],
    ['unsafe turns', (status, completion) => { status.usage.turns = completion.usage.turns = Number.MAX_SAFE_INTEGER + 1; }],
    ['zero total', (status, completion) => {
      for (const usage of [status.usage, completion.usage]) Object.assign(usage, {input:0, output:0});
    }],
    ['same sum but different components', (_status, completion) => { completion.usage.input--; completion.usage.output++; }],
    ['matching tokens but different turns', (_status, completion) => { completion.usage.turns++; }]
  ]) await t.test(name, () => {
    const facts = terminalUsageEvidence();
    const {value} = facts.status.workflow;
    facts.completion.workflow.value = structuredClone(value);
    facts.status.totalTokens = {input:1000, output:220, total:1220};
    corrupt(value.results[0], facts.completion.results[0], value);
    assert.deepEqual(measureUsage(facts), {...value, reportedTokens:undefined});
    assert.equal(verifiedChild(facts), value);
  });
});

test('verifiedChild still requires correlated completion and terminal proof when measuring usage', () => {
  const mismatched = terminalUsageEvidence();
  mismatched.completion.results[0].runId = randomUUID();
  assert.throws(() => measureUsage(mismatched), /reused workflow child/);
  const uncertain = terminalUsageEvidence();
  uncertain.proof.state = 'unknown';
  assert.throws(() => measureUsage(uncertain), /process-terminal proof/);
});

test('verifiedChild requires exactly one clean closure for the designated runner ID', async t => {
  const unrelatedId = '00000000-0000-0000-0000-000000000001';
  const facts = terminalEvidence();
  facts.childProof.instances.unshift({...facts.childProof.instances[0], processInstanceId:unrelatedId, exitCode:1});
  facts.proof.children[0] = structuredClone(facts.childProof);
  assert.equal(verifiedChild(facts), facts.status.workflow.value);

  for (const [name, corrupt] of [
    ['contradictory duplicate', p => p.instances.push({...p.instances[0], exitCode:1})],
    ['identical duplicate', p => p.instances.push({...p.instances[0]})],
    ['duplicate with a conflicting role', p => p.instances.push({...p.instances[0], kind:'helper'})],
    ['wrong runner ID', p => { p.instances[0].processInstanceId = unrelatedId; }],
    ['missing runner', p => { p.instances = []; }],
    ['wrong runner role', p => { p.instances[0].kind = 'helper'; }],
    ['invalid runner timestamp', p => { p.instances[0].closeObservedAt = '1'; }],
    ['missing runner timestamp', p => { delete p.instances[0].closeObservedAt; }],
    ['unclean runner exit', p => { p.instances[0].exitCode = 1; }],
    ['runner terminated by a signal', p => { p.instances[0].signal = 'SIGTERM'; }],
    ['missing runner signal', p => { delete p.instances[0].signal; }]
  ]) await t.test(name, () => {
    const data = terminalEvidence();
    corrupt(data.childProof);
    data.proof.children[0] = structuredClone(data.childProof);
    assert.throws(() => verifiedChild(data), /process-terminal proof/);
  });
});

test('verifiedChild rejects malformed and ambiguous process inventories', async t => {
  const writer = {kind:'pi-writer', processInstanceId:'writer:0:1', attempt:0, closeObservedAt:1, exitCode:null,
    signal:'SIGTERM', processTree:{state:'observed', mechanism:'posix-process-group', processGroupId:42, verifiedAt:1}};
  const facts = terminalEvidence();
  facts.childProof.instances.push(writer, {...writer, processInstanceId:'writer:0:2', attempt:1, exitCode:0, signal:null,
    processTree:{state:'observed', mechanism:'windows-taskkill', pid:43, verifiedAt:1}});
  facts.proof.children[0] = structuredClone(facts.childProof);
  assert.equal(verifiedChild(facts), facts.status.workflow.value);

  for (const [name, corrupt] of [
    ['null record', instances => instances.unshift(null)],
    ['primitive record', instances => instances.push('writer:0:1')],
    ['array record', instances => instances.push([])],
    ['sparse inventory', instances => { instances.length++; }],
    ['missing identity', instances => { const record = {...writer}; delete record.processInstanceId; instances.push(record); }],
    ['empty identity', instances => instances.push({...writer, processInstanceId:''})],
    ['non-string identity', instances => instances.push({...writer, processInstanceId:1})],
    ['unknown process role', instances => instances.push({...writer, kind:'helper'})],
    ['malformed timestamp', instances => instances.push({...writer, closeObservedAt:NaN})],
    ['malformed exit code', instances => instances.push({...writer, exitCode:'0'})],
    ['malformed signal', instances => instances.push({...writer, signal:1})],
    ['malformed writer attempt', instances => instances.push({...writer, attempt:-1})],
    ['missing writer process tree', instances => { const record = {...writer}; delete record.processTree; instances.push(record); }],
    ['malformed writer process tree', instances => instances.push({...writer, processTree:{...writer.processTree, processGroupId:0}})],
    ['unobserved writer process tree', instances => instances.push({...writer, processTree:{state:'unknown', reason:'verification-failed'}})],
    ['duplicate unrelated identity', instances => instances.push(writer, {...writer, attempt:1})]
  ]) await t.test(name, () => {
    const data = terminalEvidence();
    corrupt(data.childProof.instances);
    data.proof.children[0] = structuredClone(data.childProof);
    assert.throws(() => verifiedChild(data), /process-terminal proof/);
  });
});

test('readWorkflowArtifact rejects duplicate decoded member names in all three native artifacts',async t=>{
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'workflow JSON ')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const facts = terminalEvidence();
  const id = facts.status.runId;
  const dir = join(home,id);
  mkdirSync(dir);
  for (const [file,data,key,bad] of [
    ['status.json',facts.status,'requestedContext','"fork"'],
    ['workflow-receipt.json',facts.receipt,'inventoryComplete','false'],
    ['process-terminal.json',facts.proof,'exitCode','1']
  ]) await t.test(file,async sub=>{
    const path = join(dir,file);
    const read = text=>{
      writeFileSync(path,text);
      return readWorkflowArtifact(dir,id,file);
    };
    data.extra = [{text:'literal {"x":1,"x":2} and \\ and [brackets]'}, {text:'repeated key in a distinct object'}];
    const valid = '\r\n '+JSON.stringify(data,null,2)+'\t\n';
    assert.deepEqual(read(valid),data);
    const quoted = JSON.stringify(key);
    const escaped = `"\\u${key.charCodeAt(0).toString(16).padStart(4,'0')}${key.slice(1)}"`;
    for (const [name,transform] of [
      ['contradictory',text=>text.replace(`${quoted}:`,`${quoted}:${bad}, ${quoted}:`)],
      ['identical',text=>text.replace(new RegExp(`(${quoted}: [^\\n,]+)`),'$1, $1')],
      ['escape equivalent',text=>text.replace(`${quoted}:`,`${escaped}\t:${bad}, ${quoted}:`)],
      ['nested astral key',text=>text.replace('"extra":', '"extra":{"😀":0,"\\ud83d\\ude00":0}, "detail":')],
      ['syntax error with private text',text=>text+'private-synthetic-fragment']
    ]) await sub.test(name,()=>{
      const malformed = transform(valid);
      assert.notEqual(malformed,valid);
      assert.throws(()=>read(malformed),{message:'Invalid workflow artifact JSON'});
    });
  });
});

test('readWorkflowArtifact accepts a near-limit JSON string and catches duplicates after it',t=>{
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'workflow large JSON ')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const id = randomUUID(), dir = join(home,id);
  mkdirSync(dir);
  const path = join(dir,'status.json');
  const tail = '","nested":[{"value":1,"\\u0076alue":2}]}';
  const prefix = '{"padding":"';
  const payload = 'x'.repeat(16*1024*1024-prefix.length-tail.length);
  writeFileSync(path,prefix+payload+'"}');
  assert.equal(readWorkflowArtifact(dir,id,'status.json').padding.length,payload.length);
  writeFileSync(path,prefix+payload+tail);
  assert.throws(()=>readWorkflowArtifact(dir,id,'status.json'),{message:'Invalid workflow artifact JSON'});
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
