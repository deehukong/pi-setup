// Fault injection for the managed RPC smoke only. Still dispatch to upstream;
// drop just its spawn acknowledgement on the adapter's public event listener.
import type {ExtensionAPI} from '@earendil-works/pi-coding-agent';
import implementation from '../../../extensions/implementation.ts';

export default function lostSpawnReply(pi: ExtensionAPI) {
  let spawnReply: string | undefined;
  implementation({...pi, events:{...pi.events,
    emit(topic, data) {
      const request = data as {method?:string,requestId?:string} | undefined;
      if (topic === 'subagents:rpc:v1:request' && request?.method === 'spawn') {
        spawnReply = `subagents:rpc:v1:reply:${request.requestId}`;
      }
      pi.events.emit(topic,data);
    },
    on(topic, handler) {
      return pi.events.on(topic,data => {
        if (topic !== spawnReply) return handler(data);
      });
    }
  }});
}
