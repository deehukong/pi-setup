// Only local commands and rejected resumes belong here. Explicitly fail on
// confirmation, provider traffic or a change to the project's managed state.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {digest} from '../../../workflows/gates.mjs';

export async function inspect({pi,extension,env,project,provider,fingerprint},message,expected) {
  const root = join(env.PI_CODING_AGENT_DIR,'pi-setup','implementation',digest(project));
  const snapshot = () => ({
    revision:fingerprint(), requests:provider.requestCount,
    tests:existsSync(env.WORKFLOW_SMOKE_TEST_LOG) && readFileSync(env.WORKFLOW_SMOKE_TEST_LOG,'utf8'),
    privateState:existsSync(root) && readdirSync(root,{recursive:true,withFileTypes:true}).map(file=>{
      const path = join(file.parentPath,file.name);
      return [path,file.isDirectory() ? null : digest(readFileSync(path))];
    }).sort()
  });
  const before = snapshot();
  const child = spawn(process.execPath,[pi,'--mode','rpc','-e',extension],{
    cwd:project,env,stdio:['pipe','pipe','pipe'],timeout:30000
  });
  const closed = once(child,'close');
  const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
  const notices = [];
  let response,problem;
  child.stderr.resume();
  child.stdin.on('error',error=>{problem ??= error;});
  lines.on('line',line=>{
    try {
      const entry = JSON.parse(line);
      if (entry.type==='response' && entry.id==='inspect') {
        assert.equal(entry.success,true);
        response = true;
      }
      if (entry.type==='extension_ui_request') {
        assert(!['confirm','select','input','editor'].includes(entry.method),'Unexpected permission request');
        if (entry.method==='notify' && /^(?:Managed (help:|status:|milestone blocked:)|(?:Continuous|Parallel) milestone blocked:)/.test(entry.message)) {
          notices.push(entry.message);
          child.stdin.end();
        }
      }
    } catch (error) { problem ??= error; child.kill(); }
  });
  child.stdin.write(JSON.stringify({id:'inspect',type:'prompt',message})+'\n');
  const [code,signal] = await closed;
  assert.ifError(problem);
  assert.equal(code,0,`Unexpected Pi shutdown: ${signal}`);
  assert(response && notices.length===1,`Missing or duplicate result for ${message}`);
  const [notice] = notices;
  assert.match(notice,expected);
  for (const value of [project,env.PI_CODING_AGENT_DIR,'sensitive-fixture','FIXTURE:','worker-write.txt','z-second.txt']) {
    assert(!notice.includes(value),'Private data in local command output');
  }
  assert.doesNotMatch(notice,/[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-/);
  assert.deepEqual(snapshot(),before);
  return notice;
}
