"""Offline HTML numerics against local FlowUtils/NumPy; synthetic data only.

Run with the skill venv's python -I -B -m pytest and a task-local --basetemp.
Node is required; no network, private FCS, browser, or installed JS packages.
"""
from __future__ import annotations

import base64
import gzip
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys

import numpy as np
import pytest
from flowutils import compensate as flow_compensate, gating, transforms

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import facs_core as python_core

NODE = shutil.which('node')
pytestmark = pytest.mark.skipif(NODE is None, reason='Node is needed for HTML numerical parity')
ENGINE = ROOT / 'assets' / 'report' / 'engine.js'
WORKER = ROOT / 'assets' / 'report' / 'worker.js'

# Run the actual concatenated worker in a VM with browser Web API primitives.
# structuredClone(..., transfer) exercises cache safety after real detachment.
BRIDGE = r'''
const fs = require('node:fs');
const vm = require('node:vm');
const {performance} = require('node:perf_hooks');
const core = require(process.argv[1]);
function decode(x) {
  if (x === '__NaN__') return NaN;
  if (x === '__Infinity__') return Infinity;
  if (x === '__-Infinity__') return -Infinity;
  if (Array.isArray(x)) return x.map(decode);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,decode(v)]));
  return x;
}
function encode(k, v) {
  if (ArrayBuffer.isView(v)) return Array.from(v);
  if (typeof v === 'number' && !Number.isFinite(v)) return Number.isNaN(v) ? '__NaN__' : v > 0 ? '__Infinity__' : '__-Infinity__';
  return v;
}
const input = decode(JSON.parse(fs.readFileSync(0, 'utf8')));
async function run() {
  const {mode, sample, raw, plan} = input;
  if (mode === 'transform') {
    const t = core.makeTransform(input.spec);
    return {forward: input.values.map(t.forward), inverse: input.axes.map(t.inverse), roundtrip: input.values.map(x=>t.inverse(t.forward(x)))};
  }
  if (mode === 'resolve') return core.resolveChannel(sample,input.label,plan);
  if (mode === 'compensate') return core.compensate(sample,raw,plan);
  if (mode === 'evaluate') return core.evaluate(sample,raw,plan);
  if (mode === 'statistics') return core.statistics(input.values,input.mask);
  if (mode === 'view') return core.view(sample,raw,plan,input.opts);
  if (mode === 'summary') return core.summary(sample,raw,plan,input.stats,input.opts||input);
  if (mode === 'cache') {
    const before = JSON.stringify(raw);
    const first = core.evaluate(sample,raw,plan);
    const same = core.evaluate(sample,raw,JSON.parse(JSON.stringify(plan)));
    const gateEdit = structuredClone(plan); gateEdit.gates[0].dimensions[0].min += 1;
    const second = core.evaluate(sample,raw,gateEdit);
    const transformEdit = structuredClone(gateEdit); transformEdit.transforms.X = {type:'linear',scale:2};
    const third = core.evaluate(sample,raw,transformEdit);
    const v = core.view(sample,raw,plan,{x:'X',y:'Y',parent:'root'});
    structuredClone(v,{transfer:[v.x.buffer,v.y.buffer,v.mask.buffer]});
    const after = core.evaluate(sample,raw,plan);
    return {sameEvaluation:first===same, sameComp:first.columns.comp===second.columns.comp,
      sameTransformed:first.columns.transformed===second.columns.transformed,
      changedMask:first.masks.a!==second.masks.a,
      changedTransform:second.columns.transformed!==third.columns.transformed,
      retainedComp:second.columns.comp===third.columns.comp,
      immutable:before===JSON.stringify(raw), alive:after.masks.root.length===sample.event_count};
  }
  if (mode === 'worker') {
    const replies = [], pending = [];
    const sandbox = {
      Float32Array, Float64Array, Uint8Array, DataView, ArrayBuffer,
      Blob, DecompressionStream, atob, performance,
      self: {postMessage(message, transfer) {
        const cloned = structuredClone(message,{transfer:transfer||[]});
        if (pending.length) pending.shift()(cloned); else replies.push(cloned);
      }}
    };
    vm.createContext(sandbox);
    const quadrantPath = require('node:path').join(require('node:path').dirname(process.argv[1]), 'quadrant.js');
    vm.runInContext(fs.readFileSync(quadrantPath,'utf8')+'\n'+fs.readFileSync(process.argv[1],'utf8')+'\n'+fs.readFileSync(process.argv[2],'utf8'),sandbox);
    const waitReply = () => replies.length ? Promise.resolve(replies.shift()) : new Promise(r=>pending.push(r));
    const results = [];
    if (input.concurrent) {
      for(const message of input.messages) sandbox.self.onmessage({data:message});
      for(const message of input.messages) results.push(await waitReply());
    } else {
      for(const message of input.messages) { sandbox.self.onmessage({data:message}); results.push(await waitReply()); }
    }
    return results;
  }
  throw new Error('unknown test mode');
}
run().then(result=>process.stdout.write(JSON.stringify({result},encode)))
  .catch(e=>process.stdout.write(JSON.stringify({error:e.message})));
'''


