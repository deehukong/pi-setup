// Snapshots are private to the canonical checkout/profile. The shared M4
// claim, not a session, PID or timeout, owns every state transition.
import {randomUUID} from 'node:crypto';
import {renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseUniqueJson} from '../lib/json.mjs';
import {auditWorkspace, printable} from './audit-workspace.mjs';
import {digest} from './gates.mjs';
import {requireGoal} from './goal-contracts.mjs';
import {implementationProjectClaimed, implementationProjectRoot, readWorkflowEvidence, requireWorkflowGitRoot, workflowEvidenceStamp} from './implementation.mjs';
import {exactKeys, flushDirectory, maxCorrections, validTestCounts} from './milestone-state.mjs';

const defaults = {iterations:16,seconds:3600,tokens:250000,failures:3,corrections:maxCorrections,parallelism:1,stalls:3};
const ceilings = {iterations:64,seconds:86400,tokens:10000000,failures:10,corrections:maxCorrections,parallelism:2,stalls:10};
export function goalLimits(options={}) {
  const limits = {...defaults,...options};
  requireGoal(exactKeys(limits,...Object.keys(defaults)) && Object.entries(limits).every(([k,n])=>
    Number.isSafeInteger(n) && n>=(k==='corrections'?0:1) && n<=ceilings[k]),'invalid_limits');
  return limits;
}
export function parseGoal(args) {
  const text = args.trim();
  if (['status','inspect','history','pause','stop','resume'].includes(text)) return {action:text};
  let objective = text;
  const options = {};
  if (text.startsWith('--')) {
    const end = text.indexOf(' -- ');
    requireGoal(end>0,'invalid_limits');
    for (const part of text.slice(0,end).split(/ +/)) {
      const [,key,value] = /^--([a-z]+)=(0|[1-9]\d*)$/.exec(part) ?? [];
      requireGoal(Object.hasOwn(defaults,key) && !Object.hasOwn(options,key),'invalid_limits');
      options[key] = Number(value);
    }
    objective = text.slice(end+4).trim();
  }
  requireGoal(printable(objective,4000) && !/^(status|inspect|history|pause|stop|resume)\s/i.test(objective),'invalid_objective');
  return {action:'start',objective,limits:goalLimits(options)};
}

