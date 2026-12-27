import {realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import type {ExtensionAPI,ExtensionContext} from '@earendil-works/pi-coding-agent';

// Loaded explicitly by Pi, not installed. Pi supplies the extension's peer
// dependencies. Use the published preflight export, never spawn a child.
async function inspectAgents(pi:ExtensionAPI,ctx:ExtensionContext,availableModels:ReturnType<ExtensionContext['modelRegistry']['getAvailable']>,{children,planner}:ProbeInput) {
  const root = join(process.env.PI_CODING_AGENT_DIR!,'npm');
  const resolve = createRequire(join(root,'package.json')).resolve;
  const api = resolve('pi-subagents/preflight');
  if (!api.startsWith(join(root,'node_modules/pi-subagents')+'/')) throw new Error('Unexpected preflight source');
  const {resolveSubagentLaunchContract} = await import(api);
  const agents:Record<string,unknown> = {};
  for (const agent of children) {
    const result = await resolveSubagentLaunchContract({
      agent, agentScope:'user', projectTrusted:false, context:'fresh', cwd:ctx.cwd,
      task:'Verify role configuration', availableModels, runtimeSnapshotHost:pi,
      knownProviders:()=>ctx.modelRegistry.getAll().map(model=>model.provider)
    });
    if (!result.ok) continue;
    const {model,thinking,agent:{source,filePath}} = result.contract;
    agents[agent] = {model,thinking,source,expectedPath:agent==='planner' ? atPath(filePath,planner) : undefined};
  }
  return agents;
}

type ProbeInput = {
  children:string[];
  checkout:string;
  checkoutSource:string;
  entry:string;
  planner:string;
  commands:{name:string;source:'prompt' | 'skill';file:string}[];
};

function atPath(path:string | undefined, expected:string) {
  try { return !!path && isAbsolute(path) && realpathSync.native(path) === realpathSync.native(expected); }
  catch { return false; }
}

function inspectPortableCommands(pi:ExtensionAPI,{checkout,checkoutSource,commands:expected}:ProbeInput) {
  const commands = pi.getCommands();
  return Object.fromEntries(expected.map(({name,source,file})=>{
    const matches = commands.filter(command=>command.name===name);
    if (!matches.length) return [name,'missing'];
    if (matches.length !== 1 || matches[0].source === 'extension') return [name,'shadowed'];
    const [command] = matches;
    const info = command.sourceInfo;
    const correct = command.source === source && info?.scope === 'user' && info.origin === 'package' &&
      info.source === checkoutSource && atPath(info.baseDir,checkout) && atPath(info.path,join(checkout,file));
    return [name,correct ? 'package' : 'wrong-source'];
  }));
}

async function inspectStartup(pi:ExtensionAPI,ctx:ExtensionContext,input:ProbeInput) {
  const tool = pi.getAllTools().find(item => item.name === 'subagent');
  const command = pi.getCommands().find(item => item.name === 'subagents-doctor' && item.source === 'extension');
  const available = ctx.modelRegistry.getAvailable();
  const windows:Record<string,number> = {};
  for (const model of available) windows[`${model.provider}/${model.id}`] = model.contextWindow;
  const status = {
    agents:null as Record<string,unknown> | null,
    tool:atPath(tool?.sourceInfo?.path,input.entry),
    active:pi.getActiveTools().includes('subagent'),
    command:atPath(command?.sourceInfo?.path,input.entry),
    model:ctx.model && `${ctx.model.provider}/${ctx.model.id}`,
    thinking:pi.getThinkingLevel(), windows
  };
  if (status.tool && status.command && status.active) {
    try { status.agents = await inspectAgents(pi,ctx,available,input); }
    catch { status.agents = null; }
  }
  return status;
}

export default function probe(pi:ExtensionAPI) {
  const input:ProbeInput = JSON.parse(process.env.PI_SETUP_PROBE_INPUT!);
  let startup:Awaited<ReturnType<typeof inspectStartup>> | undefined;
  pi.on('session_start', async (_event, ctx) => {
    startup = await inspectStartup(pi,ctx,input);
  });
  // Command discovery at session_start is premature: Pi applies contributions
  // from resources_discover next. RPC stdin EOF disposes the bound session.
  pi.on('session_shutdown', event => {
    if (event.reason !== 'quit' || !startup) return;
    const resources = inspectPortableCommands(pi,input);
    // Only reviewed command names and status labels, never their paths or text.
    process.stdout.write(`PI_SETUP_PROBE:${JSON.stringify({...startup,resources})}\n`);
  });
}
