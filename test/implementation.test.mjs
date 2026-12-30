import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import childProcess,{execFileSync,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ChildNotDispatchedError,UncertainChildEvidenceError,implement} from '../workflows/implementation.mjs';
import {CheckInterruptedError,check,digest,maxReviewBytes,revision,testEvidence} from '../workflows/gates.mjs';

const green = `require('node:test')('real check',()=>{});`;
const red = `require('node:test')('broken',()=>require('node:assert/strict').equal('actual','expected'));`;
function fixture(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'managed test ')));
  t.after(()=>rmSync(home,{force:true,recursive:true}));
  const cwd = join(home,'repo');
  const agentDir = join(home,'agent');
  const git = (...args) => execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],{
    cwd:home,env:{PATH:process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'
  });
  git('init','--quiet','--template=',cwd);
  const write = (file,data) => {
    const path = join(cwd,file);
    const fresh = !existsSync(path);
    writeFileSync(path,data);
    if (fresh) chmodSync(path,0o644);
  };
  write('unit.test.cjs',green);
  git('-C',cwd,'add','unit.test.cjs');
  git('-C',cwd,'commit','--quiet','-m','fixture');
  const record = (id='case') => JSON.parse(readFileSync(join(agentDir,'pi-setup','implementation',digest(cwd),digest(id)+'.json')));
  const calls = [];
  const run = (step=()=>{},extra={}) => implement({cwd,agentDir,id:'case',task:'private synthetic requirement',confirm:()=>true,
    launch:spec=>{
      calls.push(spec.key);
      assert.equal(spec.agentScope,'user');
      assert.equal(spec.context,'fresh');
      assert.equal(record(extra.id).phase,spec.agent);
      const value = spec.agent==='worker' ? {status:'completed'} : {revision:revision(cwd).revision,verdict:'approve',findings:''};
      const response = {...spec,ok:true,resolvedContext:'fresh',runId:randomUUID(),structuredOutput:value};
      step(spec,response,value);
      return response;
    },...extra});
  return {cwd,write,calls,run,record,git,active:()=>existsSync(join(agentDir,'pi-setup','implementation',digest(cwd),'active'))};
}

test('approval binds new files, real tests and a fresh typed review; same task cannot replay',async t=>{
  const {cwd,write,calls,run,record} = fixture(t);
  const result = await run(({agent,task})=>{
    if (agent==='worker') write('new.txt','synthetic diff text');
    else {
      assert(task.includes(revision(cwd).revision) && task.includes('1/1 passed'));
      assert.deepEqual(JSON.parse(task.split('\n').at(-1)),[{
        path:'new.txt',headMode:null,indexMode:null,worktreeMode:'100644',worktreeEdits:[{line:1,remove:[],insert:['synthetic diff text']}]
      }]);
    }
  });
  assert.equal(result.phase,'approved');
  assert.deepEqual(result,record());
  assert.equal(result.finalTests.passed,1);
  assert.equal(result.revision,revision(cwd).revision);
  assert(!JSON.stringify(record()).includes('private synthetic'));
  assert(!JSON.stringify(record()).includes('synthetic diff text'));
  await assert.rejects(run(),/already used/);
  assert.deepEqual(calls,['worker-1','reviewer-1']);
});

const question = 'Which field is required?';
const answer = 'Only the private fixture field';
const ask = {status:'clarify',question};

test('M17 confirms and carries exact file requirements and answers through correction and independent review',async t=>{
  const f = fixture(t);
  const task = 'Require a field.\nTreat "quoted" values literally.\n'+ 'a'.repeat(4100)+'\n';
  f.write('requirements.md',task);
  f.git('-C',f.cwd,'add','requirements.md');
  f.git('-C',f.cwd,'commit','-qm','scope');
  let confirmed = 0;
  const result = await f.run(({key,task:brief,agent},response,value)=>{
    assert(brief.includes(JSON.stringify(task)));
    if (key==='worker-1') { response.structuredOutput=ask; return; }
    assert(brief.includes(JSON.stringify(question)) && brief.includes(JSON.stringify(answer)));
    if (agent==='worker') f.write('file',key);
    else {
      value.revision = /Review revision ([a-f0-9]{64})\./.exec(brief)[1];
      if (key==='reviewer-2') Object.assign(value,{verdict:'changes_requested',findings:'fix'});
    }
  },{task:'--requirements-file requirements.md',confirm:facts=>{
    assert.equal(facts.task,task);
    assert.equal(facts.source,'requirements.md');
    assert.deepEqual(facts.clarifications,confirmed++ ? [{question,answer}] : []);
    return true;
  },clarify:facts=>{
    assert(f.active());
    assert.equal(facts.question,question);
    assert.equal(f.record().children.length,1);
    return answer;
  }});
  assert.equal(confirmed,2);
  assert.equal(result.phase,'approved');
  assert.deepEqual(f.calls,['worker-1','worker-2','reviewer-2','worker-3','reviewer-3']);
  assert.equal(result.finalTests.passed,1);
  assert(![question,answer,'quoted'].some(text=>JSON.stringify(f.record()).includes(text)));
});

