import {createHash, randomUUID} from 'node:crypto';
import {closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {basename, dirname, join, resolve} from 'node:path';
import {checkout as setupRoot} from '../config/paths.mjs';

export const receipt = 'pi-setup/ownership.json';
const journal = 'pi-setup/pending.json';
const outputs = ['models.json', 'settings.json', 'agents/planner.md', receipt];
const stat = path => lstatSync(path, {throwIfNoEntry:false});
const digest = text => text === undefined ? null : createHash('sha256').update(text).digest('hex');
const save = (path, text) => writeFileSync(path, text, {mode:0o600, flag:'wx', flush:true});
const mkdir = path => mkdirSync(path, {recursive:true, mode:0o700});
function flushDir(path) {
  const fd = openSync(path,'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
function identity(path) {
  const info = lstatSync(path,{bigint:true,throwIfNoEntry:false});
  return info && `${info.dev}:${info.ino}`;
}

// Walk even missing targets before mkdir. macOS uses system links for /tmp and /var.
export function safeDirectory(path) {
  const parent = dirname(path);
  if (parent === path) return path;
  const full = join(safeDirectory(parent), basename(path));
  const info = stat(full);
  if (info && !info.isDirectory()) {
    if (process.platform === 'darwin' && ['/tmp','/var'].includes(full) && realpathSync(full) === '/private' + full) return realpathSync(full);
    throw new Error(`Unsafe directory or symlink: ${full}`);
  }
  return full;
}

export function targetDirectory(path) {
  const dir = safeDirectory(resolve(path));
  const checkout = realpathSync(setupRoot);
  // Check both directions by inode, including alternate spellings on macOS.
  function contains(parent, child) {
    const id = identity(parent);
    if (!id) return false;
    for (let p = child; ; p = dirname(p)) {
      if (identity(p) === id) return true;
      if (p === dirname(p)) return false;
    }
  }
  if (contains(checkout,dir) || contains(dir,checkout)) throw new Error('Target must not overlap the Pi Setup checkout');
  return dir;
}

export function readLocal(path, witness) {
  safeDirectory(dirname(path));
  const info = stat(path);
  if (!info) return undefined;
  const ours = witness && info.nlink === 2 && identity(witness) === identity(path);
  if (!info.isFile() || (info.nlink !== 1 && !ours)) throw new Error(`Unsafe file or link: ${path}`);
  return readUtf8(path);
}

export function readUtf8(path) {
  const bytes = readFileSync(path);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw new Error(`Invalid UTF-8 in ${basename(path)}`);
  return text;
}

// Keep the published inode alive until the receipt commits. Content hashes
// alone cannot distinguish an independently recreated identical file.
const witnessFor = (backup,file) => join(backup,basename(file)+'.witness');
function finish(path, backup, entries) {
  for (const {file} of entries) {
    const witness = witnessFor(backup,file);
    if (stat(witness)) unlinkSync(witness);
  }
  flushDir(backup);
  unlinkSync(path);
  flushDir(dirname(path));
}

export function checkIdle(dir) {
  const state = safeDirectory(join(dir,'pi-setup'));
  if (stat(join(state,'lock')) || stat(join(dir,journal))) throw new Error('Setup locked or interrupted; stop other writers and inspect --recover');
}

// Native installers are resumable external operations, not tier file transactions.
export function withInstallLock(dir, fn) {
  return locked(dir,false,state => {
    if (stat(join(dir,journal))) throw new Error('Pending transaction; use --recover');
    return fn(state);
  });
}

// Publish an already populated directory. A competing rename cannot replace a
// non-empty lock. The unique owner filename prevents reclaiming a newer lock.
function locked(dir, recover, fn) {
  const state = safeDirectory(join(dir,'pi-setup'));
  const lock = safeDirectory(join(state,'lock'));
  mkdir(state);
  if (stat(lock)) {
    const [owner, ...extra] = readdirSync(lock);
    if (!recover || extra.length) throw new Error('Invalid or busy setup lock');
    if (owner) {
      if (!/^[1-9]\d*-[a-f0-9-]{36}$/.test(owner)) throw new Error('Invalid setup lock');
      const pid = Number(owner.split('-')[0]);
      try { process.kill(pid, 0); throw new Error('Setup lock is still active'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
      unlinkSync(join(lock,owner));
    }
    // renameSync below atomically replaces an empty, abandoned lock.
  }
  const token = `${process.pid}-${randomUUID()}`;
  const ticket = mkdtempSync(join(state,'ticket-'));
  save(join(ticket,token),'');
  try { renameSync(ticket,lock); }
  catch {
    unlinkSync(join(ticket,token));
    rmdirSync(ticket);
    throw new Error('Setup lock busy');
  }
  try { return fn(state); }
  finally {
    renameSync(lock,ticket);
    unlinkSync(join(ticket,token));
    rmdirSync(ticket);
  }
}

function recoverLocked(dir) {
  const path = join(dir,journal);
  const text = readLocal(path);
  if (text === undefined) return 'No pending transaction.';
  let tx;
  try { tx = JSON.parse(text); } catch { throw new Error('Invalid recovery journal'); }
  const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (tx?.version !== 1 || typeof tx.backup !== 'string' || !/^backup-[a-zA-Z0-9]{6}$/.test(tx.backup) || !Array.isArray(tx.entries) ||
      tx.entries.at(-1)?.file !== receipt) throw new Error('Invalid recovery journal');
  const backup = safeDirectory(join(dir,'pi-setup',tx.backup));
  const seen = new Set();
  const receiptStaged = () => stat(join(backup,basename(receipt)+'.new'));
  // Inspect *every* output and preimage first; don't partially undo user edits.
  const entries = tx.entries.map(({file,before,after,stagedId}) => {
    if (!outputs.includes(file) || seen.has(file) || !validHash(after) || (before !== null && !validHash(before)) ||
        typeof stagedId !== 'string' || !/^\d+:\d+$/.test(stagedId)) throw new Error('Invalid recovery entry');
    seen.add(file);
    const dest = join(dir,file);
    const staged = join(backup,basename(file)+'.new');
    safeDirectory(dirname(dest));
    // A crash between exclusive publication and unlinking the staging name
    // can leave one extra hard link, in addition to the private witness.
    if (before === null && identity(dest) === stagedId && identity(staged) === stagedId && stat(staged).isFile()) unlinkSync(staged);
    const witness = witnessFor(backup,file);
    const current = digest(readLocal(dest,witness));
    const applied = current === after && identity(dest) === stagedId && !stat(staged);
    if (current !== before && !applied) throw new Error(`Recovery conflict: ${file} changed; preserve ${backup} for manual inspection`);
    const original = before === null ? undefined : readLocal(join(backup,basename(file)));
    if (digest(original) !== before) throw new Error(`Recovery conflict: missing or changed backup of ${file}`);
    return {dest,original,applied,current,stagedId,witness};
  });
  const committed = !receiptStaged();
  if (committed && !entries.every(e => e.applied)) throw new Error('Recovery conflict: committed outputs changed');
  if (!committed && entries.some(e => e.applied && identity(e.witness) !== e.stagedId)) throw new Error('Recovery conflict: missing transaction witness');
  if (!committed) {
    for (const entry of entries.reverse()) {
      if (!entry.applied) continue;
      const temp = join(backup,randomUUID());
      if (entry.original !== undefined) save(temp,entry.original);
      if (digest(readLocal(entry.dest,entry.witness)) !== entry.current || identity(entry.dest) !== entry.stagedId) throw new Error('Recovery conflict: concurrent edit');
      if (entry.original === undefined) unlinkSync(entry.dest);
      else renameSync(temp,entry.dest);
      flushDir(dirname(entry.dest));
    }
  }
  finish(path,backup,tx.entries);
  return `${committed ? 'Confirmed committed' : 'Rolled back interrupted'} transaction. Backup: ${backup}`;
}

export function recoverTiers(path) {
  const dir = targetDirectory(path);
  if (!stat(safeDirectory(join(dir,'pi-setup')))) return 'No pending transaction.';
  return locked(dir,true,() => recoverLocked(dir));
}

// The receipt is always the last rename and carries a unique transaction ID.
export function commit(dir, snapshots, changes, verifyAgents, onStep = () => {}) {
  return locked(dir,false,state => {
    const path = join(dir,journal);
    if (stat(path)) throw new Error('Pending transaction; use --recover');
    const verify = (backup) => {
      verifyAgents();
      for (const [file,expected] of snapshots) {
        if (readLocal(join(dir,file),backup && witnessFor(backup,file)) !== expected) throw new Error(`Conflict: ${file} changed during apply`);
      }
    };
    verify();
    const backup = mkdtempSync(join(state,'backup-'));
    const entries = [];
    for (const [file,after] of changes) {
      const before = snapshots.get(file);
      if (before !== undefined) save(join(backup,basename(file)),before);
      const staged = join(backup,basename(file)+'.new');
      save(staged,after);
      linkSync(staged,witnessFor(backup,file));
      entries.push({file,before:digest(before),after:digest(after),stagedId:identity(staged)});
    }
    const intent = join(backup,'intent');
    save(intent,JSON.stringify({version:1,backup:basename(backup),entries}));
    flushDir(backup);
    flushDir(dir);
    renameSync(intent,path);
    flushDir(state);
    try {
      onStep('journal');
      for (const [file,after] of changes) {
        if (file === receipt) onStep('before-receipt');
        verify(backup);
        const dest = join(dir,file);
        mkdir(dirname(dest));
        const staged = join(backup,basename(file)+'.new');
        const before = snapshots.get(file);
        if (readLocal(dest) !== before) throw new Error(`Conflict: ${file} changed during apply`);
        // Only this utility writes its private receipt under the lock. Publish
        // it in ONE rename: consumption of its staging name is the commit bit.
        if (file !== receipt && before === undefined) {
          linkSync(staged,dest); // Atomic no-replace for new user files.
          unlinkSync(staged);
        } else renameSync(staged,dest);
        flushDir(dirname(dest));
        flushDir(backup);
        snapshots.set(file,after);
        onStep(file === receipt ? 'receipt' : file);
      }
      verify(backup);
      finish(path,backup,entries);
      return backup;
    } catch (error) {
      const result = recoverLocked(dir);
      throw new Error(`${error.message}. ${result}`);
    }
  });
}
