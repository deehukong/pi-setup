import {spawnSync} from 'node:child_process';
import {accessSync, constants, existsSync, realpathSync, statSync} from 'node:fs';
import {delimiter, isAbsolute, join, sep} from 'node:path';
import {safeDirectory} from './transactions.mjs';
import {checkout as setupRoot} from '../config/paths.mjs';

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch { return false; }
}

function callerPathEntries() {
  const path = process.env.PATH;
  if (path === undefined) return;
  let folders = path.split(delimiter);
  if (!folders.every(isAbsolute)) {
    const cwd = process.cwd();
    if (cwd.includes(delimiter)) throw new Error('Cannot preserve relative PATH from this working directory; use absolute PATH entries');
    const prefix = cwd.endsWith(sep) ? cwd : cwd + sep;
    // Empty entries mean the caller directory.
    folders = folders.map(folder => isAbsolute(folder) ? folder : prefix + folder);
  }
  return folders.map(folder => {
    if (!folder.split(sep).includes('..')) return folder;
    // Node launchers can normalize '..' lexically. Resolve the directory by
    // filesystem traversal first, for both direct lookup and child PATH.
    let resolved;
    try { resolved = realpathSync.native(folder); }
    catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return folder;
      throw error;
    }
    if (resolved.includes(delimiter)) throw new Error('Cannot preserve PATH: resolved directory contains the PATH delimiter');
    return resolved;
  });
}

export function onPath(name) {
  for (const folder of callerPathEntries() ?? []) {
    const file = (folder.endsWith(sep) ? folder : folder + sep) + name;
    if (executable(file)) return file;
  }
}

export function managedPi(root) {
  const bin = safeDirectory(join(root,'node_modules','.bin'));
  const pi = join(bin,'pi');
  if (!executable(pi) || !realpathSync(pi).startsWith(realpathSync(root) + sep)) {
    throw new Error('Incomplete or redirected private Pi installation; inspect pi-setup/runtime before retrying');
  }
  return pi;
}

export function findPi(dir) {
  const installed = onPath('pi');
  if (installed) return installed;
  const root = safeDirectory(join(dir,'pi-setup','runtime'));
  if (existsSync(root)) return managedPi(root);
}

// Never run a shell or echo unrestricted provider, npm, extension or RPC output.
// Use a neutral cwd and a process-scoped target even for Pi package commands.
export function execute(dir, program, args, label, install=false, probe) {
  if (!program) throw new Error(`${label}: required executable missing`);
  const env = {...process.env, PI_CODING_AGENT_DIR:dir, NO_COLOR:'1'};
  const path = callerPathEntries();
  if (path) env.PATH = path.join(delimiter);
  if (!install) env.PI_OFFLINE = '1';
  if (probe) env.PI_SETUP_PROBE_INPUT = JSON.stringify(probe);
  const result = spawnSync(program,args,{
    env, cwd:'/', encoding:'utf8', stdio:['ignore','pipe','pipe'],
    timeout:install ? 180000 : 30000, killSignal:'SIGKILL', maxBuffer:4*1024*1024
  });
  if (result.error || result.status !== 0) {
    throw new Error(`${label} failed (${result.error?.code ?? result.signal ?? result.status}); inspect the installation locally, then retry`);
  }
  return result;
}

export function checkVersion(dir, pi, expected) {
  const version = execute(dir,pi,['--version'],'Pi version check').stdout.trim();
  if (version !== expected) throw new Error(`Incompatible Pi version; select ${expected} using your package manager. Pi was not replaced.`);
}

export function availableModels(dir, pi=findPi(dir)) {
  const args = ['--agent-dir',dir,'--offline','--no-approve','--no-extensions','--list-models'];
  const {stdout} = execute(dir,pi,args,'Offline Pi catalog');
  const models = new Set();
  const [header,...rows] = stdout.trim().split('\n');
  if (!/^provider\s+model\b/i.test(header)) return models;
  for (const row of rows) {
    const [provider,id] = row.trim().split(/\s+/);
    if (provider && id) models.add(`${provider}/${id}`);
  }
  return models;
}

export function checkRuntime(dir, pi, entry, tiers, builtins, {checkoutSource,userPlanner,commands}) {
  const args = ['--agent-dir',dir,'--offline','--no-approve','--no-context-files','--no-session',
    '--no-mcp','--mode','rpc','-e',join(import.meta.dirname,'probe.ts')];
  const children = Object.values(tiers).flatMap(tier=>Object.values(tier.roles).flat()).filter(name=>name!=='supervisor');
  const checkout = realpathSync(setupRoot);
  const planner = join(userPlanner ? dir : checkout,'agents/planner.md');
  const {stdout,stderr} = execute(dir,pi,args,'Fresh Pi runtime',false,{children,checkout,checkoutSource,entry,planner,commands});
  const prefix = 'PI_SETUP_PROBE:';
  const lines = `${stdout}\n${stderr}`.split('\n').filter(line => line.startsWith(prefix));
  if (lines.length !== 1) throw new Error('Missing or ambiguous Pi runtime probe');
  let report;
  try { report = JSON.parse(lines[0].slice(prefix.length)); }
  catch { throw new Error('Invalid Pi runtime response'); }
  if (report?.tool !== true || report.command !== true) {
    throw new Error('pi-subagents is installed but its tool or doctor command is missing or shadowed');
  }
  if (report.active !== true) throw new Error('subagent tool discovered but inactive in fresh Pi runtime');
  if (children.length && !report.agents) throw new Error('Runtime subagent preflight API unavailable; check the pinned Pi packages');
  for (const {name} of commands) {
    const status = report.resources?.[name];
    if (status === 'package') continue;
    const reason = status === 'shadowed' ? 'shadowed or ambiguous' : status === 'wrong-source' ? 'not from the expected user package' : 'missing or unverified';
    throw new Error(`Runtime /${name} ${reason}; inspect commands and package sources locally, then retry`);
  }
  const origins = [];
  for (const {model,contextWindow,roles} of Object.values(tiers)) {
    if (report.windows?.[model] !== contextWindow) throw new Error(`Runtime model unavailable or context stale: ${model}`);
    for (const [level,names] of Object.entries(roles)) {
      for (const name of names) {
        if (name==='supervisor') {
          if (report.model !== model || report.thinking !== level) throw new Error('Stale runtime supervisor model or thinking level');
          continue;
        }
        const agent = report.agents?.[name];
        if (!['builtin','user','package'].includes(agent?.source)) {
          throw new Error(`Runtime subagent ${name} missing or blocked in user scope; check /subagents-doctor in a fresh Pi session`);
        }
        if (builtins.includes(name) && agent.source!=='builtin') {
          throw new Error(`Runtime subagent ${name} shadows the expected pi-subagents built-in`);
        }
        if (![model,`${model}:${level}`].includes(agent.model) || agent.thinking !== level) {
          throw new Error(`Stale runtime subagent mapping: ${name}`);
        }
        if (name==='planner' && (agent.source !== (userPlanner ? 'user' : 'package') || agent.expectedPath !== true)) {
          throw new Error('Unexpected runtime Planner origin');
        }
        origins.push(`${name} (${agent.source})`);
      }
    }
  }
  if (origins.length) console.log(`PASS fresh user scope: ${origins.join(', ')}`);
}
