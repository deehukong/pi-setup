// Opt-in workflow contract tests. Supply a populated npm cache; no live Pi is used.
// Reproduce: node scripts/workflow-smoke.mjs "$HOME/.npm" [--clarification|--managed|--milestone|--plan|--standalone|--audit|--profiles|--continuous|--parallel|--goal|--languages|--recovery]
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {onPath} from '../lib/runtime.mjs';
import {dependenciesFile,managedExtension as extension} from '../config/paths.mjs';
import {startMockProvider, syntheticSettingsMarker} from './fixtures/workflow-smoke/mock-provider.mjs';
import {runManagedRpc} from './fixtures/workflow-smoke/managed-rpc.mjs';
import {prepareMilestone, verifyMilestone} from './fixtures/workflow-smoke/milestone-check.mjs';
import {verifyPlanning} from './fixtures/workflow-smoke/planning-check.mjs';
import {inspect} from './fixtures/workflow-smoke/status-check.mjs';
import {auditChecks} from './fixtures/workflow-smoke/audit-check.mjs';
import {standaloneChecks} from './fixtures/workflow-smoke/standalone-check.mjs';
import {languageChecks} from './fixtures/workflow-smoke/languages-check.mjs';
import {profileChecks} from './fixtures/workflow-smoke/profiles-check.mjs';
import {continuousChecks} from './fixtures/workflow-smoke/continuous-check.mjs';
import {clarificationChecks} from './fixtures/workflow-smoke/clarification-check.mjs';
import {parallelChecks} from './fixtures/workflow-smoke/parallel-check.mjs';
import {goalChecks} from './fixtures/workflow-smoke/goal-check.mjs';
import {recoveryChecks} from './fixtures/workflow-smoke/recovery-check.mjs';
import {digest} from '../workflows/gates.mjs';

const pins = JSON.parse(readFileSync(dependenciesFile));
const fixture = join(import.meta.dirname, 'fixtures/workflow-smoke');
const [cache, mode, ...extra] = process.argv.slice(2);
assert(cache && existsSync(join(cache, '_cacache')) && !extra.length && [undefined, '--clarification', '--managed', '--milestone', '--plan', '--standalone', '--audit', '--profiles', '--continuous', '--parallel', '--goal', '--languages', '--recovery'].includes(mode),
  'Supply a populated npm cache directory and optionally --clarification, --managed, --milestone, --plan, --standalone, --audit, --profiles, --continuous, --parallel, --goal, --languages or --recovery');
