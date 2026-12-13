"""Local, explicit and reproducible FCS analysis. Raw files are never modified."""
from __future__ import annotations

import csv
import hashlib
import importlib.metadata
import json
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import flowio
import flowkit as fk

from facs_version import VERSION
ROOT = Path(__file__).resolve().parents[1]
SPACES = {'raw', 'comp', 'transformed'}


def clean_json(value):
    if isinstance(value, dict):
        return {str(k): clean_json(v) for k, v in value.items()}
    if isinstance(value, (tuple, list)):
        return [clean_json(v) for v in value]
    if isinstance(value, np.ndarray):
        return clean_json(value.tolist())
    if isinstance(value, np.generic):
        return clean_json(value.item())
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, Path):
        return str(value)
    return value


def write_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(clean_json(data), ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')


def safe_name(text):
    return (re.sub(r'[^\w.\-]+', '_', str(text), flags=re.UNICODE).strip('._') or 'sample')[:100]


def unique_sample_id(path):
    p = Path(path).resolve()
    return safe_name(p.stem) + '_' + hashlib.sha256(str(p).encode('utf-8')).hexdigest()[:10]


def fingerprint(path):
    p = Path(path).resolve()
    digest = hashlib.sha256()
    with p.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            digest.update(chunk)
    return {'path': str(p), 'size': p.stat().st_size, 'mtime_ns': p.stat().st_mtime_ns, 'sha256': digest.hexdigest()}


def versions():
    ans = {'skill': VERSION, 'python': sys.version.split()[0]}
    for name in ['flowkit', 'flowio', 'flowutils', 'numpy', 'scipy', 'matplotlib', 'plotly']:
        try:
            ans[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            pass
    return ans


def machines():
    data = json.loads((ROOT / 'references' / 'machines.json').read_text(encoding='utf-8'))
    return data


def instrument_context(cytometer, machine=None):
    profiles = machines()['profiles']
    text = re.sub(r'[^a-z0-9]', '', str(cytometer or '').lower())
    candidates = []
    if 'fortessa' in text:
        candidates = ['lsrfortessa_x20'] if 'x20' in text else ['lsrfortessa', 'lsrfortessa_x20']
    elif 'fusion' in text:
        candidates = ['facsaria_fusion']
    elif 'ariaiii' in text or 'aria3' in text:
        candidates = ['facsaria_iii']
    warnings = []
    if machine and machine not in profiles:
        raise ValueError(f'Unknown machine profile: {machine}; choose one of {list(profiles)}')
    if machine and candidates and machine not in candidates:
        warnings.append(f'Requested machine {machine} conflicts with FCS CYT={cytometer}; confirm actual instrument before comparison.')
    if len(candidates) > 1 and not machine:
        warnings.append('FCS CYT alone cannot distinguish Fortessa configurations; specify the actual profile for optical interpretation.')
    return {'requested_profile': machine, 'fcs_cytometer': cytometer, 'candidate_profiles': candidates,
            'reference': profiles.get(machine) if machine else None, 'warnings': warnings,
            'policy': 'Optical profile informs channel interpretation only. Exact FCS channel + experiment panel are required; intensities are not normalized across machines.'}


def validate_fcs_header(path):
    with Path(path).open('rb') as handle:
        prefix = handle.read(512)
    if not prefix.startswith(b'FCS'):
        if b'<Workspace' in prefix or prefix.lstrip().startswith(b'<?xml'):
            raise ValueError('File extension is .fcs but content is XML (possibly a FlowJo workspace). Use wsp-inspect/wsp-analyze; do not rename or modify the original.')
        raise ValueError('File is not an FCS stream: missing FCS header. Inspect original format; no offset repair was applied.')


def load_sample(path):
    p = Path(path).resolve()
    if p.suffix.lower() != '.fcs' or not p.is_file():
        raise ValueError(f'Expected an existing FCS file: {p}')
    validate_fcs_header(p)
    # Strict offsets: never retry using ignore_offset_error silently.
    return fk.Sample(str(p), sample_id=unique_sample_id(p), compensation=None, preprocess=True)


def inspect_fcs(path, machine=None):
    p = Path(path).resolve()
    validate_fcs_header(p)
    flow = flowio.FlowData(str(p), only_text=True)
    meta = flow.text
    channels = []
    for i in range(1, flow.channel_count + 1):
        ch = flow.channels[i]
        channels.append({'index': i - 1, 'number': i, 'pnn': ch.get('pnn', ''), 'pns': ch.get('pns', ''),
                         'range': meta.get(f'p{i}r'), 'gain': meta.get(f'p{i}g'),
                         'voltage': meta.get(f'p{i}v'), 'amplification': meta.get(f'p{i}e')})
    spill = meta.get('spillover') or meta.get('spill')
    return {'path': str(p), 'sample_id': unique_sample_id(p), 'fcs_version': flow.version,
            'event_count': flow.event_count, 'channel_count': flow.channel_count, 'channels': channels,
            'cytometer': meta.get('cyt'), 'cytometer_serial': meta.get('cytsn'), 'date': meta.get('date'),
            'begin_time': meta.get('btim'), 'end_time': meta.get('etim'),
            'specimen': meta.get('src'), 'sample_name': meta.get('smno') or meta.get('tube name'),
            'embedded_spillover': spill, 'machine_requested': machine, 'instrument': instrument_context(meta.get('cyt'), machine),
            'machine_note': 'Reference profile only; actual PnN/PnS and experiment panel determine channel mapping.',
            'metadata': meta}


def _finite(v, label):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise ValueError(f'{label} must be a finite number')


def load_plan(path_or_dict=None):
    if path_or_dict is None:
        p = {}
    elif isinstance(path_or_dict, (str, Path)):
        p = json.loads(Path(path_or_dict).read_text(encoding='utf-8-sig'))
    else:
        p = json.loads(json.dumps(path_or_dict, allow_nan=False))
    if not isinstance(p, dict):
        raise ValueError('Plan must be a JSON object')
    defaults = {'schema_version': 1, 'compensation': 'none', 'transforms': {}, 'panel': {}, 'gates': [],
                'statistics': [], 'plots': [], 'seed': 42, 'data_state': 'uncompensated', 'samples': {}}
    for k, v in defaults.items():
        p.setdefault(k, v)
    if p['schema_version'] != 1:
        raise ValueError('Only plan schema_version=1 is supported')
    if p['data_state'] not in {'uncompensated', 'already_compensated'}:
        raise ValueError('data_state must be uncompensated or already_compensated')
    c = p['compensation']
    if not (isinstance(c, str) and c in {'none', 'embedded'}) and not isinstance(c, dict):
        raise ValueError('compensation must be none, embedded or a matrix object')
    if p['data_state'] == 'already_compensated' and c != 'none':
        raise ValueError('Double compensation refused: data_state is already_compensated')
    if isinstance(c, dict):
        ds = c.get('detectors', [])
        a = np.asarray(c.get('matrix', []), dtype=float)
        if not ds or len(set(ds)) != len(ds) or a.shape != (len(ds), len(ds)) or not np.all(np.isfinite(a)):
            raise ValueError('Compensation needs distinct detectors and a finite square spillover matrix')
        if np.linalg.matrix_rank(a) != len(ds):
            raise ValueError('Spillover matrix is singular')
    for field in ['panel', 'transforms', 'samples']:
        if not isinstance(p[field], dict):
            raise ValueError(f'{field} must be an object')
    if any(not isinstance(v, dict) for v in p['samples'].values()):
        raise ValueError('Every samples entry must be a labels object')
    for field in ['gates', 'statistics', 'plots']:
        if not isinstance(p[field], list) or any(not isinstance(v, dict) for v in p[field]):
            raise ValueError(f'{field} must be a list of objects')
    if not isinstance(p['seed'], int):
        raise ValueError('seed must be an integer')
    for label, spec in p['transforms'].items():
        if not isinstance(spec, dict) or spec.get('type') not in {'logicle', 'asinh', 'linear', 'log10', 'biex', 'hyperlog'}:
            raise ValueError(f'Unknown transform for {label}')
        for key, value in spec.items():
            if key != 'type':
                _finite(value, f'transform {label}.{key}')
        typ = spec['type']
        if typ in {'logicle', 'hyperlog'}:
            t,w,m,a = spec.get('T',262144),spec.get('W',.5),spec.get('M',4.5),spec.get('A',0)
            if t <= 0 or m <= 0 or w < 0 or w > m/2 or a < -w or a > m-2*w or (typ == 'hyperlog' and w <= 0):
                raise ValueError(f'{typ} invalid domain: require T>0, M>0, 0<=W<=M/2, -W<=A<=M-2W; Hyperlog requires W>0')
        if typ == 'biex' and (spec.get('width',-10)>=0 or spec.get('negative',0)<0 or spec.get('positive',4.41854)<=0 or spec.get('max_value',262144)<=0):
            raise ValueError('biex requires width<0, negative>=0, positive>0 and max_value>0')
        if spec['type'] == 'asinh' and spec.get('cofactor', 150) <= 0:
            raise ValueError('asinh cofactor must be positive')
        if spec['type'] == 'linear' and spec.get('scale', 1) == 0:
            raise ValueError('linear scale must be nonzero')
    ids = {'root'}
    for g in p['gates']:
        ident = g.get('id')
        if not isinstance(ident, str) or not ident.strip() or ident in ids:
            raise ValueError(f'Gate ID must be unique and cannot be root: {ident}')
        parent = g.setdefault('parent', 'root')
        if parent not in ids:
            raise ValueError(f'Gate {ident}: parent must exist earlier: {parent}')
        if g.setdefault('space', 'raw') not in SPACES:
            raise ValueError(f'Gate {ident}: invalid space')
        typ = g.get('type')
        ds = g.get('dimensions', [])
        if typ == 'boolean':
            op = g.get('operator')
            refs = g.get('refs', [])
            if op not in {'and', 'or', 'not'} or not refs or any(r not in ids for r in refs):
                raise ValueError(f'Gate {ident}: invalid Boolean operator or prior references')
            if op == 'not' and len(refs) != 1:
                raise ValueError('Boolean not needs exactly one reference')
        elif typ == 'quadrant':
            if (not isinstance(ds, list) or len(ds) != 2
                    or any(not isinstance(d, dict) or not isinstance(d.get('channel'), str)
                           or not d['channel'].strip() for d in ds)):
                raise ValueError(f'Gate {ident}: quadrant needs exactly two channel dimensions')
            if ds[0]['channel'] == ds[1]['channel']:
                raise ValueError('Duplicate gate dimensions')
            from quadrant_geometry import normalize_quadrant
            g['quadrant'] = normalize_quadrant(g.get('quadrant'))
        elif typ in {'rectangle', 'polygon', 'ellipse'}:
            if not ds or any(not isinstance(d.get('channel'), str) for d in ds):
                raise ValueError(f'Gate {ident}: dimensions need channel strings')
            if len({d['channel'] for d in ds}) != len(ds):
                raise ValueError('Duplicate gate dimensions')
            if typ == 'rectangle':
                for d in ds:
                    for bound in ['min', 'max']:
                        if d.get(bound) is not None:
                            _finite(d[bound], f'{ident}.{bound}')
                    if d.get('min') is not None and d.get('max') is not None and d['min'] >= d['max']:
                        raise ValueError('Gate min must be below max')
            if typ in {'polygon', 'ellipse'} and len(ds) != 2:
                raise ValueError(f'{typ} gate must have exactly two dimensions')
            if typ == 'polygon':
                a = np.asarray(g.get('vertices', []), dtype=float)
                if a.ndim != 2 or a.shape[1:] != (2,) or len(a) < 3 or not np.all(np.isfinite(a)):
                    raise ValueError('Polygon requires >=3 finite 2D vertices')
            if typ == 'ellipse':
                a = np.asarray(g.get('covariance', []), dtype=float)
                center = np.asarray(g.get('center', []), dtype=float)
                if a.shape != (2, 2) or center.shape != (2,) or not np.all(np.isfinite(a)) or not np.all(np.isfinite(center)):
                    raise ValueError('Ellipse requires center and finite 2x2 covariance')
                if not np.allclose(a, a.T) or np.any(np.linalg.eigvalsh(a) <= 0) or g.get('distance_square', 1) <= 0:
                    raise ValueError('Ellipse covariance must be positive definite')
        else:
            raise ValueError(f'Unsupported gate type: {typ}')
        ids.add(ident)
    for st in p['statistics']:
        if st.get('gate', 'root') not in ids or st.get('space', 'raw') not in SPACES:
            raise ValueError('Statistic references an unknown gate or space')
        if not isinstance(st.get('channel'), str):
            raise ValueError('Statistic needs a channel')
        if st.get('denominator', 'root') not in ids:
            raise ValueError('Unknown reference denominator')
    for plot in p['plots']:
        if plot.get('gate', 'root') not in ids or plot.get('space', 'transformed') not in SPACES:
            raise ValueError('Plot references an unknown gate or space')
        if plot.get('type', 'scatter') not in {'scatter', 'histogram'} or not plot.get('x'):
            raise ValueError('Plot type must be scatter or histogram, with x channel')
        if plot.get('type', 'scatter') == 'scatter' and not plot.get('y'):
            raise ValueError('Scatter needs y channel')
    return p


def resolve_channel(sample, label, plan=None):
    plan = plan or {}
    target = plan.get('panel', {}).get(label, label)
    if isinstance(target, dict):
        target = target.get('channel')
    if not isinstance(target, str):
        raise ValueError(f'Invalid panel mapping for {label}')
    pnn = list(sample.pnn_labels)
    pns = list(sample.pns_labels)
    matches = [i for i, n in enumerate(pnn) if n == target]
    if not matches:
        matches = [i for i, n in enumerate(pns) if n and n == target]
    if len(matches) != 1:
        raise ValueError(f'Channel {label!r} -> {target!r}: expected one match, got {len(matches)}; PnN={pnn}')
    return matches[0]


def _compensated(sample, plan):
    raw = sample.get_events(source='raw')
    c = plan['compensation']
    if c == 'none':
        return raw
    if isinstance(c, str):
        md = sample.get_metadata()
        spill = md.get('spillover') or md.get('spill')
        if not spill:
            raise ValueError('Embedded compensation requested but no SPILL/SPILLOVER exists')
        parts = [x.strip() for x in spill.split(',')]
        n = int(parts[0])
        detectors = parts[1:n + 1]
        if n <= 0 or len(parts) != 1+n+n*n or len(set(detectors)) != n:
            raise ValueError('Embedded spillover has invalid dimensions or duplicate detector labels')
        values = np.asarray(parts[n+1:], dtype=float).reshape(n,n)
        if not np.all(np.isfinite(values)) or np.linalg.matrix_rank(values) != n:
            raise ValueError('Embedded spillover must be finite and nonsingular')
        for detector in detectors:
            resolve_channel(sample, detector, {})
        matrix = fk.Matrix(values, detectors=detectors)
    else:
        detectors = c['detectors']
        for detector in detectors:
            resolve_channel(sample, detector, {})
        matrix = fk.Matrix(np.asarray(c['matrix'], dtype=float), detectors=detectors)
    sample.apply_compensation(matrix)
    return sample.get_events(source='comp')


def _transform(values, spec):
    values = np.asarray(values, dtype=float)
    finite = np.isfinite(values)
    if not np.all(finite):
        result = np.full(values.shape, np.nan, dtype=float)
        if np.any(finite):
            result[finite] = _transform(values[finite], spec)
        return result
    typ = spec['type']
    if typ == 'asinh':
        return np.arcsinh(values / spec.get('cofactor', 150))
    if typ == 'linear':
        return values * spec.get('scale', 1) + spec.get('offset', 0)
    if typ == 'log10':
        a = values + spec.get('offset', 1)
        out = np.full_like(a, np.nan, dtype=float)
        np.log10(a, out=out, where=a > 0)
        return out
    if typ == 'logicle':
        tr = fk.transforms.LogicleTransform(spec.get('T', 262144), spec.get('W', .5), spec.get('M', 4.5), spec.get('A', 0))
    elif typ == 'hyperlog':
        tr = fk.transforms.HyperlogTransform(spec.get('T', 262144), spec.get('W', .5), spec.get('M', 4.5), spec.get('A', 0))
    else:
        tr = fk.transforms.WSPBiexTransform(negative=spec.get('negative', 0), width=spec.get('width', -10), positive=spec.get('positive', 4.41854), max_value=spec.get('max_value', 262144))
    return tr.apply(values.reshape(-1, 1)).reshape(-1)


def event_space(sample, plan, space='raw'):
    if space not in SPACES:
        raise ValueError(f'Unknown event space {space}')
    if space == 'raw':
        return sample.get_events(source='raw')
    signature = hashlib.sha256(json.dumps({'compensation': plan['compensation'], 'transforms': plan['transforms'], 'panel': plan['panel']}, sort_keys=True).encode()).hexdigest()
    cache = getattr(sample, '_facs_cache', None)
    if cache is None or cache['signature'] != signature:
        cache = {'signature': signature, 'comp': _compensated(sample, plan)}
        sample._facs_cache = cache
    if space == 'comp':
        return cache['comp']
    if 'transformed' not in cache:
        a = cache['comp'].copy()
        resolved = set()
        for label, spec in plan['transforms'].items():
            idx = resolve_channel(sample, label, plan)
            if idx in resolved:
                raise ValueError('Multiple transforms resolve to the same channel')
            resolved.add(idx)
            a[:, idx] = _transform(a[:, idx], spec)
        cache['transformed'] = a
    return cache['transformed']


def evaluate(sample, plan):
    p = load_plan(plan)
    n = sample.get_events(source='raw').shape[0]
    masks = {'root': np.ones(n, dtype=bool)}
    from flowutils import gating
    for g in p['gates']:
        parent = masks[g['parent']]
        typ = g['type']
        if typ == 'boolean':
            refs = [masks[r] for r in g['refs']]
            if g['operator'] == 'and':
                inside = np.logical_and.reduce(refs)
            elif g['operator'] == 'or':
                inside = np.logical_or.reduce(refs)
            else:
                inside = ~refs[0]
        else:
            events = event_space(sample, p, g['space'])
            idx = [resolve_channel(sample, d['channel'], p) for d in g['dimensions']]
            v = events[:, idx]
            finite = np.all(np.isfinite(v), axis=1)
            if typ == 'rectangle':
                inside = finite.copy()
                for j, d in enumerate(g['dimensions']):
                    if d.get('min') is not None:
                        inside &= v[:, j] >= d['min']
                    if d.get('max') is not None:
                        inside &= v[:, j] < d['max']
            elif typ == 'polygon':
                inside = np.zeros(n, dtype=bool)
                inside[finite] = gating.points_in_polygon(np.asarray(g['vertices'], dtype=float), v[finite])
            elif typ == 'quadrant':
                if len(set(idx)) != 2:
                    raise ValueError('Quadrant needs two distinct actual channels')
                from quadrant_geometry import quadrant_mask
                inside = finite & quadrant_mask(g['quadrant'], v[:, 0], v[:, 1])
            else:
                delta = v - np.asarray(g['center'])
                d2 = np.einsum('ni,ij,nj->n', delta, np.linalg.inv(np.asarray(g['covariance'])), delta)
                inside = finite & (d2 <= g.get('distance_square', 1))
        masks[g['id']] = parent & inside
    return masks


def _pct(a, b):
    return 100.0 * a / b if b else None


def gate_rows(masks, plan):
    n = int(masks['root'].sum())
    rows = [{'gate': 'root', 'parent': None, 'count': n, 'parent_count': n, 'percent_parent': 100.0 if n else None, 'percent_total': 100.0 if n else None}]
    for g in plan['gates']:
        count, parent_n = int(masks[g['id']].sum()), int(masks[g['parent']].sum())
        rows.append({'gate': g['id'], 'parent': g['parent'], 'count': count, 'parent_count': parent_n,
                     'percent_parent': _pct(count, parent_n), 'percent_total': _pct(count, n)})
    return rows


def channel_statistics(values):
    a = np.asarray(values)
    finite = a[np.isfinite(a)]
    n = len(finite)
    ans = {'n': int(len(a)), 'n_finite': n, 'n_nonfinite': int(len(a) - n)}
    if n:
        ans.update({'mean': float(np.mean(finite)), 'median': float(np.median(finite)), 'std': float(np.std(finite, ddof=1)) if n > 1 else None,
                    'q01': float(np.quantile(finite, .01)), 'q05': float(np.quantile(finite, .05)), 'q25': float(np.quantile(finite, .25)),
                    'q75': float(np.quantile(finite, .75)), 'q95': float(np.quantile(finite, .95)), 'q99': float(np.quantile(finite, .99)),
                    'min': float(finite.min()), 'max': float(finite.max()),
                    'geometric_mean': float(np.exp(np.mean(np.log(finite)))) if np.all(finite > 0) else None})
    else:
        ans.update({k: None for k in ['mean', 'median', 'std', 'q01', 'q05', 'q25', 'q75', 'q95', 'q99', 'min', 'max', 'geometric_mean']})
    return ans


def qc_sample(sample):
    a = sample.get_events(source='raw')
    warnings = []
    if a.shape[0] < 1000:
        warnings.append('Low total event count (<1000); assess adequacy for the target population.')
    channels = []
    md = sample.get_metadata()
    for i, label in enumerate(sample.pnn_labels):
        v = a[:, i]
        finite = np.isfinite(v)
        r = float(md.get(f'p{i + 1}r', 0) or 0)
        channels.append({'channel': label, 'nonfinite': int((~finite).sum()), 'negative': int((v < 0).sum()),
                         'zero': int((v == 0).sum()), 'at_or_above_range': int((v >= r).sum()) if r > 0 and label.lower() != 'time' else None})
        if not np.all(finite):
            warnings.append(f'{label}: non-finite values present')
    times = [i for i, name in enumerate(sample.pnn_labels) if name.lower() == 'time']
    time_qc = None
    if times and len(a):
        time = a[:, times[0]]
        time_qc = {'time_decreases': int(np.sum(np.diff(time) < 0)), 'duration': float(np.nanmax(time) - np.nanmin(time))}
        if time_qc['time_decreases']:
            warnings.append('Time channel is non-monotonic; inspect acquisition before time gating.')
    return {'channels': channels, 'time': time_qc, 'warnings': warnings,
            'note': 'Heuristic flags only. No events removed. Saturation screen uses PnR after preprocessing; inspect gain/scaling before interpretation.'}


def _plot_sample(sample, plan, masks, out_dir):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    outputs = []
    for j, spec in enumerate(plan['plots']):
        a = event_space(sample, plan, spec.get('space', 'transformed'))
        mask = masks[spec.get('gate', 'root')]
        idx = np.flatnonzero(mask)
        max_points = int(spec.get('max_points', 30000))
        if max_points <= 0:
            raise ValueError('max_points must be positive')
        rng = np.random.default_rng(plan['seed'])
        draw = np.sort(rng.choice(idx, max_points, replace=False)) if len(idx) > max_points else idx
        xidx = resolve_channel(sample, spec['x'], plan)
        fig, ax = plt.subplots(figsize=(6, 5), layout='constrained')
        typ = spec.get('type', 'scatter')
        if typ == 'histogram':
            v = a[idx, xidx]
            ax.hist(v[np.isfinite(v)], bins=spec.get('bins', 100), histtype='step', density=bool(spec.get('density', False)))
            ax.set_ylabel('Density' if spec.get('density', False) else 'Events')
            shown = len(idx)
        else:
            yidx = resolve_channel(sample, spec['y'], plan)
            vals = a[draw][:, [xidx, yidx]]
            vals = vals[np.all(np.isfinite(vals), axis=1)]
            if len(vals):
                h = ax.hexbin(vals[:, 0], vals[:, 1], gridsize=100, mincnt=1, bins='log', cmap='viridis', linewidths=0)
                fig.colorbar(h, ax=ax, label='Event count per bin (display subset)')
            ax.set_ylabel(spec['y'])
            shown = len(draw)
            # Quadrant polygons are display outlines only. Freeze data-space
            # bounds before any gate overlay; never use a clipped polygon as a mask.
            quadrant_clip = (ax.get_xlim(), ax.get_ylim()) if any(g['type'] == 'quadrant' for g in plan['gates']) else None
            for g in plan['gates']:
                ds = g.get('dimensions', [])
                if g['space'] != spec.get('space', 'transformed') or len(ds) != 2:
                    continue
                gi = [resolve_channel(sample, d['channel'], plan) for d in ds]
                if g['type'] == 'quadrant':
                    if gi not in ([xidx, yidx], [yidx, xidx]):
                        continue
                    from quadrant_geometry import quadrant_polygon
                    x_range, y_range = quadrant_clip
                    swapped = gi != [xidx, yidx]
                    vertices = quadrant_polygon(g['quadrant'], y_range if swapped else x_range,
                                                x_range if swapped else y_range)
                    if len(vertices) >= 3:
                        poly = np.asarray(vertices, dtype=float)
                        if swapped:
                            poly = poly[:, ::-1]
                        poly = np.vstack([poly, poly[0]])
                        ax.plot(poly[:, 0], poly[:, 1], color='orangered', lw=1, scalex=False, scaley=False)
                    ax.set_xlim(x_range)
                    ax.set_ylim(y_range)
                    continue
                if gi != [xidx, yidx]:
                    continue
                if g['type'] == 'polygon':
                    poly = np.asarray(g['vertices'] + [g['vertices'][0]])
                    ax.plot(poly[:, 0], poly[:, 1], color='orangered', lw=1)
                elif g['type'] == 'rectangle':
                    from matplotlib.patches import Rectangle
                    if all(d.get('min') is not None and d.get('max') is not None for d in ds):
                        ax.add_patch(Rectangle((ds[0]['min'], ds[1]['min']), ds[0]['max']-ds[0]['min'], ds[1]['max']-ds[1]['min'], fill=False, edgecolor='orangered'))
        ax.set_xlabel(spec['x'] + ' [' + spec.get('space', 'transformed') + ']')
        ax.set_title(f'{sample.id}\n{spec.get("gate", "root")}: full n={len(idx):,}; shown={shown:,}', fontsize=9)
        file = Path(out_dir) / f'{j + 1:02d}_{safe_name(spec.get("name", spec["x"]))}.png'
        fig.savefig(file, dpi=160)
        plt.close(fig)
        outputs.append(str(file))
    return outputs


def analyze_sample(path, plan, out_dir=None):
    if out_dir and Path(out_dir).exists() and any(Path(out_dir).iterdir()):
        raise ValueError('Sample output directory must be empty; refusing to overwrite')
    p = load_plan(plan)
    s = load_sample(path)
    # Validate every requested panel channel, even when unused by gates.
    for alias in p['panel']:
        resolve_channel(s, alias, p)
    # Force requested processing even for an empty gate set.
    event_space(s, p, 'transformed')
    masks = evaluate(s, p)
    warnings = []
    md = s.get_metadata()
    if p['compensation'] == 'none' and (md.get('spillover') or md.get('spill')) and p['data_state'] != 'already_compensated':
        warnings.append('Embedded spillover exists but compensation is disabled by the plan.')
    stats = []
    default_space = 'comp' if p['compensation'] != 'none' or p['data_state'] == 'already_compensated' else 'raw'
    specs = p['statistics'] or [{'gate': 'root', 'channel': name, 'space': default_space} for name in s.pnn_labels]
    for spec in specs:
        gate = spec.get('gate', 'root')
        space = spec.get('space', default_space)
        i = resolve_channel(s, spec['channel'], p)
        vals = event_space(s, p, space)[masks[gate], i]
        den = spec.get('denominator', 'root')
        # A denominator must contain the numerator events to define a valid frequency.
        if np.any(masks[gate] & ~masks[den]):
            raise ValueError(f'Denominator {den} does not contain gate {gate}')
        stats.append({'gate': gate, 'channel': spec['channel'], 'pnn': s.pnn_labels[i], 'space': space,
                      'denominator': den, 'percent_reference': _pct(int(masks[gate].sum()), int(masks[den].sum())), **channel_statistics(vals)})
    instrument = instrument_context(md.get('cyt'), p.get('machine'))
    warnings.extend(instrument['warnings'])
    qc = qc_sample(s)
    warnings.extend(qc['warnings'])
    for row in gate_rows(masks, p)[1:]:
        if row['count'] < p.get('min_population_events', 100):
            warnings.append(f'{row["gate"]}: only {row["count"]} events; population estimate may be unstable.')
    record = {'sample_id': unique_sample_id(path), 'path': str(Path(path).resolve()), 'event_count': int(s.event_count),
              'cytometer': md.get('cyt'), 'instrument': instrument, 'gates': gate_rows(masks, p), 'statistics': stats, 'qc': qc, 'warnings': warnings,
              'compensation': p['compensation'], 'data_state': p['data_state'], 'transforms': p['transforms'],
              'raw_definition': 'FlowKit preprocess=True: gain/lin-log/time preprocessing; no compensation or display transform.', 'plots': []}
    if out_dir:
        target = Path(out_dir)
        target.mkdir(parents=True, exist_ok=True)
        record['plots'] = _plot_sample(s, p, masks, target)
        write_json(target / 'result.json', record)
    return record


def write_csv(path, rows, fields=None):
    rows = list(rows)
    if fields is None:
        fields = list(dict.fromkeys(k for row in rows for k in row))
    with Path(path).open('w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction='ignore')
        w.writeheader()
        for row in rows:
            w.writerow({k: (json.dumps(v, ensure_ascii=False) if isinstance(v, (list, dict)) else v) for k, v in clean_json(row).items()})


def collect_paths(inputs, recursive=True):
    paths = []
    for entry in inputs:
        p = Path(entry).resolve()
        if p.is_file() and p.suffix.lower() == '.fcs':
            paths.append(p)
        elif p.is_dir():
            it = p.rglob('*') if recursive else p.glob('*')
            paths.extend(sorted((q for q in it if q.is_file() and q.suffix.lower() == '.fcs'), key=lambda q: str(q)))
        else:
            raise ValueError(f'Not an FCS file or directory: {p}')
    return list(dict.fromkeys(p.resolve() for p in paths))


def _sample_labels(path, p):
    labels = p.get('samples', {})
    key = str(Path(path).resolve())
    return labels.get(key, labels.get(unique_sample_id(path), labels.get(Path(path).name, {})))


def run_batch(paths, plan, out_dir):
    p = load_plan(plan)
    files = collect_paths(paths)
    if not files:
        raise ValueError('No FCS files found')
    names = [f.name for f in files]
    ambiguous = {name for name in names if names.count(name) > 1 and name in p.get('samples', {})}
    if ambiguous:
        raise ValueError(f'Ambiguous basename sample labels: {sorted(ambiguous)}; use full path or path-hash sample_id')
    out = Path(out_dir).resolve()
    if out.exists() and any(out.iterdir()):
        raise ValueError('Output directory must be empty; choose a new run directory')
    out.mkdir(parents=True, exist_ok=True)
    write_json(out / 'plan.json', p)
    summary, statistics, failures, records, inputs = [], [], [], [], []
    start = datetime.now(timezone.utc).isoformat()
    for file in files:
        try:
            before = fingerprint(file)
            labels = _sample_labels(file, p)
            rec = analyze_sample(file, p, out / 'samples' / unique_sample_id(file))
            after = fingerprint(file)
            if before != after:
                raise RuntimeError('Input file changed during analysis')
            inputs.append(before)
            prefix = {'sample_id': rec['sample_id'], 'file': str(file), 'group': labels.get('group', ''), 'replicate': labels.get('replicate', '')}
            summary.extend([{**prefix, **row} for row in rec['gates']])
            statistics.extend([{**prefix, **row} for row in rec['statistics']])
            records.append({'sample_id': rec['sample_id'], 'event_count': rec['event_count'], 'warnings': rec['warnings']})
        except Exception as exc:
            failures.append({'file': str(file), 'error_type': type(exc).__name__, 'error': str(exc)})
    write_csv(out / 'summary.csv', summary, ['sample_id','file','group','replicate','gate','parent','count','parent_count','percent_parent','percent_total'])
    write_csv(out / 'statistics.csv', statistics, ['sample_id','file','group','replicate','gate','channel','pnn','space','denominator','percent_reference','n','n_finite','n_nonfinite','mean','median','std','q01','q05','q25','q75','q95','q99','min','max','geometric_mean'])
    write_json(out / 'failures.json', failures)
    manifest = {'schema_version': 1, 'started_utc': start, 'finished_utc': datetime.now(timezone.utc).isoformat(),
                'versions': versions(), 'seed': p['seed'], 'plan_sha256': fingerprint(out / 'plan.json')['sha256'],
                'inputs': inputs, 'requested_count': len(files), 'success_count': len(records), 'failure_count': len(failures),
                'samples': records, 'failures': failures, 'all_events_for_statistics': True,
                'plot_sampling': 'Only scatter displays may be downsampled with fixed seed; gates/statistics use all events.',
                'group_note': 'Sample group labels are descriptive. Events are not biological replicates. No pooled-cell p-values.'}
    write_json(out / 'manifest.json', manifest)
    return {'out_dir': str(out), 'success_count': len(records), 'failure_count': len(failures), 'failures': failures,
            'summary': str(out / 'summary.csv'), 'statistics': str(out / 'statistics.csv'), 'manifest': str(out / 'manifest.json')}


def propose_threshold(paths, plan, channel, gate='root', percentile=99, space='comp'):
    p = load_plan(plan)
    if not 0 < percentile < 100:
        raise ValueError('percentile must be between 0 and 100')
    per_control = []
    for path in collect_paths(paths):
        s = load_sample(path)
        masks = evaluate(s, p)
        if gate not in masks:
            raise ValueError(f'Unknown parent gate {gate}')
        vals = event_space(s, p, space)[masks[gate], resolve_channel(s, channel, p)]
        vals = vals[np.isfinite(vals)]
        if not len(vals):
            raise ValueError(f'No finite control events in {path}')
        per_control.append({'file': str(path), 'n': len(vals), 'threshold': float(np.percentile(vals, percentile))})
    if not per_control:
        raise ValueError('At least one explicitly identified negative/FMO control is required')
    threshold = max(row['threshold'] for row in per_control)
    return {'channel': channel, 'space': space, 'parent': gate, 'percentile': percentile,
            'method': 'Maximum of per-control percentiles; no automatic claim of biological positivity.',
            'per_control': per_control, 'threshold': threshold,
            'candidate_gate': {'id': 'candidate_positive', 'parent': gate, 'type': 'rectangle', 'space': space,
                               'dimensions': [{'channel': channel, 'min': threshold}]},
            'status': 'proposal', 'warning': 'Check controls, compensation, plot and threshold sensitivity before interpreting.'}


def overlay(paths, plan, channel, out_file, gate='root', space='transformed', bins=150):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    p = load_plan(plan)
    dest = Path(out_file)
    if dest.exists():
        raise ValueError('Refusing to overwrite output')
    dest.parent.mkdir(parents=True, exist_ok=True)
    fig, ax = plt.subplots(figsize=(7,5), layout='constrained')
    series = []
    all_v = []
    for path in collect_paths(paths):
        s = load_sample(path)
        masks = evaluate(s,p)
        vals = event_space(s,p,space)[masks[gate],resolve_channel(s,channel,p)]
        vals = vals[np.isfinite(vals)]
        if len(vals):
            all_v.append(vals)
            series.append((s.id,vals))
    if not series:
        raise ValueError('No finite events to plot')
    lo = min(v.min() for v in all_v)
    hi = max(v.max() for v in all_v)
    if hi == lo:
        lo,hi = lo-.5,hi+.5
    edges = np.linspace(lo,hi,int(bins)+1)
    for name,v in series:
        ax.hist(v,bins=edges,density=True,histtype='step',label=f'{name} (n={len(v):,})')
    ax.set(xlabel=f'{channel} [{space}]',ylabel='Probability density',title=f'{gate}: all gated events, shared bins')
    ax.legend(fontsize=7)
    fig.savefig(dest,dpi=160)
    plt.close(fig)
    return {'file':str(dest.resolve()),'series':len(series),'space':space,'all_events':True}
