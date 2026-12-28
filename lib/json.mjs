export class DuplicateJsonMemberError extends SyntaxError {
  constructor() { super('Duplicate JSON member'); }
}

export function parseUniqueJson(text) {
  const value = JSON.parse(text);
  // JSON.parse validates syntax but drops duplicates. Walk the valid text
  // once, tracking decoded keys per object without rescanning suffixes.
  const scopes = [];
  for (let i=0;i<text.length;i++) {
    const char = text[i];
    if (char==='{') scopes.push(new Set());
    else if (char==='[') scopes.push(null);
    else if (char==='}' || char===']') scopes.pop();
    else if (char==='"') {
      const start = i;
      while (text[++i]!=='"') if (text[i]==='\\') i++;
      const end = i+1;
      while (text[i+1]===' ' || text[i+1]==='\t' || text[i+1]==='\r' || text[i+1]==='\n') i++;
      if (text[i+1]!==':') continue;
      const name = JSON.parse(text.slice(start,end));
      const members = scopes.at(-1);
      if (members.has(name)) throw new DuplicateJsonMemberError();
      members.add(name);
    }
  }
  return value;
}

// Keep parser errors free of user configuration fragments.
export function parseObject(text, file) {
  let value;
  let unsafe = false;
  try {
    value = JSON.parse(text, (_key, v) => {
      if (typeof v === 'number' && (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v)))) unsafe = true;
      return v;
    });
  } catch { throw new Error(`Invalid JSON in ${file}`); }
  if (unsafe) throw new Error(`Unsafe numeric value in ${file}; refusing to round it`);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Expected a JSON object in ${file}`);
  return value;
}