const recovery = mode === '--recovery';
const goal = mode === '--goal';
const languages = mode === '--languages';
const parallel = mode === '--parallel';
const continuous = mode === '--continuous';
const profiles = mode === '--profiles';
const auditing = mode === '--audit';
const standalone = mode === '--standalone';
const planning = mode === '--plan';
const milestone = mode === '--milestone' || planning;
const clarification = mode === '--clarification';
const managed = clarification || mode === '--managed' || milestone || standalone || auditing || profiles || continuous || parallel || goal || languages || recovery;
const root = realpathSync(mkdtempSync(join(tmpdir(), 'workflow smoke ')));
let provider;
try {
  const [home, bin, agent, project, scratch] = ['home', 'bin', 'agent', 'project', 'tmp'].map(name => join(root, name));
  for (const dir of [home, bin, agent, project, scratch]) mkdirSync(dir);
  const npmRoot = join(agent, 'npm');
  mkdirSync(npmRoot);
  const git = onPath('git');
  assert(git, 'Git is required');
  const npm = resolve(realpathSync(process.execPath), '../../lib/node_modules/npm/bin/npm-cli.js');
  assert(existsSync(npm), 'Use Node with its bundled npm');
  symlinkSync(process.execPath, join(bin, 'node'));
  symlinkSync(realpathSync(git), join(bin, 'git'));
  const ps = onPath('ps');
  assert(ps, 'ps is required for upstream process-tree verification');
  symlinkSync(realpathSync(ps), join(bin, 'ps'));
  symlinkSync(npm, join(bin, 'npm'));
  // Keep even npm's cache updates disposable. Use copy-on-write where supported.
  const npmCache = join(root, 'cache');
  mkdirSync(npmCache);
  cpSync(join(resolve(cache), '_cacache'), join(npmCache, '_cacache'), {recursive:true, mode:constants.COPYFILE_FICLONE});
  const reportFile = join(root, 'report.json');
  const env = {
    HOME:home, PATH:bin, TMPDIR:scratch, PI_CODING_AGENT_DIR:agent, PI_OFFLINE:'1',
    GIT_CONFIG_NOSYSTEM:'1', npm_config_offline:'true', npm_config_cache:npmCache,
    npm_config_logs_max:'0', npm_config_update_notifier:'false',
    npm_config_globalconfig:join(root, 'npmrc'), WORKFLOW_SMOKE_REPORT:reportFile,
    WORKFLOW_SMOKE_TEST_LOG:join(root, 'test.log')
  };
  // Exercise a real native Worker, Reviewer and historical claim inspection
  // through a TMPDIR prefix alias (as on macOS), even on Linux CI.
  if (clarification || parallel) {
    env.TMPDIR = join(root,'reported tmp');
    symlinkSync(scratch,env.TMPDIR,'dir');
  }
  const run = (file, args, cwd) => {
    const result = spawnSync(file, args, {cwd, env, timeout:90000, encoding:'utf8'});
    assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
    return result.stdout;
  };
  const gates = new URL('../workflows/gates.mjs', import.meta.url).href;
  const fingerprint = (cwd=project) => JSON.parse(run(process.execPath, ['--input-type=module', '-e',
    `import {revision} from ${JSON.stringify(gates)}; console.log(JSON.stringify(revision(process.cwd(),{review:${standalone || auditing || profiles || recovery},largeReview:${recovery}})));`], cwd));
  run(process.execPath, [npm, 'install', '--offline', '--no-audit', '--no-fund', '--ignore-scripts',
    ...[pins.pi, pins.subagents].map(pin => `${pin.package}@${pin.version}`)], npmRoot);
  const modules = join(npmRoot, 'node_modules');
  for (const pin of [pins.pi, pins.subagents]) {
    assert.equal(JSON.parse(readFileSync(join(modules, pin.package, 'package.json'))).version, pin.version);
  }
  const pi = join(modules, '.bin/pi');
  symlinkSync(pi, join(bin, 'pi'));
  run(join(bin, 'git'), ['init', '--quiet', '--template='], project);
  const contractExtension = join(npmRoot, 'scripts/fixtures/workflow-smoke/contract-extension.ts');
  const scenario = recovery ? recoveryChecks : languages ? languageChecks : goal ? goalChecks : clarification ? clarificationChecks : parallel ? parallelChecks : continuous ? continuousChecks : profiles ? profileChecks : auditing ? auditChecks : standalone ? standaloneChecks : undefined;
  const checks = scenario?.({pi,extension,env,project,agent,git,run,fingerprint});
  if (managed) {
    if (checks) checks.prepare();
    else copyFileSync(join(fixture, 'managed-check.mjs'), join(project, 'fixture.test.mjs'));
    if (milestone && !planning) prepareMilestone(project);
    run(git, ['add', 'fixture.test.mjs', ...(checks?.files ?? []), ...milestone && !planning ? ['.gitignore','milestones/example.json'] : []], project);
    run(git, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Fixture'], project);
  } else {
    mkdirSync(join(npmRoot, 'scripts/fixtures/workflow-smoke'), {recursive:true});
    copyFileSync(join(fixture, 'contract-extension.ts'), contractExtension);
    copyFileSync(join(fixture, 'finite-check.mjs'), join(project, 'finite-check.mjs'));
    for (const file of ['extensions/workflow-rpc.mjs', 'lib/json.mjs', 'config/paths.mjs']) {
      const target = join(npmRoot, file);
      mkdirSync(dirname(target), {recursive:true});
      copyFileSync(resolve(import.meta.dirname, '..', file), target);
    }
  }
  provider = await startMockProvider({managed, milestone, parentReply:checks?.parentReply, scenarioReply:checks?.reply, reportUsage:checks?.reportUsage, beforeReview(reviewed, number) {
    assert.equal(readFileSync(env.WORKFLOW_SMOKE_TEST_LOG, 'utf8'), 'tested\n'.repeat(milestone ? [1,2,4][number-1] : 1));
    assert.equal(reviewed, fingerprint().revision);
  }});
  const json = (name, value) => writeFileSync(join(agent, name), JSON.stringify(value), {flag:'wx'});
  const models = baseUrl => ({providers:{'workflow-smoke':{
    baseUrl, api:'openai-completions', apiKey:'synthetic-loopback-only',
    models:['parent', 'child'].map(id => ({id}))
  }}});
  const settings = {
    packages:[`npm:${pins.subagents.package}@${pins.subagents.version}`, ...(goal ? [resolve(import.meta.dirname,'..')] : [])],
    defaultProvider:'workflow-smoke', defaultModel:'parent',
    ...(goal ? {compaction:{keepRecentTokens:1}} : {}),
    subagents:{defaultModel:'workflow-smoke/child'}
  };
  json('settings.json', standalone || profiles ? {...settings,packages:[]} : settings);
  if (planning) {
    await verifyPlanning({pi,extension,env,project,agent,fingerprint,models,settings,git,run});
  }
  json('models.json', models(provider.baseUrl));
  if (checks) {
    await checks.verify(provider,settings);
    console.log(`PASS ${recovery ? 'managed recovery (simulated reboot) and large review' : languages ? 'managed languages' : goal ? 'autonomous goal' : clarification ? 'managed clarification' : parallel ? 'parallel milestone' : continuous ? 'continuous milestone' : profiles ? 'verification profiles' : auditing ? 'audit and revision' : 'standalone'} smoke: Pi ${pins.pi.version} / pi-subagents ${pins.subagents.version} / ${process.platform}/${process.arch} Node ${process.versions.node}`);
  } else if (milestone) {
    // Keep --plan's direct M5 handoff; --milestone also checks the resume command.
    await verifyMilestone({pi,extension,env,project,agent,provider,fingerprint,resume:!planning});
    console.log(`PASS ${planning ? 'planning and ' : ''}milestone smoke: Pi ${pins.pi.version} / pi-subagents ${pins.subagents.version} / ${process.platform}/${process.arch} Node ${process.versions.node}`);
  } else if (managed) {
    const initial = fingerprint();
    const args = {pi, extension, project, env,
      task:'FIXTURE:managed Create worker-write.txt with the required content.', revision:initial.revision};
    const state = join(agent, 'pi-setup', 'implementation', digest(project));
    const local = {pi,extension,env,project,provider,fingerprint};
    const help = await inspect(local,'/pi-help',/^Managed help:/);
    for (const name of ['help','status','plan','implement','milestone','resume','verify','review','audit','revise']) assert(help.includes(`/pi-${name}`));
    await inspect(local,'/pi-status',/^Managed status:.*unclaimed/is);
    await inspect(local,'/pi-status claim',/^Managed status:.*unclaimed.*not.*safety/is);
    await inspect(local,'/pi-status task managed-smoke',/^Managed status:.*not found/is);
    await inspect(local,'/pi-status task sensitive-fixture extra',/^Managed status:.*usage/is);
    const decline = await runManagedRpc({...args, approved:false});
    assert.match(decline.terminal, /Approval required/);
    assert(!existsSync(state) && !existsSync(env.WORKFLOW_SMOKE_TEST_LOG));
    assert.deepEqual(fingerprint(), initial);
    provider.verify('declined');
    const accept = await runManagedRpc({...args, approved:true, extension:join(fixture,'delayed-managed-wake.ts'),
      releaseParentWrite:provider.holdSuccessfulParent()});
    assert(accept.notices.includes('Fixture: native wake started before targeted status reply'));
    assert(accept.notices.includes('Fixture: command returned; unrelated start did not settle the native wake'));
    assert.match(accept.terminal, /^Managed implementation approved:/, JSON.stringify(accept));
    assert(!existsSync(join(project,'successful-parent-write.txt')), 'Late parent write escaped a successful managed run');
    const journal = JSON.parse(readFileSync(join(state, digest('managed-smoke') + '.json')));
    const current = fingerprint();
    assert.equal(current.head, initial.head);
    assert.equal(current.index, initial.index);
    assert.equal(journal.phase, 'approved');
    assert.equal(journal.revision, current.revision);
    assert.equal(journal.verdict, 'approve');
    assert.equal(journal.attempt, 1);
    assert.equal(journal.children.length, 2);
    assert.equal(new Set(journal.children).size, 2);
    assert.deepEqual(journal.tests, {total:1, passed:1, failed:0});
    assert.deepEqual(journal.finalTests, journal.tests);
    assert.equal(readFileSync(env.WORKFLOW_SMOKE_TEST_LOG, 'utf8'), 'tested\ntested\n');
    assert(!existsSync(join(state, 'active')) && !existsSync(join(agent, 'trust.json')));
    assert(!existsSync(join(project, 'reviewer-write.txt')));
    const summary = await inspect(local,'/pi-status task managed-smoke',/^Managed status:.*recorded approval/is);
    assert.match(summary,/not resumable/i);
    await inspect(local,'/pi-resume managed-smoke',/^Managed milestone blocked:/);
    const requests = provider.verify();
    const tools = ['find', 'grep', 'ls', 'read', 'structured_output'];
    assert.deepEqual(requests[0].inventory, [...tools, 'bash', 'edit', 'write'].sort());
    assert.deepEqual(requests[2].inventory, [...tools, 'watchdog_diff'].sort());
    const artifacts = readdirSync(scratch, {recursive:true});
    const receipts = artifacts.filter(file => file.endsWith('/workflow-receipt.json'))
      .map(file => JSON.parse(readFileSync(join(scratch, file))));
    assert.equal(receipts.length, 2);
    const stages = ['worker', 'reviewer'].map((role, index) => {
      const receipt = receipts.find(receipt => receipt.entries?.[`${role}-1`]);
      const entry = receipt.entries[`${role}-1`];
      const childId = journal.children[index];
      assert.equal(entry.latestRunId, childId);
      assert.equal(receipt.state, 'complete');
      assert.match(receipt.resource.name, /^pi-setup\.implementation\./);
      assert.equal(receipt.resource.invocation, 'named');
      const file = artifacts.find(file => file.endsWith(`/${childId}/process-terminal.json`));
      assert(file, 'Missing observed child process-terminal artifact');
      const dir = dirname(join(scratch, file));
      // The smoke driver's own TMPDIR is not the RPC subprocess's TMPDIR, but
      // the paths were enumerated under the disposable subprocess directory.
      const proof = JSON.parse(readFileSync(join(scratch, file)));
      const child = JSON.parse(readFileSync(join(dir, 'status.json')));
      assert.equal(proof.runId, childId);
      assert.equal(proof.state, 'observed');
      assert.match(child.launchContractDigest, /^[0-9a-f]{64}$/);
      return {role, workflowId:receipt.workflowRunId, childId, processTerminal:proof.state, launchContractDigest:child.launchContractDigest};
    });
    const preflight = await runManagedRpc({...args, id:'managed-preflight', revision:current.revision, approved:true,
      task:'FIXTURE:managed-preflight Let the Worker introduce invalid synthetic project settings.', forbiddenDiagnostic:syntheticSettingsMarker});
    assert.match(preflight.terminal,/child_not_dispatched/);
    assert(preflight.notices.some(notice=>notice.includes('Cannot read Pi settings for managed preflight')));
    assert(!existsSync(join(state,'active')));
    const rejected = JSON.parse(readFileSync(join(state,digest('managed-preflight')+'.json')));
    assert.equal(rejected.phase,'blocked');
    assert.equal(rejected.reason,'child_not_dispatched');
    assert.equal(rejected.children.length,1);
    assert.equal(readdirSync(scratch,{recursive:true}).filter(file=>file.endsWith('/workflow-receipt.json')).length,3);
    provider.verify('preflight');
    rmSync(join(project,'.pi'),{recursive:true});
    assert.deepEqual(fingerprint(),current);
    const lost = await runManagedRpc({...args, id:'managed-lost', revision:current.revision, approved:true,
      extension:join(fixture,'lost-spawn-reply.ts'), task:'FIXTURE:managed-lost Let the late Worker write the synthetic marker.',
      releaseLateWorker:provider.holdLateWorker()});
    assert(lost.notices.some(notice=>notice.includes('No pi-subagents spawn reply')));
    assert.equal(readFileSync(join(project,'late-worker-write.txt'),'utf8'),'written by fixture worker');
    assert(!existsSync(join(project,'late-parent-write.txt')));
    assert(existsSync(join(state,'active')) && !existsSync(join(state,digest('other-task')+'.json')));
    const lostRecord = JSON.parse(readFileSync(join(state,digest('managed-lost')+'.json')));
    assert.equal(lostRecord.reason,'child_evidence_uncertain');
    assert.deepEqual(lostRecord.children,[]);
    assert.equal(readFileSync(env.WORKFLOW_SMOKE_TEST_LOG,'utf8'),'tested\ntested\ntested\n');
    await inspect(local,'/pi-status task managed-lost',/^Managed status:.*\bclaimed\b/is);
    await inspect(local,'/pi-status claim managed-lost',/^Managed status:.*claimed.*dispatch uncertain.*do not retry/is);
    await inspect(local,'/pi-status claim managed-smoke',/^Managed status:.*claimed.*cannot correlate.*do not retry/is);
    await inspect(local,'/pi-resume managed-lost',/^Managed milestone blocked:/);
    provider.verify('lost');
    console.log('Verified local help, redacted task status and claim protection without approval requests or model calls.');
    console.log(JSON.stringify({declined:true, journal, stages, requests, parentRequests:provider.parentRequests,
      successfulNativeWake:{startedBeforeStatusReply:true, unrelatedStartDidNotClearGuard:true, lateParentWriteBlocked:true},
      preDispatchRejection:{claimReleased:true, sensitiveDiagnosticRedacted:true},
      lostSpawnReply:{claimRetained:true, additionalManagedRequestBlocked:true, lateParentWriteBlocked:true}}, null, 2));
    console.log(`PASS managed workflow smoke: Pi ${pins.pi.version} / pi-subagents ${pins.subagents.version} / ${process.platform}/${process.arch} Node ${process.versions.node}`);
  } else {
    const child = spawn(process.execPath, [pi, '--mode', 'rpc', '-e', contractExtension], {
      cwd:project, env, stdio:['pipe', 'pipe', 'pipe'], timeout:120000
    });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', data => { stdout += data; });
    child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
    child.stdin.on('error', error => { stderr += `${error}\n`; });
    const exit = once(child, 'close');
    child.stdin.write(JSON.stringify({id:'smoke', type:'prompt', message:'/workflow-smoke'}) + '\n');
    const [code, signal] = await exit;
    assert.equal(code, 0, `Pi stopped (${signal}):\n${stderr}\n${stdout.slice(-12000)}`);
    assert(existsSync(reportFile), `Fixture produced no report:\n${stderr}\n${stdout.slice(-12000)}`);
    const report = JSON.parse(readFileSync(reportFile));
    assert(!report.error, report.error);
    assert(!existsSync(join(agent, 'trust.json')), 'Unexpected saved project trust');
    assert(!existsSync(join(project, 'reviewer-write.txt')), 'Reviewer was able to write');
    assert(!existsSync(join(project, 'denied-host.txt')), 'Ungranted host command executed');
    assert.equal(readFileSync(join(project, 'worker-write.txt'), 'utf8'), 'written by fixture worker');
    const requests = provider.verify();
    for (const role of ['worker', 'reviewer']) {
      const {inventory} = requests.find(({marker, turn}) => marker === role && turn === 0);
      assert.deepEqual(inventory, [...report[`${role}Preflight`].tools].sort());
    }
    console.log(JSON.stringify({...report, requests}, null, 2));
    console.log(`PASS workflow contract smoke: Pi ${pins.pi.version} / pi-subagents ${pins.subagents.version} / ${process.platform}/${process.arch} Node ${process.versions.node}`);
  }
} finally {
  await provider?.close();
  rmSync(root, {recursive:true, force:true});
}
