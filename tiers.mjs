import {randomUUID} from 'node:crypto';
import {existsSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {checkout} from './config/paths.mjs';
import {reconcile} from './lib/ownership.mjs';
import {usesCheckout} from './lib/packages.mjs';
import {parseObject} from './lib/json.mjs';
export {parseObject};
import {checkIdle, commit, readLocal, readUtf8, receipt, safeDirectory, targetDirectory} from './lib/transactions.mjs';

const levels = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

// Build only the desired leaves. No Pi process or local settings are needed.
function configure(tiers) {
  const roles = new Set();
  const windows = new Map();
  const settings = {};
  const models = {providers:{}};
  requireValid(object(tiers), 'Expected an object of tiers');
  for (const [name, tier] of Object.entries(tiers)) {
    requireValid(object(tier) && object(tier.roles) && Object.keys(tier.roles).length, `${name}: missing roles`);
    const {model, contextWindow} = tier;
    requireValid(typeof model === 'string' && /^[^\s/]+\/[^\s]+$/.test(model), `${name}: expected provider/model`);
    requireValid(Number.isSafeInteger(contextWindow) && contextWindow > 0, `${name}: invalid contextWindow`);
    requireValid(!windows.has(model) || windows.get(model) === contextWindow, `${model}: conflicting context windows`);
    windows.set(model, contextWindow);
    const provider = model.slice(0,model.indexOf('/'));
    const id = model.slice(provider.length+1);
    requireValid(!(provider in Object.prototype) && !(id in Object.prototype), 'Unsafe provider or model');
    const config = models.providers[provider] ??= {modelOverrides:{}};
    config.modelOverrides[id] = {contextWindow};
    for (const [thinking, names] of Object.entries(tier.roles)) {
      requireValid(levels.has(thinking), `Unknown thinking level: ${thinking}`);
      requireValid(Array.isArray(names) && names.length, `${name}/${thinking}: expected a list of roles`);
      for (const role of names) {
        requireValid(typeof role === 'string' && /^[a-z][a-z0-9_-]*$/.test(role) && !(role in Object.prototype), `Invalid role: ${role}`);
        requireValid(!roles.has(role), `Duplicate assignment: ${role}`);
        roles.add(role);
        if (role === 'supervisor') {
          settings.defaultProvider = provider;
          settings.defaultModel = id;
          settings.modelThinkingLevels = {[model]:thinking};
        } else {
          settings.subagents ??= {agentOverrides:{}};
          settings.subagents.agentOverrides[role] = {model,thinking};
        }
      }
    }
  }
  requireValid(roles.has('supervisor'), 'Assign supervisor to exactly one tier');
  return {roles, windows, desired:{'models.json':models,'settings.json':settings}};
}

function previousReceipt(text) {
  if (text === undefined) return {leaves:{},plannerSeeded:false};
  const data = parseObject(text,receipt);
  const valid = data.version === 1 && typeof data.transaction === 'string' && typeof data.plannerSeeded === 'boolean' && object(data.leaves);
  requireValid(valid, 'Invalid ownership receipt');
  for (const [key,hash] of Object.entries(data.leaves)) {
    let parts;
    try { parts = JSON.parse(key); } catch { throw new Error('Invalid ownership key'); }
    requireValid(Array.isArray(parts) && ['settings.json','models.json'].includes(parts[0]) &&
      parts.every(p => typeof p === 'string') && typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash), 'Invalid ownership entry');
  }
  return data;
}

// Static preflight handles the standard user Markdown tree only. The host's
// package/project resolution is a separate runtime check, never a dry-run step.
function agentName(text, filename) {
  const header = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text)?.[1];
  const name = header?.match(/^name:[ \t]*["']?([a-z0-9_-]+)["']?[ \t]*(?:#.*)?\r?$/im)?.[1];
  if (header && !name) throw new Error(`Conflict: ambiguous user-agent name in ${filename}`);
  return name ?? filename.slice(0,-3);
}

function checkAgentNames(root, roles, directory = root) {
  safeDirectory(directory);
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory,{withFileTypes:true})) {
    const path = join(directory,entry.name);
    requireValid(!entry.isSymbolicLink(), `Unsafe user-agent link: ${entry.name}`);
    if (entry.isDirectory()) {
      checkAgentNames(root,roles,path);
      continue;
    }
    if (!entry.name.endsWith('.md') || entry.name.endsWith('.chain.md')) continue;
    if (path === join(root,'planner.md') && roles.has('planner')) continue;
    const name = agentName(readLocal(path),entry.name);
    if (roles.has(name)) throw new Error(`Conflict: user agent ${entry.name} shadows a tier role`);
  }
}

