"""Numeric-owner quadrant 1.15 integration; synthetic events only, no network/browser."""
from __future__ import annotations

import copy
import json
from pathlib import Path
import shutil
import subprocess
import sys

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import facs_core as core
from quadrant_geometry import quadrant_mask, quadrant_polygon
from viewer import ViewerState

NODE = shutil.which('node')
SECTORS = ('--', '+-', '-+', '++')
BRIDGE = r'''
const fs=require('node:fs'), C=require(process.argv[1]);
const decode=v=>v==='NaN'?NaN:v==='Infinity'?Infinity:v==='-Infinity'?-Infinity:Array.isArray(v)?v.map(decode):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)])):v;
const p=decode(JSON.parse(fs.readFileSync(0,'utf8'))), before=JSON.stringify(p.plan);
const r=C.evaluate(p.sample,p.raw,p.plan,p.options);
process.stdout.write(JSON.stringify({masks:r.masks,counts:r.counts,errors:r.errors,immutable:before===JSON.stringify(p.plan)},(k,v)=>ArrayBuffer.isView(v)?Array.from(v):v));
'''


def numbers(value):
    if isinstance(value, np.ndarray):
        return numbers(value.tolist())
    if isinstance(value, np.generic):
        return numbers(value.item())
    if isinstance(value, float) and not np.isfinite(value):
        return 'NaN' if np.isnan(value) else 'Infinity' if value > 0 else '-Infinity'
    if isinstance(value, dict):
        return {k: numbers(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [numbers(v) for v in value]
    return value


class SyntheticSample:
    """Public sample API with explicit row-vector compensation for synthetic data."""
    def __init__(self, raw):
        self.raw = np.asarray(raw, dtype=float)
        self.pnn_labels = ['X', 'Y', 'P']
        self.pns_labels = ['Marker X', 'Marker Y', '']
        self.id = 'synthetic'
        self.comp = None

    def get_events(self, source='raw'):
        return self.raw if source == 'raw' else self.comp

    def apply_compensation(self, matrix):
        self.comp = self.raw.copy()
        idx = [self.pnn_labels.index(label) for label in matrix.detectors]
        with np.errstate(invalid='ignore'):
            self.comp[:, idx] = self.raw[:, idx] @ np.linalg.inv(matrix.matrix)

    def get_metadata(self):
        return {}


def quadrant(sector='++', thresholds=(0, 0, 0, 0)):
    return dict(version=1, xTop=thresholds[0], xBottom=thresholds[1],
                yLeft=thresholds[2], yRight=thresholds[3], sector=sector)


def gate(sector='++', thresholds=(0, 0, 0, 0), space='raw'):
    return {'id': sector, 'parent': 'parent', 'type': 'quadrant', 'space': space,
            'dimensions': [{'channel': 'X'}, {'channel': 'Y'}], 'quadrant': quadrant(sector, thresholds)}


def plan(thresholds=(0, 0, 0, 0), space='raw'):
    return {'schema_version': 1, 'compensation': 'none', 'panel': {}, 'transforms': {},
            'gates': [{'id': 'parent', 'type': 'rectangle', 'space': 'raw',
                       'dimensions': [{'channel': 'P', 'min': 1, 'max': 2}]},
                      *[gate(s, thresholds, space) for s in SECTORS]], 'statistics': []}


def raw_events():
    grid = np.array([(x, y, 1) for x in (-4, -2, -1, 0, 1, 2, 4) for y in (-4, -2, -1, 0, 1, 2, 4)], dtype=float)
    extras = np.array([[-1e100, -1e100, 1], [1e100, 1e100, 1], [1e100, -1e100, 1],
                       [-1e100, 1e100, 1], [np.nan, 1, 1], [1, np.inf, 1],
                       [np.inf, 1, 1], [1, np.nan, 1], [4, 4, 0], [np.nan, np.nan, 1]])
    return np.vstack([grid, extras])


def js(tmp_path, raw, p, options=None):
    if NODE is None:
        pytest.skip('Node is needed for JS/Python quadrant parity')
    sample = {'id': 'synthetic', 'event_count': len(raw),
              'channels': [{'pnn': name, 'pns': stain} for name, stain in
                           zip(('X', 'Y', 'P'), ('Marker X', 'Marker Y', ''))]}
    result = subprocess.run([NODE, '-e', BRIDGE, str(ROOT / 'assets/report/engine.js')],
                            input=json.dumps(numbers({'sample': sample, 'raw': raw.T, 'plan': p, 'options': options}), allow_nan=False),
                            text=True, encoding='utf-8', capture_output=True, cwd=tmp_path, timeout=30, check=True)
    assert not result.stderr, result.stderr
    return json.loads(result.stdout)


@pytest.mark.parametrize('thresholds', [(0, 0, 0, 0), (-2, 2, -1, 1), (2, -2, -1, 1),
                                        (2, -2, 1, -1), (-2, 2, 1, -1), (0, 0, -1, 1), (2, -2, 0, 0)])
@pytest.mark.parametrize('space', ['raw', 'comp', 'transformed'])
def test_python_js_quadrant_parity_parent_partition_offscale(tmp_path, thresholds, space):
    raw = raw_events()
    p = plan(thresholds, space)
    if space != 'raw':
        p['compensation'] = {'detectors': ['X', 'Y'], 'matrix': [[1, .25], [.5, 1]]}
    if space == 'transformed':
        p['transforms'] = {'X': {'type': 'linear', 'scale': 2, 'offset': -1},
                           'Y': {'type': 'linear', 'scale': .5, 'offset': 1}}
    before = copy.deepcopy(p)
    sample = SyntheticSample(raw)
    masks = core.evaluate(sample, p)
    actual = js(tmp_path, raw, p)
    assert actual['errors'] == {} and actual['immutable']
    for ident, expected in masks.items():
        np.testing.assert_array_equal(actual['masks'][ident], expected)
    processed = core.event_space(sample, core.load_plan(p), space)
    eligible = masks['parent'] & np.all(np.isfinite(processed[:, :2]), axis=1)
    np.testing.assert_array_equal(np.stack([masks[s] for s in SECTORS]).sum(axis=0), eligible)
    # Extent clipping is a display-only API; truly offscale finite events count.
    assert sum(int(masks[s][49:53].sum()) for s in SECTORS) == 4
    rows = core.gate_rows(masks, core.load_plan(p))
    for pyrow, jsrow in zip(rows, actual['counts']):
        assert pyrow['gate'] == jsrow['id']
        for key in ('count', 'parent_count', 'percent_parent', 'percent_total'):
            assert pyrow[key] == jsrow[key]
    assert p == before
    np.testing.assert_array_equal(raw, raw_events())


def test_initial_cross_exact_old_rectangles_and_source_plan_unchanged(tmp_path):
    raw = raw_events()
    p = plan()
    for sector in SECTORS:
        p['gates'].append({'id': 'old' + sector, 'parent': 'parent', 'type': 'rectangle', 'space': 'raw',
                           'dimensions': [{'channel': name, ('min' if sign == '+' else 'max'): 0}
                                          for name, sign in zip(('X', 'Y'), sector)]})
    before = copy.deepcopy(p)
    masks = core.evaluate(SyntheticSample(raw), p)
    actual = js(tmp_path, raw, p)
    for sector in SECTORS:
        np.testing.assert_array_equal(masks[sector], masks['old' + sector])
        assert actual['masks'][sector] == actual['masks']['old' + sector]
    assert p == before
    assert all(g['type'] == 'rectangle' and 'quadrant' not in g for g in p['gates'] if g['id'].startswith('old'))


@pytest.mark.parametrize('edit', [
    lambda g: g['quadrant'].update(version=2),
    lambda g: g['quadrant'].update(xTop='0'),
    lambda g: g['quadrant'].update(yRight=True),
    lambda g: g['quadrant'].update(sector='bad'),
    lambda g: g['quadrant'].update(pixels=True),
    lambda g: g.pop('quadrant'),
    lambda g: g.update(dimensions=[{'channel': 'X'}]),
    lambda g: g.update(dimensions=[{'channel': 'X'}, {'channel': 'X'}]),
    lambda g: g.update(dimensions=[{'channel': 'X'}, {'channel': ''}]),
    lambda g: g.update(dimensions=[{'channel': 'X'}, 1]),
    lambda g: g.update(space='umap'),
])
def test_quadrant_plan_validation_is_explicit_and_atomic(edit):
    p = plan()
    edit(p['gates'][1])
    before = copy.deepcopy(p)
    with pytest.raises(ValueError):
        core.load_plan(p)
    assert p == before


def test_quadrant_resolved_axes_and_empty_parent(tmp_path):
    p = plan()
    p['panel'] = {'alias': 'X'}
    p['gates'][1]['dimensions'][1]['channel'] = 'alias'
    with pytest.raises(ValueError, match='distinct actual channels'):
        core.evaluate(SyntheticSample(raw_events()), p)
    p = plan()
    p['gates'][0]['dimensions'][0].update(min=9, max=10)
    loaded = core.load_plan(p)
    rows = core.gate_rows(core.evaluate(SyntheticSample(raw_events()), loaded), loaded)
    assert rows[2]['count'] == 0 and rows[2]['percent_parent'] is None
    actual = js(tmp_path, raw_events(), p)
    assert actual['counts'][2]['count'] == 0 and actual['counts'][2]['percent_parent'] is None


def test_python_viewer_quadrant_overlays_clipped_swapped_and_not_membership(tmp_path, monkeypatch):
    raw = raw_events()
    sm = SyntheticSample(raw)
    p = core.load_plan(plan())
    state = ViewerState.__new__(ViewerState)
    state.core, state.np, state.plan = core, np, p
    visible = (np.array([-1., 1.]), np.array([-1., 1.]))
    overlays = state._overlays(sm, 0, 1, 'raw', visible)
    assert len(overlays) == 4 and all(o['type'] == 'polygon' for o in overlays)
    assert {o['id'] for o in overlays} == set(SECTORS)
    for overlay in overlays:
        vertices = np.asarray(overlay['vertices'])
        assert np.all(np.isfinite(vertices)) and np.max(np.abs(vertices)) <= 1
    swapped = state._overlays(sm, 1, 0, 'raw', visible)
    for normal, reverse in zip(overlays, swapped):
        np.testing.assert_array_equal(np.asarray(reverse['vertices']), np.asarray(normal['vertices'])[:, ::-1])
    assert state._overlays(sm, 0, 1, 'comp', visible) == []
    before = copy.deepcopy(p)
    masks = core.evaluate(sm, p)
    state._overlays(sm, 0, 1, 'raw', (np.array([0.]), np.array([0.])))
    state._overlays(sm, 0, 1, 'raw', (np.array([]), np.array([])))
    state._overlays(sm, 0, 1, 'raw', (np.array([np.finfo(float).max]), np.array([np.finfo(float).max])))
    assert p == before
    for sector in SECTORS:
        np.testing.assert_array_equal(core.evaluate(sm, p)[sector], masks[sector])
    import quadrant_geometry
    monkeypatch.setattr(quadrant_geometry, 'quadrant_polygon', lambda *args: [])
    assert state._overlays(sm, 0, 1, 'raw', visible) == []
    # An empty clipped outline still has independently computed membership.
    assert core.evaluate(sm, p)['++'].sum() > 0


def test_python_plot_quadrant_uses_frozen_native_clip_bounds(tmp_path, monkeypatch):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    import quadrant_geometry
    sm = SyntheticSample(np.array([[-2., -1., 1], [2., 1., 1], [1., -1., 1]]))
    p = core.load_plan(plan())
    p['plots'] = [{'x': 'X', 'y': 'Y', 'space': 'raw'}]
    masks = core.evaluate(sm, p)
    captured = []
    original = quadrant_geometry.quadrant_polygon
    def clip(q, xr, yr):
        captured.append((q['sector'], tuple(xr), tuple(yr)))
        return original(q, xr, yr)
    monkeypatch.setattr(quadrant_geometry, 'quadrant_polygon', clip)
    saved = []
    def save(fig, file, **kwargs):
        ax = fig.axes[0]
        saved.append((ax.get_xlim(), ax.get_ylim(), [line.get_xydata() for line in ax.lines]))
    monkeypatch.setattr(matplotlib.figure.Figure, 'savefig', save)
    outputs = core._plot_sample(sm, p, masks, tmp_path)
    assert len(outputs) == 1 and len(captured) == 4
    assert {item[1:] for item in captured} == {(saved[0][0], saved[0][1])}
    assert len(saved[0][2]) == 4
    for vertices in saved[0][2]:
        assert np.all(np.isfinite(vertices))
        assert np.all((vertices[:, 0] >= saved[0][0][0]) & (vertices[:, 0] <= saved[0][0][1]))
        assert np.all((vertices[:, 1] >= saved[0][1][0]) & (vertices[:, 1] <= saved[0][1][1]))
    # Polygon bounds are visualization only; changing their output leaves masks exact.
    monkeypatch.setattr(quadrant_geometry, 'quadrant_polygon', lambda *args: [])
    core._plot_sample(sm, p, masks, tmp_path)
    np.testing.assert_array_equal(core.evaluate(sm, p)['++'], masks['++'])
    plt.close('all')


def test_javascript_quadrant_numeric_integration(tmp_path):
    if NODE is None:
        pytest.skip('Node is needed for quadrant integration checks')
    result = subprocess.run([NODE, str(ROOT / 'tests/check_quadrant_numeric115.cjs'), str(ROOT / 'assets/report')],
                            cwd=tmp_path, capture_output=True, text=True, encoding='utf-8', timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr
    assert 'Quadrant numeric 1.15: 7/7 passed' in result.stdout
