"""Workbench group plan chips: compensation/gate badges and cross-group apply."""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which('node')
pytestmark = pytest.mark.skipif(NODE is None, reason='Node is needed for the workbench group chip contracts')


def test_group_chip_contracts():
    proc = subprocess.run(
        [NODE, str(ROOT / 'tests' / 'check_html_group_chips.cjs'), str(ROOT / 'assets' / 'report')],
        capture_output=True, text=True, encoding='utf-8', timeout=180,
    )
    assert proc.returncode == 0, proc.stdout + '\n' + proc.stderr
    assert 'FACS group chips contracts: 7/7 passed' in proc.stdout
