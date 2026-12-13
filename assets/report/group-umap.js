/* Pure shared UMAP run facade. Browser/Worker: FacsGroupUmap; CommonJS: require().
 * No DOM, active sample, numerical engine or mutable plan dependency.
 * A v2 group run identifies every coordinate by [eventSources[i],eventIndices[i]].
 * validateRun returns fresh finite JSON (or throws); helpers never mutate history.
 * project returns a run with projected row arrays, unchanged launch provenance,
 * projection:{sourceId,runRowIndices,runRowCount}, and full-run plotOptions:
 * {xRange,yRange,markerRanges,clusterCounts,sourceIds,runCount}.
 * validateSources returns {status,bySource,available,missing,mismatch,unverified,
 * valid,canRecomputeSourceMask}; each bySource record has {status,count}.
 * sampleRows returns aligned values/eventIndices/eventSources plus allocations
 * [{sourceId,available_count,selected_count,provenance}]. Equal-capacity water-fill
 * quotas operate on physical sources, not logical copies. Output source order is
 * lexicographic and each selected source's rows retain input order. maxEvents=0
 * means all finite prepared rows. Nonfinite/invalid rows are rejected, not cleaned.
 */
(function (root) {
  'use strict';
  const own = (v, k) => Object.prototype.hasOwnProperty.call(v, k);
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  const record = v => {
    if (!v || typeof v !== 'object' || Array.isArray(v) || ArrayBuffer.isView(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === null || Object.getPrototypeOf(p) === null;
  };
  function fail(message) { throw new Error('Group UMAP: ' + message); }
  function id(v, label = 'ID') {
    if (typeof v !== 'string' || !v.trim() || unsafe.has(v)) fail(label + ' must be a safe nonempty ID');
    return v;
  }
  function json(v, seen = new Set(), depth = 0) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (!v || typeof v !== 'object' || depth > 80 || seen.has(v)) fail('expected finite acyclic JSON data');
    if (ArrayBuffer.isView(v)) {
      if (typeof v.length !== 'number') fail('DataView is not numeric JSON data');
      return Array.from(v, x => json(x, seen, depth + 1));
    }
    if (!Array.isArray(v) && !record(v)) fail('expected plain JSON data');
    seen.add(v);
    const out = Array.isArray(v) ? [] : {};
    const keys = Array.isArray(v) ? Array.from({length:v.length}, (_, i) => String(i)) : Object.keys(v);
    for (const key of keys) {
      if (unsafe.has(key)) fail('unsafe JSON key');
      const d = Object.getOwnPropertyDescriptor(v, key);
      if (!d || !own(d, 'value')) fail('accessors and sparse arrays are not JSON data');
      if (d.value === undefined && !Array.isArray(v)) continue;
      out[key] = json(d.value, seen, depth + 1);
    }
    seen.delete(v); return out;
  }
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (record(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  function integer(v, label) { if (!Number.isSafeInteger(v) || v < 0) fail(label + ' must be a nonnegative safe integer'); return v; }
  function number(v, label) { if (typeof v !== 'number' || !Number.isFinite(v)) fail(label + ' must be finite'); return v; }
  function pair(v, label) {
    if (!Array.isArray(v) || v.length !== 2) fail(label + ' must have two numbers');
    return v.map(n => number(n, label));
  }
  // Type detection deliberately does not treat a malformed v2 as legacy.
  function isGroupRun(run) {
    if (!record(run)) return false;
    const version = Object.getOwnPropertyDescriptor(run, 'version'), scope = Object.getOwnPropertyDescriptor(run, 'scope');
    return !!version && own(version, 'value') && version.value === 2 && !!scope && own(scope, 'value') && scope.value === 'group';
  }
  function representationOf(input) {
    const s = json(input);
    if (!record(s)) fail('source must be physical metadata');
    const saved = s.representation ?? s.source?.representation;
    const n = s.event_count, total = s.total_count ?? n;
    let r = saved;
    if (r === undefined) {
      integer(n, 'source event_count'); integer(total, 'source total_count');
      if (total < n || !Array.isArray(s.channels)) fail('source representation is unavailable');
      r = {version:1, preprocessing:'flowkit-preprocess-v1', scope:n === total ? 'all' : 'sampled',
        event_count:n, total_count:total, channels:s.channels.map(c => id(c.pnn, 'physical channel'))};
    }
    if (!record(r)) fail('source representation must be an object');
    integer(r.event_count, 'representation event_count'); integer(r.total_count, 'representation total_count');
    if (r.total_count < r.event_count || !Array.isArray(r.channels) || !r.channels.length) fail('invalid source representation');
    r.channels.forEach(c => id(c, 'representation channel'));
    if (new Set(r.channels).size !== r.channels.length) fail('duplicate representation channel');
    if (n !== undefined && r.event_count !== n) fail('source representation event count mismatch');
    if (total !== undefined && r.total_count !== total) fail('source representation total count mismatch');
    if (!['all', 'sampled', 'subset'].includes(r.scope)) fail('invalid source representation scope');
    if (r.scope === 'all' && r.event_count !== r.total_count) fail('all source representation count mismatch');
    if (r.scope === 'all') { delete r.seed; delete r.sampling; r.channels.sort(); }
    if (s.representation !== undefined && s.source?.representation !== undefined &&
        stable(r) !== stable(representationOf({representation:s.source.representation, event_count:n, total_count:total}))) fail('conflicting source representations');
    return r;
  }
  function hashOf(s) {
    const a = s.source?.sha256, b = s.sha256 ?? s.sourceSha256;
    for (const value of [a, b]) if (value != null && (typeof value !== 'string' || !value.trim())) fail('invalid source SHA');
    if (a != null && b != null && a.toLowerCase() !== b.toLowerCase()) fail('conflicting source SHA');
    return a ?? b ?? null;
  }
  function snapshot(s) {
    if (!record(s)) fail('source snapshot must be an object');
    id(s.id, 'source.id'); integer(s.event_count, 'source.event_count'); integer(s.total_count, 'source.total_count');
    if (s.total_count < s.event_count || !Array.isArray(s.channels) || !s.channels.length) fail('invalid physical source snapshot');
    const names = s.channels.map(c => { if (!record(c)) fail('physical channel metadata must be an object'); return id(c.pnn, 'physical PnN'); });
    if (new Set(names).size !== names.length) fail('duplicate physical PnN');
    const hash = hashOf(s);
    if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) fail('source snapshot requires a SHA256 fingerprint');
    if (s.representation === undefined && s.source?.representation === undefined) fail('source snapshot representation is required');
    const r = representationOf(s);
    if (r.version !== 1 || typeof r.preprocessing !== 'string' || !r.preprocessing.trim()) fail('source snapshot requires versioned preprocessing representation');
    if (r.scope !== 'all' && !Number.isSafeInteger(r.seed)) fail('source subset snapshot requires a sampling seed');
    if (r.sampling !== undefined && r.sampling !== null && (typeof r.sampling !== 'string' || !r.sampling.trim())) fail('invalid source sampling identity');
    if (stable(names.slice().sort()) !== stable(r.channels.slice().sort())) fail('physical channels/representation mismatch');
    return s;
  }
  function legacySources(run) {
    const p = run.provenance, r = p.representation ?? p.source?.representation;
    const s = {id:run.sourceId, name:p.sample_name ?? run.sourceId};
    if (p.source !== undefined) s.source = json(p.source);
    if (r !== undefined) s.representation = json(r);
    const n = p.report_embedded_count ?? p.available_count ?? r?.event_count;
    const total = p.total_count ?? r?.total_count;
    if (n !== undefined) s.event_count = n;
    if (total !== undefined) s.total_count = total;
    if (r?.channels) s.channels = r.channels.map(pnn => ({pnn}));
    if (p.sourceSha256 !== undefined || p.sha256 !== undefined) s.sha256 = p.sourceSha256 ?? p.sha256;
    return [s];
  }
  function rawSources(run) { return isGroupRun(run) ? run.sources : legacySources(run); }
  function rawEntries(run) {
    return isGroupRun(run) ? run.entries : run.entryId === undefined ? [] :
      [{entryId:run.entryId, sourceId:run.sourceId, name:run.provenance.sample_name ?? run.sourceId}];
  }
  function rowSources(run) { return isGroupRun(run) ? run.eventSources : run.eventIndices.map(() => run.sourceId); }
  function validateRun(input) {
    const run = json(input);
    if (!record(run)) fail('run must be an object');
    if (run.version !== undefined && ![1, 2].includes(run.version)) fail('unsupported run version');
    if ((run.version === 2 || run.scope === 'group') && !isGroupRun(run)) fail('v2 run requires version:2 and scope:group');
    const group = isGroupRun(run), p = run.provenance;
    id(run.id, 'run.id'); id(run.groupId, 'run.groupId');
    if (!group || run.sourceId !== undefined) id(run.sourceId, 'run.sourceId');
    if (run.entryId !== undefined) id(run.entryId, 'run.entryId');
    if ((run.status !== undefined && run.status !== 'completed') || (run.phase !== undefined && run.phase !== 'completed')) fail('run is not completed');
    const projected = run.projection !== undefined;
    if (!Array.isArray(run.coordinates) || (!run.coordinates.length && !projected)) fail('completed run has no coordinates');
    run.coordinates.forEach(v => pair(v, 'UMAP coordinate'));
    const n = run.coordinates.length;
    if (!Array.isArray(run.eventIndices) || run.eventIndices.length !== n) fail('eventIndices must align with coordinate rows');
    run.eventIndices.forEach(v => integer(v, 'embedded event index'));
    if (!record(p)) fail('run provenance is required');
    for (const [field, expected] of [['groupId', run.groupId], ['sourceId', run.sourceId], ['sampleId', run.sourceId], ['entryId', run.entryId]]) {
      if (p[field] !== undefined && p[field] !== expected) fail('run provenance identity mismatch: ' + field);
    }
    if (p.event_index_space !== undefined && p.event_index_space !== 'embedded-zero-based') fail('run indices must use embedded-zero-based space');
    if (p.event_identity !== undefined && stable(p.event_identity) !== stable(['sourceId', 'embeddedEventIndex'])) fail('run event identity mismatch');
    if (p.algorithm !== undefined && p.algorithm !== 'UMAP') fail('run algorithm must be UMAP');
    if (p.gate !== undefined) id(p.gate, 'launch parent gate');
    if (run.planSignature !== undefined && p.planSignature !== undefined && run.planSignature !== p.planSignature) fail('run plan signature mismatch');
    const signature = run.planSignature ?? p.planSignature;
    if (signature !== undefined && (typeof signature !== 'string' || (p.plan !== undefined && signature !== stable(p.plan)))) fail('run plan snapshot/signature mismatch');
    let sources, entries;
    if (group) {
      if (!Array.isArray(run.sources) || !run.sources.length) fail('v2 sources must be nonempty snapshots');
      sources = run.sources.map(snapshot);
      if (new Set(sources.map(s => s.id)).size !== sources.length) fail('duplicate physical source ID');
      if (!Array.isArray(run.entries) || !run.entries.length) fail('v2 logical entries must be nonempty snapshots');
      entries = run.entries;
      const sourceIds = new Set(sources.map(s => s.id)), entryIds = new Set();
      for (const e of entries) {
        if (!record(e)) fail('entry snapshot must be an object');
        id(e.entryId, 'entry.entryId'); id(e.sourceId, 'entry.sourceId');
        if (typeof e.name !== 'string' || !e.name.trim()) fail('entry name is required');
        if (entryIds.has(e.entryId)) fail('duplicate logical entry ID');
        if (!sourceIds.has(e.sourceId)) fail('entry source is not a declared member');
        entryIds.add(e.entryId);
      }
      if (sources.some(s => !entries.some(e => e.sourceId === s.id))) fail('source has no logical membership snapshot');
      if (run.sourceId !== undefined && !sourceIds.has(run.sourceId)) fail('representative source is not a member');
      if (run.entryId !== undefined && !entries.some(e => e.entryId === run.entryId && (run.sourceId === undefined || e.sourceId === run.sourceId))) fail('representative entry is not a member');
      if (stable(p.sources) !== stable(sources) || stable(p.entries) !== stable(entries)) fail('provenance sources/entries must mirror launch snapshots');
      if (!record(p.plan) || !signature || p.gate === undefined) fail('v2 shared input plan, gate and planSignature are required');
      if (!Array.isArray(run.eventSources) || run.eventSources.length !== n) fail('eventSources must align with coordinate rows');
      run.eventSources.forEach(s => { id(s, 'event source'); if (!sourceIds.has(s)) fail('event source is not a declared member'); });
      if (!Array.isArray(p.channels) || !p.channels.length || new Set(p.channels).size !== p.channels.length) fail('v2 marker channels must be unique');
      p.channels.forEach(c => id(c, 'marker PnN'));
      if (!Array.isArray(p.channelLabels) || p.channelLabels.length !== p.channels.length) fail('v2 channelLabels must cover marker channels');
      const labeled = new Set();
      for (const label of p.channelLabels) {
        if (!record(label) || !p.channels.includes(label.pnn) || labeled.has(label.pnn) || (label.pns != null && typeof label.pns !== 'string')) fail('invalid saved channel label');
        labeled.add(label.pnn);
        if (sources.some(s => !s.channels.some(c => c.pnn === label.pnn))) fail('marker PnN is absent from physical source');
      }
    } else {
      sources = legacySources(run); entries = rawEntries(run);
      if (run.eventSources !== undefined && (!Array.isArray(run.eventSources) || run.eventSources.length !== n || run.eventSources.some(s => s !== run.sourceId))) fail('legacy eventSources must use the fixed source');
      if (p.representation !== undefined && p.source?.representation !== undefined && stable(p.representation) !== stable(p.source.representation)) fail('conflicting saved source representations');
      const r = p.representation ?? p.source?.representation;
      if (r !== undefined) {
        const saved = representationOf({representation:r, event_count:p.report_embedded_count ?? p.available_count ?? r?.event_count, total_count:p.total_count ?? r?.total_count});
        if (run.eventIndices.some(i => i >= saved.event_count)) fail('run index exceeds saved source representation');
      }
      for (const k of ['report_embedded_count', 'available_count']) if (p[k] !== undefined &&
          (!Number.isSafeInteger(p[k]) || p[k] < 0 || run.eventIndices.some(i => i >= p[k]))) fail('run index exceeds saved source representation');
    }
    const bySource = new Map(sources.map(s => [s.id, s])), seen = new Map();
    const eventSources = rowSources(run);
    eventSources.forEach((s, i) => {
      if (!seen.has(s)) seen.set(s, new Set());
      if (seen.get(s).has(run.eventIndices[i])) fail('duplicate event identity pair');
      seen.get(s).add(run.eventIndices[i]);
      const source = bySource.get(s), limit = source?.event_count ?? source?.representation?.event_count;
      if (limit !== undefined && run.eventIndices[i] >= limit) fail('run index exceeds saved source representation');
    });
    if (run.markerValues !== undefined) {
      const width = p.channels?.length;
      if (!Number.isSafeInteger(width) || !width || !Array.isArray(run.markerValues) || run.markerValues.length !== n ||
          run.markerValues.some(r => !Array.isArray(r) || r.length !== width || r.some(v => typeof v !== 'number' || !Number.isFinite(v)))) fail('markerValues must align with run rows and channels');
    }
    if (run.clustering !== undefined) {
      const c = run.clustering;
      if (!record(c) || !Array.isArray(c.assignments) || c.assignments.length !== n) fail('clustering assignments must align with run rows');
      const k = c.params?.k ?? c.counts?.length ?? c.centers?.length;
      if (!Number.isSafeInteger(k) || k < 1 || c.assignments.some(v => !Number.isSafeInteger(v) || v < 0 || v >= k)) fail('invalid clustering labels');
      const counts = Array(k).fill(0); c.assignments.forEach(i => counts[i]++);
      if (c.counts !== undefined && stable(c.counts) !== stable(counts)) fail('clustering counts do not match assignments');
      if (c.centers !== undefined && (!Array.isArray(c.centers) || c.centers.length !== k || c.centers.some(r => !Array.isArray(r) ||
          (p.channels && r.length !== p.channels.length) || r.some(v => typeof v !== 'number' || !Number.isFinite(v))))) fail('invalid clustering centers');
      if (c.n_rows !== undefined && c.n_rows !== n) fail('clustering n_rows does not match assignments');
    }
    if (projected) {
      const q = run.projection;
      if (!record(q) || !bySource.has(q.sourceId) || !Array.isArray(q.runRowIndices) || q.runRowIndices.length !== n) fail('invalid source projection');
      integer(q.runRowCount, 'projection runRowCount');
      if (q.runRowCount < n || q.runRowIndices.some((v, i) => !Number.isSafeInteger(v) || v < 0 || v >= q.runRowCount || (i > 0 && v <= q.runRowIndices[i - 1])) ||
          eventSources.some(s => s !== q.sourceId)) fail('invalid projection row identity');
      if (!record(run.plotOptions)) fail('source projection needs full-run plotOptions');
      for (const field of ['xRange', 'yRange']) { const r = pair(run.plotOptions[field], field); if (r[0] >= r[1]) fail('invalid full-run range'); }
      if (!record(run.plotOptions.markerRanges)) fail('projection needs full-run marker ranges');
      for (const r of Object.values(run.plotOptions.markerRanges)) { pair(r, 'marker range'); if (r[0] > r[1]) fail('invalid marker range'); }
    }
    return run;
  }
  function sourcesOf(input) { return json(rawSources(validateRun(input))); }
  function entriesOf(input) { return json(rawEntries(validateRun(input))); }
  function identitiesOf(input) {
    const run = validateRun(input), sources = rowSources(run);
    return run.eventIndices.map((embeddedEventIndex, i) => ({sourceId:sources[i], embeddedEventIndex}));
  }
  function sourceMask(input, sourceId) {
    const run = validateRun(input); id(sourceId, 'sourceId');
    if (!rawSources(run).some(s => s.id === sourceId)) fail('requested source is not a declared member');
    return rowSources(run).map(s => s === sourceId ? 1 : 0);
  }
  function paddedRange(values) {
    let lo = Infinity, hi = -Infinity;
    for (const v of values) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pad = (hi / 2 - lo / 2) * .12 || Math.max(1, Math.abs(lo) * .06);
    return [Number.isFinite(lo - pad) ? lo - pad : lo, Number.isFinite(hi + pad) ? hi + pad : hi];
  }
  function plotOptions(run) {
    if (run.projection) return json(run.plotOptions);
    const markerRanges = {};
    for (let j = 0; j < (run.provenance.channels || []).length; j++) if (run.markerValues) {
      let lo = Infinity, hi = -Infinity;
      for (const row of run.markerValues) { lo = Math.min(lo, row[j]); hi = Math.max(hi, row[j]); }
      markerRanges[run.provenance.channels[j]] = [lo, hi];
    }
    return {xRange:paddedRange(run.coordinates.map(r => r[0])), yRange:paddedRange(run.coordinates.map(r => r[1])), markerRanges,
      clusterCounts:run.clustering?.counts ? json(run.clustering.counts) : null, sourceIds:rawSources(run).map(s => s.id), runCount:run.coordinates.length};
  }
  function project(input, sourceId) {
    const run = validateRun(input); id(sourceId, 'sourceId');
    if (!rawSources(run).some(s => s.id === sourceId)) fail('requested source is not a declared member');
    if (run.projection && run.projection.sourceId !== sourceId) fail('cannot reconstruct another source from a projected run');
    const sources = rowSources(run), rows = sources.flatMap((s, i) => s === sourceId ? [i] : []), options = plotOptions(run);
    const out = {...run};
    for (const field of ['coordinates', 'eventIndices', 'eventSources', 'markerValues']) if (run[field] !== undefined) out[field] = rows.map(i => json(run[field][i]));
    if (run.clustering) {
      out.clustering = json(run.clustering); out.clustering.assignments = rows.map(i => run.clustering.assignments[i]);
      const k = run.clustering.params?.k ?? run.clustering.counts?.length ?? run.clustering.centers?.length;
      out.clustering.counts = Array(k).fill(0); out.clustering.assignments.forEach(i => out.clustering.counts[i]++);
      if (own(out.clustering, 'n_rows')) out.clustering.n_rows = rows.length;
    }
    out.projection = {sourceId, runRowIndices:rows.map(i => run.projection ? run.projection.runRowIndices[i] : i),
      runRowCount:run.projection?.runRowCount ?? run.coordinates.length};
    out.plotOptions = options;
    return out;
  }
  function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.values(value).forEach(freeze); Object.freeze(value);
    }
    return value;
  }
  // Explicit ownership boundary. The context closes over a validated, frozen copy;
  // caller mutation never changes it. Its projection LRU holds at most four runs.
  // This helper is nonenumerable to preserve the signed v1.8 ten-key facade.
  function prepareRun(input) {
    const run = freeze(validateRun(input)), sources = freeze(rawSources(run)), entries = freeze(rawEntries(run));
    const eventSources = freeze(rowSources(run)), options = freeze(plotOptions(run));
    const rows = new Map(sources.map(s => [s.id, []])), projections = new Map();
    for (let i = 0; i < eventSources.length; i++) rows.get(eventSources[i]).push(i);
    for (const indices of rows.values()) freeze(indices);
    function rowsOf(sourceId) {
      id(sourceId, 'sourceId');
      if (!rows.has(sourceId)) fail('requested source is not a declared member');
      return rows.get(sourceId);
    }
    function projectPrepared(sourceId) {
      const indices = rowsOf(sourceId);
      if (run.projection && run.projection.sourceId !== sourceId) fail('cannot reconstruct another source from a projected run');
      if (projections.has(sourceId)) {
        const cached = projections.get(sourceId); projections.delete(sourceId); projections.set(sourceId, cached); return cached;
      }
      const out = {...run};
      for (const field of ['coordinates', 'eventIndices', 'eventSources', 'markerValues'])
        if (run[field] !== undefined) out[field] = indices.map(i => run[field][i]);
      if (run.clustering) {
        const c = run.clustering, k = c.params?.k ?? c.counts?.length ?? c.centers?.length;
        const assignments = indices.map(i => c.assignments[i]), counts = Array(k).fill(0);
        assignments.forEach(i => counts[i]++);
        out.clustering = {...c, assignments, counts, ...(own(c, 'n_rows') ? {n_rows:indices.length} : {})};
      }
      out.projection = {sourceId, runRowIndices:indices.map(i => run.projection ? run.projection.runRowIndices[i] : i),
        runRowCount:run.projection?.runRowCount ?? run.coordinates.length};
      out.plotOptions = options;
      const projected = freeze(out); projections.set(sourceId, projected);
      if (projections.size > 4) projections.delete(projections.keys().next().value);
      return projected;
    }
    return Object.freeze({run, sources, entries, eventSources, plotOptions:options, rowsOf, project:projectPrepared,
      validateSources:current => freeze(validateSourcesSnapshot(run, current))});
  }
  function channelLabel(input, pnn) {
    const run = validateRun(input); id(pnn, 'PnN');
    const saved = run.provenance.channelLabels?.find(c => c.pnn === pnn);
    let pns = saved?.pns;
    if (!saved) {
      const labels = rawSources(run).flatMap(s => (s.channels || []).filter(c => c.pnn === pnn).map(c => c.pns || ''));
      if (labels.length && labels.every(s => s === labels[0])) pns = labels[0];
    }
    const api = root.FacsDisplayLabels || (typeof require === 'function' ? require('./display-labels.js') : null);
    if (!api) fail('FacsDisplayLabels is unavailable; load display-labels.js first');
    return api.channelLabel({pnn, pns}, run.provenance.plan, {space:run.provenance.space || 'transformed'});
  }
  function lookupSources(input) {
    if (input === undefined || input === null) return new Map();
    const pairs = input instanceof Map ? [...input.entries()] : Array.isArray(input) ? input.map(s => [undefined, s]) :
      record(input) ? Object.keys(input).map(k => [k, Object.getOwnPropertyDescriptor(input, k)]) : null;
    if (!pairs) fail('sources must be an array, Map or ID map');
    const out = new Map();
    for (let [key, value] of pairs) {
      if (record(input) && !Array.isArray(input) && !(input instanceof Map)) {
        if (!value || !own(value, 'value')) { if (key !== undefined) out.set(key, null); continue; }
        value = value.value;
      }
      try {
        value = json(value); if (!record(value)) fail('source must be an object'); id(value.id, 'source.id');
        if (key !== undefined && key !== value.id) fail('source map key/id mismatch');
        if (out.has(value.id)) fail('duplicate current source ID');
        out.set(value.id, value);
      } catch (error) {
        if (key !== undefined) out.set(key, null);
        else {
          const d = value && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value, 'id') : null;
          if (d && own(d, 'value') && typeof d.value === 'string') out.set(d.value, null);
        }
      }
    }
    return out;
  }
  function validateSources(input, current) { return validateSourcesSnapshot(validateRun(input), current); }
  function validateSourcesSnapshot(run, current) {
    const actual = lookupSources(current), bySource = {}, lists = {available:[], missing:[], mismatch:[], unverified:[]};
    for (const saved of rawSources(run)) {
      let status = 'available', count = null;
      if (!actual.has(saved.id)) status = 'missing';
      else if (!actual.get(saved.id)) status = 'mismatch';
      else {
        try {
          const s = actual.get(saved.id), savedRepresentation = saved.representation ?? saved.source?.representation,
            actualRepresentation = s.representation ?? s.source?.representation, expectedHash = hashOf(saved), actualHash = hashOf(s);
          // A known contradiction outranks incomplete metadata.
          const representation = representationOf(s);
          if (s.channels !== undefined) {
            if (!Array.isArray(s.channels) || s.channels.some(c => !record(c) || typeof c.pnn !== 'string') ||
                stable(s.channels.map(c => c.pnn).sort()) !== stable(representation.channels.slice().sort())) fail('current source channels/representation mismatch');
          }
          if ((saved.event_count !== undefined && saved.event_count !== representation.event_count) ||
              (saved.total_count !== undefined && saved.total_count !== representation.total_count) ||
              (expectedHash && actualHash && expectedHash.toLowerCase() !== actualHash.toLowerCase()) ||
              (savedRepresentation !== undefined && actualRepresentation !== undefined && stable(representationOf({representation:savedRepresentation})) !== stable(representation))) status = 'mismatch';
          else if (savedRepresentation === undefined || actualRepresentation === undefined || !expectedHash || !actualHash) status = 'unverified';
          else count = representation.event_count;
        } catch (_) { status = 'mismatch'; }
      }
      bySource[saved.id] = {status, count}; lists[status].push(saved.id);
    }
    const status = lists.mismatch.length ? 'mismatch' : lists.missing.length ? 'missing' : lists.unverified.length ? 'unverified' : 'available';
    return {status, bySource, ...lists, valid:status === 'available', canRecomputeSourceMask:status === 'available'};
  }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = (t + Math.imul(t ^ t >>> 7, 61 | t)) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function sourceSeed(seed, sourceId) {
    let n = seed >>> 0;
    for (let i = 0; i < sourceId.length; i++) { n ^= sourceId.charCodeAt(i); n = Math.imul(n, 16777619) >>> 0; }
    return n;
  }
  function sampleRows(inputs, maxEvents, seed = 42) {
    const list = json(inputs); integer(maxEvents, 'maxEvents');
    if (!Number.isSafeInteger(seed)) fail('seed must be a safe integer');
    if (!Array.isArray(list) || !list.length) fail('sampling needs physical source inputs');
    const bySource = new Map(); let width;
    for (const input of list) {
      if (!record(input)) fail('sampling input must be an object'); id(input.sourceId, 'input.sourceId');
      if (!Array.isArray(input.values) || !Array.isArray(input.eventIndices) || input.values.length !== input.eventIndices.length) fail('sampling values/eventIndices must align');
      if (input.provenance !== undefined && !record(input.provenance)) fail('sampling provenance must be an object');
      const indices = new Set();
      for (let i = 0; i < input.values.length; i++) {
        const row = input.values[i]; integer(input.eventIndices[i], 'sampling event index');
        if (indices.has(input.eventIndices[i])) fail('duplicate event identity pair in source input'); indices.add(input.eventIndices[i]);
        if (!Array.isArray(row) || !row.length || row.some(v => typeof v !== 'number' || !Number.isFinite(v))) fail('sampling values must be finite rectangular rows');
        if (width === undefined) width = row.length;
        if (row.length !== width) fail('sampling values must use shared channel width');
      }
      const channels = input.provenance?.channels;
      if (channels !== undefined && (!Array.isArray(channels) || (input.values.length && channels.length !== width))) fail('sampling provenance channels mismatch');
      const previous = bySource.get(input.sourceId);
      if (previous && stable(previous) !== stable(input)) fail('conflicting repeated physical source input');
      if (!previous) bySource.set(input.sourceId, input);
    }
    const sources = [...bySource.values()].sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0);
    const declaredChannels = sources.filter(s => s.provenance?.channels !== undefined).map(s => stable(s.provenance.channels));
    if (new Set(declaredChannels).size > 1) fail('sampling inputs must use the same ordered channels');
    const total = sources.reduce((n, s) => n + s.values.length, 0), cap = maxEvents === 0 ? total : Math.min(total, maxEvents);
    const quotas = sources.map(() => 0); let remaining = cap;
    while (remaining > 0) {
      const available = sources.map((s, i) => i).filter(i => quotas[i] < sources[i].values.length);
      const share = Math.max(1, Math.floor(remaining / available.length));
      for (const i of available) { const take = Math.min(share, sources[i].values.length - quotas[i], remaining); quotas[i] += take; remaining -= take; if (!remaining) break; }
    }
    const values = [], eventIndices = [], eventSources = [], allocations = [];
    sources.forEach((s, j) => {
      const quota = quotas[j], rng = mulberry32(sourceSeed(seed, s.sourceId)), selected = Array.from({length:quota}, (_, i) => i);
      if (quota < s.values.length && quota > 0) for (let i = quota; i < s.values.length; i++) { const k = Math.floor(rng() * (i + 1)); if (k < quota) selected[k] = i; }
      selected.sort((a, b) => a - b);
      for (const i of selected) { values.push(s.values[i].slice()); eventIndices.push(s.eventIndices[i]); eventSources.push(s.sourceId); }
      allocations.push({sourceId:s.sourceId, available_count:s.values.length, selected_count:quota, provenance:json(s.provenance ?? {})});
    });
    return {values, eventIndices, eventSources, allocations};
  }
  const api = {isGroupRun, validateRun, sourcesOf, entriesOf, identitiesOf, sourceMask, project, channelLabel, sampleRows, validateSources};
  Object.defineProperty(api, 'prepareRun', {value:prepareRun, enumerable:false});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FacsGroupUmap = api;
})(globalThis);
