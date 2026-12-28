// Exercise explicit profile selection through real Pi RPC commands. All three
// suites coexist so a wrong-profile invocation is visible in the external log.
import assert from 'node:assert/strict';
import {chmodSync,existsSync,mkdirSync,readFileSync,readdirSync,realpathSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {onPath} from '../../../lib/runtime.mjs';
import {digest} from '../../../workflows/gates.mjs';
import {request} from './standalone-check.mjs';

const python = `import os, unittest
class Fixture(unittest.TestCase):
    def test_fixture(self):
        with open(os.environ['WORKFLOW_SMOKE_TEST_LOG'], 'a') as stream:
            stream.write('python\\n')
        mode = os.environ.get('FIXTURE_RESULT')
        if mode == 'signal': os.kill(os.getpid(), 9)
        if mode == 'fail': self.fail('private-test-diagnostic')
        if mode == 'skip': self.skipTest('private-test-diagnostic')
`;
const go = `package fixture
import ("os"; "testing"; "strings"; "syscall"; "time")
func TestMain(m *testing.M) {
    code := m.Run()
    // Cleanup output comes after the native PASS or FAIL marker.
    switch os.Getenv("FIXTURE_RESULT") {
    case "fail":
        os.Stdout.WriteString("DESIGN: cleanup\\nSIGTERM: ignored\\n")
    case "cleanup-quit":
        os.Stdout.WriteString("partial")
        if err := syscall.Kill(os.Getpid(), syscall.SIGQUIT); err != nil { os.Exit(2) }
        time.Sleep(10 * time.Second)
    }
    os.Exit(code)
}
func TestFixture(t *testing.T) {
    f, err := os.OpenFile(os.Getenv("WORKFLOW_SMOKE_TEST_LOG"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600)
    if err != nil { t.Fatal(err) }
    f.WriteString("go\\n"); f.Close()
    mode := os.Getenv("FIXTURE_RESULT")
    if strings.HasPrefix(mode, "skip-") {
        t.Run("Platform", func(t *testing.T) { t.Skip("private-test-diagnostic") })
    }
    switch strings.TrimPrefix(mode, "skip-") {
    case "signal", "quit":
        // Leave a partial line so Go can split the appended signal diagnostic
        // across two 1024-byte output records.
        os.Stdout.WriteString(strings.Repeat("#", 1019))
        signal := syscall.SIGKILL
        if os.Getenv("FIXTURE_RESULT") == "quit" { signal = syscall.SIGQUIT }
        if err := syscall.Kill(os.Getpid(), signal); err != nil { t.Fatal(err) }
        time.Sleep(10 * time.Second)
        t.Fatal("expected process termination")
    case "fail", "cleanup-quit":
        os.Stdout.WriteString("SIGTERM: ignored\\n")
        t.Fatal("private-test-diagnostic")
    case "skip": t.Skip("private-test-diagnostic")
    }
}
`;
const commands = {python:'python3 -I -B -S',go:'go test',node:'node --test --test-reporter=tap'};
const focus = 'Check --dry-run behavior and regression coverage.';

export function profileChecks({pi,extension,env,agent,project,fingerprint,git,run}) {
  const state = join(agent,'pi-setup','implementation',digest(project));
  const log = env.WORKFLOW_SMOKE_TEST_LOG;
  const tests = ()=>existsSync(log) ? readFileSync(log,'utf8') : '';
  const write = (name,text)=>{
    const file = join(project,name);
    writeFileSync(file,text);
    chmodSync(file,0o644);
  };
  const files = ['test_fixture.py','go.mod','fixture_test.go'];
  function prepare() {
    write('fixture.test.mjs',`import test from 'node:test';
import {appendFileSync} from 'node:fs';
test('node fixture',()=>appendFileSync(process.env.WORKFLOW_SMOKE_TEST_LOG,'node\\n'));
`);
    write('test_fixture.py',python);
    write('go.mod','module example.invalid/fixture\n\ngo 1.22\n');
    write('fixture_test.go',go);
  }
  let expected;
  const bindings = new Set();
  function reply({task,revision,inventory,turn,call}) {
    assert(expected && revision && !bindings.has(revision));
    bindings.add(revision);
    assert.deepEqual(inventory,['contact_supervisor','find','grep','ls','read','structured_output','watchdog_diff']);
    assert.equal(turn,0);
    assert.equal(tests(),expected.initial);
    assert(task.includes(focus) && task.includes(expected.snapshot.revision));
    assert(task.includes(expected.profile) && task.includes(commands[expected.profile]));
    assert.match(task,/1\/1 passed, no skips\./);
    assert.doesNotMatch(task,/Host node --test/);
    assert.equal(task.split('\n').at(-1),expected.snapshot.changes);
    return call('structured_output',{value:{revision,verdict:'approve',findings:''}});
  }
  async function verify(provider,settings) {
    async function attempt(message,profile,phase,{consent,runs=0,mode='',pager=false}={}) {
      const snapshot = fingerprint(),prior = tests(),calls = provider.requestCount;
      const children = provider.verify().length;
      expected = phase==='approved' ? {snapshot,profile,initial:prior+profile+'\n'} : undefined;
      const result = await request({pi,project,env:{...env,FIXTURE_RESULT:mode},
        extension:pager ? join(import.meta.dirname,'planning-pages.ts') : extension},message,
      {consent,phase,revision:snapshot.revision,command:commands[profile]});
      assert.equal(provider.verify().length-children,expected ? 1 : 0);
      if (!expected) assert.equal(provider.requestCount,calls);
      if (mode==='fail') assert.match(result,/0\/1 passed, 1 failed/);
      if (mode==='skip-fail') assert.match(result,/did not return valid test evidence/);
      if (profile!=='node' && ['passed','failed','approved'].includes(phase)) assert(result.includes(commands[profile]));
      assert.equal(tests(),prior+(profile+'\n').repeat(runs));
      assert.deepEqual(fingerprint(),snapshot);
      assert.deepEqual(existsSync(state)?readdirSync(state):[],[]);
    }
    for (const args of ['--profile','--profile unknown','--profile python --profile go','--profile go;pwd']) {
      await attempt(`/pi-verify ${args}`,'node','blocked');
    }
    const profiles = ['python','go'];
    // The smoke PATH initially has no python3 or go. Missing tools must not
    // prompt, start the Node suite or create a project claim.
    for (const profile of profiles) await attempt(`/pi-verify --profile ${profile}`,profile,'blocked');
    assert(!existsSync(state));
    for (const tool of ['python3','go']) {
      const found = onPath(tool);
      assert(found,`The verification profiles smoke requires ${tool}`);
      symlinkSync(realpathSync(found),join(env.PATH,tool));
    }
    await attempt('/pi-verify --profile node','node','passed',{consent:true,runs:1});
    for (const profile of profiles) {
      const cmd = `/pi-verify --profile ${profile}`;
      await attempt(cmd,profile,'cancelled',{consent:false,pager:true});
      await attempt(cmd,profile,'passed',{consent:true,runs:1});
      await attempt(cmd,profile,'failed',{consent:true,runs:1,mode:'fail'});
      await attempt(cmd,profile,'blocked',{consent:true,runs:1,mode:'skip'});
    }
    // A skipped subtest blocks evidence but must not turn incidental signal
    // text and an ordinary failure into an interruption or a retained claim.
    await attempt('/pi-verify --profile go','go','blocked',{consent:true,runs:1,mode:'skip-fail'});
    await attempt('/pi-verify --profile go','go','cancelled',{consent:false});
    writeFileSync(join(agent,'settings.json'),JSON.stringify(settings));
    write('new-file.txt','private-change-text\n');
    for (const args of ['--profile python --profile go','--profile=go','--profile rust','focus --profile python']) {
      await attempt(`/pi-review ${args}`,'node','blocked');
    }
    await attempt(`/pi-review ${focus}`,'node','cancelled',{consent:false});
    for (const profile of profiles) {
      const cmd = `/pi-review --profile ${profile} ${focus}`;
      await attempt(cmd,profile,'failed',{consent:true,runs:1,mode:'fail'});
      await attempt(cmd,profile,'approved',{consent:true,runs:2});
    }
    assert.equal(bindings.size,2);
    // Each interrupted test owns a distinct disposable checkout. Never clear
    // or reuse a claim to test another profile.
    // A long module path also splits Go's final FAIL line across records,
    // independently of the partial diagnostic written by the test itself.
    const longModule = 'example.invalid/check/'+'packagesegment/'.repeat(72)+'last';
    for (const [profile,mode,longPath] of [
      ['python','signal'],['go','signal'],['go','quit'],['go','signal',true],['go','quit',true],
      ['go','skip-signal',true],['go','cleanup-quit',true]
    ]) {
      const cwd = join(env.TMPDIR,`${mode}-${profile}${longPath ? '-long' : ''}`);
      mkdirSync(cwd);
      run(git,['init','--quiet','--template='],cwd);
      for (const file of files) {
        const dest = join(cwd,file);
        writeFileSync(dest,longPath && file==='go.mod' ? `module ${longModule}\n\ngo 1.22\n` : readFileSync(join(project,file)));
        chmodSync(dest,0o644);
      }
      run(git,['add','--',...files],cwd);
      run(git,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','Signal fixture'],cwd);
      const before = tests(),calls = provider.requestCount;
      const result = await request({pi,extension,project:cwd,env:{...env,FIXTURE_RESULT:mode}},`/pi-verify --profile ${profile}`,
        {consent:true,phase:'blocked',revision:fingerprint(cwd).revision,command:commands[profile]});
      assert.match(result,/interrupted/i);
      assert.equal(tests(),before+profile+'\n');
      assert.equal(provider.requestCount,calls);
      const claimed = join(agent,'pi-setup','implementation',digest(cwd));
      assert.deepEqual(readdirSync(claimed),['active']);
      const claim = readFileSync(join(claimed,'active'));
      await request({pi,extension,project:cwd,env},`/pi-verify --profile ${profile}`,{phase:'blocked',command:commands[profile]});
      assert.deepEqual(readFileSync(join(claimed,'active')),claim);
      assert.equal(tests(),before+profile+'\n');
    }
    console.log('Verified explicit Node, Python and Go selection, missing tools, cancellation, failures, skips, exact review evidence, final gates and interrupted claims.');
  }
  return {files,prepare,reply,verify};
}