def json_numbers(value):
    if isinstance(value, np.ndarray):
        return json_numbers(value.tolist())
    if isinstance(value, np.generic):
        return json_numbers(value.item())
    if isinstance(value, float) and not np.isfinite(value):
        return '__NaN__' if np.isnan(value) else '__Infinity__' if value > 0 else '__-Infinity__'
    if isinstance(value, dict):
        return {k: json_numbers(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_numbers(v) for v in value]
    return value


def restore_numbers(value):
    if isinstance(value, str) and value in ('__NaN__', '__Infinity__', '__-Infinity__'):
        return {'__NaN__': float('nan'), '__Infinity__': float('inf'), '__-Infinity__': -float('inf')}[value]
    if isinstance(value, dict):
        return {k: restore_numbers(v) for k, v in value.items()}
    if isinstance(value, list):
        return [restore_numbers(v) for v in value]
    return value


def js(tmp_path, mode, *, error=None, **payload):
    # pytest --basetemp is task-local; use a separate empty working directory.
    script_dir = tmp_path / 'node_runner'
    script_dir.mkdir(exist_ok=True)
    result = subprocess.run([NODE, '-e', BRIDGE, str(ENGINE), str(WORKER)],
                            input=json.dumps(json_numbers({'mode': mode, **payload}), allow_nan=False),
                            text=True, capture_output=True, cwd=script_dir, timeout=30, check=True)
    assert not result.stderr, result.stderr
    record = restore_numbers(json.loads(result.stdout))
    if error:
        assert error.lower() in record.get('error', '').lower(), record
        return record
    assert 'error' not in record, record
    return record['result']


def sample(columns, labels=('X', 'Y'), spillover=None):
    return {'id': 'synthetic', 'name': 'Synthetic only', 'event_count': len(columns[0]),
            'total_count': len(columns[0]), 'channels': [{'pnn': label, 'pns': '', 'range': 262144} for label in labels],
            'spillover': spillover}


class SyntheticSample:
    """Minimal facs_core public sample API, backed only by generated values."""
    def __init__(self, columns, labels=('X', 'Y')):
        self.raw = np.asarray(columns, dtype=float).T
        self.pnn_labels = list(labels)
        self.pns_labels = [''] * len(labels)

    def get_events(self, source='raw'):
        assert source == 'raw'
        return self.raw


@pytest.mark.parametrize('spec', [
    {'type': 'logicle'},
    {'type': 'logicle', 'W': 0},
    {'type': 'logicle', 'T': 10000, 'W': .2, 'M': 5, 'A': .7},
    {'type': 'logicle', 'W': 2.25, 'M': 4.5, 'A': 0},
    {'type': 'logicle', 'W': .5, 'A': -.5},
])
def test_logicle_flowutils_forward_inverse(tmp_path, spec):
    values = np.r_[0, np.logspace(-5, 12, 151), -np.logspace(-5, 12, 151)]
    axes = np.linspace(-2, 3, 151)
    params = dict(t=spec.get('T', 262144), w=spec.get('W', .5), m=spec.get('M', 4.5), a=spec.get('A', 0))
    actual = js(tmp_path, 'transform', spec=spec, values=values, axes=axes)
    ref = transforms.logicle(values, None, **params)
    np.testing.assert_allclose(actual['forward'], ref, atol=3e-13, rtol=2e-10)
    ref_inverse = transforms.logicle_inverse(axes, None, **params)
    np.testing.assert_allclose(actual['inverse'], ref_inverse, atol=3e-9, rtol=2e-12)
    np.testing.assert_allclose(actual['roundtrip'], values, atol=3e-10, rtol=3e-8)


def test_logicle_w0_analytic_and_extremes(tmp_path):
    values = np.r_[0, np.logspace(-280, 300, 101), -np.logspace(-280, 300, 101)]
    result = js(tmp_path, 'transform', spec={'type': 'logicle', 'W': 0}, values=values, axes=[0, 1e-18, .1, 1, 60])
    b = 4.5 * np.log(10)
    p = 262144 / (np.exp(b) - np.exp(-b))
    expected = np.arcsinh(values / (2 * p)) / b
    np.testing.assert_allclose(result['forward'], expected, atol=2e-15, rtol=1e-13)
    np.testing.assert_allclose(result['roundtrip'], values, atol=1e-285, rtol=3e-13)
    # Document the local reference implementation's sentinel; do not reproduce it.
    assert transforms.logicle(np.array([1e-12]), None, w=0)[0] == -1
    assert result['inverse'][1] > 0
    extreme = js(tmp_path, 'transform', spec={'type': 'logicle'}, values=[-1e300, -1e100, 0, 1e100, 1e300], axes=[])
    np.testing.assert_allclose(extreme['roundtrip'], [-1e300, -1e100, 0, 1e100, 1e300], rtol=3e-13)
    np.testing.assert_allclose(np.array(extreme['forward'])[:2] + np.array(extreme['forward'])[-1:-3:-1], 2 / 9, atol=1e-13)


@pytest.mark.parametrize('spec,expected', [
    ({'type': 'linear', 'scale': -2, 'offset': 4}, lambda x: -2 * x + 4),
    ({'type': 'asinh'}, lambda x: np.arcsinh(x / 150)),
    ({'type': 'asinh', 'cofactor': .25}, lambda x: np.arcsinh(x / .25)),
    ({'type': 'log10'}, lambda x: np.where(x > -1, np.log10(np.maximum(x + 1, 1e-300)), np.nan)),
])
def test_other_transforms(tmp_path, spec, expected):
    values = np.array([-1e6, -1, 0, .1, 10, 1e6, np.nan, np.inf])
    result = js(tmp_path, 'transform', spec=spec, values=values, axes=[])
    ref = expected(values)
    ref[~np.isfinite(values)] = np.nan
    np.testing.assert_allclose(result['forward'], ref, atol=1e-12, rtol=1e-13)


@pytest.mark.parametrize('spec,message', [
    ({'type': 'hyperlog'}, 'unsupported'), ({'type': 'biex'}, 'unsupported'),
    ({'type': 'linear', 'scale': 0}, 'nonzero'), ({'type': 'asinh', 'cofactor': -1}, 'positive'),
    ({'type': 'logicle', 'W': -1}, 'domain'), ({'type': 'logicle', 'W': 3}, 'domain'),
    ({'type': 'logicle', 'T': 0}, 'domain'), ({'type': 'logicle', 'A': -1}, 'domain'),
    ({'type': 'logicle', 'M': 0}, 'domain'), ({'type': 'linear', 'offset': np.inf}, 'finite'),
])
def test_transform_rejections(tmp_path, spec, message):
    js(tmp_path, 'transform', spec=spec, values=[0], axes=[0], error=message)


def test_compensation_direction_channel_order_and_immutability(tmp_path):
    rng = np.random.default_rng(192)
    spill = np.array([[1, .19, .03], [.11, 1, .27], [.02, .06, 1]])
    truth = rng.normal(0, 10000, (1001, 3))
    observed = truth @ spill
    columns = [np.arange(len(truth)), observed[:, 2], observed[:, 0], observed[:, 1]]
    sm = sample(columns, ('FSC-A', 'FL3', 'FL1', 'FL2'), {'detectors': ['FL1', 'FL2', 'FL3'], 'matrix': spill.tolist()})
    plan = {'compensation': 'embedded'}
    actual = js(tmp_path, 'compensate', sample=sm, raw=columns, plan=plan)
    ref = flow_compensate.compensate(np.array(columns).T, spill, [2, 3, 1]).T
    np.testing.assert_allclose(actual, ref, atol=2e-11, rtol=1e-11)
    np.testing.assert_allclose(np.asarray(actual)[[2, 3, 1]].T, truth, atol=2e-11, rtol=1e-11)
    custom = {'compensation': {'detectors': ['FL1', 'FL2', 'FL3'], 'matrix': spill.tolist()},
              'panel': {'green': 'FL1', 'red': {'channel': 'FL2'}, 'blue': 'FL3'}}
    np.testing.assert_allclose(js(tmp_path, 'compensate', sample=sm, raw=columns, plan=custom), ref, atol=2e-11, rtol=1e-11)


@pytest.mark.parametrize('comp,message', [
    ({'detectors': ['X', 'Y'], 'matrix': [[1, 1], [1, 1]]}, 'singular'),
    ({'detectors': ['X', 'Y'], 'matrix': [[1], [1]]}, 'square'),
    ({'detectors': ['X', 'X'], 'matrix': [[1, 0], [0, 1]]}, 'duplicate'),
    ({'detectors': ['X', 'alias'], 'matrix': [[1, 0], [0, 1]]}, 'actual PnN'),
    ({'detectors': ['X', 'Y'], 'matrix': [[1, np.nan], [0, 1]]}, 'finite'),
    ({'detectors': ['X', 'missing'], 'matrix': [[1, 0], [0, 1]]}, 'actual PnN'),
])
def test_compensation_rejections(tmp_path, comp, message):
    raw = [[0, 1], [2, 3]]
    js(tmp_path, 'compensate', sample=sample(raw), raw=raw,
       plan={'compensation': comp, 'panel': {'alias': 'X'}}, error=message)


def test_double_compensation_and_resolution(tmp_path):
    raw = [[1], [2]]
    sm = sample(raw)
    js(tmp_path, 'compensate', sample=sm, raw=raw,
       plan={'data_state': 'already_compensated', 'compensation': 'embedded'}, error='double')
    js(tmp_path, 'compensate', sample=sm, raw=raw, plan={'compensation': 'embedded'}, error='no spillover')
    sm['channels'][0]['pns'] = 'GFP'
    assert js(tmp_path, 'resolve', sample=sm, plan={}, label='GFP') == 0
    js(tmp_path, 'evaluate', sample=sm, raw=raw, plan={'panel': {'X': 'Y'}}, error='shadows physical PnN')
    sm['channels'][1]['pns'] = 'GFP'
    js(tmp_path, 'resolve', sample=sm, plan={}, label='GFP', error='got 2')
    sm['channels'][1]['pnn'] = 'X'
    js(tmp_path, 'compensate', sample=sm, raw=raw, plan={}, error='duplicate')


@pytest.mark.parametrize('mapping', ['Y', {'channel': 'Y'}, 'red', 'absent', None])
@pytest.mark.parametrize('mode', ['evaluate', 'compensate', 'view', 'summary'])
def test_reject_panel_shadow_before_processing(tmp_path, mapping, mode):
    raw = [[0, 1, 2], [3, 4, 5]]
    sm = sample(raw)
    sm['channels'][1]['pns'] = 'red'
    plan = {'panel': {'X': mapping}}
    js(tmp_path, mode, sample=sm, raw=raw, plan=plan,
       opts={'x': 'X', 'y': 'Y'}, stats=[], error='shadows physical PnN')


@pytest.mark.parametrize('mapping', ['X', {'channel': 'X'}, 'GFP', {'channel': 'GFP'}])
def test_identity_panel_and_unique_pns_gates_keep_python_parity(tmp_path, mapping):
    raw = [[0, 1, 2, 3], [9, 8, 7, 6]]
    sm = sample(raw)
    sm['channels'][0]['pns'] = 'GFP'
    plan = {'panel': {'X': mapping, 'reporter': {'channel': 'GFP'}},
            'gates': [
                {'id': 'direct_pns', 'type': 'rectangle', 'dimensions': [{'channel': 'GFP', 'min': 1, 'max': 3}]},
                {'id': 'alias_pns', 'type': 'rectangle', 'dimensions': [{'channel': 'reporter', 'min': 1, 'max': 3}]},
                {'id': 'physical', 'type': 'rectangle', 'dimensions': [{'channel': 'X', 'min': 1, 'max': 3}]},
            ]}
    original = SyntheticSample(raw)
    original.pns_labels[0] = 'GFP'
    reference = python_core.evaluate(original, plan)
    actual = js(tmp_path, 'evaluate', sample=sm, raw=raw, plan=plan)
    for gate_id, mask in reference.items():
        np.testing.assert_array_equal(actual['masks'][gate_id], mask)


@pytest.mark.parametrize('embedded', [False, True])
@pytest.mark.parametrize('label', ['green', 'red'])
def test_compensation_rejects_aliases_and_unique_pns(tmp_path, embedded, label):
    raw = [[1, 2, 3], [4, 5, 6]]
    sm = sample(raw)
    sm['channels'][1]['pns'] = 'red'
    spec = {'detectors': ['X', label], 'matrix': [[1, .1], [.2, 1]]}
    sm['spillover'] = spec
    plan = {'panel': {'green': 'Y'}, 'compensation': 'embedded' if embedded else spec}
    for mode in ('compensate', 'evaluate'):
        js(tmp_path, mode, sample=sm, raw=raw, plan=plan, error='actual PnN')


def test_rectangle_boolean_empty_parents_and_missing_channels(tmp_path):
    raw = [[-1, 0, 1, 2, 3, np.nan, np.inf], [0] * 7]
    gates = [
        {'id': 'a', 'type': 'rectangle', 'dimensions': [{'channel': 'X', 'min': 0, 'max': 2}]},
        {'id': 'b', 'parent': 'a', 'type': 'rectangle', 'dimensions': [{'channel': 'X', 'min': 1}]},
        {'id': 'notb', 'parent': 'a', 'type': 'boolean', 'operator': 'not', 'refs': ['b']},
        {'id': 'either', 'type': 'boolean', 'operator': 'or', 'refs': ['b', 'notb']},
        {'id': 'both', 'type': 'boolean', 'operator': 'and', 'refs': ['b', 'notb']},
        {'id': 'empty', 'type': 'rectangle', 'dimensions': [{'channel': 'X', 'min': 99}]},
        {'id': 'emptychild', 'parent': 'empty', 'type': 'rectangle', 'dimensions': [{'channel': 'X'}]},
        {'id': 'missing', 'type': 'rectangle', 'dimensions': [{'channel': 'absent'}]},
        {'id': 'failedchild', 'parent': 'missing', 'type': 'rectangle', 'dimensions': [{'channel': 'X'}]},
        {'id': 'failedboolean', 'type': 'boolean', 'operator': 'not', 'refs': ['missing']},
    ]
    actual = js(tmp_path, 'evaluate', sample=sample(raw), raw=raw, plan={'gates': gates})
    ref = python_core.evaluate(SyntheticSample(raw), {'gates': gates[:7]})
    for key, mask in ref.items():
        np.testing.assert_array_equal(actual['masks'][key], mask)
    rows = {r['id']: r for r in actual['counts']}
    assert rows['a']['count'] == 2
    assert rows['emptychild']['parent_count'] == 0
    assert rows['emptychild']['percent_parent'] is None
    for key in ('missing', 'failedchild', 'failedboolean'):
        assert actual['masks'][key] is None
        assert rows[key]['count'] is None and rows[key]['error']
    assert 'failed' in rows['failedchild']['error']
    assert 'failed' in rows['failedboolean']['error']


@pytest.mark.parametrize('vertices', [
    [[0, 0], [2, 0], [2, 2], [0, 2]],
    [[0, 2], [2, 2], [2, 0], [0, 0]],
    [[0, 0], [2, 2], [0, 2], [2, 0]],
    [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0], [2, 0], [2, 2], [0, 2]],
    [[0, 1], [1, 2], [2, 1], [1, 0]],
])
def test_polygon_edges_self_intersections_and_even_odd(tmp_path, vertices):
    rng = np.random.default_rng(91)
    grid = np.array([(x, y) for x in np.linspace(-.5, 2.5, 13) for y in np.linspace(-.5, 2.5, 13)])
    points = np.r_[grid, rng.uniform(-1, 3, (3000, 2)), np.asarray(vertices)]
    raw = points.T
    plan = {'gates': [{'id': 'poly', 'type': 'polygon', 'dimensions': [{'channel': 'X'}, {'channel': 'Y'}], 'vertices': vertices}]}
    actual = js(tmp_path, 'evaluate', sample=sample(raw), raw=raw, plan=plan)
    ref = gating.points_in_polygon(np.asarray(vertices, dtype=float), points)
    np.testing.assert_array_equal(actual['masks']['poly'], ref)
    if len(vertices) == 8:
        assert not actual['masks']['poly'][len(grid)], 'Double winding must cancel under even/odd rule'


