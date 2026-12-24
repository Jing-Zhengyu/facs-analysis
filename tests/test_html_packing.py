"""Synthetic HTML packing tests; all outputs live beneath pytest's basetemp."""
from __future__ import annotations

import base64
import gzip
import html
import json
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

import flowio
import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import facs_core as core
import facs
import html_report as report


def test_reject_shadowed_detector_alias(fcs, assets, tmp_path):
    with pytest.raises(report.HtmlReportError):
        report.export_html([fcs], tmp_path / 'shadow.html', {'panel': {'FL1-A': 'FL2-A'}}, asset_dir=assets)
    assert not (tmp_path / 'shadow.html').exists()


def test_reject_nonphysical_compensation_detectors(fcs, assets, tmp_path):
    p = {'panel': {'green': 'FL1-A'}, 'compensation': {'detectors': ['green', 'FL2-A'], 'matrix': [[1, .1], [.2, 1]]}}
    with pytest.raises(report.HtmlReportError):
        report.export_html([fcs], tmp_path / 'alias_comp.html', p, asset_dir=assets)
    assert not (tmp_path / 'alias_comp.html').exists()


class ScriptReader(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = {}
        self.attributes = {}
        self.current = None

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == 'script':
            self.current = attributes.get('id')
            if self.current:
                self.scripts[self.current] = ''
                self.attributes[self.current] = attributes

    def handle_data(self, data):
        if self.current:
            self.scripts[self.current] += data

    def handle_endtag(self, tag):
        if tag == 'script':
            self.current = None


def read_report(path):
    reader = ScriptReader()
    reader.feed(Path(path).read_text(encoding='utf-8'))
    return (json.loads(reader.scripts['facs-meta']),
            json.loads(reader.scripts['facs-state']), reader)


def unpack_sample(sample, reader):
    payload = gzip.decompress(base64.b64decode(reader.scripts['events-' + sample['id']]))
    return [np.frombuffer(payload, dtype='<' + channel['dtype'],
                          count=channel['length'], offset=channel['offset'])
            for channel in sample['channels']]


SCRIPT_SEQUENCE = [
    'facs-quadrant', 'facs-engine', 'facs-comp-overview', 'facs-worker',
    'facs-display-labels', 'facs-highlight-mode', 'facs-workbench-core', 'facs-board-layout', 'facs-plot', 'facs-stats',
    'facs-population-views', 'facs-dialogs', 'facs-workspace', 'facs-tree', 'facs-tree-camera',
    'facs-plotboard', 'facs-fcs-parser', 'facs-fcs-import', 'facs-autocomp',
    'facs-matrix-editor', 'facs-comp-sheet', 'facs-compensation',
    'facs-group-umap', 'facs-embedding-gates', 'facs-subset-analysis', 'facs-layout-picker',
    'facs-umap-view', 'facs-merge-figure', 'facs-merge-analysis', 'facs-layout-model', 'facs-layout-editor', 'facs-advanced', 'facs-umap-vendor',
    'facs-umap-worker', 'facs-third-party', 'facs-workbench-ui', 'facs-app',
]
TEXT_SCRIPTS = {'facs-comp-overview', 'facs-worker', 'facs-umap-vendor', 'facs-umap-worker', 'facs-third-party'}


@pytest.fixture
def assets(tmp_path):
    root = tmp_path / 'assets'
    root.mkdir()
    script_ids = {'UMAPVENDOR': 'umap-vendor', 'UMAPWORKER': 'umap-worker', 'NOTICES': 'third-party',
                  'FCSPARSER': 'fcs-parser', 'FCSIMPORT': 'fcs-import',
                  'WORKBENCHCORE': 'workbench-core', 'WORKBENCHUI': 'workbench-ui', 'BOARDLAYOUT': 'board-layout', 'TREECAMERA': 'tree-camera',
                  'DISPLAYLABELS': 'display-labels', 'HIGHLIGHTMODE': 'highlight-mode',
                  'COMPOVERVIEW': 'comp-overview', 'POPVIEWS': 'population-views',
                  'GROUPUMAP': 'group-umap', 'EMBEDDINGGATES': 'embedding-gates',
                  'SUBSETANALYSIS': 'subset-analysis', 'LAYOUTPICKER': 'layout-picker',
                  'UMAPVIEW': 'umap-view', 'MERGEFIGURE': 'merge-figure', 'MERGEANALYSIS': 'merge-analysis',
                      'LAYOUTMODEL': 'layout-model', 'LAYOUTEDITOR': 'layout-editor',
                  'MATRIXEDITOR': 'matrix-editor', 'COMPSHEET': 'comp-sheet'}
    scripts = []
    for token, name in report.ASSET_FILES.items():
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(f'/* {token} local asset */', encoding='utf-8')
        if token != 'STYLE':
            script_id = 'facs-' + script_ids.get(token, token.lower())
            script_type = ' type="text/plain"' if script_id in TEXT_SCRIPTS else ''
            scripts.append(f'<script id="{script_id}"{script_type}>@@{token}@@</script>')
    by_id = {re.search(r'id="([^"]+)"', script).group(1): script for script in scripts}
    assert set(by_id) == set(SCRIPT_SEQUENCE), 'Update fixture IDs when packed assets change'
    scripts = [by_id[identifier] for identifier in SCRIPT_SEQUENCE]
    template = (
        '<!doctype html><html><head><title>@@TITLE@@</title><style>@@STYLE@@</style></head><body>'
        '<h1>@@TITLE@@</h1><script id="facs-meta" type="application/json">@@META@@</script>'
        '<script id="facs-state" type="application/json">@@STATE@@</script>@@EVENTS@@'
        + ''.join(scripts) + '</body></html>')
    assert set(report.TOKEN_PATTERN.findall(template)) == report.TOKENS
    (root / 'template.html').write_text(template, encoding='utf-8')
    return root


@pytest.fixture
def fcs(tmp_path):
    path = tmp_path / 'known.fcs'
    observed = np.column_stack([
        np.arange(30) + 100, np.arange(30) + 10,
        np.arange(30) * 2, np.arange(30) * 3, np.arange(30),
    ])
    with path.open('wb') as handle:
        flowio.create_fcs(handle, observed.ravel().tolist(),
                          ['FSC-A', 'SSC-A', 'FL1-A', 'FL2-A', 'Time'],
                          opt_channel_names=['', '', 'marker', 'marker', ''],
                          metadata_dict={'spillover': '2,FL1-A,FL2-A,1,0.2,0.1,1',
                                         'timestep': '0.1'})
    return path


def test_pack_columns_lossless_precision_little_endian_and_offsets():
    values = np.array([
        [1.0, 0.1, -0.0, np.inf],
        [2.0, np.nextafter(1., 2.), 0., -np.inf],
        [-7.5, 1e200, -2., np.nan],
    ], dtype='>f8')
    encoded, columns = report.pack_columns(values)
    payload = gzip.decompress(base64.b64decode(encoded))
    assert [column['dtype'] for column in columns[:3]] == ['f4', 'f8', 'f4']
    offset = 0
    for index, column in enumerate(columns):
        assert column['offset'] == offset
        assert column['length'] == len(values)
        decoded = np.frombuffer(payload, dtype='<' + column['dtype'], offset=offset, count=len(values))
        np.testing.assert_array_equal(decoded, values[:, index])
        original = values[:, index].astype('<f8')
        np.testing.assert_array_equal(decoded.astype('<f8').view('<u8'), original.view('<u8'))
        offset += len(values) * np.dtype(column['dtype']).itemsize
    assert len(payload) == offset
    assert report.pack_columns(values)[0] == encoded  # deterministic gzip header


def test_default_report_round_trip_is_raw_and_readonly(fcs, assets, tmp_path):
    before = core.fingerprint(fcs)
    output = tmp_path / 'report.html'
    result = report.export_html([fcs], output, asset_dir=assets, max_events=0)
    meta, state, reader = read_report(output)
    assert core.fingerprint(fcs) == before
    assert result['sample_count'] == 1 and result['sampled_count'] == 0
    assert result['embedded_event_count'] == result['total_event_count'] == 30
    assert result['bytes'] == output.stat().st_size
    assert meta['format'] == 'facs-html-1' and meta['report_id'] and meta['created_utc']
    assert 'preprocess=True' in meta['raw_definition']
    assert meta['max_events'] == 0 and meta['seed'] == 42
    sample = meta['samples'][0]
    assert sample['id'] == core.unique_sample_id(fcs)
    assert sample['event_count'] == sample['total_count'] == 30
    assert sample['source'] == {key: before[key] for key in ('sha256', 'path', 'size')}
    assert sample['spillover'] == {'detectors': ['FL1-A', 'FL2-A'], 'matrix': [[1., .2], [.1, 1.]]}
    assert sample['channels'][2]['pns'] == 'marker'
    assert sample['labels'] == {}
    raw = core.load_sample(fcs).get_events(source='raw')
    np.testing.assert_array_equal(np.column_stack(unpack_sample(sample, reader)), raw)
    # 1.31.68: a file carrying SPILL/SPILLOVER is compensated with it unless the
    # caller explicitly asks for raw values, so the default plan is 'embedded'.
    assert state['plan']['compensation'] == 'embedded'
    assert set(state['plan']['transforms']) == {'FL1-A', 'FL2-A', 'Time'}
    assert state['plan']['transforms']['FL1-A'] == {
        'type': 'logicle', 'T': sample['channels'][2]['range'], 'W': .5, 'M': 4.5, 'A': 0}
    assert state['ui'] == {'sampleId': sample['id'], 'parent': 'root', 'selected': 'root',
                           'x': 'FSC-A', 'y': 'SSC-A', 'type': 'density', 'ranges': {}, 'theme': 'light'}
    assert any('compensation is enabled by default' in warning for warning in result['warnings'])
    assert list(reader.scripts)[-len(SCRIPT_SEQUENCE):] == SCRIPT_SEQUENCE
    for script_id in TEXT_SCRIPTS:
        assert reader.attributes[script_id]['type'] == 'text/plain'
    assert 'src=' not in output.read_text(encoding='utf-8')


@pytest.mark.parametrize('explicit_time', [None, {}, {'type': 'linear', 'scale': 2, 'offset': 3}])
def test_cli_default_plan_includes_time_but_preserves_explicit_plan(tmp_path, explicit_time):
    scatter = ['FSC-A', 'FSC-H', 'FSC-W', 'SSC-A', 'SSC-H', 'SSC-W']
    labels = scatter + ['FL1-A', 'FL2-A', 'Time']
    ranges = [262144] * len(scatter) + [65536, 131072, 4096]
    source = tmp_path / 'default_plan.fcs'
    with source.open('wb') as handle:
        flowio.create_fcs(handle, [float(i) for i in range(3 * len(labels))], labels,
                          metadata_dict={f'p{i}r': str(value) for i, value in enumerate(ranges, 1)})
    output = tmp_path / 'default_plan.html'
    args = ['html', str(source), '--out', str(output), '--max-events', '0']
    plan = None
    if explicit_time is not None:
        plan = {'compensation': 'none', 'transforms': {'FL1-A': {'type': 'asinh', 'cofactor': 20}}}
        if explicit_time:
            plan['transforms']['Time'] = explicit_time
        plan_path = tmp_path / 'explicit_plan.json'
        plan_path.write_text(json.dumps(plan), encoding='utf-8')
        args += ['--plan', str(plan_path)]
    result = subprocess.run([sys.executable, '-I', '-B', str(Path(facs.__file__).resolve()), *args],
                            capture_output=True, text=True, encoding='utf-8', cwd=tmp_path,
                            timeout=30, check=False)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)['sample_count'] == 1
    meta, state, reader = read_report(output)
    transforms = state['plan']['transforms']
    assert all(name not in transforms for name in scatter)
    if plan is None:
        assert transforms == {name: {'type': 'logicle', 'T': value, 'W': .5, 'M': 4.5, 'A': 0}
                              for name, value in zip(labels, ranges) if name not in scatter}
        assert [ch['range'] for ch in meta['samples'][0]['channels']] == ranges
        assert state['plan']['compensation'] == 'none'
    else:
        assert state['plan'] == core.load_plan(plan)
        assert json.loads(plan_path.read_text(encoding='utf-8')) == plan
    np.testing.assert_array_equal(np.column_stack(unpack_sample(meta['samples'][0], reader)),
                                  core.load_sample(source).get_events(source='raw'))


