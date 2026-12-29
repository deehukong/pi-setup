import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';

export const syntheticSettingsMarker = '!KEY123!';

const reviewerTools = new Set(['read', 'grep', 'find', 'ls', 'watchdog_diff', 'contact_supervisor', 'subagent_wait', 'structured_output']);
const gateReport = 'Synthetic gate review report\n\n```acceptance-report\n' + JSON.stringify({
  criteriaSatisfied:[{id:'criterion-1', status:'satisfied', evidence:'Returned the synthetic review report.'}],
  changedFiles:[], testsAddedOrUpdated:[],
  commandsRun:[{command:'node ./finite-check.mjs', result:'not-run', summary:'Verification is host-owned.'}],
  validationOutput:['No command was run by the Reviewer; host verification follows this report.'],
  residualRisks:[], noStagedFiles:true, diffSummary:'No changes', reviewFindings:['No findings']
}) + '\n```';

// OpenAI-compatible SSE, but only on loopback. Record only tool names and
// fixture observations, not request bodies, prompts, or headers.
export async function startMockProvider({managed = false, milestone = false, reportUsage, beforeReview = () => {}, planReply, scenarioReply, parentReply} = {}) {
  const typedReply = scenarioReply ?? planReply;
  const requests = [];
  let reviews = 0;
  let parentRequests = 0;
  let lateParentRejected = false;
  let delayedParent;
  let successfulParentRejected = false;
  let lateWorker;
  let lateStarted = false;
  const errors = [];
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/chat/completions');
      const {model, messages, stream, tools} = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString());
      assert.equal(stream, true);
      let delta;
      if (model === 'parent') {
        parentRequests++;
        if (parentReply) delta = parentReply(messages);
        else assert(messages.some(message => /Workflow run:/.test(JSON.stringify(message.content))), 'Unexpected parent prompt');
        if (lateStarted || delayedParent) {
          const result = messages.find(message => message.role === 'tool');
          if (!result && (lateStarted || !delayedParent.sent)) {
            assert(tools.some(tool=>tool.function.name==='write'), 'Expected inherited parent write tool');
            if (!lateStarted) {
              delayedParent.sent = true;
              await delayedParent.promise;
            }
            const path = lateStarted ? 'late-parent-write.txt' : 'successful-parent-write.txt';
            delta = {tool_calls:[{index:0,id:'fixture_late_parent',type:'function',function:{name:'write',
              arguments:JSON.stringify({path,content:'must not be written'})}}]};
          } else if (result) {
            assert.match(result.content,/Managed implementation owns this transition/);
            if (lateStarted) lateParentRejected = true;
            else successfulParentRejected = true;
          }
        }
        delta ??= {content:'Synthetic completion acknowledged.'};
      } else {
        assert.equal(model, 'child');
        const users = messages.filter(message => message.role === 'user');
        const task = JSON.stringify(users[0]?.content);
        const revision = managed ? /Review revision ([a-f0-9]{64})\./.exec(task)?.[1] : undefined;
        const second = milestone && task.includes('FIXTURE:managed-second');
        const marker = scenarioReply ? 'scenario-child' : planReply ? (revision ? 'plan-review' : 'plan-draft') : managed ? (task.includes('FIXTURE:managed') &&
          (revision ? 'reviewer' : task.includes('Implement the requested change') ?
            (task.includes('FIXTURE:managed-lost')?'late-worker':task.includes('FIXTURE:managed-preflight')?'settings-worker':'worker') : undefined)) :
          task.match(/FIXTURE:(worker|reviewer|gate-ok|gate-malformed|gate-invalid)\b/)?.[1];
        assert(marker, 'Missing synthetic child marker');
        assert.equal(users.length, 1, 'Unexpected inherited user turns');
        const inventory = tools.map(tool => tool.function.name).sort();
        const toolResults = messages.filter(message => message.role === 'tool');
        const turn = toolResults.length;
        const request = {marker, inventory, turn};
        requests.push(request);
        const call = (name, args) => ({tool_calls:[{
          index:0, id:`fixture_${marker}_${turn}`, type:'function', function:{name, arguments:JSON.stringify(args)}
        }]});
        if (typedReply) {
          const content = users[0].content;
          assert(typeof content==='string' || (Array.isArray(content) && content.length===1 &&
            content[0].type==='text' && typeof content[0].text==='string'), 'Expected a text-only child request');
          delta = await typedReply({task:typeof content==='string' ? content : content[0].text,revision,inventory,turn,toolResults,call});
        } else if (marker === 'worker' || marker === 'late-worker' || marker === 'settings-worker') {
          assert(inventory.includes('write') && inventory.includes('structured_output'));
          if (turn === 0) {
            if (milestone) {
              assert.equal(second, reviews === 2);
              assert.equal(task.includes('FIXTURE:managed-first'), !second);
              if (reviews === 1) assert.match(task, /Recheck the first fixture/);
            }
            if (marker === 'late-worker') {
              assert(lateWorker, 'Late worker not armed');
              lateStarted = true;
              await lateWorker.promise;
            }
            delta = marker==='settings-worker' ? call('write', {path:'.pi/settings.json', content:syntheticSettingsMarker}) :
              call('write', {path:marker==='late-worker'?'late-worker-write.txt':second?'z-second.txt':'worker-write.txt', content:'written by fixture worker'});
          }
          if (turn === 1) {
            assert.match(JSON.stringify(toolResults[0].content), /wrote/i);
            delta = call('structured_output', {value:{status:'completed'}});
          }
        } else {
          assert(inventory.includes('read'));
          assert(inventory.every(name => reviewerTools.has(name)), `Unexpected Reviewer tool: ${inventory}`);
          if (marker === 'reviewer') {
            assert(inventory.includes('structured_output'));
            if (turn === 0) {
              if (managed) {
                assert.match(task, /Host node --test: 1\/1 passed, no skips/);
                const text = typeof users[0].content==='string' ? users[0].content : users[0].content.map(part=>part.text).join('\n');
                const changes = JSON.parse(text.slice(text.lastIndexOf('\n')+1));
                if (milestone) {
                  assert.equal(second, reviews === 2);
                  assert.match(text, /FIXTURE:managed-first/);
                  assert.deepEqual(changes.map(change=>change.path), second ? ['worker-write.txt','z-second.txt'] : ['worker-write.txt']);
                  if (second) assert.deepEqual(changes[1].worktreeEdits,changes[0].worktreeEdits);
                }
                const [change] = changes;
                assert.equal(change.path, 'worker-write.txt');
                assert.equal(change.headMode, null);
                assert.equal(change.indexMode, null);
                assert.deepEqual(change.worktreeEdits,[{line:1,remove:[],insert:['written by fixture worker']}]);
                request.receivedEffectiveChange = true;
                beforeReview(revision, ++reviews);
              }
              delta = call('write', {path:'reviewer-write.txt', content:'should not be written'});
            }
            if (turn === 1) {
              request.rejectedWrite = toolResults[0].content;
              assert.match(request.rejectedWrite, /(?:not found|unknown tool)/i);
              const value = milestone && reviews === 1 ? {verdict:'changes_requested', revision, findings:'Recheck the first fixture.'} :
                managed ? {verdict:'approve', revision, findings:'Synthetic fixture is correct.'} : {verdict:'approved'};
              delta = call('structured_output', {value});
            }
          } else {
            assert(!inventory.includes('structured_output'));
            if (turn === 0) delta = {content:gateReport};
          }
        }
      }
      assert(delta, `Unexpected model turn: ${JSON.stringify(requests.slice(-2))}`);
      res.writeHead(200, {'content-type':'text/event-stream'});
      const send = (update, finish_reason) => res.write('data: ' + JSON.stringify({
        id:'fixture', object:'chat.completion.chunk', created:1, model,
        ...(reportUsage?.() && finish_reason ? {usage:{prompt_tokens:500,completion_tokens:110,total_tokens:610}} : {}),
        choices:[{index:0, delta:update, finish_reason}]
      }) + '\n\n');
      send({role:'assistant', ...delta}, null);
      send({}, delta.tool_calls ? 'tool_calls' : 'stop');
      res.end('data: [DONE]\n\n');
    } catch (error) {
      errors.push(error);
      res.writeHead(400, {'content-type':'application/json'}).end(JSON.stringify({error:{message:error.message}}));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    baseUrl:`http://127.0.0.1:${server.address().port}/v1`,
    verify(expected = managed ? 'managed' : 'contract') {
      assert.deepEqual(errors.map(error => error.message), []);
      if (typedReply) return [...requests];
      const children = [['worker', 0], ['worker', 1], ['reviewer', 0], ['reviewer', 1]];
      const preflight = [...children,['settings-worker',0],['settings-worker',1]];
      const gates = [['gate-ok', 0], ['gate-malformed', 0], ['gate-invalid', 0]];
      assert.deepEqual(requests.map(({marker, turn}) => [marker, turn]), expected==='declined' ? [] :
        expected==='milestone' ? [...children,...children,...children] :
        expected==='managed' ? children : expected==='preflight' ? preflight :
        expected==='lost' ? [...preflight,['late-worker',0],['late-worker',1]] : [...children,...gates]);
      if (expected === 'declined') assert.equal(parentRequests, 0);
      if (expected === 'managed' && delayedParent) {
        assert(successfulParentRejected, 'Successful late parent did not attempt a blocked write');
        delayedParent = undefined;
      }
      if (expected === 'lost') assert(lateParentRejected, 'Late parent did not attempt a blocked write');
      return [...requests];
    },
    holdSuccessfulParent() {
      delayedParent = Promise.withResolvers();
      return delayedParent.resolve;
    },
    holdLateWorker() {
      lateWorker = Promise.withResolvers();
      return lateWorker.resolve;
    },
    get parentRequests() { return parentRequests; },
    get requestCount() { return requests.length + parentRequests + errors.length; },
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
  };
}
