"""Browser draft contracts for the offline workbench.

A draft keeps the workspace, plan and view state in localStorage, never the
events. Reopening a copy — the blank workbench above all — therefore loses the
FCS that were imported into the page, and the genuine bug reported here was that
"恢复草稿" then looked like a no-op: the workspace validator rejected the whole
draft over the first entry whose physical source had vanished, and the click threw
before any message. The contract cases below pin the fixed behaviour.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

import flowio

ROOT = Path(__file__).resolve().parents[1]
REPORT_ASSETS = ROOT / 'assets' / 'report'


def test_draft_node_contracts(tmp_path):
    node = shutil.which('node')
    if node is None:
        pytest.skip('node is required for the JS workbench contracts')
    source = tmp_path / 'draft_import.fcs'
    with source.open('wb') as handle:
        flowio.create_fcs(handle, [1., 2., 3., 4., 5., 6.], ['X', 'Y', 'Z'])
    result = subprocess.run(
        [node, str(ROOT / 'tests' / 'check_html_draft.cjs'), str(REPORT_ASSETS),
         f'--import-fcs={source}'],
        cwd=tmp_path, capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert result.returncode == 0, result.stdout + '\n' + result.stderr
    assert re.search(r'FACS draft contracts: (\d+)/\1 passed', result.stdout), result.stdout