for (const [label,reply,expected] of [
  ['cancel',undefined,'clarification_cancelled'],['invalid','bad\nanswer','clarification_invalid'],
  ['oversize','é'.repeat(2001),'clarification_invalid'],['blank','   ','clarification_invalid'],
  ['declined',answer,'clarification_cancelled'],['dirty worker',answer,'invalid_evidence_or_drift'],
  ['drift',answer,'invalid_evidence_or_drift'],['stale consent',answer,'invalid_evidence_or_drift'],
  ['exhausted',answer,'clarifications_exhausted']
]) test(`M17 ${label} never reaches gates, resumes, or resets the budget`,async t=>{
  const f = fixture(t);
  let inputs = 0;
  const result = await f.run((_,response)=>{
    if (label==='dirty worker') f.write('new','drift');
    response.structuredOutput=ask;
  },{clarify:()=>{
    inputs++;
    if (label==='drift') f.write('new','drift');
    return reply;
  },confirm:()=>{
    if (inputs && label==='stale consent') f.write('new','drift');
    return !inputs || label!=='declined';
  }});
  assert.equal(result.reason,expected);
  assert.equal(inputs,label==='dirty worker'?0:label==='exhausted'?2:1);
  assert(!f.active());
  await assert.rejects(f.run(),/already used/);
  assert.deepEqual(f.calls,label==='exhausted'?['worker-1','worker-2','worker-3']:['worker-1']);
});

test('M17 rejects malformed or unsettled questions without prompting or releasing the claim',async t=>{
  for (const bad of [{detached:true},{structuredOutput:{status:'completed',question}},
    {structuredOutput:{...ask,question:'\u202efake'}},{structuredOutput:{...ask,extra:true}}]) {
    const f = fixture(t);
    await assert.rejects(f.run((_,result)=>Object.assign(result,{structuredOutput:ask},bad),{clarify:assert.fail}),/uncertain/);
    assert(f.active());
  }
});

test('M17 rejects unsafe or uncommitted requirement sources before confirmation',async t=>{
  const f = fixture(t);
  f.write('local.md','local');
  for (const path of ['../outside.md','/absolute.md','local.md','unit.test.cjs','./local.md','.git/config','a.md extra','']) {
    await assert.rejects(f.run(undefined,{task:`--requirements-file ${path}`,confirm:assert.fail}),/requirements file/i);
  }
  assert(!f.active());
  assert.deepEqual(f.calls,[]);
});

test('M17 does not admit redirected, edited, malformed or oversized committed requirements',async t=>{
  const f = fixture(t);
  for (const [file,contents] of Object.entries({'linked.md':'linked','changed.md':'changed','large.md':'é'.repeat(8193),
    'blank.txt':'   ','invalid.md':Buffer.from([255]),'hidden.md':'safe\u202Eunsafe'})) f.write(file,contents);
  f.git('-C',f.cwd,'add','.');
  f.git('-C',f.cwd,'commit','-qm','scope');
  linkSync(join(f.cwd,'linked.md'),join(f.cwd,'../other'));
  f.write('changed.md','different');
  for (const file of ['linked.md','changed.md','large.md','blank.txt','invalid.md','hidden.md']) {
    await assert.rejects(f.run(undefined,{task:`--requirements-file ${file}`,confirm:assert.fail}),/requirements file/i);
  }
  assert(!f.active());
  assert.deepEqual(f.calls,[]);
});

test('M17 rejects changed requirement sources at consent and before tests',async t=>{
  const f = fixture(t);
  const task = '--requirements-file spec.md';
  f.write('spec.md','original');
  f.git('-C',f.cwd,'add','spec.md');
  f.git('-C',f.cwd,'commit','-qm','scope');
  const link = join(f.cwd,'../other');
  await assert.rejects(f.run(undefined,{task,confirm:()=>{linkSync(join(f.cwd,'spec.md'),link); return true;}}));
  assert.deepEqual(f.calls,[]);
  rmSync(link);
  const result = await f.run(()=>f.write('spec.md','other'),{task});
  assert.equal(result.reason,'invalid_evidence_or_drift');
  assert.deepEqual(f.calls,['worker-1']);
});

test('M17 aborted clarification retains the claim; an old workspace-only approval is not a clarified verdict',async t=>{
  const f = fixture(t);
  const stop = new AbortController();
  const result = await f.run((_,response)=>{response.structuredOutput=ask;},
    {signal:stop.signal,clarify:()=>{stop.abort(); return answer;}});
  assert.equal(result.reason,'interrupted');
  assert(f.active());
  assert.deepEqual(f.calls,['worker-1']);
  const other = fixture(t);
  const stale = await other.run(({key},response)=>{if (key==='worker-1') response.structuredOutput=ask;},{clarify:()=>answer});
  assert.equal(stale.reason,'invalid_evidence_or_drift');
  assert.deepEqual(other.calls,['worker-1','worker-2','reviewer-2']);
  assert.equal(stale.finalTests,null);
});

test('one failed test and a review correction share a durable two-round budget',async t=>{
  const {write,calls,run,record} = fixture(t);
  const result = await run(({key},_,value)=>{
    if (key==='worker-1') write('unit.test.cjs',red);
    if (key==='worker-2') write('unit.test.cjs',green);
    if (key==='reviewer-2') Object.assign(value,{verdict:'changes_requested',findings:'add example'});
    if (key==='worker-3') write('example.txt','sample');
  });
  assert.deepEqual(calls,['worker-1','worker-2','reviewer-2','worker-3','reviewer-3']);
  assert.equal(record().attempt,3);
  assert.equal(result.phase,'approved');
});

test('third failed check blocks and cannot reset by retrying the same task',async t=>{
  const {write,run,calls,record} = fixture(t);
  const result = await run(()=>write('unit.test.cjs',red));
  assert.equal(result.reason,'corrections_exhausted');
  await assert.rejects(run());
  assert.equal(record().attempt,3);
  assert.deepEqual(calls,['worker-1','worker-2','worker-3']);
});

