"""Synthetic workspace tests; all runtime artifacts belong in pytest basetemp."""
from __future__ import annotations

import copy
import csv
import hashlib
import json
import subprocess
import sys
from pathlib import Path

import flowio
import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import facs
import facs_core as core
import html_report
import workspace_batch as batch


@pytest.fixture
def fcs(tmp_path):
    path = tmp_path / 'input' / 'known.fcs'
    path.parent.mkdir()
    values = np.column_stack([np.arange(30) + 100, np.arange(30) + 10, np.arange(30) * 2])
    with path.open('wb') as handle:
        flowio.create_fcs(handle, values.ravel().tolist(), ['FSC-A', 'SSC-A', 'FL1-A'])
    return path


def plan(minimum):
    return {'schema_version': 1, 'panel': {'GFP': 'FL1-A'}, 'compensation': 'none',
            'gates': [{'id': 'positive', 'type': 'rectangle', 'space': 'raw',
                       'dimensions': [{'channel': 'GFP', 'min': minimum}]}],
            'statistics': [{'gate': 'positive', 'channel': 'GFP', 'space': 'raw'}],
            'seed': 21}


@pytest.fixture
def bundle(fcs):
    source = {key: core.fingerprint(fcs)[key] for key in ('path', 'sha256')}
    return {'format': 'facs-workspace-1', 'version': 1,
            'groups': [{'id': 'low', 'name': 'Lower threshold', 'plan': plan(20)},
                       {'id': 'high', 'name': 'Higher threshold', 'plan': plan(40)}],
            'entries': [
                {'id': '../copy/a', 'sourceId': 'acquisition', 'name': 'Same display name',
                 'groupId': 'low', 'source': copy.deepcopy(source)},
                {'id': '..\\copy\\a', 'sourceId': 'acquisition', 'name': 'Same display name',
                 'groupId': 'high', 'source': copy.deepcopy(source)},
            ]}


def write_bundle(tmp_path, bundle):
    path = tmp_path / 'bundle.json'
    path.write_text(json.dumps(bundle, ensure_ascii=False), encoding='utf-8')
    return path


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def read_csv(path):
    with Path(path).open(encoding='utf-8-sig', newline='') as handle:
        return list(csv.DictReader(handle))


