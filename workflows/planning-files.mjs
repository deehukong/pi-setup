import {randomUUID} from 'node:crypto';
import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,readSync,unlinkSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';

const identity = info => info && `${info.dev}:${info.ino}`;
const stat = path => lstatSync(path,{bigint:true,throwIfNoEntry:false});
export function directoryIdentity(path) {
  const info = stat(path);
  return info?.isDirectory() ? identity(info) : undefined;
}

export class DraftPublicationError extends Error {
  constructor() {
    super('Manifest publication could not be verified; the destination may have been created. Preserve files and inspect the destination and any staging file. Do not retry blindly.');
  }
}

export function publishDraft({cwd,manifest,text,planDigest,verify,rootId,directory}) {
  const output = join(cwd,manifest), parent = dirname(output);
  const noFollowDirectory = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  const relTemp = `milestones/.pi-plan-${randomUUID()}.tmp`, temp = join(cwd,relTemp);
  const bytes = Buffer.from(text);
  let rootFd, dirFd, fd, tempId, staged=false;
  const requireSafe = ok=>{ if (!ok) throw new DraftPublicationError(); };
  function checkDirectories() {
    requireSafe(directoryIdentity(cwd)===rootId && directoryIdentity(parent)===directory);
  }
  function removeTemp() {
    checkDirectories();
    requireSafe(tempId && identity(stat(temp))===tempId);
    unlinkSync(temp);
    staged = false;
  }
  try {
    rootFd = openSync(cwd,noFollowDirectory);
    requireSafe(identity(fstatSync(rootFd,{bigint:true}))===rootId);
    checkDirectories();
    if (!directory) {
      requireSafe((process.umask() & 0o700)===0);
      mkdirSync(parent,{mode:0o755});
      directory = directoryIdentity(parent);
      requireSafe(directory);
      fsyncSync(rootFd);
    }
    dirFd = openSync(parent,noFollowDirectory);
    requireSafe(identity(fstatSync(dirFd,{bigint:true}))===directory);
    verify({directory});
    checkDirectories();
    fd = openSync(temp,constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,0o644);
    staged = true;
    const file = fstatSync(fd,{bigint:true});
    tempId = identity(file);
    const mode = Number(file.mode & 0o777n);
    requireSafe(file.isFile() && (mode & 0o400)!==0);
    writeFileSync(fd,bytes);
    fsyncSync(fd);
    const working = `${file.mode}:${planDigest}`;
    verify({directory,extra:{path:relTemp,working}});
    checkDirectories();
    const stagedInfo = stat(temp);
    requireSafe(identity(stagedInfo)===tempId && stagedInfo.nlink===1n && stagedInfo.mode===file.mode);
    function checkBytes() {
      const actual = Buffer.alloc(bytes.length);
      requireSafe(fstatSync(fd,{bigint:true}).size===BigInt(bytes.length) &&
        readSync(fd,actual,0,actual.length,0)===actual.length && actual.equals(bytes));
    }
    checkBytes();
    linkSync(temp,output); // Link only complete bytes, never replace an existing destination.
    removeTemp();
    fsyncSync(dirFd);
    verify({directory,extra:{path:manifest,working},published:true});
    checkDirectories();
    const published = stat(output);
    requireSafe(identity(published)===tempId && published.nlink===1n && published.mode===file.mode);
    checkBytes();
    return mode;
  } catch {
    // If we linked the destination but did not verify it, leave it intact.
    throw new DraftPublicationError();
  } finally {
    let cleaned = true;
    try { if (staged) { removeTemp(); fsyncSync(dirFd); } }
    catch { cleaned = false; }
    for (const handle of [fd,dirFd,rootFd]) if (handle!==undefined) {
      try { closeSync(handle); }
      catch { cleaned = false; }
    }
    requireSafe(cleaned);
  }
}
