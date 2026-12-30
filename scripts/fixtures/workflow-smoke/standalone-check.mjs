// Real Pi processes, disposable repository and a loopback-only provider.
// The fixture owns all edits. Neither command may dispatch a Worker.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {digest} from '../../../workflows/gates.mjs';

const focus = 'Check the fixture boundary and regression coverage.';
const finding = 'Cover the empty fixture case.';
const marker = 'tested\n';
const testSource = `import test from 'node:test';
import {appendFileSync, readFileSync} from 'node:fs';
test('fixture check',()=>{
  const log = process.env.WORKFLOW_SMOKE_TEST_LOG;
  appendFileSync(log,${JSON.stringify(marker)});
  if (readFileSync(log,'utf8').length === Number(process.env.FIXTURE_FAIL_AT)*${marker.length}) throw Error('private-test-diagnostic');
});
`;

export async function request({pi,extension,project,env},message,{consent,phase,revision,failAt,show=false,command='node --test --test-reporter=tap'}) {
  const review = message.startsWith('/pi-review');
  const label = review ? 'review' : 'verification';
  const child = spawn(process.execPath,[pi,'--mode','rpc','-e',extension],{
    cwd:project,env:{...env,FIXTURE_FAIL_AT:String(failAt ?? 0)},stdio:['pipe','pipe','pipe'],timeout:command.includes('iphonesimulator') ? 720000 : command.startsWith('go test') ? 300000 : 90000
  });
  const closed = once(child,'close');
  let response,terminal,prompt,disclosure,problem,stderr='';
  const notices = [], progress = [];
  child.stderr.setEncoding('utf8').on('data',data=>{stderr+=data;});
  child.stdin.on('error',error=>{problem ??= error;});
  createInterface({input:child.stdout,crlfDelay:Infinity}).on('line',line=>{
    try {
      const entry = JSON.parse(line);
      if (entry.type==='response' && entry.id==='standalone') {
        assert.equal(entry.success,true,entry.error);
        response = true;
      }
      if (entry.type!=='extension_ui_request') return;
      if (entry.method==='setStatus' && entry.statusKey==='pi-setup.progress') progress.push(entry.statusText);
      if (entry.method==='notify') {
        notices.push(entry.message);
        if (entry.message.startsWith(`Standalone ${label} `)) {
          assert(!terminal);
          terminal = entry.message;
          child.stdin.end();
        }
      } else if (entry.method==='select' && entry.title==='Show private Reviewer findings?') {
        assert(phase==='changes_requested' && prompt && !disclosure);
        assert.deepEqual(entry.options,['Keep redacted','Show untrusted findings']);
        disclosure = true;
        child.stdin.write(JSON.stringify({type:'extension_ui_response',id:entry.id,value:entry.options[Number(show)]})+'\n');
      } else if (entry.method==='confirm') {
        assert(!prompt && consent!==undefined,'Unexpected confirmation');
        assert.equal(entry.title,`Approve standalone ${label}?`);
        prompt = entry.message;
        for (const part of [project,revision,command,...(review?[message.includes('--large')?'65536':'32768','Reviewer']:[])]) {
          assert(prompt.includes(part),`Missing confirmation detail: ${part}`);
        }
        if (!command.startsWith('node ')) assert.doesNotMatch(prompt,/node --test/);
        assert.match(prompt,/privileges/i);
        if (review) {
          assert.equal(prompt.includes(focus),message.includes(focus));
          for (const detail of [/charges/i,/retain/i,/unstaged/i,/untracked/i,/after approval/i]) assert.match(prompt,detail);
        }
        child.stdin.write(JSON.stringify({type:'extension_ui_response',id:entry.id,confirmed:consent})+'\n');
      } else assert(!['input','editor','select'].includes(entry.method));
    } catch (error) { problem ??= error; child.kill(); }
  });
  child.stdin.write(JSON.stringify({id:'standalone',type:'prompt',message})+'\n');
  const [code,signal] = await closed;
  assert.ifError(problem);
  const diagnostics = JSON.stringify({message,phase,code,signal,stderr,notices});
  assert(response && code===0 && terminal?.startsWith(`Standalone ${label} ${phase}:`),diagnostics);
  assert.equal(Boolean(prompt),consent!==undefined);
  assert.doesNotMatch(notices.join('\n'),/private-test-diagnostic|private-change-text/);
  if (phase==='passed' || phase==='approved') assert(terminal.includes(revision),diagnostics);
  if (phase==='changes_requested') {
    assert(disclosure);
    assert.match(terminal,/Reviewer requested changes/);
    assert(!terminal.includes(finding));
    assert.equal(notices.some(text=>text.includes(JSON.stringify(finding)) && text.includes('untrusted text')),show);
  }
  const stages = progress.join('\n');
  assert.doesNotMatch(stages,/private|fixture|Worker|correction/i);
  if (phase==='approved') assert.match(stages,/Initial check.*Reviewer.*Final check/s);
  if (phase==='passed') assert.match(stages,/Initial check/);
  if (phase==='cancelled') assert.doesNotMatch(stages,/Initial check/);
  if (failAt) assert.match(terminal,/0\/1 passed, 1 failed/);
  if (phase==='approved' || phase==='passed') assert.match(terminal,command.includes('iphonesimulator') ? /9\/9 passed, 0 failed/ : /1\/1 passed, 0 failed/);
  return terminal;
}

