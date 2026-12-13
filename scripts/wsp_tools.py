"""Read-only FlowJo WSP inventory, FlowKit reproduction, and strategy extraction.

The original WSP/FCS are never rewritten. XML sampleID is always a string.
FlowKit >=1.3 uses SampleNode *name* for Workspace keys, not XML sampleID.
Each sample is imported from an isolated in-memory copy of the XML to prevent
name collisions and unsupported gates in unrelated samples from hiding failures.
No FCS data are read by inspect_workspace (directory names/stat only).
"""
from __future__ import annotations

import argparse
import copy
import csv
import hashlib
import importlib.metadata
import io
import json
import math
import os
from pathlib import Path
import re
import sys
import warnings
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timezone
from urllib.parse import unquote, urlsplit

SCHEMA_VERSION = 1
GATING_NS = 'http://www.isac-net.org/std/Gating-ML/v2.0/gating'
DATA_NS = 'http://www.isac-net.org/std/Gating-ML/v2.0/datatypes'
TRANSFORM_NS = 'http://www.isac-net.org/std/Gating-ML/v2.0/transformations'
SUPPORTED_GATES = {'RectangleGate', 'PolygonGate', 'EllipsoidGate', 'BooleanGate'}
SUPPORTED_TRANSFORMS = {'linear', 'log', 'biex', 'logicle', 'fasinh'}
BOOL_TAGS = {'AndNode', 'OrNode', 'NotNode'}
LIMITATIONS = [
    'Native WSP write-back is not provided; input WSP/FCS remain unmodified.',
    'XML counts are historical FlowJo counts, not proof of equivalent event processing.',
    'FlowKit converts FlowJo ellipsoids to approximate polygons; boundary counts may differ.',
    'FlowJo biex and WSP log transforms cannot be faithfully exported by the inspected FlowKit GatingML writer; export refuses them.',
    'FCS preprocessing (gain, log scale and time step) follows FlowKit; no offset-error bypass or extra compensation is applied.',
    'Workspace geometry is FlowKit-native, not automatically translated to the separate facs_core plan schema.'
]


class WorkspaceError(ValueError):
    """An explicit import/export failure carrying a machine-readable code."""
    def __init__(self, code, message, **details):
        super().__init__(message)
        self.code, self.details = code, details


def _local(tag):
    return tag.rsplit('}', 1)[-1]


def _attr(element, name, default=None):
    if element is None:
        return default
    values = [v for k, v in element.attrib.items() if _local(k) == name]
    return values[0] if len(values) == 1 else default


def _children(element, tag):
    return [] if element is None else [x for x in element if _local(x.tag) == tag]


def _child(element, tag):
    return next(iter(_children(element, tag)), None)


def _read_xml(path):
    path = Path(path).expanduser().resolve(strict=True)
    raw = path.read_bytes()
    # Strip NUL bytes solely for detecting UTF-16/32 declarations. Reject DTDs
    # outright before either ElementTree or FlowKit/lxml gets the document.
    security_view = raw.replace(b'\x00', b'').lower()
    if b'<!doctype' in security_view or b'<!entity' in security_view:
        raise WorkspaceError('unsafe_xml', 'DTD/entity declarations are not accepted in workspace XML.')
    try:
        root = ET.fromstring(raw)
    except ET.ParseError as exc:
        raise WorkspaceError('invalid_xml', str(exc)) from exc
    if _local(root.tag) != 'Workspace':
        raise WorkspaceError('not_workspace', 'Root element is not Workspace.')
    return path, raw, root


def _xml_record(element):
    return {'tag': _local(element.tag), 'attributes': dict(element.attrib),
            'text': element.text.strip() if element.text and element.text.strip() else None,
            'children': [_xml_record(x) for x in element]}


def _count(value):
    try:
        result = int(value)
        return result if result >= 0 else None
    except (ValueError, TypeError):
        return None


def _warning(code, message, sample_id=None, **details):
    result = {'code': code, 'message': message}
    if sample_id is not None:
        result['sample_id'] = str(sample_id)
    result.update(details)
    return result