def test_ellipse_and_transformed_space(tmp_path):
    rng = np.random.default_rng(381)
    points = np.r_[rng.normal(0, 4, (1500, 2)), [[2, 0], [-2, 0], [0, 1], [0, -1], [np.nan, 0]]]
    raw = points.T
    ellipse = {'id': 'ell', 'type': 'ellipse', 'center': [0, 0], 'covariance': [[4, 0], [0, 1]],
               'distance_square': 1, 'dimensions': [{'channel': 'X'}, {'channel': 'Y'}]}
    transformed = {'id': 'tr', 'type': 'rectangle', 'space': 'transformed',
                   'dimensions': [{'channel': 'X', 'min': -.01, 'max': .02}]}
    plan = {'gates': [ellipse, transformed], 'transforms': {'X': {'type': 'asinh'}}}
    actual = js(tmp_path, 'evaluate', sample=sample(raw), raw=raw, plan=plan)
    ref = python_core.evaluate(SyntheticSample(raw), plan)
    for gate_id in ('ell', 'tr'):
        np.testing.assert_array_equal(actual['masks'][gate_id], ref[gate_id])
    ellipse['covariance'] = [[2, .7], [.7, 1]]
    ellipse['center'] = [.1, -.3]
    ellipse['distance_square'] = 2.5
    actual = js(tmp_path, 'evaluate', sample=sample(raw), raw=raw, plan=plan)
    expected = gating.points_in_ellipsoid(np.array(ellipse['covariance']), np.array(ellipse['center']), 2.5, points)
    np.testing.assert_array_equal(actual['masks']['ell'], expected)


