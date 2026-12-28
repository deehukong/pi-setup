import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';

export async function runManagedRpc({pi, extension, project, env, task, revision, approved, id='managed-smoke',
  releaseLateWorker, releaseParentWrite, forbiddenDiagnostic, milestone, resume=false}) {
  const child = spawn(process.execPath, [pi, '--mode', 'rpc', '-e', extension], {
    cwd:project, env, stdio:['pipe', 'pipe', 'pipe'], timeout:90000
  });
  const result = once(child, 'close');
  const lines = createInterface({input:child.stdout, crlfDelay:Infinity});
  let stderr = '', prompt, terminal, response, failure, retryBlocked;
  const notices = [];
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
  child.stdin.on('error', error => { failure ??= error; });
  const send = data => child.stdin.write(JSON.stringify(data) + '\n');
  lines.on('line', line => {
    try {
      const entry = JSON.parse(line);
      if (entry.type === 'extension_ui_request' && entry.method === 'confirm') {
        assert(!prompt, 'Duplicate confirmation');
        assert.equal(entry.title, milestone ? 'Approve managed milestone?' : 'Approve managed implementation?');
        if (resume) assert.match(entry.message,/resume/i);
        const scope = milestone ? [`Milestone: ${id}. Run only task: ${task}.`, JSON.stringify(milestone.plan),
          milestone.planDigest, `Shared corrections remaining: ${milestone.remaining} of 2`, `milestones/${id}.report.json`]
          : [`Task ID: ${id}`, task];
        for (const text of [...scope, project, revision,
          'node --test --test-reporter=tap (before review and after approval; up to 2 correction rounds)', 'model charges',
          'The Reviewer and its model provider receive changed text and paths', 'may retain this context']) {
          assert(entry.message.includes(text), `Confirmation omitted ${text}`);
        }
        prompt = entry;
        send({type:'extension_ui_response', id:entry.id, confirmed:approved});
      } else if (entry.type === 'extension_ui_request' && entry.method === 'notify') {
        notices.push(entry.message);
        if (releaseParentWrite && entry.message === 'Fixture: command returned; unrelated start did not settle the native wake') {
          assert.match(terminal ?? '',/^Managed implementation approved:/);
          releaseParentWrite();
        } else if (/^Managed (implementation|milestone) (approved|paused|blocked):/.test(entry.message)) {
          if (!releaseLateWorker) {
            terminal = entry.message;
            if (!releaseParentWrite) child.stdin.end();
          } else if (!terminal) {
            terminal = entry.message;
            assert.match(terminal,/Child evidence uncertain/);
            send({id:'retry',type:'prompt',message:'/pi-implement other-task Unexpected new managed request'});
          } else {
            assert.match(entry.message,/Prior dispatch is uncertain/);
            retryBlocked = true;
            // Only now let the real late child finish and wake the parent.
            releaseLateWorker();
          }
        }
      } else if (entry.type === 'extension_ui_request') {
        assert(!['select', 'input', 'editor'].includes(entry.method), `Unexpected UI request: ${entry.method}`);
      } else if (entry.type === 'agent_settled' && (retryBlocked || (terminal && releaseParentWrite))) {
        child.stdin.end();
      } else if (entry.type === 'response' && entry.id === 'managed') {
        response = entry;
        assert(entry.success, entry.error);
      }
    } catch (error) {
      failure ??= error;
      child.stdin.end();
      releaseLateWorker?.();
      releaseParentWrite?.();
    }
  });
  const message = resume ? `/pi-resume ${id}` : `/${milestone ? 'pi-milestone' : 'pi-implement'} ${id} ${task}`;
  send({id:'managed', type:'prompt', message});
  const [code, signal] = await result;
  assert(!forbiddenDiagnostic || ![stderr,...notices].some(text=>text.includes(forbiddenDiagnostic)),
    'Sensitive settings content was exposed in a diagnostic');
  const diagnostic = JSON.stringify({code, signal, stderr, notices});
  assert.ifError(failure);
  assert.equal(code, 0, diagnostic);
  assert(response?.success && prompt && terminal && (!releaseLateWorker || retryBlocked), diagnostic);
  return {terminal, notices};
}
