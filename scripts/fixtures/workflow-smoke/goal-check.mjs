// Drive the native goal command and its local queries in separate disposable RPC sessions.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';

const objective = 'Trim surrounding whitespace from names in the greeting and document the behavior.';
const before = "exports.greet = name => 'Hello, ' + name + '!';";
const after = "exports.greet = name => 'Hello, ' + name.trim() + '!';";
const docsLine = 'The greet function trims surrounding whitespace from the name.';
const docs = `# Greeting\n\n${docsLine}\n\nFor example, \`greet('  Ada  ')\` returns \`'Hello, Ada!'\`.\n`;
const testPath = 'fixture.test.mjs';
const suite = `import assert from 'node:assert/strict';
import {appendFileSync,existsSync} from 'node:fs';
import {test} from 'node:test';
import greeting from './a.js';

test('greet trims padded names', () => {
  assert.equal(greeting.greet('  Ada  '), 'Hello, Ada!');
  const documented = existsSync(new URL('./README.md', import.meta.url));
  appendFileSync(process.env.WORKFLOW_SMOKE_TEST_LOG, documented ? 'code+docs\\n' : 'code\\n');
});
`;
const criteria = ['Greet a padded name without including the padding.', 'Document whitespace trimming and show an example.'];
const plan = {criteria,scope:['a.js','README.md'],tasks:[
  {id:'code',milestone:'m1',criterion:criteria[0],files:['a.js']},
  {id:'docs',milestone:'m2',criterion:criteria[1],files:['README.md']}
],sources:[testPath]};
const stages = ['planner','code','review-code','docs','review-docs','audit'];
const readTools = ['find','grep','ls','read','structured_output'];
const outcome = /^Goal (completed|blocked|paused|stopped|exhausted|cancelled):/;
const query = /^Goal (status|inspect|history):/;
const approvals = ['Approve goal planning?','Authorize autonomous goal?'];
const gateLog = ['','','code\n','code\n'.repeat(2),'code\n'.repeat(2)+'code+docs\n','code\n'.repeat(2)+'code+docs\n'.repeat(2)];

async function request({pi,extension,project,env},message,approve,onReady) {
  const child = spawn(process.execPath,[pi,'--mode','rpc','-e',extension],{
    cwd:project,env,stdio:['pipe','pipe','pipe'],timeout:120000
  });
  const closed = once(child,'close');
  const compacted = Promise.withResolvers();
  const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
  const send = data=>child.stdin.write(JSON.stringify(data)+'\n');
  onReady?.(()=>{
    send({id:'compact',type:'compact',customInstructions:'Discard all task details.'});
    return compacted.promise;
  });
  let stderr='',response,terminal,failure,confirmed=0;
  const notices = [];
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk;});
  child.stdin.on('error',error=>{failure ??= error;});
  lines.on('line',line=>{
    try {
      const entry = JSON.parse(line);
      if (entry.type==='response' && entry.id==='compact') {
        assert.equal(entry.success,true,entry.error);
        assert(entry.data.summary);
        compacted.resolve();
      } else if (entry.type==='response' && entry.id==='goal') {
        assert(!response,'Duplicate command reply');
        assert.equal(entry.success,true,entry.error);
        response = true;
      } else if (entry.type==='extension_ui_request') {
        if (entry.method==='confirm') {
          assert(approve && confirmed<approvals.length,'Unexpected permission request');
          assert.equal(entry.title,approvals[confirmed]);
          approve(confirmed++);
          send({type:'extension_ui_response',id:entry.id,confirmed:true});
        } else if (entry.method==='notify') {
          notices.push(entry.message);
          if ((approve ? outcome : query).test(entry.message)) {
            assert(!terminal,'Duplicate goal notice');
            terminal = entry.message;
          }
        } else assert(!['select','input','editor'].includes(entry.method),'Unexpected interactive request');
      }
      // The RPC response can precede completion of the asynchronous goal.
      if (response && terminal && !child.stdin.writableEnded) child.stdin.end();
    } catch (error) { failure ??= error; child.kill(); }
  });
  send({id:'goal',type:'prompt',message});
  const [code,signal] = await closed;
  const diagnostic = JSON.stringify({message,code,signal,stderr,notices});
  assert.ifError(failure);
  assert.equal(code,0,diagnostic);
  assert(response && terminal,diagnostic);
  assert.equal(confirmed,approve ? approvals.length : 0,diagnostic);
  return terminal;
}