@pytest.mark.parametrize('values,mask', [
    ([], None), ([3], None), ([0, -1, 1, np.nan, np.inf, -np.inf], None),
    ([1, 4, 9, 16, 25], [1, 0, 1, 1, 0]), ([1, 2, 3], [0, 0, 0]),
    (np.random.default_rng(0).lognormal(10, 5, 6001), None), ([-5, -4, -3, -2], None),
    ([1e12 + .1, 1e12 + .2, 1e12 + .3], None),
])
def test_statistics_numpy_definitions(tmp_path, values, mask):
    actual = js(tmp_path, 'statistics', values=values, mask=mask)
    selected = np.asarray(values, dtype=float)
    if mask is not None:
        selected = selected[np.asarray(mask, dtype=bool)]
    expected = python_core.channel_statistics(selected)
    for key, value in expected.items():
        if value is None:
            assert actual[key] is None
        else:
            # Large common offsets make double-precision SD algorithms differ
            # slightly; the expected ordinary cytometry range is much tighter.
            tolerance = .001 if len(selected) == 3 and selected[0] > 1e11 else 2e-11
            assert actual[key] == pytest.approx(value, rel=tolerance, abs=2e-12), (key, actual, expected)
    if expected['mean'] is not None and expected['mean'] > 0 and expected['std'] is not None:
        assert actual['cv'] == pytest.approx(expected['std'] / expected['mean'] * 100, rel=.001)
    else:
        assert actual['cv'] is None
    if expected['median'] is not None and expected['median'] != 0:
        assert actual['rcv'] == pytest.approx((expected['q75'] - expected['q25']) / 1.349 / abs(expected['median']) * 100, rel=.001, abs=2e-12)
    else:
        assert actual['rcv'] is None


