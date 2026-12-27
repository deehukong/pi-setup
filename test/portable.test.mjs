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
const index = 'knowledge/README.md';
const seedFiles = ['AGENTS','ARCHITECTURE','DECISIONS','EXECUTION','REQUIREMENTS'].map(name=>`templates/project/${name}.md`);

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
  for (const file of [...files,index,...seedFiles]) {
    const body = text(file);
    assert.doesNotMatch(body,/(?:\/(?:Users|home|private|var|tmp)\/|[A-Z]:\\|~\/|\$HOME|https?:\/\/|\b(?:api[_-]?key|token|password)\s*[:=]|BEGIN .*PRIVATE KEY)/i,file);
    for (const {model} of Object.values(tiers)) assert(!body.includes(model),file);
  }
});

test('the on-demand index links existing local practices and every packaged skill without installing them again', () => {
  const body = text(index);
  const links = [...body.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map(match=>match[1]);
  const references = ['docs/migration.md','docs/m4-verification.md','docs/m5-verification.md',
    ...skills.map(skill=>`skills/${skill}/SKILL.md`)];
  assert.deepEqual(links.map(link=>link.split('#')[0]).sort(),references.map(file=>`../${file}`).sort());
  for (const link of links) {
    const [file,anchor] = link.slice(3).split('#');
    const source = text(file);
    if (anchor) assert(source.split('\n').some(line=>line.startsWith('## ') &&
      line.slice(3).toLowerCase().replace(/[^a-z0-9 -]/g,'').replaceAll(' ','-')===anchor),link);
  }
  for (const skill of skills) assert(body.includes(`/skill:${skill}`));
  assert.match(body,/explicit human approval/i);
  assert.match(body,/approval reference/i);
  assert.deepEqual(readdirSync(join(root,'knowledge')),['README.md']);
});

test('project seeds are separate Markdown documents, not repository instructions or another Pi package', () => {
  assert.deepEqual(readdirSync(join(root,'templates/project')).sort(),seedFiles.map(file=>file.split('/').at(-1)));
  for (const file of [index,...seedFiles]) {
    const info = lstatSync(join(root,file));
    assert(info.isFile() && info.nlink===1,file);
    assert.match(text(file),/^# .+/);
  }
  const guidance = text('templates/project/AGENTS.md');
  assert.notEqual(guidance,text('AGENTS.md'));
  assert.match(guidance,/agentScope: "user"/);
  assert.doesNotMatch(guidance,/agentScope: "(?:both|project)"|pi-setup|model-tiers/i);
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