def test_fixed_seed_sorted_sampling(fcs, assets, tmp_path):
    raw = core.load_sample(fcs).get_events(source='raw')
    for run in ('one', 'two'):
        output = tmp_path / f'{run}.html'
        result = report.export_html([fcs], output, seed=7, max_events=9, asset_dir=assets)
        meta, _, reader = read_report(output)
        assert result['sampled_count'] == 1
        assert result['embedded_event_count'] == 9 and result['total_event_count'] == 30
        expected = raw[np.sort(np.random.default_rng(7).choice(30, 9, replace=False))]
        np.testing.assert_array_equal(np.column_stack(unpack_sample(meta['samples'][0], reader)), expected)
        assert any('fixed subset' in warning for warning in result['warnings'])
    _, _, one = read_report(tmp_path / 'one.html')
    _, _, two = read_report(tmp_path / 'two.html')
    assert one.scripts['events-' + core.unique_sample_id(fcs)] == two.scripts['events-' + core.unique_sample_id(fcs)]


def test_html_and_json_escape_and_single_pass_tokens(fcs, assets, tmp_path):
    attack = '</script><img src=x onerror=alert(1)>&\u2028\u2029@@APP@@'
    plan = {'samples': {fcs.name: {'group': attack}}, 'seed': 18}
    output = tmp_path / 'safe.html'
    report.export_html(fcs, output, plan, title=attack, asset_dir=assets)
    meta, state, reader = read_report(output)
    assert meta['title'] == attack and meta['samples'][0]['labels']['group'] == attack
    assert state['plan']['samples'][fcs.name]['group'] == attack
    rendered = output.read_text(encoding='utf-8')
    assert html.escape(attack, quote=True) in rendered
    assert '<img src=x' not in rendered
    for name in ('facs-meta', 'facs-state'):
        assert not any(char in reader.scripts[name] for char in '<>&\u2028\u2029')
        assert '@@APP@@' in reader.scripts[name]
    assert r'\u003c/script\u003e' in rendered
    assert list(reader.scripts).count('facs-app') == 1


