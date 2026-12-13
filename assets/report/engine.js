/* Offline FACS numerical engine. No DOM, network, or dependencies.
 * CommonJS: require('./engine.js'); browser/worker: globalThis.FacsCore.
 * rawColumns is an array of numeric columns in sample.channels order, each of
 * length sample.event_count. Inputs and plans are never modified.
 * evaluate(sample,rawColumns,plan,options?) ->
 * {masks, counts, columns:{raw,comp,transformed}, errors,event_count}.
 * evaluate/view options and summary's fifth argument accept subset:{id,rootMask,
 * revision?}. rootMask must be an explicit full-embedded-length numeric 0/1 array
 * or numeric typed array (never event indices, booleans or a truthy mask). The
 * subset root controls gates/count denominators, not column lengths/event IDs.
 * id should be FacsSubsetAnalysis.evaluateContext(...).identity for provenance.
 * masks[id] is Uint8Array on success, null on failure; counts use null, never
 * a fabricated zero, for failed gates. Percentages refer to embedded events.
 * view -> full-length Float64Array x/y, copied parent/backgate masks, counts,
 * optional statistics (only when statChannel is provided), and elapsed_ms.
 * Omitted y uses x (histogram); default stat space is raw without compensation,
 * comp otherwise. opts.statSpace can explicitly select transformed statistics.
 * summary(sample, rawColumns, plan, stats=plan.statistics) -> counts/statistics.
 * Statistics: finite selected values only; std ddof=1; NumPy linear quantiles;
 * geometric_mean=null if any finite value<=0; cv=100*std/mean if mean>0;
 * rcv=100*(q75-q25)/1.349/abs(median) if median!=0. Empty metrics are null.
 * Processing rejects panel mappings that shadow a physical PnN with another
 * channel. Compensation detectors must be actual PnN labels; unique PnS and
 * panel aliases remain supported for gates, transforms, views and statistics.
 * Cache assumes rawColumns/sample are immutable. clearCache(rawColumns) can
 * explicitly release cached processing. Only the most recent plan is retained.
 */
