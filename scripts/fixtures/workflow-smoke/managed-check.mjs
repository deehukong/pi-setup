import assert from 'node:assert/strict';
import {appendFileSync, readFileSync} from 'node:fs';
import {test} from 'node:test';

test('the Worker made the approved change', () => {
  assert.equal(readFileSync(new URL('./worker-write.txt', import.meta.url), 'utf8'), 'written by fixture worker');
  appendFileSync(process.env.WORKFLOW_SMOKE_TEST_LOG, 'tested\n');
  if (process.env.FIXTURE_INTERRUPT==='1') process.kill(process.pid,'SIGKILL');
});
