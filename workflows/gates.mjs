// Fixed, local Node test profile. No task, filename or child output becomes a command.
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, realpathSync} from 'node:fs';
import {constants as osConstants} from 'node:os';
import {join} from 'node:path';
import {StringDecoder} from 'node:string_decoder';
import {resolveVerificationProfile} from './profiles.mjs';
import {reviewLimits} from '../config/workflow-policy.mjs';

const maxBuffer = 8 * 1024 * 1024;
export const maxReviewBytes = reviewLimits.standard;
const decode = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const gitOptions = cwd => ({cwd,env:{...process.env,GIT_NO_LAZY_FETCH:'1'},timeout:15000,killSignal:'SIGKILL',
  maxBuffer,stdio:['ignore','pipe','pipe']});
export const digest = data => createHash('sha256').update(data).digest('hex');

function gitBytes(cwd,...args) {
  const result = spawnSync('git',['--no-optional-locks','--no-replace-objects','-c','core.fsmonitor=false',...args],gitOptions(cwd));
  if (result.error || result.status !== 0) throw new Error('Git evidence unavailable');
  return result.stdout;
}

const git = (cwd,...args) => decode.decode(gitBytes(cwd,...args));
const records = text => text.split('\0').filter(Boolean);

// Include ignored tracked files as well: ownership cannot rely on index status
// to hide an ignore rule that would mask a later untracked replacement.
export function ignoredPaths(cwd,paths) {
  const result = spawnSync('git',['--no-optional-locks','--no-replace-objects','-c','core.fsmonitor=false',
    'check-ignore','--no-index','-z','--stdin'],{...gitOptions(cwd),stdio:['pipe','pipe','pipe'],input:paths.join('\0')+'\0'});
  if (result.error || ![0,1].includes(result.status)) throw new Error('Git ignore evidence unavailable');
  return new Set(records(decode.decode(result.stdout)));
}

function entries(text,pattern,oidLength) {
  const paths = new Map();
  for (const record of records(text)) {
    const [,mode,oid,path] = pattern.exec(record) ?? [];
    if (!path || oid.length!==oidLength || paths.has(path)) throw new Error('Unsupported HEAD or index entry');
    paths.set(path,{mode,oid});
  }
  return paths;
}

// Zero-context edits at 1-based positions in HEAD. Keep line terminators so
// CRLF, BOM and a missing final newline are part of the exact text evidence.
function textEdits(before,after) {
  const lines = bytes => {
    if (bytes.length>maxBuffer || bytes.includes(0)) throw new Error('Unsupported review text');
    const result = [];
    for (const [line] of decode.decode(bytes).matchAll(/[^\n]*\n|[^\n]+/g)) {
      if (result.length===65536) throw new Error('Review comparison is too large');
      result.push(line);
    }
    return result;
  };
  const a = lines(before), b = lines(after);
  let start = 0, endA = a.length, endB = b.length;
  while (start<endA && start<endB && a[start]===b[start]) start++;
  while (endA>start && endB>start && a[endA-1]===b[endB-1]) { endA--; endB--; }
  const rows = endA-start+1, columns = endB-start+1;
  if (rows*columns>1024*1024) throw new Error('Review comparison is too large');
  const lcs = new Uint32Array(rows*columns);
  for (let i=rows-2;i>=0;i--) for (let j=columns-2;j>=0;j--) {
    const cell = i*columns+j;
    lcs[cell] = a[start+i]===b[start+j] ? 1+lcs[cell+columns+1] : Math.max(lcs[cell+1],lcs[cell+columns]);
  }
  const edits = [];
  let i = 0, j = 0, edit;
  while (start+i<endA || start+j<endB) {
    if (start+i<endA && start+j<endB && a[start+i]===b[start+j]) { i++; j++; edit = undefined; continue; }
    if (!edit) { edit = {line:start+i+1,remove:[],insert:[]}; edits.push(edit); }
    if (start+j<endB && (start+i===endA || lcs[i*columns+j+1]>lcs[(i+1)*columns+j])) edit.insert.push(b[start+j++]);
    else edit.remove.push(a[start+i++]);
  }
  return edits;
}

function workingFile(path) {
  try {
    const info = lstatSync(path,{throwIfNoEntry:false});
    if (!info) return;
    if (realpathSync.native(path)!==path) throw new Error('Redirected file');
    // A tree replacing a file is represented by the old file's removal and
    // separate records for its nonignored descendants.
    if (info.isDirectory()) return;
    if (!info.isFile() || info.size>64*1024*1024) throw new Error('Unsupported file');
    return {mode:info.mode,contents:readFileSync(path)};
  } catch (error) {
    if (error.code==='ENOTDIR') return; // A file replaced an ancestor directory.
    throw new Error('Unsupported review file');
  }
}

