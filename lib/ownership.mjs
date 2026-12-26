import { createHash } from 'node:crypto';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function reconcile({current, desired, previous = {}, adopt = false}) {
  const leaves = {};
  const notices = [];
  const changes = [];

  function visit(local, wanted, path) {
    for (const [key, value] of Object.entries(wanted)) {
      const field = [...path, key];
      const conflict = () => { throw new Error(`Conflict: ${field.join('.')}`); };
      if (key in Object.prototype || key === 'prototype') conflict();
      const present = Object.hasOwn(local, key);
      if (object(value)) {
        if (present && !object(local[key])) conflict();
        const child = present ? local[key] : {};
        if (!present) changes.push([local, key, child]);
        visit(child, value, field);
        continue;
      }

      const id = JSON.stringify(field);
      const owned = Object.hasOwn(previous, id);
      if (present && local[key] === value) {
        if (!owned && !adopt) {
          notices.push(`Matching but unowned: ${field.join('.')}`);
          continue;
        }
      } else {
        if (present !== owned) conflict();
        if (owned && (typeof local[key] !== 'string' && typeof local[key] !== 'number')) conflict();
        if (owned && hash(local[key]) !== previous[id]) conflict();
        changes.push([local, key, value]);
      }
      leaves[id] = hash(value);
    }
  }

  visit(current, desired, []);
  for (const id of Object.keys(previous)) {
    if (!Object.hasOwn(leaves, id)) notices.push(`Released: ${JSON.parse(id).join('.')}`);
  }
  for (const [parent, key, value] of changes) parent[key] = value;
  return {leaves, notices};
}
