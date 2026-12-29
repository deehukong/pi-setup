import assert from 'node:assert/strict';
import {chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {digest} from '../../../workflows/gates.mjs';
import {runManagedRpc} from './managed-rpc.mjs';
import {inspect} from './status-check.mjs';

export const plan = {version:1, id:'example', tasks:[
  {id:'first', criterion:'FIXTURE:managed-first Create worker-write.txt.', dependsOn:[], files:['worker-write.txt']},
  {id:'second', criterion:'FIXTURE:managed-second Create z-second.txt.', dependsOn:['first'], files:['z-second.txt']}
]};
const manifest = JSON.stringify(plan,null,2)+'\n';
const report = 'milestones/example.report.json';

export function prepareMilestone(project) {
  mkdirSync(join(project,'milestones'));
  for (const [name,text] of [['milestones/example.json',manifest],['.gitignore',`/${report}\n`]]) {
    const file = join(project,name);
    writeFileSync(file,text,{flag:'wx'});
    chmodSync(file,0o644);
  }
}

// Each request creates a new, dedicated Pi process and persisted session.
export async function verifyMilestone({pi,extension,env,project,agent,provider,fingerprint,resume}) {
  const root = join(agent,'pi-setup','implementation',digest(project));
  const dir = join(root,`milestone-${digest(plan.id)}`);
  const start = fingerprint();
  const invoke = (task,approved,remaining,revision) => {
    const continuing = resume && task==='second';
    const entry = continuing && !approved ? join(import.meta.dirname,'planning-pages.ts') : extension;
    return runManagedRpc({pi,extension:entry,env,project,id:plan.id,task,approved,revision,resume:continuing,
      milestone:{plan,planDigest:digest(manifest),remaining}});
  };
  const local = {pi,extension,env,project,provider,fingerprint};
  const status = expected => inspect(local,'/pi-status milestone example',expected);
  const rejectResume = () => inspect(local,'/pi-resume example',/^Managed milestone blocked:/);
  if (resume) {
    await status(/^Managed status:.*not started/is);
    await rejectResume();
    await inspect(local,'/pi-resume example sensitive-fixture',/^Managed milestone blocked:.*usage/is);
  }
  // Planning can leave an empty private directory after releasing its claim.
  const existingRoot = existsSync(root);
  if (existingRoot) assert.deepEqual(readdirSync(root),[]);
  const declined = await invoke('first',false,2,start.revision);
  assert.match(declined.terminal,/Milestone approval required/);
  assert.equal(existsSync(root),existingRoot);
  if (existingRoot) assert.deepEqual(readdirSync(root),[]);
  assert(!existsSync(env.WORKFLOW_SMOKE_TEST_LOG));
  assert.deepEqual(fingerprint(),start);
  provider.verify('declined');

  const first = await invoke('first',true,2,start.revision);
  assert.match(first.terminal,/^Managed milestone paused: example\/first /,JSON.stringify(first));
  const stages = first.progress.join('\n');
  assert.match(stages,/Worker.*2 corrections remaining.*Reviewer.*Worker.*1 correction remaining.*Final check/s);
  assert.match(first.notices.join('\n'),/Reviewer requested changes/);
  assert.doesNotMatch(first.notices.join('\n'),/Recheck the first fixture/);
  const paused = fingerprint();
  assert.notEqual(paused.revision,start.revision);
  assert(!existsSync(join(root,'active')) && !existsSync(join(project,report)) && !existsSync(join(project,'z-second.txt')));
  assert.equal(readFileSync(env.WORKFLOW_SMOKE_TEST_LOG,'utf8'),'tested\n'.repeat(3));

  if (resume) {
    const notice = await status(/^Managed status:.*paused/is);
    assert.match(notice,/1\/2/);
    assert.match(notice,/1 correction/i);
    assert.match(notice,/\bresumable\b/i);
    const receipts = () => readdirSync(dir).sort().map(name=>digest(readFileSync(join(dir,name))));
    const before = receipts();
    const priorRequests = provider.requestCount;
    const declinedResume = await invoke('second',false,1,paused.revision);
    assert.equal(provider.requestCount,priorRequests);
    assert.match(declinedResume.terminal,/Milestone approval required/);
    assert.deepEqual(receipts(),before);
    assert(!existsSync(join(root,'active')));
    // Only the test harness introduces and then restores a synthetic drift.
    const path = join(project,'worker-write.txt');
    const previous = readFileSync(path);
    writeFileSync(path,'sensitive-fixture changed');
    await status(/^Managed status:.*(blocked|unavailable)/is);
    await rejectResume();
    writeFileSync(path,previous);
    assert.deepEqual(fingerprint(),paused);
    assert.equal(readFileSync(env.WORKFLOW_SMOKE_TEST_LOG,'utf8'),'tested\n'.repeat(3));
  }
  const second = await invoke('second',true,1,paused.revision);
  assert.match(second.terminal,/^Managed milestone approved: example\/second /,JSON.stringify(second));
  assert.match(second.progress.join('\n'),/Worker.*1 correction remaining/);
  const final = fingerprint();
  assert.equal(final.head,start.head);
  assert.equal(final.index,start.index);
  assert.notEqual(final.revision,paused.revision);
  assert.equal(readFileSync(env.WORKFLOW_SMOKE_TEST_LOG,'utf8'),'tested\n'.repeat(5));
  assert(!existsSync(join(root,'active')) && !existsSync(join(project,'reviewer-write.txt')) && !existsSync(join(agent,'trust.json')));
  const text = readFileSync(join(project,report),'utf8');
  const matrix = JSON.parse(text);
  assert.equal(matrix.tasks.first.revision,paused.revision);
  assert.equal(matrix.tasks.second.revision,final.revision);
  assert.equal(matrix.integrated.revision,final.revision);
  assert.equal(matrix.integrated.verdict,'approve');
  assert.equal(matrix.remainingCorrections,1);
  assert(!text.includes('FIXTURE:') && !text.includes(project));
  const events = readdirSync(dir).sort().map(name=>JSON.parse(readFileSync(join(dir,name))).event);
  assert.deepEqual(events.filter(e=>e.kind==='intent').map(e=>e.corrections),[0,1,1]);
  assert.equal(events.at(-1).reportDigest,digest(text));
  const children = events.flatMap(e=>e.children ?? []);
  assert.equal(children.length,6);
  assert.equal(new Set(children).size,6);
  if (resume) {
    await status(/^Managed status:.*\bapproved\b/is);
    await rejectResume();
    writeFileSync(join(project,report),text+' ');
    await status(/^Managed status:.*(blocked|unavailable)/is);
    writeFileSync(join(project,report),text);
    console.log('Verified redacted milestone status, pause-only resume, decline, drift and report tampering.');
  }
  const requests = provider.verify('milestone');
  assert(requests.every(({inventory})=>!inventory.some(tool=>tool.startsWith('subagent') || tool==='contact_supervisor')));
  assert.equal(requests.filter(request=>request.rejectedWrite).length,3);
  console.log('Verified decline, correction, restart, cumulative review, six distinct children, five tests and report digest.');
}
