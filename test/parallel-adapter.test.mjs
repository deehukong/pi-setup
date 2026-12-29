import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {parallelDispatchGuard, parallelMilestoneArgs, parallelWorktreeRoot, requireNativeParallelLayout, verifiedParallelChildren, verifiedParallelReviewer} from '../extensions/parallel-evidence.mjs';
import {correlateWorkflow, workflowRpc} from '../extensions/workflow-rpc.mjs';
import {childSpec} from '../workflows/implementation.mjs';

const keys = ['parallel-1','parallel-2'];
const hash = value => createHash('sha256').update(value).digest('hex');
const json = (path, value) => writeFileSync(path, JSON.stringify(value));

function fixture(t, {pair, role = 'worker'} = {}) {
  const root = pair?.root ?? realpathSync.native(mkdtempSync(join(tmpdir(), 'parallel adapter ')));
  if (!pair) t.after(() => rmSync(root,{recursive:true,force:true}));
  const cwd = join(root,'repo'), agentDir = join(root,'agent'), sessionFile = join(agentDir,'fixture.jsonl');
  const sessionRoot = sessionFile.slice(0,-'.jsonl'.length);
  const worktreeBase = join(root,'worktrees','repo');
  const asyncBase = join(root,'async-subagent-runs');
  if (!pair) {
    mkdirSync(cwd);
    mkdirSync(agentDir);
    writeFileSync(sessionFile, '');
  }
  const worker = role === 'worker';
  const stageKeys = worker ? keys : ['parallel-review'];
  const allowedTools = ['read','grep','find','ls',...(worker ? ['bash','edit','write'] : ['watchdog_diff'])];
  const capabilitySources = ['pi-setup.implementation'];
  const runtimeExtensions = [join(agentDir,'npm','node_modules','pi-subagents','src','subagent-prompt-runtime.js')];
  const runtimeIds = runtimeExtensions.map(path => `sha256:${hash(path).slice(0,16)}`);
  const authority = {allowedTools,capabilitySources,runtimeExtensions};
  const ceiling = {version:1,allowedTools:[...allowedTools].sort(),allowedAgents:[role],denyExtensions:true,sources:capabilitySources};
  const audit = {ceiling,requestedTools:[...allowedTools,'contact_supervisor'],effectiveTools:[...allowedTools,'structured_output'],removedTools:['contact_supervisor'],
    internalTools:['structured_output'],extensionsDenied:true,removedExtensionCount:0,requestedMcpToolCount:0,
    effectiveMcpTools:[],agentAllowed:true,agentRestrictionSources:capabilitySources};
  const extensionProjection = {version:1,source:'launch-resolved',disableAmbientExtensions:true,runtime:runtimeIds,
    effective:runtimeIds,configured:[],required:[],omitted:{runtime:0,effective:0,configured:0,required:0}};
  const acceptance = {status:'not-required',evidenceStatus:'not-required',explicit:false,inferredReason:[],criteria:[],runtimeChecks:[],verifyRuns:[],
    effectiveAcceptance:{level:'none',explicit:false,inferredReason:[],criteria:[],evidence:[],verify:[],stopRules:[]}};
  const fanout = {used:stageKeys.length,limit:64,remaining:64-stageKeys.length};
  const runId = randomUUID(), requestId = randomUUID(), toolCallId = `rpc-spawn-${requestId}`;
  const completionOwnerId = pair?.input.status.completionOwnerId ?? randomUUID();
  const approvedHead = 'f'.repeat(40), asyncDir = join(asyncBase, runId), receiptPath = join(asyncDir, 'workflow-receipt.json');
  const resource = {kind:'workflow', version:1, name:`pi-setup.implementation.${requestId}`, id:randomUUID(), invocation:'named', expansion:'resolved'};
  const mode = 'workflow';
  const ownership = {version:1, parentToolCallId:toolCallId, workflowRunId:runId};
  const completed = {...ownership, inventoryComplete:true, workflowState:'completed', children:[]};
  const launch = {requestId, success:true, data:{details:{runId, asyncDir, toolCallId, mode, results:[], workflow:{resource},
    workflowChildren:{...ownership, inventoryComplete:false, workflowState:'running', children:[]}}}};
  const receipt = {version:1, workflowRunId:runId, state:'complete', resource, entries:{}};
  const status = {runId, toolCallId, cwd, sessionId:sessionFile, sessionRoot, completionOwnerId, state:'complete', mode, workflowReceiptPath:receiptPath,
    steps:[], workflow:{resource, value:[], trace:[]}, admissionCapabilityCeiling:structuredClone(ceiling), runFanoutBudget:structuredClone(fanout)};
  const completion = {runId, toolCallId, cwd, asyncDir, sessionId:sessionFile, completionOwnerId, state:'complete', success:true, results:[], mode,
    admissionCapabilityCeiling:structuredClone(ceiling)};
  const proof = {version:1, kind:'workflow', runId, state:'observed', dispatchClosed:true, observedAt:10, children:[]};
  const targeted = {success:true, data:{details:{runId, toolCallId, results:[], workflowReceiptPath:receiptPath, workflowTerminalProof:proof,
    runFanoutBudget:structuredClone(fanout)}}};
  const approvals = [], lanes = [];
  for (const [index,key] of stageKeys.entries()) {
    const id = randomUUID(), dir = join(asyncBase,id), branch = `pi-subagents/${key}-${id.slice(0,7)}-ab12-s0-t0`;
    const worktreePath = join(worktreeBase,`pi-worktree-${id}-s0-0`);
    const handoffPath = join(dir,'handoff.json'), patchPath = join(dir,'worktree-diffs','step-0','task-0-worker.patch');
    const childSessionFile = join(sessionRoot,id,'run-0','session.jsonl');
    const sessionDir = join(sessionRoot,id,`async-${id}`);
    mkdirSync(dirname(childSessionFile),{recursive:true});
    mkdirSync(sessionDir);
    writeFileSync(childSessionFile, '');
    mkdirSync(dir,{recursive:true});
    const agent = role, context = 'fresh', sessionName = `${role}: fixture ${key}`;
    const session = {sessionFile:childSessionFile,sessionName};
    const structuredOutput = role === 'worker' ? {status:'completed'} : {revision:hash('binding'),verdict:'approve',findings:'Both lanes pass.'};
    const model = {provider:'fixture', model:'child'}, physical = 'fixture/child', thinking = 'high', selection = `${physical}:${thinking}`;
    const launchContractDigest = hash(key), runnerProcessInstanceId = randomUUID();
    approvals.push({key, model, selection, thinking, launchContractDigest});
    const continuation = {runIds:[id]}, resumability = {state:'resumable'};
    const childProof = {version:1, runId:id, state:'observed', observedAt:5, runnerProcessInstanceId, resumeDisposition:'resumable',
      instances:[{kind:'runner', processInstanceId:runnerProcessInstanceId, closeObservedAt:5, exitCode:0, signal:null}]};
    proof.children.push(structuredClone(childProof));
    status.workflow.trace.splice(index,0,{operation:'run',key,state:'started',agent});
    status.workflow.trace.push({operation:'run',key,state:'completed',agent,runId:id});
    const outputState = 'present', output = 'fixture';
    status.workflow.value.push({key,agent,runId:id,asyncDir:dir,ok:true,requestedContext:context,resolvedContext:context,output,
      structuredOutput, continuation, resumability,
      results:[{index:0,agent,exitCode:0,structuredOutput,...session,model:selection,requestedModel:physical,outputState,finalOutput:output,
        acceptance:structuredClone(acceptance)}]});
    status.steps.push({workflowKey:key,label:key,agent,runId:id,cwd,parentWorkflowRunId:runId,async:true,status:'completed',...session});
    completion.results.push({workflowKey:key,agent,index,runId:id,asyncDir:dir,structuredOutput,success:true,status:'completed',children:[],
      ...session,sessionPath:childSessionFile,model:selection,outputState,output});
    receipt.entries[key] = {key,agent,latestRunId:id,continuation,requestedContext:context,resolvedContext:context,resumability};
    completed.children.push({childId:key,agent,runId:id,state:'completed',model:selection,...session});
    const child = {runId:id,parentWorkflowRunId:runId,workflowKey:key,cwd,state:'complete',mode:'single',launchContractDigest,
      sessionId:sessionFile,sessionFile:childSessionFile,sessionDir,completionOwnerId,processTerminal:structuredClone(childProof),
      steering:{requested:0,scheduled:0,pending:0,delivered:0,failed:0,recovered:0,recent:[]}, currentStep:0,chainStepCount:1,parallelGroups:[],
      capabilityCeiling:structuredClone(ceiling),capabilityAudit:structuredClone(audit),launchResolvedExtensions:structuredClone(extensionProjection),
      runFanoutBudget:structuredClone(fanout),
      steps:[{agent,context,agentContract:{version:1},status:'complete',exitCode:0,structuredOutput,resolvedModel:structuredClone(model),launchContractDigest,
        launchModel:selection,model:physical,requestedModel:physical,launchThinking:thinking,thinking:'off',skills:[],...session,
        execution:{status:'completed',success:true,exitCode:0},review:{status:'not-requested'},acceptance:structuredClone(acceptance),
        capabilityCeiling:structuredClone(ceiling),capabilityAudit:structuredClone(audit),launchResolvedExtensions:structuredClone(extensionProjection),
        processTerminal:{version:1,runId:id,childIndex:0,runnerProcessInstanceId,resumeDisposition:'resumable',state:'not-started'}}]};
    const lane = {child,childProof,dir};
    if (role === 'worker') {
      mkdirSync(worktreePath,{recursive:true});
      mkdirSync(dirname(patchPath),{recursive:true});
      child.parallelHandoff = {version:1,path:handoffPath,groupCount:1,childCount:1,changedPatches:1,cleanupState:'partial'};
      const naming = {requestedBranch:branch,branchPrefix:'pi-subagents/',label:key,sanitizedPathComponent:branch.slice('pi-subagents/'.length)};
      Object.assign(child.steps[0],{worktreePath,branch,provider:'native',naming:structuredClone(naming)});
      const patchText = `diff --git a/${key}.txt b/${key}.txt\nnew file mode 100644\n--- /dev/null\n+++ b/${key}.txt\n@@ -0,0 +1 @@\n+fixture\n`;
      const task = {index:0,provider:'native',naming,branch,path:worktreePath,recordedBaseDir:worktreeBase,
        worktreeRemoved:false,branchRemoved:false,preserved:true,reason:'retained child resume requires managed worktree cwd'};
      const handoff = {version:1,runId:id,cwd,mode:'single',source:'async',groups:[{repoRoot:cwd,baseCommit:approvedHead,stepIndex:0,
        children:[{index:0,taskIndex:0,workflowKey:key,runId:id,agent,status:'completed',structuredOutput,sessionPath:childSessionFile,
          patch:{path:patchPath,changed:true,branch}}],cleanup:{state:'partial',pruned:true,tasks:[task]}}]};
      writeFileSync(patchPath, patchText);
      Object.assign(lane,{handoff,task,worktreePath,handoffPath,patchPath,patchText});
    }
    lanes.push(lane);
  }
  if (role === 'reviewer') status.workflow.value = status.workflow.value[0];
  receipt.workflowChildren = completed;
  completion.workflowChildren = structuredClone(completed);
  completion.workflow = structuredClone(status.workflow);
  const thin = {...completed, children:completed.children.map(({model,...row}) => row)};
  status.workflowChildren = structuredClone(thin);
  targeted.data.details.workflowChildren = structuredClone(thin);
  completion.workflowReceipt = {path:receiptPath, receipt:structuredClone(receipt)};
  const input = {launch,targeted,status,completion,receipt,approvals,authority,cwd,agentDir,approvedHead,sessionFile};
  function settle(afterWrite) {
    for (const lane of lanes) {
      json(join(lane.dir,'status.json'),lane.child);
      json(join(lane.dir,'process-terminal.json'),lane.childProof);
      if (lane.handoff) json(lane.handoffPath,lane.handoff);
    }
    afterWrite?.();
    correlateWorkflow(input);
    if (role === 'worker') return verifiedParallelChildren(input);
    return verifiedParallelReviewer(input, pairIdentity, childSpec(role,stageKeys[0],'Review the integrated fixture'));
  }
  const pairIdentity = pair?.settle().identity;
  const run = afterWrite => {
    const result = settle(afterWrite);
    return role === 'worker' ? result.workers : result;
  };
  return {run,settle,input,lanes,proof,root};
}

