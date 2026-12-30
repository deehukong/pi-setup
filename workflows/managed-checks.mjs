// Reviewed argv only. The project can name native inputs, never commands,
// options, destinations, interpreters or output files.
import {lstatSync,mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,isAbsolute,join,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseUniqueJson} from '../lib/json.mjs';
import {checkSteps,nativeFile,validGate,validTestCounts} from './check-contract.mjs';
import {CheckInterruptedError,digest,ignoredPaths,revision,verificationProfile} from './gates.mjs';
import {fingerprint,pathTool,supervised} from './profiles.mjs';
import {stage} from './progress.mjs';

const runner = fileURLToPath(new URL('./profiles-pytest.py',import.meta.url));
const compile = ['-swift-version','6','-warnings-as-errors','-parse-as-library'];
const target = 'arm64-apple-ios17.0-simulator';
const args = {
  'uv-lock':['lock','--check','--offline','--no-python-downloads'],
  ruff:['check','--no-cache','--no-fix','--output-format=json','.'],
  mypy:['--no-incremental','--cache-dir=/dev/null','.']
};
const tools = {'uv-lock':['uv'],ruff:['ruff'],mypy:['mypy'],pytest:['python3','pytest'],
  'swift-build':['swiftc'],'ios-build':['xcrun','swiftc'],'ios-integration':['python3','pytest']};
const requireCheck = ok => { if (!ok) throw new Error('Unsupported managed check or evidence'); };
const single = failed => ({total:1,passed:Number(!failed),failed:Number(failed)});

function nativeInputs(cwd,steps,largeReview) {
  const kinds = ['swift','ios'].filter(name=>steps.includes(`${name}-build`));
  if (!kinds.length) return {};
  const file = join(cwd,nativeFile);
  const stat = lstatSync(file);
  requireCheck(stat.isFile() && stat.size<=4096 && stat.nlink===1);
  const bytes = readFileSync(file);
  const tree = revision(cwd,{inventory:true,review:true,largeReview});
  requireCheck(tree.files.get(nativeFile)?.tracked && !JSON.parse(tree.changes).some(row=>row.path===nativeFile) &&
    tree.files.get(nativeFile).working.endsWith(':'+digest(bytes)));
  const data = parseUniqueJson(new TextDecoder('utf8',{fatal:true}).decode(bytes));
  requireCheck(data?.version===1 && Object.keys(data).every(key=>['version','swift','ios'].includes(key)));
  const paths = new Set([nativeFile]);
  for (const kind of kinds) {
    const value = data[kind];
    requireCheck(value && Object.keys(value).length===2 && Array.isArray(value.sources) && value.sources.length>=1 &&
      value.sources.length<=32 && new Set(value.sources).size===value.sources.length && !value.sources.includes(value.test));
    for (const path of [...value.sources,value.test]) {
      requireCheck(typeof path==='string' && path.length<=240 && /^(?:[A-Za-z0-9_][\w.-]*\/)*[A-Za-z0-9_][\w.-]*$/.test(path) &&
        path.endsWith(kind==='ios' && path===value.test ? '.py' : '.swift') && tree.files.get(path)?.working);
      paths.add(path);
    }
  }
  return {data,paths,hash:digest(bytes)};
}

export function describeChecks(checks) {
  return checkSteps(checks).map(key=>({
    'uv-lock':`uv ${args['uv-lock'].join(' ')} --python <selected python3>`,
    node:'node --test --test-reporter=tap',pytest:'python3 -I -B <bundled pytest runner> (full discovery)',
    'swift-build':`swiftc ${compile.join(' ')} <sources and test>`, 'swift-test':'run native test probe',
    'ios-build':`swiftc ${compile.join(' ')} -sdk <iphonesimulator> -target ${target} <sources>`,
    'ios-integration':'python3 -I -B <bundled pytest runner> <integration test> (private simulator devices)'
  })[key] ?? `${tools[key][0]} ${args[key].join(' ')}`).join('; ');
}

function pytestEvidence({status,receipt}) {
  if (!receipt) throw new CheckInterruptedError();
  const value = parseUniqueJson(receipt);
  requireCheck(validTestCounts(value) && JSON.stringify(value)+'\n'===receipt && status===Number(value.failed>0));
  return value;
}

function staticEvidence(key,{status,stdout,stderr}) {
  requireCheck(status===0 || status===1);
  if (key==='ruff') {
    const diagnostics = parseUniqueJson(stdout);
    requireCheck(!stderr && Array.isArray(diagnostics) && diagnostics.every(d=>typeof d?.code==='string' && d.message) &&
      Boolean(diagnostics.length)===Boolean(status));
  } else if (key==='mypy') {
    requireCheck(!stderr && (status ? /Found [1-9]\d* errors? in [1-9]\d* files? \(checked [1-9]\d* source files?\)\n$/.test(stdout) :
      /^Success: no issues found in [1-9]\d* source files?\n$/.test(stdout)));
  } else {
    requireCheck(!stdout && (status ? /lockfile .*needs to be updated/.test(stderr) :
      /^Resolved [1-9]\d* packages? in [^\n]+$/m.test(stderr)));
  }
  return single(status);
}

