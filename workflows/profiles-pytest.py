"""Private counts only. Never infer pytest success from terminal text."""
import json
import os
from pathlib import Path
import subprocess
import sys
from uuid import UUID

import pytest


class Evidence:
    def __init__(self):
        self.invalid = False
        self.collected = []
        self.items = []
        self.phases = {}
        self.finished = None

    def pytest_itemcollected(self, item):
        self.collected.append(item.nodeid)

    def pytest_deselected(self, items):
        self.invalid |= bool(items)

    def pytest_collectreport(self, report):
        self.invalid |= not report.passed

    def pytest_collection_finish(self, session):
        self.invalid |= bool(self.items)
        self.items = [item.nodeid for item in session.items]

    @pytest.hookimpl(tryfirst=True)
    def pytest_runtestloop(self, session):
        # Default pytest raises Interrupted for collection errors too. Stop
        # before that conversion (and before running any partial collection).
        if session.testsfailed:
            self.invalid = True
            return True
        return None

    def pytest_runtest_logreport(self, report):
        self.invalid |= hasattr(report, 'wasxfail') or report.outcome not in ('passed', 'failed')
        self.phases.setdefault(report.nodeid, []).append((report.when, report.outcome))

    def pytest_sessionfinish(self, session, exitstatus):
        self.invalid |= self.finished is not None
        self.finished = (session.testscollected, session.testsfailed, exitstatus)

    def counts(self, status):
        total = len(self.items)
        if (self.invalid or not total or sorted(self.items) != sorted(self.collected)
                or total != len(self.phases)
                or set(self.items) != set(self.phases)):
            return None
        failed = 0
        for entries in self.phases.values():
            if entries == [('setup', 'passed'), ('call', 'failed'), ('teardown', 'passed')]:
                failed += 1
            elif entries != [('setup', 'passed'), ('call', 'passed'), ('teardown', 'passed')]:
                return None
        if status != int(bool(failed)) or self.finished != (total, failed, status):
            return None
        return {'total': total, 'passed': total - failed, 'failed': failed}


# For the simulator profile a green pytest suite alone isn't sufficient. Observe
# successful operations on a newly created private device, including cleanup.
# This is an integration contract with a trusted harness, not a sandbox.
devices = {}
creating = set()
scratch = Path(os.environ['TMPDIR']).resolve()
run = subprocess.run


def observe(*args, **kwargs):
    argv = args[0] if args else kwargs.get('args')
    if (not isinstance(argv, (list, tuple)) or len(argv) < 5
            or str(argv[0]) not in ('xcrun', '/usr/bin/xcrun')
            or list(argv[1:3]) != ['simctl', '--set']):
        return run(*args, **kwargs)
    root, action = Path(argv[3]).resolve(), argv[4]
    if root == scratch or not root.is_relative_to(scratch):
        raise ValueError('Private simulator set required')
    # CoreSimulator can create a device even if its client times out. Transfer
    # this intent to a distinct device only after a complete, valid reply.
    intent = object()
    if action == 'create':
        creating.add(intent)
    result = run(*args, **kwargs)
    if result.returncode:
        return result
    if action == 'create':
        device = str(UUID(result.stdout.strip()))
        if (root, device) in devices:
            raise ValueError('Duplicate simulator identity')
        devices[root, device] = ['bootstatus', 'install', 'launch', 'shutdown', 'delete']
        creating.remove(intent)
    elif len(argv) >= 6:
        pending = devices.get((root, str(argv[5]).lower()))
        if pending and action == pending[0]:
            pending.pop(0)
    return result


def main():
    os.set_inheritable(3, False)
    integration = sys.argv[1:]
    if integration:
        subprocess.run = observe
    sys.path.insert(0, os.getcwd())
    evidence = Evidence()
    status = pytest.main(['-o', 'addopts=', '-p', 'no:cacheprovider', '-q', '--tb=no', *integration],
                         plugins=[evidence])
    if status == pytest.ExitCode.INTERRUPTED:
        return 2
    counts = evidence.counts(status)
    if integration and (creating or any(devices.values())):
        # No verified terminal lifecycle; preserve the claim and scratch area.
        return 2
    if integration and not devices:
        counts = None
    os.write(3, (json.dumps(counts, separators=(',', ':')) + '\n').encode('ascii'))
    return int(status) if counts else 3


if __name__ == '__main__':
    sys.exit(main())
