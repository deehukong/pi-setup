import {lstatSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {revision,sameGitIdentity} from './gates.mjs';
import {claimImplementationProject,implementationProjectClaimed,implementationProjectRoot,readWorkflowEvidence,
  requireWorkflowGitRoot,workflowEvidenceStamp} from './implementation.mjs';

const messages = {
  invalid_input:'Invalid audit focus, revision selection or workflow options.',
  invalid_session:'Use the same trusted, persisted workflow session.',
  unsafe_workspace:'The committed checkout or complete change evidence could not be safely verified.',
  dirty_workspace:'Use a clean committed checkout with no effective changes against HEAD.',
  stale_workspace:'The project, Git baseline, index flags or working changes no longer match.',
  project_claimed:'A managed claim already exists. Preserve the workspace and inspect managed state.',
  claim_unavailable:'The managed project claim could not be acquired safely.',
  claim_changed:'The managed project claim changed. Preserve the workspace and inspect managed state.',
  confirmation_unavailable:'Explicit human confirmation is required.',
  interrupted:'The workflow was interrupted. Preserve the workspace and any remaining claim.',
  child_not_dispatched:'The managed child request was not sent.',
  child_evidence_uncertain:'Child settlement is uncertain. Preserve the workspace and claim.',
  invalid_audit:'The investigator did not return valid findings bound to this audit.',
  audit_not_complete:'The investigator blocked the audit. Inspect the private workflow evidence.',
  invalid_review:'The Reviewer returned invalid data or did not match this invocation.',
  review_not_approved:'The Reviewer did not approve. Inspect the private workflow evidence.',
  invalid_report:'Use the original, latest audit report from this dedicated session and project.',
  invalid_selection:'Select existing finding numbers in strictly ascending comma-separated order.',
  scope_changed:'The exact selected file scope is unsafe or changes extend outside it.',
  no_changes:'The Worker did not produce effective changes against HEAD.',
  task_already_used:'A revision batch for this HEAD was already recorded. Do not reuse it after re-audit.',
  journal_changed:'The private task record could not be verified. Preserve the workspace and claim.',
  worker_not_completed:'The Worker did not report completion. Inspect the private workflow evidence.',
  corrections_exhausted:'The initial attempt and both corrections were used without achieving approval.',
  invalid_evidence_or_drift:'The attempt evidence or verified workspace no longer matches.'
};
export const blocked = reason => ({phase:'blocked',reason,message:messages[reason]});
export class AuditError extends Error {
  constructor(reason) { super(messages[reason]); this.reason = reason; }
}
export const requireAudit = (ok,reason) => { if (!ok) throw new AuditError(reason); };
export const printable = (text,limit,blank=false) => typeof text==='string' && (blank || Boolean(text.trim())) &&
  Buffer.byteLength(text)<=limit && !/[\p{C}\p{Zl}\p{Zp}]/u.test(text);
export const stat = path => lstatSync(path,{bigint:true,throwIfNoEntry:false});
function directoryId(path) {
  const info = stat(path);
  return info?.isDirectory() ? `${info.dev}:${info.ino}` : undefined;
}

export function auditOptions(options,...extra) {
  const required = ['cwd','agentDir','assertSession','confirm','launch',...extra.filter(key=>!['focus','checks'].includes(key))];
  requireAudit(options && typeof options==='object' && required.every(key=>Object.hasOwn(options,key)) &&
    Reflect.ownKeys(options).every(key=>required.includes(key) || key==='signal' || extra.includes(key)),
    'invalid_input');
  const {cwd,agentDir,assertSession,confirm,launch,signal} = options;
  requireAudit([cwd,agentDir].every(path=>printable(path,4096) && isAbsolute(path)) &&
    [assertSession,confirm,launch].every(fn=>typeof fn==='function') && (signal===undefined || signal instanceof AbortSignal),
    'invalid_input');
  return {cwd,agentDir,assertSession,confirm,launch,signal};
}

// Both paths use the same canonical project and claim witness, including the
// inode of the private state directory and the original, single-link lock file.
export function auditWorkspace({cwd,agentDir,assertSession,signal},provenance) {
  function session() {
    requireAudit(!signal?.aborted,'interrupted');
    try {
      const answer = assertSession();
      if (answer instanceof Promise) answer.catch(()=>{});
      requireAudit(answer===undefined || answer===true,'invalid_session');
    } catch { throw new AuditError('invalid_session'); }
    requireAudit(!signal?.aborted,'interrupted');
  }
  session();
  const cwdId = directoryId(cwd), root = implementationProjectRoot(cwd,agentDir), lock = join(root,'active');
  requireAudit(cwdId,'unsafe_workspace');
  let privateId = directoryId(root), claim, stamp;
  if (provenance) requireAudit(provenance.cwdId===cwdId && provenance.privateId===privateId,'stale_workspace');

  function verifyClaim() {
    try {
      requireAudit(implementationProjectRoot(cwd,agentDir)===root && directoryId(root)===privateId,'claim_changed');
      if (claim) requireAudit(stamp && workflowEvidenceStamp(lock)===stamp && readWorkflowEvidence(lock,36n)===claim.token &&
        workflowEvidenceStamp(lock)===stamp,'claim_changed');
      else requireAudit(!implementationProjectClaimed(root),'project_claimed');
    } catch (error) {
      if (error instanceof AuditError) throw error;
      throw new AuditError('claim_changed');
    }
  }
  function observe(expected,{review=true}={}) {
    session();
    requireAudit(directoryId(cwd)===cwdId,'stale_workspace');
    verifyClaim();
    let now;
    try {
      requireWorkflowGitRoot(cwd,{localObjects:true});
      now = revision(cwd,{review,inventory:true});
    } catch { throw new AuditError('unsafe_workspace'); }
    requireAudit(directoryId(cwd)===cwdId,'stale_workspace');
    verifyClaim();
    if (expected) requireAudit(sameGitIdentity(now,expected) && (!expected.revision || now.revision===expected.revision) &&
      (expected.changes===undefined || now.changes===expected.changes),'stale_workspace');
    return now;
  }
  return {root,cwdId,get privateId() { return privateId; },observe,
    take() {
      verifyClaim();
      try { claim = claimImplementationProject(root); }
      catch { throw new AuditError('claim_unavailable'); }
      const id = directoryId(root);
      requireAudit(id && (!privateId || privateId===id),'claim_changed');
      privateId = id;
      stamp = workflowEvidenceStamp(lock);
      verifyClaim();
      return {token:claim.token,verify:verifyClaim};
    },
    release() { if (claim) { verifyClaim(); claim.release(); } }
  };
}

export async function auditConsent(confirm,facts) {
  try { return await confirm(Object.freeze(facts)); }
  catch { /* Callback errors may contain private data. */ }
}

export function confirmed(answer) {
  requireAudit(answer===true || answer===false,'confirmation_unavailable');
  return answer;
}
