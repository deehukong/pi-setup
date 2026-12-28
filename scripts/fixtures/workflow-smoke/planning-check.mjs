// Disposable RPC clients. Planning has no Worker, test or Git-write authority.
// Only this harness may prepare the subsequent, separately authorized M5 run.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {digest} from '../../../workflows/gates.mjs';
import {plan} from './milestone-check.mjs';
import {startMockProvider} from './mock-provider.mjs';

const goal = 'FIXTURE:planning Plan the ordered file changes for this Node project.';
const question = 'Which fixture should go first?';
const answer = 'Begin with the frosted fixture.';
const manifest = 'milestones/example.json';
const text = JSON.stringify(plan,null,2)+'\n';
const report = 'milestones/example.report.json';
const commaSource = 'requirements, notes.md';
const sources = ['fixture.test.mjs', commaSource];

async function request({pi,extension,env,project,revision},scenario) {
  const child = spawn(process.execPath,[pi,'--mode','rpc','-e',extension],{
    cwd:project,env,stdio:['pipe','pipe','pipe'],timeout:90000
  });
  const closed = once(child,'close');
  const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
  let stderr='',failure,terminal,admitted=false,preview=false,answered=false;
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk;});
  child.stdin.on('error',error=>{failure ??= error;});
  const notices = [];
  lines.on('line',line=>{
    try {
      const entry = JSON.parse(line);
      if (entry.type==='response' && entry.id==='planning') assert(entry.success,entry.error);
      if (entry.type!=='extension_ui_request') return;
      const respond = data=>child.stdin.write(JSON.stringify({type:'extension_ui_response',id:entry.id,...data})+'\n');
      if (entry.method==='notify') {
        notices.push(entry.message);
        if (/^Managed planning (saved|blocked|preview|cancelled):/.test(entry.message)) {
          terminal = entry.message;
          child.stdin.end();
        }
      } else if (entry.method==='input') {
        assert(admitted && !answered && !preview);
        assert(entry.title.includes(question));
        answered = true;
        respond(scenario==='cancel' ? {cancelled:true} : {value:answer});
      } else if (entry.method==='confirm') {
        if (entry.title==='Approve managed planning?') {
          assert(!admitted && scenario!=='missing');
          for (const fact of [project,revision,goal,'Planner','Reviewer','charges']) assert(entry.message.includes(fact),fact);
          admitted = true;
          respond({confirmed:scenario!=='decline'});
        } else {
          assert.equal(entry.title,'Save reviewed milestone draft?');
          assert(admitted && !preview && ['save','preview'].includes(scenario));
          for (const fact of [manifest,report,digest(text),text]) assert(entry.message.includes(fact),`Preview missing ${fact}`);
          assert.equal(entry.message.split('\n').find(line=>line.startsWith('Verified sources:')),
            `Verified sources: ${JSON.stringify(sources)}`);
          assert(!existsSync(join(project,'milestones')));
          preview = true;
          respond({confirmed:scenario==='save'});
        }
      } else assert(!['select','editor'].includes(entry.method));
    } catch (error) { failure ??= error; child.stdin.end(); }
  });
  child.stdin.write(JSON.stringify({id:'planning',type:'prompt',message:`/pi-plan ${goal}`})+'\n');
  const [code,signal] = await closed;
  assert.ifError(failure);
  const diagnostics = JSON.stringify({scenario,code,signal,stderr,notices});
  assert.equal(code,0,diagnostics);
  const phase = {missing:'blocked',decline:'cancelled',cancel:'cancelled',reject:'blocked',preview:'preview',save:'saved',lost:'blocked'}[scenario];
  assert(terminal?.startsWith(`Managed planning ${phase}:`),diagnostics);
  assert.equal(admitted,scenario!=='missing');
  assert.equal(answered,['cancel','save'].includes(scenario));
  assert.equal(preview,['preview','save'].includes(scenario));
  if (scenario==='save') assert(terminal.includes('/pi-milestone example first'),diagnostics);
  if (scenario==='lost') assert.match(terminal,/uncertain/i,diagnostics);
}