def test_plan_and_explicit_compensation_preserved(fcs, assets, tmp_path):
    plan = {'compensation': 'embedded', 'seed': 61,
            'panel': {'GFP': 'FL1-A'},
            'transforms': {'GFP': {'type': 'asinh', 'cofactor': 20}},
            'gates': [{'id': 'positive', 'type': 'rectangle', 'space': 'comp',
                       'dimensions': [{'channel': 'GFP', 'min': 7}]}]}
    snapshot = json.dumps(plan, sort_keys=True)
    plan_path = tmp_path / 'plan.json'
    plan_path.write_text(json.dumps(plan), encoding='utf-8')
    before = core.fingerprint(plan_path)
    report.export_html([fcs], tmp_path / 'preserved.html', plan_path,
                       compensation='embedded', seed=12, asset_dir=assets)
    meta, state, _ = read_report(tmp_path / 'preserved.html')
    assert state['plan'] == core.load_plan(plan)
    assert meta['seed'] == 12
    assert core.fingerprint(plan_path) == before and json.dumps(plan, sort_keys=True) == snapshot
    with pytest.raises(ValueError, match='conflicts'):
        report.export_html([fcs], tmp_path / 'conflict.html', plan,
                           compensation='none', asset_dir=assets)
    assert not (tmp_path / 'conflict.html').exists()
    report.export_html([fcs], tmp_path / 'embedded.html', compensation='embedded', asset_dir=assets)
    assert read_report(tmp_path / 'embedded.html')[1]['plan']['compensation'] == 'embedded'