for (const [name,step] of [
  ['skipped tests',({write})=>write('unit.test.cjs',`require('node:test').skip('skip',()=>{});`)],
  ['index change',({git,cwd,write})=>{write('staged','bad');git('-C',cwd,'add','staged');}],
  ['test changes workspace',({write})=>write('unit.test.cjs',green+`require('fs').writeFileSync('unexpected','change')`)],
  ['blocked worker',(_,value)=>{value.status='blocked';}]
]) test(`${name} cannot reach review`,async t=>{
  const f = fixture(t);
  const result = await f.run((_,__,value)=>step(f,value));
  assert.equal(result.phase,'blocked');
  assert.deepEqual(f.calls,['worker-1']);
});

for (const [name,change] of [
  ['reviewer writes new file',({write})=>write('new','bad')],
  ['reviewer edits tracked file',({write})=>write('unit.test.cjs','bad')],
  ['wrong revision',(_,v)=>{v.revision='a'.repeat(64);}],
  ['unrecognized verdict',(_,v)=>{v.verdict='probably';}],
  ['changes without evidence',(_,v)=>{v.verdict='changes_requested';}]
]) test(`${name} cannot authorize completion`, async t=>{
  const f = fixture(t);
  const result = await f.run(({agent},_,value)=>{ if(agent==='reviewer') change(f,value); });
  assert.equal(result.phase,'blocked');
  assert.deepEqual(f.calls,['worker-1','reviewer-1']);
});

for (const bad of [{state:'running'},{reused:true},{interrupted:true},{structuredOutput:null},{ok:false},{resolvedContext:'fork'},{detached:true}]) {
  test(`uncertain child ${Object.keys(bad)[0]} stops and retains the project claim`, async t=>{
    const {run,record,calls} = fixture(t);
    await assert.rejects(run((_,response)=>Object.assign(response,bad)),/uncertain/);
    assert.equal(record().phase,'blocked');
    await assert.rejects(run(undefined,{id:'different'}));
    assert.equal(calls.length,1);
  });
}

test('native path rejection survives as a redacted terminal diagnostic without releasing the claim',async t=>{
  const f = fixture(t);
  const error = new UncertainChildEvidenceError('artifact_location');
  error.message += ' private-synthetic-path';
  await assert.rejects(f.run(()=>{throw error;}),failure=>{
    assert.match(failure.message,/uncertain.*native evidence path.*do not retry/i);
    assert.doesNotMatch(failure.message,/private-synthetic/);
    return true;
  });
  assert(f.active());
  assert.equal(f.record().reason,'child_evidence_uncertain');
  assert.deepEqual(f.record().children,[]);
  assert.deepEqual(f.calls,['worker-1']);
});

test('only confirmed pre-dispatch rejection releases the claim; the admitted task ID is still consumed',async t=>{
  const {run,record,calls} = fixture(t);
  const blocked = await run(({agent})=>{ if (agent==='reviewer') throw new ChildNotDispatchedError(); });
  assert.equal(blocked.reason,'child_not_dispatched');
  assert.equal(record().children.length,1);
  await assert.rejects(run(),/already used/);
  assert.equal((await run(undefined,{id:'another-approved-task'})).phase,'approved');
  assert.deepEqual(calls,['worker-1','reviewer-1','worker-1','reviewer-1']);
});

test('changes during confirmation invalidate consent',async t=>{
  const {run,write,calls} = fixture(t);
  await assert.rejects(run(undefined,{confirm:()=>{write('new','drift');return true;}}),/Stale/);
  await assert.rejects(run(undefined,{confirm:()=>false}),/Approval/);
  assert.deepEqual(calls,[]);
});

for (const [identity,args] of [
  ['same-commit branch',['symbolic-ref','HEAD','refs/heads/same-commit']],
  ['detached HEAD',['update-ref','--no-deref','HEAD','HEAD']],
  ['assume-unchanged',['update-index','--assume-unchanged','unit.test.cjs']],
  ['skip-worktree',['update-index','--skip-worktree','unit.test.cjs']]
]) for (const phase of ['consent','worker','reviewer','final']) {
  test(`M4 refuses ${identity} drift during ${phase}`,async t=>{
    const {cwd,git,write,run,calls} = fixture(t);
    git('-C',cwd,'branch','same-commit');
    const change = () => git('-C',cwd,...args);
    if (phase==='consent') {
      await assert.rejects(run(undefined,{confirm:()=>{change();return true;}}),/HEAD or index changed/);
      assert.deepEqual(calls,[]);
      return;
    }
    const result = await run(({agent})=>{
      if (agent===phase) change();
      if (agent==='worker' && phase==='final') write('unit.test.cjs',`require('node:test')('final identity drift',()=>{
        const fs=require('node:fs');
        if (fs.existsSync('../first-check')) {
          require('node:child_process').execFileSync('git',${JSON.stringify(args)});
          fs.writeFileSync('../changed-identity','1');
        } else fs.writeFileSync('../first-check','1');
      });`);
    });
    if (phase==='final') assert(existsSync(join(cwd,'../changed-identity')));
    assert.equal(result.reason,'invalid_evidence_or_drift');
    assert.deepEqual(calls,phase==='worker' ? ['worker-1'] : ['worker-1','reviewer-1']);
  });
}

for (const [layout,content] of [['new',''],['tracked empty',''],['tracked nonempty','committed\n']]) {
  test(`intent-to-add ${layout} is refused before M4 consent, unlike an ordinary staged empty file`,async t=>{
    const {cwd,git,write,run,calls} = fixture(t);
    const name = 'intent\npath.txt';
    write(name,content);
    if (layout!=='new') {
      git('-C',cwd,'add','--',name);
      git('-C',cwd,'commit','-qm','track path');
      git('-C',cwd,'rm','--cached','--',name);
    }
    git('-C',cwd,'add','-N','--',name);
    const index = git('-C',cwd,'ls-files','--stage','-z');
    await assert.rejects(run(undefined,{confirm:()=>assert.fail('ITA reached consent')}),/intent-to-add/);
    assert.deepEqual(calls,[]);
    write(name,'');
    git('-C',cwd,'add','--',name);
    assert.deepEqual(git('-C',cwd,'ls-files','--stage','-z'),index);
    assert.equal((await run()).phase,'approved');
  });
}

