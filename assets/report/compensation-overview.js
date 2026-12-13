/* Pure root-population compensation overview. No DOM, network, or dependencies.
 * CommonJS: require('./compensation-overview.js'); global: FacsCompOverview.
 * create(FacsCore[, cacheLimits]) -> {compute(sample, rawColumns, request),
 *   clear([rawColumns]), cacheInfo()}. Inputs/engine columns are never modified.
 * Evaluate each numeric plan once, retain BOTH transformed-column references,
 * and use the same root/finite event intersection for each before/after pair.
 * Extents union both states; tiles require explicit frozen per-pair ranges.
 * 1D bins have length bins; 2D bins have length bins*bins, y*bins+x (low y first).
 * Both endpoints are included; viewport clipping is counted, never silently lost.
 * Results contain copies of compact bins/summaries, never event values or masks.
 * Numeric and compact-result LRUs have hard entry/byte limits; oversized entries
 * are computed for the current batch but not retained. Source identity includes
 * the immutable raw-column object and source representation, never a filename.
 */
(function (root) {
  'use strict';
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  function fail(message) { throw new Error(message); }
  function signature(value) {
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'number' && !Number.isFinite(value)) fail('Numeric plan/source contains a non-finite number');
      if (!['string', 'number', 'boolean'].includes(typeof value) && value !== null) fail('Numeric plan/source must contain JSON values');
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      const parts = [];
      for (let i = 0; i < value.length; i++) {
        if (!own(value, i)) fail('Numeric plan/source contains a sparse array');
        parts.push(signature(value[i]));
      }
      return '[' + parts.join(',') + ']';
    }
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + signature(value[k])).join(',') + '}';
  }
  // Gate geometry, display state, statistics, seeds and candidate provenance do
  // not alter the root comparison. The existing validate action validates gates.
  function numericPlan(plan) {
    if (!record(plan)) fail('currentPlan and candidatePlan must be plan objects');
    let compensation = plan.compensation === undefined ? 'none' : plan.compensation;
    if (record(compensation)) compensation = {detectors: compensation.detectors, matrix: compensation.matrix};
    return {schema_version: plan.schema_version === undefined ? 1 : plan.schema_version,
      compensation, data_state: plan.data_state === undefined ? 'uncompensated' : plan.data_state,
      panel: plan.panel === undefined ? {} : plan.panel,
      transforms: plan.transforms === undefined ? {} : plan.transforms, gates: []};
  }
  function numericSpillover(spillover) {
    return record(spillover) ? {detectors: spillover.detectors, matrix: spillover.matrix} : spillover ?? null;
  }
  function extent(low, high) {
    if (low === Infinity) return null;
    if (low < high) return [low, high];
    const delta = Math.max(1, Math.abs(low) * 0.01);
    const a = low - delta, b = high + delta;
    return [Number.isFinite(a) ? a : low, Number.isFinite(b) ? b : high];
  }
  function range(value, axis) {
    if (!Array.isArray(value) || value.length !== 2 || !Number.isFinite(value[0]) || !Number.isFinite(value[1]) || value[0] >= value[1]) fail(axis + ' range must be [finite low, finite high] with low < high');
    return value.slice();
  }
  function bin(value, limits, bins) {
    if (value < limits[0] || value > limits[1]) return -1;
    if (value === limits[1]) return bins - 1;
    const width = limits[1] - limits[0];
    // Halving first also supports finite endpoints whose difference overflows.
    const fraction = Number.isFinite(width) ? (value - limits[0]) / width :
      (value / 2 - limits[0] / 2) / (limits[1] / 2 - limits[0] / 2);
    return Math.max(0, Math.min(bins - 1, Math.floor(fraction * bins)));
  }
  function median(column, mask, count, scratch) {
    if (!count) return null;
    let at = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i]) scratch[at++] = column[i];
    const values = scratch.subarray(0, count);
    values.sort();
    const mid = Math.floor(count / 2);
    if (count % 2) return values[mid];
    const lo = values[mid - 1], hi = values[mid], difference = hi - lo;
    return Number.isFinite(difference) ? hi - difference / 2 : lo / 2 + hi / 2;
  }
  function copyPair(value) {
    const result = {...value};
    for (const key of ['xRange', 'yRange']) if (value[key]) result[key] = value[key].slice();
    for (const key of ['beforeMedians', 'afterMedians']) if (value[key]) result[key] = {...value[key]};
    for (const key of ['beforeBins', 'afterBins']) if (value[key]) result[key] = new Float64Array(value[key]);
    return result;
  }
  function numericBytes(value) {
    const buffers = new Set();
    let bytes = 0;
    for (const column of [...value.columns, value.root]) {
      if (ArrayBuffer.isView(column)) {
        if (!buffers.has(column.buffer)) { buffers.add(column.buffer); bytes += column.buffer.byteLength; }
      } else if (column) bytes += column.length * 8;
    }
    return bytes;
  }
  function create(core = root.FacsCore, options = {}) {
    if (!core || typeof core.evaluate !== 'function' || typeof core.resolveChannel !== 'function') fail('FacsCompOverview needs FacsCore');
    const limits = {maxNumericEntries: 4, maxNumericBytes: 96 * 1024 * 1024,
      maxNumericEntriesPerSource: Number.MAX_SAFE_INTEGER,
      maxResultEntries: 128, maxResultBytes: 16 * 1024 * 1024, ...options};
    for (const [key, value] of Object.entries(limits)) if (!Number.isSafeInteger(value) || value < 1) fail('Invalid overview cache limit: ' + key);
    const numeric = new Map(), results = new Map(), rawIds = new WeakMap();
    let serial = 0, numericSize = 0, resultSize = 0;
    function touch(map, key) {
      const value = map.get(key);
      if (value) { map.delete(key); map.set(key, value); }
      return value;
    }
    function put(map, key, value, maxEntries, maxBytes, kind) {
      const bytes = value.bytes;
      if (bytes > maxBytes) return;
      map.set(key, value);
      if (kind === 'numeric') numericSize += bytes; else resultSize += bytes;
      // Sampled workers keep two states per immutable compact source. Touching
      // currentPlan before inserting a draft makes an older candidate the victim,
      // instead of letting one source's edit history evict all other sources.
      if (kind === 'numeric') {
        let count = 0;
        for (const entry of map.values()) if (entry.token === value.token) count++;
        for (const [oldKey, entry] of map) {
          if (count <= limits.maxNumericEntriesPerSource) break;
          if (entry.token !== value.token) continue;
          map.delete(oldKey); numericSize -= entry.bytes; count--;
        }
      }
      while (map.size > maxEntries || (kind === 'numeric' ? numericSize : resultSize) > maxBytes) {
        const oldest = map.keys().next().value, entry = map.get(oldest);
        map.delete(oldest);
        if (kind === 'numeric') numericSize -= entry.bytes; else resultSize -= entry.bytes;
      }
    }
    function source(sample, columns) {
      if (!sample || typeof sample.id !== 'string' || !sample.id || !Number.isSafeInteger(sample.event_count) || sample.event_count < 0 || !Array.isArray(sample.channels) || !Array.isArray(columns)) fail('Invalid source metadata/raw columns');
      let token = rawIds.get(columns);
      if (token === undefined) { token = ++serial; rawIds.set(columns, token); }
      const representation = sample.representation ?? sample.source?.representation ?? null;
      const key = signature({token, id: sample.id, event_count: sample.event_count,
        sha256: sample.source?.sha256 ?? null, representation,
        channels: sample.channels.map(ch => ({pnn: ch.pnn, pns: ch.pns ?? ''})),
        spillover: numericSpillover(sample.spillover)});
      return {token, key};
    }
    function state(sample, columns, identity, plan, label) {
      try {
        const projected = numericPlan(plan), key = identity.key + '|' + signature(projected);
        let value = touch(numeric, key);
        if (!value) {
          const evaluation = core.evaluate(sample, columns, projected);
          if (!evaluation?.masks?.root || !evaluation.columns?.transformed) fail('Engine did not return root/transformed columns');
          // Retain references before the next plan replaces the engine's cache.
          value = {key, token: identity.token, columns: evaluation.columns.transformed, root: evaluation.masks.root};
          value.bytes = numericBytes(value) + key.length * 2;
          put(numeric, key, value, limits.maxNumericEntries, limits.maxNumericBytes, 'numeric');
        }
        return value;
      } catch (error) { fail(label + ': ' + (error.message || String(error))); }
    }
    function errorPair(pair, sample, error) {
      const result = {id: pair.id, x: pair.x, y: pair.y ?? null, status: 'error',
        error: 'source ' + (sample?.id || '(unknown)') + ': ' + (error.message || String(error)),
        total: sample?.event_count ?? null, included: null, excluded: null, xRange: null};
      if (pair.y != null) result.yRange = null;
      return result;
    }
    function compute(sample, columns, request) {
      if (!record(request) || !['extents', 'tiles'].includes(request.phase)) fail('Overview phase must be extents or tiles');
      if (!Array.isArray(request.pairs) || !request.pairs.length) fail('Overview needs nonempty pairs');
      const ids = new Set();
      for (const pair of request.pairs) {
        if (!record(pair) || typeof pair.id !== 'string' || !pair.id || ids.has(pair.id)) fail('Overview pair IDs must be unique nonempty strings');
        ids.add(pair.id);
      }
      const bins = request.bins === undefined ? 48 : request.bins;
      if (!Number.isSafeInteger(bins) || bins < 2 || bins > 256) fail('Overview bins must be an integer from 2 to 256');
      const envelope = {sampleId: sample?.id ?? request.sampleId, phase: request.phase,
        revision: request.revision === undefined ? null : request.revision, pairs: []};
      let identity, before, after;
      try {
        identity = source(sample, columns);
        if (request.sampleId !== undefined && request.sampleId !== sample.id) fail('Request sampleId does not match source');
        before = state(sample, columns, identity, request.currentPlan, 'currentPlan');
        after = state(sample, columns, identity, request.candidatePlan, 'candidatePlan');
      } catch (error) {
        envelope.pairs = request.pairs.map(pair => errorPair(pair, sample, error));
        return envelope;
      }
      for (const pair of request.pairs) {
        try {
          const x = core.resolveChannel(sample, pair.x, {}), y = pair.y == null ? null : core.resolveChannel(sample, pair.y, {});
          if (sample.channels[x].pnn !== pair.x || (y !== null && sample.channels[y].pnn !== pair.y)) fail('Overview axes must use exact actual PnN labels');
          if (y === x) fail('Overview pair axes must be distinct; use y:null for a histogram');
          let xRange, yRange;
          if (request.phase === 'tiles') {
            if (!record(request.ranges) || !own(request.ranges, pair.id) || !record(request.ranges[pair.id])) fail('Tiles require frozen ranges for pair ' + pair.id);
            xRange = range(request.ranges[pair.id].x, 'x');
            if (y !== null) yRange = range(request.ranges[pair.id].y, 'y');
          }
          const baseKey = before.key + '|' + after.key + '|' + signature([pair.id, pair.x, pair.y ?? null]);
          const tileKey = baseKey + '|' + signature({bins, x: xRange ?? null, y: yRange ?? null});
          const key = request.phase === 'extents' ? baseKey : tileKey;
          const cached = touch(results, key);
          if (cached) { envelope.pairs.push(copyPair(cached.value)); continue; }
          const bx = before.columns[x], ax = after.columns[x], by = y === null ? null : before.columns[y], ay = y === null ? null : after.columns[y];
          const mask = new Uint8Array(sample.event_count);
          let included = 0, xLow = Infinity, xHigh = -Infinity, yLow = Infinity, yHigh = -Infinity;
          for (let i = 0; i < mask.length; i++) {
            if (!before.root[i] || !after.root[i] || !Number.isFinite(bx[i]) || !Number.isFinite(ax[i]) ||
                (y !== null && (!Number.isFinite(by[i]) || !Number.isFinite(ay[i])))) continue;
            mask[i] = 1; included++;
            xLow = Math.min(xLow, bx[i], ax[i]); xHigh = Math.max(xHigh, bx[i], ax[i]);
            if (y !== null) { yLow = Math.min(yLow, by[i], ay[i]); yHigh = Math.max(yHigh, by[i], ay[i]); }
          }
          let summary = touch(results, baseKey)?.value;
          if (!summary) {
            const scratch = new Float64Array(included);
            const beforeMedians = {x: median(bx, mask, included, scratch)}, afterMedians = {x: median(ax, mask, included, scratch)};
            if (y !== null) { beforeMedians.y = median(by, mask, included, scratch); afterMedians.y = median(ay, mask, included, scratch); }
            summary = {id: pair.id, x: pair.x, y: pair.y ?? null, status: 'ready', total: sample.event_count,
              included, excluded: sample.event_count - included, xRange: extent(xLow, xHigh), beforeMedians, afterMedians};
            if (y !== null) summary.yRange = extent(yLow, yHigh);
            put(results, baseKey, {token: identity.token, value: summary, bytes: 512 + baseKey.length * 2}, limits.maxResultEntries, limits.maxResultBytes, 'result');
          }
          let value = summary;
          if (request.phase === 'tiles') {
            const length = y === null ? bins : bins * bins, beforeBins = new Float64Array(length), afterBins = new Float64Array(length);
            let beforeInRange = 0, afterInRange = 0;
            for (let i = 0; i < mask.length; i++) if (mask[i]) {
              const bxi = bin(bx[i], xRange, bins), axi = bin(ax[i], xRange, bins);
              const byi = y === null ? 0 : bin(by[i], yRange, bins), ayi = y === null ? 0 : bin(ay[i], yRange, bins);
              if (bxi >= 0 && byi >= 0) { beforeBins[byi * bins + bxi]++; beforeInRange++; }
              if (axi >= 0 && ayi >= 0) { afterBins[ayi * bins + axi]++; afterInRange++; }
            }
            value = {...summary, xRange, bins, beforeBins, afterBins, beforeInRange, afterInRange,
              beforeOutOfRange: included - beforeInRange, afterOutOfRange: included - afterInRange};
            if (y !== null) value.yRange = yRange;
            put(results, tileKey, {token: identity.token, value, bytes: 512 + tileKey.length * 2 + beforeBins.byteLength + afterBins.byteLength}, limits.maxResultEntries, limits.maxResultBytes, 'result');
          }
          envelope.pairs.push(copyPair(value));
        } catch (error) { envelope.pairs.push(errorPair(pair, sample, error)); }
      }
      return envelope;
    }
    function clear(columns) {
      if (columns === undefined) { numeric.clear(); results.clear(); numericSize = 0; resultSize = 0; return; }
      const token = rawIds.get(columns);
      if (token === undefined) return;
      for (const [key, value] of numeric) if (value.token === token) { numeric.delete(key); numericSize -= value.bytes; }
      for (const [key, value] of results) if (value.token === token) { results.delete(key); resultSize -= value.bytes; }
    }
    return {compute, clear, cacheInfo: () => ({numericEntries: numeric.size, numericBytes: numericSize,
      resultEntries: results.size, resultBytes: resultSize})};
  }
  const api = {create};
  root.FacsCompOverview = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
