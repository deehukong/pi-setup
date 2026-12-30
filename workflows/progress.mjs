// Display only. No receipt, authorization or workflow result is derived from
// this context. Async scoping keeps overlapping sessions and late events apart.
import {AsyncLocalStorage} from 'node:async_hooks';

const observer = new AsyncLocalStorage();
const stages = new Map(Object.entries({
  preflight:'Preflight', consent:'Awaiting confirmation', question:'Awaiting clarification', disclosure:'Awaiting disclosure choice',
  auditReport:'Viewing audit findings', preparing:'Preparing dispatch', worker:'Worker', pair:'Two isolated Workers', reviewer:'Reviewer', planner:'Planner', 'evidence-auditor':'Evidence Auditor',
  evidence:'Validating evidence', tests:'Initial check', final:'Final check', integration:'Checking integration', publication:'Publishing report'
}));

function display(fn,value) {
  try { Promise.resolve(fn?.(value)).catch(()=>{}); } catch { /* UI availability is not execution evidence. */ }
}

export async function observeManaged({status,report,signal},run) {
  const started = performance.now();
  let label = stages.get('preflight'), budget = '', closed = false;
  function render() {
    if (!closed) display(status,`${label} · elapsed ${Math.floor((performance.now()-started)/1000)}s${budget}`);
  }
  const timer = setInterval(render,5000);
  timer.unref();
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    signal?.removeEventListener('abort',close);
    display(status,undefined);
  }
  if (signal?.aborted) close();
  else signal?.addEventListener('abort',close,{once:true});
  const view = {
    stage(key,remaining,check) {
      if (closed || !stages.has(key)) return;
      if (Number.isSafeInteger(remaining) && remaining>=0 && remaining<=2) {
        budget = ` · ${remaining} correction${remaining===1?'':'s'} remaining`;
      }
      label = stages.get(key);
      if (['node','uv-lock','ruff','mypy','pytest','swift-build','swift-test','ios-build','ios-integration'].includes(check)) label += `: ${check}`;
      render();
    },
    report(text) { if (!closed && text) display(report,text); }
  };
  try {
    render();
    return await observer.run(view,run);
  } finally { close(); }
}

export function stage(key,remaining,check) { observer.getStore()?.stage(key,remaining,check); }

function failedCounts(counts,final) {
  const {total,passed,failed} = counts ?? {};
  if ([total,passed,failed].every(Number.isSafeInteger) && passed>=0 && failed>0 && total-passed===failed) {
    return `${final?'Final':'Initial'} check: ${failed} of ${total} failed. Inspect failing assertions privately; approval requires fresh checks and review.`;
  }
}

function failedReview(verdict) {
  if (verdict==='changes_requested') return 'Reviewer requested changes. Inspect the private findings and recheck the approved requirements.';
  if (verdict==='blocked') return 'Reviewer blocked approval. Check scope and evidence completeness before proposing further work.';
}

export function failureSummary({tests,verdict,finalTests}) {
  return failedCounts(finalTests,true) ?? failedReview(verdict) ?? failedCounts(tests,false);
}

export function checkFailure(counts,final=false) { observer.getStore()?.report(failedCounts(counts,final)); }
export function reviewFailure(verdict) { observer.getStore()?.report(failedReview(verdict)); }