def _populations(sample_node, sample_id, notes):
    records = []
    def recurse(node, ancestors):
        for sub in _children(node, 'Subpopulations'):
            for pop in sub:
                tag = _local(pop.tag)
                if tag == 'Statistic':
                    continue  # not a gate; retained separately in XML provenance
                name = pop.get('name')
                gate_container = _child(pop, 'Gate')
                gate_children = list(gate_container) if gate_container is not None else []
                gate_type = _local(gate_children[0].tag) if len(gate_children) == 1 else None
                if tag in BOOL_TAGS:
                    gate_type = tag
                supported = tag in BOOL_TAGS or (tag == 'Population' and gate_type in SUPPORTED_GATES)
                if not name:
                    supported = False
                    name = '<unnamed:%s>' % tag
                path = ancestors + [name]
                record = {'name': name, 'gate_path': path, 'parent_path': ancestors,
                          'node_type': tag, 'gate_type': gate_type, 'count': _count(pop.get('count')),
                          'count_raw': pop.get('count'), 'owning_group': pop.get('owningGroup'),
                          'supported': supported, 'attributes': dict(pop.attrib),
                          'gate_xml': ET.tostring(gate_container, encoding='unicode') if gate_container is not None else None,
                          'geometry': [_xml_record(x) for x in gate_children],
                          'dependents': [dict(x.attrib) for x in pop.iter() if _local(x.tag) == 'Dependent']}
                records.append(record)
                if not supported:
                    notes.append(_warning('unsupported_gate', 'Unsupported or malformed population/gate; sample cannot be reproduced safely.',
                                          sample_id, gate_path=path, node_type=tag, gate_type=gate_type))
                elif gate_type == 'EllipsoidGate':
                    notes.append(_warning('ellipse_approximation', 'FlowKit converts this FlowJo ellipse to a polygon approximation.',
                                          sample_id, gate_path=path))
                if pop.get('count') is not None and record['count'] is None:
                    notes.append(_warning('unavailable_original_count', 'XML count is invalid, negative or unavailable.', sample_id,
                                          gate_path=path, count_raw=pop.get('count')))
                recurse(pop, path)
    recurse(sample_node, ['root'])
    seen = set()
    for rec in records:
        key = tuple(rec['gate_path'])
        if key in seen:
            notes.append(_warning('duplicate_gate_path', 'Duplicate population path would overwrite a FlowKit gate.',
                                  sample_id, gate_path=list(key)))
        seen.add(key)
    return records


def _transforms(sample):
    container = _child(sample, 'Transformations')
    return [{'type': _local(x.tag), 'parameter': _attr(_child(x, 'parameter'), 'name'),
             'attributes': dict(x.attrib), 'xml': ET.tostring(x, encoding='unicode')}
            for x in container] if container is not None else []


def _matrices(sample):
    return [{'attributes': dict(x.attrib), 'record': _xml_record(x),
             'xml': ET.tostring(x, encoding='unicode')}
            for x in sample if _local(x.tag) == 'spilloverMatrix']


def _uri_parts(uri):
    """Decode exactly once (UTF-8 strict), supporting FlowJo file:/C:/ and UNC."""
    if not uri:
        return None
    if re.match(r'^[A-Za-z]:[\\/]', uri):
        return unquote(uri, encoding='utf-8', errors='strict').replace('\\', '/')
    parts = urlsplit(uri)
    if parts.scheme.lower() not in ('', 'file'):
        raise WorkspaceError('unsupported_uri_scheme', 'Only local file URIs are accepted.', uri=uri)
    decoded = unquote(parts.path, encoding='utf-8', errors='strict').replace('\\', '/')
    if re.match(r'^/[A-Za-z]:/', decoded):
        decoded = decoded[1:]
    if parts.netloc and parts.netloc.lower() != 'localhost':
        decoded = '//' + unquote(parts.netloc, encoding='utf-8', errors='strict') + '/' + decoded.lstrip('/')
    return decoded


def _within(path, root):
    try:
        path.resolve().relative_to(root)
        return True
    except (ValueError, OSError):
        return False


def _fcs_index(root):
    index, scan_errors = {}, []
    if not root.is_dir():
        raise WorkspaceError('invalid_fcs_root', 'fcs_root must be an existing directory.', fcs_root=str(root))
    def on_error(exc):
        scan_errors.append({'path': str(exc.filename), 'error': str(exc)})
    for directory, dirs, files in os.walk(root, followlinks=False, onerror=on_error):
        # Do not follow directory links out of the explicit data root.
        dirs[:] = sorted(d for d in dirs if _within(Path(directory) / d, root))
        for name in sorted(files):
            if Path(name).suffix.lower() == '.fcs':
                path = (Path(directory) / name).resolve()
                if _within(path, root):
                    index.setdefault(name.casefold(), []).append(path)
    return index, scan_errors


def _resolve(sample, wsp_path, root, index):
    result = {'status': 'missing', 'path': None, 'method': None, 'candidates': []}
    try:
        decoded = _uri_parts(sample['original_uri'])
    except (ValueError, UnicodeError) as exc:
        result.update(status='invalid_uri', error=str(exc))
        return result
    result['decoded_uri_path'] = decoded
    basename = (decoded.rsplit('/', 1)[-1] if decoded else '') or sample['name']
    basename = basename.replace('\\', '/').rsplit('/', 1)[-1]
    result['basename'] = basename
    if decoded:
        candidate = Path(decoded)
        if not candidate.is_absolute():
            candidate = wsp_path.parent / candidate
        # URI lookup never reads beyond explicit fcs_root.
        if _within(candidate, root) and candidate.is_file() and candidate.suffix.lower() == '.fcs':
            result.update(status='resolved', path=str(candidate.resolve()), method='exact_uri',
                          candidates=[str(candidate.resolve())])
            return result
    matches = index.get(basename.casefold(), [])
    result['candidates'] = [str(x) for x in matches]
    if len(matches) == 1:
        result.update(status='resolved', path=str(matches[0]), method='unique_basename')
    elif len(matches) > 1:
        # Longest >=2 component URI suffix can disambiguate relocated datasets.
        parts = [x.casefold() for x in (decoded or '').split('/') if x]
        scores = []
        for path in matches:
            candidate_parts = [x.casefold() for x in path.parts]
            score = 0
            for left, right in zip(reversed(parts), reversed(candidate_parts)):
                if left != right:
                    break
                score += 1
            scores.append((score, path))
        best_score = max(x[0] for x in scores)
        best = [x[1] for x in scores if x[0] == best_score]
        if best_score >= 2 and len(best) == 1:
            result.update(status='resolved', path=str(best[0]), method='unique_uri_suffix', matched_components=best_score)
        else:
            result['status'] = 'ambiguous'
    return result


