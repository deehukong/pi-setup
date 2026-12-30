// Supervisor policy for a single authorization. Pi owns the session and
// pi-subagents owns every child. No chat turn is an execution checkpoint.
import {randomUUID} from 'node:crypto';
import {AuditError,auditWorkspace,printable} from './audit-workspace.mjs';
import {CheckInterruptedError,digest,verificationProfile} from './gates.mjs';
import {ChildNotDispatchedError,UncertainChildEvidenceError,implementationAttempt,implementationProjectClaimed} from './implementation.mjs';
import {dispatchContinuousChild} from './milestone.mjs';
import {GoalError,applyEdits,auditSpec,checkScope,editSpec,goalBrief,goalPlanSpec,prepareEdits,readAudit,readPlan,requireGoal} from './goal-contracts.mjs';
import {approvedAttempt,authorization,goalLimits,goalStore,requested,terminal} from './goal-state.mjs';

const json = JSON.stringify;
const hash = value=>digest(json(value));
// IDs, property order, milestone labels and later queue entries do not
// change the action the next Worker would actually be asked to take.
const strategy = task=>hash([task.criterion.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase(),[...task.files].sort()]);
function newGoal({objective,limits},workspace,initial,previous) {
  requireGoal(printable(objective,4000),'invalid_objective');
  requireGoal(initial.changes==='[]','clean_checkout_required');
  const {head,headRef,index,indexFlags,revision} = initial;
  return {version:1,id:randomUUID(),previous,objective,limits:goalLimits(limits),cwdId:workspace.cwdId,
    baseline:{head,headRef,index,indexFlags,revision},revision,changes:[],plans:[],pending:[],completed:[],milestones:[],
    attempts:[],audits:[],children:[],failures:[],iterations:0,tokens:0,corrections:0,consecutive:0,stalls:0,next:'plan',feedback:''};
}