test('M4 notices intent-to-add replacing a real staged empty entry during consent',async t=>{
  const {cwd,git,write,run,calls} = fixture(t);
  write('empty','');
  git('-C',cwd,'add','empty');
  const index = git('-C',cwd,'ls-files','--stage','-z');
  await assert.rejects(run(undefined,{confirm:()=>{
    git('-C',cwd,'rm','--cached','empty');
    git('-C',cwd,'add','-N','empty');
    assert.deepEqual(git('-C',cwd,'ls-files','--stage','-z'),index);
    return true;
  }}),/intent-to-add/);
  assert.deepEqual(calls,[]);
});

test('a mutation by final tests invalidates the reviewed revision',async t=>{
  const {write,run} = fixture(t);
  const result = await run(({agent})=>{
    if (agent==='worker') write('unit.test.cjs',green+`const fs=require('fs');if(fs.existsSync('../ran'))fs.writeFileSync('new','bad');else fs.writeFileSync('../ran','1');`);
  });
  assert.equal(result.reason,'invalid_evidence_or_drift');
});

for (const phase of ['initial','final']) for (const cause of ['abort','deadline','SIGKILL','SIGTERM','stream error']) {
  test(`M4 ${phase} test ${cause} stops the group and retains the interrupted claim`,{timeout:10000},async t=>{
    const {cwd,run,record,write,calls,active} = fixture(t);
    const controller = new AbortController();
    let coordinator, deadline;
    if (cause.startsWith('SIG') || cause==='stream error') {
      const spawn = childProcess.spawn;
      const wrapped = t.mock.method(childProcess,'spawn',(...args)=>{
        const child = spawn(...args);
        if (args[2]?.cwd===cwd) coordinator = child;
        return child;
      });
      syncBuiltinESMExports();
      t.after(()=>{ wrapped.mock.restore(); syncBuiltinESMExports(); });
    }
    if (cause==='deadline') {
      const timeout = AbortSignal.timeout;
      t.mock.method(AbortSignal,'timeout',ms=>{
        if (ms!==120000) return timeout(ms);
        deadline = new AbortController();
        return deadline.signal;
      });
    }
    const server = createServer();
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    let socket;
    t.after(()=>{ controller.abort(); socket?.destroy(); server.close(); });
    const connected = once(server,'connection');
    const pending = run(({agent})=>{
      if (agent!=='worker') return;
      write('unit.test.cjs',`const fs=require('node:fs');
        if (${cause==='SIGTERM'}) process.on('SIGTERM',()=>{});
        require('node:test')('wait inside test group',async()=>{
          if (${phase==='final'} && !fs.existsSync('../first-check')) {
            fs.writeFileSync('../first-check','1');return;
          }
          const socket=require('node:net').connect(${server.address().port},'127.0.0.1');
          await new Promise((resolve,reject)=>{
            const poll=setInterval(()=>{
              if (!fs.existsSync('../continue')) return;
              clearInterval(poll);
              fs.writeFileSync('../survived','unexpected write');
              socket.end();
            },10);
            socket.on('error',reject);
            socket.on('close',()=>{clearInterval(poll);resolve();});
          });
        });`);
    },{signal:controller.signal});
    [socket] = await Promise.race([connected,pending.then(result=>assert.fail(`Test did not connect: ${result.reason}`))]);
    const closed = once(socket,'close');
    if (cause.startsWith('SIG')) assert(coordinator?.kill(cause));
    else if (cause==='stream error') coordinator.stdout.destroy(new Error('synthetic stdout read failure'));
    else (cause==='deadline' ? deadline : controller).abort();
    const result = await pending;
    // A runner left alive when the gate has returned can still write here.
    writeFileSync(join(cwd,'../continue'),'1');
    await closed;
    assert.equal(existsSync(join(cwd,'../survived')),false);
    assert.equal(result.phase,'blocked');
    assert.equal(result.reason,'interrupted');
    assert.deepEqual(result,record());
    assert(active());
    await assert.rejects(run(undefined,{id:'second-writer'}),/EEXIST/);
    assert.deepEqual(calls,phase==='initial' ? ['worker-1'] : ['worker-1','reviewer-1']);
  });
}

for (const phase of ['initial','final']) for (const [cause,trigger] of [
  ['test-file signal',`process.kill(process.pid,'SIGKILL');`],
  ['stdout overflow',`console.log('o'.repeat(9*1024*1024)); setTimeout(()=>{},5000);`]
]) test(`M4 ${phase} ${cause} retains the claim without admitting a correction`,{timeout:10000},async t=>{
  const {run,write,record,calls,active} = fixture(t);
  const result = await run(({key})=>{
    if (key==='worker-1') write('unit.test.cjs',`const fs=require('node:fs');
      require('node:test')('real interruption',()=>{
        if (${phase==='final'} && !fs.existsSync('../first-check')) {fs.writeFileSync('../first-check','1');return;}
        ${trigger}
      });`);
    if (key==='worker-2') write('unit.test.cjs',green);
  });
  assert.deepEqual(calls,phase==='initial' ? ['worker-1'] : ['worker-1','reviewer-1']);
  assert.equal(result.phase,'blocked');
  assert.equal(result.reason,'interrupted');
  assert.deepEqual(record(),result);
  assert.equal(result.attempt,1);
  assert(active());
  await assert.rejects(run(undefined,{id:'second-writer'}),/EEXIST/);
});

