import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {parseArgs} from 'node:util';
import {checkout,pins,plan,prepare,verify} from '../lib/bootstrap.mjs';
import {parseObject} from '../lib/json.mjs';
import {portableCommands} from '../lib/resources.mjs';
import {readUtf8,targetDirectory} from '../lib/transactions.mjs';

function report({dir,adopt}, {pi,packages,tierPlan,guard}) {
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

async function main() {
  const {positionals,values} = parseArgs({allowPositionals:true,options:{
    'dry-run':{type:'boolean'},apply:{type:'boolean'},runtime:{type:'boolean'},adopt:{type:'boolean'},
    config:{type:'string'},'agent-dir':{type:'string'},help:{type:'boolean',short:'h'}
  }});
  if (values.help) {
    console.log(`npm run bootstrap -- [--dry-run | --apply] [--adopt] [--config FILE] [--agent-dir DIR]
npm run doctor -- [--runtime] [--config FILE] [--agent-dir DIR]
Exit: 0 matched, 1 pending, 2 conflict/error. --apply approves listed installations and tier changes.`);
    return 0;
  }
  const [command] = positionals;
  if (positionals.length !== 1 || !['bootstrap','doctor'].includes(command)) throw new Error('Choose bootstrap or doctor');
  const doctor = command === 'doctor';
  if ((doctor && (values.apply || values.adopt || values['dry-run'])) || (!doctor && values.runtime) ||
      (values.apply && values['dry-run'])) throw new Error('Incompatible options; see --help');
  const target = values['agent-dir'] ?? process.env.PI_CODING_AGENT_DIR ?? join(homedir(),'.pi','agent');
  if (!target.trim() || values.config?.trim() === '') throw new Error('Directory and configuration paths cannot be empty');
  const dir = targetDirectory(target);
  const file = resolve(values.config ?? join(checkout,'model-tiers.json'));
  const params = {dir,tiers:parseObject(readUtf8(file),file),adopt:values.adopt};
  const initial = plan(params);
  report(params,initial);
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

try { process.exitCode = await main(); }
catch (error) { console.error(error.message); process.exitCode = 2; }
