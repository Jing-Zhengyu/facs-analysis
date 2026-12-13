"""Local, offline FACS viewer. No network binding other than IPv4 loopback.

Public API: serve(paths, plan, out_dir, host='127.0.0.1', port=0,
                  open_browser=False).
Run `python viewer.py --help` for the standalone entry point.
The core API owns compensation, transforms, gate geometry and batch analysis.
"""
from __future__ import annotations

import argparse
import copy
import importlib
import json
import math
import re
import secrets
import sys
import threading
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.dont_write_bytecode = True
MAX_DISPLAY = 30000
MAX_BODY = 2 * 1024 * 1024
VERSION = '1.0'


def _dependencies():
    # Use the interpreter's declared environment; never import a nearby task's tmp/deps.
    return None


def _json_bytes(value):
    def convert(obj):
        if isinstance(obj, Path):
            return str(obj)
        if hasattr(obj, 'tolist'):
            return obj.tolist()
        if hasattr(obj, 'item'):
            return obj.item()
        raise TypeError('Cannot serialize ' + type(obj).__name__)
    return json.dumps(value, ensure_ascii=False, allow_nan=False, default=convert).encode('utf-8')


class APIError(Exception):
    def __init__(self, message, status=400, code='invalid_request'):
        super().__init__(message)
        self.status, self.code = status, code


def _stamp():
    return datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + secrets.token_hex(5)