def test_view_summary_failures_denominators_and_cache(tmp_path):
    raw = [[0, 1, 2, 3, 4, np.nan], [5, 6, 7, 8, 9, 10]]
    sm = sample(raw)
    plan = {'transforms': {'X': {'type': 'logicle'}}, 'gates': [
        {'id': 'a', 'type': 'rectangle', 'dimensions': [{'channel': 'X', 'min': 1, 'max': 4}]},
        {'id': 'empty', 'type': 'rectangle', 'dimensions': [{'channel': 'X', 'min': 99}]},
        {'id': 'missing', 'type': 'rectangle', 'dimensions': [{'channel': 'not-present'}]},
    ]}
    result = js(tmp_path, 'view', sample=sm, raw=raw, plan=plan,
                opts={'x': 'X', 'y': 'Y', 'parent': 'a', 'backgate': 'empty', 'statGate': 'a', 'statChannel': 'X'})
    assert len(result['x']) == len(raw[0]) and len(result['y']) == len(raw[0])
    assert result['stats']['median'] == 2, 'Display transform must not change default intensity space'
    assert sum(result['mask']) == 3 and sum(result['highlight']) == 0
    specs = [
        {'gate': 'a', 'channel': 'X', 'space': 'raw', 'denominator': 'root'},
        {'gate': 'a', 'channel': 'X', 'space': 'transformed', 'denominator': 'a'},
        {'gate': 'empty', 'channel': 'X', 'denominator': 'empty'},
        {'gate': 'a', 'channel': 'X', 'denominator': 'empty'},
        {'gate': 'missing', 'channel': 'X'}, {'gate': 'root', 'channel': 'absent'},
    ]
    summary = js(tmp_path, 'summary', sample=sm, raw=raw, plan=plan, stats=specs)
    assert summary['statistics'][0]['percent_reference'] == 50
    assert summary['statistics'][1]['percent_reference'] == 100
    assert summary['statistics'][2]['n'] == 0
    assert summary['statistics'][2]['percent_reference'] is None
    for row in summary['statistics'][3:]:
        assert row['error'] and row['n'] is None and row['mean'] is None
    cached = js(tmp_path, 'cache', sample=sm, raw=raw, plan=plan)
    assert all(cached.values()), cached


