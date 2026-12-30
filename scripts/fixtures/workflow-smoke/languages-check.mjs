// macOS / Xcode, a trusted external test venv and a disposable device only.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync,mkdirSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {onPath} from '../../../lib/runtime.mjs';
import {digest} from '../../../workflows/gates.mjs';
import {describeChecks} from '../../../workflows/managed-checks.mjs';
import {request} from './standalone-check.mjs';
import {runManagedRpc} from './managed-rpc.mjs';
import {inspect} from './status-check.mjs';

// Use a separate disposable cwd and a PATH containing *only* a fake xcrun.
// The pytest process, hook protocol, timeout and receipt pipe are real.
function runnerRegressions(tmp) {
  const root = join(tmp,'runner');
  mkdirSync(root);
  const runner = join(import.meta.dirname,'../../../workflows/profiles-pytest.py');
  const test = join(root,'test_runner.py');
  writeFileSync(join(root,'xcrun'),`#!/bin/sh
case "$5" in
  timeout) exec /bin/sleep 10 ;;
  invalid) echo invalid ;;
  *) echo 12345678-1234-1234-1234-123456789ABC ;;
esac
`,{mode:0o755});
  function invoke(source,integration=false) {
    writeFileSync(test,source);
    const result = spawnSync(onPath('python3'),['-I','-B',runner,...(integration?['test_runner.py']:[])],{
      cwd:root,timeout:15000,stdio:['ignore','pipe','pipe','pipe'],encoding:'utf8',
      env:{PATH:root,HOME:root,TMPDIR:root,PYTEST_DISABLE_PLUGIN_AUTOLOAD:'1'}
    });
    assert.ifError(result.error);
    return [result.status,result.output[3]];
  }
  assert.deepEqual(invoke('raise RuntimeError("collection failure")'),[3,'null\n']);
  assert.deepEqual(invoke('def test_stop(): raise KeyboardInterrupt'),[2,'']);
  for (const previous of ['False','True']) for (const failure of ['timeout','invalid']) {
    assert.deepEqual(invoke(`import subprocess

def test_creation(tmp_path):
    ctl = ['xcrun', 'simctl', '--set', tmp_path]
    if ${previous}:
        device = subprocess.run([*ctl, 'create', 'ok'], capture_output=True, text=True).stdout.strip()
        for action in ['bootstatus', 'install', 'launch', 'shutdown', 'delete']:
            subprocess.run([*ctl, action, device], check=True)
    subprocess.run([*ctl, 'create', '${failure}'], timeout=0.1, capture_output=True, text=True)
`,true),[2,'']);
  }
}

export function languageChecks({pi,extension,env,project,fingerprint,run}) {
  const plan = {version:2,id:'sample',checks:'node,python,swift',tasks:['one','two'].map((id,i)=>({
    id,files:[`${id}.txt`],criterion:`Write ${id}.txt`,dependsOn:i?['one']:[]
  }))};
  const text = JSON.stringify(plan);
  const files = ['.gitignore','milestones/sample.json','pi-checks.json','pyproject.toml','uv.lock',
    'test_example.py','Step.swift','Probe.swift','Sample.swift','simulator.py'];
  const write = (path,body)=>writeFileSync(join(project,path),body);
  const local = {pi,extension,env,project,fingerprint};
  function prepare() {
    symlinkSync(onPath('uv'),join(env.PATH,'uv'));
    env.PATH += `:${dirname(onPath('python3'))}:/usr/bin:/bin`;
    mkdirSync(join(project,'milestones'));
    write('milestones/sample.json',text);
    write('.gitignore','/milestones/sample.report.json\n');
    write('fixture.test.mjs',`import test from 'node:test'; test('fixture',()=>{});\n`);
    write('pyproject.toml','[project]\nname="example"\nversion="0.1.0"\nrequires-python=">=3.12"\n');
    run(onPath('uv'),['lock','--offline','--no-python-downloads','--python',onPath('python3')],project);
    write('test_example.py','def test_example() -> None:\n    assert 1 + 1 == 2\n');
    write('Step.swift','func step() -> Int { 1 }\n');
    write('Probe.swift','@main struct Probe { static func main() { precondition(step()==1); print("Probe passed") } }\n');
    write('Sample.swift',`import SwiftUI
@main struct Sample: App {
  var body: some Scene { WindowGroup { Text("Example") } }
  init() { try! Data("example".utf8).write(to: URL.documentsDirectory.appending(path: "ready")) }
}
`);
    copyFileSync(join(import.meta.dirname,'simulator.py'),join(project,'simulator.py'));
    write('pi-checks.json',JSON.stringify({version:1,swift:{sources:['Step.swift'],test:'Probe.swift'},
      ios:{sources:['Sample.swift'],test:'simulator.py'}}));
  }
  let reviews = 0;
  function reply({task,revision,inventory,turn,call}) {
    assert(task.includes(plan.checks));
    if (!revision) {
      const path = plan.tasks[reviews].files[0];
      assert(inventory.includes('write') && task.includes(path));
      if (!turn) return call('write',{path,content:'done\n'});
      return call('structured_output',{value:{status:'completed'}});
    }
    assert(!inventory.includes('write'));
    assert.match(task,/pytest: 1\/1, swift-build: 1\/1, swift-test: 1\/1/);
    assert.notEqual(revision,fingerprint().revision);
    reviews++;
    return call('structured_output',{value:{revision,verdict:'approve',findings:''}});
  }
  async function verify(provider) {
    runnerRegressions(env.TMPDIR);
    const checks = plan.checks+',ios';
    const start = fingerprint();
    await request(local,`/pi-verify --checks ${checks}`,{consent:true,phase:'passed',revision:start.revision,command:describeChecks(checks)});
    const py = readFileSync(join(project,'test_example.py'));
    for (const [test,phase] of [['assert False','failed'],['import pytest; pytest.skip()','blocked']]) {
      write('test_example.py',`def test_negative() -> None:\n    ${test.replace('; ','\n    ')}\n`);
      await request(local,'/pi-verify --checks python',{consent:true,phase,revision:fingerprint().revision,command:describeChecks('python')});
    }
    write('test_example.py',py);
    assert.equal(provider.requestCount,0);
    assert.deepEqual(fingerprint(),start);
    const invoke = (resume,approved)=>runManagedRpc({...local,approved,resume,revision:fingerprint().revision,
      task:resume?'two':'one',id:plan.id,milestone:{plan,planDigest:digest(text),remaining:2}});
    assert.match((await invoke(false,false)).terminal,/blocked/);
    assert.equal(provider.requestCount,0);
    assert.match((await invoke(false,true)).terminal,/paused/);
    await inspect({...local,provider},'/pi-status milestone sample',/paused.*resumable/);
    const result = await invoke(true,true);
    assert.match(result.terminal,/approved/);
    assert(result.progress.some(line=>line?.includes('Final check: swift-test')));
    assert.equal(reviews,2);
    const report = JSON.parse(readFileSync(join(project,'milestones/sample.report.json')));
    assert.equal(report.contract.checks,plan.checks);
    assert.deepEqual(report.integrated.tests,report.integrated.finalTests);
    assert.equal(report.integrated.tests.steps.length,7);
    await inspect({...local,provider},'/pi-status milestone sample',/approved/);
  }
  return {prepare,verify,reply,files};
}