function rejectIntentToAdd(cwd,head,staged,emptyBlob) {
  // Git uses the empty blob as the index placeholder for intent-to-add. Raw
  // records distinguish modification from deletion even for a tracked path.
  for (const {oid} of staged.values()) {
    if (oid!==emptyBlob) continue;
    const cached = visibility => gitBytes(cwd,'diff','--cached','--raw','--no-abbrev','--no-renames','--no-ext-diff',
      '--no-textconv','-z',visibility,head,'--');
    if (!cached('--ita-visible-in-index').equals(cached('--ita-invisible-in-index'))) {
      throw new Error('Unsupported intent-to-add index entry');
    }
    return;
  }
}

export function sameGitIdentity(a,b) {
  return a.head===b.head && a.headRef===b.headRef && a.index===b.index && a.indexFlags===b.indexFlags;
}

// Use one raw-byte walk for the fingerprint and optional review text. HEAD,
// index, and effective working files are distinct, even behind Git flags or filters.
export function revision(cwd,{review=false,inventory=false,largeReview=false}={}) {
  if (Object.keys(process.env).some(k=>/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY)$/.test(k)) ||
      realpathSync.native(cwd)!==cwd || git(cwd,'rev-parse','--show-toplevel')!==cwd+'\n') {
    throw new Error('Use the canonical Git project root without redirection');
  }
  const head = git(cwd,'rev-parse','--verify','HEAD^{commit}').trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) throw new Error('Unsupported commit identity');
  const index = git(cwd,'ls-files','--stage','-z');
  const base = entries(git(cwd,'ls-tree','-rz','--full-tree',head),/^(100(?:644|755)) blob ([a-f0-9]+)\t([\s\S]+)$/,head.length);
  const staged = entries(index,/^(100(?:644|755)) ([a-f0-9]+) 0\t([\s\S]+)$/,head.length);
  const blobId = bytes => createHash(head.length===40?'sha1':'sha256').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  rejectIntentToAdd(cwd,head,staged,blobId(Buffer.alloc(0)));
  const headRef = digest(git(cwd,'rev-parse','--symbolic-full-name','HEAD'));
  const indexFlags = digest(git(cwd,'ls-files','-v','-z'));
  const paths = [...new Set([...base.keys(),...staged.keys(),...records(git(cwd,'ls-files','-z','--others','--exclude-standard'))])].sort();
  const hash = createHash('sha256').update(JSON.stringify([cwd,head,index]));
  const rows = [];
  const files = inventory ? new Map() : undefined;
  let reviewBytes = 2; // JSON array delimiters
  for (const name of paths) {
    if (name.split('/').some(part=>!part || part==='.' || part==='..')) throw new Error('Unsupported review path');
    const file = workingFile(join(cwd,name));
    const contents = file?.contents ?? Buffer.alloc(0);
    const contentDigest = file && digest(contents);
    hash.update(JSON.stringify(file?[name,file.mode,contentDigest]:[name,null]));
    const prior = base.get(name), stage = staged.get(name);
    files?.set(name,{tracked:Boolean(prior || stage),working:file ? `${file.mode}:${contentDigest}` : null});
    if (!review) continue;
    const work = file && {mode:file.mode.toString(8),oid:blobId(contents)};
    const mode = item => item?.mode ?? null;
    const oid = item => item?.oid ?? null;
    if ([stage,work].every(item=>mode(item)===mode(prior) && oid(item)===oid(prior))) continue;
    const row = {path:name,headMode:mode(prior),indexMode:mode(stage),worktreeMode:mode(work)};
    if (oid(stage)!==oid(prior) || oid(work)!==oid(prior)) {
      const blob = item => item ? gitBytes(cwd,'cat-file','blob',item.oid) : Buffer.alloc(0);
      const original = blob(prior);
      if (oid(work)!==oid(prior)) row.worktreeEdits = textEdits(original,contents);
      if (oid(stage)!==oid(prior)) row.indexEdits = oid(stage)===oid(work) ? 'same as worktree' : textEdits(original,blob(stage));
    }
    const line = JSON.stringify(row);
    reviewBytes += Buffer.byteLength(line)+(rows.length?1:0);
    if (reviewBytes>(largeReview===true ? reviewLimits.large : maxReviewBytes)) throw new Error('Review evidence is too large');
    rows.push(line);
  }
  return {head,index:digest(index),revision:hash.digest('hex'),headRef,indexFlags,
    ...(review?{changes:`[${rows.join(',')}]`}:{}),...(inventory?{files}:{})};
}