def payload(columns, dtypes, sample_id='synthetic', total_count=None):
    descriptors, parts, offset = [], [], 0
    for i, (column, dtype) in enumerate(zip(columns, dtypes)):
        data = b''.join(struct.pack('<f' if dtype == 'f4' else '<d', v) for v in column)
        parts.append(data)
        descriptors.append({'pnn': 'XY'[i], 'pns': '', 'range': 262144, 'dtype': dtype, 'offset': offset, 'length': len(column)})
        offset += len(data)
    meta = {'id': sample_id, 'name': 'Synthetic only', 'total_count': total_count or len(columns[0]),
            'event_count': len(columns[0]), 'channels': descriptors, 'spillover': None}
    return meta, base64.b64encode(gzip.compress(b''.join(parts), mtime=0)).decode('ascii')


def test_worker_unaligned_columns_gzip_protocol_and_transfer(tmp_path):
    raw = [[1, 2, 3], [1.0000000000000002, -1e200, np.nan]]
    sm, block = payload(raw, ['f4', 'f8'], total_count=3000)
    assert sm['channels'][1]['offset'] == 12
    gate = {'id': 'a', 'type': 'rectangle', 'dimensions': [{'channel': 'X', 'min': 2}]}
    plan = {'gates': [gate]}
    messages = [
        {'requestId': 1, 'action': 'init', 'meta': {'samples': [sm]}, 'blocks': {sm['id']: block}},
        {'requestId': 2, 'action': 'view', 'sampleId': sm['id'], 'plan': plan, 'x': 'X', 'y': 'Y', 'parent': 'a', 'statChannel': 'Y', 'statGate': 'root'},
        {'requestId': 3, 'action': 'view', 'sampleId': sm['id'], 'plan': plan, 'x': 'Y', 'y': 'X', 'backgate': 'a'},
        {'requestId': 4, 'action': 'summary', 'sampleId': sm['id'], 'plan': plan, 'stats': [{'gate': 'a', 'channel': 'X'}]},
        {'requestId': 5, 'action': 'validate', 'sampleId': sm['id'], 'plan': plan},
        {'requestId': 6, 'action': 'view', 'sampleId': sm['id'], 'plan': plan, 'x': 'absent', 'y': 'Y'},
        {'requestId': 7, 'action': 'summary', 'sampleId': sm['id'], 'plan': plan, 'stats': []},
    ]
    replies = js(tmp_path, 'worker', messages=messages, concurrent=True)
    assert [r['requestId'] for r in replies] == list(range(1, 8))
    assert replies[0]['result']['initialized']
    np.testing.assert_array_equal(replies[1]['result']['x'], raw[0])
    np.testing.assert_array_equal(replies[1]['result']['y'], raw[1])
    np.testing.assert_array_equal(replies[2]['result']['x'], raw[1])
    assert replies[1]['result']['stats']['n_nonfinite'] == 1
    assert replies[1]['result']['counts'][0]['count'] == 3
    assert replies[1]['result']['counts'][1]['percent_total'] == pytest.approx(200 / 3)
    assert replies[3]['result']['statistics'][0]['median'] == 2.5
    assert replies[4]['result']['valid']
    assert isinstance(replies[5]['error'], str)
    assert replies[6]['result']['counts'][0]['count'] == 3


