// Recovery is limited to a trusted, single-user local host. Never accept a
// boot ID from a caller, a process list, a shell command or an env override.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {digest} from './gates.mjs';

function identifier(value) {
  const id=value?.trim().toLowerCase();
  if (!/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(id) || /^([0-9a-f])\1+$/.test(id.replaceAll('-',''))) {
    throw new Error('Unavailable machine or boot identity');
  }
  return id;
}

export function recoveryHost() {
  let machine,boot,seconds;
  if (process.platform==='darwin') {
    const run=(file,...args)=>execFileSync(file,args,{env:{LC_ALL:'C'},encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:3000,maxBuffer:256*1024});
    const rows=[...run('/usr/sbin/ioreg','-rd1','-c','IOPlatformExpertDevice').matchAll(/"IOPlatformUUID" = "([\da-f-]+)"/gi)];
    if (rows.length===1) machine=rows[0][1];
    boot=run('/usr/sbin/sysctl','-n','kern.bootsessionuuid');
    seconds=/^\{ sec = (\d+),/.exec(run('/usr/sbin/sysctl','-n','kern.boottime'))?.[1];
  } else if (process.platform==='linux') {
    machine=readFileSync('/etc/machine-id','utf8');
    boot=readFileSync('/proc/sys/kernel/random/boot_id','utf8');
    seconds=/^btime (\d+)$/m.exec(readFileSync('/proc/stat','utf8'))?.[1];
  }
  const started=Number(seconds)*1000;
  if (!Number.isSafeInteger(started) || started<=0 || started>=Date.now()) throw new Error('Unavailable boot time');
  return {machine:digest(JSON.stringify([process.platform,process.getuid(),identifier(machine)])),boot:digest(identifier(boot)),started};
}