def test_each_entry_uses_its_group_plan_and_safe_output(fcs, bundle, tmp_path, monkeypatch):
    before = core.fingerprint(fcs)
    bundle_path = write_bundle(tmp_path, bundle)
    original_bundle = core.fingerprint(bundle_path)
    untouched = copy.deepcopy(bundle)
    analyze = core.analyze_sample
    calls = []

    def analyze_one(path, active_plan, out_dir):
        calls.append((path, copy.deepcopy(active_plan), Path(out_dir)))
        return analyze(path, active_plan, out_dir)

    monkeypatch.setattr(core, 'analyze_sample', analyze_one)
    # A workspace must never execute a group over a directory through run_batch.
    monkeypatch.setattr(core, 'run_batch', lambda *args: pytest.fail('run_batch must not be used'))
    output = tmp_path / 'run'
    result = batch.analyze_workspace(bundle_path, output)
    assert result['requested_count'] == result['success_count'] == 2
    assert result['failure_count'] == 0 and result['failures'] == []
    assert len(calls) == 2
    assert [p['gates'][0]['dimensions'][0]['min'] for _, p, _ in calls] == [20, 40]
    assert len({directory for _, _, directory in calls}) == 2
    assert all(directory.parent == output / 'samples' for _, _, directory in calls)
    assert all(directory.name.startswith('entry_') for _, _, directory in calls)
    rows = read_csv(result['summary'])
    positives = [row for row in rows if row['gate'] == 'positive']
    assert [(row['group_id'], int(row['count'])) for row in positives] == [('low', 20), ('high', 10)]
    assert all(int(row['parent_count']) == 30 for row in rows)
    assert all(row['name'] == 'Same display name' and row['source_id'] == 'acquisition' for row in rows)
    assert {row['group'] for row in positives} == {'Lower threshold', 'Higher threshold'}
    assert [row['entry_id'] for row in positives] == [entry['id'] for entry in bundle['entries']]
    stats = read_csv(result['statistics'])
    assert [int(row['n']) for row in stats] == [20, 10]
    assert [float(row['median']) for row in stats] == [39, 49]
    assert all(row['space'] == 'raw' for row in stats)
    assert read_json(output / 'failures.json') == []
    manifest = read_json(result['manifest'])
    assert manifest['requested_count'] == 2 and manifest['success_count'] == 2 and manifest['failure_count'] == 0
    assert manifest['all_events_for_statistics'] is True
    assert manifest['versions']['skill'] == core.VERSION
    assert manifest['workspace_version'] == 1
    assert manifest['group_tests_performed'] is False
    assert 'same biological sample' in manifest['group_note']
    assert 'not independent biological replicates' in manifest['group_note']
    assert manifest['duplicate_entries'] == [{'source_sha256': before['sha256'],
                                              'entry_ids': [entry['id'] for entry in bundle['entries']]}]
    assert len(set(manifest['plan_sha256'].values())) == 2
    assert manifest['workspace_sha256'] == core.fingerprint(output / 'workspace.json')['sha256']
    saved = read_json(result['workspace'])
    assert saved['format'] == bundle['format']
    for group in saved['groups']:
        canonical = json.dumps(group['plan'], sort_keys=True, ensure_ascii=False, allow_nan=False,
                               separators=(',', ':')).encode('utf-8')
        assert manifest['plan_sha256'][group['id']] == hashlib.sha256(canonical).hexdigest()
    for item in manifest['inputs']:
        assert item['before'] == item['after'] == before
        assert item['expected_sha256'] == before['sha256']
        assert item['status'] == 'success'
        record = read_json(output / item['sample_dir'] / 'result.json')
        assert record['event_count'] == 30
        assert record['workspace_entry']['entry_id'] == item['entry_id']
        assert record['workspace_entry']['plan_sha256'] == item['plan_sha256']
    assert core.fingerprint(fcs) == before
    assert core.fingerprint(bundle_path) == original_bundle
    assert bundle == untouched


def test_load_workspace_is_detached_and_normalizes_plan_and_hash(bundle):
    original = copy.deepcopy(bundle)
    bundle['entries'][0]['source']['sha256'] = bundle['entries'][0]['source']['sha256'].upper()
    loaded = batch.load_workspace(bundle)
    assert bundle['groups'][0]['plan'] == original['groups'][0]['plan']
    assert loaded['groups'][0]['plan'] == core.load_plan(bundle['groups'][0]['plan'])
    assert loaded['entries'][0]['source']['sha256'] == original['entries'][0]['source']['sha256']
    loaded['groups'][0]['plan']['gates'][0]['id'] = 'changed'
    assert bundle['groups'][0]['plan']['gates'][0]['id'] == 'positive'


