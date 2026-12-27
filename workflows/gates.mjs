// Fixed, local Node test profile. No task, filename or child output becomes a command.
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, realpathSync} from 'node:fs';
import {join} from 'node:path';

const maxBuffer = 8 * 1024 * 1024;
export const maxReviewBytes = 32 * 1024;
const decode = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const options = cwd => ({cwd,timeout:15000,killSignal:'SIGKILL',maxBuffer,stdio:['ignore','pipe','pipe']});
export const digest = data => createHash('sha256').update(data).digest('hex');

function gitBytes(cwd,...args) {
  const result = spawnSync('git',['--no-optional-locks','--no-replace-objects','-c','core.fsmonitor=false',...args],options(cwd));
  if (result.error || result.status !== 0) throw new Error('Git evidence unavailable');
  return result.stdout;
}

const git = (cwd,...args) => decode.decode(gitBytes(cwd,...args));
const records = text => text.split('\0').filter(Boolean);

// Include ignored tracked files as well: ownership cannot rely on index status
// to hide an ignore rule that would mask a later untracked replacement.
export function ignoredPaths(cwd,paths) {
  const result = spawnSync('git',['--no-optional-locks','--no-replace-objects','-c','core.fsmonitor=false',
    'check-ignore','--no-index','-z','--stdin'],{...options(cwd),stdio:['pipe','pipe','pipe'],input:paths.join('\0')+'\0'});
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

// Use one raw-byte walk for the fingerprint and optional review text. HEAD,
// index, and effective working files are distinct, even behind Git flags or filters.
export function revision(cwd,{review=false,inventory=false}={}) {
  if (Object.keys(process.env).some(k=>/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY)$/.test(k)) ||
      realpathSync.native(cwd)!==cwd || git(cwd,'rev-parse','--show-toplevel')!==cwd+'\n') {
    throw new Error('Use the canonical Git project root without redirection');
  }
  const head = git(cwd,'rev-parse','--verify','HEAD^{commit}').trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) throw new Error('Unsupported commit identity');
  const index = git(cwd,'ls-files','--stage','-z');
  const base = entries(git(cwd,'ls-tree','-rz','--full-tree',head),/^(100(?:644|755)) blob ([a-f0-9]+)\t([\s\S]+)$/,head.length);
  const staged = entries(index,/^(100(?:644|755)) ([a-f0-9]+) 0\t([\s\S]+)$/,head.length);
  const paths = [...new Set([...base.keys(),...staged.keys(),...records(git(cwd,'ls-files','-z','--others','--exclude-standard'))])].sort();
  const hash = createHash('sha256').update(JSON.stringify([cwd,head,index]));
  const blobId = bytes => createHash(head.length===40?'sha1':'sha256').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  const rows = [];
  const files = inventory ? new Map() : undefined;
  const headRef = inventory ? digest(git(cwd,'rev-parse','--symbolic-full-name','HEAD')) : undefined;
  const indexFlags = inventory ? digest(git(cwd,'ls-files','-v','-z')) : undefined;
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
    if (reviewBytes>maxReviewBytes) throw new Error('Review evidence is too large');
    rows.push(line);
  }
  return {head,index:digest(index),revision:hash.digest('hex'),...(review?{changes:`[${rows.join(',')}]`}:{}),
    ...(inventory?{files,headRef,indexFlags}:{})};
}

