import {existsSync, mkdtempSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {parseObject, syncTiers} from '../tiers.mjs';
import {readLocal, readUtf8, withInstallLock} from './transactions.mjs';
import {registration} from './registration.mjs';
import {portableCommands} from './resources.mjs';
import {availableModels, checkRuntime, checkVersion, execute, findPi, managedPi, onPath} from './runtime.mjs';

export const checkout = resolve(import.meta.dirname,'..');
const manifest = join(checkout,'config/dependencies.json');
export const pins = parseObject(readUtf8(manifest),'dependencies.json');

export function validatePlatform(platform=process.platform, node=process.versions.node) {
  const version = /^\d+\.\d+\.\d+$/;
  if (![pins.minimumNode,pins.pi?.version,pins.subagents?.version].every(v => version.test(v)) ||
      pins.pi.package !== '@earendil-works/pi-coding-agent' || pins.subagents.package !== 'pi-subagents' ||
      !Array.isArray(pins.subagents.builtins) || !pins.subagents.builtins.length) {
    throw new Error('Invalid dependency manifest; expected exact versions and known upstream packages');
  }
  if (!pins.platforms.includes(platform)) throw new Error('Supported platforms: macOS and Linux');
  const current = node.split('.').map(Number);
  const minimum = pins.minimumNode.split('.').map(Number);
  const diff = current.map((n,i) => n - minimum[i]).find(n => n !== 0);
  if (diff < 0) throw new Error(`Use Node ${pins.minimumNode} or later`);
}

function inspect({dir,tiers}) {
  return registration({dir,checkout,version:pins.subagents.version,tiers});
}

// No child processes, package manager calls, writes, or auth file access.
export function plan({dir,tiers,adopt}) {
  validatePlatform();
  if (!onPath('git')) throw new Error('Git is required on PATH');
  const guard = inspect({dir,tiers});
  const tierPlan = syncTiers({dir,tiers,adopt,dryRun:true,packagePlanned:true});
  guard.check();
  const pi = findPi(dir);
  const packages = guard.packages;
  const needsExtension = !packages.declared || !packages.installed;
  if ((!pi || needsExtension) && !onPath('npm')) throw new Error('npm is required to install missing dependencies');
  return {pi,packages,tierPlan,needsExtension,guard,
    pending: !pi || needsExtension || !packages.registered || tierPlan.receiptChanged || guard.pending};
}

function installPi(dir, state, guard) {
  const root = join(state,'runtime');
  const stage = mkdtempSync(join(state,'install-'));
  try {
    execute(dir,onPath('npm'),['install','--global=false','--prefix',stage,'--no-save','--no-package-lock',
      '--no-audit','--no-fund','--ignore-scripts',`${pins.pi.package}@${pins.pi.version}`],'Private Pi installation',true);
    checkVersion(dir,managedPi(stage),pins.pi.version);
    if (existsSync(root)) throw new Error('Private runtime appeared during installation; inspect it before resuming');
    guard.check();
    renameSync(stage,root);
    return managedPi(root);
  } finally { rmSync(stage,{recursive:true,force:true}); }
}

function installPackages(dir, pi, state, guard) {
  const file = join(dir,'settings.json');
  const before = readLocal(file);
  if (before !== undefined) {
    const backup = mkdtempSync(join(state,'backup-packages-'));
    writeFileSync(join(backup,'settings.json'),before,{mode:0o600,flag:'wx',flush:true});
    console.log(`Package settings backup: ${backup}`);
  }
  function install(key,source) {
    guard.check();
    // Pi 1.12 package subcommands take --no-approve AFTER the source. The
    // selected agent directory is passed through PI_CODING_AGENT_DIR.
    execute(dir,pi,['install',source,'--no-approve'],'Pi package registration',true);
    guard.installed(key);
  }
  if (!guard.packages.declared || !guard.packages.installed) {
    install('subagents',`npm:${pins.subagents.package}@${pins.subagents.version}`);
  }
  if (!guard.packages.registered) install('checkout',checkout);
}

// Native installation steps are independently verifiable. Resume by inspecting
// the actual installation, not a completion flag that can drift from disk.
export function prepare({dir}, initial) {
  let {pi,guard} = initial;
  guard.check();
  if (pi) {
    checkVersion(dir,pi,pins.pi.version);
    guard.check();
  }
  if (!pi || initial.needsExtension || !guard.packages.registered) {
    withInstallLock(dir,state => {
      guard.check();
      if (findPi(dir) !== pi) throw new Error('Installation changed; preview again');
      if (!pi) {
        pi = installPi(dir,state,guard);
        guard.installedPi(pi);
      }
      guard.check();
      if (initial.needsExtension || !guard.packages.registered) installPackages(dir,pi,state,guard);
    });
  }
  return {pi,guard};
}

const quote = path => "'" + path.replaceAll("'", "'\\''") + "'";

export function verify({dir,tiers,adopt}, {pi,guard}, apply) {
  if (!pi) throw new Error('Pi missing; use bootstrap');
  if (!apply) checkVersion(dir,pi,pins.pi.version);
  guard.check();
  const {packages} = guard;
  if (!packages.installed || !packages.declared || !packages.registered) throw new Error('Registration incomplete; use bootstrap');
  // A diagnostic never changes bootstrap state. On an approved retry the
  // failure may be config drift, so invalidate only the unchanged record.
  const invalidate = () => {
    if (apply && guard.hasVerification) withInstallLock(dir,guard.invalidate);
  };
  let catalog;
  try {
    catalog = availableModels(dir,pi);
    guard.check();
  } catch (error) { invalidate(); throw error; }
  const missing = [...new Set(Object.values(tiers).map(t=>t.model))].filter(model => !catalog.has(model));
  if (missing.length) {
    invalidate();
    console.log(`Pending models: ${missing.join(', ')}. No tier changes applied.`);
    const command = `${quote(pi)} --agent-dir ${quote(dir)}`;
    console.log(`Open Pi, use /login, exit and retry:\n${command}\nTo inspect available models:\n${command} --offline --list-models`);
    return 1;
  }
  let tierOutputs,result;
  try {
    result = syncTiers({dir,tiers,adopt,apply,catalog:()=>{guard.check();return catalog;},
      checkResources:guard.checkResources,onCommit:outputs=>{tierOutputs=outputs;}});
  } catch (error) { invalidate(); throw error; }
  if (result.backup) console.log(`Tier settings backup: ${result.backup}`);
  if (!apply && result.receiptChanged) {
    console.log('Tier settings pending; run bootstrap to reconcile before checking runtime defaults.');
    return 1;
  }
  try {
    if (tierOutputs) guard.committedTiers(tierOutputs);
    else guard.check();
    checkRuntime(dir,pi,packages.entry,tiers,pins.subagents.builtins,{
      checkoutSource:guard.checkoutSource,userPlanner:guard.userPlanner,commands:portableCommands
    });
    guard.check();
    if (apply && guard.pending) withInstallLock(dir,guard.verified);
  } catch (error) {
    invalidate();
    if (apply) console.log('Runtime verification failed; keep completed tier writes, resolve diagnostics and rerun bootstrap.');
    throw error;
  }
  console.log(`PASS fresh user package: ${portableCommands.map(({name})=>`/${name}`).join(', ')}`);
  console.log('PASS fresh runtime: pi-subagents tool active from expected package, doctor command available, supervisor and model windows match.');
  console.log('Preflight only: no child launched, provider inference and child web access not tested.');
  return 0;
}