test('parallelMilestoneArgs accepts only the canonical two-task invocation', () => {
  assert.deepEqual(parallelMilestoneArgs('release-1 --parallel prefix_1,prefix-2'),{id:'release-1',taskIds:['prefix_1','prefix-2']});
  for (const malformed of ['release  --parallel a,b','release --parallel a,b ','release --parallel a,b\n',
    'release\t--parallel a,b','release --parallel a, b','release --parallel a,a','release --parallel a',
    'release --parallel a,b,c','release --parallel a,b --continuous','release --parallel=a,b','release --parallel a,é',
    'release --parallel __a,b','release --parallel a,\u007fb','release next-task','release --parallel -a,b']) {
    assert.equal(parallelMilestoneArgs(malformed),undefined,malformed);
  }
});

test('parallelDispatchGuard fails before a pair or a Reviewer can reach native spawn',async () => {
  const bus = new EventEmitter();
  const pi = {events:{on(topic,handler) { bus.on(topic,handler); return () => bus.off(topic,handler); },emit:bus.emit.bind(bus)}};
  let sends = 0;
  bus.on('subagents:rpc:v1:request',({requestId}) => {
    sends++;
    bus.emit(`subagents:rpc:v1:reply:${requestId}`,{version:1,requestId,success:true});
  });
  for (const role of ['parallel pair','integrated Reviewer']) {
    const send = guard => workflowRpc(pi,'spawn',{workflow:role},{beforeEmit:guard});
    const initial = sends;
    let guardCalls = 0, unchanged = true;
    const assertSession = () => assert(unchanged,'changed session');
    await assert.rejects(send(parallelDispatchGuard(assertSession,undefined)),/Missing/);
    await assert.rejects(send(parallelDispatchGuard(assertSession,() => { throw new Error('drift'); })),/drift/);
    await assert.rejects(send(parallelDispatchGuard(assertSession,async () => { throw new Error('async'); })),/synchronous/);
    await assert.rejects(send(parallelDispatchGuard(assertSession,() => { unchanged = false; })),/changed session/);
    assert.equal(sends,initial);
    unchanged = true;
    const guard = parallelDispatchGuard(assertSession,() => { guardCalls++; });
    assert((await send(guard)).success);
    await assert.rejects(send(guard),/reused/);
    assert.equal(guardCalls,1);
    assert.equal(sends,initial+1);
  }
});