def test_worker_cache_eviction_and_errors(tmp_path):
    all_samples, blocks = [], {}
    for i in range(3):
        sm, block = payload([[i, i + 1, i + 2], [0, 1, 2]], ['f4', 'f8'], sample_id='sample' + str(i))
        all_samples.append(sm)
        blocks[sm['id']] = block
    messages = [{'requestId': 0, 'action': 'init', 'meta': {'samples': all_samples}, 'blocks': blocks}]
    for j, i in enumerate([0, 1, 2, 0, 2, 1]):
        messages.append({'requestId': j + 1, 'action': 'view', 'sampleId': 'sample' + str(i), 'x': 'X', 'y': 'Y', 'plan': {}})
    messages += [{'requestId': 7, 'action': 'unknown'},
                 {'requestId': 8, 'action': 'view', 'sampleId': 'absent', 'x': 'X', 'plan': {}}]
    replies = js(tmp_path, 'worker', messages=messages)
    for reply, i in zip(replies[1:7], [0, 1, 2, 0, 2, 1]):
        assert reply['result']['x'] == [i, i + 1, i + 2]
    assert all(isinstance(r['error'], str) for r in replies[7:])
    sm, block = payload([[1, 2, 3], [4, 5, 6]], ['f4', 'f8'])
    sm['channels'][1]['offset'] -= 1
    bad = js(tmp_path, 'worker', messages=[{'requestId': 9, 'action': 'init', 'meta': {'samples': [sm]}, 'blocks': {sm['id']: block}}])
    assert 'overlap' in bad[0]['error'].lower()
    sm['channels'][1]['offset'] += 1
    malformed = js(tmp_path, 'worker', messages=[
        {'requestId': 10, 'action': 'init', 'meta': {'samples': [sm]}, 'blocks': {sm['id']: 'bad-base64!'}},
        {'requestId': 11, 'action': 'view', 'sampleId': sm['id'], 'x': 'X', 'plan': {}},
    ])
    assert isinstance(malformed[1]['error'], str)
