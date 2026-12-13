"""Run the pure, offline group/logical-sample workspace contract in Node."""
import re
import shutil
import subprocess
from pathlib import Path

import pytest


def test_html_workspace_model():
    node = shutil.which('node')
    if not node:
        pytest.skip('Node is needed for the HTML workspace regression fixtures')
    root = Path(__file__).resolve().parents[1]
    completed = subprocess.run(
        [node, str(root / 'tests' / 'check_html_workspace.cjs'),
         str(root / 'assets' / 'report')],
        capture_output=True, text=True, encoding='utf-8', timeout=60,
    )
    assert completed.returncode == 0, completed.stdout + completed.stderr
    summary = re.search(r'HTML workspace fixtures: (\d+)/(\d+) passed', completed.stdout)
    assert summary, completed.stdout + completed.stderr
    passed, total = map(int, summary.groups())
    assert passed == total and total >= 52, completed.stdout + completed.stderr
