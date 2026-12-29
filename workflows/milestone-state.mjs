// Append-only private attempt and task receipts. Only a verified task
// boundary permits a subsequent invocation; intent alone never authorizes replay.
import {randomUUID} from 'node:crypto';
import {closeSync,fsyncSync,lstatSync,mkdirSync,openSync,opendirSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {safeDirectory} from '../lib/transactions.mjs';
import {digest} from './gates.mjs';
import {readWorkflowEvidence} from './implementation.mjs';

export const maxCorrections = 2;
const hex = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const runId = value => typeof value==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
export const exactKeys = (value,...keys) => value && typeof value==='object' && !Array.isArray(value) &&
  Reflect.ownKeys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
const count = value => Number.isSafeInteger(value) && value>=0;
export const validTestCounts = value => exactKeys(value,'total','passed','failed') && count(value.total) && count(value.passed) &&
  count(value.failed) && value.total>0 && value.passed+value.failed===value.total;
const settledReasons = new Set(['worker_not_completed','review_not_approved','corrections_exhausted','child_not_dispatched',
  'invalid_evidence_or_drift','out_of_scope','required_output_missing']);
export class MilestoneCheckpointError extends Error {
  constructor() { super('Milestone checkpoint unavailable or invalid'); }
}
function requireState(ok) { if (!ok) throw new MilestoneCheckpointError(); }

export function flushDirectory(path) {
  const fd = openSync(path,'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function replay(events,plan,planDigest) {
  if (!events.length) return;
  const [start,...history] = events;
  requireState(exactKeys(start,'kind','version','id','run','planDigest','head','headRef','index','indexFlags','revision') &&
    start.kind==='start' && start.version===1 && start.id===plan.id && runId(start.run) && start.planDigest===planDigest &&
    typeof start.head==='string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(start.head) &&
    [start.headRef,start.index,start.indexFlags,start.revision].every(hex));
  const state = {start,revision:start.revision,corrections:0,phase:'admitted',tasks:[],children:[]};
  let attempt = 0, intent, taskRevision;
  for (const event of history) {
    switch (event?.kind) {
    case 'intent': {
      const correction = state.phase==='correcting';
      const eligible = correction || ['admitted','paused'].includes(state.phase);
      if (!correction) taskRevision = state.revision;
      attempt = correction ? attempt+1 : 1;
      const corrections = state.corrections+Number(correction);
      requireState(eligible && exactKeys(event,'kind','taskId','attempt','revision','corrections') &&
        event.taskId===plan.tasks[state.tasks.length]?.id && event.attempt===attempt && event.revision===state.revision &&
        event.corrections===corrections && corrections<=maxCorrections);
      state.corrections = corrections;
      state.phase = 'in_flight';
      intent = event;
      break;
    }
    case 'settled': {
      requireState(state.phase==='in_flight' && exactKeys(event,'kind','outcome','revision','children','tests','verdict','finalTests','reason') &&
        hex(event.revision) && Array.isArray(event.children) && event.children.length<=2 &&
        event.children.every(id=>runId(id) && !state.children.includes(id)) && new Set(event.children).size===event.children.length &&
        // Tests require an effective task change. Only passed tests admit a second child.
        (event.tests===null ? event.children.length<=1 : validTestCounts(event.tests) && event.revision!==taskRevision &&
          (event.children.length===1 || event.children.length===2 && event.tests.failed===0)) &&
        (event.verdict===null || ['approve','changes_requested','blocked'].includes(event.verdict) &&
          event.tests?.failed===0 && event.children.length===2) &&
        (event.finalTests===null || validTestCounts(event.finalTests) && event.verdict==='approve'));
      const correctionNeeded = event.tests?.failed>0 || event.verdict==='changes_requested' || event.finalTests?.failed>0;
      if (event.outcome==='approved') {
        requireState(event.reason===null && event.revision!==taskRevision && event.verdict==='approve' && event.finalTests?.failed===0);
        state.tasks.push({id:intent.taskId,revision:event.revision,tests:event.tests,finalTests:event.finalTests,
          verdict:event.verdict,corrections:attempt-1});
        state.phase = state.tasks.length===plan.tasks.length ? 'verified' : 'paused';
      } else if (event.outcome==='correctable') {
        requireState(event.reason===null && correctionNeeded && state.corrections<maxCorrections);
        state.phase = 'correcting';
      } else {
        requireState(event.outcome==='blocked' && settledReasons.has(event.reason) &&
          (event.reason!=='corrections_exhausted' || correctionNeeded && state.corrections===maxCorrections));
        state.phase = 'blocked';
      }
      state.children.push(...event.children);
      state.revision = event.revision;
      break;
    }
    case 'published':
      requireState(state.phase==='verified' && exactKeys(event,'kind','revision','reportDigest') &&
        event.revision===state.revision && hex(event.reportDigest));
      state.phase = 'approved';
      state.reportDigest = event.reportDigest;
      break;
    default:
      throw new MilestoneCheckpointError();
    }
  }
  return state;
}

const recordName = index => `${String(index).padStart(3,'0')}.json`;
const recordLimit = 4096;
export function milestoneCheckpoint(root,plan,planDigest) {
  const dir = join(root,`milestone-${digest(plan.id)}`);
  const tip = `${dir}.tip`;
  const limit = 2*(plan.tasks.length+maxCorrections)+2;
  function read() {
    requireState(safeDirectory(dir)===dir);
    const witness = readWorkflowEvidence(tip,64);
    if (!lstatSync(dir,{throwIfNoEntry:false})) { requireState(witness===undefined); return []; }
    requireState(hex(witness));
    const handle = opendirSync(dir);
    const names = [];
    try {
      for (let entry; (entry=handle.readSync())!==null;) {
        requireState(names.length<limit);
        names.push(entry.name);
      }
    } finally { handle.closeSync(); }
    names.sort();
    requireState(names.length>0 && names.every((name,i)=>name===recordName(i)));
    const records = names.map(name=>{
      const text = readWorkflowEvidence(join(dir,name),recordLimit);
      requireState(typeof text==='string');
      return text;
    });
    // The chain detects changes to retained entries; the separate tip detects
    // a missing suffix that might otherwise re-open already spent corrections.
    requireState(witness===digest(records.at(-1)) && readWorkflowEvidence(tip,64)===witness);
    return records;
  }
  let records, events, state;
  try {
    records = read();
    events = records.map((text,i)=>{
      const record = JSON.parse(text);
      requireState(JSON.stringify(record)===text && exactKeys(record,'previous','event','digest') &&
        record.previous===(i ? digest(records[i-1]) : null) && record.digest===digest(JSON.stringify([record.previous,record.event])));
      return record.event;
    });
    state = replay(events,plan,planDigest);
  } catch { throw new MilestoneCheckpointError(); }

  function verifySnapshot() {
    try {
      const now = read();
      requireState(now.length===records.length && now.every((text,i)=>text===records[i]));
    } catch { throw new MilestoneCheckpointError(); }
  }
  function verify(claim) {
    try { claim.verify(); } catch { throw new MilestoneCheckpointError(); }
    verifySnapshot();
  }
  return {
    get state() { return state; },
    get blockedEvent() { return state?.phase==='blocked' ? structuredClone(events.at(-1)) : undefined; },
    get fingerprint() { return records.length ? digest(records.at(-1)) : null; },
    verifySnapshot,verify,
    append(claim,event) {
      try {
        verify(claim);
        const next = replay([...events,event],plan,planDigest);
        requireState(records.length<limit);
        const previous = records.length ? digest(records.at(-1)) : null;
        const text = JSON.stringify({previous,event,digest:digest(JSON.stringify([previous,event]))});
        requireState(Buffer.byteLength(text)<=recordLimit);
        if (!records.length) mkdirSync(dir,{mode:0o700});
        writeFileSync(join(dir,recordName(records.length)),text,{mode:0o600,flag:'wx',flush:true});
        flushDirectory(dir);
        const nextTip = records.length ? `${tip}.${randomUUID()}` : tip;
        writeFileSync(nextTip,digest(text),{mode:0o600,flag:'wx',flush:true});
        if (records.length) {
          requireState(readWorkflowEvidence(tip,64)===previous);
          renameSync(nextTip,tip);
        }
        flushDirectory(root);
        events.push(event);
        records.push(text);
        state = next;
      } catch { throw new MilestoneCheckpointError(); }
    }
  };
}
