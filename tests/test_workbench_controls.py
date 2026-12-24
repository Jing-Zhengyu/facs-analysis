"""Workbench convenience controls preserve the active scientific view."""
from pathlib import Path
import shutil
import subprocess

import flowio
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


def test_workbench_batch_import_second_sample_displays(tmp_path):
    node = shutil.which('node')
    if not node:
        pytest.skip('node is required for workbench batch import contracts')
    first = tmp_path / 'batch_first.fcs'
    second = tmp_path / 'batch_second.fcs'
    with first.open('wb') as handle:
        flowio.create_fcs(handle, [10., 10., 15., 25., 25., 20., 35., 70., 40.,
                                  50., 50., 60., 70., 70., 80., 85., 85., 30.,
                                  95., 95., 50., 45., 40., 70.], ['X', 'Y', 'Z'])
    with second.open('wb') as handle:
        flowio.create_fcs(handle, [20., 30., 25., 35., 35., 30., 45., 80., 50.,
                                  60., 60., 70., 80., 80., 90., 95., 95., 40.,
                                  15., 15., 60., 55., 50., 80.], ['X', 'Y', 'Z'])
    result = subprocess.run(
        [node, str(ROOT / 'tests' / 'check_workbench_batch_import.cjs'), str(ROOT / 'assets' / 'report'),
         str(first), str(second)],
        cwd=tmp_path, capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert result.returncode == 0, result.stdout + '\n' + result.stderr
    assert 'Workbench batch import contracts passed' in result.stdout