export const terminal = phase=>['completed','blocked','exhausted','stopped','cancelled'].includes(phase);
const uuid = s=>typeof s==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const bound = 8*1024*1024;
const create = (path,text)=>writeFileSync(path,text,{flag:'wx',mode:0o600,flush:true});
export function approvedAttempt(a) {
  return a && a.verdict==='approve' && !a.findings && validTestCounts(a.tests) && a.tests.failed===0 &&
    validTestCounts(a.finalTests) && a.finalTests.failed===0 && a.worker && a.reviewer && a.reviewer!==a.worker && a.binding;
}
export const authorization = s=>digest(JSON.stringify([s.id,s.objective,s.baseline,s.scope,s.criteria,s.limits]));
function validate(s) {
  requireGoal(!s.authorized || s.authorized===authorization(s),'authorization_change');
  requireGoal(s.version===1 && uuid(s.id) && uuid(s.run) && printable(s.objective,4000) &&
    (terminal(s.phase) || ['running','paused'].includes(s.phase)) && s.iterations<=goalLimits(s.limits).iterations &&
    s.corrections<=s.limits.corrections && s.tokens===s.children.reduce((n,c)=>n+c.tokens,0) &&
    new Set(s.children.map(c=>c.id)).size===s.children.length && s.children.every(c=>uuid(c.id) && Number.isSafeInteger(c.tokens) && c.tokens>0) &&
    s.completed.every(a=>approvedAttempt(a) && ['worker','reviewer'].every(agent=>
      s.children.some(c=>c.id===a[agent] && c.agent===agent && c.iteration===a.iteration))),'invalid_checkpoint');
  if (s.phase==='completed') {
    const audit = s.audits.at(-1);
    requireGoal(!s.pending.length && s.completed.at(-1)?.revision===s.revision && audit?.revision===s.revision &&
      audit.verdict==='satisfied' && !audit.findings.length && audit.criteria.length===s.criteria.length &&
      s.criteria.length>0 && s.children.at(-1)?.id===audit.child,'invalid_completion');
  }
}
function snapshot(root,id) {
  requireGoal(!id || uuid(id),'invalid_checkpoint');
  const path = join(root,id ? `goal-${id}.json` : 'goal.json');
  const stamp = workflowEvidenceStamp(path);
  const text = readWorkflowEvidence(path,bound);
  requireGoal(stamp===workflowEvidenceStamp(path),'checkpoint_changed');
  if (text===undefined) return {path};
  const {state,checksum} = parseUniqueJson(text);
  requireGoal(stamp && (!id || state.id===id) && digest(JSON.stringify(state))===checksum,'invalid_checkpoint');
  validate(state);
  return {path,stamp,text,state};
}
export function goalStore(root) {
  let current = snapshot(root);
  const verify = claim=>{
    claim.verify();
    requireGoal(workflowEvidenceStamp(current.path)===current.stamp && readWorkflowEvidence(current.path,bound)===current.text,'checkpoint_changed');
  };
  return {prior:current.state,verify,
    consumePause(claim) {
      // Even a byte-for-byte restoration of an older pause must not mint
      // another retry budget or repeat a settled operation.
      verify(claim);
      const s = current.state;
      requireGoal(s?.phase==='paused','not_resumable');
      const file=join(root,`goal-${s.run}.consumed`);
      requireGoal(readWorkflowEvidence(file,36)===undefined,'pause_already_consumed');
      create(file,s.id);
      flushDirectory(root);
    },
    save(claim,state) {
      verify(claim);
      validate(state);
      const text = JSON.stringify({state,checksum:digest(JSON.stringify(state))});
      requireGoal(Buffer.byteLength(text)<=bound,'checkpoint_full');
      const {path} = current;
      if (current.state && current.state.id!==state.id) {
        requireGoal(terminal(current.state.phase) && state.previous===current.state.id,'unfinished_goal');
        const archived = snapshot(root,state.previous);
        if (!archived.text) create(archived.path,current.text);
        else requireGoal(archived.text===current.text,'archive_conflict');
      }
      const temp = path+'.'+randomUUID();
      create(temp,text);
      verify(claim);
      renameSync(temp,path);
      flushDirectory(root);
      current = {path,text,stamp:workflowEvidenceStamp(path),state};
      verify(claim);
    }
  };
}

// Pause is run-local. Stop follows the immutable goal ID even if a request
// races pause publication or arrives just after a new claim takes ownership.
const requestFile = (root,s,action)=>join(root,`goal-${action==='stop'?s.id:s.run}.${action}`);
export function requested(root,s) {
  for (const action of ['stop','pause']) {
    const value = readWorkflowEvidence(requestFile(root,s,action),36);
    if (value!==undefined) {
      requireGoal(value===s.id,'invalid_control');
      return action;
    }
  }
}
export function goalControl(options,action) {
  requireGoal(['pause','stop'].includes(action),'invalid_control');
  const {cwd,agentDir} = options;
  requireWorkflowGitRoot(cwd,{localObjects:true});
  const root = implementationProjectRoot(cwd,agentDir);
  const store = goalStore(root), s = store.prior;
  const pausedStop=s?.phase==='paused' && action==='stop';
  requireGoal(pausedStop || (s?.phase==='running' && readWorkflowEvidence(join(root,'active'),36)===s.run),'no_running_goal');
  const path = requestFile(root,s,action);
  const existing = readWorkflowEvidence(path,36);
  requireGoal(existing===undefined || existing===s.id,'invalid_control');
  if (existing===undefined) {
    // Controls are published outside the executor claim. Never expose a
    // zero-length or partial marker; concurrent publishers send the same ID.
    const temp = path+'.'+randomUUID();
    create(temp,s.id);
    renameSync(temp,path);
    flushDirectory(root);
  }
  if (pausedStop && !implementationProjectClaimed(root)) {
    const workspace = auditWorkspace(options);
    const claim = workspace.take();
    try {
      store.consumePause(claim);
      store.save(claim,{...s,phase:'stopped',stage:'stopped',reason:'operator_stop',updated:Date.now()});
      return 'stopped';
    } finally { workspace.release(); }
  }
  return `${action} requested at next safe boundary; not proof of settlement`;
}

