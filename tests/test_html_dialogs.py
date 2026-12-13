"""Offline shared native-dialog and FCS import cancellation regressions."""
import re
import shutil
import subprocess
from pathlib import Path

import pytest


def test_shared_native_dialogs():
    node = shutil.which('node')
    if not node:
        pytest.skip('Node is needed for shared dialog regressions')
    root = Path(__file__).resolve().parents[1]
    result = subprocess.run(
        [node, str(root / 'tests' / 'check_html_dialogs.cjs'),
         str(root / 'assets' / 'report')],
        capture_output=True, text=True, encoding='utf-8', timeout=60,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    summary = re.search(r'HTML dialog fixtures: (\d+)/(\d+) passed', result.stdout)
    assert summary, result.stdout + result.stderr
    passed, total = map(int, summary.groups())
    assert passed == total and total >= 45, result.stdout + result.stderr