test('split native test-file signal stops a same-group process before it can write',{timeout:10000},async t=>{
  const {cwd,write} = fixture(t);
  const controller = new AbortController();
  const server = createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  let socket;
  t.after(()=>{ controller.abort(); socket?.destroy(); server.close(); });
  const connected = once(server,'connection');
  const spawn = childProcess.spawn;
  const wrapped = t.mock.method(childProcess,'spawn',(...args)=>{
    const child = spawn(...args);
    if (args[2]?.cwd===cwd) {
      const emit = child.stdout.emit;
      t.mock.method(child.stdout,'emit',function(event,...values) {
        if (event!=='data') return emit.call(this,event,...values);
        for (let i=0;i<values[0].length;i++) emit.call(this,event,values[0].subarray(i,i+1));
        return true;
      });
    }
    return child;
  });
  syncBuiltinESMExports();
  t.after(()=>{ wrapped.mock.restore(); syncBuiltinESMExports(); });
  const canary = `const fs=require('node:fs');
    const socket=require('node:net').connect(${server.address().port},'127.0.0.1');
    socket.on('connect',()=>fs.writeFileSync('../armed','1'));
    const poll=setInterval(()=>{
      if (!fs.existsSync('../continue')) return;
      clearInterval(poll);
      fs.writeFileSync('../survived','unexpected write');
      socket.end();
    },10);
    socket.on('close',()=>clearInterval(poll));`;
  write('unit.test.cjs',`const fs=require('node:fs');
    require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(canary)}],{stdio:'ignore'});
    const poll=setInterval(()=>{
      if (fs.existsSync('../armed')) process.kill(process.pid,'SIGKILL');
    },10);`);
  const pending = check(cwd,controller.signal).then(()=>null,error=>error);
  [socket] = await Promise.race([connected,pending.then(()=>assert.fail('Test canary did not connect'))]);
  const closed = once(socket,'close');
  const result = await pending;
  writeFileSync(join(cwd,'../continue'),'1');
  await closed;
  assert.equal(existsSync(join(cwd,'../survived')),false);
  assert(result instanceof CheckInterruptedError);
});

test('a settled per-test timeout is invalid evidence, not a host interruption or correction',async t=>{
  const {run,write,calls,active} = fixture(t);
  const result = await run(()=>write('unit.test.cjs',`require('node:test')('per-test timeout',{timeout:10},
    ()=>new Promise(resolve=>setTimeout(resolve,200)));`));
  assert.equal(result.reason,'invalid_evidence_or_drift');
  assert.deepEqual(calls,['worker-1']);
  assert.equal(active(),false);
});

test('restarting after a lost second correction cannot admit another writer', async t=>{
  const {run,write,record,calls} = fixture(t);
  await assert.rejects(run(({key})=>{
    write('unit.test.cjs',red);
    if (key==='worker-3') throw new Error('lost acknowledgement');
  }),/uncertain/);
  assert.equal(record().attempt,3);
  await assert.rejects(run());
  assert.deepEqual(calls,['worker-1','worker-2','worker-3']);
});

test('a failing final suite consumes a correction and requires new review',async t=>{
  const {run,write,calls} = fixture(t);
  const result = await run(({key})=>{
    if (key==='worker-1') write('unit.test.cjs',`const fs=require('fs');require('node:test')('flaky',()=>{
      if(fs.existsSync('../once')) throw Error('failed final');fs.writeFileSync('../once','1');});`);
    if (key==='worker-2') write('unit.test.cjs',green);
  });
  assert.deepEqual(calls,['worker-1','reviewer-1','worker-2','reviewer-2']);
  assert.equal(result.phase,'approved');
});

test('raw review covers filters, staging, assume-unchanged, modes, deletion and nonignored files without unchanged text',t=>{
  const {cwd,git,write} = fixture(t);
  write('.gitattributes','raw.txt text eol=lf\n');
  write('.gitignore','ignored.txt\n');
  write('raw.txt','old\nkeep-private\nlast\n');
  write('gone.txt','delete me\n');
  write('staged.txt','base\n');
  git('-C',cwd,'add','.gitattributes','.gitignore','raw.txt','gone.txt','staged.txt');
  git('-C',cwd,'commit','-qm','base');
  git('-C',cwd,'update-index','--assume-unchanged','raw.txt');
  write('raw.txt','new\nkeep-private\nlast\r\n');
  chmodSync(join(cwd,'raw.txt'),0o755);
  write('staged.txt','index only\n');
  git('-C',cwd,'add','staged.txt');
  write('staged.txt','effective\n');
  rmSync(join(cwd,'gone.txt'));
  write('another.txt','new without newline');
  write('ignored.txt','not disclosed');
  const {changes,...facts} = revision(cwd,{review:true});
  assert.deepEqual(facts,revision(cwd));
  assert.deepEqual(JSON.parse(changes),[
    {path:'another.txt',headMode:null,indexMode:null,worktreeMode:'100644',worktreeEdits:[{line:1,remove:[],insert:['new without newline']}]},
    {path:'gone.txt',headMode:'100644',indexMode:'100644',worktreeMode:null,worktreeEdits:[{line:1,remove:['delete me\n'],insert:[]}]},
    {path:'raw.txt',headMode:'100644',indexMode:'100644',worktreeMode:'100755',worktreeEdits:[
      {line:1,remove:['old\n'],insert:['new\n']},{line:3,remove:['last\n'],insert:['last\r\n']}]},
    {path:'staged.txt',headMode:'100644',indexMode:'100644',worktreeMode:'100644',
      worktreeEdits:[{line:1,remove:['base\n'],insert:['effective\n']}],indexEdits:[{line:1,remove:['base\n'],insert:['index only\n']}]}
  ]);
});

