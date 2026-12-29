// A real audit and a separately selected revision in the same persisted RPC
// session. Only synthetic projects, prompts and model messages are used here.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {digest} from '../../../workflows/gates.mjs';

const path = 'fixture.test.mjs';
const quote = 'const two = 3; // private-source-witness';
const other = 'const ten = 11;';
const source = `${quote}\n${other}\nimport test from 'node:test';
import {appendFileSync} from 'node:fs';
test('fixture',()=>appendFileSync(process.env.WORKFLOW_SMOKE_TEST_LOG,'tested\\n'));
`;
const findings = [
  {path,line:1,quote,problem:'The two constant is wrong.',fix:'Set two to 2.',files:[path]},
  {path,line:2,quote:other,problem:'Unselected ten mismatch.',fix:'Set ten to 10.',files:[path,'other.test.mjs']}
];
const assumption = 'Unverified conjecture about the CLI.';
const focus = 'Look for mismatches in the fixture.';
const audit = `/pi-audit ${focus}`;
const readTools = ['find','grep','ls','read','structured_output','watchdog_diff'];

// Do not resolve a command from a provider response or a wake notice. Wait for
// both its own RPC reply and its terminal notification before the next prompt.
async function session({pi,extension,project,env},body) {
  const child = spawn(process.execPath,[pi,'--mode','rpc','-e',extension],{
    cwd:project,env,stdio:['pipe','pipe','pipe'],timeout:120000
  });
  const closed = once(child,'close');
  const lines = createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
  let stderr = '',sequence = 0;
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk;});
  const send = data=>child.stdin.write(JSON.stringify(data)+'\n');
  async function command(message,phase,consent) {
    const id = `audit-${++sequence}`;
    const auditing = message.startsWith('/pi-audit');
    const label = auditing ? 'Project audit' : 'Selected revisions';
    send({id,type:'prompt',message});
    let response,terminal,prompt;
    const progress = [];
    while (!response || !terminal) {
      const line = await lines.next();
      assert(!line.done,`Unexpected RPC exit during ${message}: ${stderr}`);
      const entry = JSON.parse(line.value);
      if (entry.type==='response' && entry.id===id) {
        assert.equal(entry.success,true,entry.error);
        response = true;
      }
      if (entry.type!=='extension_ui_request') continue;
      if (entry.method==='setStatus' && entry.statusKey==='pi-setup.progress') progress.push(entry.statusText);
      if (entry.method==='notify') {
        assert(!entry.message.includes('private-source-witness'));
        if (entry.message.startsWith(`${label} `)) terminal = entry.message;
      } else if (entry.method==='confirm') {
        assert(!prompt && consent!==undefined,'Unexpected permission request');
        assert.equal(entry.title,auditing ? 'Approve project audit?' : 'Approve selected revisions?');
        prompt = entry.message;
        for (const value of [project,'Reviewer','charges','retain',...(auditing ? [focus,'No Worker'] :
          ['Worker','32768','node --test --test-reporter=tap','privileges',path,findings[0].problem,findings[0].fix,'2 corrections'])]) {
          assert(prompt.includes(value),`Missing permission detail: ${value}`);
        }
        assert.match(prompt,/[a-f0-9]{64}/);
        if (!auditing) {
          assert(prompt.includes(message.split(' ')[1]));
          assert.doesNotMatch(prompt,/private-source-witness|Unverified conjecture|Unselected ten|other\.test/);
        }
        send({type:'extension_ui_response',id:entry.id,confirmed:consent});
      } else assert(!['input','select','editor'].includes(entry.method));
    }
    assert(terminal.startsWith(`${label} ${phase}:`),terminal);
    assert.equal(Boolean(prompt),consent!==undefined);
    if (phase==='audited' && extension.endsWith('planning-pages.ts')) assert.match(progress.join('\n'),/Reviewer.*Viewing audit findings/s);
    return terminal;
  }
  try {
    await body(command);
    child.stdin.end();
    const [code] = await closed;
    assert.equal(code,0,stderr);
  } finally {
    if (child.exitCode===null && !child.signalCode) child.kill();
    await closed;
  }
}