test('parallelWorktreeRoot admits only the native sibling layout',t => {
  let mask = 0o077;
  t.mock.method(process, 'umask', () => mask);
  const {input:{cwd,agentDir},root} = fixture(t);
  assert.throws(() => requireNativeParallelLayout(cwd,agentDir),/umask of 022/);
  mask = 0o022;
  const base = join(root,'worktrees');
  assert.equal(parallelWorktreeRoot(cwd,agentDir,base),join(base,'repo'));
  assert.equal(parallelWorktreeRoot(cwd,agentDir),join(base,'repo'));
  assert.throws(() => parallelWorktreeRoot(cwd,agentDir,join(root,'arbitrary')),/native sibling/);
  assert.throws(() => parallelWorktreeRoot(cwd,join(base,'repo'),base),/native sibling/);
  const config = join(agentDir,'extensions','subagent','config.json');
  mkdirSync(dirname(config),{recursive:true});
  json(config,{worktreeProvider:'worktrunk'});
  assert.throws(() => requireNativeParallelLayout(cwd,agentDir),/native sibling/);
  json(config,{worktreeProvider:'native',worktreeBaseDir:base});
  assert.equal(requireNativeParallelLayout(cwd,agentDir),join(base,'repo'));
  json(config,{worktreeBaseDir:join(cwd,'internal')});
  assert.throws(() => requireNativeParallelLayout(cwd,agentDir),/native sibling/);
  rmSync(base,{recursive:true});
  symlinkSync(agentDir,base);
  assert.throws(() => parallelWorktreeRoot(cwd,agentDir),/Unsafe directory/);
});