@pytest.mark.parametrize('defect,match', [
    ('unknown_format', 'format'), ('missing_format', 'format'),
    ('schema_facade', 'format'), ('bad_version', 'version'), ('bool_version', 'version'),
    ('duplicate_group', 'Duplicate group id'), ('duplicate_entry', 'Duplicate entry id'),
    ('missing_group', 'missing group'), ('missing_sha', 'sha256'), ('invalid_sha', 'sha256'),
    ('missing_plan', 'plan object'), ('nested_bundle', 'workspace-analyze'),
    ('bad_plan', 'invalid plan'), ('unused_bad_plan', 'invalid plan'),
    ('groups_object', 'groups'), ('empty_groups', 'groups'), ('empty_entries', 'entries'),
    ('missing_source_id', 'sourceId'), ('missing_name', 'name'), ('missing_path', 'source.path'),
])
def test_invalid_bundles_rejected_before_output_or_analysis(bundle, tmp_path, monkeypatch, defect, match):
    if defect == 'unknown_format':
        bundle['format'] = 'facs-workspace-2'
    elif defect == 'missing_format':
        del bundle['format']
    elif defect == 'schema_facade':
        bundle = {'schema_version': 1, 'gates': [], 'groups': bundle['groups'], 'entries': bundle['entries']}
    elif defect == 'bad_version':
        bundle['version'] = 3
    elif defect == 'bool_version':
        bundle['version'] = True
    elif defect == 'duplicate_group':
        bundle['groups'].append(copy.deepcopy(bundle['groups'][0]))
    elif defect == 'duplicate_entry':
        bundle['entries'].append(copy.deepcopy(bundle['entries'][0]))
    elif defect == 'missing_group':
        bundle['entries'][0]['groupId'] = 'absent'
    elif defect == 'missing_sha':
        del bundle['entries'][0]['source']['sha256']
    elif defect == 'invalid_sha':
        bundle['entries'][0]['source']['sha256'] = 'no hash'
    elif defect == 'missing_plan':
        del bundle['groups'][0]['plan']
    elif defect == 'nested_bundle':
        bundle['groups'][0]['plan'] = copy.deepcopy(bundle)
    elif defect == 'bad_plan':
        bundle['groups'][1]['plan']['gates'][0]['dimensions'][0]['max'] = 1
    elif defect == 'unused_bad_plan':
        bundle['groups'].append({'id': 'unused', 'name': 'Unused', 'plan': {'schema_version': 2}})
    elif defect == 'groups_object':
        bundle['groups'] = {}
    elif defect == 'empty_groups':
        bundle['groups'] = []
    elif defect == 'empty_entries':
        bundle['entries'] = []
    elif defect == 'missing_source_id':
        del bundle['entries'][0]['sourceId']
    elif defect == 'missing_name':
        del bundle['entries'][0]['name']
    else:
        del bundle['entries'][0]['source']['path']
    monkeypatch.setattr(core, 'analyze_sample', lambda *args: pytest.fail('Invalid bundle reached event loading'))
    output = tmp_path / 'invalid'
    with pytest.raises(ValueError, match=match):
        batch.analyze_workspace(bundle, output)
    assert not output.exists()


def test_duplicate_json_keys_and_nonfinite_values_rejected(tmp_path):
    path = tmp_path / 'invalid.json'
    path.write_text('{"format":"facs-workspace-1","format":"facs-workspace-1"}', encoding='utf-8')
    with pytest.raises(ValueError, match='Duplicate JSON key'):
        batch.load_workspace(path)
    path.write_text('{"x":NaN}', encoding='utf-8')
    with pytest.raises(ValueError, match='Non-finite'):
        batch.load_workspace(path)


def test_direct_path_preferred_without_root_scan(bundle, fcs, tmp_path, monkeypatch):
    root = tmp_path / 'root'
    root.mkdir()
    (root / 'copy.fcs').write_bytes(fcs.read_bytes())
    monkeypatch.setattr(batch._SourceResolver, '_index_root', lambda self: pytest.fail('Direct source must not scan root'))
    result = batch.analyze_workspace(bundle, tmp_path / 'direct', root)
    assert result['success_count'] == 2
    assert all(item['resolution'] == 'source.path' for item in read_json(result['manifest'])['inputs'])


def test_relative_paths_are_bundle_relative_not_cwd(bundle, fcs, tmp_path, monkeypatch):
    for entry in bundle['entries']:
        entry['source']['path'] = 'input/known.fcs'
    bundle_path = write_bundle(tmp_path, bundle)
    elsewhere = tmp_path / 'elsewhere'
    elsewhere.mkdir()
    monkeypatch.chdir(elsewhere)
    result = batch.analyze_workspace(bundle_path, tmp_path / 'relative')
    assert result['success_count'] == 2
    assert all(item['file'] == str(fcs.resolve()) for item in read_json(result['manifest'])['inputs'])