def _inventory(path, fcs_root=None):
    path, raw, root_xml = _read_xml(path)
    root = Path(fcs_root).expanduser().resolve() if fcs_root is not None else path.parent
    index, scan_errors = _fcs_index(root)
    notes, samples, groups = [], [], []
    sample_els = _children(_child(root_xml, 'SampleList'), 'Sample')
    for ordinal, sample in enumerate(sample_els):
        node, dataset = _child(sample, 'SampleNode'), _child(sample, 'DataSet')
        sid = _attr(node, 'sampleID', _attr(dataset, 'sampleID'))
        sid = str(sid) if sid is not None else ''
        rec = {'sample_id': sid, 'name': _attr(node, 'name', ''), 'ordinal': ordinal,
               'dataset_sample_id': _attr(dataset, 'sampleID'), 'original_uri': _attr(dataset, 'uri'),
               'original_count': _count(_attr(node, 'count')), 'original_count_raw': _attr(node, 'count'),
               'groups': [], 'populations': _populations(node, sid, notes),
               'transforms': _transforms(sample), 'compensation': _matrices(sample)}
        rec['resolution'] = _resolve(rec, path, root, index)
        samples.append(rec)
        if not sid or not rec['name']:
            notes.append(_warning('invalid_sample_identity', 'SampleNode requires nonempty string sampleID and name.', sid))
        if rec['dataset_sample_id'] is not None and rec['dataset_sample_id'] != sid:
            notes.append(_warning('sample_id_mismatch', 'DataSet and SampleNode sampleID differ.', sid))
        if rec['resolution']['status'] != 'resolved':
            notes.append(_warning('fcs_' + rec['resolution']['status'], 'FCS was not unambiguously resolved.', sid,
                                  resolution=rec['resolution']))
        for transform in rec['transforms']:
            if transform['type'] not in SUPPORTED_TRANSFORMS:
                notes.append(_warning('unsupported_transform', 'Transform not supported by FlowKit workspace importer.', sid,
                                      transform=transform))
        if len(rec['compensation']) > 1:
            notes.append(_warning('unsupported_compensation', 'Multiple compensation matrices per sample are unsupported.', sid))
    id_counts, name_counts = {}, {}
    for sample in samples:
        id_counts[sample['sample_id']] = id_counts.get(sample['sample_id'], 0) + 1
        name_counts[sample['name']] = name_counts.get(sample['name'], 0) + 1
    for sid, n in id_counts.items():
        if n > 1:
            notes.append(_warning('duplicate_sample_id', 'Duplicate XML sampleID cannot be selected safely.', sid, occurrences=n))
    for name, n in name_counts.items():
        if n > 1:
            notes.append(_warning('duplicate_sample_name', 'Duplicate FlowKit names are isolated per XML sample; select by XML sampleID.',
                                  name=name, occurrences=n))
    for group_node in _children(_child(root_xml, 'Groups'), 'GroupNode'):
        refs = [str(_attr(x, 'sampleID', '')) for x in group_node.iter() if _local(x.tag) == 'SampleRef']
        group_name = group_node.get('name', '')
        group_notes = []
        group_populations = _populations(group_node, None, group_notes)
        groups.append({'name': group_name, 'sample_ids': refs, 'populations': group_populations})
        for note in group_notes:
            note.update(group=group_name, context='group_template_only')
            notes.append(note)
        for sid in refs:
            targets = [s for s in samples if s['sample_id'] == sid]
            if not targets:
                notes.append(_warning('unknown_group_sample', 'Group references an absent sampleID.', sid, group=group_name))
            for target in targets:
                target['groups'].append(group_name)
    # Cytometer templates/global matrices are provenance only. Sample-local
    # Transformations/spilloverMatrix are the ones actually used by FlowKit.
    global_provenance = []
    for container in root_xml:
        if _local(container.tag) in ('Cytometers', 'Matrices'):
            global_provenance.append(_xml_record(container))
    for err in scan_errors:
        notes.append(_warning('directory_scan_error', 'Directory scan was incomplete; missing-file diagnoses may be incomplete.', **err))
    inventory = {'schema_version': SCHEMA_VERSION, 'workspace': str(path),
                 'workspace_sha256': hashlib.sha256(raw).hexdigest(), 'workspace_attributes': dict(root_xml.attrib),
                 'fcs_root': str(root), 'samples': samples, 'groups': groups,
                 'missing_fcs': [s['sample_id'] for s in samples if s['resolution']['status'] == 'missing'],
                 'ambiguous_fcs': [s['sample_id'] for s in samples if s['resolution']['status'] == 'ambiguous'],
                 'duplicate_basenames': {k: [str(x) for x in v] for k, v in sorted(index.items()) if len(v) > 1},
                 'global_provenance': global_provenance, 'warnings': notes, 'limitations': LIMITATIONS}
    return inventory, root_xml


