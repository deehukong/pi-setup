import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {parseArgs} from 'node:util';
import {parseObject} from '../lib/json.mjs';
import {readUtf8,targetDirectory} from '../lib/transactions.mjs';

function report({dir,adopt}, {pi,packages,tierPlan,guard}, {checkout,pins,portableCommands}) {
  console.log(`Target: ${dir}\nCheckout: ${checkout}`);
  console.log(`Platform: ${process.platform}/${process.arch}; Node ${process.versions.node}; Git found`);
  console.log(`Pi ${pins.pi.version}: ${pi ? `found ${pi} (version unverified)` : 'missing; install in target/pi-setup/runtime'}`);
  console.log(`pi-subagents ${pins.subagents.version}: ${packages.installed ? 'installed' : 'missing'}; ${packages.declared ? 'declared' : 'not registered'}`);
  if (!packages.installed || !packages.declared) {
    const action = packages.installed ? 'Register installed package' : 'Install pinned package';
    console.log(`${action}: npm:${pins.subagents.package}@${pins.subagents.version}`);
  }
  console.log(`Checkout: ${packages.registered ? 'registered' : 'register as a local Pi package'}`);
  console.log(`Portable commands: ${portableCommands.map(({name})=>`/${name}`).join(', ')} (origins unverified until runtime check).`);
  console.log(packages.web ? 'Optional web package declared; child tools unverified.' : 'WARN optional web research requires pi-web-access.');
  console.log(`Tier files: ${tierPlan.files.join(', ') || 'unchanged'}; ownership: ${tierPlan.receiptChanged ? 'pending' : 'unchanged'}`);
  if (adopt) console.log('Adoption requested: include matching unmanaged tier settings.');
  for (const notice of tierPlan.notices) console.log(notice);
  if (guard.pending) console.log('Bootstrap verification pending; run bootstrap to complete it.');
  console.log('Static inspection only: active extensions, versions of executables and provider availability unverified.');
}

const launchUsage = 'node bin/pi-setup.mjs launch-recipe --project ABS --agent-dir ABS';
const launchUnavailable = 'Launch recipe unavailable; check the inputs and supported setup locally.';

async function printLaunchRecipe(args) {
  if (args.length === 1 && ['--help','-h'].includes(args[0])) {
    console.log(launchUsage);
    return 0;
  }
  const {tokens,values} = parseArgs({args,tokens:true,options:{project:{type:'string'},'agent-dir':{type:'string'}}});
  if (tokens.length !== 2 || tokens.some(token => token.kind !== 'option') ||
      values.project === undefined || values['agent-dir'] === undefined) throw new Error(launchUnavailable);
  const {launchRecipe} = await import('../lib/launch-recipe.mjs');
  const recipe = launchRecipe(values.project,values['agent-dir']);
  if (!recipe) {
    console.error('Bootstrap pending; no launch recipe printed.');
    return 1;
  }
  console.log(recipe);
  console.error('Static snapshot only; no launch or trust decision. Verify runtime, project and paths before manual use.');
  return 0;
}

function existingArgs(args) {
  try {
    return parseArgs({args,allowPositionals:true,tokens:true,options:{
      'dry-run':{type:'boolean'},apply:{type:'boolean'},runtime:{type:'boolean'},adopt:{type:'boolean'},
      config:{type:'string'},'agent-dir':{type:'string'},project:{type:'string'},help:{type:'boolean',short:'h'},
      check:{type:'boolean'},cache:{type:'string'},'stage-dir':{type:'string'}
    }});
  } catch (error) {
    if (args.includes('launch-recipe')) throw new Error(launchUnavailable);
    throw error;
  }
}

