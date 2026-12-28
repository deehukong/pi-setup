import {parseUniqueJson} from '../lib/json.mjs';

const timestamp = /^(\d{4})-(\d\d)-(\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const daysInMonth = [0,31,28,31,30,31,30,31,31,30,31,30,31];
const elapsedText = /^\d+\.\d{3}s\n$/;
const partialElapsedText = /^(?:\d+(?:\.(?:\d{0,3}|\d{3}s))?)?$/;
const test2jsonInputBytes = 4096;
const goFrameMarker = '\x16';
const trailerPrefixes = {F:['fail','FAIL\t'],o:['pass','ok  \t'],'?':['skip','?   \t'],[goFrameMarker]:['fail',`${goFrameMarker}FAIL\t`]};
// Go's fatalsignal prints an exact runtime signal table entry. TestMain
// cleanup can log arbitrary SIG-like text even after the bare FAIL marker.
const runtimeSignalOutput = /SIG(?:QUIT: quit|ILL: illegal instruction|TRAP: trace trap|ABRT: abort|EMT: emulate instruction executed|FPE: floating-point exception|BUS: bus error|SEGV: segmentation violation|STKFLT: stack fault|SYS: bad system call)\n/;
const durationText = String.raw`(?:(?:\d{1,7}h\d{1,2}m|\d{1,2}m)?\d{1,2}(?:\.\d{1,9})?s|\d{1,3}(?:\.\d{1,6})?(?:ns|µs|ms))`;
const timeoutOutput = new RegExp([
  String.raw`panic: test timed out after ${durationText}\n`,
  String.raw`\*\*\* Test killed(?: with quit)?: ran too long \(${durationText}\)\.\n`,
  String.raw`\*\*\* Test I/O incomplete ${durationText} after exiting\.\n`
].join('|'));
// os.ProcessState.String uses syscall.Signal.String (Darwin/Linux signal
// labels, or a numeric fallback), with an optional core-dump suffix.
const exitSignalNames = new Set([
  'abort trap','aborted','alarm clock','bad system call','broken pipe','bus error','child exited','continued',
  'CPU time limit exceeded','cputime limit exceeded','EMT trap','file size limit exceeded','filesize limit exceeded',
  'floating point exception','hangup','I/O possible','illegal instruction','information request','interrupt','killed',
  'power failure','profiling timer expired','quit','segmentation fault','stack fault','stopped','stopped (signal)',
  'stopped (tty input)','stopped (tty output)','suspended','suspended (signal)','terminated','trace/BPT trap',
  'trace/breakpoint trap','urgent I/O condition','user defined signal 1','user defined signal 2','virtual timer expired',
  'window changed','window size changes'
]);
const exitSignalOutput = /signal: ([^:\n]+?)(?: \(core dumped\))?\n$/;
const numericSignalName = /^signal [1-9]\d{0,2}$/;
const stopSuffixLimit = 128;
const jsonLineLimit = 64*1024;
const testName = /^(?:Test|Example|Fuzz)[^\s\x00-\x1f\x7f]*$/u;
const packageName = /^[^\s\x00-\x1f\x7f]+$/u;
const validElapsed = elapsed => Number.isFinite(elapsed) && elapsed>=0 && elapsed<=Number.MAX_SAFE_INTEGER;
const hasFields = (event,keys) => Object.keys(event).length===keys.length && keys.every(key=>Object.hasOwn(event,key));
function invalid() { throw new Error('Invalid Go test evidence'); }

function validTimestamp(time) {
  const match = typeof time==='string' && timestamp.exec(time);
  if (!match) return false;
  const [year,month,day] = match.slice(1).map(Number);
  const leapFebruary = month===2 && year%4===0 && (year%100!==0 || year%400===0);
  return month>=1 && month<=12 && day>=1 && day<=daysInMonth[month]+Number(leapFebruary);
}

function hasExitSignal(line) {
  const name = exitSignalOutput.exec(line.slice(-stopSuffixLimit))?.[1];
  return name!==undefined && (exitSignalNames.has(name) || numericSignalName.test(name));
}

// Match the exact package and trailer grammar without buffering the line.
// The unmatched fixed text is bounded by the Package field of one JSON record.
function advanceTrailer(candidate,output) {
  const prefix = candidate.rest.slice(0,output.length);
  if (!output.startsWith(prefix)) return;
  candidate.rest = candidate.rest.slice(prefix.length);
  if (candidate.rawBytes!==undefined) candidate.rawBytes+=Buffer.byteLength(output);
  if (candidate.rest) return 'partial';
  const tail = output.slice(prefix.length);
  if (candidate.action==='skip') return tail ? undefined : 'complete';
  const elapsed = candidate.elapsed+tail;
  const newline = elapsed.indexOf('\n');
  if (newline!==-1) {
    return newline===elapsed.length-1 && elapsedText.test(elapsed) ? 'complete' : undefined;
  }
  if (!partialElapsedText.test(elapsed)) return;
  // The value of the seconds does not affect validation; keep at most one
  // digit of the integral part even if the field spans many records.
  candidate.elapsed = elapsed.replace(/^\d+/,'0');
  return 'partial';
}

function observeTrailer(pkg,prior,test,output) {
  let candidate = prior?.candidate;
  let match = candidate && advanceTrailer(candidate,output);
  const split = Boolean(match);
  if (!match) {
    const [action,prefix] = trailerPrefixes[output[0]] ?? [];
    if (!action) return {};
    candidate = {action,rest:`${prefix}${pkg}\t${action==='skip' ? '[no test files]\n' : ''}`,
      elapsed:'',attributed:false,lineStart:!prior?.suffix,rawBytes:output[0]===goFrameMarker ? 0 : undefined};
    match = advanceTrailer(candidate,output);
  }
  if (!match) return {};
  candidate.attributed ||= test!==undefined;
  if (match==='partial') return {candidate};
  // The Go converter normally strips the fail framing marker. It can leak
  // into output only when the marked line overflows its 4 KiB input buffer.
  if (candidate.rawBytes!==undefined && candidate.rawBytes<=test2jsonInputBytes) return {};
  // A hidden driver marker can delimit output after a partial line. That
  // is sufficient for stop detection, but not unambiguous split evidence.
  const eligible = !candidate.attributed && (split ? candidate.lineStart : candidate.rawBytes===undefined);
  return {trailer:{action:candidate.action,attributed:candidate.attributed,eligible}};
}

export function goEvidence() {
  const decoder = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  const packages = new Map();
  const observations = new Map();
  let pending = [], bytes = 0, malformed = false, passed = 0, failed = 0, interrupted = false;

  function observeOutput(pkg,action,test,output) {
    const prior = observations.get(pkg);
    if (action!=='output' || typeof output!=='string' || !output) {
      if (prior?.kind) observations.set(pkg,{kind:prior.kind});
      else observations.delete(pkg);
      return;
    }
    const {trailer,candidate} = observeTrailer(pkg,prior,test,output);
    if (trailer?.action==='fail') {
      if (prior?.kind) interrupted = true;
      observations.delete(pkg);
      return trailer;
    }
    // Go can append a stop diagnostic to an unfinished line and split
    // that line into output events, regardless of the current Test field.
    const line = (prior?.suffix ?? '')+output;
    const suffix = line.slice(Math.max(line.lastIndexOf('\n')+1,line.length-stopSuffixLimit));
    // An OS signal diagnostic is adjacent to the driver failure line, which
    // may now take several records to confirm. Runtime stops may have stacks.
    const adjacentSignal = candidate?.action==='fail' && prior?.kind==='signal';
    const kind = prior?.kind==='runtime' || runtimeSignalOutput.test(line) || timeoutOutput.test(line) ? 'runtime' :
      adjacentSignal || hasExitSignal(line) ? 'signal' : undefined;
    if (suffix || kind || candidate) observations.set(pkg,{suffix,kind,candidate});
    else observations.delete(pkg);
    return trailer;
  }

  function eventLine(line) {
    const event = parseUniqueJson(line);
    if (!event || typeof event!=='object' || Array.isArray(event)) invalid();
    const {Action:action,Package:pkg,Test:test,Elapsed:elapsed,Time:time,Output:output} = event;
    if (action==='build-fail') invalid();
    if (action==='build-output') {
      if (!hasFields(event,['Action','ImportPath','Output']) || typeof event.ImportPath!=='string' ||
          typeof output!=='string' || !output) invalid();
      return;
    }
    if (typeof pkg!=='string' || !packageName.test(pkg)) invalid();
    // Observe possible stops even if the record cannot validate as evidence.
    const trailer = observeOutput(pkg,action,test,output);
    if (!validTimestamp(time) || test!==undefined && (typeof test!=='string' || !testName.test(test))) invalid();
    // An oversized name is ineligible, but a consistent lifecycle can still
    // distinguish completed testing from an interrupted test process.
    if (pkg.length>4096 || test?.length>4096) malformed = true;
    const fields = ['Action','Package','Time',...(test===undefined?[]:['Test'])];
    if (action==='output' && (!hasFields(event,[...fields,'Output']) || typeof output!=='string' || !output)) invalid();
    const state = packages.get(pkg);
    if (action==='start') {
      if (state || test!==undefined || !hasFields(event,fields)) invalid();
      packages.set(pkg,{tests:new Map(),open:0,failed:0});
      return;
    }
    if (!state || state.closed) invalid();
    const item = state.tests.get(test);
    if (action==='output') {
      if (test!==undefined && !item || state.trailer) invalid();
      // `go test` synthesizes the final tab-separated line even on an early
      // exit. A separate bare PASS/FAIL must come from completed testing.
      if (trailer?.action==='fail' && trailer.attributed) invalid();
      if (trailer?.eligible) state.trailer = trailer.action;
      else if (test===undefined && !state.open && state.tests.size && (output==='PASS\n' || output==='FAIL\n')) {
        if (state.marker) invalid();
        state.marker = output==='PASS\n' ? 'pass' : 'fail';
        // Only completion consistent with the test outcomes clears an
        // earlier suspicion; diagnostics after this marker still count.
        if (state.marker===(state.failed ? 'fail' : 'pass')) observations.delete(pkg);
      }
      return;
    }
    if (['pass','fail','skip'].includes(action)) {
      if (!hasFields(event,[...fields,'Elapsed']) || !validElapsed(elapsed)) invalid();
      if (test===undefined) {
        state.closed = true;
        if (state.trailer!==action || state.open || (action==='skip' ? state.tests.size!==0 :
          !state.tests.size || state.marker!==action || Boolean(state.failed)!==(action==='fail'))) invalid();
        return;
      }
      if (!item || !['running','resumed'].includes(item.phase) || item.open ||
          item.childFailed && action!=='fail' || state.marker || state.trailer) invalid();
      item.phase = 'closed';
      state.open--;
      if (item.parent) { item.parent.open--; item.parent.childFailed ||= action==='fail'; }
      // A test-level skip closes the test for settlement, never for evidence.
      if (action==='skip') malformed = true;
      else if (action==='fail') { failed++; state.failed++; }
      else passed++;
      return;
    }
    if (test===undefined || !hasFields(event,fields) || state.marker || state.trailer) invalid();
    if (action==='run') {
      if (item) invalid();
      let parent;
      // Slashes are also legal within one subtest name, so use the nearest
      // still-running ancestor rather than requiring every path component.
      for (let end=test.lastIndexOf('/');end!==-1;end=test.lastIndexOf('/',end-1)) {
        const candidate = state.tests.get(test.slice(0,end));
        if (candidate && ['running','resumed'].includes(candidate.phase)) { parent = candidate; break; }
      }
      if (!parent && test.includes('/')) invalid();
      if (parent) parent.open++;
      state.open++;
      state.tests.set(test,{parent,phase:'running',open:0});
    } else if (action==='pause' && item?.phase==='running') item.phase = 'paused';
    else if (action==='cont' && item?.phase==='paused') item.phase = 'resumed';
    else invalid();
  }

  function append(chunk) {
    bytes+=chunk.length;
    if (bytes>jsonLineLimit) {
      pending = [];
      interrupted = true;
      return false;
    }
    if (chunk.length) pending.push(chunk);
    return true;
  }

  return {
    write(chunk) {
      if (interrupted) return true;
      let start = 0;
      // Frame bytes before decoding so a malformed record cannot hide a
      // subsequent line (including a signal diagnostic) in the same chunk.
      for (let end;(end=chunk.indexOf(10,start))!==-1;start=end+1) {
        if (!append(chunk.subarray(start,end))) return true;
        try { eventLine(decoder.decode(Buffer.concat(pending,bytes))); }
        catch { malformed = true; }
        bytes = 0;
        pending = [];
        if (interrupted) return true;
      }
      append(chunk.subarray(start));
      return interrupted;
    },
    finish(status) {
      const total = passed+failed;
      if (bytes || malformed || !total || status!==Number(failed>0) || [...packages.values()].some(state=>!state.closed)) invalid();
      return {total,passed,failed};
    }
  };
}