export function managedChecks(cwd,checks='node',{largeReview=false}={}) {
  const steps = checkSteps(checks);
  const node = steps.includes('node') ? verificationProfile(cwd) : undefined;
  if (checks==='node') return {...node,facts:{},record:{}};
  const {data,paths,hash} = nativeInputs(cwd,steps,largeReview);
  const command = describeChecks(checks)+(data ? `; ${nativeFile}: ${JSON.stringify(Object.fromEntries(
    ['swift','ios'].filter(key=>steps.includes(`${key}-build`)).map(key=>[key,data[key]])))}` : '');
  const names = new Set(steps.flatMap(key=>tools[key] ?? []));
  const inputs = [...(paths ?? []),...(steps.includes('pytest') ? ['pyproject.toml','uv.lock'] : [])];
  const locate = () => {
    const path = process.env.PATH;
    const resolved = Object.fromEntries([...names].map(name=>[name,pathTool(cwd,name,path).identity]));
    // The trusted environment supplying pytest must be the one running it.
    if (resolved.python3) requireCheck(dirname(resolved.python3[0])===dirname(resolved.pytest[0]));
    // An initially visible untracked input must not disappear from the Git
    // fingerprint and review diff through a later change to ignore rules.
    requireCheck(ignoredPaths(cwd,inputs).size===0);
    for (const file of inputs) {
      const full = join(cwd,file);
      requireCheck(realpathSync.native(full)===full && lstatSync(full).isFile());
    }
    if (paths) {
      const config = join(cwd,nativeFile);
      requireCheck(lstatSync(config).size<=4096 && digest(readFileSync(config))===hash);
    }
    const script = names.has('python3') && fingerprint(runner).identity;
    return {resolved,identity:digest(JSON.stringify([1,checks,command,path,resolved,script,node?.identity,hash]))};
  };
  const {resolved,identity} = locate();
  const contract = Object.freeze({checks,identity});
  const assertCurrent = () => {
    node?.assertCurrent();
    requireCheck(locate().identity===identity);
  };
  const run = async (signal,boundary=()=>{},final=false) => {
    const base = realpathSync.native(tmpdir());
    requireCheck(base!==cwd && !base.startsWith(cwd+sep));
    const scratch = mkdtempSync(join(base,'pi-checks-'));
    const env = {PATH:process.env.PATH,HOME:scratch,TMPDIR:scratch,LANG:'en_US.UTF-8',
      PYTHONDONTWRITEBYTECODE:'1',PYTEST_DISABLE_PLUGIN_AUTOLOAD:'1'};
    const execute = (name,argv,options={}) => {
      assertCurrent();
      // Use the original spelling so a venv and Swift driver retain argv[0].
      const tool = name===probe ? probe : resolved[name][0];
      return supervised({cwd,tool,args:argv,env,signal,Interrupted:CheckInterruptedError,...options});
    };
    const probe = join(scratch,'probe');
    let builtProbe;
    const step = async key => {
      if (key==='node') return node.run(signal);
      if (key==='pytest' || key==='ios-integration') {
        const integration = key==='ios-integration';
        return pytestEvidence(await execute('python3',['-I','-B',runner,...(integration?[data.ios.test]:[])],
          {receiptPipe:true,timeout:integration?600000:300000}));
      }
      if (Object.hasOwn(args,key)) {
        const argv = key==='uv-lock' ? [...args[key],'--python',resolved.python3[0]] : args[key];
        return staticEvidence(key,await execute(tools[key][0],argv));
      }
      if (key==='swift-test') {
        requireCheck(JSON.stringify(fingerprint(probe,true).identity)===builtProbe);
        const {status,stdout,stderr} = await execute(probe,[]);
        requireCheck(!stderr && [0,1].includes(status) && stdout===`${basename(data.swift.test,'.swift')} ${status?'failed':'passed'}\n`);
        return single(status);
      }
      const ios = key==='ios-build';
      const output = ios ? join(scratch,'simulator') : probe;
      const argv = [...compile];
      const buildEnv = {...env};
      if (ios) {
        const sdk = await execute('xcrun',['--sdk','iphonesimulator','--show-sdk-path']);
        const path = sdk.stdout.trim();
        requireCheck(!sdk.status && !sdk.stderr && sdk.stdout===path+'\n' && isAbsolute(path) &&
          /^iPhoneSimulator[\d.]*\.sdk$/.test(basename(path)) && lstatSync(realpathSync.native(path)).isDirectory());
        buildEnv.SDKROOT = path;
        argv.push('-sdk',path,'-target',target,...data.ios.sources);
      } else argv.push(...data.swift.sources,data.swift.test);
      requireCheck(!lstatSync(output,{throwIfNoEntry:false}));
      const {status,stderr} = await execute('swiftc',[...argv,'-o',output],{env:buildEnv});
      if (status===1 && /:\d+:\d+: error: /.test(stderr)) return single(true);
      requireCheck(status===0 && !stderr);
      const file = lstatSync(output), binary = fingerprint(output,true);
      requireCheck(file.isFile() && file.nlink===1 && file.size>0 && binary.target===output);
      if (!ios) builtProbe = JSON.stringify(binary.identity);
      return single(false);
    };
    const result = {total:0,passed:0,failed:0,identity,steps:[]};
    let interrupted = false;
    try {
      for (const key of steps) {
        assertCurrent();
        stage(final?'final':'tests',undefined,key);
        const counts = await step(key);
        assertCurrent();
        boundary();
        result.steps.push({check:key,...counts});
        for (const field of ['total','passed','failed']) result[field]+=counts[field];
        if (counts.failed) break;
      }
      requireCheck(validGate(result,contract));
      return result;
    } catch (error) {
      interrupted = error instanceof CheckInterruptedError;
      throw error;
    } finally {
      if (!interrupted) rmSync(scratch,{recursive:true,force:true});
    }
  };
  return {name:checks,command,identity,assertCurrent,run,contract,facts:{checks,command},record:{version:3,contract}};
}
