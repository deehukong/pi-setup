import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseObject, syncTiers } from './tiers.mjs';
import { readUtf8, recoverTiers } from './lib/transactions.mjs';

function availableModels(dir) {
  const table = execFileSync('pi', ['--agent-dir', dir, '--offline', '--no-extensions', '--list-models'], {
    encoding: 'utf8', env: {...process.env, NO_COLOR: '1'}, stdio: ['ignore', 'pipe', 'ignore']
  });
  const models = new Set();
  for (const row of table.trim().split('\n')) {
    const [provider, id] = row.trim().split(/\s+/);
    if (id && provider !== 'provider') models.add(`${provider}/${id}`);
  }
  return models;
}

function main() {
  const {values: opts} = parseArgs({options: {
    check: {type: 'boolean'}, apply: {type: 'boolean'}, help: {type: 'boolean', short: 'h'},
    config: {type: 'string'}, 'agent-dir': {type: 'string'}, 'dry-run': {type:'boolean'},
    adopt: {type:'boolean'}, recover: {type:'boolean'}
  }});
  if (opts.help) {
    console.log(`node apply-tiers.mjs [--check | --dry-run | --apply | --recover] [--adopt] [--config FILE] [--agent-dir DIRECTORY]
Default: catalog check. --dry-run skips Pi entirely. --adopt includes matching unmanaged settings only.
--recover handles an interrupted transaction without invoking Pi. Exit: 0 matched/applied, 1 pending, 2 conflict/error.`);
    return;
  }
  if ([opts.check,opts.apply,opts['dry-run'],opts.recover].filter(Boolean).length > 1) throw new Error('Choose only one mode');
  const target = opts['agent-dir'] ?? process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent');
  if (!target.trim() || opts.config?.trim() === '') throw new Error('Directory and configuration paths cannot be empty');
  const dir = resolve(target);
  if (opts.recover) {
    if (opts.config || opts.adopt) throw new Error('Recovery accepts only --agent-dir');
    console.log(`Target: ${dir}`);
    console.log(recoverTiers(dir));
    return;
  }
  const file = resolve(opts.config || join(import.meta.dirname, 'model-tiers.json'));
  const tiers = parseObject(readUtf8(file), file);
  console.log(`Source: ${file}\nTarget: ${dir}`);
  if (opts['dry-run']) console.log('Static plan: model availability unverified; Pi not invoked.');
  const {files, backup, notices, receiptChanged} = syncTiers({dir, tiers, catalog:availableModels,
    apply:opts.apply, dryRun:opts['dry-run'], adopt:opts.adopt});
  for (const notice of notices) console.log(notice);
  if (receiptChanged) files.push('pi-setup/ownership.json');
  for (const [name, tier] of Object.entries(tiers)) {
    console.log(`${name}: ${tier.model} (${tier.contextWindow} tokens)`);
    for (const [level, roles] of Object.entries(tier.roles)) console.log(`  ${level}: ${roles.join(', ')}`);
  }
  if (!files.length) console.log('Pi settings match the tiers.');
  else if (!opts.apply) {
    console.log(`Pending changes: ${files.join(', ')}. Run with --apply${opts.adopt ? ' --adopt' : ''} to write them.`);
    process.exitCode = 1;
  } else {
    console.log(`Updated: ${files.join(', ')}\nBackup: ${backup}\nRestart Pi for new chat defaults.`);
  }
}

try { main(); }
catch (error) {
  console.error(error.code === 'ENOENT' && error.path === 'pi' ? 'Install Pi and put pi on PATH.' : error.message);
  process.exitCode = 2;
}