test('a leading U+FEFF in the first Git filename is fingerprinted and sent in review',t=>{
  const {cwd,git,write} = fixture(t);
  const name = '\uFEFFunit.test.cjs';
  git('-C',cwd,'mv','unit.test.cjs',name);
  git('-C',cwd,'commit','-qm','BOM path');
  const before = revision(cwd);
  write(name,green+'\n');
  const after = revision(cwd,{review:true});
  assert.equal(after.index,before.index);
  assert.notEqual(after.revision,before.revision);
  assert.equal(JSON.parse(after.changes)[0].path,name);
  const untracked = '\uFEFFfresh.txt';
  write(untracked,'one');
  const first = revision(cwd);
  write(untracked,'two');
  const second = revision(cwd,{review:true});
  assert.notEqual(second.revision,first.revision);
  assert(JSON.parse(second.changes).some(row=>row.path===untracked));
});

test('changing a file into a directory or vice versa records both removal and addition',t=>{
  const {cwd,git,write} = fixture(t);
  mkdirSync(join(cwd,'old-dir'));
  write('old-dir/file','nested\n');
  write('old-file','flat\n');
  git('-C',cwd,'add','old-dir','old-file');
  git('-C',cwd,'commit','-qm','paths');
  rmSync(join(cwd,'old-dir'),{recursive:true});
  write('old-dir','replacement');
  rmSync(join(cwd,'old-file'));
  mkdirSync(join(cwd,'old-file'));
  write('old-file/file','descendant');
  assert.deepEqual(JSON.parse(revision(cwd,{review:true}).changes).map(({path,headMode,worktreeMode})=>[path,headMode,worktreeMode]),[
    ['old-dir',null,'100644'],['old-dir/file','100644',null],['old-file','100644',null],['old-file/file',null,'100644']
  ]);
});

test('binary and oversized changes fail closed before consent or before review',async t=>{
  const {cwd,write,run,calls} = fixture(t);
  write('binary',Buffer.from([0,255]));
  await assert.rejects(run(undefined,{confirm:()=>assert.fail('Unsupported evidence reached consent')}),/Unsupported review text/);
  rmSync(join(cwd,'binary'));
  const result = await run(({agent})=>{ if (agent==='worker') write('huge', 'x'.repeat(maxReviewBytes)); });
  assert.equal(result.phase,'blocked');
  assert.deepEqual(calls,['worker-1']);
});

test('native nested TAP uses a top-level plan beside test and suite totals',async t=>{
  const {cwd,write} = fixture(t);
  write('unit.test.cjs',`const {describe,it}=require('node:test');
    describe('outer',()=>describe('inner',()=>{it('one # TODO is a literal label',()=>{});it('two',()=>{});}));
    describe('empty A',()=>{});describe('empty B',()=>{});`);
  assert.deepEqual(await check(cwd),{total:2,passed:2,failed:0});
  write('unit.test.cjs',`const {describe,it}=require('node:test');const assert=require('node:assert/strict');
    describe('outer',()=>describe('inner',()=>{
      it('one',()=>assert.deepEqual({text:'before\\nnot ok 1 - literal # TODO\\n1..99'},{text:'after'}));
      it('two',()=>{});
    }));`);
  assert.deepEqual(await check(cwd),{total:2,passed:1,failed:1});
});

const tapResult = (label, type='test', indent='') => `${indent}${label}\n${indent}  ---\n${indent}  duration_ms: 1\n${indent}  type: '${type}'\n${indent}  ...\n`;
const tapSummary = ({plan=1,total=1,suites=0,passed=total,failed=0}={}) =>
  `1..${plan}\n# tests ${total}\n# suites ${suites}\n# pass ${passed}\n# fail ${failed}\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1.25\n`;
const passingTap = `TAP version 13\n${tapResult('ok 1 - sample')}${tapSummary()}`;

test('summary counts, duration and top-level TAP plan must be numeric and consistent',()=>{
  const valid = passingTap;
  assert.deepEqual(testEvidence({status:0,stdout:valid}),{total:1,passed:1,failed:0});
  for (const [from,to] of [['1..1','1..0'],['1..1','1..2'],['ok 1','ok 2'],['ok 1','not ok 1'],['1..1','1..01'],
    ['# suites 0','# suites 9007199254740992'],['# tests 1','# tests 2'],['1.25','.'],['1.25','1.2.3'],['1.25','9'.repeat(310)]]) {
    assert.throws(()=>testEvidence({status:0,stdout:valid.replace(from,to)}));
  }
  assert.throws(()=>testEvidence({status:0,stdout:valid+'\n'}));
});