export async function executeGoal(options) {
  const {cwd,signal,confirm,launch,action='start',now=Date.now} = options;
  const workspace = auditWorkspace(options);
  requireGoal(!implementationProjectClaimed(workspace.root),'project_claimed');
  const store = goalStore(workspace.root);
  const prior = store.prior, resume = action==='resume';
  requireGoal(resume ? prior?.phase==='paused' && prior.authorized && prior.cwdId===workspace.cwdId :
    action==='start' && (!prior || terminal(prior.phase)),resume?'not_resumable':'unfinished_goal');
  const initial = workspace.observe(resume ? {...prior.baseline,revision:prior.revision} : undefined);
  const s = resume ? structuredClone(prior) : newGoal(options,workspace,initial,prior?.id);
  if (resume) checkScope(cwd,s.scope,initial);
  // Goal v1 authorizes only the original Node gate and count-only receipts.
  const gate = verificationProfile(cwd,'node');
  const ask = kind=>confirm(kind,structuredClone(s));
  if (await ask(resume?'resume':'planning')!==true) return {phase:'cancelled'};
  const claim = workspace.take();
  let stopping=false;
  try {
    store.verify(claim);
    workspace.observe(initial);
    if (resume) {
      // A malformed or changing control must not spend the pause. A stop
      // published later is still visible under the same goal ID at admission.
      stopping=requested(workspace.root,s)==='stop';
      store.consumePause(claim);
    }
  } catch (error) { workspace.release(); throw error; }
  if (stopping) {
    Object.assign(s,{phase:'stopped',stage:'stopped',reason:'operator_stop',updated:now()});
    store.save(claim,s);
    workspace.release();
    return s;
  }
  s.started ??= now();
  Object.assign(s,{run:claim.token,phase:'running',reason:null});
  const ids = s.children.map(c=>c.id);
  const save = stage=>{
    if (stage) s.stage=stage;
    s.updated=now();
    store.save(claim,s);
  };
  const stable = (expected=s.revision)=>{
    store.verify(claim);
    const tree = workspace.observe({...s.baseline,revision:expected});
    if (s.scope) checkScope(cwd,s.scope,tree);
    return tree;
  };
  const end = (phase,reason=null,retain=false)=>{
    s.phase=phase;
    s.reason=reason;
    save(retain ? s.stage : phase);
    if (!retain) workspace.release();
    return s;
  };
  function admission() {
    requireGoal(requested(workspace.root,s)!=='stop','operator_stop');
    const elapsed = now()-s.started;
    requireGoal(elapsed>=0 && elapsed<s.limits.seconds*1000,'time_limit');
    requireGoal(s.tokens<s.limits.tokens,'token_limit');
  }
  async function run(spec) {
    admission();
    save(spec.agent);
    const verify = ()=>{ stable(); admission(); };
    const {output,child} = await dispatchContinuousChild(launch,spec,ids,verify);
    const tokens = Object.getOwnPropertyDescriptor(child,'reportedTokens')?.value;
    requireGoal(Number.isSafeInteger(tokens) && tokens>0 && Number.isSafeInteger(s.tokens+tokens),'usage_unavailable');
    s.tokens+=tokens;
    s.children.push({id:child.runId,agent:spec.agent,key:spec.key,tokens,iteration:s.iterations});
    save('settled');
    stable();
    return {output,id:child.runId};
  }
  function missing(kind,feedback,replan) {
    const previous = s.consecutive ? s.failures.at(-1) : undefined;
    s.consecutive++;
    // A genuinely different partial patch can still fail tests; consecutive
    // failures and absence of progress are deliberately separate limits.
    s.stalls = replan || previous?.revision===s.revision || previous?.kind===kind ? s.stalls+1 : 0;
    s.failures.push({iteration:s.iterations,kind,revision:s.revision,feedback});
    s.feedback=feedback;
    s.correcting=true;
    // Repeated failures on the same strategy must not keep dispatching it.
    s.next = replan || (s.consecutive>1 && previous?.kind===kind) ? 'plan' : 'work';
  }
  async function plan() {
    const {output,id} = await run(goalPlanSpec(s));
    const p = readPlan(output.plan,s,cwd,stable());
    if (p.blocked) {
      s.feedback=p.blocked;
      throw new GoalError('planner_blocked');
    }
    if (s.pending.length && strategy(p.tasks[0])===strategy(s.pending[0])) {
      missing('repeated_strategy','Propose a different strategy. '+s.feedback,true);
      return;
    }
    s.plans.push({child:id,revision:s.revision,...p});
    // Draining the live queue must not remove tasks from plan history.
    s.pending=[...p.tasks];
    s.next='work';
    if (!s.authorized) {
      s.scope=p.scope;
      s.criteria=p.criteria;
      admission();
      save('authorization');
      if (await ask('execution')!==true) throw new GoalError('cancelled');
      stable();
      s.authorized=authorization(s);
    }
  }
  async function work() {
    const task=s.pending[0], before=stable();
    if (s.correcting) {
      requireGoal(s.corrections<s.limits.corrections,'correction_limit');
      s.corrections++;
    }
    const receipt = {task,iteration:s.iterations,correction:!!s.correcting,start:s.revision};
    s.attempts.push(receipt);
    const brief = goalBrief(s);
    const result = await implementationAttempt({gate,signal,attempt:s.iterations,remaining:s.limits.corrections-s.corrections,
      brief,feedback:s.feedback,stable,
      reviewBrief:brief+'\nReview all completed tasks and the current task cumulatively; do not require future tasks yet. Check previous findings. Approve only with empty findings. Otherwise explicitly request changes or block.',
      bindReview:evidence=>receipt.binding=hash([s.id,s.run,s.iterations,brief,evidence]),
      save:(stage,facts)=>{
        Object.assign(receipt,facts);
        save(stage);
        if (stage==='tests' || stage==='final') { stable(); admission(); }
      },
      run:async child=>{
        if (child.agent==='reviewer') {
          const {output,id}=await run(child);
          receipt.reviewer=id;
          receipt.findings=output.findings;
          requireGoal(output.verdict!=='approve' || output.findings==='','unresolved_findings');
          return output;
        }
        const {output,id}=await run(editSpec(child));
        receipt.worker=id;
        requireGoal(['completed','blocked'].includes(output.status),'invalid_worker');
        if (output.status==='blocked') return output;
        let files;
        try { files=prepareEdits(output.edits,cwd,task,before); }
        catch (error) {
          if (error instanceof GoalError && error.message==='edit_mismatch') files=new Map();
          else throw error;
        }
        if (!files.size) return {status:'blocked'};
        admission();
        stable();
        save('applying');
        applyEdits(files,cwd,before,()=>store.verify(claim));
        const after=workspace.observe({...s.baseline,revision:null});
        checkScope(cwd,s.scope,after);
        const paths = new Set([...before.files.keys(),...after.files.keys()]);
        for (const path of paths) {
          const file=files.get(path);
          const actual=after.files.get(path)?.working;
          requireGoal(file ? actual?.endsWith(':'+digest(file.next)) : actual===before.files.get(path)?.working,'out_of_scope');
        }
        s.changes=JSON.parse(after.changes).map(row=>row.path);
        requireGoal(s.changes.length && after.revision!==s.revision,'no_effective_change');
        s.revision=after.revision;
        return output;
      }});
    stable();
    if (result.approved) {
      requireGoal(approvedAttempt(receipt) && receipt.revision===s.revision,'missing_evidence');
      s.completed.push(receipt);
      s.pending.shift();
      if (s.pending[0]?.milestone!==task.milestone) s.milestones.push(task.milestone);
      s.consecutive=s.stalls=0;
      s.feedback='';
      s.correcting=false;
      s.next=s.pending.length?'work':'audit';
    } else if (result.feedback) {
      missing(receipt.verdict==='changes_requested'?'review_rejected':'tests_failed',result.feedback,false);
    } else if (result.reason==='worker_not_completed') {
      missing('no_progress','Worker blocked or proposed no applicable edits. Reinspect dependencies and replan within scope.',true);
    } else throw new GoalError(result.reason ?? 'unverified');
  }
  async function audit() {
    const tree=stable();
    requireGoal(!s.pending.length && s.completed.at(-1)?.revision===s.revision && s.completed.every(approvedAttempt),'missing_evidence');
    const {child,revision}=auditSpec(s,tree);
    const specs=[child];
    if (s.limits.parallelism===2 && s.criteria.length>1) {
      specs.push({...child,key:child.key+'-second',task:'Independently challenge coverage and look especially for regressions. '+child.task});
    }
    // Never release while a sibling could still be executing. Both opinions
    // must be supported and positive; neither overrides a blocker.
    const results=await Promise.allSettled(specs.map(run));
    const errors=results.filter(r=>r.status==='rejected').map(r=>r.reason);
    if (errors.length) throw errors.find(e=>e instanceof UncertainChildEvidenceError) ?? errors[0];
    const audits=results.map(({value:{id,output}})=>({child:id,binding:revision,revision:s.revision,
      ...readAudit(output,revision,s,cwd,tree)}));
    audits.sort((a,b)=>ids.indexOf(a.child)-ids.indexOf(b.child));
    s.audits.push(...audits);
    stable();
    if (audits.some(a=>a.verdict==='blocked')) throw new GoalError('unverified');
    if (audits.some(a=>a.verdict==='replan')) {
      missing('acceptance_gap',`Resolve these audit findings: ${json(audits.flatMap(a=>a.findings))}`,true);
    } else s.next='complete';
  }
  try {
    save('admitted');
    for (;;) {
      stable();
      const control=requested(workspace.root,s);
      if (control==='stop') return end('stopped','operator_stop');
      if (s.next==='complete') return end('completed');
      admission();
      requireGoal(s.iterations<s.limits.iterations,'iteration_limit');
      requireGoal(s.consecutive<s.limits.failures,'failure_limit');
      requireGoal(s.stalls<s.limits.stalls,'no_progress');
      requireGoal(!s.correcting || s.corrections<s.limits.corrections,'correction_limit');
      if (control==='pause' && s.authorized) return end('paused','operator_pause');
      s.iterations++;
      save(s.next);
      if (s.next==='plan') await plan();
      else if (s.next==='work') await work();
      else if (s.next==='audit') await audit();
      else throw new GoalError('invalid_checkpoint');
    }
  } catch (error) {
    const uncertain=error instanceof UncertainChildEvidenceError;
    const interrupted=signal?.aborted || error instanceof CheckInterruptedError;
    const reason=uncertain?'child_evidence_uncertain':interrupted?'interrupted':error instanceof ChildNotDispatchedError?'child_not_dispatched':
      error instanceof GoalError?error.message:error instanceof AuditError?error.reason:'invalid_evidence_or_drift';
    const phase=reason==='cancelled'?'cancelled':reason==='operator_stop'?'stopped':reason.endsWith('_limit')?'exhausted':'blocked';
    return end(phase,reason,uncertain || interrupted || s.stage==='applying');
  }
}