export function userAgentCollisionCheck(dir, tiers) {
  const {roles} = configure(tiers);
  return () => checkAgentNames(join(dir,'agents'),roles);
}

export function syncTiers({dir, tiers, catalog, apply=false, adopt=false, dryRun=false, packagePlanned=false, onStep, onCommit, checkResources}) {
  requireValid(!(dryRun && apply), 'Cannot apply during dry run');
  const {roles, windows, desired} = configure(tiers);
  dir = targetDirectory(dir);
  checkIdle(dir);
  const snapshots = new Map();
  const changes = new Map();
  function load(file) {
    const text = readLocal(join(dir,file));
    snapshots.set(file,text);
    return text;
  }
  const verifyAgents = () => {
    checkAgentNames(join(dir,'agents'),roles);
    checkResources?.();
  };
  verifyAgents();
  const previous = previousReceipt(load(receipt));
  const current = {};
  for (const file of Object.keys(desired)) current[file] = parseObject(load(file) ?? '{}',file);
  const {leaves, notices} = reconcile({current, desired, previous:previous.leaves, adopt});
  for (const [file,data] of Object.entries(current)) {
    if (!isDeepStrictEqual(JSON.parse(snapshots.get(file) ?? '{}'), data)) changes.set(file,JSON.stringify(data,null,2)+'\n');
  }

  // Planner is a one-time seed, never a synchronized Markdown file. Preserve
  // subsequent edits and do not silently reinstall a user-deleted seed.
  let plannerSeeded = previous.plannerSeeded;
  if (roles.has('planner')) {
    const file = 'agents/planner.md';
    const local = load(file);
    const template = readUtf8(join(checkout,file));
    const packaged = (dryRun && packagePlanned) || usesCheckout(current['settings.json'].packages,dir,checkout);
    if (packaged && local !== undefined) notices.push('User Planner shadows package Planner; preserved for explicit migration');
    if (local === undefined && !packaged) {
      requireValid(!plannerSeeded, 'Conflict: previously seeded planner is missing');
      changes.set(file,template);
      plannerSeeded = true;
    } else if (local !== undefined && local !== template) {
      requireValid(plannerSeeded && agentName(local,'planner.md') === 'planner', 'Conflict: existing user planner differs from the template or changed roles');
      notices.push('Preserving locally customized planner');
    }
  }
  if (!dryRun) {
    const available = typeof catalog === 'function' ? catalog(dir) : catalog;
    for (const model of windows.keys()) requireValid(available?.has(model), `Unavailable model ${model}. Check pi --list-models and your login.`);
    // Catalog discovery is an external process. Even a no-op must not report
    // a stale clean result if another writer changed the environment.
    checkIdle(dir);
    verifyAgents();
    for (const [file,text] of snapshots) {
      requireValid(readLocal(join(dir,file)) === text, `Conflict: ${file} changed during discovery`);
    }
  }
  const files = [...changes.keys()];
  const receiptChanged = files.length > 0 || !isDeepStrictEqual(leaves,previous.leaves);
  if (!apply || !receiptChanged) return {files,notices,receiptChanged};
  const next = {version:1,transaction:randomUUID(),plannerSeeded,leaves};
  changes.set(receipt,JSON.stringify(next,null,2)+'\n');
  const backup = commit(dir,snapshots,changes,verifyAgents,onStep);
  // Hand exact committed values to bootstrap in memory, not in the public result.
  onCommit?.(changes);
  return {files,notices,receiptChanged,backup};
}
