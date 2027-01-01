"""Full-event recalculation of exported facs-workspace-1 bundles.

API: load_workspace(path_or_dict), analyze_workspace(workspace, out_dir,
fcs_root=None). Each entry is analyzed once using its effective schema-1 plan
from the group or the entry, even when entries share an original FCS file.
Relative source paths are relative to the bundle file, never a directory search.
A missing path may be relocated only inside an explicitly supplied fcs_root;
multiple paths with the expected SHA256 are an error, not a tie to break.

CLI exit codes follow run_batch: 0 = every entry succeeded, 2 = one or more
entry failures (including all failed), 1 = command/bundle/output error. Failed
entries never contribute rows to the aggregate CSVs. Logical sample copies are
not independent biological replicates; this module performs no group tests.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import facs_core as core


FORMAT = 'facs-workspace-1'
VERSION = 2
IDENTITY_FIELDS = ['group_id', 'group', 'name', 'entry_id', 'source_id',
                   'sample_id', 'file', 'replicate']
SUMMARY_FIELDS = IDENTITY_FIELDS + [
    'gate', 'parent', 'count', 'parent_count', 'percent_parent', 'percent_total',
]
STATISTICS_FIELDS = IDENTITY_FIELDS + [
    'gate', 'channel', 'pnn', 'space', 'denominator', 'percent_reference',
    'n', 'n_finite', 'n_nonfinite', 'mean', 'median', 'std', 'q01', 'q05',
    'q25', 'q75', 'q95', 'q99', 'min', 'max', 'geometric_mean',
]
DUPLICATE_NOTE = (
    'Duplicate entries reference the same biological sample; logical copies are '
    'not independent biological replicates. Events are not biological replicates. '
    'No group comparisons or statistical tests are performed.'
)


def _reject_constant(value):
    raise ValueError(f'Non-finite JSON constant is unsupported: {value}')


def _json_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'Duplicate JSON key: {key}')
        result[key] = value
    return result


def _read_json(value):
    if isinstance(value, (str, Path)):
        return json.loads(Path(value).read_text(encoding='utf-8-sig'),
                          parse_constant=_reject_constant, object_pairs_hook=_json_object)
    # Copy input objects; core.load_plan fills in defaults and must not mutate
    # the caller's bundle or share mutable plans between logical entries.
    return json.loads(json.dumps(value, allow_nan=False), object_pairs_hook=_json_object)


def load_single_plan(plan=None):
    """Load a core plan while refusing workspace-shaped schema-1 facades.

    core.load_plan intentionally accepts additional plan metadata. Callers that
    accept --plan must guard bundles first, otherwise a bundle without gates
    could silently become an empty/default plan for every input file.
    """
    value = _read_json(plan) if plan is not None else None
    if isinstance(value, dict) and any(key in value for key in ('format', 'groups', 'entries', 'workspace', 'version')):
        raise ValueError('Workspace/unsupported format cannot be used as a single --plan; '
                         'use workspace-analyze --workspace <bundle.json> --out <new empty dir>')
    return core.load_plan(value)


def _text(value, field):
    if not isinstance(value, str) or not value.strip() or '\x00' in value:
        raise ValueError(f'{field} must be nonempty text without NUL characters')
    return value


def load_workspace(workspace):
    """Validate every group plan and entry before touching any event data.

    Returns a detached, normalized bundle. Unknown formats/versions, duplicate
    group/entry IDs, missing groups, missing plans and missing/invalid SHA256
    values are command errors. sourceId may repeat: it identifies a source,
    whereas id identifies one logical entry.
    """
    value = _read_json(workspace)
    if not isinstance(value, dict) or value.get('format') != FORMAT:
        raise ValueError(f'Workspace format must be {FORMAT!r}; a schema-1 plan is not a workspace')
    if type(value.get('version')) is not int or value['version'] not in (1, VERSION):
        raise ValueError('Only workspace versions 1 and 2 are supported')
    v2 = value['version'] == VERSION
    for field in ('groups', 'entries'):
        if not isinstance(value.get(field), list) or not value[field]:
            raise ValueError(f'Workspace {field} must be a nonempty list')
    groups, entries, group_modes, entry_ids = [], [], {}, set()
    for group in value['groups']:
        if not isinstance(group, dict):
            raise ValueError('Each workspace group must be an object')
        identifier = _text(group.get('id'), 'Group id')
        if identifier in group_modes:
            raise ValueError(f'Duplicate group id: {identifier}')
        if ((v2 and type(group.get('gatesApplyToAll')) is not bool)
                or (not v2 and 'gatesApplyToAll' in group)):
            raise ValueError(f'Group {identifier}: gatesApplyToAll requires a workspace version=2 boolean')
        if 'scopes' in group:
            scopes = group['scopes']
            if (not v2 or group['gatesApplyToAll'] or not isinstance(scopes, dict)
                    or type(scopes.get('gates')) is not bool or type(scopes.get('compensation')) is not bool
                    or scopes['gates'] == scopes['compensation']):
                raise ValueError(f'Group {identifier}: invalid mixed workspace scopes')
        group_modes[identifier] = group.get('gatesApplyToAll', True)
        name = _text(group.get('name'), f'Group {identifier} name')
        if not isinstance(group.get('plan'), dict):
            raise ValueError(f'Group {identifier} needs a schema-1 plan object')
        try:
            plan = load_single_plan(group['plan'])
        except Exception as exc:
            raise ValueError(f'Group {identifier}: invalid plan: {exc}') from exc
        groups.append({**group, 'id': identifier, 'name': name, 'plan': plan})
    for entry in value['entries']:
        if not isinstance(entry, dict):
            raise ValueError('Each workspace entry must be an object')
        identifier = _text(entry.get('id'), 'Entry id')
        if identifier in entry_ids:
            raise ValueError(f'Duplicate entry id: {identifier}')
        entry_ids.add(identifier)
        name = _text(entry.get('name'), f'Entry {identifier} name')
        source_id = _text(entry.get('sourceId'), f'Entry {identifier} sourceId')
        group_id = _text(entry.get('groupId'), f'Entry {identifier} groupId')
        if group_id not in group_modes:
            raise ValueError(f'Entry {identifier}: missing group {group_id!r}')
        if ('plan' in entry) != (v2 and not group_modes[group_id]):
            raise ValueError(f'Entry {identifier}: entry.plan must be present only in per-entry mode')
        if 'plan' in entry:
            if not isinstance(entry['plan'], dict):
                raise ValueError(f'Entry {identifier} needs a schema-1 plan object')
            try:
                entry['plan'] = load_single_plan(entry['plan'])
            except Exception as exc:
                raise ValueError(f'Entry {identifier}: invalid plan: {exc}') from exc
        source = entry.get('source')
        if not isinstance(source, dict):
            raise ValueError(f'Entry {identifier}: source must be an object')
        path = source.get('path', '')
        if not isinstance(path, str) or '\x00' in path:
            raise ValueError(f'Entry {identifier}: source.path must be local path text or empty for browser imports')
        # Pathless browser provenance must still identify the original file.
        # Legacy records with a accidentally deleted path remain invalid.
        if 'path' not in source and not isinstance(source.get('name'), str):
            raise ValueError(f'Entry {identifier}: source.path may be omitted only with browser source.name provenance')
        if source.get('name') is not None:
            _text(source['name'], f'Entry {identifier} source.name')
        if source.get('size') is not None and (type(source['size']) is not int or source['size'] < 0):
            raise ValueError(f'Entry {identifier}: source.size must be a nonnegative integer')
        sha = source.get('sha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-fA-F]{64}', sha) is None:
            raise ValueError(f'Entry {identifier}: source.sha256 must be a 64-digit SHA256')
        entries.append({**entry, 'id': identifier, 'name': name, 'sourceId': source_id,
                        'groupId': group_id, 'source': {**source, 'path': path, 'sha256': sha.lower()}})
    return {**value, 'groups': groups, 'entries': entries}


def plan_sha256(plan):
    """SHA256 of normalized plan JSON (sorted keys, compact, UTF-8)."""
    payload = json.dumps(plan, sort_keys=True, ensure_ascii=False, allow_nan=False,
                         separators=(',', ':')).encode('utf-8')
    return hashlib.sha256(payload).hexdigest()


def _execution_plan(path, source, plan):
    """Keep the browser's reduced SPILL semantics when recomputing full events."""
    representation = source.get('representation')
    if not isinstance(representation, dict):
        return plan, ['Browser representation is unavailable; original events/columns are used and browser equivalence was not verified.']
    notes = []
    if representation.get('scope') != 'all':
        notes.append('The original full event set is used, not the browser sampled/subset event set.')
    if representation.get('version') != 1 or representation.get('preprocessing') != 'flowkit-preprocess-v1':
        notes.append('The browser preprocessing representation is not recognized; equivalence was not verified.')
    saved_channels = representation.get('channels')
    if (not isinstance(saved_channels, list) or not saved_channels
            or any(not isinstance(ch, str) or not ch for ch in saved_channels)
            or len(saved_channels) != len(set(saved_channels))):
        if plan['compensation'] == 'embedded':
            raise ValueError('Cannot verify embedded compensation: invalid saved representation channels')
        notes.append('Browser channel representation is invalid; original columns are used.')
        return plan, notes
    metadata = core.inspect_fcs(path)
    actual_channels = [ch['pnn'] for ch in metadata['channels']]
    saved = set(saved_channels)
    if not saved.issubset(actual_channels):
        raise ValueError('Browser representation references channels absent from original FCS')
    if representation.get('total_count') != metadata['event_count']:
        raise ValueError('Browser representation total count disagrees with original FCS')
    if saved == set(actual_channels):
        return plan, notes
    notes.append('The original file has additional channels; default statistics may include channels not shown in the browser.')
    # A PnS alias that was unique in the retained panel can become ambiguous
    # or pick an excluded exact PnN on the original file. Refuse changed meaning.
    retained = [ch for ch in metadata['channels'] if ch['pnn'] in saved]
    projected = SimpleNamespace(pnn_labels=[ch['pnn'] for ch in retained], pns_labels=[ch['pns'] for ch in retained])
    original = SimpleNamespace(pnn_labels=actual_channels, pns_labels=[ch['pns'] for ch in metadata['channels']])
    labels = set(plan['panel']) | set(plan['transforms'])
    labels.update(dim['channel'] for gate in plan['gates'] if gate['type'] != 'boolean' for dim in gate['dimensions'])
    labels.update(spec['channel'] for spec in plan['statistics'])
    labels.update(plot[axis] for plot in plan['plots'] for axis in ('x', 'y') if plot.get(axis))
    for label in sorted(labels):
        browser_pnn = projected.pnn_labels[core.resolve_channel(projected, label, plan)]
        if actual_channels[core.resolve_channel(original, label, plan)] != browser_pnn:
            raise ValueError(f'Channel {label!r} resolves to a different detector in the original FCS')
    if isinstance(plan['compensation'], dict) and not set(plan['compensation']['detectors']).issubset(saved):
        raise ValueError('Custom compensation references a detector outside the browser channel representation')
    if plan['compensation'] != 'embedded':
        return plan, notes
    # Use the same principal submatrix as the browser importer, not the
    # full embedded matrix (which would change compensation/gate results).
    spill = metadata['embedded_spillover']
    if not spill:
        raise ValueError('Embedded compensation requested but no original SPILL/SPILLOVER exists')
    parts = [part.strip() for part in spill.split(',')]
    n = int(parts[0])
    detectors = parts[1:n + 1]
    if n <= 0 or len(parts) != 1 + n + n * n or len(set(detectors)) != n or not set(detectors).issubset(actual_channels):
        raise ValueError('Invalid original embedded SPILL/SPILLOVER detector labels or dimensions')
    keep = [i for i, detector in enumerate(detectors) if detector in saved]
    if not keep:
        raise ValueError('Browser representation retains none of the embedded SPILL detectors')
    if len(keep) == n:
        return plan, notes
    reduced = {'detectors': [detectors[i] for i in keep],
               'matrix': [[float(parts[1 + n + i * n + j]) for j in keep] for i in keep]}
    notes.append('Embedded SPILL was restricted to retained browser detectors; excluded spill cannot be removed.')
    return core.load_plan({**plan, 'compensation': reduced}), notes