test('verifiedParallelChildren joins keyed native evidence independently of row order',t => {
  const {run,input,lanes,proof} = fixture(t);
  input.status.steps.reverse();
  input.completion.results.reverse();
  input.completion.workflow.value.reverse();
  input.targeted.data.details.workflowChildren.children.reverse();
  proof.children.reverse();
  lanes[0].child.steps[0].capabilityAudit.effectiveTools.reverse();
  assert.deepEqual(run(),lanes.map(({child,task,patchText}) => ({key:child.workflowKey,agent:'worker',ok:true,resolvedContext:'fresh',
    runId:child.runId,structuredOutput:{status:'completed'},worktreePath:task.path,branch:task.branch,baseCommit:input.approvedHead,patchDigest:hash(patchText)})));
});

test('verifiedParallelChildren rejects ambiguous or foreign native evidence',async t => {
  for (const [label, alter] of [
    ['extra completion row', ({input}) => input.completion.results.push(input.completion.results[0])],
    ['duplicated primary run ID', ({input}) => { input.status.workflow.value[1].runId = input.status.workflow.value[0].runId; }],
    ['duplicate target key', ({input}) => { input.targeted.data.details.workflowChildren.children[1].childId = keys[0]; }],
    ['completion claims different task result', ({input}) => { input.completion.workflow.value[0].structuredOutput.status = 'blocked'; }],
    ['unknown nested child', ({input}) => { input.completion.results[0].children.push({runId:randomUUID()}); }],
    ['terminal target inventory is incomplete', ({input}) => { input.targeted.data.details.workflowChildren.inventoryComplete = false; }],
    ['terminal target inventory names another parent', ({input}) => { input.targeted.data.details.workflowChildren.workflowRunId = randomUUID(); }],
    ['workflow terminal proof pending', ({proof}) => { proof.state = 'pending'; }],
    ['second process closure missing', ({proof}) => { proof.children.pop(); }],
    ['second process proof duplicated', ({proof}) => { proof.children[1] = structuredClone(proof.children[0]); }],
    ['unclean but agreeing process proof', ({proof,lanes}) => {
      lanes[0].childProof.instances[0].signal = 'SIGTERM';
      lanes[0].child.processTerminal = proof.children[0] = structuredClone(lanes[0].childProof);
    }],
    ['unrelated additional observed closure', ({proof,lanes}) => {
      lanes[0].childProof.instances.push({...lanes[0].childProof.instances[0],processInstanceId:randomUUID()});
      lanes[0].child.processTerminal = proof.children[0] = structuredClone(lanes[0].childProof);
    }],
    ['proof file and status disagree', ({lanes}) => { lanes[0].child.processTerminal.observedAt++; }],
    ['two native children use the same runner instance', ({proof,lanes}) => {
      const id = lanes[0].childProof.runnerProcessInstanceId;
      lanes[1].childProof.runnerProcessInstanceId = lanes[1].childProof.instances[0].processInstanceId = id;
      lanes[1].child.steps[0].processTerminal.runnerProcessInstanceId = id;
      lanes[1].child.processTerminal = proof.children[1] = structuredClone(lanes[1].childProof);
    }],
    ['forged preflight digest', ({lanes}) => { lanes[0].child.launchContractDigest = '0'.repeat(64); }],
    ['forged step digest', ({lanes}) => { lanes[0].child.steps[0].launchContractDigest = '0'.repeat(64); }],
    ['unexpected worker model', ({lanes}) => { lanes[0].child.steps[0].resolvedModel.model = 'other'; }],
    ['unknown typed output field in agreeing copies', ({input}) => {
      input.status.workflow.value[0].structuredOutput.extra = true;
      input.completion.workflow.value[0].structuredOutput.extra = true;
    }],
    ['reused digest in independently approved contracts', ({input}) => {
      input.approvals[1].launchContractDigest = input.approvals[0].launchContractDigest;
    }],
    ['duplicate completion index', ({input}) => { input.completion.results[1].index = 0; }],
    ['background child not awaited', ({input}) => { input.status.workflow.value[0].detached = true; }],
    ['shared worktree', ({lanes}) => { lanes[1].child.steps[0].worktreePath = lanes[0].worktreePath; }],
    ['noncanonical worktree path', ({lanes}) => { lanes[0].child.steps[0].worktreePath += '/.'; }],
    ['child step names a different worktree provider', ({lanes}) => { lanes[0].child.steps[0].provider = 'worktrunk'; }],
    ['child step does not identify its worktree provider', ({lanes}) => { delete lanes[0].child.steps[0].provider; }],
    ['handoff cleanup and child step disagree about naming', ({lanes}) => { lanes[0].task.naming.requestedBranch = 'other'; }],
    ['both naming projections identify the wrong label', ({lanes}) => {
      lanes[0].child.steps[0].naming.label = lanes[0].task.naming.label = keys[1];
    }],
    ['workflow step label contradicts child and handoff naming', ({input}) => { input.status.steps[0].label = keys[1]; }],
    ['foreign branch in all native copies', ({lanes}) => {
      lanes[0].child.steps[0].branch = lanes[0].task.branch = lanes[0].handoff.groups[0].children[0].patch.branch = 'other';
    }],
    ['different resolved base', ({lanes}) => { lanes[0].handoff.groups[0].baseCommit = 'e'.repeat(40); }],
    ['different source checkout', ({lanes}) => { lanes[0].handoff.groups[0].repoRoot += '-foreign'; }],
    ['unknown cleanup status', ({lanes}) => { lanes[0].handoff.groups[0].cleanup.state = 'complete'; }],
    ['unrecognized retention reason', ({lanes}) => { lanes[0].task.reason = 'unknown'; }],
    ['retained commits', ({lanes}) => { lanes[0].task.keptBranchTip = 'e'.repeat(40); }],
    ['removed branch', ({lanes}) => { lanes[0].task.branchRemoved = true; }],
    ['contradictory second group', ({lanes}) => { lanes[0].handoff.groups.push(lanes[0].handoff.groups[0]); }],
    ['extra cleanup task', ({lanes}) => { lanes[0].handoff.groups[0].cleanup.tasks.push(lanes[0].task); }],
    ['handoff names wrong workflow key', ({lanes}) => { lanes[0].handoff.groups[0].children[0].workflowKey = keys[1]; }],
    ['handoff pointer aliases another child', ({lanes}) => { lanes[0].child.parallelHandoff.path = lanes[1].handoffPath; }],
    ['patch pointer aliases another child', ({lanes}) => { lanes[0].handoff.groups[0].children[0].patch.path = lanes[1].patchPath; }]
  ]) await t.test(label,t => {
    const data = fixture(t);
    alter(data);
    assert.throws(data.run);
  });
});

