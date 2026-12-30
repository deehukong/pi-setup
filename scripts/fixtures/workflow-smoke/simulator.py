import os
import plistlib
import subprocess
import time
from pathlib import Path


def run(*cmd: str | Path) -> str:
    return subprocess.run(cmd, capture_output=True, text=True, timeout=150, check=True).stdout.strip()


def test_simulator(tmp_path: Path) -> None:
    app = tmp_path / 'Sample.app'
    app.mkdir()
    bundle = 'local.example.Sample'
    run('cp', Path(os.environ['TMPDIR']) / 'simulator', app / 'Sample')
    (app / 'Info.plist').write_bytes(plistlib.dumps({
        'CFBundleIdentifier': bundle, 'CFBundleExecutable': 'Sample', 'CFBundleName': 'Sample',
        'CFBundlePackageType': 'APPL', 'CFBundleVersion': '1', 'CFBundleShortVersionString': '1.0',
        'MinimumOSVersion': '17.0', 'UIDeviceFamily': [1, 2], 'UILaunchScreen': {},
    }))
    run('codesign', '--force', '--sign', '-', app)
    root = tmp_path / 'devices'
    root.mkdir()
    ctl = ('xcrun', 'simctl', '--set', root)
    device = run(*ctl, 'create', 'Example', 'com.apple.CoreSimulator.SimDeviceType.iPhone-17')
    try:
        run(*ctl, 'bootstatus', device, '-b')
        run(*ctl, 'install', device, app)
        run(*ctl, 'launch', device, bundle)
        check = Path(run(*ctl, 'get_app_container', device, bundle, 'data')) / 'Documents' / 'ready'
        for _ in range(100):
            if check.exists():
                break
            time.sleep(0.2)
        assert check.read_text() == 'example'
    finally:
        try:
            run(*ctl, 'shutdown', device)
        finally:
            run(*ctl, 'delete', device)
