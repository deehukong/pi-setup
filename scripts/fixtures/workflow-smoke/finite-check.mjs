// Only fixed commands in contract-extension.ts invoke this fixture.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';

switch (process.argv[2]) {
  case 'host-ok':
    console.log('fixture stdout');
    console.error('fixture stderr');
    break;
  case 'host-nonzero':
    console.error('fixture nonzero');
    process.exitCode = 7;
    break;
  case 'host-timeout':
    setTimeout(() => {}, 4000);
    break;
  case 'host-denied':
    writeFileSync('denied-host.txt', 'Unexpected execution');
    break;
  case 'host-worker':
    assert.equal(readFileSync('worker-write.txt', 'utf8'), 'written by fixture worker');
    console.log('worker change verified');
    break;
  case 'gate-ok':
  case 'gate-malformed':
  case 'gate-invalid':
    console.log({
      'gate-ok':'{"verdict":"approved"}',
      'gate-malformed':'not JSON',
      'gate-invalid':'{"verdict":"not-a-verdict"}'
    }[process.argv[2]]);
    break;
  default:
    throw new Error('Unknown fixture check');
}
