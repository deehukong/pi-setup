import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';

export async function runManagedRpc({pi, extension, project, env, task, revision, approved, id='managed-smoke',
  releaseLateWorker, releaseParentWrite, forbiddenDiagnostic, milestone, resume=false, continuous, parallel}) {
  const child = spawn(process.execPath, [pi, '--mode', 'rpc', '-e', extension], {
    cwd:project, env, stdio:['pipe', 'pipe', 'pipe'], timeout:90000
  });
  const result = once(child, 'close');
  const stream = createInterface({input:child.stdout, crlfDelay:Infinity});
  let stderr = '', prompt, terminal, response, failure, retryBlocked;
  const notices = [], progress = [];
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
  child.stdin.on('error', error => { failure ??= error; });
  const send = data => child.stdin.write(JSON.stringify(data) + '\n');
  stream.on('line', line => {
    try {
      const entry = JSON.parse(line);
      if (entry.type==='extension_ui_request' && entry.method==='setStatus' && entry.statusKey==='pi-setup.progress') {
        progress.push(entry.statusText ?? null);
      } else if (entry.type === 'extension_ui_request' && entry.method === 'confirm') {
        assert(!prompt, 'Duplicate confirmation');
        assert.equal(entry.title, parallel ? 'Approve parallel milestone?' : continuous ? 'Approve continuous milestone?' : milestone ? 'Approve managed milestone?' : 'Approve managed implementation?');
        if (resume) assert.match(entry.message,/resume/i);
        const scope = (parallel ?? continuous)?.scope ?? (milestone ? [`Milestone: ${id}. Run only task: ${task}.`, JSON.stringify(milestone.plan),
          milestone.planDigest, `Shared corrections remaining: ${milestone.remaining} of 2`, `milestones/${id}.report.json`]
          : [`Task ID: ${id}`, task]);
        const disclosure = milestone?.plan.checks ? [milestone.plan.checks, 'pytest', 'swiftc', 'model charges', 'after approval'] : parallel || continuous ? ['node --test --test-reporter=tap'] : [
          'node --test --test-reporter=tap (before review and after approval; up to 2 correction rounds)', 'model charges',
          'The Reviewer and its model provider receive changed text and paths', 'may retain this context'];
        if (parallel) for (const detail of [/charges/i,/reviewer/i,/retain/i,/worktree/i,/stag/i,/integrat/i,/hook/i,/single.use|one.shot/i]) {
          assert.match(entry.message,detail);
        }
        if (continuous) for (const detail of [/charges/i,/retain/i,/correction/i,/reviewer/i,/overshoot|exceed/i,/token/i]) {
          assert.match(entry.message,detail);
        }
        for (const text of [...scope, project, revision,...disclosure]) {
          assert(entry.message.includes(text), `Confirmation omitted ${text}`);
        }
        prompt = entry;
        send({type:'extension_ui_response', id:entry.id, confirmed:approved});
      } else if (entry.type === 'extension_ui_request' && entry.method === 'notify') {
        notices.push(entry.message);
        if (releaseParentWrite && entry.message === 'Fixture: command returned; unrelated start did not settle the native wake') {
          assert.match(terminal ?? '',/^Managed implementation approved:/);
          releaseParentWrite();
        } else if ((parallel ? /^Parallel milestone (approved|blocked):/ : continuous ? /^Continuous milestone (approved|paused|blocked):/ : /^Managed (implementation|milestone) (approved|paused|blocked):/).test(entry.message)) {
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
  const message = (parallel ?? continuous)?.message ?? (resume ? `/pi-resume ${id}` : `/${milestone ? 'pi-milestone' : 'pi-implement'} ${id} ${task}`);
  send({id:'managed', type:'prompt', message});
  const [code, signal] = await result;
  assert(!forbiddenDiagnostic || ![stderr,...notices].some(text=>text.includes(forbiddenDiagnostic)),
    'Sensitive settings content was exposed in a diagnostic');
  const diagnostic = JSON.stringify({code, signal, stderr, notices});
  assert.ifError(failure);
  assert.equal(code, 0, diagnostic);
  assert(response?.success && prompt && terminal && (!releaseLateWorker || retryBlocked), diagnostic);
  assert(progress.length>=2 && progress.at(-1)===null,'M18: missing progress or cleanup');
  const lines = progress.filter(Boolean).join('\n');
  assert.match(lines,/Preflight.*elapsed \d+s/);
  assert.doesNotMatch(lines,/FIXTURE|worker-write|private-|[a-f0-9]{16}|\//);
  if (!approved) assert.doesNotMatch(lines,/Worker|Reviewer|Initial check/);
  if (/ approved:/.test(terminal)) assert.match(lines,/Worker.*Initial check.*Reviewer.*Final check/s);
  if (/ approved:/.test(terminal) && !milestone && !parallel && !continuous) assert.match(lines,/Worker.*2 corrections remaining/);
  return {terminal, notices, progress};
}
