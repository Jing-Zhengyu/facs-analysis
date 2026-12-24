"""Workbench convenience controls preserve the active scientific view."""
from pathlib import Path
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]


def test_workbench_controls(tmp_path):
    node = shutil.which('node')
    if not node:
        pytest.skip('node is required for workbench controls')
    result = subprocess.run(
        [node, str(ROOT / 'tests' / 'check_workbench_controls.cjs'),
         str(ROOT / 'assets' / 'report')],
        cwd=tmp_path, capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert result.returncode == 0, result.stdout + '\n' + result.stderr
    assert 'Workbench controls contracts passed' in result.stdout