// Validate the fixed Node reporter's record stream, not arbitrary TAP or YAML.
// Each nesting has its own numbered results and plan. Count only reporter
// diagnostics that classify each result as a test or suite.
function tapResults(body,plan) {
  const invalid = () => { throw new Error('Invalid Node TAP result or plan'); };
  const scope = () => ({count:0,planned:false,failed:false});
  const groups = [scope()];
  const lines = body.split('\n');
  let suites = 0, passed = 0, failed = 0;
  for (let i=0;i<lines.length;i++) {
    const line = lines[i];
    if (line.startsWith('# Interrupted while running:')) invalid();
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
    const result = /^(ok|not ok) ([1-9]\d*)(?: - ([^\r\n]+))?$/.exec(record);
    const nestedPlan = /^1\.\.([1-9]\d*)$/.exec(record);
    // Node escapes literal hash characters in labels; any unescaped hash
    // introduces unsupported TAP syntax (including SKIP/TODO, in any case).
    if ((!result && !nestedPlan) || (result?.[3] && /(?:^|[^\\])(?:\\\\)*#/.test(result[3])) ||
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
    const diagnostic = `${indent}  `;
    if (lines[++i]!==`${diagnostic}---`) invalid();
    // Node emits only duration_ms and type for an ok result, in that order.
    // A not ok result can carry additional, user-controlled error detail.
    if (!failedResult) {
      const durationLine = lines[++i];
      if (!durationLine?.startsWith(diagnostic)) invalid();
      const duration = /^duration_ms: ((?:0|[1-9]\d*)(?:\.\d+)?)$/.exec(durationLine.slice(diagnostic.length))?.[1];
      if (!Number.isFinite(Number(duration))) invalid();
    }
    let kind;
    for (++i;i<lines.length && lines[i]!==`${diagnostic}...`;i++) {
      if (!lines[i].startsWith(diagnostic)) invalid();
      if (!lines[i].startsWith(`${diagnostic}type:`)) {
        if (!failedResult) invalid();
        continue;
      }
      if (kind) invalid();
      kind = /^type: '(test|suite)'$/.exec(lines[i].slice(diagnostic.length))?.[1];
      if (!kind) invalid();
    }
    if (i===lines.length || !kind) invalid();
    if (kind==='suite') suites++;
    else if (failedResult) failed++;
    else passed++;
  }
  if (groups.length!==1 || groups[0].count!==plan) invalid();
  return {suites,passed,failed,failedRun:groups[0].failed};
}

// Require the native TAP summary as well as an observed clean process exit.
// A real failed assertion is correctable; absence of reliable evidence is not.
export function testEvidence({error,status,signal,stdout}) {
  if (error || signal || ![0,1].includes(status) || typeof stdout!=='string') throw new Error('Test process did not settle');
  const summary = /\n1\.\.(\d+)\n# tests (\d+)\n# suites (\d+)\n# pass (\d+)\n# fail (\d+)\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms ((?:0|[1-9]\d*)(?:\.\d+)?)\n?(?![\s\S])/.exec(stdout);
  const header = 'TAP version 13\n';
  if (!summary || !stdout.startsWith(header)) throw new Error('Missing, skipped or interrupted test evidence');
  const counts = summary.slice(1,6);
  const [plan,total,suites,passed,failed] = counts.map(Number);
  const duration = Number(summary[6]);
  if (counts.some(text=>!/^(?:0|[1-9]\d*)$/.test(text) || !Number.isSafeInteger(Number(text))) ||
      !Number.isSafeInteger(total+suites) || total<1 || plan<1 || plan>total+suites ||
      total!==passed+failed || status!==Number(failed>0) || !Number.isFinite(duration) || duration>Number.MAX_SAFE_INTEGER) {
    throw new Error('Inconsistent test evidence');
  }
  const results = tapResults(stdout.slice(header.length,summary.index),plan);
  if (results.suites!==suites || results.passed!==passed || results.failed!==failed || results.failedRun!==Boolean(status)) {
    throw new Error('TAP results disagree with the test summary');
  }
  return {total,passed,failed};
}

export class CheckInterruptedError extends Error {
  constructor() { super('Test process interrupted'); }
}

export async function check(cwd,signal) {
  // Keep Pi responsive. On timeout/abort stop the whole test group, not just
  // the coordinator, and wait for close before returning to the workflow.
  const deadline = AbortSignal.timeout(120000);
  const stop = signal ? AbortSignal.any([signal,deadline]) : deadline;
  if (stop.aborted) throw new CheckInterruptedError();
  const child = spawn(process.execPath,['--test','--test-reporter=tap'],{
    cwd,detached:true,stdio:['ignore','pipe','ignore'],env:{...process.env,NODE_OPTIONS:'',NODE_TEST_CONTEXT:undefined}
  });
  const chunks = [];
  let bytes = 0, error;
  function terminate() {
    error = new Error('Test interrupted or evidence too large');
    if (child.pid) {
      try { process.kill(-child.pid,'SIGKILL'); }
      catch { child.kill('SIGKILL'); }
    }
  }
  stop.addEventListener('abort',terminate,{once:true});
  try {
    const result = await new Promise(resolve=>{
      child.on('error',err=>{error=err;});
      child.stdout.on('error',terminate);
      child.stdout.on('data',chunk=>{
        if (error) return;
        bytes+=chunk.length;
        if (bytes>maxBuffer) terminate();
        else chunks.push(chunk);
      });
      child.once('close',(status,signal)=>resolve({status,signal}));
    });
    if (stop.aborted || result.signal && !error) throw new CheckInterruptedError();
    return testEvidence({...result,error,stdout:Buffer.concat(chunks).toString('utf8')});
  } finally { stop.removeEventListener('abort',terminate); }
}