const failureTypes = /^failureType: '(?:testCodeFailure|subtestsFailed|hookFailed|callbackAndPromisePresent|cancelledByParent|testAborted|parentAlreadyFinished|testTimeoutFailure|expectedFailure|uncaughtException|unhandledRejection)'$/;
const interruptedTap = '# Interrupted while running:';
const tapResultLine = /^(ok|not ok) ([1-9]\d*)(?: - ([^\r\n]+))?$/;
// Node escapes literal hashes in labels; unescaped hashes introduce TAP directives.
const hasTapDirective = name => name && /(?:^|[^\\])(?:\\\\)*#/.test(name);
const tapSummary = /\n1\.\.(\d+)\n# tests (\d+)\n# suites (\d+)\n# pass (\d+)\n# fail (\d+)\n# cancelled (\d+)\n# skipped (\d+)\n# todo (\d+)\n# duration_ms ((?:0|[1-9]\d*)(?:\.\d+)?)\n?(?![\s\S])/;

function tapFailureEnd(lines,i,indent,kind,invalid) {
  const detail = () => lines[i]?.startsWith(indent) ? lines[i].slice(indent.length) : '';
  if (detail().startsWith('location:')) {
    const location = detail();
    if (!/^location: (?:'.*'|".*"|`.*`|\|-)$/.test(location)) invalid();
    i++;
    if (location==='location: |-') {
      if (!detail().startsWith('  ')) invalid();
      while (detail().startsWith('  ')) i++;
    }
  }
  const failureType = detail();
  if (!failureTypes.test(failureType)) invalid();
  const firstField = i+1;
  const fields = new Set();
  let nullExit = false, signalled = false;
  for (i++;lines[i]!==`${indent}...`;i++) {
    const line = detail();
    // Native assertion values, error text and stacks may span indented lines.
    if (line.startsWith('  ') && fields.size) continue;
    const field = /^(exitCode|signal|error|code|name|expected|actual|operator|stack):(?: |$)/.exec(line)?.[1];
    if (!field || fields.has(field)) invalid();
    fields.add(field);
    if (field==='exitCode') {
      const status = /^exitCode: (~|[1-9]\d{0,2})$/.exec(line)?.[1];
      if (!status || Number(status)>255) invalid();
      nullExit = status==='~';
    }
    if (field==='signal' && line!=='signal: ~') {
      const name = /^signal: '(SIG[A-Z0-9]+)'$/.exec(line)?.[1];
      if (!name || !Object.hasOwn(osConstants.signals,name)) invalid();
      signalled = true;
    }
  }
  if (!fields.has('error') || nullExit!==signalled) invalid();
  // Only the native test-file wrapper reports a real subprocess signal.
  // Match its top-level envelope, not signal-like text in assertion detail.
  if (signalled && (indent!=='  ' || kind!=='test' || !/^failureType: '(testCodeFailure|subtestsFailed)'$/.test(failureType) ||
      i!==firstField+4 || lines[firstField]!=='  exitCode: ~' || !lines[firstField+1].startsWith("  signal: '") ||
      lines[firstField+2]!=="  error: 'test failed'" || lines[firstField+3]!=="  code: 'ERR_TEST_FAILURE'")) invalid();
  return {end:i,signalled};
}

function tapDiagnostic(lines,i,indent,failed,invalid) {
  if (lines[i]!==`${indent}---`) invalid();
  const durationLine = lines[++i];
  if (!durationLine?.startsWith(indent)) invalid();
  const duration = /^duration_ms: ((?:0|[1-9]\d*)(?:\.\d+)?)$/.exec(durationLine.slice(indent.length))?.[1];
  if (!Number.isFinite(Number(duration))) invalid();
  const typeLine = lines[++i];
  if (!typeLine?.startsWith(indent)) invalid();
  const kind = /^type: '(test|suite)'$/.exec(typeLine.slice(indent.length))?.[1];
  if (!kind) invalid();
  i++;
  if (failed) return {kind,...tapFailureEnd(lines,i,indent,kind,invalid)};
  if (lines[i]!==`${indent}...`) invalid();
  return {kind,end:i,signalled:false};
}