def test_missing_source_relocated_by_sha_only_within_explicit_root(bundle, fcs, tmp_path):
    root = tmp_path / 'relocated'
    nested = root / 'different' / 'metadata'
    nested.mkdir(parents=True)
    relocated = nested / 'renamed.FCS'
    relocated.write_bytes(fcs.read_bytes())
    # Another identical FCS exists outside root (the original); never search it.
    for entry in bundle['entries']:
        entry['source']['path'] = str(tmp_path / 'missing' / 'old.fcs')
    result = batch.analyze_workspace(bundle, tmp_path / 'relocated-run', root)
    assert result['success_count'] == 2
    assert all(item['file'] == str(relocated.resolve()) and item['resolution'] == 'fcs_root.sha256'
               for item in read_json(result['manifest'])['inputs'])
    result = batch.analyze_workspace(bundle, tmp_path / 'no-root')
    assert result['success_count'] == 0 and result['failure_count'] == 2
    assert all(failure['error_code'] == 'source_not_found' for failure in result['failures'])


def test_same_hash_at_multiple_root_paths_is_failure(bundle, fcs, tmp_path):
    root = tmp_path / 'ambiguous-root'
    root.mkdir()
    for name in ('one.fcs', 'two.FCS'):
        (root / name).write_bytes(fcs.read_bytes())
    for entry in bundle['entries']:
        entry['source']['path'] = str(tmp_path / 'gone.fcs')
    result = batch.analyze_workspace(bundle, tmp_path / 'ambiguous', root)
    assert result['failure_count'] == 2 and result['success_count'] == 0
    assert not read_csv(result['summary']) and not read_csv(result['statistics'])
    assert all(failure['error_code'] == 'ambiguous_source' and len(failure['candidates']) == 2
               for failure in result['failures'])
    assert not (tmp_path / 'ambiguous' / 'samples').exists()


def test_existing_hash_mismatch_is_not_silently_relocated(bundle, fcs, tmp_path):
    root = tmp_path / 'good-root'
    root.mkdir()
    (root / 'matching.fcs').write_bytes(fcs.read_bytes())
    wrong = tmp_path / 'wrong.fcs'
    wrong.write_bytes(b'FCS wrong original bytes')
    bundle['entries'][0]['source']['path'] = str(wrong)
    result = batch.analyze_workspace(bundle, tmp_path / 'mismatch', root)
    assert result['success_count'] == result['failure_count'] == 1
    assert result['failures'][0]['error_code'] == 'source_sha256_mismatch'
    assert result['failures'][0]['before']['sha256'] == core.fingerprint(wrong)['sha256']
    assert result['failures'][0]['before'] == result['failures'][0]['after']
    assert all(row['group_id'] == 'high' for row in read_csv(result['summary']))


@pytest.mark.parametrize('url', ['http://example.invalid/file.fcs', 'https://example.invalid/file.fcs',
                                 'file:///C:/source.fcs'])
def test_uri_source_is_not_fetched_even_with_root(bundle, tmp_path, url, monkeypatch):
    bundle['entries'] = bundle['entries'][:1]
    bundle['entries'][0]['source']['path'] = url
    root = tmp_path / 'target'
    root.mkdir()
    monkeypatch.setattr(batch._SourceResolver, '_index_root', lambda self: pytest.fail('URI must not trigger fallback'))
    result = batch.analyze_workspace(bundle, tmp_path / 'unsupported', root)
    assert result['failure_count'] == 1
    assert result['failures'][0]['error_code'] == 'unsupported_source'


def test_root_does_not_follow_symlink_outside_target(bundle, fcs, tmp_path):
    root = tmp_path / 'bounded-root'
    root.mkdir()
    try:
        (root / 'outside.fcs').symlink_to(fcs)
        (root / 'outside-dir').symlink_to(fcs.parent, target_is_directory=True)
    except OSError:
        pytest.skip('Symlink creation is not permitted on this host')
    for entry in bundle['entries']:
        entry['source']['path'] = str(tmp_path / 'gone.fcs')
    result = batch.analyze_workspace(bundle, tmp_path / 'bounded', root)
    assert result['failure_count'] == 2
    assert all(failure['error_code'] == 'source_not_found' for failure in result['failures'])


