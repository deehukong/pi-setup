import {createRequire} from 'node:module';
import {join} from 'node:path';
import type {ExtensionAPI,ExtensionContext} from '@earendil-works/pi-coding-agent';

// Loaded explicitly by Pi, not installed. Pi supplies the extension's peer
// dependencies. Use the published preflight export, never spawn a child.
async function inspectAgents(pi:ExtensionAPI,ctx:ExtensionContext,availableModels:ReturnType<ExtensionContext['modelRegistry']['getAvailable']>) {
  const root = join(process.env.PI_CODING_AGENT_DIR!,'npm');
  const resolve = createRequire(join(root,'package.json')).resolve;
  const api = resolve('pi-subagents/preflight');
  if (!api.startsWith(join(root,'node_modules/pi-subagents')+'/')) throw new Error('Unexpected preflight source');
  const {resolveSubagentLaunchContract} = await import(api);
  const agents:Record<string,unknown> = {};
  for (const agent of JSON.parse(process.env.PI_SETUP_ROLES!)) {
    const result = await resolveSubagentLaunchContract({
      agent, agentScope:'user', projectTrusted:false, context:'fresh', cwd:ctx.cwd,
      task:'Verify role configuration', availableModels, runtimeSnapshotHost:pi,
      knownProviders:()=>ctx.modelRegistry.getAll().map(model=>model.provider)
    });
    if (!result.ok) continue;
    const {model,thinking,agent:{source,filePath}} = result.contract;
    agents[agent] = {model,thinking,source,filePath:agent==='planner' ? filePath : undefined};
  }
  return agents;
}

export default function probe(pi:ExtensionAPI) {
  pi.on('session_start', async (_event, ctx) => {
    const tool = pi.getAllTools().find(item => item.name === 'subagent');
    const command = pi.getCommands().find(item => item.name === 'subagents-doctor');
    const available = ctx.modelRegistry.getAvailable();
    const windows:Record<string,number> = {};
    for (const model of available) windows[`${model.provider}/${model.id}`] = model.contextWindow;
    const status = {
      agents:null as Record<string,unknown> | null,
      tool:tool?.sourceInfo?.path,
      active:pi.getActiveTools().includes('subagent'),
      command:Boolean(command && command.sourceInfo?.path === tool?.sourceInfo?.path),
      model:ctx.model && `${ctx.model.provider}/${ctx.model.id}`,
      thinking:pi.getThinkingLevel(), windows
    };
    if (status.command && status.active) {
      try { status.agents = await inspectAgents(pi,ctx,available); }
      catch { status.agents = null; }
    }
    // No provider, session, prompt, error or full launch contract serialization.
    process.stdout.write(`PI_SETUP_PROBE:${JSON.stringify(status)}\n`);
  });
}
