// Durable, path-free contract. A legacy record without a contract is Node only.
export const nativeFile = 'pi-checks.json';
const profiles = new Map([
  ['node',['node']],
  ['python',['uv-lock','ruff','mypy','pytest']],
  ['swift',['swift-build','swift-test']],
  ['ios',['ios-build','ios-integration']]
]);

export function validChecks(value) {
  if (typeof value!=='string' || value.length>21) return false;
  const names = value.split(',');
  return names.every(name=>profiles.has(name)) && new Set(names).size===names.length;
}

export function selectChecks(args) {
  const input = args.trim();
  const prefix = /^--checks +([^\s]+)(?: +|$)/.exec(input);
  const text = prefix ? input.slice(prefix[0].length) : input;
  if (prefix && !validChecks(prefix[1]) || /(?:^|\s)--checks\b/u.test(text)) return;
  return prefix ? {input:text,checks:prefix[1]} : {input};
}

export function checkSteps(value) {
  if (!validChecks(value)) throw new Error('Invalid managed checks');
  return value.split(',').flatMap(name=>profiles.get(name));
}

const exact = (value,...keys) => value && typeof value==='object' && !Array.isArray(value) &&
  Reflect.ownKeys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
export const validContract = (value,checks) => validChecks(checks) && checks!=='node' &&
  exact(value,'checks','identity') && value.checks===checks && typeof value.identity==='string' && /^[a-f0-9]{64}$/.test(value.identity);
const counts = value => [value.total,value.passed,value.failed].every(n=>Number.isSafeInteger(n) && n>=0) &&
  value.total>0 && value.total-value.passed===value.failed;
export const validTestCounts = value => exact(value,'total','passed','failed') && counts(value);

// A failure may end at the first failed step. A pass needs every step in order.
export function validGate(value,contract) {
  if (contract===undefined) return validTestCounts(value);
  if (!validContract(contract,contract?.checks) || !exact(value,'total','passed','failed','identity','steps') ||
      !counts(value) || value.identity!==contract.identity || !Array.isArray(value.steps)) return false;
  const expected = checkSteps(contract.checks);
  let total = 0, failed = 0;
  for (const [i,step] of value.steps.entries()) {
    if (failed || i>=expected.length || !exact(step,'check','total','passed','failed') ||
        step.check!==expected[i] || !counts(step) || !['node','pytest','ios-integration'].includes(step.check) && step.total!==1) return false;
    total += step.total;
    failed += step.failed;
  }
  return value.total===total && value.failed===failed && (failed>0 || value.steps.length===expected.length);
}

export function gateSummary(tests) {
  return tests.steps ? tests.steps.map(s=>`${s.check}: ${s.passed}/${s.total}`).join(', ') : 'node --test';
}
