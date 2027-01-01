"""FACS 1.5 integration contracts against real app/worker code, offline.

Run with the skill's Python using -I -B and a task-owned --basetemp/cache_dir.
Node fixtures write no files. This is not browser layout or file:// acceptance.
"""
from __future__ import annotations

import hashlib
import re
import shutil
import subprocess
import sys
from pathlib import Path

import flowio
import pytest

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'assets' / 'report'
CASES = (
    'batch.png-preserves-the-sample-prefix-separator',
    'table.exports-seven-columns-and-full-statistics',
    'navigation.sibling-definition-axes-ranges',
    'navigation.return-full-view-and-retain-tool',
    'navigation.definition-is-not-overwritten-by-visit',
    'navigation.tree-click-and-drag-share-definition',
    'navigation.group-definition-survives-sample-and-group-bind',
    'right-list.single-click-enters-definition',
    'right-list.multi-click-selects-stats-only',
    'right-list.multi-double-click-keeps-the-panel',
    'navigation.blank-right-list-selects-stats-without-filling',
    'navigation.blank-tree-card-fills-active-panel',
    'quadrant.sector-labels-add-q-numbers',
    'quadrant.deleting-one-sector-removes-the-group',
    'gates.delete-undo-survives-invalid-panel-pruning',
    'population.type-change-restyles-without-a-derived-row',
    'population.deleting-an-alternate-display-keeps-the-gate',
    'board.title-centres-the-sample-and-keeps-the-p-index',
    'board.plan-repaint-reuses-inactive-card-and-canvas-in-place',
    'panel.moving-gate-label-does-not-repaint-the-board',
    'header.shows-the-build-version-of-the-open-file',
    'header.hides-the-version-badge-without-a-recorded-version',
    'history.undo-spans-drawer-tabs',
    'board.header-count-does-not-repeat-the-population-name',
    'groups.switch-keeps-layout-and-focuses-first-subplot',
    'navigation.up-arrow-restores-associated-parent-display',
    'navigation.up-arrow-fallback-root-default-and-custom-parent',
    'navigation.up-arrow-root-default-fsc-ssc',
    'batch.render-population-caption-does-not-throw',
    'batch.tiles-reorder-entries-and-undo',
    'samples.row-body-drags-and-plain-click-still-selects',
    'population.pointer-drag-reaches-the-layout-canvas',
    'board.repaints-inactive-panel-left-in-loading',
    'board.nine-and-twelve-panel-grids',
    'board.single-shows-previously-active-panel',
    'layout.clear-gates-drops-figures-and-undo-restores',
    'layout.deleted-gate-drops-its-figure',
    'groups.same-gate-id-does-not-prune-another-layout',
    'table.resolves-each-entry-plan-and-missing-gates',
    'history.undo-is-chronological-across-groups',
    'groups.switching-restores-board-and-keeps-tab',
    'views.derived-displays-get-their-own-name',
    'samples.row-drag-reorders-inside-the-group',
    'compensation.matrix-zero-shows-plain-zero',
    'population.collapse-hides-descendants-and-remembers',
    'batch.thumbnails-show-population-percent',
    'exclusion.stroke-pair-counts-and-hidden-ui',
    'exclusion.rename-preserves-pair-and-dependent-references',
    'exclusion.delete-undo-redo-is-one-pair-operation',
    'exclusion.legacy-not-is-preserved',
    'panel.activation-keeps-local-edit-context',
    'panel.warmed-inactive-first-pointer-replays-capture',
    'panel.foreign-group-panels-are-dropped',
    'panel.sample-choices-stay-in-active-group',
    'panel.empty-refresh-keeps-the-panel-empty',
    'panel.undo-redo-restores-active-context',
    'panel.saved-html-retains-board-and-gate-definitions',
    'saved-html.preserves-analysis-plan-and-umap-freshness',
    'import.saved-html-retains-new-source-and-event-block',
)


@pytest.fixture(scope='module')
def import_fcs(tmp_path_factory):
    folder = tmp_path_factory.mktemp('contract15_fcs')
    filename = folder / 'known_import.fcs'
    with filename.open('wb') as handle:
        flowio.create_fcs(handle, [10., 10., 15., 25., 25., 20., 35., 70., 40.,
                                  50., 50., 60., 70., 70., 80., 85., 85., 30.,
                                  95., 95., 50., 45., 40., 70.], ['X', 'Y', 'Z'])
    return filename


@pytest.mark.parametrize('case', CASES, ids=CASES)
def test_html_contract15(case, import_fcs, tmp_path):
    node = shutil.which('node')
    assert node, 'Node is required for FACS 1.5 integration contracts'
    before = hashlib.sha256(import_fcs.read_bytes()).hexdigest()
    result = subprocess.run(
        [node, str(ROOT / 'tests' / 'check_html_contract15.cjs'), str(ASSETS),
         f'--case={case}', f'--import-fcs={import_fcs}'],
        cwd=tmp_path, capture_output=True, text=True, encoding='utf-8', timeout=60,
    )
    assert hashlib.sha256(import_fcs.read_bytes()).hexdigest() == before
    assert result.returncode == 0, result.stdout + '\n' + result.stderr
    assert 'FACS15 integration contracts: 1/1 passed' in result.stdout


def test_html_contract15_exporter_includes_every_offline_asset(tmp_path):
    """Exercise actual report token wiring; do not freeze an extensible script list."""
    sys.path.insert(0, str(ROOT / 'scripts'))
    import html_report as report

    source = tmp_path / 'packing.fcs'
    with source.open('wb') as handle:
        flowio.create_fcs(handle, [1., 2., 3., 4., 5., 6.], ['X', 'Y', 'Z'])
    before = hashlib.sha256(source.read_bytes()).hexdigest()
    output = tmp_path / 'packed.html'
    report.export_html([source], output, {'compensation': 'none'}, max_events=0)
    text = output.read_text(encoding='utf-8')
    assert not re.search(r'@@[A-Z][A-Z0-9_]*@@', text)
    assert not re.search(r'<script\b[^>]*\bsrc\s*=', text, re.IGNORECASE)
    for identifier in ('facs-quadrant', 'facs-engine', 'facs-worker', 'facs-workspace', 'facs-plotboard',
                       'facs-fcs-parser', 'facs-fcs-import', 'facs-autocomp',
                       'facs-comp-overview', 'facs-population-views', 'facs-dialogs',
                       'facs-matrix-editor', 'facs-comp-sheet', 'facs-app'):
        assert f'id="{identifier}"' in text, f'Missing offline module {identifier}'
    assert text.index('id="facs-quadrant"') < text.index('id="facs-engine"') < text.index('id="facs-app"')
    assert text.index('id="facs-fcs-parser"') < text.index('id="facs-fcs-import"')
    assert hashlib.sha256(source.read_bytes()).hexdigest() == before