def entry_directory_id(entry_id):
    """Filesystem-safe ID independent of display names, source paths and groups."""
    return 'entry_' + hashlib.sha256(entry_id.encode('utf-8')).hexdigest()


class SourceResolutionError(ValueError):
    def __init__(self, code, message, **details):
        super().__init__(message)
        self.code = code
        self.details = details


class _SourceResolver:
    def __init__(self, base_dir, fcs_root):
        self.base_dir = base_dir
        self.root = Path(fcs_root).expanduser().resolve() if fcs_root is not None else None
        if self.root is not None and not self.root.is_dir():
            raise ValueError('--fcs-root must be an existing directory')
        self._by_sha = None

    def _index_root(self):
        # Enumerate path metadata and hash only FCS candidates, without loading
        # any events. Never follow directory symlinks or files outside root.
        by_sha = defaultdict(list)
        def scan_error(error):
            raise error
        for directory, folders, files in os.walk(self.root, followlinks=False, onerror=scan_error):
            # Check resolved bounds as well: Windows junctions may not be
            # reported as symlinks, yet must not expand a target-root search.
            folders[:] = sorted(name for name in folders
                                if not (Path(directory) / name).is_symlink()
                                and not (getattr(Path(directory) / name, 'is_junction', lambda: False)())
                                and (Path(directory) / name).resolve().is_relative_to(self.root))
            for name in sorted(files):
                candidate = Path(directory) / name
                if candidate.suffix.lower() != '.fcs':
                    continue
                resolved = candidate.resolve()
                if not resolved.is_relative_to(self.root) or not resolved.is_file():
                    continue
                before = core.fingerprint(resolved)
                # Distinct metadata paths with identical bytes remain ambiguous.
                by_sha[before['sha256']].append(candidate)
        self._by_sha = by_sha

    def resolve(self, source):
        text, expected = source['path'], source['sha256']
        # A drive prefix is local; any other URI scheme is unsupported. In
        # particular, never pass HTTP URLs into pathlib or a network fetcher.
        scheme = re.match(r'^([a-zA-Z][a-zA-Z0-9+.-]*):', text)
        if scheme and not re.match(r'^[a-zA-Z]:[\\/]', text):
            raise SourceResolutionError('unsupported_source', 'Only local FCS paths are supported; HTTP/URI sources are not fetched')
        path = Path(text).expanduser() if text.strip() else None
        if path is not None and not path.is_absolute():
            path = self.base_dir / path
        if path is not None and path.exists():
            if path.suffix.lower() != '.fcs' or not path.is_file():
                raise SourceResolutionError('invalid_source', f'Expected a local FCS file: {path}')
            path = path.resolve()
            before = core.fingerprint(path)
            if before['sha256'] != expected:
                raise SourceResolutionError('source_sha256_mismatch', 'Source SHA256 does not match workspace; existing paths are not silently replaced',
                                            before=before, expected_sha256=expected)
            return path, before, 'source.path'
        if self.root is None:
            raise SourceResolutionError('source_not_found', 'Source path is missing; provide --fcs-root to search an explicit target directory')
        if self._by_sha is None:
            self._index_root()
        matches = self._by_sha.get(expected, [])
        if len(matches) > 1:
            raise SourceResolutionError('ambiguous_source', 'Multiple FCS paths in --fcs-root match the expected SHA256; no path was selected',
                                        candidates=[str(path) for path in matches])
        if not matches:
            raise SourceResolutionError('source_not_found', 'No FCS in --fcs-root matches the expected SHA256')
        path = matches[0].resolve()
        before = core.fingerprint(path)
        if before['sha256'] != expected:
            raise SourceResolutionError('source_sha256_mismatch', 'Relocated FCS changed after root lookup', before=before)
        return path, before, 'fcs_root.sha256'