class ViewerState:
    """In-memory session. `core` injection is useful for endpoint tests."""
    def __init__(self, paths, plan, out_dir, core=None):
        _dependencies()
        self.core = core or importlib.import_module('facs_core')
        self.np = importlib.import_module('numpy')
        self.lock = threading.RLock()
        self.jobs_lock = threading.Lock()
        self.token = secrets.token_urlsafe(32)
        self.revision = 1
        self.samples = {}
        self.sample_info = {}
        self.masks = {}
        self.errors = {}
        self.files = {}
        self.jobs = []
        self.out_dir = Path(out_dir).expanduser().resolve()
        if self.out_dir.exists() and not self.out_dir.is_dir():
            raise ValueError('Output path must be a directory.')
        unique = []
        for path in paths:
            p = Path(path).expanduser().resolve(strict=True)
            if not p.is_file():
                raise ValueError('Input must be a regular file: ' + str(p))
            if p not in unique:
                unique.append(p)
        if not unique:
            raise ValueError('Provide at least one initial FCS file.')
        self.paths = unique
        self.plan = self._validate_plan(plan)
        self._plotly = None

    def _validate_plan(self, value):
        result = self.core.load_plan(value)
        # Contract permits no file-backed compensation or embedded executable code.
        comp = result.get('compensation', 'none')
        if not (comp in ('none', 'embedded') if isinstance(comp, str) else isinstance(comp, dict)):
            raise APIError('Compensation must be none, embedded, or an explicit detector matrix.')
        return copy.deepcopy(result)

    def _sample(self, sample_id):
        try:
            index = int(sample_id)
        except (TypeError, ValueError):
            raise APIError('Unknown sample.', 404, 'unknown_sample')
        if str(index) != str(sample_id) or not 0 <= index < len(self.paths):
            raise APIError('Unknown sample.', 404, 'unknown_sample')
        sid = str(index)
        path = self.paths[index]
        if path.is_symlink() or not path.is_file() or path.resolve() != path:
            raise APIError('An initial input path changed or is no longer safe to read.', 409, 'unsafe_input')
        if sid not in self.samples:
            self.samples[sid] = self.core.load_sample(str(path))
        return sid, self.samples[sid]

    def _channels(self, sample):
        # FlowKit Sample public attributes (PnN labels, optional PnS labels).
        labels = list(sample.pnn_labels)
        stains = list(getattr(sample, 'pns_labels', []) or [])
        return [{'name': str(name), 'label': str(name) +
                 (' / ' + str(stains[i]) if i < len(stains) and stains[i] and str(stains[i]) != str(name) else '')}
                for i, name in enumerate(labels)]

    def _evaluate(self, sid, sample, plan=None):
        if plan is not None:
            return self.core.evaluate(sample, plan)
        if sid not in self.masks:
            self.masks[sid] = self.core.evaluate(sample, self.plan)
        return self.masks[sid]

    def _counts(self, masks):
        np = self.np
        total = int(np.count_nonzero(masks['root']))
        result = [{'id': 'root', 'parent': None, 'type': 'root', 'count': total,
                   'parent_count': total, 'percent_parent': 100.0 if total else None,
                   'percent_total': 100.0 if total else None}]
        for gate in self.plan['gates']:
            parent = gate.get('parent', 'root')
            count = int(np.count_nonzero(masks[gate['id']]))
            pc = int(np.count_nonzero(masks[parent]))
            result.append({'id': gate['id'], 'parent': parent, 'type': gate['type'],
                           'space': gate.get('space', 'raw'), 'count': count, 'parent_count': pc,
                           'percent_parent': 100.0 * count / pc if pc else None,
                           'percent_total': 100.0 * count / total if total else None})
        return result

    def state(self):
        with self.lock:
            return {'version': VERSION, 'revision': self.revision, 'plan': copy.deepcopy(self.plan),
                    'samples': [{'id': str(i), 'name': p.name} for i, p in enumerate(self.paths)],
                    'display_limit': MAX_DISPLAY, 'out_dir': str(self.out_dir),
                    'files': list(self.files.values()), 'errors': dict(self.errors)}

    def _check_revision(self, payload):
        if payload.get('revision') != self.revision:
            raise APIError('The plan changed. Reload the current view before editing.', 409, 'stale_plan')

    def _commit(self, plan, sample_id=None):
        candidate = self._validate_plan(plan)
        # Validate channel resolution/geometry against the displayed sample before commit.
        # Other samples may legitimately have different channels: batch reports them.
        if sample_id is not None:
            sid, sample = self._sample(sample_id)
            for channel in candidate.get('panel', {}):
                self.core.resolve_channel(sample, channel, candidate)
            self.core.event_space(sample, candidate, 'transformed')
            for spec in candidate.get('statistics', []):
                self.core.resolve_channel(sample, spec['channel'], candidate)
            for spec in candidate.get('plots', []):
                self.core.resolve_channel(sample, spec['x'], candidate)
                if spec.get('type', 'scatter') == 'scatter':
                    self.core.resolve_channel(sample, spec['y'], candidate)
            self._evaluate(sid, sample, candidate)
        self.plan = candidate
        self.revision += 1
        self.masks.clear()
        self.errors.clear()
        return {'revision': self.revision, 'plan': copy.deepcopy(self.plan)}

    def update_plan(self, payload):
        with self.lock:
            self._check_revision(payload)
            if not isinstance(payload.get('plan'), dict):
                raise APIError('plan must be a JSON object.')
            return self._commit(payload['plan'], payload.get('sample_id'))

    def add_gate(self, payload):
        with self.lock:
            self._check_revision(payload)
            gate = copy.deepcopy(payload.get('gate'))
            if not isinstance(gate, dict):
                raise APIError('gate must be an object.')
            gid = gate.get('id')
            if not isinstance(gid, str) or not gid.strip() or len(gid) > 120:
                raise APIError('Use a non-empty gate name of at most 120 characters.')
            if gid == 'root' or any(g['id'] == gid for g in self.plan['gates']):
                raise APIError('Gate names must be unique and cannot be root.')
            if gate.get('type') not in ('rectangle', 'polygon'):
                raise APIError('Interactive gates must be rectangle or polygon.')
            if gate.get('space') not in ('raw', 'comp', 'transformed'):
                raise APIError('Choose raw, comp, or transformed space.')
            dims = gate.get('dimensions')
            if not isinstance(dims, list) or len(dims) not in (1, 2):
                raise APIError('An interactive gate needs one or two dimensions.')
            if len({d.get('channel') for d in dims if isinstance(d, dict)}) != len(dims):
                raise APIError('Choose different channels for a two-dimensional gate.')
            for d in dims:
                if not isinstance(d, dict) or not isinstance(d.get('channel'), str):
                    raise APIError('Each dimension needs a channel.')
                if gate['type'] == 'rectangle':
                    for key in ('min', 'max'):
                        val = d.get(key)
                        if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val):
                            raise APIError('Rectangle bounds must be finite numbers.')
                    if d['min'] >= d['max']:
                        raise APIError('Rectangle min must be smaller than max.')
            if gate['type'] == 'polygon':
                points = gate.get('vertices')
                if len(dims) != 2 or not isinstance(points, list) or not 3 <= len(points) <= 4096:
                    raise APIError('Polygon needs two channels and 3–4096 vertices.')
                for point in points:
                    if not isinstance(point, list) or len(point) != 2 or any(
                            isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in point):
                        raise APIError('Polygon vertices must be finite [x,y] coordinates.')
            plan = copy.deepcopy(self.plan)
            plan['gates'].append(gate)
            # No event IDs or downsampled selection is accepted. evaluate applies the
            # exact geometry to every event, in its declared space, under its parent.
            return self._commit(plan, payload.get('sample_id'))

    def delete_gate(self, payload):
        with self.lock:
            self._check_revision(payload)
            gid = payload.get('id')
            if gid == 'root' or not any(g['id'] == gid for g in self.plan['gates']):
                raise APIError('Choose an existing non-root gate.')
            removed = {gid}
            while True:
                extra = {g['id'] for g in self.plan['gates'] if g.get('parent', 'root') in removed
                         or any(ref in removed for ref in g.get('refs', []))}
                if extra <= removed:
                    break
                removed |= extra
            if len(removed) > 1 and not payload.get('cascade', False):
                raise APIError('Gate has dependent gates. Confirm cascade deletion.', 409, 'gate_has_dependents')
            plan = copy.deepcopy(self.plan)
            plan['gates'] = [g for g in plan['gates'] if g['id'] not in removed]
            # Remove dangling plan outputs associated with the deleted populations.
            for key in ('statistics', 'plots'):
                plan[key] = [item for item in plan.get(key, [])
                             if not isinstance(item, dict) or (item.get('gate', 'root') not in removed
                                                               and item.get('denominator', 'root') not in removed)]
            result = self._commit(plan, payload.get('sample_id'))
            result['removed'] = sorted(removed)
            return result

    def _overlays(self, sample, x, y, space, clip_values=None):
        overlays = []
        quadrant_clip = None
        for gate in self.plan['gates']:
            if gate.get('space', 'raw') != space or gate['type'] not in ('rectangle', 'polygon', 'quadrant'):
                continue
            dims = gate.get('dimensions', [])
            channels = [self.core.resolve_channel(sample, d['channel'], self.plan) for d in dims]
            if gate['type'] == 'quadrant' and len(channels) == 2 and set(channels) == {x, y}:
                from quadrant_geometry import quadrant_polygon
                if quadrant_clip is None:
                    if clip_values is None:
                        events = self.core.event_space(sample, self.plan, space)
                        clip_values = (events[:, x], events[:, y])
                    quadrant_clip = []
                    for values in clip_values:
                        values = self.np.asarray(values, dtype=float)
                        values = values[self.np.isfinite(values)]
                        if not len(values):
                            quadrant_clip.append([0.0, 1.0])
                            continue
                        lo, hi = float(values.min()), float(values.max())
                        if lo == hi:
                            # Keep a finite nondegenerate data-space clip even at
                            # extreme constant values; this is never gate geometry.
                            pad = max(0.5, abs(lo) * 0.05)
                            lower, upper = lo - pad, hi + pad
                            lo = lower if math.isfinite(lower) else lo
                            hi = upper if math.isfinite(upper) else hi
                        quadrant_clip.append([lo, hi])
                swapped = channels != [x, y]
                xr, yr = quadrant_clip
                vertices = quadrant_polygon(gate['quadrant'], yr if swapped else xr, xr if swapped else yr)
                if len(vertices) >= 3:
                    vertices = self.np.asarray(vertices, dtype=float)
                    if swapped:
                        vertices = vertices[:, ::-1]
                    overlays.append({'id': gate['id'], 'parent': gate.get('parent', 'root'),
                                     'type': 'polygon', 'vertices': vertices.tolist()})
            elif gate['type'] == 'polygon' and len(channels) == 2 and set(channels) == {x, y}:
                vertices = gate['vertices']
                if channels != [x, y]:
                    vertices = [[p[1], p[0]] for p in vertices]
                overlays.append({'id': gate['id'], 'parent': gate.get('parent', 'root'),
                                 'type': 'polygon', 'vertices': vertices})
            elif gate['type'] == 'rectangle' and x in channels and (len(channels) == 1 or (len(channels) == 2 and y in channels)):
                bounds = {c: d for c, d in zip(channels, dims)}
                overlays.append({'id': gate['id'], 'parent': gate.get('parent', 'root'), 'type': 'rectangle',
                                 'x': [bounds[x].get('min'), bounds[x].get('max')],
                                 'y': [bounds[y].get('min'), bounds[y].get('max')] if y in bounds else None})
        return overlays

    def view(self, query):
        with self.lock:
            sid, sample = self._sample(query.get('sample_id', '0'))
            try:
                channels = self._channels(sample)
                if not channels:
                    raise APIError('Sample has no channels.')
                xname = query.get('x', channels[0]['name'])
                yname = query.get('y', channels[min(1, len(channels) - 1)]['name'])
                space, parent = query.get('space', 'raw'), query.get('parent', 'root')
                if space not in ('raw', 'comp', 'transformed'):
                    raise APIError('Unknown data space.')
                x = self.core.resolve_channel(sample, xname, self.plan)
                y = self.core.resolve_channel(sample, yname, self.plan)
                masks = self._evaluate(sid, sample)
                if parent not in masks:
                    raise APIError('Unknown parent gate.')
                np = self.np
                events = self.core.event_space(sample, self.plan, space)
                mask = np.asarray(masks[parent], dtype=bool)
                indices = np.flatnonzero(mask)
                full_count = int(len(indices))
                if full_count > MAX_DISPLAY:
                    rng = np.random.default_rng(int(self.plan.get('seed', 42)))
                    indices = np.sort(rng.choice(indices, MAX_DISPLAY, replace=False))
                xv, yv = events[:, x], events[:, y]
                finite_display = np.isfinite(xv[indices]) & np.isfinite(yv[indices])
                drawn = indices[finite_display]
                finite_hist = mask & np.isfinite(xv)
                # Histogram counts use all finite parent events, not the scatter sample.
                bins, edges = np.histogram(xv[finite_hist], bins=100)
                result = {'sample_id': sid, 'sample_name': self.paths[int(sid)].name, 'channels': channels,
                          'revision': self.revision, 'x_channel': xname, 'y_channel': yname,
                          'space': space, 'parent': parent, 'event_count': len(mask),
                          'full_parent_count': full_count, 'subset_size': len(indices),
                          'displayed_count': len(drawn), 'nonfinite_display_count': int(len(indices) - len(drawn)),
                          'display_limit': MAX_DISPLAY, 'x': xv[drawn].tolist(), 'y': yv[drawn].tolist(),
                          'histogram': {'edges': edges.tolist(), 'counts': bins.tolist(),
                                        'finite_count': int(np.count_nonzero(finite_hist)),
                                        'nonfinite_count': full_count - int(np.count_nonzero(finite_hist))},
                          'gates': self._counts(masks), 'overlays': self._overlays(sample, x, y, space, (xv[drawn], yv[drawn])),
                          'warnings': ['Scatter is a deterministic display subset; gates and statistics use all events.']}
                self.errors.pop(sid, None)
                return result
            except Exception as exc:
                self.errors[sid] = str(exc)
                raise

    def _ensure_output(self):
        self.out_dir.mkdir(parents=True, exist_ok=True)
        if self.out_dir.resolve() != self.out_dir or not self.out_dir.is_dir():
            raise APIError('Output directory changed or is unavailable.', 409, 'unsafe_output')

    def _register_file(self, path):
        p = Path(path)
        if p.is_symlink() or not p.is_file():
            return None
        resolved = p.resolve()
        if not resolved.is_relative_to(self.out_dir) or resolved in self.paths:
            return None
        relative = resolved.relative_to(self.out_dir).as_posix()
        for value in self.files.values():
            if value['name'] == relative:
                return value
        file_id = secrets.token_hex(12)
        info = {'id': file_id, 'name': relative, 'bytes': resolved.stat().st_size}
        self.files[file_id] = info
        return info

    def save(self, payload):
        with self.lock:
            self._check_revision(payload)
            self._ensure_output()
            path = self.out_dir / ('plan-' + _stamp() + '.json')
            if path.exists():
                raise APIError('Generated output already exists.', 409)
            self.core.write_json(str(path), self.plan)
            return {'file': self._register_file(path), 'revision': self.revision}

    def run(self, payload):
        with self.jobs_lock:
            if any(job['status'] in ('queued', 'running') for job in self.jobs):
                raise APIError('A batch is already running. Wait for its result.', 409, 'run_in_progress')
        with self.lock:
            self._check_revision(payload)
            plan = copy.deepcopy(self.plan)
            self._ensure_output()
            run_dir = self.out_dir / ('run-' + _stamp())
            job = {'id': secrets.token_hex(8), 'status': 'queued', 'revision': self.revision,
                   'directory': run_dir.name, 'result': None, 'error': None, 'files': []}
            with self.jobs_lock:
                if any(j['status'] in ('queued', 'running') for j in self.jobs):
                    raise APIError('A batch is already running.', 409, 'run_in_progress')
                self.jobs.append(job)
        def worker():
            with self.lock:
                with self.jobs_lock:
                    job['status'] = 'running'
                result, error, files = None, None, []
                try:
                    self._ensure_output()
                    for p in self.paths:
                        if p.is_symlink() or not p.is_file() or p.resolve() != p:
                            raise APIError('An initial input path changed.', 409, 'unsafe_input')
                    if run_dir.exists():
                        raise APIError('Generated run directory already exists.', 409, 'unsafe_output')
                    # Core handles per-sample failures and refuses existing run files.
                    result = self.core.run_batch([str(p) for p in self.paths], plan, str(run_dir))
                except Exception as exc:
                    error = {'code': type(exc).__name__, 'message': str(exc)}
                try:
                    if run_dir.is_dir() and not run_dir.is_symlink():
                        for p in sorted(run_dir.rglob('*')):
                            info = self._register_file(p)
                            if info:
                                files.append(info)
                except OSError as exc:
                    error = error or {'code': type(exc).__name__, 'message': str(exc)}
                with self.jobs_lock:
                    job.update(status='failed' if error else 'completed', result=result, error=error, files=files)
        threading.Thread(target=worker, name='facs-batch-' + job['id'], daemon=True).start()
        return {'job_id': job['id'], 'status': 'queued', 'directory': job['directory']}

    def job_state(self):
        with self.jobs_lock:
            return {'jobs': copy.deepcopy(self.jobs)}

    def output_file(self, file_id):
        with self.lock:
            info = self.files.get(file_id)
            if info is None:
                raise APIError('Unknown output file.', 404, 'unknown_file')
            p = self.out_dir / info['name']
            if p.is_symlink() or not p.is_file() or not p.resolve().is_relative_to(self.out_dir) or p.resolve() in self.paths:
                raise APIError('Output file is no longer safe to read.', 403, 'unsafe_output')
            # Only session-produced, registered files; never URL-provided filesystem paths.
            return p, info

    def plotly_bundle(self):
        if self._plotly is None:
            try:
                module = importlib.import_module('plotly.offline')
                self._plotly = module.get_plotlyjs().encode('utf-8')
            except ImportError as exc:
                raise APIError('Plotly is not installed. Install the declared dependencies or use tmp/deps.',
                               503, 'missing_plotly') from exc
        return self._plotly


class ViewerServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def __init__(self, state, port=0):
        self.state = state
        super().__init__(('127.0.0.1', int(port)), ViewerHandler)
        self.origin = 'http://127.0.0.1:' + str(self.server_port)


class ViewerHandler(BaseHTTPRequestHandler):
    server_version = 'FACSViewer/' + VERSION
    sys_version = ''

    def log_message(self, *_args):
        pass  # Tokens, event data and paths never enter HTTP access logs.

    def _send(self, status, data, content_type='application/json; charset=utf-8', extra=None):
        raw = _json_bytes(data) if content_type.startswith('application/json') else data
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(raw)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        if extra:
            for key, value in extra.items():
                self.send_header(key, value)
        self.end_headers()
        self.wfile.write(raw)

    def _guard(self, api=False):
        if self.headers.get('Host') != '127.0.0.1:' + str(self.server.server_port):
            raise APIError('Host is not this local viewer.', 403, 'invalid_host')
        origin = self.headers.get('Origin')
        if origin and origin != self.server.origin:
            raise APIError('Cross-origin requests are refused.', 403, 'invalid_origin')
        if self.headers.get('Sec-Fetch-Site') == 'cross-site':
            raise APIError('Cross-site requests are refused.', 403, 'invalid_origin')
        if api:
            authorization = self.headers.get('Authorization', '')
            expected = 'Bearer ' + self.server.state.token
            if not secrets.compare_digest(authorization.encode(), expected.encode()):
                raise APIError('Open the session URL printed by viewer.py to authorize this page.',
                               401, 'unauthorized')

    def _body(self):
        if self.headers.get('Content-Type', '').split(';')[0].strip() != 'application/json':
            raise APIError('Use application/json.', 415, 'invalid_content_type')
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            raise APIError('Invalid Content-Length.')
        if not 0 < length <= MAX_BODY:
            raise APIError('JSON body must be 1 byte to 2 MiB.', 413, 'body_too_large')
        if self.headers.get('Transfer-Encoding'):
            raise APIError('Transfer-Encoding is unsupported.')
        try:
            def no_constants(value):
                raise ValueError('Nonfinite JSON constant: ' + value)
            value = json.loads(self.rfile.read(length).decode('utf-8'), parse_constant=no_constants)
        except (ValueError, UnicodeError) as exc:
            raise APIError('Invalid JSON: ' + str(exc))
        if not isinstance(value, dict):
            raise APIError('Request body must be an object.')
        return value

    def _handle(self, method):
        try:
            parsed = urlsplit(self.path)
            path = parsed.path
            api = path.startswith('/api/')
            self._guard(api=api)
            state = self.server.state
            if method == 'GET':
                q = {k: values[0] for k, values in parse_qs(parsed.query).items()}
                if path == '/':
                    html = Path(__file__).resolve().parent.parent / 'assets' / 'viewer.html'
                    return self._send(200, html.read_bytes(), 'text/html; charset=utf-8')
                if path == '/assets/plotly.min.js':
                    return self._send(200, state.plotly_bundle(), 'application/javascript; charset=utf-8')
                if path == '/api/state':
                    return self._send(200, state.state())
                if path == '/api/view':
                    return self._send(200, state.view(q))
                if path == '/api/jobs':
                    return self._send(200, state.job_state())
                if path == '/api/file':
                    output, info = state.output_file(q.get('id'))
                    # Download attachment prevents active HTML outputs running with our origin.
                    filename = re.sub(r'[^A-Za-z0-9_.-]', '_', output.name) or 'output'
                    return self._send(200, output.read_bytes(), 'application/octet-stream',
                                      {'Content-Disposition': 'attachment; filename="' + filename + '"'})
                raise APIError('Unknown endpoint.', 404, 'not_found')
            if method == 'POST' and api:
                payload = self._body()
                actions = {'/api/plan': state.update_plan, '/api/gates': state.add_gate,
                           '/api/delete-gate': state.delete_gate, '/api/save': state.save, '/api/run': state.run}
                action = actions.get(path)
                if action is None:
                    raise APIError('Unknown endpoint.', 404, 'not_found')
                return self._send(202 if path == '/api/run' else 200, action(payload))
            raise APIError('Method not allowed.', 405, 'method_not_allowed')
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as exc:
            status = exc.status if isinstance(exc, APIError) else (400 if isinstance(exc, (ValueError, KeyError, TypeError)) else 500)
            code = exc.code if isinstance(exc, APIError) else type(exc).__name__
            try:
                self._send(status, {'error': {'code': code, 'message': str(exc)}})
            except (BrokenPipeError, ConnectionResetError):
                pass

    def do_GET(self):
        self._handle('GET')

    def do_POST(self):
        self._handle('POST')

    def do_OPTIONS(self):
        self._handle('OPTIONS')


