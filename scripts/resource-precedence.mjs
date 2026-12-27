// Executed only by smoke.mjs from the disposable pinned SDK installation.
// Use the public resource loader, not a session or a project trust override.
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {DefaultResourceLoader, SettingsManager} from '@earendil-works/pi-coding-agent';

const root = process.argv[2];
assert(root && process.env.PI_OFFLINE === '1');
const fixture = realpathSync.native(mkdtempSync(join(tmpdir(),'portable precedence ')));
const agentDir = join(fixture,'agent');
const cwd = join(fixture,'project');
const project = join(cwd,'.pi');
const resources = [
  ['implement','prompts/implement.md','Synthetic prompt'],
  ['change-verification','skills/change-verification/SKILL.md',
    '---\nname: change-verification\ndescription: Synthetic skill\n---\nFixture']
];
function override(dir) {
  for (const [,file,text] of resources) {
    mkdirSync(dirname(join(dir,file)),{recursive:true});
    writeFileSync(join(dir,file),text,{flag:'wx'});
  }
}
async function expect(winner, collisions, decline=false) {
  const loader = new DefaultResourceLoader({
    cwd,agentDir,settingsManager:SettingsManager.inMemory({packages:[root]}),
    noExtensions:true,noThemes:true,noContextFiles:true
  });
  await loader.reload(decline ? {resolveProjectTrust:async()=>false} : undefined);
  for (const [name,file] of resources) {
    const {prompts,skills,diagnostics} = file.startsWith('prompts/') ? loader.getPrompts() : loader.getSkills();
    const matches = (prompts ?? skills).filter(item=>item.name===name);
    assert.equal(matches.length,1);
    assert.equal(matches[0].filePath,join(winner,file));
    assert.equal(matches[0].sourceInfo.scope,winner===project ? 'project':'user');
    assert.equal(matches[0].sourceInfo.origin,winner===root ? 'package':'top-level');
    assert.equal(diagnostics.filter(item=>item.collision?.name===name).length,collisions);
  }
}
try {
  mkdirSync(cwd);
  mkdirSync(agentDir);
  await expect(root,0);
  override(agentDir);
  await expect(agentDir,1);
  override(project);
  await expect(project,2);
  await expect(agentDir,1,true);
  for (const dir of [project,agentDir]) {
    for (const [,file,text] of resources) assert.equal(readFileSync(join(dir,file),'utf8'),text);
  }
  assert(!existsSync(join(agentDir,'trust.json')));
} finally { rmSync(fixture,{recursive:true,force:true}); }
