import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseObject, syncTiers } from './tiers.mjs';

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
    config: {type: 'string'}, 'agent-dir': {type: 'string'}
  }});
  if (opts.help) {
    console.log('node apply-tiers.mjs [--check | --apply] [--config FILE] [--agent-dir DIRECTORY]\nDefault: check only. Exit status: 0 matched/applied, 1 changes pending, 2 error.');
    return;
  }
  if (opts.check && opts.apply) throw new Error('Choose either --check or --apply');
  const dir = resolve(opts['agent-dir'] || process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'));
  const file = resolve(opts.config || join(import.meta.dirname, 'model-tiers.json'));
  const tiers = parseObject(readFileSync(file, 'utf8'), file);
  console.log(`Source: ${file}\nTarget: ${dir}`);
  const {files, backup} = syncTiers({dir, tiers, catalog: availableModels(dir), apply: opts.apply});
  for (const [name, tier] of Object.entries(tiers)) {
    console.log(`${name}: ${tier.model} (${tier.contextWindow} tokens)`);
    for (const [level, roles] of Object.entries(tier.roles)) console.log(`  ${level}: ${roles.join(', ')}`);
  }
  if (!files.length) console.log('Pi settings match the tiers.');
  else if (!opts.apply) {
    console.log(`Pending changes: ${files.join(', ')}. Run with --apply to write them.`);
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
