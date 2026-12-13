"""Pure four translated-arm numeric quadrants; no facs_core dependency.

normalize_quadrant(spec) -> fresh validated schema-1 dictionary.
classify_quadrant(spec, x, y) -> '--', '+-', '-+', '++', or None for nonfinite
    / non-number event coordinates. Signs are x/y, in data coordinates.
quadrant_mask(spec, xarray, yarray) -> NumPy bool array, broadcast input shape.
quadrant_polygon(spec, x_range, y_range) -> unique unclosed [x, y] vertices of
    the closed visible outline, possibly concave. [] means invisible. Ordered
    finite ranges may have equal endpoints; line/point results are deterministic.

Membership is half-open and viewport-independent. Polygon closure cannot encode
half-open edge ownership. A zero-width sector has no polygon area even when the
classifier assigns boundary points to it. Exact binary arithmetic resolves
ambiguous orientation signs, not a geometric epsilon. All APIs are immutable.
"""
from __future__ import annotations

import math
import numbers
from collections.abc import Mapping
from fractions import Fraction

import numpy as np

_FIELDS = frozenset(('version', 'xTop', 'xBottom', 'yLeft', 'yRight', 'sector'))
_SECTORS = ('--', '+-', '-+', '++')
_TINY = np.finfo(np.float64).tiny
_EPS = np.finfo(np.float64).eps


def _finite(value):
    if isinstance(value, (bool, np.bool_)) or not isinstance(value, numbers.Real):
        return False
    try:
        return math.isfinite(value)
    except (OverflowError, TypeError, ValueError):
        return False


def _number(value, label):
    if not _finite(value):
        raise ValueError(f'Quadrant: {label} must be a finite number')
    return float(value)


def normalize_quadrant(spec):
    """Validate strictly: no coercion of strings/bools, unknown fields, or pixels."""
    if not isinstance(spec, Mapping):
        raise ValueError('Quadrant: expected a quadrant object')
    if set(spec) != _FIELDS:
        raise ValueError('Quadrant: expected exactly version, four thresholds, and sector')
    if not _finite(spec['version']) or spec['version'] != 1:
        raise ValueError('Quadrant: version must be 1')
    if not isinstance(spec['sector'], str) or spec['sector'] not in _SECTORS:
        raise ValueError('Quadrant: invalid sector')
    return {'version': 1, **{key: _number(spec[key], key) for key in
            ('xTop', 'xBottom', 'yLeft', 'yRight')}, 'sector': spec['sector']}


def _range(values, label):
    if isinstance(values, (str, bytes)):
        raise ValueError(f'Quadrant: {label} must be an ordered finite pair')
    try:
        if len(values) != 2:
            raise ValueError
        a, b = (_number(v, label) for v in values)
    except (TypeError, ValueError):
        raise ValueError(f'Quadrant: {label} must be an ordered finite pair') from None
    if a > b:
        raise ValueError(f'Quadrant: {label} must be ordered')
    return a, b


def _fraction(value):
    return Fraction.from_float(float(value))


def _exact_orient(ax, ay, bx, by, x, y):
    ax, ay, bx, by, x, y = map(_fraction, (ax, ay, bx, by, x, y))
    d = (bx-ax)*(y-ay) - (by-ay)*(x-ax)
    return (d > 0) - (d < 0)


def _scale(a, b, p):
    m = max(abs(a), abs(b), abs(p))
    if not m:
        return 1.0
    e = min(1023, max(-1023, math.floor(math.log2(m))))
    return math.ldexp(1.0, -e)