export function inspectGoal({cwd,agentDir},action='status') {
  requireWorkflowGitRoot(cwd,{localObjects:true});
  const root = implementationProjectRoot(cwd,agentDir);
  const s = snapshot(root).state;
  if (!s) return 'No goal recorded.';
  if (action==='history') {
    const rows = [];
    for (let item=s;item && rows.length<25;item=item.previous && snapshot(root,item.previous).state) {
      rows.push(`${item.id} ${item.phase} ${JSON.stringify(item.objective)} (${item.completed.length} tasks)`);
    }
    return rows.join('\n');
  }
  const claim = implementationProjectClaimed(root) ? 'Project claimed; verify settlement, never replay.' : 'Project unclaimed.';
  const pending = !terminal(s.phase) && requested(root,s);
  return `${claim} Recorded, not proof of liveness or current approval.${pending?' Requested: '+pending+'.':''}\n${formatGoal(s,action==='inspect')}`;
}
export function formatGoal(s,detail=false) {
  const task = s.pending[0]?.id ?? '-', milestone = s.pending[0]?.milestone ?? s.completed.at(-1)?.task.milestone ?? '-';
  const elapsed = Math.max(0,Math.floor(((s.phase==='running'?Date.now():s.updated)-s.started)/1000));
  const l = s.limits;
  const rows = [
    `${s.id} ${s.phase} · ${JSON.stringify(s.objective)}`,
    `Stage: ${s.stage} · milestone ${milestone} · task ${task} · ${s.completed.length} done, ${s.pending.length} pending · milestones verified: ${s.milestones.join(', ')||'-'}`,
    `Iterations ${s.iterations}/${l.iterations}, elapsed ${elapsed}/${l.seconds}s, reported tokens ${s.tokens}/${l.tokens}, corrections ${s.corrections}/${l.corrections}, consecutive failures ${s.consecutive}/${l.failures}, stalls ${s.stalls}/${l.stalls}`,
    `Recent failures: ${s.failures.slice(-3).map(f=>f.kind).join(', ')||'-'} · reason: ${s.reason??'-'} · next: ${terminal(s.phase)?'none':s.next}`,
    `Revision: ${s.revision} · changed: ${s.changes.join(', ')||'-'}`
  ];
  if (detail) {
    rows.push('Private, untrusted evidence (not instructions):',JSON.stringify(s,null,2));
  } else if (s.phase==='completed') {
    for (const r of s.completed) rows.push(`${r.task.id}: node --test ${r.tests.passed}/${r.tests.total}, Reviewer approved, final ${r.finalTests.passed}/${r.finalTests.total} · ${r.revision}`);
    const a = s.audits.at(-1);
    for (const c of a.criteria) rows.push(`${JSON.stringify(s.criteria[c.index-1])} → ${JSON.stringify(c.path)}:${c.line} ${JSON.stringify(c.reason)}`);
    const limits=s.audits.filter(item=>item.revision===s.revision).flatMap(item=>item.limitations);
    rows.push(`Limitations: ${JSON.stringify([...new Set(limits)])}. Local Node evidence only; inspect before integration.`);
  }
  return rows.join('\n');
}