def serve(paths, plan, out_dir, host='127.0.0.1', port=0, open_browser=False):
    """Run until Ctrl+C. All reads are fixed at startup; all writes stay in out_dir."""
    if host != '127.0.0.1':
        raise ValueError('Viewer may only bind to 127.0.0.1.')
    state = ViewerState(paths, plan, out_dir)
    # Fail before announcing a broken page when the offline dependency is absent.
    state.plotly_bundle()
    server = ViewerServer(state, port)
    url = server.origin + '/#token=' + state.token
    print('FACS local viewer: ' + url, flush=True)
    print('Bound to 127.0.0.1 only. Keep this session URL private. Ctrl+C to stop.', flush=True)
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def main(argv=None):
    parser = argparse.ArgumentParser(description='Offline Plotly FACS viewer with full-event geometric gating.')
    parser.add_argument('--files', nargs='+', required=True, help='Initial FCS paths; the browser cannot add other files.')
    parser.add_argument('--plan', help='Initial plan JSON path; defaults to an empty validated plan.')
    parser.add_argument('--out', required=True, help='Only directory in which plans and batch runs may be written.')
    parser.add_argument('--port', type=int, default=0, help='Loopback port; default 0 chooses a free port.')
    parser.add_argument('--open', action='store_true', dest='open_browser', help='Explicitly open the printed URL in a browser.')
    args = parser.parse_args(argv)
    try:
        serve(args.files, args.plan, args.out, port=args.port, open_browser=args.open_browser)
    except (ImportError, ValueError, OSError) as exc:
        parser.exit(2, 'viewer: ' + str(exc) + '\n')


if __name__ == '__main__':
    main()
