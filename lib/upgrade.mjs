import {spawnSync} from 'node:child_process';
import {accessSync,constants,mkdirSync,mkdtempSync,readdirSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {delimiter,dirname,join,resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {syncTiers} from '../tiers.mjs';
import {checkout,pins,validatePlatform} from './bootstrap.mjs';
import {dependenciesFile,tierFile,upgradesFile} from '../config/paths.mjs';
import {parseObject} from './json.mjs';
import {registration} from './registration.mjs';
import {onPath} from './runtime.mjs';
import {checkIdle,readLocal,receipt,safeDirectory} from './transactions.mjs';
import {assertPrivate,copyCache,directory,hash,id,inspectCache,inspectPi,inspectStage,stamp,stat,text} from './upgrade-files.mjs';

const bootstrapReceipt = 'pi-setup/bootstrap.json';
const intentName = 'intent.json';
const readyName = 'ready.json';
const asVersion = value => typeof value === 'string' && /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(value) &&
  value.split('.').map(Number).every(Number.isSafeInteger);
const hasKeys = (value,keys) => value && typeof value === 'object' && Object.keys(value).length === keys.length &&
  keys.every(key => Object.hasOwn(value,key));
const quote = path => "'"+path.replaceAll("'","'\\''")+"'";
const save = (path,content) => writeFileSync(path,content,{flag:'wx',mode:0o600,flush:true});

function reviewedUpgrade() {
  const dependencyText = readLocal(dependenciesFile);
  const dependencies = parseObject(dependencyText,'dependencies.json');
  if (!isDeepStrictEqual(pins,dependencies) || !asVersion(pins.minimumNode) || !asVersion(pins.pi?.version) || !asVersion(pins.subagents?.version) ||
      !Array.isArray(pins.platforms) || !pins.platforms.every(p => ['darwin','linux'].includes(p)) ||
      !Array.isArray(pins.subagents?.builtins) || new Set(pins.subagents.builtins).size !== pins.subagents.builtins.length ||
      !pins.subagents.builtins.every(role => typeof role === 'string' && /^[a-z][a-z0-9-]*$/.test(role))) {
    throw new Error('Invalid active dependency manifest');
  }
  validatePlatform();
  if (!['x64','arm64'].includes(process.arch) || process.getuid() !== process.geteuid() || process.getgid() !== process.getegid()) {
    throw new Error('Unsupported upgrade environment; use ordinary macOS or Linux Node on x64 or arm64');
  }
  const upgradeText = readLocal(upgradesFile);
  const reviewed = parseObject(upgradeText,'upgrades.json');
  const {from,to} = reviewed;
  if (!hasKeys(reviewed,['version','from','to']) || reviewed.version !== 1 ||
      ![from,to].every(pair => hasKeys(pair,['pi','subagents']) && asVersion(pair.pi) && asVersion(pair.subagents)) ||
      to.pi !== pins.pi.version || from.subagents !== to.subagents || to.subagents !== pins.subagents.version) {
    throw new Error('Invalid reviewed upgrade pair or destination does not match the active pins');
  }
  const firstDifference = to.pi.split('.').map((part,i) => Number(part)-Number(from.pi.split('.')[i])).find(n => n !== 0);
  if (!(firstDifference > 0)) throw new Error('Reviewed upgrade must increase the Pi version; downgrade and same-version transitions are unsupported');
  return {from,to,manifest:hash([dependencyText,upgradeText]),environment:[process.platform,process.arch,process.versions.node]};
}

function checkManagedIdle(dir) {
  checkIdle(dir);
  // M4 and M5 share this private per-project claim, including uncertain runs.
  const work = safeDirectory(join(dir,'pi-setup/implementation'));
  if (!stat(work)) return;
  for (const project of readdirSync(work)) {
    if (!/^[a-f0-9]{64}$/.test(project)) throw new Error('Unrecognized managed implementation state');
    if (stat(join(safeDirectory(join(work,project)),'active'))) throw new Error('Active or interrupted managed implementation/milestone; resolve its claim before upgrading');
  }
}

function sourceProfile(path,reviewed) {
  const target = directory(path,'agent profile');
  if (!stat(target)?.isDirectory()) throw new Error('Upgrade requires an existing bootstrap agent profile');
  const dir = realpathSync.native(target);
  checkManagedIdle(dir);
  const runtime = safeDirectory(join(dir,'pi-setup/runtime'));
  const info = stat(runtime);
  if (!info?.isDirectory() || info.uid !== BigInt(process.getuid()) || (info.mode & 0o077n)) {
    throw new Error('Expected a user-owned private bootstrap runtime under the selected agent profile');
  }
  const pi = inspectPi(runtime,pins.pi.package);
  if (![reviewed.from.pi,reviewed.to.pi].includes(pi.version)) throw new Error('Unsupported private Pi source version');
  const selected = onPath('pi');
  if (selected && realpathSync.native(selected) !== pi.entry) throw new Error('A foreign Pi on PATH shadows the private source; restore the original selection before upgrading');
  const files = [bootstrapReceipt,receipt,'settings.json','models.json'];
  const approved = files.map(file => readLocal(join(dir,file)));
  if (approved[0] === undefined || approved[1] === undefined) throw new Error('Missing bootstrap or tier ownership receipt; upgrade requires a verified source');
  const state = parseObject(approved[0],bootstrapReceipt);
  if (state.managed?.subagents !== hash(`npm:${pins.subagents.package}@${reviewed.from.subagents}`) ||
      !Object.hasOwn(state.managed ?? {},'checkout')) {
    throw new Error('Upgrade requires bootstrap-managed checkout and pinned pi-subagents registrations');
  }
  const tiers = parseObject(readLocal(tierFile),'model-tiers.json');
  const guard = registration({dir,checkout,version:reviewed.from.subagents,tiers});
  if (!guard.packages.installed || !guard.packages.declared || !guard.packages.registered) throw new Error('Incomplete source registration');
  const tierPlan = syncTiers({dir,tiers,dryRun:true,checkResources:guard.checkResources});
  guard.check();
  if (tierPlan.files.length || tierPlan.receiptChanged || guard.pending) throw new Error('Source bootstrap verification or tier state is pending or drifted');
  if (files.some((file,i) => readLocal(join(dir,file)) !== approved[i])) throw new Error('Source profile changed during inspection');
  checkManagedIdle(dir);
  return {dir,bin:pi.bin,version:pi.version,fingerprint:hash([id(stat(dir)),approved,pi.fingerprint])};
}

function stageIntent(location,source,reviewed) {
  return text({version:1,stage:location,source,reviewed});
}

function exactEntries(path,names) {
  return isDeepStrictEqual(readdirSync(path).sort(),[...names].sort());
}

function stagedRuntime(path,reviewed) {
  const dir = safeDirectory(join(path,'runtime'));
  assertPrivate(dir,'directory');
  const runtime = inspectPi(dir,pins.pi.package);
  if (runtime.version !== reviewed.to.pi) throw new Error('Staged package metadata does not match the reviewed destination version');
  return runtime;
}

function verifyStage(location,source,reviewed) {
  const {stage} = location;
  try {
    assertPrivate(stage,'directory');
    if (!exactEntries(stage,[intentName,readyName,'runtime'])) throw new Error('Incomplete or unexpected stage contents');
    const intent = stageIntent(location,source,reviewed);
    for (const name of [intentName,readyName]) assertPrivate(join(stage,name),'file');
    if (readLocal(join(stage,intentName)) !== intent) throw new Error('Stage provenance does not match the source, reviewed pair or environment');
    const candidate = stagedRuntime(stage,reviewed);
    if (readLocal(join(stage,readyName)) !== text({version:1,intent:hash(intent),candidate})) throw new Error('Staged runtime or ready receipt changed');
    return candidate.bin;
  } catch (error) {
    throw new Error(`${error.message}. Preserve the existing stage; choose a fresh --stage-dir`);
  }
}

function bundledTools() {
  const node = realpathSync.native(process.execPath);
  const npm = resolve(node,'../../lib/node_modules/npm/bin/npm-cli.js');
  safeDirectory(dirname(npm));
  if (!stat(node)?.isFile() || !stat(npm)?.isFile()) throw new Error('Upgrade requires a standard Node distribution with bundled npm');
  accessSync(node,constants.X_OK);
  accessSync(npm,constants.R_OK);
  return {node,npm,fingerprint:hash([stamp(stat(node)),stamp(stat(npm))])};
}

function run(program,args,env,cwd,label,timeout) {
  const result = spawnSync(program,args,{env,cwd,timeout,killSignal:'SIGKILL',maxBuffer:1024*1024,
    encoding:'utf8',stdio:['ignore','pipe','pipe']});
  if (result.error || result.status !== 0) {
    throw new Error(`${label} failed (${result.error?.code ?? result.signal ?? result.status}); inspect the offline cache and stage locally`);
  }
  return result.stdout.trim();
}

function installStage(location,source,reviewed,cache,tools,recheckSource) {
  const {stage} = location;
  const readStage = () => inspectStage(stage,source.dir);
  const checkCache = () => {
    if (!isDeepStrictEqual(inspectCache(cache.cache,source.dir,stage),cache)) throw new Error('Offline npm cache changed during staging');
  };
  recheckSource();
  checkCache();
  if (!isDeepStrictEqual(readStage(),location)) throw new Error('Stage path changed; choose a fresh --stage-dir');
  // Exclusive claim; never replace an existing path.
  try { mkdirSync(stage,{mode:0o700}); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('The stage directory appeared during staging; preserve it and choose a fresh --stage-dir');
  }
  let scratch,scratchId;
  const removeScratch = () => {
    if (!scratchId) return;
    const expected = scratchId;
    scratchId = undefined;
    try {
      if (id(stat(safeDirectory(scratch))) !== expected) throw new Error();
      rmSync(scratch,{recursive:true,force:true});
    } catch { throw new Error(`Cannot safely remove disposable directory ${scratch}; inspect it privately`); }
  };
  try {
    const claimed = readStage();
    if (claimed.parentId !== location.parentId || !claimed.stageId) throw new Error('Stage directory changed during creation');
    assertPrivate(stage,'directory');
    const intent = stageIntent(claimed,source,reviewed);
    save(join(stage,intentName),intent);
    const runtime = join(stage,'runtime');
    mkdirSync(runtime,{mode:0o700});
    const runtimeId = id(stat(runtime));
    scratch = mkdtempSync(join(dirname(stage),'.pi-setup-upgrade-'));
    scratchId = id(stat(scratch));
    const bin = join(scratch,'bin');
    const home = join(scratch,'home');
    mkdirSync(bin,{mode:0o700});
    mkdirSync(home,{mode:0o700});
    symlinkSync(tools.node,join(bin,'node'));
    const npmCache = join(scratch,'cache');
    mkdirSync(npmCache,{mode:0o700});
    const userConfig = join(scratch,'user.npmrc');
    const globalConfig = join(scratch,'global.npmrc');
    save(userConfig,'');
    save(globalConfig,'');
    copyCache(cache,join(npmCache,'_cacache'));
    // Credentials, NODE_OPTIONS, npm configuration, proxy variables and the
    // caller's PATH are not passed to either child process.
    const env = {HOME:home,PATH:bin,TMPDIR:scratch,PI_CODING_AGENT_DIR:join(scratch,'agent'),PI_OFFLINE:'1',NO_COLOR:'1'};
    const checkStage = () => {
      if (!isDeepStrictEqual(readStage(),claimed) || id(stat(runtime)) !== runtimeId ||
          (scratchId && id(stat(safeDirectory(scratch))) !== scratchId) ||
          !exactEntries(stage,[intentName,'runtime']) || readLocal(join(stage,intentName)) !== intent) {
        throw new Error('Stage path or intent changed during staging');
      }
      assertPrivate(stage,'directory');
      assertPrivate(runtime,'directory');
      assertPrivate(join(stage,intentName),'file');
    };
    checkCache();
    recheckSource();
    if (!isDeepStrictEqual(bundledTools(),tools)) throw new Error('Bundled Node or npm changed during staging');
    checkStage();
    if (readdirSync(runtime).length) throw new Error('Stage runtime is not empty');
    run(tools.node,[tools.npm,'install','--global=false','--workspaces=false','--prefix',runtime,'--offline',
      '--cache',npmCache,'--userconfig',userConfig,'--globalconfig',globalConfig,'--no-save','--no-package-lock',
      '--ignore-scripts','--no-fund','--no-audit','--no-update-notifier',`${pins.pi.package}@${reviewed.to.pi}`],env,scratch,'Offline Pi installation',180000);
    checkStage();
    const candidate = stagedRuntime(stage,reviewed);
    if (run(candidate.bin,['--version'],env,scratch,'Staged Pi version check',30000) !== reviewed.to.pi) throw new Error('Staged Pi reported an unexpected version');
    checkCache();
    recheckSource();
    checkStage();
    if (!isDeepStrictEqual(stagedRuntime(stage,reviewed),candidate)) throw new Error('Staged runtime changed during verification');
    removeScratch();
    checkStage();
    // An interrupted/partial exclusive write cannot match the full expected
    // receipt. Publish it only after the candidate and source are verified.
    save(join(stage,readyName),text({version:1,intent:hash(intent),candidate}));
    return candidate.bin;
  } catch (error) {
    let cleanup = '';
    try { removeScratch(); }
    catch { cleanup = ` Inspect the preserved disposable directory ${scratch} privately.`; }
    throw new Error(`${error.message}. Preserve ${stage} and the original selection; retry with a fresh --stage-dir.${cleanup}`);
  }
}

export function upgrade({agent,stage,cache,apply}) {
  const reviewed = reviewedUpgrade();
  const source = sourceProfile(agent,reviewed);
  const recheckSource = () => {
    if (!isDeepStrictEqual(reviewedUpgrade(),reviewed) || !isDeepStrictEqual(sourceProfile(agent,reviewed),source)) {
      throw new Error('Reviewed upgrade or source changed; preview again');
    }
  };
  const location = stage === undefined ? undefined : inspectStage(stage,source.dir);
  if (location?.stage.includes(delimiter)) throw new Error('Stage path cannot contain the PATH delimiter');
  const offline = apply ? inspectCache(cache,source.dir,location.stage) : undefined;
  let candidate;
  if (location?.stageId) {
    recheckSource();
    candidate = verifyStage(location,source,reviewed);
    if (!isDeepStrictEqual(inspectStage(stage,source.dir),location)) throw new Error('Stage path changed during inspection');
  } else if (apply && source.version !== reviewed.to.pi) {
    candidate = installStage(location,source,reviewed,offline,bundledTools(),recheckSource);
  }
  console.log(`Source profile: ${source.dir}\nPrivate Pi ${source.version}: ${source.bin}`);
  console.log(`Verified source registrations: pi-subagents ${reviewed.from.subagents} and this checkout; tier ownership matches.`);
  if (candidate) {
    console.log(`Staged ready: Pi ${reviewed.to.pi} at ${candidate}. The original selection is unchanged.`);
    console.log('To opt in for one session, prepend the staged bin directory to PATH and use the same agent profile:');
    console.log(`export PATH=${quote(dirname(candidate))}\${PATH:+":$PATH"}`);
    console.log(`node bin/pi-setup.mjs bootstrap --dry-run --agent-dir ${quote(source.dir)}`);
    console.log(`node bin/pi-setup.mjs doctor --runtime --agent-dir ${quote(source.dir)}`);
    console.log('Run bootstrap --apply separately if needed/approved, then recheck doctor. Restore the original PATH to select the old runtime.');
    console.log('Stage readiness verifies layout and version only; shared profile/runtime capabilities require fresh verification.');
    return 0;
  }
  if (source.version === reviewed.to.pi) {
    console.log(`Current: private Pi already matches ${reviewed.to.pi}. No upgrade needed.`);
    return 0;
  }
  console.log(`Upgrade pending: Pi ${reviewed.from.pi} -> ${reviewed.to.pi}. Apply only to a fresh --stage-dir with an offline --cache.`);
  return 1;
}