// Look for native interruptions while the coordinator's group can still be
// stopped. Reuse the diagnostic parser and join partial lines only once.
function tapInterruptionStream() {
  const decoder = new StringDecoder('utf8');
  let partial = [], diagnostic, signalField = false;
  return chunk=>{
    const text = decoder.write(chunk);
    let start = 0;
    for (let end; (end=text.indexOf('\n',start))!==-1; start=end+1) {
      partial.push(text.slice(start,end));
      const line = partial.join('');
      partial = [];
      if (line.startsWith(interruptedTap)) return true;
      if (diagnostic && line.startsWith('  ')) {
        diagnostic.push(line);
        signalField ||= line.startsWith("  signal: '");
        if (line!=='  ...') continue;
        if (signalField) {
          try {
            if (tapDiagnostic(diagnostic,0,'  ',true,invalidTap).signalled) return true;
          } catch {} // Leave malformed diagnostics to the complete TAP check.
        }
      }
      const result = tapResultLine.exec(line);
      diagnostic = result?.[1]==='not ok' && !hasTapDirective(result[3]) ? [] : undefined;
      signalField = false;
    }
    if (start<text.length) partial.push(text.slice(start));
    return false;
  };
}

function invalidTap() { throw new Error('Invalid Node TAP result or plan'); }

// Validate the fixed Node reporter's record stream, not arbitrary TAP or YAML.
// Each nesting has its own numbered results and plan. Count only reporter
// diagnostics that classify each result as a test or suite.
function tapResults(body,plan) {
  const invalid = invalidTap;
  const scope = () => ({count:0,planned:false,failed:false});
  const groups = [scope()];
  const lines = body.split('\n');
  let suites = 0, passed = 0, failed = 0, signalled = false;
  for (let i=0;i<lines.length;i++) {
    const line = lines[i];
    if (line.startsWith(interruptedTap)) invalid();
    const [,indent,record] = /^( *)([\s\S]*)$/.exec(line);
    const level = indent.length/4;
    if (record.startsWith('#')) {
      // Node introduces an ancestor before emitting its deeper descendants.
      if (record.startsWith('# Subtest:') && level===groups.length) {
        if (groups.at(-1).planned) invalid();
        groups.push(scope());
      }
      continue;
    }
    const result = tapResultLine.exec(record);
    const nestedPlan = /^1\.\.([1-9]\d*)$/.exec(record);
    if ((!result && !nestedPlan) || hasTapDirective(result?.[3]) ||
        !Number.isInteger(level) || level>groups.length) invalid();
    let childFailed = false;
    if (level===groups.length) {
      if (groups.at(-1).planned) invalid();
      groups.push(scope());
    } else if (level<groups.length-1) {
      const child = groups.pop();
      if (level!==groups.length-1 || !child.planned || !result) invalid();
      childFailed = child.failed;
    }
    const group = groups[level];
    if (group.planned) invalid();
    if (nestedPlan) {
      if (level===0 || nestedPlan[1]!==String(group.count)) invalid();
      group.planned = true;
      continue;
    }
    const failedResult = result[1]==='not ok';
    if (result[2]!==String(++group.count) || (childFailed && !failedResult)) invalid();
    group.failed ||= failedResult;
    const diagnostic = tapDiagnostic(lines,i+1,`${indent}  `,failedResult,invalid);
    i = diagnostic.end;
    signalled ||= diagnostic.signalled;
    const {kind} = diagnostic;
    if (kind==='suite') suites++;
    else if (failedResult) failed++;
    else passed++;
  }
  if (groups.length!==1 || groups[0].count!==plan) invalid();
  return {suites,passed,failed,failedRun:groups[0].failed,signalled};
}

// Require the native TAP summary as well as an observed clean process exit.
// A real failed assertion is correctable; absence of reliable evidence is not.
export function testEvidence({error,status,signal,stdout}) {
  if (error || signal || ![0,1].includes(status) || typeof stdout!=='string') throw new Error('Test process did not settle');
  const summary = tapSummary.exec(stdout);
  const header = 'TAP version 13\n';
  if (!summary || !stdout.startsWith(header) || summary.slice(6,9).some(count=>count!=='0')) {
    throw new Error('Missing, skipped or interrupted test evidence');
  }
  const counts = summary.slice(1,6);
  const [plan,total,suites,passed,failed] = counts.map(Number);
  const duration = Number(summary[9]);
  if (counts.some(text=>!/^(?:0|[1-9]\d*)$/.test(text) || !Number.isSafeInteger(Number(text))) ||
      !Number.isSafeInteger(total+suites) || total<1 || plan<1 || plan>total+suites ||
      total!==passed+failed || status!==Number(failed>0) || !Number.isFinite(duration) || duration>Number.MAX_SAFE_INTEGER) {
    throw new Error('Inconsistent test evidence');
  }
  const results = tapResults(stdout.slice(header.length,summary.index),plan);
  if (results.suites!==suites || results.passed!==passed || results.failed!==failed || results.failedRun!==Boolean(status)) {
    throw new Error('TAP results disagree with the test summary');
  }
  if (results.signalled) throw new CheckInterruptedError();
  return {total,passed,failed};
}