test('verifiedParallelChildren reads only canonical, stable, size-bounded native artifacts',async t => {
  for (const [label, replace, expected] of [
    ['missing retained tree', ({lanes}) => rmSync(lanes[0].worktreePath,{recursive:true})],
    ['redirected retained tree', ({lanes}) => {
      rmSync(lanes[0].worktreePath,{recursive:true}); symlinkSync(lanes[1].worktreePath,lanes[0].worktreePath);
    }],
    ['symlink manifest', ({lanes}) => {
      rmSync(lanes[0].handoffPath); symlinkSync(lanes[1].handoffPath,lanes[0].handoffPath);
    }],
    ['hardlinked patch', ({lanes}) => {
      rmSync(lanes[0].patchPath); linkSync(lanes[1].patchPath,lanes[0].patchPath);
    }],
    ['oversized patch', ({lanes}) => writeFileSync(lanes[0].patchPath,Buffer.alloc(1024*1024+1))],
    ['oversized handoff', ({lanes}) => writeFileSync(lanes[0].handoffPath,Buffer.alloc(256*1024+1))],
    ['invalid UTF-8 in otherwise valid child status', ({lanes}) => {
      const {child, dir} = lanes[0];
      writeFileSync(join(dir,'status.json'),Buffer.concat([
        Buffer.from(`{"comment":"`),Buffer.from([0xff]),Buffer.from(`",${JSON.stringify(child).slice(1)}`)
      ]));
    }, {message:'Invalid workflow artifact JSON'}],
    ['duplicate decoded handoff fields', ({lanes}) => {
      writeFileSync(lanes[0].handoffPath,`{"\u0076ersion":1,${JSON.stringify(lanes[0].handoff).slice(1)}`);
    }]
  ]) await t.test(label,t => {
    const data = fixture(t);
    assert.throws(() => data.run(() => replace(data)),expected);
  });
});

