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