def _orient(ax, ay, bx, by, x, y):
    sx, sy = _scale(ax, bx, x), _scale(ay, by, y)
    dx, px = bx*sx-ax*sx, x*sx-ax*sx
    dy, py = by*sy-ay*sy, y*sy-ay*sy
    left, right = dx*py, dy*px
    d = left-right
    safe = lambda v, a, b: a == 0 or b == 0 or abs(v) >= _TINY
    if (abs(d) > 8*_EPS*(abs(left)+abs(right))
            and safe(left, dx, py) and safe(right, dy, px)
            and all(v == 0 or abs(v*sx) >= _TINY for v in (ax, bx, x))
            and all(v == 0 or abs(v*sy) >= _TINY for v in (ay, by, y))):
        return 1 if d > 0 else -1
    return _exact_orient(ax, ay, bx, by, x, y)


def _classify(q, x, y):
    if not _finite(x) or not _finite(y):
        return None
    x, y = float(x), float(y)
    t, b, l, r = (q[k] for k in ('xTop', 'xBottom', 'yLeft', 'yRight'))
    inside = min(t, b) <= x < max(t, b) and min(l, r) <= y < max(l, r)
    if t > b and l < r:
        if x >= t and y >= r:
            return '++'
        if x < b and y < l:
            return '--'
        if inside:
            return '-+' if _orient(b, l, t, r, x, y) > 0 else '+-'
        return '-+' if x < t and y >= l else '+-'
    if x < t and y >= l:
        return '-+'
    if x >= b and y < r:
        return '+-'
    if inside:
        return '++' if _orient(t, l, b, r, x, y) >= 0 else '--'
    return '++' if x >= t and y >= r else '--'


def classify_quadrant(spec, x, y):
    return _classify(normalize_quadrant(spec), x, y)


def _array(values, label):
    a = np.asarray(values)
    if a.dtype.kind not in 'iuf':
        raise ValueError(f'Quadrant: {label} must be real numeric coordinates')
    with np.errstate(over='ignore', invalid='ignore'):
        return np.asarray(a, dtype=np.float64)


def _orient_array(ax, ay, bx, by, x, y):
    """Vectorized certified sign filter; exact fallback only for uncertain rows."""
    # Use separate axis scales, including each event, just as JavaScript does.
    mx = np.maximum(np.maximum(abs(ax), abs(bx)), np.abs(x))
    my = np.maximum(np.maximum(abs(ay), abs(by)), np.abs(y))
    with np.errstate(divide='ignore', under='ignore', over='ignore', invalid='ignore'):
        ex = np.clip(np.floor(np.log2(mx)), -1023, 1023).astype(np.int64)
        ey = np.clip(np.floor(np.log2(my)), -1023, 1023).astype(np.int64)
        sx, sy = np.exp2(-ex), np.exp2(-ey)
        dx, px = bx*sx-ax*sx, x*sx-ax*sx
        dy, py = by*sy-ay*sy, y*sy-ay*sy
        left, right = dx*py, dy*px
        d = left-right
        safe = np.abs(d) > 8*_EPS*(np.abs(left)+np.abs(right))
        safe &= (dx == 0) | (py == 0) | (np.abs(left) >= _TINY)
        safe &= (dy == 0) | (px == 0) | (np.abs(right) >= _TINY)
        for v in (ax, bx, x):
            safe &= (v == 0) | (np.abs(v*sx) >= _TINY)
        for v in (ay, by, y):
            safe &= (v == 0) | (np.abs(v*sy) >= _TINY)
    result = np.sign(d).astype(np.int8)
    for i in np.flatnonzero(~safe):
        result[i] = _exact_orient(ax, ay, bx, by, x[i], y[i])
    return result