@pytest.mark.parametrize('transform', ['hyperlog', 'biex'])
def test_unsupported_transform_rejected_without_approximation(fcs, assets, tmp_path, transform):
    output = tmp_path / 'unsupported.html'
    with pytest.raises(ValueError, match='No approximation'):
        report.export_html([fcs], output, {'transforms': {'FL1-A': {'type': transform}}}, asset_dir=assets)
    assert not output.exists()


@pytest.mark.parametrize('plan,selection', [
    ({'panel': {'GFP': 'FL1-A'}}, ['FSC-A', 'SSC-A']),
    ({'transforms': {'FSC-A': {'type': 'linear'}}}, ['FL1-A', 'FL2-A']),
    ({'gates': [{'id': 'r', 'type': 'rectangle', 'dimensions': [{'channel': 'FSC-A'}]}]}, ['FL1-A', 'FL2-A']),
    ({'statistics': [{'channel': 'FSC-A'}]}, ['FL1-A', 'FL2-A']),
    ({'plots': [{'type': 'histogram', 'x': 'FSC-A'}]}, ['FL1-A', 'FL2-A']),
    ({}, ['FSC-A', 'SSC-A']),
])
def test_channels_cannot_drop_plan_or_spillover(plan, selection, fcs, assets, tmp_path):
    with pytest.raises(ValueError, match='omits channels'):
        report.export_html([fcs], tmp_path / 'omitted.html', plan,
                           channels=selection, asset_dir=assets)
    assert not (tmp_path / 'omitted.html').exists()


