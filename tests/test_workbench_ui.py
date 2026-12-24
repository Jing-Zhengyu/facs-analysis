"""Workbench quick-command palette (1.36.0) offline contracts.

Runs tests/check_workbench_ui.cjs with Node's built-in assert and a lightweight
in-memory DOM. The CJS runner writes no files; pytest uses tmp_path as cwd.
Requires a Node executable on PATH; no packages are installed.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which('node')
pytestmark = pytest.mark.skipif(NODE is None, reason='Node is needed for workbench UI contracts')


def test_workbench_ui_contracts(tmp_path):
    source = ROOT / 'assets' / 'report' / 'workbench-ui.js'
    assert source.is_file(), f'missing {source}'
    proc = subprocess.run(
        [NODE, str(ROOT / 'tests' / 'check_workbench_ui.cjs'), str(ROOT / 'assets' / 'report')],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        encoding='utf-8',
        timeout=120,
    )
    assert proc.returncode == 0, (proc.stdout or '') + '\n' + (proc.stderr or '')
    summary = re.search(r'Workbench UI contracts: (\d+)/(\d+) passed', proc.stdout)
    assert summary, proc.stdout + proc.stderr
    passed, total = map(int, summary.groups())
    assert passed == total and total >= 20, proc.stdout + proc.stderr
    assert list(tmp_path.iterdir()) == [], 'contract runner must not write files'
