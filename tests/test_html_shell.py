"""Bundled data-free workbench ("shell") packaging contracts.

`shell` copies the bundled blank workbench to a new file. The copy is an ordinary
report: it boots without events, imports FCS in the browser, and saves normally.
Each copy gets a fresh report_id so browser drafts of different copies never mix.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

import flowio

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'assets'
REPORT_ASSETS = ASSETS / 'report'
sys.path.insert(0, str(ROOT / 'scripts'))

import html_report as report  # noqa: E402


def _meta(text):
    found = re.search(r'<script id="facs-meta" type="application/json">([\s\S]*?)</script>', text)
    assert found, 'workbench HTML must carry facs-meta'
    return json.loads(found.group(1))


def test_build_shell_html_is_data_free_but_ordinary():
    content, digest = report.build_shell_html()
    text = content.decode('utf-8')
    meta = _meta(text)
    assert meta['samples'] == []
    assert 'shell' not in meta and 'shell_digest' not in meta
    assert meta['report_id'].startswith('shell-')
    assert not re.search(r'(?m)^<script id="events-', text), 'The blank workbench must not embed event blocks'
    assert not re.search(r'@@[A-Z][A-Z0-9_]*@@', text), 'Every template token must be replaced'
    assert not re.search(r'<script\b[^>]*\bsrc\s*=', text, re.IGNORECASE)
    assert 'id="shell-banner"' not in text, 'No read-only banner in a copied workbench'
    assert 'name="referrer" content="no-referrer"' in text
    # Blank files guide the user to import rather than claiming embedded sources.
    assert re.search(r'<div\b(?=[^>]*\bid="plot-loading")(?=[^>]*\bhidden\b)[^>]*>', text)
    assert text.index('id="facs-meta"') < text.index('id="facs-startup"') < text.index('id="facs-engine"')
    assert '导入 FCS' in text
    assert digest == report.current_asset_digest()


def test_flowlens_title_and_experiment_are_separate():
    blank = report.build_shell_html()[0].decode()
    assert '<title>FlowLens · 流镜</title>' in blank
    assert '欢迎使用' in blank and 'id="flowlens-mark"' in blank
    assert 'FACS 离线工作台' not in blank
    for name in ['A & B <01>', 'A & B <01> — FlowLens']:
        doc = report.build_shell_html(title=name)[0].decode()
        assert '<title>A &amp; B &lt;01&gt; — FlowLens</title>' in doc
        assert _meta(doc)['title'] == name


def test_bundled_shell_matches_current_assets():
    """A stale bundled copy would ship behaviour that no longer matches the assets."""
    manifest_path = ASSETS / report.SHELL_MANIFEST
    shell_path = ASSETS / report.SHELL_ASSET
    assert shell_path.is_file(), 'Run: facs.py shell --rebuild --out <new file>'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    assert manifest['asset_digest'] == report.current_asset_digest(), \
        'Bundled shell is stale; regenerate it with facs.py shell --rebuild --out <new file>'
    assert manifest['title'] == report.SHELL_TITLE
    assert shell_path.stat().st_size == manifest['bytes']


def test_export_shell_copies_the_bundle_with_a_fresh_report_id(tmp_path):
    first = report.export_shell(tmp_path / 'one.html')
    second = report.export_shell(tmp_path / 'two.html')
    assert first['source'] == second['source'] == 'bundled'
    assert first['samples'] == second['samples'] == 0
    assert first['report_id'] != second['report_id'], 'Each copy must own its browser draft key'
    text_one = Path(first['out_file']).read_text(encoding='utf-8')
    text_two = Path(second['out_file']).read_text(encoding='utf-8')
    assert _meta(text_one)['report_id'] == first['report_id']
    assert _meta(text_two)['report_id'] == second['report_id']
    assert not re.search(r'(?m)^<script id="events-', text_one)
    # Only the metadata block is restamped; the application body is the bundle.
    bundle = (ASSETS / report.SHELL_ASSET).read_text(encoding='utf-8')
    assert len(text_one) - len(_meta_block(text_one)) == len(bundle) - len(_meta_block(bundle))


def _meta_block(text):
    found = re.search(r'<script id="facs-meta" type="application/json">[\s\S]*?</script>', text)
    assert found
    return found.group(0)


def test_export_shell_refuses_overwrite(tmp_path):
    target = tmp_path / 'existing.html'
    target.write_text('keep me', encoding='utf-8')
    with pytest.raises(ValueError, match='Refusing to overwrite'):
        report.export_shell(target)
    assert target.read_text(encoding='utf-8') == 'keep me'


def test_custom_title_is_a_one_off_copy(tmp_path):
    manifest_path = ASSETS / report.SHELL_MANIFEST
    before = json.loads(manifest_path.read_text(encoding='utf-8'))
    result = report.export_shell(tmp_path / 'custom.html', title='我的工作台')
    assert result['source'] == 'rebuilt', 'A custom title must not be served from the canonical bundle'
    assert json.loads(manifest_path.read_text(encoding='utf-8')) == before, \
        'A custom title must not rewrite the bundled workbench'
    assert '我的工作台' in Path(result['out_file']).read_text(encoding='utf-8')


def test_shell_node_contracts(tmp_path):
    node = shutil.which('node')
    if node is None:
        pytest.skip('node is required for the JS workbench contracts')
    source = tmp_path / 'shell_import.fcs'
    with source.open('wb') as handle:
        flowio.create_fcs(handle, [1., 2., 3., 4., 5., 6.], ['X', 'Y', 'Z'])
    result = subprocess.run(
        [node, str(ROOT / 'tests' / 'check_html_shell.cjs'), str(REPORT_ASSETS),
         f'--import-fcs={source}'],
        cwd=tmp_path, capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert result.returncode == 0, result.stdout + '\n' + result.stderr
    assert re.search(r'FACS workbench contracts: (\d+)/\1 passed', result.stdout), result.stdout


def test_shell_runs_without_site_packages(tmp_path):
    """A fresh install must open a blank workbench before any dependency exists."""
    target = tmp_path / 'bare.html'
    result = subprocess.run(
        [sys.executable, '-I', '-S', '-B', str(ROOT / 'scripts' / 'facs.py'),
         'shell', '--out', str(target)],
        cwd=tmp_path, capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert result.returncode == 0, result.stdout + '\n' + result.stderr
    assert target.stat().st_size > 1_000_000
    meta = _meta(target.read_text(encoding='utf-8'))
    assert meta['samples'] == [] and meta['report_id']