def test_failures_isolated_between_groups_and_fingerprints_checked_on_error(bundle, fcs, tmp_path, monkeypatch):
    bundle['groups'][0]['plan']['panel']['GFP'] = 'missing-channel'
    result = batch.analyze_workspace(bundle, tmp_path / 'partial')
    assert result['success_count'] == result['failure_count'] == 1
    assert result['failures'][0]['entry_id'] == bundle['entries'][0]['id']
    assert result['failures'][0]['before'] == result['failures'][0]['after'] == core.fingerprint(fcs)
    assert all(row['group_id'] == 'high' for row in read_csv(result['statistics']))
    assert read_json(tmp_path / 'partial' / 'failures.json') == result['failures']


def test_changed_source_excluded_and_saved_result_invalidated(bundle, fcs, tmp_path, monkeypatch):
    bundle['entries'] = bundle['entries'][:1]
    before = core.fingerprint(fcs)
    fingerprint = core.fingerprint
    calls = []

    def changed(path):
        value = fingerprint(path)
        if Path(path).resolve() == fcs.resolve():
            calls.append(path)
            if len(calls) > 1:
                value['sha256'] = '0' * 64
        return value

    monkeypatch.setattr(core, 'fingerprint', changed)
    output = tmp_path / 'changed'
    result = batch.analyze_workspace(bundle, output)
    assert len(calls) == 2
    assert result['success_count'] == 0 and result['failure_count'] == 1
    failure = result['failures'][0]
    assert 'changed during workspace analysis' in failure['error']
    assert failure['before']['sha256'] == before['sha256']
    assert failure['after']['sha256'] == '0' * 64
    assert not read_csv(result['summary']) and not read_csv(result['statistics'])
    assert not (output / failure['sample_dir'] / 'result.json').exists()
    assert fingerprint(fcs) == before


def test_fingerprint_after_failed_analysis_is_always_attempted(bundle, fcs, tmp_path, monkeypatch):
    bundle['entries'] = bundle['entries'][:1]
    original = core.fingerprint
    calls = []

    def fingerprint(path):
        if Path(path).resolve() == fcs.resolve():
            calls.append(path)
        return original(path)

    def failed(*args):
        raise ValueError('synthetic event loading failure')

    monkeypatch.setattr(core, 'fingerprint', fingerprint)
    monkeypatch.setattr(core, 'analyze_sample', failed)
    result = batch.analyze_workspace(bundle, tmp_path / 'analysis-error')
    assert len(calls) == 2
    assert result['failure_count'] == 1
    assert result['failures'][0]['before'] == result['failures'][0]['after']


def test_unreadable_post_analysis_fingerprint_is_failure(bundle, fcs, tmp_path, monkeypatch):
    bundle['entries'] = bundle['entries'][:1]
    fingerprint = core.fingerprint
    calls = []

    def unavailable_after(path):
        if Path(path).resolve() == fcs.resolve():
            calls.append(path)
            if len(calls) > 1:
                raise OSError('synthetic post-read error')
        return fingerprint(path)

    monkeypatch.setattr(core, 'fingerprint', unavailable_after)
    result = batch.analyze_workspace(bundle, tmp_path / 'unverified')
    assert len(calls) == 2
    assert result['failure_count'] == 1
    assert 'Unable to verify input file after' in result['failures'][0]['error']
    assert result['failures'][0]['after'] is None
    assert not read_csv(result['summary'])
    assert not (tmp_path / 'unverified' / result['failures'][0]['sample_dir'] / 'result.json').exists()