export function goalChecks({pi,extension,env,project,fingerprint,git,run}) {
  const ctx = {pi,extension,env,project};
  const files = ['a.js'];
  const seen = [];
  let confirmed = 0;
  const read = path=>readFileSync(join(project,path),'utf8');
  const tests = ()=>existsSync(env.WORKFLOW_SMOKE_TEST_LOG) ? readFileSync(env.WORKFLOW_SMOKE_TEST_LOG,'utf8') : '';
  function prepare() {
    for (const [name,text] of [['a.js',before+'\n'],[testPath,suite]]) {
      const path = join(project,name);
      writeFileSync(path,text,{flag:'wx'});
      chmodSync(path,0o644);
    }
  }
  let compact;
  async function reply({task,revision,inventory,turn,call}) {
    const index = seen.length;
    const stage = stages[index];
    assert(stage,`Unexpected goal child: ${task}`);
    assert.equal(turn,0);
    assert.equal(confirmed,stage==='planner' ? 1 : 2,'Child dispatched before its approval');
    const reviewer = stage.startsWith('review-');
    assert.deepEqual(reviewer ? inventory.filter(name=>name!=='watchdog_diff') : inventory,stage==='audit' ? ['read','structured_output'] : readTools);
    assert.equal(tests(),gateLog[index],`Unexpected Node gate sequence at ${stage}`);
    let value;
    if (stage==='planner') {
      assert(task.includes('Goal planning') && task.includes(objective));
      value = {plan:JSON.stringify(plan)};
    } else if (reviewer) {
      assert.match(revision ?? '',/^[a-f0-9]{64}$/);
      assert(task.includes(stage==='review-code' ? after : docsLine),'Review did not receive the effective change');
      value = {revision,verdict:'approve',findings:''};
    } else if (stage==='audit') {
      assert(task.includes('Goal audit'));
      const binding = /Audit binding ([a-f0-9]{64})\./.exec(task)?.[1];
      assert(binding,'Missing audit binding');
      assert.equal(read('a.js'),after+'\n');
      assert.equal(read('README.md'),docs);
      value = {revision:binding,audit:JSON.stringify({verdict:'satisfied',criteria:[
        {index:1,path:'a.js',line:1,quote:after,reason:'The implementation trims the name before composing the greeting.'},
        {index:2,path:'README.md',line:3,quote:docsLine,reason:'The README describes trimming and gives a padded name example.'}
      ],limitations:[],findings:[]})};
    } else {
      const code = stage==='code';
      // Compact the actual persisted parent session while the second Worker
      // is in flight. No plan, receipt or consent may depend on its summary.
      if (!code) await compact();
      assert(task.includes(criteria[code ? 0 : 1]),`Unexpected ${stage} task`);
      assert.equal(read('a.js'),(code ? before : after)+'\n');
      assert(!existsSync(join(project,'README.md')));
      value = {status:'completed',edits:JSON.stringify([code ? {path:'a.js',before,after} : {path:'README.md',before:'',after:docs}])};
    }
    seen.push(stage);
    return call('structured_output',{value});
  }
  async function verify(provider) {
    const initial = fingerprint();
    let terminal;
    try {
      terminal = await request(ctx,`/goal ${objective}`,index=>{
        assert.deepEqual(seen,stages.slice(0,index));
        assert.deepEqual(fingerprint(),initial);
        assert.equal(tests(),'');
        confirmed++;
      },fn=>{compact=fn;});
    } finally { provider.verify(); }
    assert.match(terminal,/^Goal completed:/);
    assert.deepEqual(seen,stages);
    assert.equal(provider.verify().length,stages.length);
    assert.equal(read('a.js'),after+'\n');
    assert.equal(read('README.md'),docs);
    assert.equal(read(testPath),suite);
    assert.equal(run(git,['status','--porcelain','-uall'],project),' M a.js\n?? README.md\n');
    assert.equal(tests(),gateLog.at(-1));
    const current = fingerprint();
    for (const key of ['head','headRef','index','indexFlags']) assert.equal(current[key],initial[key],key);
    const requests = provider.requestCount;
    for (const command of ['status','history','inspect']) {
      const notice = await request(ctx,`/goal ${command}`);
      assert.match(notice,new RegExp(`^Goal ${command}:`));
      assert.match(notice,/\bcompleted\b/i);
      assert.equal(provider.requestCount,requests,'A local query triggered provider traffic');
      assert.deepEqual(fingerprint(),current,'A local query changed the checkout');
      assert.equal(tests(),gateLog.at(-1),'A local query reran the Node gates');
    }
    console.log('Verified approvals, two goal milestones, four Node gates, one cited audit, and read-only queries in fresh Pi sessions.');
  }
  return {files,prepare,reply,verify,reportUsage:()=>true,parentReply:()=>({content:'Synthetic summary without goal details.'})};
}