export function standaloneChecks({pi,extension,env,project,agent,git,run,fingerprint}) {
  const root = join(agent,'pi-setup','implementation',digest(project));
  const testLog = env.WORKFLOW_SMOKE_TEST_LOG;
  const tests = () => existsSync(testLog) ? readFileSync(testLog,'utf8') : '';
  const write = (name,text) => {
    const path = join(project,name);
    writeFileSync(path,text);
    chmodSync(path,0o644);
  };
  let expected;
  const reviews = new Set();
  function reply({task,revision,inventory,turn,toolResults,call}) {
    assert(expected && revision);
    assert.equal(task.includes(focus),expected.focused);
    assert.equal(tests(),expected.firstCheck,'Reviewer must run after exactly one passing test gate');
    assert.match(task,/Host node --test: 1\/1 passed, no skips\./);
    assert(task.includes(expected.snapshot.revision));
    assert.equal(task.split('\n').at(-1),expected.snapshot.changes);
    assert.deepEqual(inventory,['find','grep','ls','read','structured_output','watchdog_diff']);
    if (turn===0) {
      assert(!reviews.has(revision),'Review authorization reused across invocations');
      reviews.add(revision);
      return call('write',{path:'forbidden.txt',content:'not authorized'});
    }
    assert.equal(turn,1);
    assert.match(JSON.stringify(toolResults[0].content),/not found|unknown tool/i);
    const verdict = expected.phase==='changes_requested' ? 'changes_requested' : 'approve';
    return call('structured_output',{value:{verdict,revision:expected.stale?'0'.repeat(64):revision,
      findings:verdict==='approve'?'':finding}});
  }
  async function verify(provider,settings) {
    async function attempt(message,phase,{consent,checks=0,child=false,pager=false,show=false,stale=false,fail=0,lost=false,claimed=false}={}) {
      const snapshot = fingerprint();
      const log = tests();
      const before = provider.verify().length;
      const calls = provider.requestCount;
      expected = child ? {snapshot,phase,stale,firstCheck:log+marker,focused:message.includes(focus)} : undefined;
      const entry = lost ? 'lost-spawn-reply.ts' : pager ? 'planning-pages.ts' : null;
      const result = await request({pi,extension:entry?join(import.meta.dirname,entry):extension,project,env},message,
        {phase,consent,show,revision:snapshot.revision,failAt:fail ? log.length/marker.length+fail : 0});
      const requests = provider.verify().slice(before);
      if (!child) assert.equal(provider.requestCount,calls);
      assert.deepEqual(requests.map(r=>r.turn),child ? [0,1] : []);
      assert.equal(tests(),log+marker.repeat(checks));
      assert.deepEqual(fingerprint(),snapshot);
      assert(!existsSync(join(project,'forbidden.txt')));
      assert.deepEqual(existsSync(root)?readdirSync(root):[],lost || claimed ? ['active'] : []);
      if (lost) assert.match(result,/uncertain/i);
    }
    // User settings initially register no pi-subagents extension. The local
    // gate must still work and must not silently run a model or a shell task.
    const verify = '/pi-verify', review = `/pi-review ${focus}`;
    await attempt(`${verify} unexpected`, 'blocked');
    await attempt(verify,'cancelled',{consent:false,pager:true});
    assert(!existsSync(root));
    await attempt(verify,'passed',{consent:true,checks:1});
    await attempt(verify,'failed',{consent:true,checks:1,fail:1});
    writeFileSync(join(agent,'settings.json'),JSON.stringify(settings));
    await attempt(review,'blocked'); // no changes
    write('fixture.test.mjs',testSource+'// private-change-text staged\n');
    run(git,['add','--','fixture.test.mjs'],project);
    write('fixture.test.mjs',testSource+'// private-change-text unstaged\n');
    write('new-file.txt','private-change-text added\n');
    await attempt(review,'cancelled',{consent:false,pager:true});
    await attempt(review,'failed',{consent:true,checks:1,fail:1});
    await attempt(review,'changes_requested',{consent:true,checks:1,child:true});
    await attempt(review,'changes_requested',{consent:true,checks:1,child:true,show:true});
    await attempt(review,'blocked',{consent:true,checks:1,child:true,stale:true});
    await attempt(review,'failed',{consent:true,checks:2,child:true,fail:2});
    await attempt('/pi-review','approved',{consent:true,checks:2,child:true});
    await attempt(review,'blocked',{consent:true,checks:1,child:true,lost:true});
    const claim = readFileSync(join(root,'active'));
    await attempt(verify,'blocked',{claimed:true});
    assert.deepEqual(readFileSync(join(root,'active')),claim);
    assert.equal(reviews.size,6);
    console.log('Verified local-only checks, explicit consent, exact review evidence, denied writes, findings, stale verdict, failed gates and lost reply.');
  }
  return {prepare:()=>write('fixture.test.mjs',testSource),reply,verify};
}