def analyze_workspace(workspace, out_dir, fcs_root=None):
    """Analyze each logical entry on all original events; return run_batch counts.

    Bundle/plan validation and output checks are command errors. Source lookup,
    hashing, analysis and source-integrity failures are isolated per entry. Both
    partial and all-entry failure runs retain their manifest and return failure
    counts (CLI status 2). A preexisting nonempty output is never overwritten.
    """
    bundle = load_workspace(workspace)
    workspace_path = Path(workspace).expanduser().resolve() if isinstance(workspace, (str, Path)) else None
    resolver = _SourceResolver(workspace_path.parent if workspace_path else Path.cwd(), fcs_root)
    requested_out = Path(out_dir).expanduser()
    if requested_out.is_symlink() or (requested_out.exists() and
                                     (not requested_out.is_dir() or any(requested_out.iterdir()))):
        raise ValueError('Output directory must be empty; choose a new run directory')
    out = requested_out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    core.write_json(out / 'workspace.json', bundle)
    start = datetime.now(timezone.utc).isoformat()
    groups = {group['id']: group for group in bundle['groups']}
    hashes = {identifier: plan_sha256(group['plan']) for identifier, group in groups.items()}
    summary, statistics, failures, records, inputs = [], [], [], [], []
    for entry in bundle['entries']:
        group = groups[entry['groupId']]
        plan = entry.get('plan', group['plan'])
        plan_hash = plan_sha256(plan)
        identity = {'group_id': group['id'], 'group': group['name'], 'name': entry['name'],
                    'entry_id': entry['id'], 'source_id': entry['sourceId']}
        relative_dir = Path('samples') / entry_directory_id(entry['id'])
        provenance = {**identity, 'source': entry['source'], 'expected_sha256': entry['source']['sha256'],
                      'plan_sha256': plan_hash, 'bundle_plan_sha256': plan_hash, 'sample_dir': relative_dir.as_posix(),
                      'before': None, 'after': None, 'status': 'failed'}
        path, before, after, record, error = None, None, None, None, None
        try:
            path, before, method = resolver.resolve(entry['source'])
            provenance.update(file=str(path), before=before, resolution=method)
            plan, notes = _execution_plan(path, entry['source'], plan)
            plan_hash = plan_sha256(plan)
            provenance.update(plan_sha256=plan_hash, representation_notes=notes)
            if plan_hash != provenance['bundle_plan_sha256']:
                provenance['execution_plan'] = plan
            record = core.analyze_sample(path, plan, out / relative_dir)
        except Exception as exc:
            error = exc
            if isinstance(exc, SourceResolutionError) and exc.details.get('before') is not None:
                before = exc.details['before']
                path = Path(before['path'])
                provenance.update(file=str(path), before=before)
        finally:
            # Recheck even when analysis raises: a read/parse failure must not
            # hide changed source bytes, size or timestamps.
            if before is not None:
                try:
                    after = core.fingerprint(path)
                    provenance['after'] = after
                    if before != after:
                        error = RuntimeError('Input file changed during workspace analysis (SHA256/size/mtime mismatch)'
                                             + (f'; analysis error: {error}' if error else ''))
                except Exception as exc:
                    error = RuntimeError(f'Unable to verify input file after workspace analysis: {exc}'
                                         + (f'; analysis error: {error}' if error else ''))
        if error is not None:
            failure = {**identity, 'file': str(path) if path else entry['source']['path'],
                       'expected_sha256': entry['source']['sha256'],
                       'plan_sha256': plan_hash, 'bundle_plan_sha256': provenance['bundle_plan_sha256'],
                       'sample_dir': relative_dir.as_posix(),
                       'error_type': type(error).__name__, 'error': str(error)}
            if isinstance(error, SourceResolutionError):
                failure.update(error_code=error.code, **error.details)
                if error.details.get('before') is not None:
                    provenance['before'] = error.details['before']
            failure.update(before=provenance['before'], after=after)
            failures.append(failure)
            provenance['error'] = str(error)
            # analyze_sample may have saved a result before a failed integrity
            # check. Do not leave that file looking like an accepted result.
            (out / relative_dir / 'result.json').unlink(missing_ok=True)
        else:
            prefix = {**identity, 'sample_id': record['sample_id'], 'file': str(path),
                      'replicate': core._sample_labels(path, plan).get('replicate', '')}
            summary.extend({**prefix, **row} for row in record['gates'])
            statistics.extend({**prefix, **row} for row in record['statistics'])
            record['workspace_entry'] = {**identity, 'source': entry['source'],
                                         'plan_sha256': plan_hash, 'bundle_plan_sha256': provenance['bundle_plan_sha256'],
                                         'representation_notes': provenance['representation_notes'], 'before': before, 'after': after}
            core.write_json(out / relative_dir / 'result.json', record)
            records.append({**identity, 'sample_id': record['sample_id'], 'file': str(path),
                            'source_sha256': before['sha256'], 'plan_sha256': plan_hash,
                            'sample_dir': relative_dir.as_posix(), 'event_count': record['event_count'],
                            'warnings': record['warnings']})
            provenance['status'] = 'success'
        inputs.append(provenance)
    core.write_csv(out / 'summary.csv', summary, SUMMARY_FIELDS)
    core.write_csv(out / 'statistics.csv', statistics, STATISTICS_FIELDS)
    core.write_json(out / 'failures.json', failures)
    duplicates = defaultdict(list)
    for entry in bundle['entries']:
        duplicates[entry['source']['sha256']].append(entry['id'])
    manifest = {
        'schema_version': 1, 'format': 'facs-workspace-analysis-1',
        'workspace_format': FORMAT, 'workspace_version': bundle['version'],
        'workspace_input': str(workspace_path) if workspace_path else None,
        'workspace_sha256': core.fingerprint(out / 'workspace.json')['sha256'],
        'started_utc': start, 'finished_utc': datetime.now(timezone.utc).isoformat(),
        'versions': core.versions(), 'fcs_root': str(resolver.root) if resolver.root else None,
        'groups': [{'id': group['id'], 'name': group['name'], 'seed': group['plan']['seed'],
                    'plan_sha256': hashes[group['id']],
                    **({'gatesApplyToAll': group['gatesApplyToAll']} if bundle['version'] == VERSION else {}),
                    **({'scopes': group['scopes']} if 'scopes' in group else {})}
                   for group in bundle['groups']],
        'plan_sha256': hashes,
        'entry_plan_sha256': {item['entry_id']: item['plan_sha256'] for item in inputs},
        'plan_hash_definition': 'SHA256 of normalized plan JSON: sorted keys, compact separators, UTF-8, ensure_ascii=False',
        'inputs': inputs, 'requested_count': len(bundle['entries']), 'success_count': len(records),
        'failure_count': len(failures), 'samples': records, 'failures': failures,
        'all_events_for_statistics': True,
        'plot_sampling': 'Only scatter displays may be downsampled with fixed seed; gates/statistics use all events.',
        'duplicate_entries': [{'source_sha256': sha, 'entry_ids': identifiers}
                              for sha, identifiers in duplicates.items() if len(identifiers) > 1],
        'group_note': DUPLICATE_NOTE, 'group_tests_performed': False,
        'exit_codes': {'0': 'All entries succeeded', '1': 'Command/bundle/output error',
                       '2': 'One or more entry failures, including all entries failed'},
    }
    core.write_json(out / 'manifest.json', manifest)
    return {'out_dir': str(out), 'requested_count': len(bundle['entries']),
            'success_count': len(records), 'failure_count': len(failures), 'failures': failures,
            'workspace': str(out / 'workspace.json'), 'summary': str(out / 'summary.csv'),
            'statistics': str(out / 'statistics.csv'), 'manifest': str(out / 'manifest.json')}