def test_root_uses_hash_not_first_matching_basename(bundle, fcs, tmp_path):
    root = tmp_path / 'hash-root'
    for folder in ('first', 'second'):
        (root / folder).mkdir(parents=True)
    (root / 'first' / 'known.fcs').write_bytes(b'FCS unrelated bytes')
    correct = root / 'second' / 'known.fcs'
    correct.write_bytes(fcs.read_bytes())
    for entry in bundle['entries']:
        entry['source']['path'] = str(tmp_path / 'old' / 'known.fcs')
    result = batch.analyze_workspace(bundle, tmp_path / 'hash-root-run', root)
    assert result['success_count'] == 2
    assert all(item['file'] == str(correct.resolve()) for item in read_json(result['manifest'])['inputs'])


def test_matching_hash_does_not_accept_invalid_fcs_content(bundle, tmp_path):
    invalid = tmp_path / 'bad.fcs'
    invalid.write_bytes(b'not an FCS stream')
    bundle['entries'] = bundle['entries'][:1]
    bundle['entries'][0]['source'] = {key: core.fingerprint(invalid)[key] for key in ('path', 'sha256')}
    result = batch.analyze_workspace(bundle, tmp_path / 'corrupt')
    assert result['failure_count'] == 1
    assert 'not an FCS stream' in result['failures'][0]['error']
    assert result['failures'][0]['before'] == result['failures'][0]['after']


def test_no_overwrite_existing_or_non_directory_output(bundle, tmp_path):
    existing = tmp_path / 'existing'
    existing.mkdir()
    marker = existing / 'marker.txt'
    marker.write_bytes(b'preserve')
    with pytest.raises(ValueError, match='empty'):
        batch.analyze_workspace(bundle, existing)
    with pytest.raises(ValueError, match='empty'):
        batch.analyze_workspace(bundle, marker)
    assert marker.read_bytes() == b'preserve'
    assert list(existing.iterdir()) == [marker]
    empty = tmp_path / 'empty'
    empty.mkdir()
    assert batch.analyze_workspace(bundle, empty)['success_count'] == 2


def test_invalid_root_rejected_without_creating_output(bundle, tmp_path):
    with pytest.raises(ValueError, match='existing directory'):
        batch.analyze_workspace(bundle, tmp_path / 'invalid-root-out', tmp_path / 'absent-root')
    assert not (tmp_path / 'invalid-root-out').exists()


@pytest.mark.parametrize('use_path', [False, True])
def test_bundle_not_accepted_as_single_plan_by_html(bundle, tmp_path, use_path):
    value = write_bundle(tmp_path, bundle) if use_path else bundle
    with pytest.raises(ValueError, match='workspace-analyze'):
        html_report.export_html([], tmp_path / 'bad.html', value)
    assert not (tmp_path / 'bad.html').exists()


@pytest.mark.parametrize('format_value', ['facs-workspace-1', 'facs-workspace-99'])
def test_unknown_workspace_format_cannot_be_schema_one_facade(tmp_path, format_value):
    value = {'schema_version': 1, 'format': format_value, 'gates': []}
    with pytest.raises(ValueError, match='workspace-analyze'):
        batch.load_single_plan(value)


