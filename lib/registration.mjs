import {createHash,randomUUID} from 'node:crypto';
import {realpathSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {userAgentCollisionCheck} from '../tiers.mjs';
import {parseObject} from './json.mjs';
import {inspectPackages} from './packages.mjs';
import {checkUserResources,portableInputs} from './resources.mjs';
import {readLocal,receipt} from './transactions.mjs';
import {findPi,onPath} from './runtime.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const path = 'pi-setup/bootstrap.json';
const settings = 'settings.json';
const tierOutputs = [settings,'models.json',receipt];
const inputs = [...tierOutputs,'agents/planner.md',path];
const changed = () => { throw new Error('Configuration or registration changed; inspect the target and preview again'); };

// Pin filesystem identities, not merely PATH strings. This is a drift check,
// not a signature or a guarantee against an untrusted process racing exec.
function identity(file) {
  if (!file) return null;
  const {dev,ino,size,ctimeNs} = statSync(file,{bigint:true});
  return [file,realpathSync.native(file),`${dev}:${ino}:${size}:${ctimeNs}`];
}

// Hold the approved preimages in memory only. The external installer is allowed
// to append one requested source, not to rewrite other settings or tier files.
export function registration({dir,checkout,version,tiers}) {
  const verifyAgents = userAgentCollisionCheck(dir,tiers);
  const portable = portableInputs(checkout);
  const checkResources = () => {
    if (!isDeepStrictEqual(portable,portableInputs(checkout))) changed();
    checkUserResources(dir);
  };
  const read = file => readLocal(join(dir,file));
  let pi = identity(findPi(dir));
  const npm = identity(onPath('npm'));
  let approved = new Map(inputs.map(file => [file,read(file)]));
  const record = parseObject(approved.get(path) ?? '{"version":1,"managed":{},"verified":null}',path);
  const valid = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  if (record.version !== 1 || !record.managed || typeof record.managed !== 'object' || Array.isArray(record.managed) ||
      Object.entries(record.managed).some(([key,value]) => !['checkout','subagents'].includes(key) || !valid(value)) ||
      !(record.verified === null || valid(record.verified))) throw new Error('Invalid bootstrap state');

  function inspect() {
    const sources = {};
    const packages = inspectPackages({dir,checkout,version,sources});
    for (const [key,value] of Object.entries(record.managed)) {
      if (!sources[key] || hash(sources[key]) !== value) throw new Error(`Conflict: managed ${key} registration changed, moved or deleted`);
    }
    const extension = packages.installed ? [identity(packages.entry),identity(join(dir,'npm/node_modules/pi-subagents/package.json'))] : null;
    return {packages,sources,extension};
  }
  let current = inspect();
  function checkExpected(expected) {
    if (!isDeepStrictEqual(pi,identity(findPi(dir))) || !isDeepStrictEqual(npm,identity(onPath('npm')))) changed();
    for (const [file,text] of expected) if (read(file) !== text) changed();
    if (!isDeepStrictEqual(current,inspect())) changed();
    verifyAgents();
    checkResources();
  }
  const check = () => checkExpected(approved);
  function committedTiers(outputs) {
    // In package mode Planner is an input, not an authorized tier output.
    const expected = new Map(approved);
    for (const [file,text] of outputs) {
      if (!tierOutputs.includes(file)) changed();
      expected.set(file,text);
    }
    checkExpected(expected);
    approved = expected;
  }
  function installedPi(file) {
    if (pi || findPi(dir)!==file) changed();
    pi = identity(file);
    check();
  }
  const fingerprint = () => {
    const {packages,prompts,skills,extensions} = parseObject(approved.get(settings) ?? '{}',settings);
    return hash([tiers,current.sources,approved.get(receipt),pi,current.extension,approved.get('agents/planner.md'),
      portable,{packages,prompts,skills,extensions}]);
  };
  function checkRecord() {
    if (read(path) !== approved.get(path)) changed();
  }
  // Only called under the installation lock. The M1 receipt remains the commit
  // point for tier writes; it does NOT certify successful runtime verification.
  function save(verified, checkState = check) {
    checkState();
    const text = JSON.stringify({...record,verified},null,2)+'\n';
    if (text === approved.get(path)) return;
    const dest = join(dir,path);
    const temp = dest+'.'+randomUUID();
    writeFileSync(temp,text,{flag:'wx',mode:0o600,flush:true});
    try {
      checkRecord();
      renameSync(temp,dest);
    } catch (error) {
      rmSync(temp,{force:true});
      throw error;
    }
    record.verified = verified;
    approved.set(path,text);
  }
  function installed(key) {
    const next = inspect();
    if (!next.sources[key] || (key === 'subagents' && !next.packages.installed)) {
      throw new Error(`Incomplete ${key} installation; inspect the target before retrying`);
    }
    const before = parseObject(approved.get(settings) ?? '{}',settings);
    const after = read(settings);
    const added = !current.sources[key];
    if (added && key==='subagents' && next.sources[key]!==`npm:pi-subagents@${version}`) {
      throw new Error('Installer did not register the requested pi-subagents pin; inspect the package settings backup');
    }
    if (current.extension && !isDeepStrictEqual(current.extension,next.extension)) changed();
    if (added) (before.packages ??= []).push(next.sources[key]);
    if (!isDeepStrictEqual(before,parseObject(after,settings))) changed();
    if (added) record.managed[key] = hash(next.sources[key]);
    current = next;
    approved.set(settings,after);
    save(null);
  }
  // A changed configuration can cause the failure. Only the bootstrap record
  // must still match before clearing its verified marker.
  return {get packages(){return current.packages;},get pending(){return record.verified !== fingerprint();},
    get checkoutSource(){return current.sources.checkout;},get userPlanner(){return approved.get('agents/planner.md') !== undefined;},
    get hasVerification(){return record.verified !== null;},check,checkResources,installedPi,installed,committedTiers,
    verified:()=>save(fingerprint()),invalidate:()=>save(null,checkRecord)};
}
