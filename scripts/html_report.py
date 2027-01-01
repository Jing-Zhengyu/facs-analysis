"""Pack preprocessed FCS events into a self-contained, offline HTML workbench.

Only raw (FlowKit preprocess=True) columns are embedded. Compensation and display
transforms remain explicit in the saved plan; browser statistics use the embedded
subset, which may be smaller than the acquisition. No input files are modified.
"""
from __future__ import annotations

import base64
import gzip
import hashlib
import html
import importlib.metadata
import json
import math
import re
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
from facs_version import VERSION

# The data-free workbench path (`facs.py shell`) must work on a bare Python
# installation. numpy, flowkit and the analysis modules are imported lazily by
# export_html, never at module import time.
np = None
core = None


def _load_core():
    global np, core
    if core is None:
        import numpy as _np
        import facs_core as _core
        np, core = _np, _core
    return core


def _clean_json(value):
    if isinstance(value, dict):
        return {str(key): _clean_json(item) for key, item in value.items()}
    if isinstance(value, (tuple, list, set, frozenset)):
        return [_clean_json(item) for item in value]
    if isinstance(value, bool) or value is None or isinstance(value, (str, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    item = getattr(value, 'item', None)
    if callable(item):
        return _clean_json(item())
    return value


def _versions():
    ans = {'skill': VERSION, 'python': sys.version.split()[0]}
    for name in ['flowkit', 'flowio', 'flowutils', 'numpy', 'scipy', 'matplotlib', 'plotly']:
        try:
            ans[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            pass
    return ans



RAW_DEFINITION = (
    'FlowKit preprocess=True: gain/lin-log/time preprocessing; '
    'no compensation or display transform.'
)
SUPPORTED_TRANSFORMS = frozenset({'linear', 'log10', 'asinh', 'logicle'})
ASSET_FILES = {
    'STYLE': 'report.css', 'QUADRANT': 'quadrant.js', 'ENGINE': 'engine.js', 'WORKER': 'worker.js',
    'COMPOVERVIEW': 'compensation-overview.js', 'POPVIEWS': 'population-views.js', 'DIALOGS': 'dialogs.js',
    'DISPLAYLABELS': 'display-labels.js', 'HIGHLIGHTMODE': 'highlight-mode.js',
    'MATRIXEDITOR': 'matrix-editor.js', 'COMPSHEET': 'compensation-sheet.js',
    'WORKBENCHCORE': 'workbench-core.js', 'TREECAMERA': 'tree-camera.js', 'BOARDLAYOUT': 'board-layout.js',
    'PLOT': 'plot.js', 'STATS': 'stats.js', 'WORKSPACE': 'workspace.js', 'TREE': 'tree.js',
    'PLOTBOARD': 'plotboard.js', 'FCSPARSER': 'fcs-parser.js', 'FCSIMPORT': 'fcs-import.js',
    'GROUPUMAP': 'group-umap.js', 'SUBSETANALYSIS': 'subset-analysis.js', 'LAYOUTPICKER': 'layout-picker.js',
    'EMBEDDINGGATES': 'embedding-gates.js', 'UMAPVIEW': 'umap-view.js', 'MERGEFIGURE': 'merge-figure.js', 'MERGEANALYSIS': 'merge-analysis.js',
    'LAYOUTMODEL': 'layout-model.js', 'LAYOUTEDITOR': 'layout-editor.js',
    'AUTOCOMP': 'autocomp.js', 'COMPENSATION': 'compensation.js', 'ADVANCED': 'advanced.js',
    'UMAPVENDOR': 'vendor/umap-js.min.js', 'UMAPWORKER': 'umap-worker.js',
    'NOTICES': 'vendor/THIRD_PARTY.txt', 'WORKBENCHUI': 'workbench-ui.js', 'APP': 'app.js',
}
TOKENS = frozenset({'TITLE', 'META', 'STATE', 'EVENTS', *ASSET_FILES})
TOKEN_PATTERN = re.compile(r'@@([A-Z][A-Z0-9_]*)@@')


class HtmlReportError(ValueError):
    """A report could not be produced; failure details remain available to callers."""

    def __init__(self, message, *, failures=None, warnings=None):
        super().__init__(message)
        self.failures = list(failures or [])
        self.warnings = list(warnings or [])


class _ChannelSelectionError(ValueError):
    """A command-level channel filter would silently discard required data."""


def safe_json(value):
    """Serialize JSON safely inside HTML script data elements, including </script>."""
    text = json.dumps((core.clean_json if core is not None else _clean_json)(value),
                      ensure_ascii=False, allow_nan=False, separators=(',', ':'))
    return text.translate(str.maketrans({
        '<': r'\u003c', '>': r'\u003e', '&': r'\u0026',
        '\u2028': r'\u2028', '\u2029': r'\u2029',
    }))


def pack_columns(events):
    """Return (base64_gzip, column descriptors) for a 2-D raw event array.
    Each column is contiguous and little endian, with byte offsets into the
    decompressed payload. f4 is used only when the f8 round trip is bit-exact
    (including signed zero); otherwise that entire column remains f8.
    """
    _load_core()
    values = np.asarray(events)
    if values.ndim != 2 or values.dtype.kind not in 'fiu':
        raise ValueError('Raw events must be a two-dimensional numeric array')
    if values.dtype.kind == 'f' and values.dtype.itemsize > 8:
        raise ValueError('Raw events wider than float64 cannot be packed losslessly')
    if values.dtype.kind in 'iu' and np.any(np.abs(values.astype(np.longdouble)) > 2**53):
        raise ValueError('Raw integer events beyond float64 exact precision are unsupported')
    descriptors, blocks, offset = [], [], 0
    for index in range(values.shape[1]):
        original = np.ascontiguousarray(values[:, index], dtype='<f8')
        with np.errstate(over='ignore', invalid='ignore'):
            narrow = original.astype('<f4')
            restored = narrow.astype('<f8')
        lossless = np.array_equal(original.view('<u8'), restored.view('<u8'))
        column = narrow if lossless else original
        blocks.append(column.tobytes(order='C'))
        descriptors.append({'dtype': 'f4' if lossless else 'f8',
                            'offset': offset, 'length': len(column)})
        offset += column.nbytes
    compressed = gzip.compress(b''.join(blocks), mtime=0)
    return base64.b64encode(compressed).decode('ascii'), descriptors


def _load_assets(asset_dir=None):
    root = Path(asset_dir) if asset_dir is not None else ROOT / 'assets' / 'report'
    needed = ['template.html', *ASSET_FILES.values()]
    missing = [name for name in needed if not (root / name).is_file()]
    if missing:
        raise FileNotFoundError(f'HTML workbench assets are incomplete in {root}: {", ".join(missing)}')
    template = (root / 'template.html').read_text(encoding='utf-8-sig')
    present = set(TOKEN_PATTERN.findall(template))
    if present != TOKENS:
        raise ValueError(f'HTML template placeholders: missing={sorted(TOKENS - present)}, '
                         f'unknown={sorted(present - TOKENS)}')
    assets = {key: (root / name).read_text(encoding='utf-8-sig')
              for key, name in ASSET_FILES.items()}
    license_dir = root / 'vendor' / 'licenses'
    if license_dir.is_dir():
        for license_path in sorted(license_dir.glob('*.LICENSE')):
            assets['NOTICES'] += '\n\n--- ' + license_path.name + ' ---\n' + license_path.read_text(encoding='utf-8-sig')
    # Embedded text blocks must not terminate their containing script element.
    assets = {key: re.sub(r'</script', r'<\\/script', value, flags=re.IGNORECASE)
              for key, value in assets.items()}
    return template, assets


# The bundled workbench is a data-free copy of the offline application. `shell`
# copies it out so a user can open a ready-to-use workbench without producing a
# report first; each copy gets its own report_id and behaves like any report.
SHELL_ASSET = 'workbench.html'
SHELL_MANIFEST = 'workbench.json'
SHELL_TITLE = 'FlowLens · 流镜'
# Bump when the blank workbench meta/state or its build logic changes: the asset
# digest cannot see Python-side edits, and a stale bundled copy must not be served.
SHELL_SCHEMA = 5
META_BLOCK = re.compile(r'(<script id="facs-meta" type="application/json">)[\s\S]*?(</script>)')


def _assets_digest(template, assets):
    """Stable fingerprint of the shell inputs; detects a stale bundled copy."""
    digest = hashlib.sha256()
    digest.update(f'shell-build-{SHELL_SCHEMA}'.encode('ascii'))
    digest.update(b'\0')
    # The build version is baked into the bundled metadata — the workbench shows it
    # as the version badge — so a copy built by another release is stale even when
    # every asset file is byte-identical. export_shell rebuilds and refreshes the
    # bundle in that case instead of serving a mislabelled copy.
    digest.update(('skill-' + VERSION).encode('ascii'))
    digest.update(b'\0')
    for key in sorted(assets):
        digest.update(key.encode('ascii'))
        digest.update(b'\0')
        digest.update(assets[key].encode('utf-8'))
        digest.update(b'\0')
    digest.update(template.encode('utf-8'))
    return digest.hexdigest()


def current_asset_digest(asset_dir=None):
    template, assets = _load_assets(asset_dir)
    return _assets_digest(template, assets)


def _shell_plan():
    # Same deterministic defaults as a report without a saved plan.
    return {'schema_version': 1, 'compensation': 'none', 'data_state': 'uncompensated',
            'panel': {}, 'transforms': {}, 'gates': [], 'statistics': [], 'plots': [], 'seed': 42}


def _page_title(title):
    # Keep the experiment name intact in metadata, downloads and figure labels.
    if title != SHELL_TITLE and not title.endswith(' — FlowLens'):
        title += ' — FlowLens'
    return html.escape(title, quote=True)


def _shell_meta(title, report_id):
    return {'format': 'facs-html-1', 'title': title, 'report_id': report_id,
            'created_utc': datetime.now(timezone.utc).isoformat(), 'versions': _versions(),
            'raw_definition': RAW_DEFINITION, 'max_events': 100000, 'seed': 42,
            'samples': [], 'failures': [], 'warnings': []}


def _shell_state():
    return {'plan': _shell_plan(),
            'ui': {'sampleId': None, 'parent': 'root', 'selected': 'root', 'x': None, 'y': None,
                   'type': 'density', 'ranges': {}, 'theme': 'light',
                   'statsDesign': {},
                   'statsOptions': {'scope': 'sample', 'gate': 'root', 'channel': None,
                                    'metric': 'percent_parent', 'metrics': ['percent_parent'],
                                    'multiChart': 'separate', 'chart': 'bar',
                                    'center': 'median', 'error': 'iqr',
                                    'paired': False, 'test': 'auto'}}}


def build_shell_html(title=SHELL_TITLE, asset_dir=None, report_id=None):
    """Render the data-free workbench; return (bytes, asset_digest)."""
    if not isinstance(title, str) or not title.strip():
        raise ValueError('title must be nonempty text')
    template, assets = _load_assets(asset_dir)
    digest = _assets_digest(template, assets)
    replacements = {**assets, 'TITLE': _page_title(title),
                    'META': safe_json(_shell_meta(title, report_id or 'shell-' + digest[:16])),
                    'STATE': safe_json(_shell_state()), 'EVENTS': ''}
    return TOKEN_PATTERN.sub(lambda match: replacements[match.group(1)], template).encode('utf-8'), digest


def _bundle_paths(bundle_dir=None):
    root = Path(bundle_dir) if bundle_dir is not None else ROOT / 'assets'
    return root / SHELL_ASSET, root / SHELL_MANIFEST


def _bundled_shell(title, asset_dir, bundle_dir):
    """Return the bundled shell bytes only when they match the current assets."""
    shell_file, manifest_file = _bundle_paths(bundle_dir)
    try:
        manifest = json.loads(manifest_file.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    if not isinstance(manifest, dict) or manifest.get('title') != title:
        return None
    if manifest.get('asset_digest') != current_asset_digest(asset_dir):
        return None
    try:
        return shell_file.read_bytes(), manifest['asset_digest']
    except OSError:
        return None


def _meta_from_text(text):
    found = META_BLOCK.search(text)
    if found is None:
        raise ValueError('Workbench HTML is missing its metadata block')
    block = re.search(r'<script id="facs-meta" type="application/json">([\s\S]*?)</script>', text)
    return json.loads(block.group(1))


def _stamp_meta(text, meta):
    """Replace only the metadata block, keeping the rest of the bundled bytes."""
    return META_BLOCK.sub(lambda m: m.group(1) + safe_json(meta) + m.group(2), text, count=1)


def export_shell(out_file, *, title=SHELL_TITLE, asset_dir=None, bundle_dir=None, rebuild=False):
    """Write a data-free workbench copy to a new file; never overwrite.

    The bundled copy is preferred when its manifest matches the current assets.
    A stale or missing bundle is rebuilt from the assets and, when the skill
    directory is writable, refreshed in place. Every copy gets a fresh report_id
    so browser drafts of different copies never mix.
    """
    destination = Path(out_file)
    if destination.exists() or destination.is_symlink():
        raise ValueError(f'Refusing to overwrite output: {destination}')
    bundled = None if rebuild else _bundled_shell(title, asset_dir, bundle_dir)
    if bundled is not None:
        text, digest = bundled[0].decode('utf-8'), bundled[1]
        source = 'bundled'
    else:
        content, digest = build_shell_html(title=title, asset_dir=asset_dir)
        text, source = content.decode('utf-8'), 'rebuilt'
        # A custom title is a one-off copy; only the canonical title refreshes the bundle.
        if title == SHELL_TITLE:
            shell_file, manifest_file = _bundle_paths(bundle_dir)
            try:
                shell_file.parent.mkdir(parents=True, exist_ok=True)
                shell_file.write_bytes(content)
                (shell_file.parent / f'workbench-{VERSION}.html').write_bytes(content)
                manifest_file.write_text(json.dumps({'asset_digest': digest, 'title': title,
                                                     'bytes': len(content)}, ensure_ascii=False) + '\n',
                                         encoding='utf-8')
                source = 'rebuilt+bundled'
            except OSError:
                pass
    report_id = uuid.uuid4().hex
    meta = _meta_from_text(text)
    meta['report_id'] = report_id
    meta['created_utc'] = datetime.now(timezone.utc).isoformat()
    meta['title'] = title
    content = _stamp_meta(text, meta).encode('utf-8')
    destination = destination.resolve()
    _write_new(destination, content)
    return {'out_file': str(destination), 'bytes': len(content), 'source': source,
            'asset_digest': digest, 'samples': 0, 'report_id': report_id}


def _channel_range(metadata, index):
    try:
        value = float(metadata.get(f'p{index + 1}r'))
    except (TypeError, ValueError, OverflowError):
        return None
    return value if math.isfinite(value) and value > 0 else None


def _channel_filter_metadata(metadata, index):
    """Read only explicit PnF bandpass centers; optional optics never affect raw."""
    text = metadata.get(f'p{index + 1}f')
    if not isinstance(text, str):
        return {}
    match = re.fullmatch(
        r'([0-9]+(?:\.[0-9]+)?)[ \t]*/[ \t]*([0-9]+(?:\.[0-9]+)?)(?:[ \t]*BP)?',
        text.strip(), flags=re.IGNORECASE | re.ASCII)
    if match is None:
        return {}
    center, width = map(float, match.groups())
    if (math.isfinite(center) and math.isfinite(width) and 200 <= center <= 2000
            and width > 0 and center - width / 2 > 0):
        return {'filterCenterNm': center}
    return {}


def _acquisition_metadata(sample, metadata):
    """Keep acquisition fields for explicit control compatibility review."""
    def gain(index):
        try:
            value = float(metadata.get(f'p{index + 1}g', 1))
        except (TypeError, ValueError):
            return None
        return value if math.isfinite(value) else None

    def scale(index):
        try:
            values = [float(v) for v in str(metadata.get(f'p{index + 1}e', '0,0')).split(',')]
            return values if len(values) == 2 and all(math.isfinite(v) for v in values) else None
        except (TypeError, ValueError):
            return None

    def bits(index):
        try:
            value = float(metadata.get(f'p{index + 1}b'))
        except (TypeError, ValueError, OverflowError):
            return None
        return int(value) if math.isfinite(value) and value > 0 and value == int(value) else None

    lasers = {}
    for key, value in metadata.items():
        if not isinstance(key, str) or not key.startswith('laser'):
            continue
        suffix = key[len('laser'):]
        number_text = ''.join(ch for ch in suffix if ch.isdigit())
        field = suffix[len(number_text):]
        if not number_text or field not in ('name', 'delay', 'asf'):
            continue
        lasers.setdefault(int(number_text), {})[field] = value
    laser_rows = [{'name': row.get('name'), 'delay': row.get('delay'), 'asf': row.get('asf')}
                  for _, row in sorted(lasers.items())
                  if any(row.get(key) is not None for key in ('name', 'delay', 'asf'))]

    def channel_row(index, pnn):
        row = {'pnn': pnn,
               'pns': sample.pns_labels[index] if index < len(sample.pns_labels) else '',
               'pnr': _channel_range(metadata, index), 'pnb': bits(index),
               'png': gain(index), 'pne': scale(index), 'pnv': metadata.get(f'p{index + 1}v'),
               'pnf': metadata.get(f'p{index + 1}f')}
        row.update(_channel_filter_metadata(metadata, index))
        return row

    return {'cytometer': metadata.get('cyt'), 'cytometerConfig': metadata.get('cytometer config name'),
            'creator': metadata.get('creator'), 'operator': metadata.get('op'),
            'experiment': metadata.get('experiment name'), 'tube': metadata.get('tube name'),
            'threshold': metadata.get('threshold'), 'settings': metadata.get('settings'),
            'date': metadata.get('date'), 'beginTime': metadata.get('btim'), 'endTime': metadata.get('etim'),
            'timestep': metadata.get('timestep'), 'datatype': metadata.get('datatype'),
            'byteord': metadata.get('byteord'), 'lasers': laser_rows,
            'channels': [channel_row(i, pnn) for i, pnn in enumerate(sample.pnn_labels)]}


def _embedded_spillover(sample, metadata):
    text = metadata.get('spillover') or metadata.get('spill')
    if not text:
        return None
    parts = [part.strip() for part in str(text).split(',')]
    try:
        count = int(parts[0])
        detectors = parts[1:count + 1]
        if count <= 0 or len(parts) != 1 + count + count * count or len(set(detectors)) != count:
            raise ValueError('invalid dimensions or duplicate detectors')
        matrix = np.asarray(parts[count + 1:], dtype=float).reshape(count, count)
        if not np.all(np.isfinite(matrix)) or np.linalg.matrix_rank(matrix) != count:
            raise ValueError('matrix must be finite and nonsingular')
        for detector in detectors:
            if detector not in sample.pnn_labels:
                raise ValueError('detectors must use exact physical PnN labels')
            core.resolve_channel(sample, detector, {})
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError(f'Invalid embedded SPILL/SPILLOVER: {exc}') from exc
    return {'detectors': detectors, 'matrix': matrix.tolist()}


def _required_labels(plan):
    labels = list(plan['panel']) + list(plan['transforms'])
    for gate in plan['gates']:
        labels.extend(dimension['channel'] for dimension in gate.get('dimensions', []))
    labels.extend(statistic['channel'] for statistic in plan['statistics'])
    for plot in plan['plots']:
        labels.extend(plot[key] for key in ('x', 'y') if plot.get(key))
    return list(dict.fromkeys(labels))


def _selected_channels(sample, plan, requested, spillover):
    labels = list(sample.pnn_labels)
    if not labels or len(set(labels)) != len(labels) or any(not str(label).strip() for label in labels):
        raise ValueError('HTML reports require distinct, nonempty PnN channel labels')
    for alias in plan['panel']:
        if alias in labels and core.resolve_channel(sample, alias, plan) != labels.index(alias):
            raise ValueError(f'HTML plan panel alias shadows physical PnN {alias}; use a distinct alias')
    if isinstance(plan['compensation'], dict):
        if any(detector not in labels for detector in plan['compensation']['detectors']):
            raise ValueError('HTML explicit compensation detectors must use exact physical PnN labels')
    if requested is None:
        selected = list(range(len(labels)))
    else:
        selected = [core.resolve_channel(sample, label, plan) for label in requested]
        if len(set(selected)) != len(selected):
            raise _ChannelSelectionError('--channels resolves more than once to the same physical channel')
    required = {core.resolve_channel(sample, label, plan) for label in _required_labels(plan)}
    detectors = list(spillover['detectors']) if spillover else []
    if isinstance(plan['compensation'], dict):
        detectors.extend(plan['compensation']['detectors'])
    required.update(core.resolve_channel(sample, detector, {}) for detector in detectors)
    omitted = required - set(selected)
    if omitted:
        names = ', '.join(labels[index] for index in sorted(omitted))
        raise _ChannelSelectionError(f'--channels omits channels required by the plan or spillover: {names}')
    transformed = [core.resolve_channel(sample, label, plan) for label in plan['transforms']]
    if len(set(transformed)) != len(transformed):
        raise ValueError('Multiple transforms resolve to the same channel')
    if plan['compensation'] == 'embedded' and spillover is None:
        raise ValueError('Embedded compensation requested but no SPILL/SPILLOVER exists')
    return selected


def _default_plan(sample, metadata, indices, compensation, seed):
    transforms = {}
    for index in indices:
        name = sample.pnn_labels[index]
        if re.match(r'^(?:FSC|SSC)(?:[- _]|$)', name, flags=re.IGNORECASE):
            continue
        transforms[name] = {'type': 'logicle', 'T': _channel_range(metadata, index) or 262144,
                            'W': .5, 'M': 4.5, 'A': 0}
    return core.load_plan({'compensation': compensation, 'transforms': transforms, 'seed': seed})


def _validate_supported(plan):
    unsupported = {label: spec['type'] for label, spec in plan['transforms'].items()
                   if spec['type'] not in SUPPORTED_TRANSFORMS}
    if unsupported:
        raise ValueError('Offline HTML supports only linear/log10/asinh/logicle transforms; '
                         f'unsupported transforms: {unsupported}. No approximation was applied.')


def _write_new(path, content):
    """Use exclusive creation; never replace an existing output, even in a race."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('xb') as handle:
        try:
            handle.write(content)
        except BaseException:
            handle.close()
            path.unlink(missing_ok=True)
            raise


def export_html(inputs, out_file, plan=None, *, max_events=100000,
                title=SHELL_TITLE, compensation=None, channels=None,
                seed=None, recursive=True, asset_dir=None):
    """Create a single offline HTML file; return counts, failures and warnings.

    `inputs` accepts FCS files/directories, `plan` accepts a path or a plan object.
    `max_events=0` embeds all events. Per-sample sampling uses sorted choice with a
    fixed seed. `seed=None` uses the plan seed (42 without a plan). An explicit
    compensation flag must agree with an existing plan. `sampled_count` counts
    samples that were truncated, not events. `asset_dir` is an optional local
    asset bundle override. All-failed inputs raise HtmlReportError with details
    and do not create an HTML file; individual failed samples remain in meta.
    """
    _load_core()
    from workspace_batch import load_single_plan
    if isinstance(inputs, (str, Path)):
        inputs = [inputs]
    if isinstance(max_events, bool) or not isinstance(max_events, (int, np.integer)) or max_events < 0:
        raise ValueError('max_events must be a nonnegative integer (0 means all events)')
    if not isinstance(title, str) or not title.strip():
        raise ValueError('title must be nonempty text')
    if compensation not in (None, 'none', 'embedded'):
        raise ValueError('compensation must be none or embedded')
    if channels is not None:
        if isinstance(channels, str):
            raise ValueError('channels must be a sequence of channel labels, not a string')
        channels = list(channels)
        if not channels or any(not isinstance(label, str) or not label for label in channels):
            raise ValueError('channels must contain nonempty channel labels')
    requested_destination = Path(out_file)
    if requested_destination.exists() or requested_destination.is_symlink():
        raise ValueError(f'Refusing to overwrite output: {requested_destination}')
    destination = requested_destination.resolve()
    saved_plan = plan is not None
    active_plan = load_single_plan(plan)
    if saved_plan and compensation is not None and active_plan['compensation'] != compensation:
        raise ValueError('--compensation conflicts with the existing plan; its compensation was not changed')
    if seed is None:
        seed = active_plan['seed']
    if isinstance(seed, bool) or not isinstance(seed, (int, np.integer)) or seed < 0:
        raise ValueError('seed must be a nonnegative integer')
    seed, max_events = int(seed), int(max_events)
    # Without an explicit flag the report follows the acquisition: a file that
    # carries SPILL/SPILLOVER is compensated with it, everything else stays raw.
    # --compensation none keeps forcing raw data.
    default_compensation = compensation if compensation is not None else None
    _validate_supported(active_plan)
    template, assets = _load_assets(asset_dir)
    paths = core.collect_paths(inputs, recursive=recursive)
    if not paths:
        raise HtmlReportError('No FCS files found; no HTML report was created')
    names = [path.name for path in paths]
    ambiguous = {name for name in names if names.count(name) > 1 and name in active_plan['samples']}
    if ambiguous:
        raise ValueError(f'Ambiguous basename sample labels: {sorted(ambiguous)}; '
                         'use full path or path-hash sample_id')
    samples, event_blocks, failures, warnings = [], [], [], []
    default_signature = None
    auto_compensation_noted = False
    sampled_count = 0
    for position, path in enumerate(paths, 1):
        try:
            before = core.fingerprint(path)
            sample = core.load_sample(path)
            metadata = sample.get_metadata()
            spillover = _embedded_spillover(sample, metadata)
            indices = _selected_channels(sample, active_plan, channels, spillover)
            candidate_plan = active_plan
            if not saved_plan:
                data_state = active_plan.get('data_state') or 'uncompensated'
                effective_compensation = default_compensation
                if effective_compensation is None:
                    effective_compensation = 'embedded' if spillover is not None and data_state != 'already_compensated' else 'none'
                proposed = _default_plan(sample, metadata, indices, effective_compensation, seed)
                signature = (frozenset(sample.pnn_labels[index] for index in indices), proposed['transforms'])
                if default_signature is not None and signature != default_signature:
                    raise ValueError('Incompatible default report panel or fluorescence ranges; '
                                     'use a separate report or provide an explicit compatible plan')
                candidate_plan = proposed
                if effective_compensation == 'embedded' and not auto_compensation_noted:
                    auto_compensation_noted = True
                    warnings.append(f'{path.name}: embedded SPILL/SPILLOVER detected; compensation is '
                                    'enabled by default (pass --compensation none to keep raw values).')
                # Also validate an explicitly enabled embedded compensation for the first sample.
                _selected_channels(sample, candidate_plan, channels, spillover)
            raw = np.asarray(sample.get_events(source='raw'))
            if raw.ndim != 2 or raw.shape[1] != len(sample.pnn_labels):
                raise ValueError('Raw event matrix shape does not match the channel labels')
            total_count = int(raw.shape[0])
            if int(sample.event_count) != total_count:
                raise ValueError('Raw event count does not match the sample metadata')
            if max_events and total_count > max_events:
                draw = np.sort(np.random.default_rng(seed).choice(total_count, max_events, replace=False))
                subset = raw[np.ix_(draw, indices)]
            else:
                subset = raw[:, indices]
            payload, descriptors = pack_columns(subset)
            column_metadata = [
                {'pnn': sample.pnn_labels[index],
                 'pns': sample.pns_labels[index] if index < len(sample.pns_labels) else '',
                 'range': _channel_range(metadata, index),
                 **_channel_filter_metadata(metadata, index), **descriptor}
                for index, descriptor in zip(indices, descriptors)
            ]
            after = core.fingerprint(path)
            if before != after:
                raise RuntimeError('Input file changed during HTML packing (SHA256/size/mtime mismatch)')
            identifier = core.unique_sample_id(path)
            # Display names carry a three-digit prefix so same-named files stay distinct.
            display_name = f'{position:03d}_{path.name}'
            row = {'id': identifier, 'name': display_name, 'total_count': total_count,
                   'event_count': int(subset.shape[0]), 'channels': column_metadata,
                   'spillover': spillover, 'acquisition': _acquisition_metadata(sample, metadata),
                   'representation': {'version': 1, 'preprocessing': 'flowkit-preprocess-v1',
                                      'scope': 'all' if int(subset.shape[0]) == total_count else 'subset',
                                      'event_count': int(subset.shape[0]), 'total_count': total_count,
                                      'channels': [sample.pnn_labels[i] for i in indices],
                                      'seed': seed if int(subset.shape[0]) < total_count else None},
                   'source': {key: before[key] for key in ('sha256', 'size', 'path')},
                   'labels': core._sample_labels(path, candidate_plan)}
            samples.append(row)
            event_blocks.append(f'<script id="events-{html.escape(identifier, quote=True)}" '
                                f'type="application/octet-stream">{payload}</script>')
            if not saved_plan and default_signature is None:
                active_plan, default_signature = candidate_plan, signature
            if candidate_plan['compensation'] == 'none' and spillover and candidate_plan['data_state'] != 'already_compensated':
                warnings.append(f'{identifier}: embedded SPILL/SPILLOVER exists but compensation is disabled by the plan.')
            if row['event_count'] < total_count:
                sampled_count += 1
                warnings.append(f'{identifier}: embedded {row["event_count"]} of {total_count} events; '
                                'browser gate counts and statistics use this fixed subset, not the full acquisition.')
            if not np.all(np.isfinite(subset)):
                warnings.append(f'{identifier}: raw non-finite values are preserved; inspect affected channels.')
        except _ChannelSelectionError:
            raise
        except Exception as exc:
            failures.append({'file': str(path), 'error_type': type(exc).__name__, 'error': str(exc)})
    if not samples:
        raise HtmlReportError('All FCS samples failed; no HTML report was created',
                              failures=failures, warnings=warnings)
    first = samples[0]
    channel_names = [channel['pnn'] for channel in first['channels']]
    state = {'plan': active_plan, 'ui': {
        'sampleId': first['id'], 'parent': 'root', 'selected': 'root',
        'x': 'FSC-A' if 'FSC-A' in channel_names else channel_names[0],
        'y': 'SSC-A' if 'SSC-A' in channel_names else channel_names[min(1, len(channel_names) - 1)],
        'type': 'density', 'ranges': {}, 'theme': 'light',
    }}
    if isinstance(active_plan.get('html_ui'), dict):
        state['ui'].update(active_plan['html_ui'])
        if state['ui'].get('sampleId') not in {s['id'] for s in samples}:
            state['ui']['sampleId'] = first['id']
        # Per-browser viewing preferences have their own defaults; an older plan
        # must not pin them in a new report.
        for legacy in ('autoFillSubplots', 'treeOrientation'):
            state['ui'].pop(legacy, None)
        plan_ui = state['plan'].get('html_ui') if isinstance(state['plan'], dict) else None
        if isinstance(plan_ui, dict) and any(key in plan_ui for key in ('autoFillSubplots', 'treeOrientation')):
            state['plan'] = {**state['plan'],
                             'html_ui': {k: v for k, v in plan_ui.items()
                                         if k not in ('autoFillSubplots', 'treeOrientation')}}
    meta = {'format': 'facs-html-1', 'title': title, 'report_id': uuid.uuid4().hex,
            'created_utc': datetime.now(timezone.utc).isoformat(), 'versions': _versions(),
            'raw_definition': RAW_DEFINITION, 'max_events': max_events, 'seed': seed,
            'samples': samples, 'failures': failures, 'warnings': warnings}
    replacements = {**assets, 'TITLE': _page_title(title), 'META': safe_json(meta),
                    'STATE': safe_json(state), 'EVENTS': '\n'.join(event_blocks)}
    # A single pass prevents titles/JSON/assets that contain @@TOKENS@@ from
    # becoming executable template replacements.
    rendered = TOKEN_PATTERN.sub(lambda match: replacements[match.group(1)], template)
    content = rendered.encode('utf-8')
    _write_new(destination, content)
    return {'out_file': str(destination), 'bytes': len(content), 'sample_count': len(samples),
            'sampled_count': sampled_count,
            'embedded_event_count': sum(sample['event_count'] for sample in samples),
            'total_event_count': sum(sample['total_count'] for sample in samples),
            'failures': failures, 'warnings': warnings}


# A descriptive alias for programmatic callers; the CLI uses export_html.
build_html_report = export_html