def test_cli_status_success_partial_all_failed_and_command_error(bundle, tmp_path, capsys):
    path = write_bundle(tmp_path, bundle)
    code = facs.main(['workspace-analyze', '--workspace', str(path), '--out', str(tmp_path / 'cli-ok')])
    captured = capsys.readouterr()
    assert code == 0 and not captured.err
    assert json.loads(captured.out)['success_count'] == 2
    bundle['entries'][0]['source']['path'] = str(tmp_path / 'missing.fcs')
    write_bundle(tmp_path, bundle)
    code = facs.main(['workspace-analyze', '--workspace', str(path), '--out', str(tmp_path / 'cli-partial')])
    captured = capsys.readouterr()
    assert code == 2 and json.loads(captured.out)['failure_count'] == 1
    bundle['entries'][1]['source']['path'] = str(tmp_path / 'also-missing.fcs')
    write_bundle(tmp_path, bundle)
    code = facs.main(['workspace-analyze', '--workspace', str(path), '--out', str(tmp_path / 'cli-all-failed')])
    captured = capsys.readouterr()
    assert code == 2 and json.loads(captured.out)['failure_count'] == 2
    manifest = read_json(tmp_path / 'cli-all-failed' / 'manifest.json')
    assert manifest['success_count'] == 0 and 'all entries failed' in manifest['exit_codes']['2']
    bundle['format'] = 'not-a-workspace'
    write_bundle(tmp_path, bundle)
    code = facs.main(['workspace-analyze', '--workspace', str(path), '--out', str(tmp_path / 'cli-invalid')])
    captured = capsys.readouterr()
    assert code == 1 and not captured.out and 'format' in json.loads(captured.err)['error']
    assert not (tmp_path / 'cli-invalid').exists()


def test_cli_fcs_root_option(bundle, fcs, tmp_path, capsys):
    root = tmp_path / 'cli-relocated'
    root.mkdir()
    (root / 'renamed.fcs').write_bytes(fcs.read_bytes())
    for entry in bundle['entries']:
        entry['source']['path'] = str(tmp_path / 'missing.fcs')
    path = write_bundle(tmp_path, bundle)
    assert facs.main(['workspace-analyze', '--workspace', str(path), '--fcs-root', str(root),
                      '--out', str(tmp_path / 'cli-root-run')]) == 0
    assert json.loads(capsys.readouterr().out)['success_count'] == 2


def test_analyze_cli_rejects_bundle_with_actionable_error(bundle, fcs, tmp_path, capsys):
    path = write_bundle(tmp_path, bundle)
    assert facs.main(['analyze', str(fcs), '--plan', str(path), '--out', str(tmp_path / 'wrong-cli')]) == 1
    captured = capsys.readouterr()
    assert not captured.out and 'workspace-analyze' in json.loads(captured.err)['error']
    assert not (tmp_path / 'wrong-cli').exists()


def test_cli_isolated_mode_help_and_real_group_execution(bundle, tmp_path):
    cli = str(Path(facs.__file__).resolve())
    help_result = subprocess.run([sys.executable, '-I', '-B', cli, 'workspace-analyze', '--help'],
                                 capture_output=True, text=True, timeout=30, check=False)
    assert help_result.returncode == 0, help_result.stderr
    assert '--workspace' in help_result.stdout and '--fcs-root' in help_result.stdout
    assert 'including all failed' in help_result.stdout
    path = write_bundle(tmp_path, bundle)
    result = subprocess.run([sys.executable, '-I', '-B', cli, 'workspace-analyze', '--workspace', str(path),
                             '--out', str(tmp_path / 'isolated-run')], capture_output=True,
                            text=True, encoding='utf-8', timeout=30, check=False)
    assert result.returncode == 0, result.stderr
    summary = json.loads(result.stdout)
    assert summary['success_count'] == 2
    rows = [row for row in read_csv(summary['summary']) if row['gate'] == 'positive']
    assert [int(row['count']) for row in rows] == [20, 10]


def test_v2_analyzes_each_effective_plan_and_records_its_hash(bundle, tmp_path):
    bundle['version'] = 2
    bundle['groups'][0]['gatesApplyToAll'] = False
    bundle['groups'][1]['gatesApplyToAll'] = True
    bundle['entries'][0]['plan'] = plan(30)
    fallback = copy.deepcopy(bundle['entries'][0])
    fallback.update(id='fallback', plan=copy.deepcopy(bundle['groups'][0]['plan']))
    bundle['entries'].append(fallback)
    path = write_bundle(tmp_path, bundle)
    code = facs.main(['workspace-analyze', '--workspace', str(path), '--out', str(tmp_path / 'v2-arrays')])
    assert code == 0
    output = tmp_path / 'v2-arrays'
    positives = [row for row in read_csv(output / 'summary.csv') if row['gate'] == 'positive']
    assert [int(row['count']) for row in positives] == [15, 10, 20]
    manifest = read_json(output / 'manifest.json')
    assert manifest['workspace_version'] == 2
    for item, entry in zip(manifest['inputs'], batch.load_workspace(bundle)['entries']):
        effective = entry.get('plan', core.load_plan(bundle['groups'][1]['plan']))
        assert item['plan_sha256'] == batch.plan_sha256(effective)
        assert manifest['entry_plan_sha256'][entry['id']] == item['plan_sha256']
        assert read_json(output / item['sample_dir'] / 'result.json')['workspace_entry']['plan_sha256'] == item['plan_sha256']

    del bundle['entries'][0]['plan']
    with pytest.raises(ValueError, match='entry.plan'):
        batch.load_workspace(bundle)


