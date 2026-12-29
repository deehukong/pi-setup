// The same scenario against the pre-M17 host reaches a real supervisor ask
// and fails at the blocked reply, without waiting for the upstream timeout.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {digest} from '../../../workflows/gates.mjs';
import {inspect} from './status-check.mjs';

const question = 'Which fixture label should be written?';
const answer = 'written by fixture worker';
const task = 'Write the approved label to worker-write.txt';
const source = 'requirements.md';
const fileText = `${task}\nKeep the text literal: "allow $(nothing)".\n`;

export function clarificationChecks({pi,extension,env,project,agent,fingerprint}) {
  const root = join(agent,'pi-setup','implementation',digest(project));
  let asked, live;
  async function exercise(provider,cancel) {
    asked = live = false;
    const id = cancel ? 'cancel' : 'labels';
    const journal = () => readFileSync(join(root,digest(id)+'.json'),'utf8');
    const entry = cancel ? extension : join(import.meta.dirname,'planning-pages.ts');
    const child = spawn(process.execPath,[pi,'--mode','rpc','-e',entry],{cwd:project,env,timeout:60000});
    const result = once(child,'close');
    const send = data => child.stdin.write(JSON.stringify(data)+'\n');
    let terminal, failure, inputs = 0, confirmations = 0, denied = false;
    child.stdin.on('error',()=>{});
    child.stderr.resume();
    createInterface({input:child.stdout}).on('line',line=>{
      try {
        const e = JSON.parse(line);
        if (e.type==='tool_execution_end' && e.toolName==='subagent_reply') {
          const reason = e.result.content[0].text;
          assert(!live,`Deadlock: Worker waiting for contact_supervisor; parent subagent_reply: ${reason}`);
          assert(e.isError);
          assert.match(reason,/Managed implementation owns this transition/);
          denied = true;
        }
        if (e.type!=='extension_ui_request') return;
        if (e.method==='confirm') {
          assert.equal(e.title,'Approve managed implementation?');
          if (cancel) assert(e.message.includes(task));
          else assert(e.message.includes(JSON.stringify(fileText)) && e.message.includes(source) && e.message.includes(digest(fileText)));
          assert.equal(e.message.includes(answer),confirmations>0);
          if (confirmations++) assert(e.message.includes(question) && inputs===1);
          send({type:'extension_ui_response',id:e.id,confirmed:true});
        }
        if (e.method==='input') {
          assert(e.title.includes(question) && e.timeout===120000);
          assert(existsSync(join(root,'active')) && !existsSync(env.WORKFLOW_SMOKE_TEST_LOG));
          assert.equal(JSON.parse(journal()).children.length,1);
          inputs++;
          send({type:'extension_ui_response',id:e.id,...cancel ? {cancelled:true} : {value:answer}});
        }
        if (e.method==='notify' && /^Managed implementation (approved|blocked):/.test(e.message)) {
          terminal = e.message;
          child.stdin.end();
        }
      } catch (error) { failure ??= error; child.stdin.end(); }
    });
    send({id:'request',type:'prompt',message:`/pi-implement ${id} ${cancel ? task : `--requirements-file ${source}`}`});
    const [code] = await result;
    assert.ifError(failure);
    provider.verify();
    assert.equal(code,0);
    assert.match(terminal,cancel ? /clarification_cancelled.*not resumable.*pi-status task cancel/ : /approved:/);
    assert.equal(inputs,1);
    assert.equal(confirmations,cancel ? 1 : 2);
    assert(!existsSync(join(root,'active')));
    assert(![answer,question,task].some(text=>terminal.includes(text) || journal().includes(text)));
    if (cancel) {
      assert(!existsSync(env.WORKFLOW_SMOKE_TEST_LOG));
      await inspect({pi,extension,env,project,provider,fingerprint},'/pi-status task cancel',/Clarification cancelled.*not resumable/);
    } else {
      assert(denied,'Parent reply bypassed the tool guard');
      assert.equal(new Set(JSON.parse(journal()).children).size,3);
      assert.equal(readFileSync(env.WORKFLOW_SMOKE_TEST_LOG,'utf8'),'tested\ntested\n');
    }
  }
  return {
    files:[source],
    prepare() {
      copyFileSync(new URL('./managed-check.mjs',import.meta.url),join(project,'fixture.test.mjs'));
      writeFileSync(join(project,source),fileText,{flag:'wx'});
      chmodSync(join(project,source),0o644); // match the committed mode even under umask 077
    },
    parentReply(messages) {
      const notice = messages.find(m=>JSON.stringify(m.content).includes(question));
      if (!notice || messages.some(m=>m.role==='tool')) return;
      // On the fixed host try a bogus reply on the native completion wake.
      const replyTo = live ? /replyTo[^a-z0-9]+([a-z0-9-]+)/i.exec(JSON.stringify(notice.content))?.[1] : 'unrelated';
      assert(replyTo,'Missing native supervisor target');
      return {tool_calls:[{index:0,id:'fixture_parent_reply',type:'function',function:{name:'subagent_reply',
        arguments:JSON.stringify({replyTo,message:'Unapproved parent guess'})}}]};
    },
    reply({task:brief,revision,inventory,call,turn}) {
      assert(brief.includes(task));
      if (!asked) {
        asked = true;
        live = inventory.includes('contact_supervisor');
        if (live) return call('contact_supervisor',{reason:'need_decision',message:question});
        return call('structured_output',{value:{status:'clarify',question}});
      }
      assert(!inventory.includes('contact_supervisor'));
      assert(brief.includes(answer) && brief.includes(question) && brief.includes(JSON.stringify(fileText)));
      assert(!brief.includes('Unapproved parent guess'));
      if (revision) return call('structured_output',{value:{verdict:'approve',revision,findings:'Correct.'}});
      return turn ? call('structured_output',{value:{status:'completed'}}) : call('write',{path:'worker-write.txt',content:answer});
    },
    async verify(provider) {
      await exercise(provider,true);
      await exercise(provider,false);
    }
  };
}
