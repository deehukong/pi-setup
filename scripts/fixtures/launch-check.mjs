// Only for the bootstrapped, disposable installations in the release smokes.
// Compare the printed recipe as data. Never feed command output to a shell.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const managed = ['audit','help','implement','milestone','plan','recover','resume','review','revise','status','verify'].map(name=>`pi-${name}`);
const quote = value=>`'${value.replaceAll("'", "'\\''")}'`;

export function launchChecks({repo,env,dir,home}) {
  const project = join(home,"operator's project $(false)");
  const extension = join(repo,'extensions/implementation.ts');
  const other = join(home,'unselected profile');
  const childEnv = {...env,PI_CODING_AGENT_DIR:other,GIT_CONFIG_NOSYSTEM:'1'};
  delete childEnv.OPENAI_API_KEY;
  mkdirSync(project);
  const init = spawnSync('git',['init','--quiet','--template='],{env:childEnv,cwd:project});
  assert.equal(init.status,0);
  const marker = join(project,'uncommitted.txt');
  writeFileSync(marker,'keep me');
  function recipe(expected,pi,target=dir) {
    const result = spawnSync(process.execPath,[join(repo,'bin/pi-setup.mjs'),'launch-recipe','--project',project,'--agent-dir',target],
      {env:{...childEnv,PATH:env.PATH},cwd:home,encoding:'utf8',timeout:30000});
    assert.equal(result.status,expected,result.error?.message ?? result.stderr);
    assert.equal(result.stdout,expected===0 ? `([ -t 0 ] && [ -t 1 ] && cd -P ${quote(project)} && [ "$PWD" = ${quote(project)} ] && ${quote(pi)} --agent-dir ${quote(target)} -e ${quote(extension)})\n` : '');
    assert(!existsSync(other));
  }
  // RPC is a test-only addition to exactly the selected executable and args.
  // With no credentials or saved trust, only send known local commands after
  // proving that this configuration actually registers them.
  function rpc(pi,enabled,request) {
    const result = spawnSync(pi,['--agent-dir',dir,...(enabled?['-e',extension]:[]),'--mode','rpc'],{
      cwd:project,env:{...childEnv,PATH:env.PATH},input:JSON.stringify({id:'local',...request})+'\n',
      encoding:'utf8',timeout:30000,maxBuffer:1024*1024
    });
    assert.equal(result.status,0,result.error?.message ?? 'Pi RPC failed');
    const events = result.stdout.split('\n').filter(Boolean).map(line=>JSON.parse(line));
    const responses = events.filter(event=>event.type==='response' && event.id==='local');
    assert.equal(responses.length,1);
    assert.equal(responses[0].success,true);
    assert(!events.some(event=>['agent_start','tool_execution_start','turn_start'].includes(event.type)));
    assert(!existsSync(other) && !existsSync(join(dir,'trust.json')) && !existsSync(join(dir,'pi-setup/implementation')));
    assert.equal(readFileSync(marker,'utf8'),'keep me');
    const ui = events.filter(event=>event.type==='extension_ui_request');
    assert(!ui.some(event=>['confirm','select','input','editor'].includes(event.method)));
    return {data:responses[0].data,notifications:ui.filter(event=>event.method==='notify')};
  }
  function verify(pi) {
    recipe(0,pi);
    const inventory = enabled=>{
      const {data} = rpc(pi,enabled,{type:'get_commands'});
      const rows = data.commands.filter(row=>row.name.startsWith('pi-'));
      assert.deepEqual(rows.map(row=>row.name).sort(),enabled ? managed : []);
      assert(rows.every(row=>row.source==='extension'));
      assert(data.commands.some(row=>row.name==='implement' && row.source==='prompt'));
    };
    inventory(false);
    inventory(true);
    const local = (message,expected)=>{
      const {notifications} = rpc(pi,true,{type:'prompt',message});
      assert.equal(notifications.length,1);
      assert.match(notifications[0].message,expected);
    };
    local('/pi-help',/^Managed help:/);
    local('/pi-status',/^Managed status: Project unclaimed/);
    // RPC cannot display the native trust dialog. It must skip the unapproved
    // project extension and deny managed status rather than saving trust.
    const config = join(project,'.pi');
    mkdirSync(join(config,'extensions'),{recursive:true});
    writeFileSync(join(config,'extensions','untrusted.ts'),`import {writeFileSync} from 'node:fs';
export default function () { writeFileSync('trust-escaped','unexpected'); }\n`);
    local('/pi-status',/^Managed status: Use an idle, persisted Pi session at the trusted canonical Git project root/);
    assert(!existsSync(join(project,'trust-escaped')));
    rmSync(config,{recursive:true});
    inventory(false);
    recipe(0,pi);
    console.log('PASS launch recipe: checked paths, opt-in 0 → 11 → 0 commands, local help/status and untrusted-project refusal');
  }
  return {recipe,verify};
}
