// Abandon a failed local dispatch, never infer that a historical child ran.
// Preparation and review are distinct human decisions across a kernel restart.
import {closeSync,constants,fsyncSync,linkSync,lstatSync,openSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {recoveryPolicy as policy} from '../config/workflow-policy.mjs';
import {readLocal} from '../lib/transactions.mjs';
import {digest,revision} from './gates.mjs';
import {implementationJournalPath,implementationProjectRoot,readWorkflowEvidence,requireWorkflowGitRoot,workflowEvidenceStamp} from './implementation.mjs';
import {milestoneId} from './milestone-plan.mjs';
import {readTaskRecord} from './status.mjs';
import {managedChecks} from './managed-checks.mjs';
import {validGate} from './check-contract.mjs';
import {reviewEvidence} from './standalone.mjs';
import {recoveryHost} from './recovery-host.mjs';
import {stage} from './progress.mjs';

const hash=value=>digest(JSON.stringify(value));
const stat=file=>lstatSync(file,{bigint:true,throwIfNoEntry:false});
const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
function check(ok) { if (!ok) throw new Error('Recovery condition not met'); }
function observeHost() {
  const host=recoveryHost();
  check(hex(host.machine) && hex(host.boot) && Number.isSafeInteger(host.started) && host.started>0 && host.started<Date.now());
  return host;
}
function folder(path,privateDir=false) {
  const info=stat(path);
  check(info?.isDirectory() && realpathSync.native(path)===path && info.uid===BigInt(process.getuid()) &&
    !(info.mode & (privateDir ? 0o077n : 0o022n)));
  return `${info.dev}:${info.ino}`;
}
function stamp(file) {
  const info=stat(file), value=workflowEvidenceStamp(file);
  check(value && info.uid===BigInt(process.getuid()) && !(info.mode & 0o077n));
  return value;
}
function sync(root) {
  const fd=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
function create(root,file,data) {
  const text=JSON.stringify(data);
  check(Buffer.byteLength(text)<=policy.recordLimit);
  writeFileSync(file,text,{flag:'wx',mode:0o600,flush:true});
  sync(root);
  check(readWorkflowEvidence(file,policy.recordLimit)===text);
  return {stamp:stamp(file),text};
}

// The archive is a no-overwrite link to the exact claim inode. A crash after
// link but before unlink still excludes every ordinary project claimant.
function archive(root,active,destination,token,claim) {
  const before=stat(active);
  check(hash([token,stamp(active)])===claim);
  linkSync(active,destination);
  sync(root);
  check(readLocal(active,destination)===token);
  for (const file of [destination,active]) {
    const info=stat(file);
    check(info?.isFile() && info.nlink===2n && info.dev===before.dev && info.ino===before.ino);
  }
  unlinkSync(active);
  sync(root);
  check(readWorkflowEvidence(destination,36)===token);
}

export async function recover(options) {
  let reason='ineligible';
  try {
    const {cwd,agentDir,id,task,mode,launch,confirm,assertSession,signal}=options;
    const preparing=mode==='prepare';
    check(Reflect.ownKeys(options).every(k=>['cwd','agentDir','id','task','mode','launch','confirm','assertSession','signal'].includes(k)) &&
      (preparing || mode==='review' && typeof launch==='function') && typeof confirm==='function' && typeof assertSession==='function' &&
      [cwd,agentDir].every(dir=>isAbsolute(dir) && !/[\p{C}\p{Zl}\p{Zp}]/u.test(dir)) && milestoneId(id) && !/^revise-[a-f0-9]{56}$/.test(id) &&
      typeof task==='string' && task.trim() && !task.startsWith('--') && task.length<=policy.scopeLimit && !/[\p{C}\p{Zl}\p{Zp}]/u.test(task));
    const session=()=>{signal?.throwIfAborted();assertSession();signal?.throwIfAborted();};
    session();
    const root=implementationProjectRoot(cwd,agentDir),active=join(root,'active'),journal=implementationJournalPath(root,id);
    const path=name=>join(root,`recovery-${digest(id)}.${name}`);
    const record=readTaskRecord(root,id);
    check(record?.phase==='blocked' && record.reason===policy.reason && record.attempt===policy.attempt &&
      record.children.length===0 && record.tests===null && record.verdict===null && record.finalTests===null &&
      record.task===hash({task,clarifications:[]}));
    requireWorkflowGitRoot(cwd,{localObjects:true});
    const checks=record.contract?.checks ?? 'node';
    reason='checks_unavailable';
    const gate=managedChecks(cwd,checks,{largeReview:true});
    check(!record.contract || record.contract.identity===gate.identity);
    reason='host_unavailable';
    const host=observeHost();
    const files=new Map();
    let baseline;
    function observe() {
      session();
      check(implementationProjectRoot(cwd,agentDir)===root);
      requireWorkflowGitRoot(cwd,{localObjects:true});
      const git=revision(cwd,{review:true,largeReview:true});
      check(git.head===record.head && git.index===record.index && git.changes!=='[]');
      gate.assertCurrent();
      const identity={version:policy.version,policy:hash(policy),machine:host.machine,project:hash([cwd,folder(cwd),folder(join(cwd,'.git'))]),
        profile:hash([agentDir,folder(agentDir),folder(root,true)]),claim:hash([record.run,stamp(active)]),journal:hash([id,record,stamp(journal)]),
        head:git.head,headRef:git.headRef,index:git.index,indexFlags:git.indexFlags,revision:git.revision,changes:digest(git.changes),
        checks,identity:gate.identity,attempt:record.attempt};
      check(readWorkflowEvidence(active,36)===record.run && readWorkflowEvidence(journal,4096)===JSON.stringify(record));
      if (baseline) check(hash(identity)===hash(baseline));
      else baseline=identity;
      for (const name of ['seal','intent','result','claim']) {
        const file=path(name), saved=files.get(name);
        if (saved) check(stamp(file)===saved.stamp && readWorkflowEvidence(file,policy.recordLimit)===saved.text);
        else check(!stat(file));
      }
      session();
      return git;
    }
    reason='evidence_unavailable';
    if (!preparing) files.set('seal',{stamp:stamp(path('seal')),text:readWorkflowEvidence(path('seal'),policy.recordLimit)});
    const initial=observe();
    const seal=boot=>({baseline,boot,commitment:hash([baseline,boot])});
    if (!preparing) {
      const text=files.get('seal').text;
      const {boot}=JSON.parse(text);
      check(hex(boot) && JSON.stringify(seal(boot))===text);
      reason='restart_required';
      const sealed=stat(path('seal')).ctimeNs/1000000n;
      check(boot!==host.boot && BigInt(host.started)>sealed+BigInt(policy.minBootGapMs));
    }
    reason='approval_unavailable';
    const answer=await confirm({cwd,mode,id,task,checks,command:gate.command,revision:initial.revision,head:initial.head,
      paths:JSON.parse(initial.changes).map(row=>row.path),bytes:Buffer.byteLength(initial.changes),limit:policy.reviewBytes});
    if (answer===false) return {phase:'cancelled'};
    check(answer===true);
    reason='changed_or_reserved';
    observe();
    const current=observeHost();
    check(current.machine===host.machine && current.boot===host.boot && current.started===host.started);
    if (preparing) {
      files.set('seal',create(root,path('seal'),seal(host.boot)));
      observe();
      return {phase:'prepared',revision:initial.revision};
    }
    // A second caller cannot start even the initial gate. All failures after
    // this durable spend are terminal; no unlock, resume or budget reset.
    const intent={seal:hash(files.get('seal')),boot:host.boot,started:host.started,invocation:randomUUID()};
    files.set('intent',create(root,path('intent'),intent));
    const run=async final=>{
      observe();
      reason=final?'final_check':'initial_check';
      stage(final?'final':'tests');
      const tests=await gate.run(signal,observe,final);
      check(validGate(tests,record.contract) && tests.failed===0);
      observe();
      return tests;
    };
    const tests=await run(false);
    reason='review_unapproved';
    const {binding,reviewer,verdict}=await reviewEvidence({now:initial,token:hash(intent),focus:task,
      tests,profile:gate,launch,observe,recovery:true});
    check(verdict==='approve');
    const finalTests=await run(true);
    reason='publication_uncertain';
    const result={version:policy.version,outcome:'independent_review',intent:hash(intent),revision:initial.revision,
      tests,binding,reviewer,verdict,finalTests};
    files.set('result',create(root,path('result'),result));
    observe();
    archive(root,active,path('claim'),record.run,baseline.claim);
    return {phase:'recovered',revision:initial.revision,tests,finalTests};
  } catch { return {phase:'blocked',reason}; }
}
