"""Offline workbench contracts for the v1.40.0 release."""
from pathlib import Path
import shutil
import subprocess

import pytest


ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize('area', [
    'board140', 'scope140', 'stats140', 'editor140',
    'board_hotfix', 'scope_hotfix', 'stats_hotfix', 'layout_hotfix',
])
def test_workbench_140(area):
    node = shutil.which('node')
    if node is None:
        pytest.skip('Node.js is required for the offline JS contracts')
    result = subprocess.run(
        [node, f'tests/check_{area}.cjs', 'assets/report'],
        cwd=ROOT, capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert result.returncode == 0, result.stdout + result.stderr