export class CheckInterruptedError extends Error {
  constructor() { super('Test process interrupted'); }
}

export function verificationProfile(cwd,name='node') {
  return resolveVerificationProfile(cwd,name,{check,CheckInterruptedError,digest});
}

export async function check(cwd,signal) {
  return runNodeGate(cwd,signal);
}

// Only CI partitions default discovery; managed checks always run the full suite.
export async function checkCiSuite(cwd,signal) {
  const groups = [];
  let total = 0;
  for (const shard of ['1/5','2/5','3/5','4/5','5/5']) {
    const counts = await runNodeGate(cwd,signal,shard);
    if (counts.failed) throw new Error(`CI test shard ${shard} failed (${counts.passed}/${counts.total} passed)`);
    groups.push({shard,...counts});
    total += counts.total;
  }
  return {total,passed:total,failed:0,groups};
}

async function runNodeGate(cwd,signal,shard) {
  // Keep Pi responsive and stop the detached test group on interruption.
  const deadline = AbortSignal.timeout(120000);
  const stop = signal ? AbortSignal.any([signal,deadline]) : deadline;
  if (stop.aborted) throw new CheckInterruptedError();
  const child = spawn(process.execPath,['--test','--test-reporter=tap',...(shard?[`--test-shard=${shard}`]:[])],{
    cwd,detached:true,stdio:['ignore','pipe','ignore'],env:{...process.env,NODE_OPTIONS:'',NODE_TEST_CONTEXT:undefined}
  });
  const chunks = [];
  let bytes = 0, error, stdout, interrupted = false;
  const output = () => stdout ??= Buffer.concat(chunks).toString('utf8');
  const missingSummary = status => (status===0 || status===1) && !tapSummary.test(output());
  const result = await new Promise(resolve=>{
    const sawInterruption = tapInterruptionStream();
    let cleanup, settled = false;
    const finish = (status,signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(cleanup);
      stop.removeEventListener('abort',interrupt);
      resolve({status,signal});
    };
    function terminate(atExit=false) {
      if (settled || cleanup) return;
      // Target the detached group while the coordinator runs or at its exit,
      // never retry later against a potentially reused group ID.
      if (child.pid && (atExit || child.exitCode===null && child.signalCode===null)) {
        try { process.kill(-child.pid,'SIGKILL'); }
        catch (error) { if (error.code!=='ESRCH') interrupted = true; }
      }
      // Wait for close, but don't wait indefinitely on inherited pipes or
      // infer settlement if the process group or its streams won't close.
      cleanup = setTimeout(()=>{
        interrupted = true;
        child.stdout.destroy();
        child.unref();
        finish();
      },1000);
    }
    function interrupt() {
      if (settled) return;
      interrupted = true;
      terminate();
    }
    stop.addEventListener('abort',interrupt,{once:true});
    child.on('error',err=>{error=err;});
    child.stdout.on('error',err=>{ if (child.pid) interrupt(); else error = err; });
    child.stdout.on('data',chunk=>{
      if (error || interrupted) return;
      bytes+=chunk.length;
      if (bytes>maxBuffer || sawInterruption(chunk)) { interrupt(); return; }
      stdout = undefined;
      chunks.push(chunk);
    });
    // A descendant can hold a pipe open after the coordinator exits. Node can
    // exit numerically on a handled signal, even without a TAP interruption
    // marker. Clean up promptly, but let queued output finish before deciding
    // whether the summary is missing.
    child.once('exit',(status,signal)=>{
      if (!cleanup && (signal || !error && missingSummary(status))) {
        interrupted = Boolean(signal);
        terminate(true);
      }
    });
    child.once('close',finish);
  });
  if (interrupted || stop.aborted || !error && (result.signal || missingSummary(result.status))) throw new CheckInterruptedError();
  return testEvidence({...result,error,stdout:output()});
}