(function (root) {
  'use strict';
  const LN10 = Math.LN10;
  const EPS = Number.EPSILON;
  const OWN = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const SPACES = new Set(['raw', 'comp', 'transformed']);
  const processing = new WeakMap();
  const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
  function fail(message) { throw new Error(message); }
  function quadrantGeometry() {
    const q = root.FacsQuadrant || (typeof require === 'function' ? require('./quadrant.js') : null);
    if (!q) fail('FacsQuadrant is unavailable');
    return q;
  }
  function finite(v, label) {
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(label + ' must be a finite number');
    return v;
  }
  function object(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function parameter(spec, key, fallback) {
    return OWN(spec, key) ? finite(spec[key], key) : fallback;
  }
  function signature(value) {
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'number' && !Number.isFinite(value)) fail('Plan contains a non-finite number');
      if (value === undefined || typeof value === 'function') fail('Plan contains a non-JSON value');
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) return '[' + value.map(signature).join(',') + ']';
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + signature(value[k])).join(',') + '}';
  }
  function normalize(plan) {
    const p = plan == null ? {} : plan;
    if (!object(p)) fail('Plan must be an object');
    if (p.schema_version !== undefined && p.schema_version !== 1) fail('Only schema_version=1 is supported');
    const compensation = p.compensation === undefined ? 'none' : p.compensation;
    const data_state = p.data_state === undefined ? 'uncompensated' : p.data_state;
    if (!['uncompensated', 'already_compensated'].includes(data_state)) fail('Invalid data_state');
    if (data_state === 'already_compensated' && compensation !== 'none') fail('Double compensation refused: data_state is already_compensated');
    if (compensation !== 'none' && compensation !== 'embedded' && !object(compensation)) fail('Invalid compensation specification');
    const panel = p.panel === undefined ? {} : p.panel;
    const transforms = p.transforms === undefined ? {} : p.transforms;
    const gates = p.gates === undefined ? [] : p.gates;
    if (!object(panel) || !object(transforms) || !Array.isArray(gates)) fail('panel/transforms must be objects and gates an array');
    return {compensation, data_state, panel, transforms, gates, statistics: p.statistics || []};
  }
  function checkSample(sample, rawColumns) {
    if (!sample || !Array.isArray(sample.channels)) fail('Sample needs channels');
    const n = sample.event_count;
    if (!Number.isSafeInteger(n) || n < 0) fail('Invalid sample.event_count');
    const names = new Set();
    for (const ch of sample.channels) {
      if (!ch || typeof ch.pnn !== 'string' || !ch.pnn) fail('Channel needs a nonempty PnN');
      if (names.has(ch.pnn)) fail('Duplicate PnN channel: ' + ch.pnn);
      names.add(ch.pnn);
    }
    if (!Array.isArray(rawColumns) || rawColumns.length !== sample.channels.length) fail('rawColumns must match sample.channels');
    for (const col of rawColumns) {
      if (!(Array.isArray(col) || col instanceof Float32Array || col instanceof Float64Array) || col.length !== n) fail('Raw column length/type does not match event_count');
    }
    return n;
  }
  function resolveChannel(sample, label, plan) {
    if (typeof label !== 'string' || !label) fail('Channel label must be a nonempty string');
    if (!sample || !Array.isArray(sample.channels)) fail('Sample needs channels');
    const channels = sample.channels;
    // An actual detector name cannot be shadowed by a panel alias.
    let matches = [];
    channels.forEach((ch, i) => { if (ch.pnn === label) matches.push(i); });
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) fail('Duplicate PnN channel: ' + label);
    const panel = plan && plan.panel || {};
    let target = OWN(panel, label) ? panel[label] : label;
    if (object(target)) target = target.channel;
    if (typeof target !== 'string' || !target) fail('Invalid panel mapping for ' + label);
    matches = [];
    channels.forEach((ch, i) => { if (ch.pnn === target) matches.push(i); });
    if (!matches.length) channels.forEach((ch, i) => { if (ch.pns && ch.pns === target) matches.push(i); });
    if (matches.length !== 1) fail('Channel ' + JSON.stringify(label) + ' -> ' + JSON.stringify(target) + ': expected one match, got ' + matches.length);
    return matches[0];
  }
  function validatePanel(sample, p) {
    // Python resolves panel mappings before detector names. Refuse any mapping
    // that would change a physical PnN's identity, before processing/caching.
    for (let i = 0; i < sample.channels.length; i++) {
      const label = sample.channels[i].pnn;
      if (!OWN(p.panel, label)) continue;
      const entry = p.panel[label], target = object(entry) ? entry.channel : entry;
      let resolved;
      try { resolved = resolveChannel(sample, target, {}); }
      catch (_) { fail('Panel mapping shadows physical PnN ' + label + ': invalid target'); }
      if (resolved !== i) fail('Panel mapping shadows physical PnN ' + label + ' -> ' + target);
    }
  }
  function logAdd(a, b) {
    if (a === -Infinity) return b;
    if (b === -Infinity) return a;
    const hi = Math.max(a, b);
    return hi + Math.log1p(Math.exp(Math.min(a, b) - hi));
  }
  function logExpm1(x) { return x > 40 ? x + Math.log1p(-Math.exp(-x)) : Math.log(Math.expm1(x)); }
  function logicle(spec) {
    const T = parameter(spec, 'T', 262144), W = parameter(spec, 'W', 0.5);
    const M = parameter(spec, 'M', 4.5), A = parameter(spec, 'A', 0);
    if (!(T > 0 && M > 0 && W >= 0 && W <= M / 2 && A >= -W && A <= M - 2 * W)) fail('Logicle invalid domain: T>0, M>0, 0<=W<=M/2, -W<=A<=M-2W required');
    const b = (M + A) * LN10, w = W / (M + A), x1 = (A + W) / (M + A);
    if (!Number.isFinite(b) || b <= 0) fail('Logicle parameters exceed numeric range');
    let d = b;
    if (W !== 0) {
      // Solve 2*log(d/b) + w*(d+b)=0; monotonic and bracketed.
      let low = 0, high = b;
      for (let i = 0; i < 100; i++) {
        const mid = (low + high) / 2;
        if (2 * Math.log(mid / b) + w * (mid + b) > 0) high = mid;
        else low = mid;
        if (high - low <= 2 * EPS * mid) break;
      }
      d = (low + high) / 2;
    }
    const k = d / b, logRatio = w * (b + d), end = b * (1 - x1);
    const logDen = logAdd(logExpm1(end), logRatio + Math.log(-Math.expm1(-k * end)));
    const logP = Math.log(T) - logDen, logQ = logP + logRatio;
    const p = Math.exp(logP), q = Math.exp(logQ);
    if (!(p > 0 && q > 0 && Number.isFinite(p) && Number.isFinite(q))) fail('Logicle coefficients exceed numeric range');
    function positiveInverse(t) {
      if (t === 0) return 0;
      if (t < 40) return p * Math.expm1(t) - q * Math.expm1(-k * t);
      return Math.exp(logAdd(logP + logExpm1(t), logQ + Math.log(-Math.expm1(-k * t))));
    }
    function forward(x) {
      if (!Number.isFinite(x)) return NaN;
      if (x === 0) return x1;
      const value = Math.abs(x), logValue = Math.log(value);
      let t;
      if (W === 0) {
        // Exact W=0 limit; avoids FlowUtils' near-zero Halley failure sentinel.
        const ratio = value / p / 2;
        t = Number.isFinite(ratio) ? Math.asinh(ratio) : logValue - logP;
      } else {
        let high = logValue - logP > 40 ? logValue - logP : Math.log1p(value / p);
        if (!Number.isFinite(high)) high = logValue - logP + 1;
        let low = 0;
        t = value < p ? value / (p + q * k) : Math.max(0, logValue - logP);
        if (!(t > low && t < high)) t = high / 2;
        for (let iteration = 0; iteration < 80; iteration++) {
          let residual, derivative;
          if (t < 40) {
            const et = Math.exp(t), en = Math.exp(-k * t);
            residual = (p * Math.expm1(t) - q * Math.expm1(-k * t)) - value;
            derivative = p * et + q * k * en;
          } else {
            // Newton in log space prevents overflow at extreme positive values.
            const e = Math.exp(-t), en = Math.exp(-(1 + k) * t);
            const scaled = 1 + (q / p - 1) * e - (q / p) * en;
            residual = logP + t + Math.log(scaled) - logValue;
            derivative = (1 + q / p * k * en) / scaled;
          }
          if (residual > 0) high = t;
          else if (residual < 0) low = t;
          else break;
          const step = residual / derivative;
          if (Math.abs(step) <= EPS * Math.max(Math.abs(t), Number.MIN_VALUE)) break;
          const candidate = t - step;
          const next = candidate > low && candidate < high ? candidate : (low + high) / 2;
          if (next === t) break;
          t = next;
          if (iteration === 79) fail('Logicle did not converge');
        }
      }
      return x1 + (x < 0 ? -t : t) / b;
    }
    function inverse(y) {
      if (!Number.isFinite(y)) return NaN;
      const delta = y - x1;
      if (delta === 0) return 0;
      return (delta < 0 ? -1 : 1) * positiveInverse(Math.abs(delta) * b);
    }
    return {forward, inverse};
  }
  function makeTransform(spec) {
    if (!object(spec) || typeof spec.type !== 'string') fail('Transform needs a type');
    for (const key of Object.keys(spec)) if (key !== 'type') finite(spec[key], 'transform.' + key);
    if (spec.type === 'logicle') return logicle(spec);
    if (spec.type === 'hyperlog' || spec.type === 'biex') fail('Unsupported HTML transform: ' + spec.type + ' (not Logicle)');
    if (spec.type === 'linear') {
      const scale = parameter(spec, 'scale', 1), offset = parameter(spec, 'offset', 0);
      if (scale === 0) fail('linear scale must be nonzero');
      return {forward: x => Number.isFinite(x) ? x * scale + offset : NaN,
        inverse: y => Number.isFinite(y) ? (y - offset) / scale : NaN};
    }
    if (spec.type === 'asinh') {
      const cofactor = parameter(spec, 'cofactor', 150);
      if (cofactor <= 0) fail('asinh cofactor must be positive');
      return {forward: x => Number.isFinite(x) ? Math.asinh(x / cofactor) : NaN,
        inverse: y => Number.isFinite(y) ? Math.sinh(y) * cofactor : NaN};
    }
    if (spec.type === 'log10') {
      const offset = parameter(spec, 'offset', 1);
      return {forward: x => Number.isFinite(x) && x + offset > 0 ? Math.log10(x + offset) : NaN,
        inverse: y => Number.isFinite(y) ? Math.pow(10, y) - offset : NaN};
    }
    fail('Unsupported transform: ' + spec.type);
  }
  function inverseMatrix(matrix) {
    const n = matrix.length;
    if (!n || !matrix.every(row => Array.isArray(row) && row.length === n)) fail('Spillover must be a nonempty square matrix');
    let norm = 0;
    const a = matrix.map(row => row.map(v => { finite(v, 'Spillover matrix value'); norm = Math.max(norm, Math.abs(v)); return v; }));
    const inv = Array.from({length: n}, (_, i) => Array.from({length: n}, (_, j) => i === j ? 1 : 0));
    if (!norm) fail('Spillover matrix is singular');
    for (let j = 0; j < n; j++) {
      let pivot = j;
      for (let i = j + 1; i < n; i++) if (Math.abs(a[i][j]) > Math.abs(a[pivot][j])) pivot = i;
      if (Math.abs(a[pivot][j]) <= n * EPS * norm) fail('Spillover matrix is singular or numerically rank deficient');
      [a[pivot], a[j]] = [a[j], a[pivot]];
      [inv[pivot], inv[j]] = [inv[j], inv[pivot]];
      const divisor = a[j][j];
      for (let c = 0; c < n; c++) { a[j][c] /= divisor; inv[j][c] /= divisor; }
      for (let i = 0; i < n; i++) {
        if (i === j) continue;
        const factor = a[i][j];
        for (let c = 0; c < n; c++) { a[i][c] -= factor * a[j][c]; inv[i][c] -= factor * inv[j][c]; }
      }
    }
    for (const row of inv) for (const value of row) if (!Number.isFinite(value)) fail('Spillover inverse is non-finite');
    return inv;
  }
  function doCompensation(sample, rawColumns, p) {
    const c = p.compensation;
    if (c === 'none') return rawColumns;
    const spec = c === 'embedded' ? sample.spillover : c;
    if (!object(spec)) fail('Embedded compensation requested but no spillover exists');
    const detectors = spec.detectors, matrix = spec.matrix;
    if (!Array.isArray(detectors) || !detectors.length || !Array.isArray(matrix) || matrix.length !== detectors.length) fail('Compensation needs detectors and a square spillover matrix');
    if (new Set(detectors).size !== detectors.length) fail('Duplicate compensation detector labels');
    const indices = detectors.map(label => {
      if (typeof label !== 'string' || !sample.channels.some(ch => ch.pnn === label)) fail('Compensation detectors must use actual PnN labels (no panel aliases or PnS): ' + label);
      return resolveChannel(sample, label, {});
    });
    if (new Set(indices).size !== indices.length) fail('Duplicate resolved compensation channels');
    const inv = inverseMatrix(matrix), n = sample.event_count, m = indices.length;
    const columns = rawColumns.slice(), sources = indices.map(index => rawColumns[index]);
    for (let j = 0; j < m; j++) {
      // Same products summed in the same k order as before; only lookups are hoisted.
      const out = new Float64Array(n), weights = Float64Array.from(inv, row => row[j]);
      for (let e = 0; e < n; e++) {
        let value = 0;
        for (let k = 0; k < m; k++) value += sources[k][e] * weights[k];
        out[e] = value;
      }
      columns[indices[j]] = out;
    }
    return columns;
  }
  function compensate(sample, rawColumns, plan) {
    checkSample(sample, rawColumns);
    const p = normalize(plan);
    validatePanel(sample, p);
    return doCompensation(sample, rawColumns, p);
  }
  function prepare(sample, rawColumns, p) {
    if (!sample || !Array.isArray(sample.channels)) fail('Sample needs channels');
    validatePanel(sample, p);
    let cache = processing.get(rawColumns);
    const compKey = signature({compensation: p.compensation, data_state: p.data_state, panel: p.panel, spillover: sample.spillover || null});
    if (!cache || cache.sample !== sample || cache.compKey !== compKey) {
      checkSample(sample, rawColumns);
      cache = {sample, compKey, columns: {raw: rawColumns, comp: doCompensation(sample, rawColumns, p)}};
      processing.set(rawColumns, cache);
    }
    const transformKey = signature(p.transforms);
    if (cache.transformKey !== transformKey || !cache.columns.transformed) {
      // Each transformed column is forward() applied to its own compensated
      // column, so a column whose channel and spec are unchanged is reused.
      const columns = cache.columns.comp.slice(), resolved = new Set();
      const previous = cache.transformedColumns || new Map(), current = new Map();
      for (const label of Object.keys(p.transforms)) {
        const index = resolveChannel(sample, label, p);
        if (resolved.has(index)) fail('Multiple transforms resolve to the same channel: ' + label);
        resolved.add(index);
        const columnKey = index + '|' + signature(p.transforms[label]);
        let dst = previous.get(columnKey);
        if (!dst) {
          const tr = makeTransform(p.transforms[label]), src = columns[index];
          dst = new Float64Array(src.length);
          for (let i = 0; i < src.length; i++) dst[i] = tr.forward(src[i]);
        }
        columns[index] = dst; current.set(columnKey, dst);
      }
      cache.transformedColumns = current;
      cache.columns = {raw: cache.columns.raw, comp: cache.columns.comp, transformed: columns};
      cache.transformKey = transformKey;
      cache.evaluationKey = undefined;
      cache.evaluation = undefined;
      resetMemo(cache);
    }
    return cache;
  }
  // Gate masks are memoized by lineage token: a token names one gate definition
  // over one parent/reference lineage, so the mask it names depends only on the
  // current columns. Tokens are interned integers (no nested key growth) and are
  // reset with the columns, together with statistics keyed by them.
  function resetMemo(cache) {
    cache.lineageIds = new Map(); cache.lineageChars = 0;
    cache.lineageMasks = new Map(); cache.statistics = new Map();
  }
  function lineageToken(cache, key) {
    let id = cache.lineageIds.get(key);
    if (id === undefined) { id = cache.lineageIds.size + 1; cache.lineageIds.set(key, id); cache.lineageChars += key.length; }
    return id;
  }
  function dimensionIndices(sample, p, gate) {
    const dims = gate.dimensions;
    if (!Array.isArray(dims) || !dims.length || dims.some(d => !object(d) || typeof d.channel !== 'string')) fail('Gate dimensions need channel strings');
    const indices = dims.map(d => resolveChannel(sample, d.channel, p));
    if (new Set(indices).size !== indices.length) fail('Duplicate gate dimensions/channels');
    return indices;
  }
  function polygonContains(vertices, x, y) {
    let winding = 0;
    for (let i = 0; i < vertices.length; i++) {
      const a = vertices[i], b = vertices[(i + 1) % vertices.length];
      const side = (b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1]);
      if (a[1] <= y) {
        if (b[1] > y && side > 0) winding++;
      } else if (b[1] <= y && side < 0) winding--;
    }
    // Match FlowUtils C winding_counts % 2 != 0, including self intersections.
    return winding % 2 !== 0;
  }
  function geometricMask(sample, p, columns, gate, parent) {
    const space = gate.space === undefined ? 'raw' : gate.space;
    if (!SPACES.has(space)) fail('Unknown gate space: ' + space);
    const indices = dimensionIndices(sample, p, gate), dims = gate.dimensions;
    const data = indices.map(i => columns[space][i]), n = sample.event_count, out = new Uint8Array(n);
    let vertices, cx, cy, inverse, limit, quadrantContains;
    if (gate.type === 'quadrant') {
      if (indices.length !== 2) fail('Quadrant needs exactly two dimensions');
      const q = quadrantGeometry();
      quadrantContains = q.compile(q.normalize(gate.quadrant));
    } else if (gate.type === 'rectangle') {
      for (const dim of dims) {
        if (dim.min != null) finite(dim.min, 'Gate min');
        if (dim.max != null) finite(dim.max, 'Gate max');
        if (dim.min != null && dim.max != null && dim.min >= dim.max) fail('Gate min must be below max');
      }
    } else if (gate.type === 'polygon') {
      if (indices.length !== 2) fail('Polygon needs exactly two dimensions');
      vertices = gate.vertices;
      if (!Array.isArray(vertices) || vertices.length < 3 || vertices.some(v => !Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite))) fail('Polygon requires >=3 finite 2D vertices');
    } else if (gate.type === 'ellipse') {
      if (indices.length !== 2) fail('Ellipse needs exactly two dimensions');
      const center = gate.center, covariance = gate.covariance;
      if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite) || !Array.isArray(covariance) || covariance.length !== 2 || covariance.some(row => !Array.isArray(row) || row.length !== 2 || !row.every(Number.isFinite))) fail('Ellipse requires finite center and 2x2 covariance');
      [cx, cy] = center;
      const a = covariance[0][0], b = covariance[0][1], c = covariance[1][0], d = covariance[1][1];
      const det = a * d - b * c;
      if (Math.abs(b - c) > 1e-8 + 1e-5 * Math.abs(c) || !(a > 0 && d > 0 && det > 0 && Number.isFinite(det))) fail('Ellipse covariance must be symmetric positive definite');
      inverse = [d / det, -b / det, -c / det, a / det];
      limit = gate.distance_square === undefined ? 1 : finite(gate.distance_square, 'distance_square');
      if (limit <= 0) fail('distance_square must be positive');
    } else fail('Unsupported gate type: ' + gate.type);
    for (let i = 0; i < n; i++) {
      if (!parent[i]) continue;
      if (data.some(col => !Number.isFinite(col[i]))) continue;
      let inside = true;
      if (gate.type === 'rectangle') {
        for (let j = 0; j < dims.length; j++) {
          const v = data[j][i], dim = dims[j];
          if ((dim.min != null && v < dim.min) || (dim.max != null && v >= dim.max)) { inside = false; break; }
        }
      } else if (gate.type === 'polygon') inside = polygonContains(vertices, data[0][i], data[1][i]);
      else if (gate.type === 'quadrant') inside = quadrantContains(data[0][i], data[1][i]);
      else {
        const dx = data[0][i] - cx, dy = data[1][i] - cy;
        const d2 = dx * dx * inverse[0] + dx * dy * inverse[1] + dy * dx * inverse[2] + dy * dy * inverse[3];
        inside = d2 <= limit;
      }
      if (inside) out[i] = 1;
    }
    return out;
  }
  function pct(a, b) { return b ? 100 * a / b : null; }
  function sum(mask) { let n = 0; for (const x of mask) n += x ? 1 : 0; return n; }
  function subsetRoot(options, n) {
    if (options == null || !OWN(options, 'subset')) return null;
    const subset = options.subset;
    if (!object(subset) || typeof subset.id !== 'string' || !subset.id.trim()) fail('subset needs a nonempty id and explicit binary rootMask');
    if (subset.revision !== undefined && (!Number.isSafeInteger(subset.revision) || subset.revision < 0)) fail('subset.revision must be a nonnegative safe integer');
    const input = subset.rootMask;
    if (!(Array.isArray(input) || (ArrayBuffer.isView(input) && typeof input.length === 'number')) || input.length !== n) fail('subset.rootMask must be a full-length binary embedded-event mask');
    const mask = new Uint8Array(n), packed = [];
    let count = 0, bits = 0;
    for (let i = 0; i < n; i++) {
      const value = input[i];
      if (value !== 0 && value !== 1) fail('subset.rootMask must contain numeric binary 0/1 values only');
      mask[i] = value; count += value; bits |= value << (i % 16);
      if (i % 16 === 15 || i === n - 1) { packed.push(String.fromCharCode(bits)); bits = 0; }
    }
    // Exact packed bits, not a lossy hash or array object identity: clones reuse
    // cache safely, in-place mask changes and equal-count masks never collide.
    return {mask, count, key:signature([subset.id, subset.revision ?? null, n, packed.join('')])};
  }
  const lineageOf = new WeakMap();
  function evaluate(sample, rawColumns, plan, options) {
    const p = normalize(plan), cache = prepare(sample, rawColumns, p);
    const n = sample.event_count, subset = subsetRoot(options, n);
    // signature(array) is '[' + item signatures joined by ',' + ']'; the per-gate
    // signatures are kept for the lineage tokens below.
    const gateSignatures = p.gates.map(signature);
    const key = '[' + gateSignatures.join(',') + ']' + (subset ? '\nsubset:' + subset.key : '');
    if (cache.evaluation && cache.evaluationKey === key) return cache.evaluation;
    if (cache.lineageChars > 4e6) resetMemo(cache);
    const previous = cache.lineageMasks, current = new Map();
    const masks = Object.create(null), errors = Object.create(null), rootCount = subset ? subset.count : n;
    const tokens = Object.create(null);
    masks.root = subset ? subset.mask : new Uint8Array(n).fill(1);
    tokens.root = lineageToken(cache, subset ? 'subset\u0000' + subset.key : 'root');
    const rows = [{id: 'root', parent: null, count: rootCount, parent_count: rootCount, percent_parent: pct(rootCount, rootCount), percent_total: pct(rootCount, rootCount)}];
    const byId = Object.create(null); byId.root = rows[0];
    p.gates.forEach((gate, g) => {
      if (!object(gate) || typeof gate.id !== 'string' || !gate.id.trim() || OWN(masks, gate.id)) fail('Gate IDs must be unique, nonempty, and cannot be root');
      const id = gate.id, parentId = gate.parent === undefined ? 'root' : gate.parent;
      let parentCount = OWN(byId, parentId) ? byId[parentId].count : null;
      try {
        if (!OWN(masks, parentId)) fail('Unknown or forward parent reference: ' + parentId);
        if (masks[parentId] === null) fail('Parent gate ' + parentId + ' failed: ' + errors[parentId]);
        const parent = masks[parentId];
        let token, memo;
        if (gate.type === 'boolean') {
          const refs = gate.refs, op = gate.operator;
          if (!['and', 'or', 'not'].includes(op) || !Array.isArray(refs) || !refs.length || (op === 'not' && refs.length !== 1)) fail('Invalid Boolean gate operator/references');
          for (const ref of refs) {
            if (!OWN(masks, ref)) fail('Unknown or forward Boolean reference: ' + ref);
            if (masks[ref] === null) fail('Referenced gate ' + ref + ' failed: ' + errors[ref]);
          }
          token = lineageToken(cache, gateSignatures[g] + '\u0000' + tokens[parentId] + '\u0000' + refs.map(ref => tokens[ref]).join(','));
          memo = previous.get(token);
          if (!memo) {
            const mask = new Uint8Array(n);
            for (let i = 0; i < n; i++) {
              if (!parent[i]) continue;
              const inside = op === 'not' ? !masks[refs[0]][i] : op === 'and' ? refs.every(r => masks[r][i]) : refs.some(r => masks[r][i]);
              if (inside) mask[i] = 1;
            }
            memo = {mask, count: sum(mask)};
          }
        } else {
          token = lineageToken(cache, gateSignatures[g] + '\u0000' + tokens[parentId]);
          memo = previous.get(token);
          if (!memo) { const mask = geometricMask(sample, p, cache.columns, gate, parent); memo = {mask, count: sum(mask)}; }
        }
        masks[id] = memo.mask; tokens[id] = token; current.set(token, memo);
        const count = memo.count;
        const row = {id, parent: parentId, count, parent_count: parentCount, percent_parent: pct(count, parentCount), percent_total: pct(count, rootCount)};
        rows.push(row); byId[id] = row;
      } catch (error) {
        masks[id] = null;
        errors[id] = error.message || String(error);
        const row = {id, parent: parentId, count: null, parent_count: parentCount, percent_parent: null, percent_total: null, error: errors[id]};
        rows.push(row); byId[id] = row;
      }
    });
    cache.evaluationKey = key;
    cache.evaluation = {masks, counts: rows, columns: cache.columns, errors, event_count: n};
    cache.lineageMasks = current;
    lineageOf.set(cache.evaluation, tokens);
    return cache.evaluation;
  }
  function blankStatistics(n, nFinite, nNonfinite) {
    return {n, n_finite: nFinite, n_nonfinite: nNonfinite, median: null, mean: null, std: null,
      geometric_mean: null, q01: null, q05: null, q25: null, q75: null, q95: null, q99: null,
      min: null, max: null, cv: null, rcv: null};
  }
  function quantile(sorted, fraction) {
    const at = (sorted.length - 1) * fraction, low = Math.floor(at), high = Math.ceil(at), t = at - low;
    if (low === high) return sorted[low];
    // NumPy's linear interpolation keeps precision near either endpoint.
    const difference = sorted[high] - sorted[low];
    if (Number.isFinite(difference)) return t < 0.5 ? sorted[low] + difference * t : sorted[high] - difference * (1 - t);
    return (1 - t) * sorted[low] + t * sorted[high];
  }
  function statistics(values, mask) {
    if (values == null || !Number.isSafeInteger(values.length)) fail('statistics needs a numeric column');
    if (mask !== undefined && mask !== null && mask.length !== values.length) fail('Statistic mask length mismatch');
    const buffer = new Float64Array(values.length), zeroSigns = [];
    let n = 0, count = 0, maximum = 0, positive = true;
    for (let i = 0; i < values.length; i++) {
      if (mask != null && !mask[i]) continue;
      n++;
      const x = values[i];
      if (!Number.isFinite(x)) continue;
      buffer[count++] = x; maximum = Math.max(maximum, Math.abs(x));
      if (x <= 0) positive = false;
      if (x === 0) zeroSigns.push(Object.is(x, -0));
    }
    const selected = buffer.subarray(0, count), result = blankStatistics(n, count, n - count);
    if (!count) return result;
    // Sum normalized values using Neumaier compensation, avoiding overflow.
    let total = 0, correction = 0, logs = 0;
    for (const x of selected) {
      const value = maximum ? x / maximum : 0, next = total + value;
      correction += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
      total = next;
      if (positive) logs += Math.log(x);
    }
    const scaledMean = (total + correction) / count, mean = scaledMean * maximum;
    let squared = 0;
    for (const x of selected) {
      const delta = maximum ? x / maximum - scaledMean : 0;
      squared += delta * delta;
    }
    const std = count > 1 ? Math.sqrt(squared / (count - 1)) * maximum : null;
    // Native numeric sort orders exactly like (a, b) => a - b except that it puts
    // -0 before +0; restore the stable comparator's input order of signed zeros.
    selected.sort();
    if (zeroSigns.length) {
      let lo = 0, hi = count;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (selected[mid] < 0) lo = mid + 1; else hi = mid; }
      for (let k = 0; k < zeroSigns.length; k++) selected[lo + k] = zeroSigns[k] ? -0 : 0;
    }
    result.mean = mean;
    result.std = Number.isFinite(std) ? std : null;
    result.median = quantile(selected, 0.5);
    result.geometric_mean = positive ? Math.exp(logs / count) : null;
    for (const q of ['01', '05', '25', '75', '95', '99']) result['q' + q] = quantile(selected, Number(q) / 100);
    result.min = selected[0]; result.max = selected[count - 1];
    const cv = mean > 0 && result.std !== null ? result.std / mean * 100 : null;
    const iqr = result.q75 - result.q25;
    const robustSD = Number.isFinite(iqr) ? iqr / 1.349 : result.q75 / 1.349 - result.q25 / 1.349;
    const rcv = result.median !== 0 ? robustSD / Math.abs(result.median) * 100 : null;
    result.cv = Number.isFinite(cv) ? cv : null;
    result.rcv = Number.isFinite(rcv) ? rcv : null;
    if (!Number.isFinite(result.geometric_mean)) result.geometric_mean = null;
    return result;
  }
  function requireMask(evaluation, id) {
    if (!OWN(evaluation.masks, id)) fail('Unknown gate: ' + id);
    if (evaluation.masks[id] === null) fail('Gate ' + id + ' failed: ' + evaluation.errors[id]);
    return evaluation.masks[id];
  }
  function requestedStats(sample, rawColumns, p, evaluation, gate, channel, space) {
    if (!SPACES.has(space)) fail('Unknown statistic space: ' + space);
    const mask = requireMask(evaluation, gate), index = resolveChannel(sample, channel, p);
    // Keyed by the population's lineage token, so statistics of populations an
    // edit did not touch survive the edit; reset with the columns in prepare().
    const cache = processing.get(rawColumns), tokens = lineageOf.get(evaluation);
    if (!cache || !tokens || !OWN(tokens, gate)) return Object.assign({}, statistics(evaluation.columns[space][index], mask));
    const key = tokens[gate] + '|' + index + '|' + space;
    let stats = cache.statistics.get(key);
    if (!stats) {
      stats = statistics(evaluation.columns[space][index], mask);
      // Avoid retaining unbounded statistics from UI channel/space switching.
      if (cache.statistics.size >= 32) cache.statistics.delete(cache.statistics.keys().next().value);
      cache.statistics.set(key, stats);
    }
    return Object.assign({}, stats);
  }
  function view(sample, rawColumns, plan, opts, previewProduct) {
    const started = now(), p = normalize(plan), options = opts || {};
    const evaluation = evaluate(sample, rawColumns, plan, options), space = options.space === undefined ? 'transformed' : options.space;
    if (!SPACES.has(space)) fail('Unknown view space: ' + space);
    if (typeof options.x !== 'string') fail('View needs an x channel');
    const parent = options.parent === undefined ? 'root' : options.parent;
    const x = evaluation.columns[space][resolveChannel(sample, options.x, p)];
    const y = evaluation.columns[space][resolveChannel(sample, options.y == null || options.y === '' ? options.x : options.y, p)];
    const mask = requireMask(evaluation, parent);
    // Optional overlays may outlive a deleted gate. Parent and overlay stay
    // independent, sharing the original event indexes.
    const wantsHighlight = options.backgate != null && options.backgate !== '';
    const highlight = wantsHighlight && OWN(evaluation.masks, options.backgate) ? evaluation.masks[options.backgate] : null;
    const product = previewProduct?.({x, y, mask, highlight});
    const result = product ? {counts:evaluation.counts, stats:null, plotProduct:product} : {
      x:Float64Array.from(x), y:Float64Array.from(y), counts:evaluation.counts, mask:new Uint8Array(mask), stats:null
    };
    if (!product && wantsHighlight) result.highlight = highlight ? new Uint8Array(highlight) : null;
    if (options.statChannel != null && options.statChannel !== '') {
      try {
        const statSpace = options.statSpace || (p.compensation === 'none' && p.data_state !== 'already_compensated' ? 'raw' : 'comp');
        result.stats = requestedStats(sample, rawColumns, p, evaluation, options.statGate === undefined ? parent : options.statGate, options.statChannel, statSpace);
      } catch (error) { result.stats = Object.assign(blankStatistics(null, null, null), {error: error.message || String(error)}); }
    }
    result.elapsed_ms = now() - started;
    return result;
  }
  // Which populations contain every event of one gate? Used by the UI to
  // offer every valid denominator, including overlapping non-ancestor branches.
  function containment(sample, rawColumns, plan, options) {
    const p = normalize(plan), cache = prepare(sample, rawColumns, p), evaluation = evaluate(sample, rawColumns, p, options);
    const gate = options && options.gate, gateMask = gate === 'root' ? evaluation.masks.root : evaluation.masks[gate];
    if (!gateMask) fail('Unknown containment gate: ' + gate);
    const ids = options && options.denominators;
    if (!Array.isArray(ids) || !ids.length) fail('containment needs nonempty denominators');
    const denominators = ids.map(id => {
      const mask = id === 'root' ? evaluation.masks.root : evaluation.masks[id];
      if (!mask) return {id, contains: false, error: 'unknown population'};
      let subset = true;
      for (let i = 0; i < mask.length; i++) if (gateMask[i] && !mask[i]) { subset = false; break; }
      return {id, contains: subset, count: sum(mask)};
    });
    return {gate, denominators};
  }

  function summary(sample, rawColumns, plan, specs, options) {
    const started = now(), p = normalize(plan), evaluation = evaluate(sample, rawColumns, plan, options);
    if (specs === undefined) specs = p.statistics;
    if (object(specs)) specs = specs.stats;
    if (!Array.isArray(specs)) fail('Summary stats must be an array');
    const defaultSpace = p.compensation === 'none' && p.data_state !== 'already_compensated' ? 'raw' : 'comp';
    const rows = specs.map(spec => {
      if (!object(spec)) return Object.assign(blankStatistics(null, null, null), {percent_reference: null, error: 'Statistic specification must be an object'});
      const gate = spec.gate === undefined ? 'root' : spec.gate, space = spec.space === undefined ? defaultSpace : spec.space;
      const denominator = spec.denominator === undefined ? 'root' : spec.denominator;
      const row = {gate, channel: spec.channel, space, denominator, percent_reference: null};
      try {
        const mask = requireMask(evaluation, gate), reference = requireMask(evaluation, denominator);
        for (let i = 0; i < mask.length; i++) if (mask[i] && !reference[i]) fail('Denominator ' + denominator + ' does not contain gate ' + gate);
        const index = resolveChannel(sample, spec.channel, p);
        const metrics = requestedStats(sample, rawColumns, p, evaluation, gate, spec.channel, space);
        return Object.assign(row, {pnn: sample.channels[index].pnn, percent_reference: pct(sum(mask), sum(reference))}, metrics);
      } catch (error) { return Object.assign(row, blankStatistics(null, null, null), {error: error.message || String(error)}); }
    });
    return {counts: evaluation.counts, statistics: rows, elapsed_ms: now() - started};
  }
  // Bytes retained for one rawColumns entry: raw, compensated and transformed
  // columns plus memoized masks, each typed-array buffer counted once.
  function retainedBytes(rawColumns) {
    const cache = processing.get(rawColumns), seen = new Set();
    let bytes = 0;
    const add = v => { if (ArrayBuffer.isView(v) && !seen.has(v.buffer)) { seen.add(v.buffer); bytes += v.buffer.byteLength; } };
    for (const column of rawColumns || []) add(column);
    if (cache) {
      for (const column of cache.columns.comp || []) add(column);
      for (const column of cache.columns.transformed || []) add(column);
      for (const memo of (cache.lineageMasks || new Map()).values()) add(memo.mask);
      if (cache.evaluation) add(cache.evaluation.masks.root);
    }
    return bytes;
  }
  const api = {resolveChannel, makeTransform, compensate, evaluate, statistics, view, summary, containment, retainedBytes,
    clearCache: rawColumns => processing.delete(rawColumns)};
  root.FacsCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