def test_selected_aliases_order_and_duplicate_rejection(fcs, assets, tmp_path):
    plan = {'panel': {'GFP': 'FL1-A'}}
    report.export_html([fcs], tmp_path / 'selected.html', plan,
                       channels=['FL2-A', 'GFP'], asset_dir=assets)
    meta, state, reader = read_report(tmp_path / 'selected.html')
    assert [channel['pnn'] for channel in meta['samples'][0]['channels']] == ['FL2-A', 'FL1-A']
    raw = core.load_sample(fcs).get_events(source='raw')
    np.testing.assert_array_equal(np.column_stack(unpack_sample(meta['samples'][0], reader)), raw[:, [3, 2]])
    assert state['ui']['x'] == 'FL2-A' and state['ui']['y'] == 'FL1-A'
    with pytest.raises(ValueError, match='same physical channel'):
        report.export_html([fcs], tmp_path / 'duplicate.html', plan,
                           channels=['FL1-A', 'GFP', 'FL2-A'], asset_dir=assets)


def test_no_overwrite(fcs, assets, tmp_path):
    output = tmp_path / 'existing.html'
    output.write_bytes(b'original')
    with pytest.raises(ValueError, match='Refusing to overwrite'):
        report.export_html([fcs], output, asset_dir=assets)
    assert output.read_bytes() == b'original'


def test_partial_failure_and_all_failed_do_not_create_fake_report(fcs, assets, tmp_path):
    bad = tmp_path / 'bad.fcs'
    bad.write_bytes(b'not an FCS')
    result = report.export_html([bad, fcs], tmp_path / 'partial.html', asset_dir=assets)
    meta, _, _ = read_report(tmp_path / 'partial.html')
    assert result['sample_count'] == 1
    assert len(result['failures']) == 1 and meta['failures'] == result['failures']
    assert result['failures'][0]['file'] == str(bad.resolve())
    with pytest.raises(report.HtmlReportError, match='All FCS samples failed') as error:
        report.export_html([bad], tmp_path / 'all_failed.html', asset_dir=assets)
    assert len(error.value.failures) == 1
    assert not (tmp_path / 'all_failed.html').exists()


