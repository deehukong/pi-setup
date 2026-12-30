// Portable setup paths. Derive installation paths from this reviewed file,
// never from the calling project or from values embedded in a receipt.
import {homedir,tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const checkout = dirname(dirname(fileURLToPath(import.meta.url)));
export const managedExtension = join(checkout,'extensions/implementation.ts');
export const tierFile = join(checkout,'model-tiers.json');
export const dependenciesFile = join(checkout,'config/dependencies.json');
export const upgradesFile = join(checkout,'config/upgrades.json');

export function defaultAgentDirectory() {
  return join(homedir(),'.pi','agent');
}

export function agentDirectory(explicit) {
  return explicit ?? process.env.PI_CODING_AGENT_DIR ?? defaultAgentDirectory();
}

// The default pinned POSIX layout. Keep the native spelling for correlation;
// the evidence reader independently validates the physical directory.
export function nativeRunsRoot(temp = tmpdir()) {
  return join(temp,`pi-subagents-uid-${process.getuid()}`,'async-subagent-runs');
}