export function auditChecks({pi,extension,project,agent,env,fingerprint}) {
  const ctx = {pi,extension,project,env};
  const root = join(agent,'pi-setup','implementation',digest(project));
  const target = join(project,path);
  const prepare = ()=>{writeFileSync(target,source); chmodSync(target,0o644);};
  const tests = ()=>existsSync(env.WORKFLOW_SMOKE_TEST_LOG) ? readFileSync(env.WORKFLOW_SMOKE_TEST_LOG,'utf8') : '';
  const stages = [],bindings = new Set();
  let reject = false,attempt = 0;
  function reply({task,revision,inventory,turn,toolResults,call}) {
    const auditBinding = /Audit revision ([a-f0-9]{64})\./.exec(task)?.[1];
    const stage = auditBinding ? 'audit' : task.includes('Implement the requested change') ? 'worker' :
      task.includes('Host node --test:') ? 'review' : 'verify';
    assert.deepEqual(inventory,stage==='worker' ? ['bash','edit','find','grep','ls','read','structured_output','write'] : readTools);
    if (turn===0) {
      stages.push(stage);
      if (stage==='audit' || stage==='verify') {
        assert.match(auditBinding ?? revision,/^[a-f0-9]{64}$/);
        assert(!bindings.has(auditBinding ?? revision));
        bindings.add(auditBinding ?? revision);
        if (stage==='audit') assert(task.includes(focus));
        else for (const f of findings) assert(task.includes(f.problem) && task.includes(f.quote));
      } else {
        assert(task.includes(findings[0].problem) && task.includes(findings[0].fix));
        assert(!task.includes(focus) && !task.includes(assumption) && !task.includes(findings[1].problem));
        if (stage==='worker') {
          if (++attempt===2) assert(task.includes('Add an assertion for two.'));
          assert.equal(tests(),'tested\n'.repeat(attempt-1));
          return call('write',{path,content:source.replace('two = 3','two = 2')+
            (attempt===2 ? `if (two!==2) throw Error('bad constant');\n` : '')});
        }
        assert.equal(tests(),'tested\n'.repeat(attempt));
        const snapshot = fingerprint();
        assert.match(revision,/^[a-f0-9]{64}$/);
        assert(!bindings.has(revision) && revision!==snapshot.revision);
        assert(task.includes(`Host node --test: 1/1 passed, no skips. Review revision ${revision}. `+
          `Actual Git workspace revision: ${snapshot.revision}. This value is informational only.\n`+
          `Set the structured_output revision field to exactly the review binding ${revision}, not the actual Git workspace revision.\n`),
        'The actual Reviewer prompt must distinguish the required review binding from the informational workspace revision');
        bindings.add(revision);
        assert.equal(task.split('\n').at(-1),snapshot.changes);
      }
      return call('write',{path:'forbidden.txt',content:'not authorized'});
    }
    assert.equal(turn,1);
    if (stage!=='worker') assert.match(JSON.stringify(toolResults[0].content),/not found|unknown tool/i);
    const value = stage==='audit' ? {status:'complete',revision:auditBinding,findings:JSON.stringify(findings),assumptions:JSON.stringify([assumption])} :
      stage==='worker' ? {status:'completed'} : stage==='review' && attempt===1 ?
        {revision,verdict:'changes_requested',findings:'Add an assertion for two.'} :
        {revision:reject?'0'.repeat(64):revision,verdict:'approve',findings:''};
    return call('structured_output',{value});
  }
  async function verify(provider) {
    const initial = fingerprint();
    let id,taskId;
    const run = async (options,body)=>{
      try { await session(options,body); } finally { provider.verify(); }
    };
    await run(ctx,async command=>{
      await command(audit,'cancelled',false);
      assert.equal(provider.requestCount,0);
      assert(!existsSync(root));
      reject = true;
      await command(audit,'blocked',true);
      reject = false;
      const report = await command(audit,'audited',true);
      id = /^Project audit audited: ([a-f0-9]{16})\b/.exec(report)?.[1];
      assert(id && report.includes(assumption) && report.includes('not selectable'));
      for (const f of findings) assert(report.includes(JSON.stringify(f.problem)));
      const revise = `/pi-revise ${id} 1`;
      await command(`/pi-revise ${id} 3`,'blocked');
      await command(`${revise},1`,'blocked');
      await command(revise,'cancelled',false);
      assert.deepEqual(stages,['audit','verify','audit','verify']);
      assert.deepEqual(fingerprint(),initial);
      assert.deepEqual(readdirSync(root),[]);
      assert.equal(tests(),'');
      const outcome = await command(revise,'approved',true);
      taskId = /Task ID: ([a-z0-9_-]+)/.exec(outcome)?.[1];
      assert(taskId && outcome.includes('Attempt: 2') && outcome.includes(fingerprint().revision));
      assert.deepEqual(stages.slice(4),['worker','review','worker','review']);
    });
    const log = join(root,digest(taskId)+'.json');
    const bytes = readFileSync(log,'utf8');
    const journal = JSON.parse(bytes);
    assert.equal(journal.phase,'approved');
    assert.equal(journal.attempt,2);
    assert.equal(new Set(journal.children).size,4);
    assert.equal(journal.revision,fingerprint().revision);
    assert.equal(fingerprint().index,initial.index);
    assert(!existsSync(join(project,'forbidden.txt')));
    assert.match(readFileSync(target,'utf8'),/two = 2/);
    // Only the fixture restores its synthetic baseline. Neither a new session
    // nor a newly checked report on the same commit permits another batch.
    prepare();
    assert.deepEqual(fingerprint(),initial);
    await run({...ctx,extension:join(import.meta.dirname,'planning-pages.ts')},async command=>{
      await command(`/pi-revise ${id} 1`,'blocked');
      const report = await command(audit,'audited',true);
      const fresh = /^Project audit audited: ([a-f0-9]{16})\b/.exec(report)?.[1];
      assert(fresh && fresh!==id);
      await command(`/pi-revise ${fresh} 1`,'blocked');
    });
    assert.deepEqual(stages.slice(8),['audit','verify']);
    assert.equal(tests(),'tested\n'.repeat(3));
    assert.equal(readFileSync(log,'utf8'),bytes);
    assert.deepEqual(readdirSync(root),[digest(taskId)+'.json']);
    assert.deepEqual(fingerprint(),initial);
    console.log('Verified read-only audit, stale evidence rejection, selected-only revision, correction and durable exclusion on re-audit.');
  }
  return {prepare,reply,verify};
}