test('actual TAP records cannot contradict a clean summary, even in nested suites',()=>{
  const child = tapResult('ok 1 - child', 'test', '    ');
  const suite = tapResult('ok 1 - suite', 'suite');
  const nested = `TAP version 13\n${child}    1..1\n${suite}${tapSummary({suites:1})}`;
  assert.deepEqual(testEvidence({status:0,stdout:nested}),{total:1,passed:1,failed:0});
  for (const [name,stdout] of [
    ...['ok 1 - sample # SKIP','ok 1 - sample # tOdO not yet','ok 1 # skip why','ok 1 # TODO'].map(label=>
      [label,passingTap.replace('ok 1 - sample',label)]),
    ...['ok 1 - child # sKiP','ok 1 - child # TODO reason','ok 1 # Skip reason','ok 1 # tOdO'].map(label=>
      [`nested ${label}`,nested.replace('ok 1 - child',label)]),
    ['bailout',passingTap.replace('ok 1 - sample','Bail out! interrupted\nok 1 - sample')],
    ['nested bailout',nested.replace(child,`    Bail out!\n${child}`)],
    ['negative result',nested.replace('ok 1 - child','ok -1 - child')],
    ['malformed result',nested.replace('ok 1 - child','ok 1child')],
    ['extra result after plan',nested.replace(suite,`${child}${suite}`)],
    ['duplicate result',nested.replace(child,`${child}${child}`)],
    ['duplicate outer result',passingTap.replace(tapSummary(),`${tapResult('ok 1 - duplicate')}${tapSummary({plan:2})}`)],
    ['missing result',nested.replace(child,'')],
    ['missing plan',nested.replace('    1..1\n','')],
    ['missing outer plan',passingTap.replace('1..1\n','')],
    ['negative plan',nested.replace('    1..1','    1..-1')],
    ['duplicate plan',nested.replace('    1..1','    1..1\n    1..1')],
    ['extra outer plan',passingTap.replace('1..1','1..1\n1..1')],
    ['malformed plan',nested.replace('    1..1','    1..1junk')],
    ['wrong child plan',nested.replace('    1..1','    1..2')],
    ['wrong test count',nested.replace(tapSummary({suites:1}),tapSummary({total:2,suites:1}))],
    ['wrong suite count',nested.replace('# suites 1','# suites 2')],
    ['missing result type',nested.replace("      type: 'test'\n",'')],
    ['duplicate result type',nested.replace("      type: 'test'\n","      type: 'test'\n      type: 'suite'\n")],
    ['missing result end marker',nested.replace('      ...\n','')],
    ['contradictory nested failure',nested.replace('ok 1 - child','not ok 1 - child')]
  ]) assert.throws(()=>testEvidence({status:0,stdout}),name);
});