test('verifiedParallelChildren rejects conflicting and aliased native sessions',async t => {
  for (const [label, alter] of [
    ['targeted inventory names the other Worker session', ({input,lanes}) => {
      input.targeted.data.details.workflowChildren.children[0].sessionFile = lanes[1].child.sessionFile;
    }],
    ['two child steps name one session', ({lanes}) => { lanes[1].child.steps[0].sessionFile = lanes[0].child.sessionFile; }],
    ['completion aliases the parent session', ({input}) => { input.completion.results[0].sessionPath = input.sessionFile; }],
    ['receipt and completion receipt omit the child session', ({input}) => {
      delete input.receipt.workflowChildren.children[0].sessionFile;
      delete input.completion.workflowReceipt.receipt.workflowChildren.children[0].sessionFile;
    }],
    ['handoff aliases another child session', ({lanes}) => { lanes[0].handoff.groups[0].children[0].sessionPath = lanes[1].child.sessionFile; }]
  ]) await t.test(label,t => {
    const data = fixture(t);
    alter(data);
    assert.throws(data.run);
  });
});

test('verifiedParallelReviewer returns only redacted child evidence after a settled pair',t => {
  const pair = fixture(t);
  // Pi has assigned the parent session file, but no parent turn is on disk yet.
  rmSync(pair.input.sessionFile);
  const {run,lanes,input} = fixture(t,{role:'reviewer',pair});
  const expected = {key:'parallel-review',agent:'reviewer',ok:true,resolvedContext:'fresh',
    runId:lanes[0].child.runId,structuredOutput:{revision:hash('binding'),verdict:'approve',findings:'Both lanes pass.'}};
  assert.deepEqual(run(),expected);
  writeFileSync(input.sessionFile,'');
  assert.deepEqual(run(),expected);
});

