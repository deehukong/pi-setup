import {lstatSync, readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {parseObject} from './json.mjs';
import {readLocal, safeDirectory} from './transactions.mjs';

// This is the reviewed resource set, not whatever happens to be in the checkout.
const prompts = ['implement','milestone'];
const skills = ['change-verification','milestone-handoff'];
export const portableCommands = [
  ...prompts.map(name=>({name,source:'prompt',file:`prompts/${name}.md`})),
  ...skills.map(name=>({name:`skill:${name}`,source:'skill',file:`skills/${name}/SKILL.md`}))
];

export function portableInputs(checkout) {
  function read(file) {
    try {
      const text = readLocal(join(checkout,file));
      if (text?.trim()) return text;
    } catch { /* Do not echo filesystem paths. */ }
    throw new Error(`Missing or unsafe portable package file: ${file}; review the checkout`);
  }
  const manifest = read('package.json');
  const pkg = parseObject(manifest,'package.json');
  if (pkg.name !== 'pi-setup' || !isDeepStrictEqual(pkg.pi?.extensions,[]) || !isDeepStrictEqual(pkg.pi?.themes,[]) ||
      !isDeepStrictEqual(pkg.pi?.prompts,prompts.map(name=>`./prompts/${name}.md`)) ||
      !isDeepStrictEqual(pkg.pi?.skills,skills.map(name=>`./skills/${name}`)) ||
      !isDeepStrictEqual(pkg['pi-subagents']?.agents,['./agents'])) {
    throw new Error('Unexpected portable resources in package.json; review the Pi Setup manifest');
  }
  return [manifest,read('agents/planner.md'),...portableCommands.map(({file})=>read(file))];
}

const stat = path => lstatSync(path,{throwIfNoEntry:false});
const ambiguous = () => { throw new Error('Ambiguous user skill metadata'); };

// Static migration inventory accepts ordinary block frontmatter with a simple
// name. Treat unfamiliar name syntax as ambiguous instead of guessing YAML.
function skillName(text, fallback) {
  const normalized = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const end = normalized.indexOf('\n---',3);
  if (!normalized.startsWith('---') || end < 0) return fallback;
  const lines = normalized.slice(4,end).split('\n').filter(line=>!/^\s*(?:#.*)?$/.test(line));
  if (!lines.length) return fallback;
  const indent = Math.min(...lines.map(line=>line.match(/^ */)[0].length));
  let name;
  for (const line of lines) {
    if (line.match(/^ */)[0].length !== indent) continue;
    const field = /^([a-zA-Z][\w-]*):(\s.*|)$/.exec(line.slice(indent));
    if (!field) ambiguous();
    if (field[1] !== 'name') continue;
    const scalar = /^\s*(?:([a-z][a-z0-9-]*)|"([a-z][a-z0-9-]*)"|'([a-z][a-z0-9-]*)')(?:\s+#.*)?\s*$/.exec(field[2]);
    if (name || !scalar) ambiguous();
    name = scalar[1] ?? scalar[2] ?? scalar[3];
    if (['true','false','null'].includes(scalar[1])) name = fallback;
  }
  return name ?? fallback;
}

function scanSkills(directory, count, agentsHome, root=true) {
  if (!stat(safeDirectory(directory))) return;
  const SKILL = join(directory,'SKILL.md');
  function scan(file) {
    const name = skillName(readLocal(file),basename(directory));
    if (skills.includes(name)) count(`skill:${name}`);
  }
  if (stat(SKILL)) {
    scan(SKILL);
    return;
  }
  for (const entry of readdirSync(directory,{withFileTypes:true})) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const path = join(directory,entry.name);
    if (entry.isSymbolicLink()) ambiguous();
    if (entry.isDirectory()) scanSkills(path,count,agentsHome,false);
    else if (entry.name.endsWith('.md') && (agentsHome ? !root : root)) scan(path);
  }
}

export function checkUserResources(dir) {
  const collisions = new Map();
  const count = name => collisions.set(name,(collisions.get(name) ?? 0)+1);
  const resolveManually = 'inspect the conventional user resources and resolve manually before retrying; no resource is removed or adopted';
  try {
    const directory = safeDirectory(join(dir,'prompts'));
    for (const name of prompts) if (stat(join(directory,`${name}.md`))) count(name);
  } catch {
    throw new Error(`Cannot safely inspect user prompts in the target prompts directory; ${resolveManually}`);
  }
  try {
    scanSkills(join(dir,'skills'),count,false);
    scanSkills(join(homedir(),'.agents','skills'),count,true);
  } catch {
    throw new Error(`Ambiguous or unreadable user skill in the target skills directory or ~/.agents/skills; ${resolveManually}`);
  }
  if (collisions.size) {
    const names = [...collisions].map(([name,total])=>`/${name} (${total} conventional user ${total===1 ? 'definition' : 'definitions'})`);
    throw new Error(`Conflict: ${names.join(', ')} overlaps Pi Setup; ${resolveManually}`);
  }
}