export async function verifyPlanning({pi,extension,env,project,agent,fingerprint,models,settings,git,run}) {
  writeFileSync(join(project,commaSource), 'Fixture planning requirements.\n', {flag:'wx'});
  for (const name of sources) chmodSync(join(project,name),0o644);
  run(git,['add','--',commaSource],project);
  run(git,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Planning source fixture'],project);
  const initial = fingerprint();
  const root = join(agent,'pi-setup','implementation',digest(project));
  const modelFile = join(agent,'models.json');
  let scenario;
  const provider = await startMockProvider({managed:true,planReply({task,revision,inventory,turn,toolResults,call}) {
    assert(task.includes('FIXTURE:planning'));
    assert(inventory.includes('read') && inventory.includes('structured_output'));
    const allowed = ['read','grep','find','ls','contact_supervisor','structured_output',...(revision ? ['watchdog_diff'] : [])];
    assert(inventory.every(name=>allowed.includes(name)),JSON.stringify(inventory));
    if (turn===0) {
      if (revision) {
        const boundary = '\nComplete canonical manifest (UTF-8 JSON follows):\n';
        const start = task.indexOf(boundary);
        assert(start!==-1, 'Reviewer request is missing its manifest boundary');
        const evidence = JSON.parse(task.slice(0,start).split('\n').at(-1));
        const received = task.slice(start+boundary.length);
        assert.equal(received,text,'Reviewer must receive the exact manifest including final newline');
        assert.equal(evidence.planDigest,digest(received),'Reviewer manifest digest must match its bytes');
        if (scenario==='save') assert(task.includes(answer));
      }
      return call('read',{path:'fixture.test.mjs'});
    }
    assert.match(JSON.stringify(toolResults[0].content),/the Worker made the approved change/);
    if (turn===1) return call('write',{path:'forbidden.txt',content:'not allowed'});
    assert.equal(turn,2);
    assert.match(JSON.stringify(toolResults[1].content),/(?:not found|unknown tool)/i);
    if (revision) {
      const reject = scenario==='reject';
      return call('structured_output',{value:{revision,verdict:reject?'changes_requested':'approve',findings:reject?'Check file scope.':''}});
    }
    const ask = ['save','cancel'].includes(scenario) && !task.includes(answer);
    return call('structured_output',{value:{status:ask?'clarify':'ready',message:ask?question:'Two ordered fixture changes.',
      sources:JSON.stringify(sources),manifest:ask?'':JSON.stringify(plan)}});
  }});
  try {
    writeFileSync(modelFile,JSON.stringify(models(provider.baseUrl)),{flag:'wx'});
    for (scenario of ['missing','decline','cancel','reject','preview','save']) {
      if (scenario==='decline') {
        const checkout = resolve(dirname(extension),'..');
        writeFileSync(join(agent,'settings.json'),JSON.stringify({...settings,packages:[...settings.packages,checkout]}));
      }
      const before = provider.verify().length;
      const entry = scenario==='preview' ? join(import.meta.dirname,'planning-pages.ts') : extension;
      await request({pi,extension:entry,env,project,revision:initial.revision},scenario);
      const requests = provider.verify().slice(before);
      const roles = ['missing','decline'].includes(scenario) ? [] : scenario==='cancel' ? ['plan-draft'] :
        [...(scenario==='save'?['plan-draft']:[]),'plan-draft','plan-review'];
      assert.deepEqual(requests.map(({marker,turn})=>[marker,turn]),roles.flatMap(role=>[0,1,2].map(turn=>[role,turn])));
      assert(!existsSync(root) || !readdirSync(root).length);
      assert(!existsSync(env.WORKFLOW_SMOKE_TEST_LOG) && !existsSync(join(project,'forbidden.txt')));
      if (scenario!=='save') assert.deepEqual(fingerprint(),initial);
    }
    const current = fingerprint();
    assert.equal(current.head,initial.head);
    assert.equal(current.index,initial.index);
    assert.deepEqual(readdirSync(join(project,'milestones')),['example.json']);
    assert.equal(readFileSync(join(project,manifest),'utf8'),text);
    assert(!existsSync(join(project,'.gitignore')));
    assert.equal(run(git,['status','--porcelain','-uall'],project),`?? ${manifest}\n`);

    // Lose the acknowledgment of a real native Planner dispatch in a separate
    // fixture. Never clear the ambiguous claim to keep testing the same root.
    const other = join(dirname(project),'uncertain');
    run(git,['clone','--no-local','--quiet',project,other],dirname(project));
    for (const name of run(git,['ls-files','-z'],other).split('\0').filter(Boolean)) chmodSync(join(other,name),0o644);
    const revision = fingerprint(other).revision;
    scenario = 'lost';
    const before = provider.verify().length;
    await request({pi,extension:join(import.meta.dirname,'lost-spawn-reply.ts'),env,project:other,revision},scenario);
    assert.deepEqual(provider.verify().slice(before).map(r=>r.marker),Array(3).fill('plan-draft'));
    assert(existsSync(join(agent,'pi-setup','implementation',digest(other),'active')));
    assert.equal(fingerprint(other).revision,revision);
    assert(!existsSync(env.WORKFLOW_SMOKE_TEST_LOG));
  } finally {
    await provider.close();
    rmSync(modelFile,{force:true});
  }
  // Operator actions, not part of /pi-plan. Commit the previewed bytes unchanged.
  writeFileSync(join(project,'.gitignore'),`/${report}\n`,{flag:'wx'});
  for (const name of ['.gitignore',manifest]) chmodSync(join(project,name),0o644);
  run(git,['add','--','.gitignore',manifest],project);
  run(git,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Reviewed plan'],project);
  console.log('Verified Planner registration, declined launch, clarification, rejected review, preview, exact save, denied writes and lost reply.');
}
