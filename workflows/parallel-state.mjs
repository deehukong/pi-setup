// An M15 intent permanently occupies the M5 ID directory, without a v1 tip.
// Only a complete, create-only outcome can establish a settled status.
import {lstatSync,mkdirSync,opendirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {safeDirectory} from '../lib/transactions.mjs';
import {digest} from './gates.mjs';
import {readWorkflowEvidence,workflowEvidenceStamp} from './implementation.mjs';
import {admit} from './milestone-plan.mjs';
import {exactKeys,flushDirectory} from './milestone-state.mjs';
import {validContract,validGate} from './check-contract.mjs';

const files = ['intent.json','pair.json','outcome.json'];
const stat = path => lstatSync(path,{throwIfNoEntry:false,bigint:true});
const occupied = dir => stat(dir) || stat(`${dir}.tip`);
const directory = (root,id) => join(root,`milestone-${digest(id)}`);
const limit = 4096;
export const hexDigest = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
export const nativeRunId = value => typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
export const passes = (counts,contract) => validGate(counts,contract) && counts.failed===0;
export const laneStops = ['out_of_scope','worker_not_completed','required_output_missing'];
const testStops = ['tests_failed','review_not_approved','final_tests_failed'];
const requireState = ok => admit(ok,'Parallel milestone state unavailable or invalid');

export function requireUnusedParallelId(root,id) {
  requireState(!occupied(directory(root,id)));
}

function snapshot(dir) {
  requireState(safeDirectory(dir)===dir && !stat(`${dir}.tip`));
  const info = stat(dir);
  requireState(info?.isDirectory());
  const handle = opendirSync(dir);
  const names = new Set();
  try {
    for (let entry; (entry=handle.readSync())!==null;) {
      requireState(files.includes(entry.name) && !names.has(entry.name));
      names.add(entry.name);
    }
  } finally { handle.closeSync(); }
  const records = {};
  for (const name of files.filter(name=>names.has(name))) {
    const path = join(dir,name);
    const stamp = workflowEvidenceStamp(path);
    const text = readWorkflowEvidence(path,limit);
    requireState(stamp && typeof text==='string' && workflowEvidenceStamp(path)===stamp);
    const value = JSON.parse(text);
    requireState(JSON.stringify(value)===text);
    records[name] = {stamp,text,value};
  }
  return {directory:`${info.dev}:${info.ino}`,records};
}

export function reserveParallelId(root,id,intent,verifyClaim) {
  const dir = directory(root,id);
  verifyClaim();
  requireUnusedParallelId(root,id);
  mkdirSync(dir,{mode:0o700});
  let prior = snapshot(dir);
  const verify = () => {
    verifyClaim();
    const now = snapshot(dir);
    const names = Object.keys(prior.records);
    requireState(now.directory===prior.directory && Object.keys(now.records).length===names.length && names.every(name=>
      now.records[name]?.stamp===prior.records[name].stamp && now.records[name].text===prior.records[name].text));
    verifyClaim();
  };
  const create = (name,value) => {
    verify();
    const path = join(dir,name), text = JSON.stringify(value);
    requireState(Buffer.byteLength(text)<=limit);
    writeFileSync(path,text,{flag:'wx',mode:0o600,flush:true});
    flushDirectory(dir);
    const stamp = workflowEvidenceStamp(path);
    requireState(stamp);
    prior.records[name] = {stamp,text};
    verify();
    return digest(text);
  };
  const intentDigest = create('intent.json',intent);
  flushDirectory(root);
  return {verify,intentDigest,recordPair:pair=>create('pair.json',pair),recordOutcome:outcome=>create('outcome.json',outcome)};
}

export const reviewBinding = (pairDigest,revision,tests) => digest(JSON.stringify(['parallel-review-v2',pairDigest,revision,tests]));

export function parallelReport(input,pair,outcome) {
  const {revision,tests,finalTests,verdict,previous,reviewer,binding} = outcome;
  const evidenceDigest = digest(JSON.stringify([previous,reviewer,binding]));
  const tasks = Object.fromEntries(input.plan.tasks.map(({id,criterion,files},i)=>[id,{
    criterionDigest:digest(criterion),files,patchDigest:pair.lanes[i].patchDigest
  }]));
  return JSON.stringify({version:2,...(input.plan.checks ? {version:3,checks:input.plan.checks} : {}),mode:'parallel',id:input.plan.id,planDigest:input.planDigest,tasks,
    integrated:{revision,tests,finalTests,verdict,evidenceDigest}},null,2)+'\n';
}

export function hasParallelIntent(root,id) {
  const dir = directory(root,id);
  requireState(safeDirectory(dir)===dir);
  return Boolean(stat(join(dir,'intent.json')));
}

export function readParallelOutcome(root,input) {
  const dir = directory(root,input.plan.id);
  const first = snapshot(dir);
  const {['intent.json']:start,['pair.json']:settled,['outcome.json']:end} = first.records;
  const intent = start?.value, pair = settled?.value, outcome = end?.value;
  const taskIds = input.plan.tasks.map(task=>task.id);
  const baseline = intent?.baseline;
  const checks = input.plan.checks;
  requireState(exactKeys(intent,'version','mode','id','taskIds','run','planDigest','baseline',...(checks ? ['contract'] : [])) &&
    (checks ? intent.version===3 && validContract(intent.contract,checks) : intent.version===2) &&
    intent.mode==='parallel' && intent.id===input.plan.id && intent.planDigest===input.planDigest && nativeRunId(intent.run) &&
    taskIds.length===2 && input.plan.tasks.every(task=>task.dependsOn.length===0) &&
    JSON.stringify(intent.taskIds)===JSON.stringify(taskIds) &&
    exactKeys(baseline,'head','headRef','index','indexFlags','revision') && typeof baseline.head==='string' &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseline.head) &&
    [baseline.headRef,baseline.index,baseline.indexFlags,baseline.revision].every(hexDigest));
  const previous = digest((settled ?? start).text);
  if (pair) {
    requireState(exactKeys(pair,'intent','lanes','ready') && pair.intent===digest(start.text) &&
      Array.isArray(pair.lanes) && pair.lanes.length===2 && pair.lanes.every(lane=>
        exactKeys(lane,'runId','patchDigest','stamp','status') && nativeRunId(lane.runId) && lane.runId!==intent.run &&
        [lane.patchDigest,lane.stamp].every(hexDigest) && ['completed','blocked'].includes(lane.status)) &&
      ['runId','stamp'].every(key=>pair.lanes[0][key]!==pair.lanes[1][key]) &&
      (pair.ready===null || exactKeys(pair.ready,'changesDigest','outputs') && hexDigest(pair.ready.changesDigest) &&
        Array.isArray(pair.ready.outputs) && pair.ready.outputs.length===2 && pair.ready.outputs.every(hexDigest) &&
        pair.lanes[0].patchDigest!==pair.lanes[1].patchDigest && pair.lanes.every(lane=>lane.status==='completed')));
  } else requireState(!settled);
  requireState(outcome?.previous===previous && hexDigest(outcome.revision));
  if (outcome.phase==='approved') {
    requireState(exactKeys(outcome,'previous','phase','revision','tests','finalTests','reviewer','binding','verdict','reportDigest') &&
      pair?.ready && outcome.revision!==baseline.revision && passes(outcome.tests,intent.contract) && passes(outcome.finalTests,intent.contract) &&
      nativeRunId(outcome.reviewer) && outcome.reviewer!==intent.run && !pair.lanes.some(lane=>lane.runId===outcome.reviewer) &&
      outcome.binding===reviewBinding(previous,outcome.revision,outcome.tests) && outcome.verdict==='approve' && hexDigest(outcome.reportDigest));
  } else {
    const integrated = outcome.revision!==baseline.revision;
    requireState(exactKeys(outcome,'previous','phase','revision','reason') && outcome.phase==='blocked' &&
      (outcome.reason==='child_not_dispatched' ? Boolean(pair?.ready)===integrated && (!pair || pair.ready) : integrated ?
        pair?.ready && testStops.includes(outcome.reason) : pair?.ready===null && laneStops.includes(outcome.reason)) &&
      (outcome.reason!=='worker_not_completed' || pair.lanes.some(lane=>lane.status==='blocked')) &&
      (outcome.reason!=='required_output_missing' || pair.lanes.every(lane=>lane.status==='completed')));
  }
  const verify = () => {
    const next = snapshot(dir);
    requireState(JSON.stringify(first)===JSON.stringify(next));
  };
  return {baseline,pair,outcome,verify};
}