test('verifiedParallelReviewer rejects contradictory successful terminal projections',async t => {
  for (const [label, alter, reason] of [
    ['completion workflow says changes_requested', ({input}) => {
      input.completion.workflow.value.structuredOutput.verdict = 'changes_requested';
    }, /inventory/],
    ['failed child step with approving output', ({lanes}) => {
      Object.assign(lanes[0].child.steps[0], {status:'failed',exitCode:1});
    }, /child contract/],
    ['Reviewer claims a native worktree provider without a handoff', ({lanes}) => {
      lanes[0].child.steps[0].provider = 'native';
    }, /child contract/],
    ['Reviewer claims worktree naming without a handoff', ({lanes}) => {
      lanes[0].child.steps[0].naming = {label:'parallel-review'};
    }, /child contract/],
    ['Reviewer execution records a file mutation', ({lanes}) => {
      lanes[0].child.steps[0].effects = {fileMutation:{status:'observed',attempted:true}};
    }, /child contract/],
    ['targeted inventory names a Worker session', ({input},pair) => {
      input.targeted.data.details.workflowChildren.children[0].sessionFile = pair.lanes[1].child.sessionFile;
    }, /parallel session/],
    ['completion reuses a Worker run ID', ({input},pair) => {
      input.status.workflow.value.runId = input.completion.workflow.value.runId = pair.lanes[0].child.runId;
    }, /inventory/],
    ['proof reuses a Worker runner despite agreement between all proof copies', ({lanes,proof},pair) => {
      const id = pair.lanes[0].childProof.runnerProcessInstanceId;
      const [{child,childProof}] = lanes;
      childProof.runnerProcessInstanceId = childProof.instances[0].processInstanceId = id;
      child.steps[0].processTerminal.runnerProcessInstanceId = id;
      child.processTerminal = proof.children[0] = structuredClone(childProof);
    }, /runner proof/],
    ['settled Worker session disappears before the Reviewer settles', (_data,pair) => {
      rmSync(pair.lanes[0].child.sessionFile);
    }, /parallel session/]
  ]) await t.test(label,t => {
    const pair = fixture(t);
    const data = fixture(t,{role:'reviewer',pair});
    alter(data,pair);
    assert.throws(data.run,reason);
  });
});

test('verifiedParallelChildren and verifiedParallelReviewer require the approved role capabilities',async t => {
  for (const role of ['worker','reviewer']) await t.test(role,async t => {
    for (const [label, alter] of [
      ['child step expands effective authority despite clean run audit', (_input,child,step) => {
        step.capabilityAudit.effectiveTools.push(role === 'worker' ? 'subagent_workflow' : 'write');
      }],
      ['supervisor removal missing', (_input,child) => { child.capabilityAudit.removedTools = []; }],
      ['supervisor tool still available', (_input,child) => { child.capabilityAudit.effectiveTools.push('contact_supervisor'); }],
      ['child run drops a required tool despite clean step audit', (_input,child) => { child.capabilityAudit.effectiveTools.pop(); }],
      ['matching audits omit a required tool', (_input,child,step) => {
        for (const row of [child,step]) row.capabilityAudit.effectiveTools.pop();
      }],
      ['matching audits grant MCP tools', (_input,child,step) => {
        for (const row of [child,step]) row.capabilityAudit.effectiveMcpTools.push('mcp__external__call');
      }],
      ['matching audits admit ambient extensions', (_input,child,step) => {
        for (const row of [child,step]) row.capabilityAudit.extensionsDenied = false;
      }],
      ['both audits report the selected agent is forbidden', (_input,child,step) => {
        for (const row of [child,step]) row.capabilityAudit.agentAllowed = false;
      }],
      ['missing step audit', (_input,_child,step) => { delete step.capabilityAudit; }],
      ['completion alone disagrees with status admission ceiling', input => {
        input.completion.admissionCapabilityCeiling.denyExtensions = false;
      }],
      ['all ceiling copies authorize another agent', ({status,completion},child,step) => {
        for (const ceiling of [status.admissionCapabilityCeiling,completion.admissionCapabilityCeiling,child.capabilityCeiling,
          step.capabilityCeiling,child.capabilityAudit.ceiling,step.capabilityAudit.ceiling]) ceiling.allowedAgents.push('planner');
      }],
      ['step ceiling permits delegation', (_input,_child,step) => { step.capabilityCeiling.allowedTools.push('subagent'); }],
      ['run audit ceiling removes the registered restriction source', (_input,child) => { child.capabilityAudit.ceiling.sources = []; }],
      ['both extension projections agree on an unapproved runtime hash', (_input,child,step) => {
        for (const row of [child,step]) for (const field of ['runtime','effective']) {
          row.launchResolvedExtensions[field] = ['sha256:0000000000000000'];
        }
      }],
      ['step extension projection reports an omitted effective extension', (_input,_child,step) => {
        step.launchResolvedExtensions.omitted.effective = 1;
      }],
      ['child reports runtime acknowledgment of an extra extension', (_input,child) => {
        child.runtimeAcknowledgedExtensions = {version:1,source:'child-runtime',ids:['extra'],omitted:0};
      }]
    ]) await t.test(label,t => {
      const data = role === 'worker' ? fixture(t) : fixture(t,{role,pair:fixture(t)});
      const [{child}] = data.lanes;
      alter(data.input,child,child.steps[0]);
      assert.throws(data.run,/capability evidence/);
    });
  });
});

