import {spawn} from 'node:child_process';
import {accessSync,constants,lstatSync,realpathSync} from 'node:fs';
import {delimiter,isAbsolute,join,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {goEvidence} from './profiles-go.mjs';

const pythonRunner = fileURLToPath(new URL('./profiles-unittest.py',import.meta.url));
const pythonArgs = ['-I','-B','-S'];
const goArgs = ['test','-json','-count=1','-mod=readonly','-buildvcs=false','./...'];
const goEnvironment = {
  GO111MODULE:'on', GOTOOLCHAIN:'local', GOWORK:'off', GOENV:'off',
  GOPROXY:'off', GOSUMDB:'off', GOVCS:'*:off', GOFLAGS:'', GOPRIVATE:'', GONOPROXY:''
};
const commands = Object.freeze({
  node:'node --test --test-reporter=tap',
  python:`python3 ${pythonArgs.join(' ')} <bundled unittest discovery runner>`,
  go:`go ${goArgs.join(' ')}`
});
const outputLimit = 8*1024*1024;
const receiptLimit = 1024;

export function fingerprint(path,executable=false) {
  const target = realpathSync.native(path);
  const link = lstatSync(path,{bigint:true});
  const file = target===path ? link : lstatSync(target,{bigint:true});
  if (!file.isFile() || !executable && !link.isFile()) throw new Error('Unsupported verification file');
  accessSync(target,executable ? constants.X_OK : constants.R_OK);
  const stat = info => [info.dev,info.ino,info.mode,info.size,info.ctimeNs,info.mtimeNs].map(String);
  return {target,identity:[path,target,stat(link),stat(file)]};
}

function within(cwd,path) {
  const name = relative(cwd,path);
  return name!==`..` && !name.startsWith(`..${sep}`) && !isAbsolute(name);
}

export function pathTool(cwd,name,path) {
  const parts = (path ?? '').split(delimiter);
  if (!parts.every(isAbsolute)) throw new Error('Verification requires an absolute PATH');
  for (const part of parts) {
    // Preserve the native lookup semantics of a symlink followed by `..`.
    const candidate = `${part}${sep}${name}`;
    try { accessSync(candidate,constants.X_OK); }
    catch (error) {
      if (['ENOENT','ENOTDIR','EACCES'].includes(error.code)) continue;
      throw error;
    }
    const tool = fingerprint(candidate,true);
    if (within(cwd,candidate) || within(cwd,realpathSync.native(part)) || within(cwd,tool.target)) {
      throw new Error('Project-local verification tool');
    }
    return tool;
  }
  throw new Error('Verification tool unavailable');
}

function pythonEvidence(status,receipt,Interrupted) {
  if (status===2 && receipt==='{"version":1,"invalid":true}\n') throw new Error('Invalid unittest evidence');
  if (receipt==='' && [0,1].includes(status)) throw new Interrupted();
  const counts = /^\{"version":1,"total":([1-9]\d*),"passed":(0|[1-9]\d*),"failed":(0|[1-9]\d*)\}\n$/.exec(receipt);
  if (!counts || counts[0]!==receipt) throw new Error('Invalid unittest receipt');
  const [total,passed,failed] = counts.slice(1).map(Number);
  if (![total,passed,failed].every(Number.isSafeInteger) || total!==passed+failed || status!==Number(failed>0)) {
    throw new Error('Inconsistent unittest evidence');
  }
  return {total,passed,failed};
}

function goEnv() {
  const env = {...process.env};
  // Do not inject target emulators, alternate toolchains, caches backed by a
  // program, or compiler overrides into the fixed Go driver invocation.
  for (const name of ['GOROOT','GOOS','GOARCH','GOEXPERIMENT','GOCACHEPROG','GODEBUG','CC','CXX','FC','PKG_CONFIG']) delete env[name];
  return Object.assign(env,goEnvironment);
}

// Shared bounded process supervision. Node keeps its own TAP/interrupt handling.
export async function supervised({cwd,tool,args,env,signal,Interrupted,timeout=120000,receiptPipe=false,go}) {
  const deadline = AbortSignal.timeout(timeout);
  const stop = signal ? AbortSignal.any([signal,deadline]) : deadline;
  if (stop.aborted) throw new Interrupted();
  const stdio = ['ignore','pipe','pipe',...(receiptPipe?['pipe']:[])];
  const child = spawn(tool,args,{cwd,detached:true,stdio,env});
  const receipt = [], stdout = [], stderr = [];
  let bytes = 0, receiptBytes = 0, interrupted = false, exited = false, spawnError = false;
  const status = await new Promise(resolve=>{
    const streams = child.stdio.filter(Boolean);
    let cleanup, settled = false;
    function finish(code) {
      if (settled) return;
      settled = true;
      clearTimeout(cleanup);
      stop.removeEventListener('abort',interrupt);
      resolve(code);
    }
    function waitForClose() {
      cleanup ??= setTimeout(()=>{
        interrupted = true;
        for (const stream of streams) stream.destroy();
        child.unref();
        finish();
      },1000);
    }
    function interrupt() {
      if (settled) return;
      interrupted = true;
      if (!cleanup && !exited && child.pid) {
        try { process.kill(-child.pid,'SIGKILL'); } catch {} // Still require close; no retry against a recycled ID.
      }
      waitForClose();
    }
    stop.addEventListener('abort',interrupt,{once:true});
    child.once('error',()=>{spawnError = true; if (child.pid) interrupt();});
    for (const [fd,stream] of child.stdio.entries()) {
      if (!stream) continue;
      stream.on('error',()=>{if (child.pid) interrupt(); else spawnError = true;});
      stream.on('data',chunk=>{
        if (interrupted || spawnError) return;
        bytes+=chunk.length;
        if (bytes>outputLimit || fd===3 && (receiptBytes+=chunk.length)>receiptLimit) { interrupt(); return; }
        if (fd===3) receipt.push(chunk);
        if (fd===1 && go?.write(chunk)) interrupt();
        if (!go && !receiptPipe && fd!==3) (fd===1 ? stdout : stderr).push(chunk);
      });
    }
    child.once('exit',(_code,signal)=>{
      exited = true;
      interrupted ||= Boolean(signal);
      // At the leader's exit, any surviving member of the detached group is
      // uncertain even if it closed the pipes. Never signal this ID later.
      try { process.kill(-child.pid,0); }
      catch (error) {
        if (error.code!=='ESRCH') interrupted = true;
        waitForClose();
        return;
      }
      interrupted = true;
      try { process.kill(-child.pid,'SIGKILL'); } catch {}
      waitForClose();
    });
    child.once('close',finish);
  });
  if (interrupted || stop.aborted || child.signalCode || !spawnError && !exited) throw new Interrupted();
  if (spawnError) throw new Error('Verification tool unavailable');
  const text = chunks => Buffer.concat(chunks).toString('latin1');
  return {status,receipt:text(receipt),stdout:text(stdout),stderr:text(stderr)};
}

async function runProfile(cwd,tool,script,name,signal,Interrupted) {
  const python = name==='python';
  const go = python ? undefined : goEvidence();
  const {status,receipt} = await supervised({cwd,tool,signal,Interrupted,go,receiptPipe:python,
    args:python ? [...pythonArgs,script] : goArgs,env:python ? {...process.env} : goEnv()});
  return python ? pythonEvidence(status,receipt,Interrupted) : go.finish(status);
}

export function resolveVerificationProfile(cwd,name,{check,CheckInterruptedError,digest}) {
  if (typeof name!=='string' || !Object.hasOwn(commands,name)) throw new Error('Unknown verification profile');
  const command = commands[name];
  const locate = () => {
    try {
      if (name==='node') return {fingerprints:[fingerprint(process.execPath,true).identity]};
      const root = realpathSync.native(cwd);
      if (!lstatSync(root).isDirectory()) throw new Error('Invalid project root');
      if (name==='go' && !lstatSync(join(root,'go.mod')).isFile()) throw new Error('Go module root required');
      const path = process.env.PATH;
      const tool = pathTool(root,name==='python'?'python3':'go',path);
      const script = name==='python' ? fingerprint(pythonRunner) : undefined;
      return {root,tool:tool.target,script:script?.target,fingerprints:[root,path,tool.identity,script?.identity]};
    } catch { throw new Error('Verification profile unavailable'); }
  };
  const fingerprintOf = profile => digest(JSON.stringify([name,command,profile.fingerprints]));
  const profile = locate();
  const identity = fingerprintOf(profile);
  const assertCurrent = () => {
    if (fingerprintOf(locate())!==identity) throw new Error('Verification profile changed');
  };
  const run = async signal => {
    if (signal?.aborted) throw new CheckInterruptedError();
    assertCurrent();
    if (name==='node') return check(cwd,signal);
    const result = await runProfile(profile.root,profile.tool,profile.script,name,signal,CheckInterruptedError);
    assertCurrent();
    return result;
  };
  return Object.freeze({name,command,identity,assertCurrent,run});
}
