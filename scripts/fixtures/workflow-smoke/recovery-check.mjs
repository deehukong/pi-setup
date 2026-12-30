// Disposable projects only. The test process simulates a lost dispatch and
// replaces just the host observation in a private copy for the reboot leg.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,cpSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {checkout} from '../../../config/paths.mjs';
import {digest} from '../../../workflows/gates.mjs';
import {request} from './standalone-check.mjs';

const task='Check the complete fixture including the last byte.';
const id='abandoned';
export function recoveryChecks(local) {
  const {pi,extension,env,project,agent,run,fingerprint}=local;
  const root=join(agent,'pi-setup','implementation',digest(project));
  const file=key=>join(root,`recovery-${digest(id)}.${key}`);
  const active=join(root,'active'), journal=join(root,digest(id)+'.json');
  const tests=()=>existsSync(env.WORKFLOW_SMOKE_TEST_LOG)?readFileSync(env.WORKFLOW_SMOKE_TEST_LOG,'utf8'):'';
  const prepare=()=>writeFileSync(join(project,'fixture.test.mjs'),`import test from 'node:test';
import {appendFileSync} from 'node:fs';test('check',()=>appendFileSync(process.env.WORKFLOW_SMOKE_TEST_LOG,'x'));`);
  let snapshot,reviewCount=0;
  function reply({task:brief,revision,inventory,turn,call}) {
    assert(revision && !turn && !inventory.includes('write') && !inventory.includes('bash'));
    assert.equal(brief.split('\n').at(-1),snapshot.changes);
    assert.equal(tests(),reviewCount===0?'x':'xxx');
    if (!reviewCount++) assert(brief.includes(task) && existsSync(file('intent')) && existsSync(active));
    return call('structured_output',{value:{revision,verdict:'approve',findings:''}});
  }
  async function command(source,mode,phase,consent) {
    const child=spawn(process.execPath,[pi,'--mode','rpc','-e',source],{env,cwd:project,timeout:90000});
    const closed=once(child,'close');
    child.stderr.resume();child.stdin.on('error',()=>{});
    const send=data=>child.stdin.write(JSON.stringify(data)+'\n');
    let terminal,confirmed=false,failure;
    createInterface({input:child.stdout}).on('line',line=>{
      try {
        const event=JSON.parse(line);
        if(event.type!=='extension_ui_request') return;
        const respond=value=>send({type:'extension_ui_response',id:event.id,...value});
        if (event.method==='input') respond({value:task});
        if (event.method==='confirm') {
          assert(!confirmed && consent!==undefined);
          for (const text of [project,id,task,snapshot.revision,'65536','node --test','exclusive ownership']) assert(event.message.includes(text),text);
          if (mode==='review') assert.match(event.message,/restart.*privileges.*Reviewer.*charges.*archive/s);
          confirmed=true;respond({confirmed:consent});
        }
        if(event.method==='notify' && event.message.startsWith('Managed recovery ')) {
          terminal=event.message;child.stdin.end();
        }
      } catch(error) {failure??=error;child.stdin.end();}
    });
    send({type:'prompt',message:`/pi-recover ${mode} ${id}`});
    const [code]=await closed;assert.ifError(failure);assert.equal(code,0);
    assert(terminal?.startsWith(`Managed recovery ${phase}:`),terminal);
    assert.equal(confirmed,consent!==undefined);
    assert(!terminal.includes(task));return terminal;
  }
  async function verify(provider) {
    for (const dir of [agent,project,join(project,'.git')]) chmodSync(dir,0o700);
    const api=pathToFileURL(join(checkout,'workflows/implementation.mjs')).href;
    run(process.execPath,['--input-type=module','-e',`import {implement} from ${JSON.stringify(api)};
      import {writeFileSync} from 'node:fs';
      await implement({cwd:process.cwd(),agentDir:process.env.PI_CODING_AGENT_DIR,id:${JSON.stringify(id)},task:${JSON.stringify(task)},
        confirm:()=>true,launch:()=>{writeFileSync('large.txt','x'.repeat(40000));throw Error('fixture');}})
        .then(()=>{throw Error('Expected uncertain claim')},error=>{if(!error.message.includes('uncertain')) throw error});`],project);
    const original=readFileSync(journal),claim=readFileSync(active);
    const pad=65536-Buffer.byteLength(fingerprint().changes)+40000;
    writeFileSync(join(project,'large.txt'),'A'.repeat(pad-3)+'END');
    snapshot=fingerprint();assert.equal(Buffer.byteLength(snapshot.changes),65536);
    await command(extension,'prepare','cancelled',false);assert(!existsSync(file('seal')));
    await command(extension,'prepare','prepared',true);
    assert.match(await command(extension,'review','blocked'),/restart_required/);
    assert.equal(tests(),'');assert.equal(provider.requestCount,0);
    const copy=join(dirname(project),'fixture-host');
    for(const dir of ['extensions','config','lib','workflows']) cpSync(join(checkout,dir),join(copy,dir),{recursive:true});
    const host=pathToFileURL(join(checkout,'workflows/recovery-host.mjs')).href;
    writeFileSync(join(copy,'workflows/recovery-host.mjs'),`import {recoveryHost as real} from ${JSON.stringify(host)};
      export const recoveryHost=()=>({...real(),boot:'d'.repeat(64),started:${Date.now()+1500}});`);
    // The boot observation must postdate the seal and precede observation.
    await new Promise(resolve=>setTimeout(resolve,1600));
    const next=join(copy,'extensions/implementation.ts');
    await command(next,'review','cancelled',false);
    assert(!existsSync(file('intent')));assert.equal(provider.requestCount,0);
    await command(next,'review','recovered',true);
    assert.equal(tests(),'xx');assert(!existsSync(active));assert.deepEqual(readFileSync(file('claim')),claim);
    assert.deepEqual(readFileSync(journal),original);assert.equal(JSON.parse(readFileSync(file('result'))).verdict,'approve');
    await request(local,'/pi-review',{phase:'blocked'});
    await request(local,'/pi-review --checks node --large',{phase:'approved',consent:true,revision:snapshot.revision});
    assert.equal(tests(),'xxxx');assert.equal(provider.verify().length,2);assert.equal(reviewCount,2);
    assert.deepEqual(fingerprint(),snapshot);
  }
  return {prepare,verify,reply};
}
