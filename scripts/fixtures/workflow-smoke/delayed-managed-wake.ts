// Fault injection for the managed RPC smoke only. Deliver the first native
// completion wake before returning its targeted status to the real adapter.
import type {BeforeAgentStartEvent, ExtensionAPI, ExtensionContext} from '@earendil-works/pi-coding-agent';
import implementation from '../../../extensions/implementation.ts';

export default function delayedManagedWake(pi: ExtensionAPI) {
  let spawnReply: string | undefined, targetRunId: string | undefined;
  let wake: (() => void) | undefined, statusReply: (() => void) | undefined;
  let onStart: ((event:BeforeAgentStartEvent, ctx:ExtensionContext) => unknown) | undefined;
  let reportUnrelatedStart: (() => void) | undefined;
  const targeted = new Set<string>();
  let released = false;
  function release() {
    if (released || !wake || !statusReply) return;
    released = true;
    wake();
    statusReply();
  }
  implementation({...pi,
    on(event:any, handler:any) {
      if (event === 'before_agent_start') onStart = handler;
      return pi.on(event,handler);
    },
    registerCommand(name, command) {
      return pi.registerCommand(name,{...command, async handler(args, ctx) {
        await command.handler(args,ctx);
        if (reportUnrelatedStart) {
          reportUnrelatedStart();
          ctx.ui.notify('Fixture: command returned; unrelated start did not settle the native wake', 'info');
        }
      }});
    },
    events:{...pi.events,
    emit(topic, data) {
      const request = data as {method?:string,requestId?:string,params?:{id?:string}} | undefined;
      const reply = `subagents:rpc:v1:reply:${request?.requestId}`;
      if (topic === 'subagents:rpc:v1:request') {
        if (request?.method === 'spawn') spawnReply ??= reply;
        if (request?.method === 'status' && targetRunId && request.params?.id === targetRunId) targeted.add(reply);
      }
      pi.events.emit(topic,data);
    },
    on(topic, handler) {
      return pi.events.on(topic,data => {
        if (topic === spawnReply) targetRunId = (data as {data?:{details?:{runId:string}}})?.data?.details?.runId;
        if (!released && targeted.delete(topic)) {
          statusReply = () => handler(data);
          release();
        } else return handler(data);
      });
    }
  }});
  pi.on('before_agent_start', (event, ctx) => {
    if (event.messageType !== 'custom' || event.message.customType !== 'subagent-notify') return;
    const runs = (event.message.details as {runs?:{runId:string}[]} | undefined)?.runs;
    if (!runs?.some(run => run.runId === targetRunId)) return;
    wake = () => ctx.ui.notify('Fixture: native wake started before targeted status reply', 'info');
    // Test the guard's response to an unrelated start without starting a real
    // second turn. The original native wake is still waiting on its model.
    reportUnrelatedStart = () => onStart?.({...event,messageType:'user',prompt:'Synthetic unrelated start event'},ctx);
    release();
  });
}