def test_v2_restricts_embedded_compensation_for_browser_channels(tmp_path):
    path = tmp_path / 'spill.fcs'
    with path.open('wb') as handle:
        flowio.create_fcs(handle, [10, 5, 30, 5], ['X-A', 'Y-A'],
                          metadata_dict={'spillover': '2,X-A,Y-A,1,0.1,0.5,1'})
    scientific_plan = {'compensation': 'embedded',
                       'gates': [{'id': 'high', 'type': 'rectangle', 'space': 'comp',
                                  'dimensions': [{'channel': 'X-A', 'min': 9}]}]}
    original = core.analyze_sample(path, scientific_plan)
    assert original['gates'][1]['count'] == 1
    source = {**core.fingerprint(path), 'representation': {
        'version': 1, 'preprocessing': 'flowkit-preprocess-v1', 'scope': 'subset',
        'channels': ['X-A'], 'event_count': 1, 'total_count': 2, 'seed': 7,
    }}
    bundle = {'format': batch.FORMAT, 'version': 2,
              'groups': [{'id': 'g', 'name': 'group', 'gatesApplyToAll': True, 'plan': scientific_plan}],
              'entries': [{'id': 'e', 'sourceId': 'physical', 'groupId': 'g', 'name': 'reduced', 'source': source}]}
    output = tmp_path / 'v2-spill'
    result = batch.analyze_workspace(bundle, output)
    assert result['success_count'] == 1, result['failures']
    manifest = read_json(result['manifest'])
    item = manifest['inputs'][0]
    assert item['plan_sha256'] == batch.plan_sha256(item['execution_plan'])
    assert item['bundle_plan_sha256'] != item['plan_sha256']
    assert item['execution_plan']['compensation'] == {'detectors': ['X-A'], 'matrix': [[1.0]]}
    assert any('sampled/subset' in note for note in item['representation_notes'])
    assert any('additional channels' in note for note in item['representation_notes'])
    record = read_json(output / item['sample_dir'] / 'result.json')
    assert record['gates'][1]['count'] == 2
    assert record['event_count'] == 2


def test_workspace_asset_placeholder_is_required_and_rendered(tmp_path, monkeypatch):
    assets = tmp_path / 'assets'
    assets.mkdir()
    template = '<html>@@TITLE@@@@META@@@@STATE@@@@EVENTS@@' + ''.join(
        f'<script id="{key}">@@{key}@@</script>' for key in html_report.ASSET_FILES) + '</html>'
    (assets / 'template.html').write_text(template, encoding='utf-8')
    for key, filename in html_report.ASSET_FILES.items():
        target = assets / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(f'/* {key} code */', encoding='utf-8')
    loaded_template, loaded = html_report._load_assets(assets)
    assert loaded_template == template
    assert html_report.ASSET_FILES['WORKSPACE'] == 'workspace.js'
    assert loaded['WORKSPACE'] == '/* WORKSPACE code */'
    (assets / 'template.html').write_text(template.replace('@@WORKSPACE@@', ''), encoding='utf-8')
    with pytest.raises(ValueError, match='WORKSPACE'):
        html_report._load_assets(assets)