def test_input_sha_checked_again_after_loading(fcs, assets, tmp_path, monkeypatch):
    original = core.fingerprint
    calls = []

    def altered_fingerprint(path):
        record = original(path)
        calls.append(path)
        if len(calls) == 2:
            record['sha256'] = '0' * 64
        return record

    monkeypatch.setattr(core, 'fingerprint', altered_fingerprint)
    with pytest.raises(report.HtmlReportError) as error:
        report.export_html([fcs], tmp_path / 'changed.html', asset_dir=assets)
    assert len(calls) == 2
    assert 'changed during HTML packing' in error.value.failures[0]['error']
    assert not (tmp_path / 'changed.html').exists()


def test_missing_assets_do_not_create_placeholder_files(fcs, tmp_path):
    missing = tmp_path / 'not_installed'
    with pytest.raises(FileNotFoundError, match='assets are incomplete'):
        report.export_html([fcs], tmp_path / 'missing.html', asset_dir=missing)
    assert not missing.exists() and not (tmp_path / 'missing.html').exists()


def test_recursion_and_basename_ids(fcs, assets, tmp_path):
    folder = tmp_path / 'input'
    folder.mkdir()
    (folder / 'nested').mkdir()
    (folder / fcs.name).write_bytes(fcs.read_bytes())
    (folder / 'nested' / fcs.name).write_bytes(fcs.read_bytes())
    result = report.export_html([folder], tmp_path / 'nonrecursive.html', recursive=False, asset_dir=assets)
    assert result['sample_count'] == 1
    result = report.export_html([folder], tmp_path / 'recursive.html', asset_dir=assets)
    assert result['sample_count'] == 2
    meta, _, _ = read_report(tmp_path / 'recursive.html')
    assert len({sample['id'] for sample in meta['samples']}) == 2


def test_default_batch_does_not_union_inapplicable_transforms(fcs, assets, tmp_path):
    other = tmp_path / 'other.fcs'
    with other.open('wb') as handle:
        flowio.create_fcs(handle, [100., 10., 20., 200., 20., 40.], ['FSC-A', 'SSC-A', 'Other-A'])
    result = report.export_html([fcs, other], tmp_path / 'mixed.html', asset_dir=assets)
    assert result['sample_count'] == 1 and len(result['failures']) == 1
    _, state, _ = read_report(tmp_path / 'mixed.html')
    assert set(state['plan']['transforms']) == {'FL1-A', 'FL2-A', 'Time'}


@pytest.mark.parametrize('max_events,seed', [(-1, 42), (True, 42), (1.5, 42), (3, -1), (3, True)])
def test_invalid_sampling_options(fcs, assets, tmp_path, max_events, seed):
    with pytest.raises(ValueError):
        report.export_html([fcs], tmp_path / 'invalid.html',
                           max_events=max_events, seed=seed, asset_dir=assets)


def test_html_cli_exit_status_and_options(fcs, assets, tmp_path, monkeypatch, capsys):
    original_loader = report._load_assets
    monkeypatch.setattr(report, '_load_assets', lambda unused=None: original_loader(assets))
    bad = tmp_path / 'bad.fcs'
    bad.write_bytes(b'bad')
    code = facs.main(['html', str(fcs), str(bad), '--out', str(tmp_path / 'cli.html'),
                      '--max-events', '7', '--title', 'Offline test', '--seed', '3',
                      '--compensation', 'none', '--channels', 'FSC-A', 'FL1-A', 'FL2-A', '--no-recursive'])
    assert code == 2
    result = json.loads(capsys.readouterr().out)
    assert result['embedded_event_count'] == 7 and result['sample_count'] == 1
    meta, _, _ = read_report(tmp_path / 'cli.html')
    assert meta['title'] == 'Offline test' and meta['seed'] == 3
    code = facs.main(['html', str(bad), '--out', str(tmp_path / 'failed_cli.html')])
    captured = capsys.readouterr()
    assert code == 1 and not captured.out
    assert len(json.loads(captured.err)['failures']) == 1
    assert not (tmp_path / 'failed_cli.html').exists()
    code = facs.main(['html', str(fcs), '--out', str(tmp_path / 'success_cli.html'), '--max-events', '0'])
    assert code == 0 and json.loads(capsys.readouterr().out)['sampled_count'] == 0