test('successful Node TAP diagnostics allow only a framed duration and type at every nesting',async t=>{
  for (const [name,diagnostic] of [
    ['missing duration',d=>d.replace('  duration_ms: 1\n','')],
    ['duplicate duration',d=>d.replace('  duration_ms: 1\n','  duration_ms: 1\n  duration_ms: 1\n')],
    ...['NaN','Infinity','9'.repeat(310),'invalid','1.2.3','-1','1 # TODO'].map(value=>
      [`invalid duration ${value.slice(0,12)}`,d=>d.replace('duration_ms: 1',`duration_ms: ${value}`)]),
    ['failure metadata',d=>d.replace('  ...',"  failureType: 'testCodeFailure'\n  error: 'failed'\n  ...")],
    ['unknown field',d=>d.replace('  ...','  extra: 1\n  ...')],
    ['nested failure and plan',d=>d.replace('  ...',`${tapResult('not ok 1 - hidden # TODO','test','    ')}    1..1\n  ...`)],
    ['contradictory plan',d=>d.replace('  ...','    1..99\n  ...')],
    ['hidden directive',d=>d.replace('  ...','    # SKIP hidden\n  ...')],
    ['missing type',d=>d.replace(/  type:.*\n/,'')],
    ['invalid type',d=>d.replace(/type: '[^']+'/,'type: test')],
    ['duplicate type',d=>d.replace('  ...',"  type: 'test'\n  ...")],
    ['malformed start marker',d=>d.replace('  ---','  --- extra')],
    ['malformed end marker',d=>d.replace('  ...','   ...')]
  ]) await t.test(name,()=>{
    for (const [level,type] of [[0,'test'],[0,'suite'],[1,'test']]) {
      const indent = '    '.repeat(level);
      const valid = tapResult('ok 1 - sample',type);
      const malformed = diagnostic(valid).replace(/^./gm,first=>indent+first);
      const body = level ? `${malformed}    1..1\n${tapResult('ok 1 - parent','suite')}` :
        type==='suite' ? `${tapResult('ok 1 - child','test','    ')}    1..1\n${malformed}` : malformed;
      const stdout = `TAP version 13\n${body}${tapSummary({suites:Number(level>0 || type==='suite')})}`;
      assert.throws(()=>testEvidence({status:0,stdout}),/Invalid Node TAP result or plan/,`${type} at level ${level}`);
    }
  });
});

test('native test-file TAP distinguishes an active signal from a normal nonzero exit',async t=>{
  const {cwd,write} = fixture(t);
  const capture = code=>{
    write('unit.test.cjs',code);
    const result = spawnSync(process.execPath,['--test','--test-reporter=tap'],{
      cwd,encoding:'utf8',timeout:5000,env:{...process.env,NODE_TEST_CONTEXT:undefined,NODE_OPTIONS:''}
    });
    assert.equal(result.error,undefined);
    assert.equal(result.signal,null);
    assert.equal(result.status,1);
    return result;
  };
  const exited = capture('process.exit(1);');
  assert.match(exited.stdout,/^  exitCode: 1\n  signal: ~$/m);
  const normalFailure = {total:1,passed:0,failed:1};
  assert.deepEqual(testEvidence(exited),normalFailure);
  assert.deepEqual(testEvidence({...exited,stdout:exited.stdout.replace('  signal: ~\n','')}),normalFailure);
  const signalled = capture(`process.kill(process.pid,'SIGKILL');`);
  assert.match(signalled.stdout,/^  exitCode: ~\n  signal: 'SIGKILL'$/m);
  assert.throws(()=>testEvidence(signalled),CheckInterruptedError);
  for (const [name,stdout] of [
    ['status and active signal',signalled.stdout.replace('exitCode: ~','exitCode: 1')],
    ['no status or signal',signalled.stdout.replace("signal: 'SIGKILL'",'signal: ~')],
    ['null status without signal field',signalled.stdout.replace("  signal: 'SIGKILL'\n",'')],
    ['bogus status',exited.stdout.replace('exitCode: 1','exitCode: bogus')],
    ['unknown signal',signalled.stdout.replace("signal: 'SIGKILL'","signal: 'SIGBOGUS'")],
    ['duplicate signal',signalled.stdout.replace("signal: 'SIGKILL'","signal: 'SIGKILL'\n  signal: ~")],
    ['malformed duration header',signalled.stdout.replace('  duration_ms: ', '  not_duration_ms: ')]
  ]) assert.throws(()=>testEvidence({...signalled,stdout}),/Invalid Node TAP result or plan/,name);
});

test('native failing TAP requires the ordered diagnostic header even inside nested test and suite failures',async t=>{
  const {cwd,write} = fixture(t);
  write('unit.test.cjs',`const {test,describe,it}=require('node:test');
    const assert=require('node:assert/strict');
    test('ordinary failure',()=>assert.equal('actual','expected'));
    test('parent test',async t=>{await t.test('child test',()=>{
      throw new Error("multiline context\\n  type: inside detail\\n  exitCode: ~\\n  signal: 'SIGKILL'\\n  not ok 1 literal");
    });});
    describe('parent suite',()=>it('child assertion',()=>assert.deepStrictEqual({msg:'a\\nb'},{msg:'c'})));`);
  const {error,status,signal,stdout} = spawnSync(process.execPath,['--test','--test-reporter=tap'],{
    cwd,encoding:'utf8',timeout:5000,env:{...process.env,NODE_TEST_CONTEXT:undefined,NODE_OPTIONS:''}
  });
  assert.equal(error,undefined);
  assert.equal(signal,null);
  assert.equal(status,1);
  const counts = {total:4,passed:0,failed:4};
  assert.deepEqual(testEvidence({status,stdout}),counts);
  assert.deepEqual(testEvidence({status,stdout:stdout.replace(/^ +location:.*\n/gm,'')}),counts);
  // Locate the native blocks by result and indentation, not test interleaving or timings.
  for (const [name,transform] of [
    ['missing duration',block=>block.replace(/^ +duration_ms:.*\n/m,'')],
    ['non-finite duration',block=>block.replace(/duration_ms: .*/,`duration_ms: ${'9'.repeat(310)}`)],
    ['negative duration',block=>block.replace(/duration_ms: .*/,'duration_ms: -1')],
    ['malformed duration',block=>block.replace(/duration_ms: .*/,'duration_ms: NaN')],
    ['missing type',block=>block.replace(/^ +type:.*\n/m,'')],
    ['malformed type',block=>block.replace(/type: '(test|suite)'/,'type: unknown')],
    ['reordered header',block=>block.replace(/( +duration_ms: .*\n)( +type: .*\n)/,'$2$1')],
    ['missing failure type',block=>block.replace(/^ +failureType: .*\n/m,'')],
    ['invalid failure type',block=>block.replace(/failureType: .*/,'failureType: bogus')],
    ['missing error',block=>block.replace(/^( +)error:.*\n(?:\1  [^\n]*\n)*/m,'')],
    ...['duration_ms: 1',"type: 'test'","failureType: 'testCodeFailure'","location: 'path:1:1'",
      "error: 'extra'",'unexpected: value','1..99'].map(field=>[
      `trailing ${field}`,block=>block.replace(/^( +)\.\.\.$/m,`$1${field}\n$1...`)
    ])
  ]) await t.test(name,()=>{
    for (const label of ['ordinary failure','child test','parent test','child assertion','parent suite']) {
      const pattern = new RegExp(`^( *)not ok \\d+ - ${label}\\n[\\s\\S]*?^\\1  \\.\\.\\.$`,'m');
      const block = stdout.match(pattern)?.[0];
      assert(block,`native diagnostic block for ${label}`);
      const malformed = transform(block);
      assert.notEqual(malformed,block);
      assert.throws(()=>testEvidence({status,stdout:stdout.replace(block,()=>malformed)}),/Invalid Node TAP result or plan/,label);
    }
  });
});

test('malformed native failed TAP cannot authorize an M4 correction before or after review',async t=>{
  for (const final of [false,true]) await t.test(final ? 'final' : 'initial',async sub=>{
    const {write,run,calls,record,active} = fixture(sub);
    const result = await run(({agent})=>{
      if (agent!=='worker') return;
      // A newline in an assertion object key reaches the native reporter as a
      // duplicate top-level diagnostic field; the rest of the TAP is valid.
      write('unit.test.cjs',`require('node:test')('malformed detail',()=>{
        const fs=require('node:fs');
        if (${final} && !fs.existsSync('../first-check')) {fs.writeFileSync('../first-check','1');return;}
        require('node:assert/strict').deepStrictEqual({'item: true\\n  duration_ms':1},{});
      });`);
    });
    assert.equal(result.reason,'invalid_evidence_or_drift');
    assert.equal(record().attempt,1);
    assert.equal(active(),false);
    assert.deepEqual(calls,final ? ['worker-1','reviewer-1'] : ['worker-1']);
  });
});

test('timeout, interruption, prose, missing and empty test evidence never pass',()=>{
  for (const result of [{error:{code:'ETIMEDOUT'},stdout:passingTap},{signal:'SIGTERM',stdout:passingTap},{stdout:'PASS'},{},{stdout:'\n1..0\n# tests 0\n# suites 0\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1\n'}]) {
    assert.throws(()=>testEvidence({status:0,...result}));
  }
});