def inspect_workspace(path, fcs_root=None):
    """Metadata-only XML inventory. No FCS contents or FlowKit import."""
    return _inventory(path, fcs_root)[0]


def _jsonable(value):
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(x) for x in value]
    if hasattr(value, 'tolist'):
        return _jsonable(value.tolist())
    if hasattr(value, 'item'):
        return _jsonable(value.item())
    return str(value)


def _write_json(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as stream:
        json.dump(_jsonable(value), stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write('\n')


def _write_text(path, text):
    with Path(path).open('x', encoding='utf-8', newline='\n') as stream:
        stream.write(text)


def _write_csv(path, rows, fields):
    with Path(path).open('x', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, extrasaction='ignore')
        writer.writeheader()
        for row in rows:
            cleaned = _jsonable(row)
            writer.writerow({k: json.dumps(v, ensure_ascii=False) if isinstance(v, (list, dict)) else v
                             for k, v in cleaned.items()})


def _flowkit():
    try:
        import flowkit
        return flowkit
    except ImportError as exc:
        raise WorkspaceError('missing_dependency', 'Workspace analysis requires installed flowkit and its dependencies: ' + str(exc)) from exc


def _select(inventory, sample_ids=None, group=None):
    samples = inventory['samples']
    if group is not None:
        groups = [g for g in inventory['groups'] if g['name'] == group]
        if len(groups) != 1:
            raise WorkspaceError('invalid_group', 'Group must match exactly one workspace group.', group=group)
        allowed = set(groups[0]['sample_ids'])
        samples = [s for s in samples if s['sample_id'] in allowed]
    if sample_ids is None:
        return samples
    if isinstance(sample_ids, (str, int)):
        sample_ids = [sample_ids]
    selected = []
    for value in sample_ids:
        value = str(value)
        # XML ID has priority; name is accepted only when unique.
        matches = [s for s in samples if s['sample_id'] == value]
        if not matches:
            matches = [s for s in samples if s['name'] == value]
        if len(matches) != 1:
            raise WorkspaceError('invalid_sample_selection', 'Sample must match exactly one XML ID or unique SampleNode name.',
                                 sample_id=value, matches=len(matches))
        if matches[0] not in selected:
            selected.append(matches[0])
    return selected


def _isolated_xml(root, record):
    """Preserve namespaces using lxml; pass only one sample, not the original path."""
    from lxml import etree
    nsmap = {'gating': GATING_NS, 'data-type': DATA_NS, 'transforms': TRANSFORM_NS}
    isolated = etree.Element('Workspace', nsmap=nsmap, attrib=dict(root.attrib))
    groups = etree.SubElement(isolated, 'Groups')
    # Group template gates do not define the per-sample strategy in FlowKit.
    # Only membership is retained here; all original group gates stay in inventory.
    for group in record['groups']:
        node = etree.SubElement(groups, 'GroupNode', name=group)
        group_el = etree.SubElement(node, 'Group')
        refs = etree.SubElement(group_el, 'SampleRefs')
        etree.SubElement(refs, 'SampleRef', sampleID=record['sample_id'])
    sample_list = etree.SubElement(isolated, 'SampleList')
    original = _children(_child(root, 'SampleList'), 'Sample')[record['ordinal']]
    parser = etree.XMLParser(resolve_entities=False, load_dtd=False, no_network=True)
    sample_list.append(etree.fromstring(ET.tostring(original, encoding='utf-8'), parser=parser))
    return io.BytesIO(etree.tostring(isolated, encoding='utf-8', xml_declaration=True))


def _object_parameters(obj):
    # Never serialize event arrays, interpolation LUTs/functions or internal caches.
    parameters = {}
    for key, value in vars(obj).items():
        if not key.startswith('_') and not callable(value):
            parameters[key] = _jsonable(value)
    return {'class': type(obj).__name__, 'parameters': parameters}


def _strategy_record(strategy, fk_name):
    gates = []
    for name, path in strategy.get_gate_ids():
        gate = strategy.get_gate(name, gate_path=path, sample_id=fk_name)
        rec = _object_parameters(gate)
        rec.update(gate_name=name, gate_path=list(path),
                   dimensions=[_object_parameters(d) for d in gate.dimensions])
        rec['parameters'].pop('dimensions', None)
        gates.append(rec)
    return {'schema': 'flowkit-native-strategy-v1', 'coordinate_space': 'FlowKit imported (sample-local comp/transforms)',
            'gates': gates, 'transforms': {k: _object_parameters(v) for k, v in strategy.transformations.items()},
            'compensation': {k: _object_parameters(v) for k, v in strategy.comp_matrices.items()}}


@dataclass
class WorkspaceSession:
    """Editable in-memory strategy/session with explicit identities and provenance.

    Edit strategy with FlowKit GatingStrategy methods, then build/run session via
    make_session(). Never write a WSP; GatingML export remains subject to transform
    support. Session uses full events and should be analyzed with use_mp=False.
    """
    workspace: object
    sample: object
    strategy: object
    sample_id: str
    flowkit_sample_id: str
    record: dict
    provenance: dict
    warnings: list

    def make_session(self):
        fk = _flowkit()
        return fk.Session(gating_strategy=self.strategy, fcs_samples=[self.sample])

    def to_dict(self):
        return {'sample_id': self.sample_id, 'flowkit_sample_id': self.flowkit_sample_id,
                'strategy': _strategy_record(self.strategy, self.flowkit_sample_id),
                'provenance': self.provenance, 'warnings': self.warnings, 'wsp_write_back': False}


def _open_record(inventory, root, record, load_fcs=True):
    sid, name = record['sample_id'], record['name']
    if not sid or not name or sum(s['sample_id'] == sid for s in inventory['samples']) != 1:
        raise WorkspaceError('invalid_sample_identity', 'Missing or duplicate XML sampleID / sample name.', sample_id=sid)
    fatal = {'unsupported_gate', 'unsupported_transform', 'duplicate_gate_path', 'unsupported_compensation', 'sample_id_mismatch'}
    problems = [n for n in inventory['warnings'] if n.get('sample_id') == sid and n['code'] in fatal]
    if problems:
        raise WorkspaceError('unsupported_sample_strategy', 'Sample has unsupported or ambiguous XML strategy elements.', warnings=problems)
    fk = _flowkit()
    resolved = record['resolution']
    if load_fcs and resolved['status'] != 'resolved':
        raise WorkspaceError('fcs_' + resolved['status'], 'FCS must resolve unambiguously before analysis.', resolution=resolved)
    caught = []
    with warnings.catch_warnings(record=True) as collected:
        warnings.simplefilter('always')
        sample = fk.Sample(resolved['path'], sample_id=name, use_flowjo_labels=True) if load_fcs else None
        ws = fk.Workspace(_isolated_xml(root, record), fcs_samples=[sample] if sample is not None else None,
                          load_missing_file_data=True, find_fcs_files_from_wsp=False)
        caught = [str(w.message) for w in collected]
    imported = ws.get_sample_ids(loaded_only=False)
    if imported != [name] or (load_fcs and ws.get_sample_ids() != [name]):
        raise WorkspaceError('workspace_sample_mapping', 'FlowKit did not retain exactly the requested sample.', imported=imported)
    strategy = ws.get_gating_strategy(name)
    expected = {tuple(p['gate_path']) for p in record['populations']}
    actual = {tuple(p) + (n,) for n, p in strategy.get_gate_ids()}
    if expected != actual:
        raise WorkspaceError('gate_mapping_mismatch', 'FlowKit imported gate paths differ from XML population paths.',
                             missing=[list(p) for p in sorted(expected - actual)], extra=[list(p) for p in sorted(actual - expected)])
    provenance = {'workspace_sha256': inventory['workspace_sha256'], 'sample_id': sid, 'flowkit_sample_id': name,
                  'original_uri': record['original_uri'], 'resolved_fcs': resolved,
                  'transform_source': 'SampleList/Sample/Transformations (sample-local, not Cytometer defaults)',
                  'compensation_source': 'SampleList/Sample/spilloverMatrix; no automatic FCS embedded-comp fallback',
                  'xml_transforms': record['transforms'], 'xml_compensation': record['compensation'],
                  'imported_strategy': _strategy_record(strategy, name),
                  'preprocessing': {'flowkit_sample_preprocess': True, 'use_flowjo_labels': True,
                                    'extra_compensation': False, 'use_mp': False},
                  'wsp_write_back': False}
    return WorkspaceSession(ws, sample, strategy, sid, name, record, provenance, caught)


def workspace_session(path, fcs_root, sample_id, load_fcs=True):
    """Extract one sample as WorkspaceSession for subsequent programmatic edits.

    sample_id accepts an exact XML string ID or a unique sample name. Set
    load_fcs=False for strategy extraction when an FCS is absent (recorded).
    """
    inventory, root = _inventory(path, fcs_root)
    record = _select(inventory, [sample_id])[0]
    return _open_record(inventory, root, record, load_fcs=load_fcs)


def _failure(exc, sample=None, stage='analysis'):
    return {'sample_id': sample['sample_id'] if sample else None,
            'sample_name': sample['name'] if sample else None, 'stage': stage,
            'code': getattr(exc, 'code', type(exc).__name__), 'error': str(exc),
            'details': getattr(exc, 'details', {})}


def _compare(record, results, event_count):
    rows = [{'sample_id': record['sample_id'], 'sample_name': record['name'], 'gate_name': 'root',
             'gate_path': ['root'], 'xml_count': record['original_count'], 'recomputed_count': event_count,
             'difference': event_count - record['original_count'] if record['original_count'] is not None else None,
             'status': 'matched' if record['original_count'] == event_count else ('different' if record['original_count'] is not None else 'original_count_unavailable')}]
    lookup = {}
    for row in results:
        # FlowKit report gate_path is '/' delimited, whereas gate_ids paths are tuples.
        path = row['gate_path']
        path = tuple(x for x in path.split('/') if x) if isinstance(path, str) else tuple(path)
        lookup[path + (str(row['gate_name']),)] = int(row['count'])
    for original in record['populations']:
        key = tuple(original['gate_path'])
        value = lookup.get(key)
        old = original['count']
        status = 'unmapped' if value is None else ('original_count_unavailable' if old is None else ('matched' if value == old else 'different'))
        rows.append({'sample_id': record['sample_id'], 'sample_name': record['name'], 'gate_name': original['name'],
                     'gate_path': list(key), 'xml_count': old, 'recomputed_count': value,
                     'difference': value - old if value is not None and old is not None else None, 'status': status})
    return rows


def analyze_workspace(path, fcs_root, out_dir, sample_ids=None, group=None):
    """Sequential full-event reproduction with per-sample errors and no overwrite."""
    out = Path(out_dir).expanduser().resolve()
    if out.exists() and (not out.is_dir() or any(out.iterdir())):
        raise WorkspaceError('output_exists', 'Output directory must be new or empty; refusing overwrite.', out_dir=str(out))
    input_path = Path(path).expanduser().resolve()
    if out == input_path.parent or out == Path(fcs_root).expanduser().resolve():
        raise WorkspaceError('unsafe_output', 'Use a separate analysis output directory.')
    out.mkdir(parents=True, exist_ok=True)
    try:
        inventory, root = _inventory(path, fcs_root)
    except Exception as exc:
        failures = [_failure(exc, stage='inventory')]
        summary = {'schema_version': SCHEMA_VERSION, 'workspace': str(input_path), 'out_dir': str(out),
                   'selected_sample_ids': [], 'succeeded': 0, 'failed': 1, 'samples': [], 'failures': failures,
                   'comparison': {}, 'warnings': [], 'limitations': LIMITATIONS, 'wsp_write_back': False}
        _write_json(out / 'failures.json', failures)
        _write_json(out / 'summary.json', summary)
        _write_json(out / 'manifest.json', {'schema_version': SCHEMA_VERSION, 'operation': 'analyze_workspace',
                    'created_utc': datetime.now(timezone.utc).isoformat(), 'workspace': str(input_path),
                    'status': 'failed', 'stage': 'inventory', 'use_mp': False, 'wsp_write_back': False,
                    'outputs': ['failures.json', 'summary.json', 'manifest.json']})
        return summary
    failures, completed, stats, comparisons, hierarchies, provenance = [], [], [], [], {}, {}
    try:
        selected = _select(inventory, sample_ids, group)
    except Exception as exc:
        failures.append(_failure(exc, stage='selection'))
        selected = []
    for record in selected:
        sid = record['sample_id']
        try:
            extracted = _open_record(inventory, root, record)
            with warnings.catch_warnings(record=True) as collected:
                warnings.simplefilter('always')
                extracted.workspace.analyze_samples(sample_id=extracted.flowkit_sample_id, use_mp=False,
                                                    cache_events=False, verbose=False)
            extracted.warnings.extend(str(w.message) for w in collected)
            result = extracted.workspace.get_gating_results(extracted.flowkit_sample_id)
            report = _jsonable(result.report.to_dict(orient='records'))
            event_count = int(extracted.sample.event_count)
            for row in report:
                row['flowkit_sample_id'] = row['sample_id']
                row['sample_id'] = sid
                row['sample_name'] = record['name']
            comp = _compare(record, report, event_count)
            if any(row['status'] == 'unmapped' for row in comp):
                raise WorkspaceError('unmapped_original_population', 'Some XML populations have no recomputed report row.', comparisons=comp)
            stats.extend(report)
            comparisons.extend(comp)
            hierarchy = extracted.strategy.get_gate_hierarchy(output='dict')
            text = extracted.strategy.get_gate_hierarchy(output='ascii')
            hierarchies[sid] = {'sample_name': record['name'], 'tree': hierarchy, 'ascii': text}
            provenance[sid] = extracted.provenance
            completed.append({'sample_id': sid, 'sample_name': record['name'], 'fcs_path': record['resolution']['path'],
                              'event_count': event_count, 'gate_count': len(report), 'warnings': extracted.warnings})
        except Exception as exc:
            failures.append(_failure(exc, record))
    if not selected and not failures:
        failures.append(_failure(WorkspaceError('no_samples_selected', 'No XML samples matched the selection.'), stage='selection'))
    summary = {'schema_version': SCHEMA_VERSION, 'workspace': inventory['workspace'], 'out_dir': str(out),
               'selected_sample_ids': [s['sample_id'] for s in selected], 'succeeded': len(completed),
               'failed': len(failures), 'samples': completed, 'failures': failures,
               'comparison': {status: sum(r['status'] == status for r in comparisons)
                              for status in ('matched', 'different', 'unmapped', 'original_count_unavailable')},
               'warnings': inventory['warnings'], 'limitations': LIMITATIONS, 'wsp_write_back': False}
    _write_json(out / 'inventory.json', inventory)
    _write_json(out / 'summary.json', summary)
    _write_json(out / 'gate_statistics.json', stats)
    _write_json(out / 'count_comparison.json', comparisons)
    _write_json(out / 'gate_hierarchy.json', hierarchies)
    _write_text(out / 'gate_hierarchy.txt', '\n\n'.join('[XML sampleID=%s] %s\n%s' % (sid, h['sample_name'], h['ascii']) for sid, h in hierarchies.items()) + '\n')
    _write_json(out / 'provenance.json', provenance)
    _write_json(out / 'failures.json', failures)
    _write_csv(out / 'gate_statistics.csv', stats, ['sample_id', 'sample_name', 'flowkit_sample_id', 'gate_path', 'gate_name',
               'gate_type', 'parent', 'count', 'absolute_percent', 'relative_percent', 'quadrant_parent', 'level'])
    _write_csv(out / 'count_comparison.csv', comparisons, ['sample_id', 'sample_name', 'gate_path', 'gate_name',
               'xml_count', 'recomputed_count', 'difference', 'status'])
    try:
        version = importlib.metadata.version('flowkit')
    except importlib.metadata.PackageNotFoundError:
        version = None
    manifest = {'schema_version': SCHEMA_VERSION, 'created_utc': datetime.now(timezone.utc).isoformat(),
                'operation': 'analyze_workspace', 'workspace': inventory['workspace'],
                'workspace_sha256': inventory['workspace_sha256'], 'flowkit_version': version,
                'python_version': sys.version, 'group': group, 'sample_ids': summary['selected_sample_ids'],
                'use_mp': False, 'all_events': True, 'wsp_write_back': False,
                'inputs': [{'sample_id': s['sample_id'], 'original_uri': s['original_uri'], 'resolution': s['resolution'],
                            'size_bytes': Path(s['resolution']['path']).stat().st_size if s['resolution']['status'] == 'resolved' else None}
                           for s in selected],
                'outputs': sorted(p.name for p in out.iterdir() if p.is_file()) + ['manifest.json'],
                'status': 'partial' if failures and completed else ('failed' if failures else 'complete'),
                'limitations': LIMITATIONS}
    _write_json(out / 'manifest.json', manifest)
    return summary


def _gml_export_strategy(extracted):
    """Normalize only export identifiers/references, preserving geometry and units.

    FlowKit writer uses gate names as xs:ID and omits required raw compensation
    refs. Build a fresh strategy with unique ASCII IDs and explicit uncompensated
    references; record every original name/path. No analytical transform changes.
    """
    fk = _flowkit()
    original = extracted.strategy
    strategy = fk.GatingStrategy()
    transform_map, matrix_map, gate_map = {}, {}, {}
    for i, (name, transform) in enumerate(original.transformations.items(), 1):
        transform_map[name] = 't_%d' % i
        strategy.add_transform(transform_map[name], copy.deepcopy(transform))
    for i, (name, matrix) in enumerate(original.comp_matrices.items(), 1):
        if type(matrix).__name__ != 'Matrix':
            raise WorkspaceError('unsupported_gatingml_matrix', 'Only conventional matrices can be exported faithfully.', matrix_type=type(matrix).__name__)
        matrix_map[name] = 'm_%d' % i
        strategy.add_comp_matrix(matrix_map[name], copy.deepcopy(matrix))
    ids = sorted(original.get_gate_ids(), key=lambda item: (len(item[1]), tuple(item[1]), item[0]))
    for i, (name, path) in enumerate(ids, 1):
        gate_map[tuple(path) + (name,)] = 'g_%d' % i
    for name, path in ids:
        gate = copy.deepcopy(original.get_gate(name, gate_path=path, sample_id=extracted.flowkit_sample_id))
        if getattr(gate, 'use_complement', False):
            raise WorkspaceError('unsupported_gatingml_complement', 'FlowKit writer does not preserve geometric gate complement; export refused.', gate_path=list(path) + [name])
        gate.gate_name = gate_map[tuple(path) + (name,)]
        for dim in gate.dimensions:
            dim.compensation_ref = matrix_map.get(dim.compensation_ref, dim.compensation_ref or 'uncompensated')
            if dim.transformation_ref is not None:
                dim.transformation_ref = transform_map[dim.transformation_ref]
        if hasattr(gate, 'gate_refs'):
            for ref in gate.gate_refs:
                key = tuple(ref['path']) + (ref['ref'],)
                ref['ref'] = gate_map[key]
                ref['path'] = tuple(['root'] + [gate_map[tuple(ref['path'][:j + 1])] for j in range(1, len(ref['path']))])
        mapped_parent = tuple(['root'] + [gate_map[tuple(path[:j + 1])] for j in range(1, len(path))])
        strategy.add_gate(gate, mapped_parent)
    identifiers = {'gates': [{'xml_path': list(path), 'gatingml_id': mapped} for path, mapped in gate_map.items()],
                   'transforms': transform_map, 'matrices': matrix_map,
                   'notes': ['IDs are normalized in export only; original FCS dimension names and geometry are unchanged.',
                             'None compensation references become explicit GatingML uncompensated references.']}
    return strategy, identifiers


def export_workspace_strategy(path, fcs_root, sample_id, out_file):
    """Export a sample-specific GatingML via flowkit.export_gatingml.

    Missing FCS is allowed for XML strategy extraction, explicitly reported.
    Unsupported transforms fail instead of producing FlowKit's empty transform
    elements. The original WSP is never a valid destination. Failure sidecar
    <out_file>.failures.json records errors for this operation.
    """
    out = Path(out_file).expanduser().resolve()
    if out == Path(path).expanduser().resolve() or out.suffix.lower() in ('.wsp', '.fcs'):
        raise WorkspaceError('unsafe_export_path', 'GatingML destination must be distinct from WSP/FCS and not use their extensions.')
    sidecar = Path(str(out) + '.manifest.json')
    failed_file = Path(str(out) + '.failures.json')
    if any(p.exists() for p in (out, sidecar, failed_file)):
        raise WorkspaceError('output_exists', 'Refusing to overwrite an export or its sidecars.')
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        extracted = workspace_session(path, fcs_root, sample_id, load_fcs=False)
        fk = _flowkit()
        unsupported = {name: type(x).__name__ for name, x in extracted.strategy.transformations.items()
                       if type(x).__name__ not in {'LinearTransform', 'LogTransform', 'AsinhTransform',
                                                  'LogicleTransform', 'HyperlogTransform', 'RatioTransform'}}
        if unsupported:
            raise WorkspaceError('unsupported_gatingml_transform',
                                 'FlowKit GatingML writer cannot faithfully serialize these workspace transforms; no approximation or omission was made.',
                                 transforms=unsupported)
        export_strategy, identifier_map = _gml_export_strategy(extracted)
        buffer = io.BytesIO()
        fk.export_gatingml(export_strategy, buffer, sample_id=extracted.flowkit_sample_id)
        payload = buffer.getvalue()
        # Round-trip schema validation by FlowKit before publishing the file.
        fk.parse_gating_xml(io.BytesIO(payload))
        with out.open('xb') as stream:
            stream.write(payload)
        result = {'schema_version': SCHEMA_VERSION, 'sample_id': extracted.sample_id,
                  'flowkit_sample_id': extracted.flowkit_sample_id, 'out_file': str(out),
                  'sha256': hashlib.sha256(payload).hexdigest(), 'wsp_write_back': False,
                  'fcs_loaded': False, 'fcs_resolution': extracted.record['resolution'],
                  'identifier_map': identifier_map,
                  'provenance': extracted.provenance, 'warnings': extracted.warnings, 'limitations': LIMITATIONS}
        _write_json(sidecar, result)
        return result
    except Exception as exc:
        _write_json(failed_file, [_failure(exc, stage='export-gml')])
        raise


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    inspect = sub.add_parser('inspect', help='Metadata-only original XML inventory; no FCS event loading')
    inspect.add_argument('path', help='Input .wsp')
    inspect.add_argument('--fcs-root')
    inspect.add_argument('--out', help='New JSON output file; default stdout')
    analyze = sub.add_parser('analyze', help='Reproduce sample gates with FlowKit, use_mp=False')
    analyze.add_argument('path', help='Input .wsp')
    analyze.add_argument('--fcs-root', required=True)
    analyze.add_argument('--out', required=True, dest='out_dir')
    analyze.add_argument('--sample-id', action='append', dest='sample_ids', help='Exact string XML sampleID or unique name; repeatable')
    analyze.add_argument('--group', help='Exact XML group name; intersects --sample-id')
    export = sub.add_parser('export-gml', help='Export a sample strategy as validated GatingML, never as WSP')
    export.add_argument('path', help='Input .wsp')
    export.add_argument('--fcs-root', required=True)
    export.add_argument('--sample-id', required=True)
    export.add_argument('--out', required=True, dest='out_file')
    args = vars(parser.parse_args(argv))
    command = args.pop('command')
    try:
        if command == 'inspect':
            out = args.pop('out')
            result = inspect_workspace(**args)
            if out:
                destination = Path(out).expanduser().resolve()
                if destination.suffix.lower() in ('.wsp', '.fcs'):
                    raise WorkspaceError('unsafe_output', 'Inventory must not use WSP/FCS filename extensions.')
                destination.parent.mkdir(parents=True, exist_ok=True)
                _write_json(destination, result)
        elif command == 'analyze':
            result = analyze_workspace(**args)
        else:
            result = export_workspace_strategy(**args)
        print(json.dumps(_jsonable(result), ensure_ascii=False, allow_nan=False))
        return 2 if command == 'analyze' and result['failed'] else 0
    except Exception as exc:
        print(json.dumps({'error': _failure(exc, stage=command)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