test('verifiedParallelChildren and verifiedParallelReviewer enforce the same terminal evidence',async t => {
  for (const role of ['worker','reviewer']) await t.test(role,async t => {
    for (const [label, alter, reason] of [
      ['child execution says unsuccessful despite clean exit', ({lanes}) => {
        lanes[0].child.steps[0].execution.success = false;
      }, /child contract/],
      ['run reports delivered steering even with empty recent history', ({lanes}) => {
        lanes[0].child.steering.delivered = 1;
      }, /child contract/],
      ['step alone reports a routed steering request', ({lanes}) => {
        lanes[0].child.steps[0].steering = {requested:1,scheduled:0,pending:1,delivered:0,failed:0,recovered:0,
          recent:[{targets:[{index:0,state:'routed'}]}]};
      }, /child contract/],
      ['single child claims another chain step', ({lanes}) => { lanes[0].child.chainStepCount = 2; }, /child contract/],
      ['single child claims a parallel group', ({lanes}) => { lanes[0].child.parallelGroups.push({stepIndex:0}); }, /child contract/],
      ['workflow admits an additional descendant', ({input}) => { input.targeted.data.details.runFanoutBudget.used++; }, /inventory/],
      ['role contract is missing despite matching output', ({lanes}) => { delete lanes[0].child.steps[0].agentContract; }, /child contract/],
      ['observed display model contradicts the selected physical model', ({lanes}) => {
        lanes[0].child.steps[0].model = 'fixture/other';
      }, /child contract/],
      ['launch thinking contradicts selected thinking (effective thinking may differ)', ({lanes}) => {
        lanes[0].child.steps[0].launchThinking = 'low';
      }, /child contract/],
      ['step acceptance reports rejection despite a successful execution', ({lanes}) => {
        lanes[0].child.steps[0].acceptance.status = 'rejected';
      }, /child contract/],
      ['both nested values record an extra verify run', ({input}) => {
        for (const {workflow:{value}} of [input.status,input.completion]) {
          (role === 'worker' ? value[0] : value).results[0].acceptance.verifyRuns.push({status:'passed'});
        }
      }, /child contract/],
      ['all output states agree that the output is absent despite typed output', ({input}) => {
        for (const {workflow:{value}} of [input.status,input.completion]) {
          (role === 'worker' ? value[0] : value).results[0].outputState = 'absent';
        }
        input.completion.results[0].outputState = 'absent';
      }, /child contract/],
      ['nested result says nonzero exit in both workflow values', ({input}) => {
        for (const record of [input.status,input.completion]) {
          const {value} = record.workflow;
          (role === 'worker' ? value[0] : value).results[0].exitCode = 1;
        }
      }, /child contract/],
      ['receipt records recovery in both copies', ({input}) => {
        input.receipt.recovery = input.completion.workflowReceipt.receipt.recovery = [{}];
      }, /inventory/],
      ['workflow records a resume origin in both copies', ({input}) => {
        input.status.workflow.resumeOrigin = input.completion.workflow.resumeOrigin = {runId:randomUUID()};
      }, /inventory/],
      ['terminal trace claims child reuse in both copies', ({input}) => {
        input.status.workflow.trace.at(-1).reused = input.completion.workflow.trace.at(-1).reused = true;
      }, /inventory/],
      ['step proof refers to another runner', ({lanes}) => {
        lanes[0].child.steps[0].processTerminal.runnerProcessInstanceId = randomUUID();
      }, /runner proof/],
      ['child sessionId is a UUID rather than the parent session file', ({lanes}) => {
        lanes[0].child.sessionId = randomUUID();
      }, /parallel session/],
      ['same-semantic projections agree on a symlink to the parent session', ({input,lanes}) => {
        const {sessionFile} = lanes[0].child;
        rmSync(sessionFile);
        symlinkSync(input.sessionFile,sessionFile);
      }, /parallel session/],
      ['same-semantic projections agree on a hard link in the child session', ({input,lanes}) => {
        const {sessionFile} = lanes[0].child;
        const other = join(input.agentDir,'foreign.jsonl');
        writeFileSync(other,'');
        rmSync(sessionFile);
        linkSync(other,sessionFile);
      }, /parallel session/]
    ]) await t.test(label,t => {
      const data = role === 'worker' ? fixture(t) : fixture(t,{role,pair:fixture(t)});
      alter(data);
      assert.throws(data.run,reason);
    });
  });
});