def test_cli_runs_in_isolated_mode():
    cli = Path(facs.__file__).resolve()
    result = subprocess.run([sys.executable, '-I', '-B', str(cli), 'html', '--help'],
                            capture_output=True, text=True, timeout=30, check=False)
    assert result.returncode == 0, result.stderr
    assert '--max-events' in result.stdout and '--no-recursive' in result.stdout


def test_installed_assets_cli_integration(fcs, tmp_path):
    asset_root = core.ROOT / 'assets' / 'report'
    missing = [name for name in ['template.html', *report.ASSET_FILES.values()]
               if not (asset_root / name).is_file()]
    assert not missing, f'Missing installed workbench assets: {missing}'
    output = tmp_path / 'synthetic_installed_assets.html'
    result = subprocess.run([sys.executable, '-I', '-B', str(Path(facs.__file__).resolve()),
                             'html', str(fcs), '--out', str(output), '--max-events', '11',
                             '--title', 'Synthetic integration'],
                            capture_output=True, text=True, encoding='utf-8', timeout=30, check=False)
    assert result.returncode == 0, result.stderr
    summary = json.loads(result.stdout)
    assert summary['sample_count'] == 1 and summary['embedded_event_count'] == 11
    meta, _, reader = read_report(output)
    assert meta['title'] == 'Synthetic integration'
    assert list(reader.scripts)[-len(SCRIPT_SEQUENCE):] == SCRIPT_SEQUENCE
    for script_id in TEXT_SCRIPTS:
        assert reader.attributes[script_id]['type'] == 'text/plain'
    for token, filename in report.ASSET_FILES.items():
        if token == 'STYLE':
            continue
        script_id = {'UMAPVENDOR': 'facs-umap-vendor', 'UMAPWORKER': 'facs-umap-worker',
                     'NOTICES': 'facs-third-party', 'FCSPARSER': 'facs-fcs-parser',
                     'FCSIMPORT': 'facs-fcs-import', 'COMPOVERVIEW': 'facs-comp-overview',
                     'DISPLAYLABELS': 'facs-display-labels', 'HIGHLIGHTMODE': 'facs-highlight-mode',
                     'POPVIEWS': 'facs-population-views', 'MATRIXEDITOR': 'facs-matrix-editor',
                     'WORKBENCHCORE': 'facs-workbench-core', 'WORKBENCHUI': 'facs-workbench-ui', 'BOARDLAYOUT': 'facs-board-layout', 'TREECAMERA': 'facs-tree-camera',
                     'GROUPUMAP': 'facs-group-umap', 'EMBEDDINGGATES': 'facs-embedding-gates',
                     'SUBSETANALYSIS': 'facs-subset-analysis', 'LAYOUTPICKER': 'facs-layout-picker',
                     'UMAPVIEW': 'facs-umap-view',
                     'MERGEFIGURE': 'facs-merge-figure', 'MERGEANALYSIS': 'facs-merge-analysis',
                     'LAYOUTMODEL': 'facs-layout-model', 'LAYOUTEDITOR': 'facs-layout-editor',
                     'COMPSHEET': 'facs-comp-sheet'}.get(token, 'facs-' + token.lower())
        expected_asset = report._load_assets()[1][token]
        assert reader.scripts[script_id] == expected_asset
        if token == 'NOTICES':
            for license_path in (asset_root / 'vendor' / 'licenses').glob('*.LICENSE'):
                assert license_path.name in reader.scripts[script_id]
                assert license_path.read_text(encoding='utf-8-sig') in reader.scripts[script_id]
    assert all(not attrs.get('src') for attrs in reader.attributes.values())
    assert 'globalThis.FacsCore' in reader.scripts['facs-engine'] or 'root.FacsCore' in reader.scripts['facs-engine']
    for name, script in reader.scripts.items():
        assert script.strip(), f'Empty or truncated inline script: {name}'
    expected = core.load_sample(fcs).get_events(source='raw')[
        np.sort(np.random.default_rng(42).choice(30, 11, replace=False))]
    np.testing.assert_array_equal(np.column_stack(unpack_sample(meta['samples'][0], reader)), expected)