def quadrant_mask(spec, xarray, yarray):
    """Boolean selected-sector mask of all broadcast events; nonfinite is False."""
    q = normalize_quadrant(spec)
    x, y = np.broadcast_arrays(_array(xarray, 'xarray'), _array(yarray, 'yarray'))
    shape = x.shape
    x, y = x.ravel(), y.ravel()
    valid = np.isfinite(x) & np.isfinite(y)
    t, b, l, r = (q[k] for k in ('xTop', 'xBottom', 'yLeft', 'yRight'))
    # Codes: SW=0, SE=1, NW=2, NE=3. Preserve the scalar test priority exactly.
    result = np.zeros(x.size, dtype=np.int8)
    inside = valid & (x >= min(t, b)) & (x < max(t, b)) & (y >= min(l, r)) & (y < max(l, r))
    if t > b and l < r:
        ne = (x >= t) & (y >= r)
        sw = (x < b) & (y < l)
        result[:] = np.where((x < t) & (y >= l), 2, 1)
        central = inside & ~ne & ~sw
        if np.any(central):
            result[central] = np.where(_orient_array(b, l, t, r, x[central], y[central]) > 0, 2, 1)
        result[ne] = 3
        result[sw] = 0
    else:
        nw = (x < t) & (y >= l)
        se = (x >= b) & (y < r)
        result[:] = np.where((x >= t) & (y >= r), 3, 0)
        central = inside & ~nw & ~se
        if np.any(central):
            result[central] = np.where(_orient_array(t, l, b, r, x[central], y[central]) >= 0, 3, 0)
        result[se & ~nw] = 1
        result[nw] = 2
    return (valid & (result == _SECTORS.index(q['sector']))).reshape(shape)


def _interpolate(a, b, axis, value):
    j = 1-axis
    fraction = (_fraction(value)-_fraction(a[axis])) / (_fraction(b[axis])-_fraction(a[axis]))
    other = float(_fraction(a[j]) + (_fraction(b[j])-_fraction(a[j]))*fraction)
    return [value, other] if axis == 0 else [other, value]


def _clean(vertices):
    p = []
    for v in vertices:
        if not p or v != p[-1]:
            p.append(list(v))
    if len(p) > 1 and p[0] == p[-1]:
        p.pop()
    changed = True
    while changed and len(p) > 2:
        changed = False
        for i, b in enumerate(p):
            a, c = p[i-1], p[(i+1) % len(p)]
            if a == c or _orient(*a, *c, *b) == 0:
                p.pop(i)
                changed = True
                break
    if len(p) == 2 and p[0] == p[1]:
        p.pop()
    return p


def _clip(vertices, xr, yr):
    p = vertices
    for axis, value, greater in ((0, xr[0], True), (0, xr[1], False),
                                  (1, yr[0], True), (1, yr[1], False)):
        if not p:
            break
        out = []
        a = p[-1]
        ina = a[axis] >= value if greater else a[axis] <= value
        for b in p:
            inb = b[axis] >= value if greater else b[axis] <= value
            if ina != inb:
                out.append(_interpolate(a, b, axis, value))
            if inb:
                out.append(list(b))
            a, ina = b, inb
        p = out
    return _clean(p)


def quadrant_polygon(spec, x_range, y_range):
    """Clip the analytic unbounded sector outline without changing membership."""
    q = normalize_quadrant(spec)
    xr, yr = _range(x_range, 'x_range'), _range(y_range, 'y_range')
    t, b, l, r = (q[k] for k in ('xTop', 'xBottom', 'yLeft', 'yRight'))
    left, right = min(xr[0], t, b), max(xr[1], t, b)
    bottom, top = min(yr[0], l, r), max(yr[1], l, r)
    sector = q['sector']
    if t > b and l < r:
        a, z = [t, r], [b, l]
        if sector == '++':
            p = [a, [right, r], [right, top], [t, top]]
        elif sector == '--':
            p = [[left, bottom], [b, bottom], z, [left, l]]
        elif sector == '-+':
            p = [[left, l], z, a, [t, top], [left, top]]
        else:
            p = [[b, bottom], [right, bottom], [right, r], a, z]
    else:
        a, z = [t, l], [b, r]
        if sector == '-+':
            p = [[left, l], a, [t, top], [left, top]]
        elif sector == '+-':
            p = [[b, bottom], [right, bottom], [right, r], z]
        elif sector == '++':
            p = [a, z, [right, r], [right, top], [t, top]]
        else:
            p = [[left, bottom], [b, bottom], z, a, [left, l]]
    return _clip(_clean(p), xr, yr)
