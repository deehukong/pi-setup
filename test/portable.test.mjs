import assert from 'node:assert/strict';
import {lstatSync, readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname,'..');
const manifest = JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
const prompts = ['implement','milestone'];
const skills = ['change-verification','milestone-handoff'];
const files = ['agents/planner.md', ...prompts.map(name=>`prompts/${name}.md`), ...skills.map(name=>`skills/${name}/SKILL.md`)];
const text = file => readFileSync(join(root,file),'utf8');

test('portable package exposes only reviewed Markdown resources and the one custom agent', () => {
  assert.deepEqual(manifest.pi,{
    extensions:[], themes:[], prompts:prompts.map(name=>`./prompts/${name}.md`),
    skills:skills.map(name=>`./skills/${name}`)
  });
  assert.deepEqual(manifest['pi-subagents'],{agents:['./agents']});
  const found = [];
  function walk(path) {
    const info = lstatSync(join(root,path));
    assert(!info.isSymbolicLink(),path);
    if (info.isDirectory()) {
      for (const entry of readdirSync(join(root,path))) walk(`${path}/${entry}`);
    } else {
      assert(info.isFile(),path);
      found.push(path);
    }
  }
  for (const dir of ['agents','prompts','skills']) walk(dir);
  assert.deepEqual(found.sort(),[...files].sort());
});

test('portable text omits local paths, URLs, secret assignments and configured provider/model IDs', () => {
  const tiers = JSON.parse(text('model-tiers.json'));
  for (const file of files) {
    const body = text(file);
    assert.doesNotMatch(body,/(?:\/(?:Users|home|private|var|tmp)\/|[A-Z]:\\|~\/|\$HOME|https?:\/\/|\b(?:api[_-]?key|token|password)\s*[:=]|BEGIN .*PRIVATE KEY)/i,file);
    for (const {model} of Object.values(tiers)) assert(!body.includes(model),file);
  }
});

for (const name of prompts) test(`/${name} takes the full request and specifies safe, advisory delegation`, () => {
  const body = text(`prompts/${name}.md`);
  assert.match(body,/^---\ndescription: .+\nargument-hint: .+\n---\n/);
  assert.equal(body.split('$ARGUMENTS').length,2);
  assert.match(body,/agentScope: "user"/);
  assert.match(body,/fresh.*Reviewer/i);
  assert.match(body,/two correction rounds/i);
  assert.match(body,/commit.*push/i);
  assert.match(body,/change-verification/);
  assert.doesNotMatch(body,/agentScope: "(?:both|project)"/);
});

for (const name of skills) test(`portable skill ${name} follows the directory and metadata contract`, () => {
  const body = text(`skills/${name}/SKILL.md`);
  assert(body.startsWith(`---\nname: ${name}\n`));
  assert.match(body,/\ndescription: [^\n]{1,1024}\n---\n\n# /);
});
