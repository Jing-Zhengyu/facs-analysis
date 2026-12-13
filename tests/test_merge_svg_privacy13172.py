"""Direct SVG privacy and CSV provenance contracts for merged figures."""
import shutil
import subprocess
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]


def test_merge_svg_privacy13172():
    node = shutil.which('node')
    if node is None:
        pytest.skip('node is required for the merge SVG privacy contracts')
    result = subprocess.run(
        [node, str(ROOT / 'tests' / 'check_merge_svg_privacy13172.cjs'),
         str(ROOT / 'assets' / 'report')],
        cwd=ROOT, capture_output=True, text=True, encoding='utf-8', timeout=30,
    )
    assert result.returncode == 0, result.stdout + '\n' + result.stderr
