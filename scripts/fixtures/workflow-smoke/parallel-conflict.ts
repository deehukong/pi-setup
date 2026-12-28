// Fault injection only in the disposable RPC smoke. Change one projection
// delivered to the managed listener, not upstream's event or saved artifacts.
import type {ExtensionAPI} from '@earendil-works/pi-coding-agent';
import {writeFileSync} from 'node:fs';
import implementation from '../../../extensions/implementation.ts';

export default function parallelConflict(pi:ExtensionAPI) {
  const fault = process.env.WORKFLOW_SMOKE_CONFLICT;
  implementation({...pi,events:{...pi.events,on(topic,handler) {
    if (topic !== 'subagent:async-complete') return pi.events.on(topic,handler);
    return pi.events.on(topic,(event:any)=>{
      const value = event?.workflow?.value;
      if (fault === 'session' && Array.isArray(value) && value.length === 2) {
        const {children} = event.workflowChildren;
        event = {...event,workflowChildren:{...event.workflowChildren,children:[
          {...children[0],sessionFile:children[1].sessionFile},children[1]
        ]}};
      } else if (fault === 'verdict' && value?.key === 'parallel-review' && value.structuredOutput?.verdict === 'approve') {
        event = {...event,workflow:{...event.workflow,value:{...value,
          structuredOutput:{...value.structuredOutput,verdict:'changes_requested'}
        }}};
      } else return handler(event);
      writeFileSync(process.env.WORKFLOW_SMOKE_TEST_LOG+'.fault',fault+'\n',{flag:'a'});
      return handler(event);
    });
  }}});
}