async function main(args) {
  if (args[0] === 'launch-recipe') {
    try { return await printLaunchRecipe(args.slice(1)); }
    catch { throw new Error(launchUnavailable); }
  }
  const {positionals,values,tokens} = existingArgs(args);
  const [command] = positionals;
  if (positionals.includes('launch-recipe')) throw new Error(launchUnavailable);
  if (command !== 'init-project' && values.project !== undefined) throw new Error('--project is only supported by init-project');
  if (command !== 'upgrade' && ['check','cache','stage-dir'].some(name => values[name] !== undefined)) {
    throw new Error('--check, --cache and --stage-dir are only supported by upgrade');
  }
  if (command === 'init-project' || command === 'upgrade') {
    const seen = new Set();
    for (const {kind,name} of tokens) {
      if (kind !== 'option') continue;
      if (seen.has(name)) throw new Error(`Repeated option: --${name}`);
      seen.add(name);
    }
    const preview = command === 'upgrade' ? 'check' : 'dry-run';
    const allowed = command === 'upgrade' ? ['agent-dir','check','apply','cache','stage-dir','help'] : ['project','dry-run','apply','help'];
    if (positionals.length !== 1 || [...seen].some(name => !allowed.includes(name)) ||
        (values.apply && values[preview]) || (values.help && seen.size !== 1)) {
      throw new Error(`Incompatible ${command} arguments; see --help`);
    }
    if (!values.help && command === 'upgrade') {
      if (!values['agent-dir']?.trim()) throw new Error('Upgrade requires explicit --agent-dir DIR');
      if (values.apply ? !values.cache?.trim() || !values['stage-dir']?.trim() : values.cache !== undefined) {
        throw new Error('Upgrade --apply requires --cache DIR and --stage-dir DIR; --cache is only supported with --apply');
      }
      const {upgrade} = await import('../lib/upgrade.mjs');
      return upgrade({agent:values['agent-dir'],stage:values['stage-dir'],cache:values.cache,apply:values.apply});
    }
    if (!values.help) {
      const {initProject} = await import('../lib/init-project.mjs');
      return initProject(values.project,values.apply);
    }
  }
  if (values.help) {
    console.log(`npm run bootstrap -- [--dry-run | --apply] [--adopt] [--config FILE] [--agent-dir DIR]
npm run doctor -- [--runtime] [--config FILE] [--agent-dir DIR]
node bin/pi-setup.mjs init-project --project DIR [--dry-run | --apply]
node bin/pi-setup.mjs upgrade --agent-dir DIR [--check [--stage-dir DIR] | --apply --cache DIR --stage-dir DIR]
${launchUsage}
Exit: 0 matched, 1 pending, 2 conflict/error. --apply approves only the named command's changes.
init-project previews by default; its --apply only seeds missing documents in an existing directory.
upgrade previews by default; its --apply only stages a private Pi runtime, never selects it.`);
    return 0;
  }
  if (positionals.length !== 1 || !['bootstrap','doctor'].includes(command)) throw new Error('Choose bootstrap, doctor, init-project, upgrade or launch-recipe');
  const doctor = command === 'doctor';
  if ((doctor && (values.apply || values.adopt || values['dry-run'])) || (!doctor && values.runtime) ||
      (values.apply && values['dry-run'])) throw new Error('Incompatible options; see --help');
  const target = values['agent-dir'] ?? process.env.PI_CODING_AGENT_DIR ?? join(homedir(),'.pi','agent');
  if (!target.trim() || values.config?.trim() === '') throw new Error('Directory and configuration paths cannot be empty');
  const {checkout,pins,plan,prepare,verify} = await import('../lib/bootstrap.mjs');
  const {portableCommands} = await import('../lib/resources.mjs');
  const dir = targetDirectory(target);
  const file = resolve(values.config ?? join(checkout,'model-tiers.json'));
  const params = {dir,tiers:parseObject(readUtf8(file),file),adopt:values.adopt};
  const initial = plan(params);
  report(params,initial,{checkout,pins,portableCommands});
  const status = initial.pending ? 1 : 0;
  if (doctor) return values.runtime ? verify(params,initial,false) : status;
  if (values['dry-run']) return status;
  if (!values.apply) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      console.log('Preview only. Use --apply to approve installation, tier changes and a fresh runtime check.');
      return status;
    }
    const rl = createInterface({input:process.stdin,output:process.stdout});
    try {
      const answer = await rl.question('Apply this plan and load your trusted Pi extensions in a fresh offline session? [y/N] ');
      if (!/^y(es)?$/i.test(answer.trim())) return status;
    } finally { rl.close(); }
  }
  const ready = prepare(params,initial);
  return verify(params,ready,true);
}

try { process.exitCode = await main(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 2; }
