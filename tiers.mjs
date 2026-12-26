import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const levels = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

export function parseObject(text, file) {
  let value;
  try { value = JSON.parse(text); }
  catch { throw new Error(`Invalid JSON in ${file}`); }
  requireValid(object(value), `Expected a JSON object in ${file}`);
  return value;
}

function section(parent, key) {
  requireValid(!(key in Object.prototype), `Unsupported key: ${key}`);
  if (!Object.hasOwn(parent, key)) parent[key] = {};
  requireValid(object(parent[key]), `Expected an object for ${key}`);
  return parent[key];
}

function configure(tiers, catalog, settings, models) {
  const roles = new Set();
  const windows = new Map();
  for (const [name, tier] of Object.entries(tiers)) {
    requireValid(object(tier) && object(tier.roles), `${name}: missing roles`);
    const {model, contextWindow} = tier;
    requireValid(catalog.has(model), `${name}: unavailable model ${model}. Check pi --list-models and your login.`);
    requireValid(Number.isSafeInteger(contextWindow) && contextWindow > 0, `${name}: invalid contextWindow`);
    requireValid(!windows.has(model) || windows.get(model) === contextWindow, `${model}: conflicting context windows`);
    windows.set(model, contextWindow);
    const provider = model.slice(0, model.indexOf('/'));
    const id = model.slice(provider.length + 1);
    const config = section(section(models, 'providers'), provider);
    section(section(config, 'modelOverrides'), id).contextWindow = contextWindow;
    for (const [thinking, names] of Object.entries(tier.roles)) {
      requireValid(levels.has(thinking), `Unknown thinking level: ${thinking}`);
      requireValid(Array.isArray(names) && names.length, `${name}/${thinking}: expected a list of roles`);
      for (const role of names) {
        requireValid(typeof role === 'string' && /^[a-z][a-z0-9_-]*$/.test(role), `Invalid role: ${role}`);
        requireValid(!roles.has(role), `Duplicate assignment: ${role}`);
        roles.add(role);
        if (role === 'supervisor') {
          settings.defaultProvider = provider;
          settings.defaultModel = id;
          section(settings, 'modelThinkingLevels')[model] = thinking;
        } else {
          const overrides = section(section(settings, 'subagents'), 'agentOverrides');
          Object.assign(section(overrides, role), {model, thinking});
        }
      }
    }
  }
  requireValid(roles.has('supervisor'), 'Assign supervisor to exactly one tier');
  return roles;
}

function original(path) {
  const stat = lstatSync(path, {throwIfNoEntry: false});
  if (!stat) return undefined;
  requireValid(stat.isFile(), `Refusing to replace a symlink or non-file: ${path}`);
  return readFileSync(path, 'utf8');
}

export function syncTiers({dir, tiers, catalog, apply = false}) {
  const changes = [];
  function load(file) {
    const path = join(dir, file);
    const before = original(path);
    const data = before === undefined ? {} : parseObject(before, file);
    changes.push({file, path, before, data});
    return data;
  }
  const models = load('models.json');
  const settings = load('settings.json');
  const roles = configure(tiers, catalog, settings, models);
  const pending = changes.filter(({before, data}) => before === undefined || !isDeepStrictEqual(JSON.parse(before), data));
  for (const item of pending) item.after = JSON.stringify(item.data, null, 2) + '\n';
  const plannerPath = join(dir, 'agents', 'planner.md');
  if (roles.has('planner') && !lstatSync(plannerPath, {throwIfNoEntry: false})) {
    const after = readFileSync(new URL('./agents/planner.md', import.meta.url), 'utf8');
    pending.push({file: 'agents/planner.md', path: plannerPath, after});
  }
  const files = pending.map(item => item.file);
  if (!apply || !pending.length) return {files};

  mkdirSync(dir, {recursive: true, mode: 0o700});
  const backup = mkdtempSync(join(dir, 'backup-tiers-'));
  const written = [];
  try {
    for (const [i, item] of pending.entries()) {
      if (item.before !== undefined) writeFileSync(join(backup, item.file), item.before, {mode: 0o600});
      item.staged = join(backup, `staged-${i}`);
      writeFileSync(item.staged, item.after, {mode: 0o600});
    }
    if (files.includes('agents/planner.md')) {
      const agents = join(dir, 'agents');
      mkdirSync(agents, {recursive: true, mode: 0o700});
      requireValid(lstatSync(agents).isDirectory(), 'Refusing to install planner through a symlink');
    }
    for (const item of pending) {
      requireValid(original(item.path) === item.before, `${item.file} changed during apply; retry`);
      renameSync(item.staged, item.path);
      written.push(item);
    }
  } catch (error) {
    for (const item of written.reverse()) {
      if (original(item.path) !== item.after) continue;
      if (item.before === undefined) rmSync(item.path);
      else writeFileSync(item.path, item.before, {mode: 0o600});
    }
    throw new Error(`${error.message} (backup: ${backup})`);
  }
  return {files, backup};
}
