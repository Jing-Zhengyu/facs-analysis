/* Pure UMAP-local populations and tree mounts. Browser: FacsEmbeddingGates;
 * CommonJS: require('./embedding-gates.js'). No DOM, worker, plan, or active sample.
 *
 * state.embeddingGates[runId] = {version:1|2,revision,nextId,gates}.
 * v1 retains geometry; v2 also supports {type:'cluster',clusterIds:[integer,...]}
 * as the exact saved-assignment intersection with its local parent's rows.
 * addCluster/ensureCluster(model,{parent?,clusterIds,label?},run) -> {model,id,gate}
 * are pure candidates, upgrade to v2, and reuse identical parent+clusterIds sets.
 * normalize(model,runId?) -> model; add/create(model,gate,runId?) -> {model,id,gate};
 * update(model,id,patch,runId?), rename(model,id,label,runId?), remove(model,id,runId?)
 * and prune(model,removedIds,runId?) -> model. IDs survive label changes/deletions.
 * Geometry uses space:'umap', dimensions UMAP1/UMAP2 and ordinary numeric bounds,
 * vertices, or ellipse center/covariance/distance_square. exclude:true retains the
 * complement INSIDE the local parent. No ordinary-plan or cross-run references.
 * evaluate(run,model,{source?,sources?,sourceId?}) returns masks in joint RUN ROW
 * order, counts, per-gate eventIndices and identities {sourceId,embeddedEventIndex}.
 * For v2 group runs countsBySource:{sourceId:countsRows} and sourceMasksBySource:
 * {sourceId:{gateId:fullSourceMask}} are provided. Only verified sources have mask
 * keys. sourceStatus/canRecomputeSourceMask refer to sourceId when selected;
 * sourcesStatus is aggregate. Legacy sourceMasks stays the single-source map.
 * prepare(run,model,{source?,sources?,sourceId?,entryId?,groupId?,runId?}) owns a
 * strictly validated, deeply frozen {run,model}. evaluateRows(prepared,identity?)
 * reuses frozen joint-row masks/counts/status only, without full source masks or
 * identities. Physical source changes require a NEW context. projectRows(prepared,
 * sourceId) reuses source-projected run rows with full-run scales (four-entry LRU).
 * expandSourceMask(prepared,sourceId,gateId='root') returns {mask,identities,
 * eventIndices,runId,sourceId,gateId,revision,sourceStatus,canRecomputeSourceMask};
 * only that source/gate is expanded, unavailable mask=null, one cached expansion.
 * createPreparedCache({maxEntries=4}) exposes get(run,model,options={},revisionToken=0)
 * and clear(). Only deeply frozen input identities may hit this explicit bounded
 * cache; mutable inputs always produce fresh owned snapshots. Change identity or
 * scalar revisionToken to invalidate. There is no process-global input cache.
 *
 * state.embeddingAttachments = {version:1,items:[{id,runId,entryId,groupId,sourceId,
 *   parentGate,parentDisplayId,label,detached,detachReason?}]}.
 * normalizeAttachments(model,runs,options?), mount(model,run,metadata?) ->
 * {model,id,attachment}; renameParent(model,groupId,oldId,newId),
 * pruneAttachments(model,{groupIds?,sourceIds?,parentsByGroup?,displayIds?,
 * removedParentIds?}) -> model. Detached mounts remain tombstones: a new gate with
 * the old name never reattaches them. Run provenance is immutable launch history.
 * project(attachments,runs,gateModels,{groupId?,sourceId?,parentNodes?,groups?,
 * sources?}) -> {model,nodes,edges}. Append its nodes/edges to the ordinary display
 * projection. Explicit saved parentDisplayId must still represent parentGate.
 * Node IDs use embedding:<encoded runId>[:gate:<encoded localId>]. Running, stale,
 * invalid, and detached attachments never expose an editable PlotView config.
 * All results are fresh JSON; no API modifies an argument or an ordinary plan.
 */
(function (root) {
  'use strict';
  const own = (v, k) => Object.prototype.hasOwnProperty.call(v, k);
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  const validId = v => typeof v === 'string' && !!v.trim() && !unsafe.has(v);
  const record = v => {
    if (!v || typeof v !== 'object' || Array.isArray(v) || ArrayBuffer.isView(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === null || Object.getPrototypeOf(p) === null;
  };
  function fail(text) { throw new Error('Embedding gates: ' + text); }
  function id(v, label) { if (!validId(v)) fail(label + ' must be a safe nonempty ID'); return v; }
  function json(v, stack = new Set(), depth = 0) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (!v || typeof v !== 'object' || depth > 80 || stack.has(v)) fail('expected finite acyclic JSON data');
    if (ArrayBuffer.isView(v)) {
      if (typeof v.length !== 'number') fail('DataView is not numeric JSON data');
      return Array.from(v, n => json(n, stack, depth + 1));
    }
    if (!Array.isArray(v) && !record(v)) fail('expected plain JSON objects');
    stack.add(v);
    const out = Array.isArray(v) ? [] : {};
    const keys = Array.isArray(v) ? Array.from({length:v.length}, (_, i) => String(i)) : Object.keys(v);
    for (const key of keys) {
      if (unsafe.has(key)) fail('unsafe JSON key');
      const d = Object.getOwnPropertyDescriptor(v, key);
      if (!d || !own(d, 'value')) fail('accessors and sparse arrays are not JSON data');
      if (d.value === undefined && !Array.isArray(v)) continue;
      out[key] = json(d.value, stack, depth + 1);
    }
    stack.delete(v); return out;
  }
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (record(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  function finite(v, label) { if (typeof v !== 'number' || !Number.isFinite(v)) fail(label + ' must be finite'); return v; }
  function pair(v, label) {
    if (!Array.isArray(v) || v.length !== 2) fail(label + ' needs two numbers');
    return v.map(n => finite(n, label));
  }
  function validateClusterRun(run) {
    const c = run.clustering, n = run.coordinates.length, k = c?.params?.k ?? c?.counts?.length ?? c?.centers?.length;
    if (!record(c) || !Number.isSafeInteger(k) || k < 1 || !Array.isArray(c.assignments) || c.assignments.length !== n ||
        c.assignments.some(v => !Number.isSafeInteger(v) || v < 0 || v >= k)) fail('cluster population requires valid saved clustering assignments');
    const counts = Array(k).fill(0); c.assignments.forEach(v => counts[v]++);
    if (c.counts !== undefined && stable(c.counts) !== stable(counts)) fail('clustering counts do not match assignments');
    if (c.n_rows !== undefined && c.n_rows !== n) fail('clustering n_rows does not match assignments');
  }
  function clusterIds(input, run) {
    if (!Array.isArray(input) || !input.length || input.some(n => !Number.isSafeInteger(n) || n < 0)) fail('clusterIds must be nonempty valid integer labels');
    const ids = [...new Set(input)].sort((a, b) => a - b);
    if (run !== undefined) {
      const c = run.clustering, n = run.coordinates.length, k = c?.params?.k ?? c?.counts?.length ?? c?.centers?.length;
      // Every caller supplies a validated run; do not rescan all assignments for
      // each gate after the owned context has crossed that validation boundary.
      if (!record(c) || !Number.isSafeInteger(k) || k < 1 || !Array.isArray(c.assignments) || c.assignments.length !== n) fail('cluster population requires valid saved clustering assignments');
      if (ids.some(v => v >= k)) fail('clusterIds exceed saved clustering labels');
    }
    return ids;
  }
  function quadrantFacade() {
    if (root.FacsQuadrant) return root.FacsQuadrant;
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') return require('./quadrant.js');
    fail('FacsQuadrant is required for quadrant gates');
  }
  function uiGroup(value) {
    if (!record(value) || value.type !== 'quadrant' || value.version !== 1 || !validId(value.id)) fail('invalid quadrant ui_group');
    return {id:value.id, type:'quadrant', version:1};
  }
  function gateSnapshot(input, runId, version = 1) {
    if (!record(input)) fail('gate must be an object');
    const g = json(input), gateId = id(g.id, 'gate.id');
    if (gateId === 'root') fail('root is reserved for the run population');
    if (g.runId !== undefined && (!validId(g.runId) || (runId !== undefined && g.runId !== runId))) fail('cross-run gate');
    if (g.refs !== undefined && (!Array.isArray(g.refs) || g.refs.length)) fail('Boolean and external gate references are unsupported');
    if (g.type === 'cluster') {
      if (version !== 2) fail('cluster population requires local gate model version 2');
      if (g.exclude !== undefined && g.exclude !== false) fail('cluster population cannot use geometry exclusion');
      if (['space', 'dimensions', 'vertices', 'center', 'covariance', 'distance_square', 'ui_tool'].some(k => g[k] !== undefined)) fail('cluster population cannot contain geometry');
      const out = {id:gateId, label:g.label === undefined ? gateId : g.label, parent:g.parent == null ? 'root' : id(g.parent, 'gate.parent'),
        type:'cluster', clusterIds:clusterIds(g.clusterIds)};
      if (typeof out.label !== 'string' || !out.label.trim()) fail('gate label must be nonempty');
      if (g.color !== undefined) { if (typeof g.color !== 'string') fail('gate color must be a string'); out.color = g.color; }
      return out;
    }
    if (g.space !== undefined && g.space !== 'umap') fail('local geometry space must be umap');
    if (!['rectangle', 'polygon', 'freehand', 'ellipse', 'quadrant'].includes(g.type)) fail('unsupported local gate type');
    const out = {id:gateId, label:g.label === undefined ? gateId : g.label, parent:g.parent == null ? 'root' : id(g.parent, 'gate.parent'),
      type:g.type === 'freehand' ? 'polygon' : g.type, space:'umap', dimensions:[], exclude:g.exclude === undefined ? false : g.exclude};
    if (typeof out.label !== 'string' || !out.label.trim()) fail('gate label must be nonempty');
    if (typeof out.exclude !== 'boolean') fail('exclude must be boolean');
    const dims = g.dimensions === undefined ? [{channel:'UMAP1'}, {channel:'UMAP2'}] : g.dimensions;
    if (!Array.isArray(dims) || dims.length !== 2 || dims.some(d => !record(d)) ||
        dims[0].channel !== 'UMAP1' || dims[1].channel !== 'UMAP2') fail('dimensions must be UMAP1 then UMAP2, never FCS PnN');
    for (const d of dims) {
      const dim = {channel:d.channel};
      for (const k of ['min', 'max']) if (d[k] != null) dim[k] = finite(d[k], k);
      if (dim.min !== undefined && dim.max !== undefined && dim.min >= dim.max) fail('gate min must be below max');
      out.dimensions.push(dim);
    }
    if (out.type === 'quadrant') {
      out.dimensions = [{channel:'UMAP1'}, {channel:'UMAP2'}];
      out.quadrant = quadrantFacade().normalize(g.quadrant);
      if (g.ui_group !== undefined) out.ui_group = uiGroup(g.ui_group);
    }
    if (out.type === 'rectangle' && !out.dimensions.some(d => d.min !== undefined || d.max !== undefined)) fail('rectangle needs at least one bound');
    if (out.type === 'polygon') {
      if (!Array.isArray(g.vertices) || g.vertices.length < 3) fail('polygon/freehand needs at least three vertices');
      out.vertices = g.vertices.map(v => pair(v, 'vertex'));
      if (g.type === 'freehand' || g.ui_tool === 'freehand') out.ui_tool = 'freehand';
    }
    if (out.type === 'ellipse') {
      out.center = pair(g.center, 'ellipse center');
      if (!Array.isArray(g.covariance) || g.covariance.length !== 2) fail('ellipse needs 2x2 covariance');
      out.covariance = g.covariance.map(r => pair(r, 'ellipse covariance'));
      const [[a, b], [c, d]] = out.covariance, det = a * d - b * c;
      if (Math.abs(b - c) > 1e-8 + 1e-5 * Math.abs(c) || !(a > 0 && d > 0 && det > 0 && Number.isFinite(det)) ||
          ![d / det, b / det, c / det, a / det].every(Number.isFinite)) fail('ellipse covariance must be symmetric positive definite');
      out.distance_square = g.distance_square === undefined ? 1 : finite(g.distance_square, 'distance_square');
      if (out.distance_square <= 0) fail('distance_square must be positive');
    }
    if (g.color !== undefined) { if (typeof g.color !== 'string') fail('gate color must be a string'); out.color = g.color; }
    return out;
  }
  function normalize(model, runId) {
    if (runId !== undefined) id(runId, 'runId');
    if (model == null) return {version:1, revision:0, nextId:1, gates:[]};
    const m = json(Array.isArray(model) ? {version:1, revision:0, gates:model} : model);
    if (!record(m) || ![1, 2].includes(m.version) || !Array.isArray(m.gates)) fail('unsupported local gate model');
    if (m.runId !== undefined) id(m.runId, 'model.runId');
    if (m.runId !== undefined && runId !== undefined && m.runId !== runId) fail('cross-run model');
    const revision = m.revision === undefined ? 0 : m.revision;
    if (!Number.isSafeInteger(revision) || revision < 0) fail('revision must be nonnegative integer');
    const byId = new Map(), gates = m.gates.map(g => gateSnapshot(g, runId ?? m.runId, m.version));
    let nextId = m.nextId === undefined ? 1 : m.nextId;
    if (!Number.isSafeInteger(nextId) || nextId < 1) fail('nextId must be a positive integer');
    for (const g of gates) {
      if (byId.has(g.id)) fail('duplicate local gate ID');
      byId.set(g.id, g);
      const match = /^gate-(\d+)$/.exec(g.id);
      if (match) { const n = Number(match[1]); if (Number.isSafeInteger(n)) nextId = Math.max(nextId, n + 1); }
    }
    // Iterative parent walk validates cycles and sorts arbitrary saved order.
    const sorted = [], done = new Set(['root']);
    for (const g of gates) {
      const pending = [], visiting = new Set(); let current = g;
      while (!done.has(current.id)) {
        if (visiting.has(current.id)) fail('cyclic local parents');
        visiting.add(current.id); pending.push(current);
        if (done.has(current.parent)) break;
        current = byId.get(current.parent);
        if (!current) fail('missing local parent (ordinary-plan/cross-run parents are forbidden)');
      }
      while (pending.length) { const item = pending.pop(); if (!done.has(item.id)) { sorted.push(item); done.add(item.id); } }
    }
    if (!Number.isSafeInteger(nextId)) fail('local ID sequence exhausted');
    return {version:m.version, revision, nextId, gates:sorted};
  }
  function revised(out) { if (out.revision >= Number.MAX_SAFE_INTEGER) fail('revision exhausted'); out.revision++; return out; }
  function add(model, input, runId) {
    const out = normalize(model, runId), value = json(input);
    if (!record(value)) fail('gate must be an object');
    const gateId = value.id === undefined ? 'gate-' + out.nextId++ : id(value.id, 'gate.id');
    if (out.gates.some(g => g.id === gateId)) fail('local gate ID already exists');
    const gate = gateSnapshot({...value, id:gateId}, runId, out.version);
    out.gates.push(gate);
    const result = revised(normalize(out, runId));
    return {model:result, id:gateId, gate:json(result.gates.find(g => g.id === gateId))};
  }
  function update(model, gateId, patch, runId) {
    const out = normalize(model, runId), g = out.gates.find(g => g.id === gateId), p = json(patch);
    if (!g) fail('unknown local gate');
    if (!record(p)) fail('gate patch must be an object');
    if (p.id !== undefined && p.id !== gateId) fail('gate ID is immutable; rename changes label');
    const next = gateSnapshot({...g, ...p}, runId, out.version);
    out.gates[out.gates.indexOf(g)] = next;
    const normalized = normalize(out, runId);
    return stable(normalized) === stable(normalize(model, runId)) ? normalized : revised(normalized);
  }
  // Pure atomic candidate: only geometry is shared. Labels, parents, IDs,
  // exclusion, colors and deleted sectors remain owned by each existing gate.
  function updateGroup(model, gateId, patch, runId) {
    const before = normalize(model, runId), g = before.gates.find(g => g.id === gateId), p = json(patch);
    if (!g) fail('unknown local gate');
    if (!record(p)) fail('gate patch must be an object');
    if (g.type !== 'quadrant' || !g.ui_group || p.quadrant === undefined) return update(before, gateId, p, runId);
    if (p.id !== undefined && p.id !== gateId) fail('gate ID is immutable; rename changes label');
    if (p.type !== undefined && p.type !== 'quadrant' || p.ui_group !== undefined && stable(uiGroup(p.ui_group)) !== stable(g.ui_group)) fail('quadrant group identity is immutable');
    const q = quadrantFacade().normalize({...p.quadrant, sector:g.quadrant.sector});
    const next = gateSnapshot({...g, ...p, quadrant:q, ui_group:g.ui_group}, runId, before.version);
    const out = {...before, gates:before.gates.map(item => {
      if (item.id === gateId) return next;
      if (item.type !== 'quadrant' || item.ui_group?.id !== g.ui_group.id || item.parent !== g.parent) return item;
      return gateSnapshot({...item, quadrant:{...q, sector:item.quadrant.sector}}, runId, before.version);
    })};
    const normalized = normalize(out, runId);
    return stable(normalized) === stable(before) ? normalized : revised(normalized);
  }
  function rename(model, gateId, label, runId) { return update(model, gateId, {label}, runId); }
  function prune(model, removedIds = [], runId) {
    const out = normalize(model, runId);
    const ids = removedIds instanceof Set ? [...removedIds] : removedIds;
    if (!Array.isArray(ids)) fail('removed IDs must be an array or Set');
    const removed = new Set(ids.map(v => id(v, 'removed local ID')));
    if (removed.has('root')) fail('cannot remove run root');
    for (const g of out.gates) if (removed.has(g.parent)) removed.add(g.id);
    const before = out.gates.length; out.gates = out.gates.filter(g => !removed.has(g.id));
    return before === out.gates.length ? out : revised(out);
  }
  function remove(model, gateId, runId) {
    const out = normalize(model, runId);
    if (!out.gates.some(g => g.id === gateId)) fail('unknown local gate');
    return prune(out, [gateId], runId);
  }
  function representationOf(sample) {
    if (!record(sample)) fail('source must be explicit physical metadata');
    const s = json(sample), saved = s.representation ?? s.source?.representation;
    const n = s.event_count, total = s.total_count ?? n;
    let r;
    if (saved !== undefined) r = json(saved);
    else {
      if (!Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(total) || total < n || !Array.isArray(s.channels)) fail('source representation is unavailable');
      r = {version:1, preprocessing:'flowkit-preprocess-v1', scope:n === total ? 'all' : 'sampled',
        event_count:n, total_count:total, channels:s.channels.map(ch => id(ch.pnn, 'physical channel'))};
    }
    if (!record(r) || !Number.isSafeInteger(r.event_count) || r.event_count < 0 || !Number.isSafeInteger(r.total_count) ||
        r.total_count < r.event_count || !Array.isArray(r.channels) || r.channels.some(ch => !validId(ch)) || new Set(r.channels).size !== r.channels.length) fail('invalid source representation');
    if (Number.isSafeInteger(n) && r.event_count !== n) fail('source representation event count mismatch');
    if (Number.isSafeInteger(total) && r.total_count !== total) fail('source representation total count mismatch');
    if (r.scope === 'all' && r.event_count === r.total_count) { delete r.seed; delete r.sampling; r.channels.sort(); }
    if (s.representation !== undefined && s.source?.representation !== undefined &&
        stable(r) !== stable(representationOf({representation:s.source.representation, event_count:n, total_count:total}))) fail('conflicting source representations');
    return r;
  }
  function groupFacade() {
    if (root.FacsGroupUmap) return root.FacsGroupUmap;
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') return require('./group-umap.js');
    fail('FacsGroupUmap is required for v2 group runs');
  }
  function requested(run, options) {
    const group = run.version === 2 && run.scope === 'group';
    for (const k of ['groupId', 'runId']) if (options[k] !== undefined && run[k === 'runId' ? 'id' : k] !== options[k]) fail('run does not match requested ' + k);
    if (options.sourceId !== undefined && !(group ? run.sources.some(s => s.id === options.sourceId) : run.sourceId === options.sourceId)) fail('run does not match requested sourceId');
    if (options.entryId !== undefined && !(group ? run.entries.some(e => e.entryId === options.entryId && (options.sourceId === undefined || e.sourceId === options.sourceId)) : run.entryId === options.entryId)) fail('run does not match requested entryId');
  }
  function validateRun(input, options = {}) {
    const run = json(input);
    if (!record(run)) fail('run must be an object');
    if (run.version === 2 || run.scope === 'group') {
      const facade = groupFacade(), out = facade.validateRun(run);
      for (const k of ['groupId', 'runId']) if (options[k] !== undefined && out[k === 'runId' ? 'id' : k] !== options[k]) fail('run does not match requested ' + k);
      if (options.sourceId !== undefined && !out.sources.some(s => s.id === options.sourceId)) fail('run does not match requested sourceId');
      if (options.entryId !== undefined && !out.entries.some(e => e.entryId === options.entryId && (options.sourceId === undefined || e.sourceId === options.sourceId))) fail('run does not match requested entryId');
      return out;
    }
    if (run.version !== undefined && run.version !== 1) fail('unsupported run version');
    id(run.id, 'run.id'); id(run.sourceId, 'run.sourceId'); id(run.groupId, 'run.groupId');
    if (run.entryId !== undefined) id(run.entryId, 'run.entryId');
    if ((run.status !== undefined && run.status !== 'completed') || (run.phase !== undefined && run.phase !== 'completed')) fail('run is not completed');
    if (!Array.isArray(run.coordinates) || !run.coordinates.length) fail('completed run has no coordinates');
    run.coordinates.forEach(row => pair(row, 'UMAP coordinate'));
    if (!Array.isArray(run.eventIndices) || run.eventIndices.length !== run.coordinates.length ||
        run.eventIndices.some(n => !Number.isSafeInteger(n) || n < 0) || new Set(run.eventIndices).size !== run.eventIndices.length) fail('run eventIndices must align uniquely with coordinate rows');
    const p = run.provenance;
    if (!record(p)) fail('run provenance is required');
    for (const [field, expected] of [['sourceId', run.sourceId], ['sampleId', run.sourceId], ['groupId', run.groupId], ['entryId', run.entryId]]) {
      if (p[field] !== undefined && p[field] !== expected) fail('run provenance identity mismatch: ' + field);
    }
    if (p.event_index_space !== undefined && p.event_index_space !== 'embedded-zero-based') fail('run indices must use embedded-zero-based space');
    if (p.event_identity !== undefined && stable(p.event_identity) !== stable(['sourceId', 'embeddedEventIndex'])) fail('run event identity mismatch');
    if (p.algorithm !== undefined && p.algorithm !== 'UMAP') fail('run algorithm must be UMAP');
    if (p.gate !== undefined) id(p.gate, 'launch parent gate');
    if (run.planSignature !== undefined && p.planSignature !== undefined && run.planSignature !== p.planSignature) fail('run plan signature mismatch');
    const signature = run.planSignature ?? p.planSignature;
    if (signature !== undefined && (typeof signature !== 'string' || (p.plan !== undefined && signature !== stable(p.plan)))) fail('run plan snapshot/signature mismatch');
    for (const k of ['report_embedded_count', 'available_count']) if (p[k] !== undefined &&
        (!Number.isSafeInteger(p[k]) || p[k] < 0 || run.eventIndices.some(i => i >= p[k]))) fail('run index exceeds saved source representation');
    if (p.representation !== undefined && p.source?.representation !== undefined && stable(p.representation) !== stable(p.source.representation)) fail('conflicting saved source representations');
    const representation = p.representation ?? p.source?.representation;
    if (representation !== undefined) {
      if (!record(representation)) fail('saved source representation must be an object');
      const saved = representationOf({representation, event_count:p.report_embedded_count ?? p.available_count ?? representation.event_count,
        total_count:p.total_count ?? representation.total_count});
      if (run.eventIndices.some(i => i >= saved.event_count)) fail('run index exceeds saved source representation');
    }
    for (const k of ['sourceId', 'groupId', 'entryId', 'runId']) if (options[k] !== undefined && run[k === 'runId' ? 'id' : k] !== options[k]) fail('run does not match requested ' + k);
    return run;
  }
  function sourceState(run, source) {
    if (source == null) return {status:'missing', count:null};
    try {
      const snapshot = json(source);
      if (!record(snapshot) || snapshot.id !== run.sourceId) return {status:'mismatch', count:null};
      const actual = representationOf(snapshot), p = run.provenance, savedInput = p.representation ?? p.source?.representation;
      if (savedInput === undefined) return {status:'unverified', count:null};
      const saved = representationOf({representation:savedInput});
      const expectedHash = p.source?.sha256 ?? p.sourceSha256 ?? p.sha256, actualHash = snapshot.source?.sha256 ?? snapshot.sha256;
      const actualHashes = [snapshot.source?.sha256, snapshot.sha256, snapshot.sourceSha256].filter(v => v != null);
      if (actualHashes.some(v => typeof v !== 'string' || !v.trim()) || new Set(actualHashes.map(v => v.toLowerCase())).size > 1) return {status:'mismatch', count:null};
      if (expectedHash !== undefined && expectedHash !== null && expectedHash !== '' &&
          (typeof actualHash !== 'string' || actualHash.toLowerCase() !== String(expectedHash).toLowerCase())) return {status:'mismatch', count:null};
      if (stable(actual) !== stable(saved) || run.eventIndices.some(n => n >= actual.event_count)) return {status:'mismatch', count:null};
      return {status:'available', count:actual.event_count};
    } catch (_) { return {status:'mismatch', count:null}; }
  }
  function polygonContains(vertices, x, y) {
    let winding = 0;
    for (let i = 0; i < vertices.length; i++) {
      const a = vertices[i], b = vertices[(i + 1) % vertices.length];
      const side = (b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1]);
      if (a[1] <= y) { if (b[1] > y && side > 0) winding++; }
      else if (b[1] <= y && side < 0) winding--;
    }
    return winding % 2 !== 0;
  }
  function predicate(g, run) {
    if (g.type === 'cluster') {
      const selected = new Set(clusterIds(g.clusterIds, run));
      return (x, y, i) => selected.has(run.clustering.assignments[i]);
    }
    if (g.type === 'quadrant') return quadrantFacade().compile(g.quadrant);
    if (g.type === 'rectangle') {
      const [a, b] = g.dimensions;
      return (x, y) => (a.min === undefined || x >= a.min) && (a.max === undefined || x < a.max) &&
        (b.min === undefined || y >= b.min) && (b.max === undefined || y < b.max);
    }
    if (g.type === 'polygon') return (x, y) => polygonContains(g.vertices, x, y);
    const [[a, b], [c, d]] = g.covariance, det = a * d - b * c;
    return (x, y) => { const dx = x - g.center[0], dy = y - g.center[1];
      return dx * dx * (d / det) - dx * dy * (b / det) - dy * dx * (c / det) + dy * dy * (a / det) <= g.distance_square; };
  }
  function evaluate(inputRun, model, options = {}) {
    const run = validateRun(inputRun, options), out = normalize(model, run.id), n = run.coordinates.length;
    const group = run.version === 2 && run.scope === 'group', facade = group ? groupFacade() : null;
    if (!group && out.gates.some(g => g.type === 'cluster')) validateClusterRun(run);
    // Source selection never filters masks or joint counts. Every geometry is
    // evaluated once against the shared rows; projection is a display operation.
    const rowSources = group ? run.eventSources : run.eventIndices.map(() => run.sourceId);
    const ids = group ? run.sources.map(s => s.id) : [run.sourceId];
    let verification, source;
    if (group) {
      let supplied = options.sources;
      if (supplied === undefined && options.source !== undefined) supplied = [options.source];
      verification = facade.validateSources(run, supplied);
      if (options.source !== undefined && options.sources !== undefined) {
        const single = facade.validateSources(run, [options.source]);
        for (const sid of ids) if (single.bySource[sid].status !== 'missing' &&
            stable(single.bySource[sid]) !== stable(verification.bySource[sid])) verification.bySource[sid] = {status:'mismatch', count:null};
        verification.status = ids.some(s => verification.bySource[s].status === 'mismatch') ? 'mismatch' : verification.status;
      }
      source = {status:options.sourceId === undefined ? verification.status : verification.bySource[options.sourceId].status};
    } else {
      let physical = options.source;
      if (physical === undefined && options.sources !== undefined) {
        const list = options.sources;
        physical = list instanceof Map ? list.get(run.sourceId) : Array.isArray(list) ? list.find(s => s?.id === run.sourceId) : own(list, run.sourceId) ? list[run.sourceId] : undefined;
      }
      source = sourceState(run, physical);
    }
    const masks = {root:Array(n).fill(1)}, counts = [], eventIndices = {}, identities = {}, countsBySource = {};
    const sourceMasksBySource = group ? {} : null, sourceStatusBySource = group ? {} : null;
    for (const sid of ids) {
      countsBySource[sid] = [];
      if (group) {
        sourceStatusBySource[sid] = verification.bySource[sid].status;
        if (verification.bySource[sid].status === 'available') sourceMasksBySource[sid] = {};
      }
    }
    const sourceMasks = !group && source.status === 'available' ? {} : null;
    function countRow(gateId, parent, count, parentCount, runCount) {
      return {id:gateId, parent, count, parent_count:parentCount, run_count:runCount,
        percent_parent:parentCount ? count / parentCount * 100 : null, percent_run:runCount ? count / runCount * 100 : null,
        denominator:parent === null || parent === 'root' ? 'run' : 'local-parent',
        denominator_label:parent === null || parent === 'root' ? '% run' : '% local UMAP parent'};
    }
    function row(gateId, parent) {
      const mask = masks[gateId], count = mask.reduce((a, b) => a + b, 0), parentCount = parent === null ? n : masks[parent].reduce((a, b) => a + b, 0);
      counts.push(countRow(gateId, parent, count, parentCount, n));
      const selected = mask.flatMap((yes, i) => yes ? [i] : []);
      eventIndices[gateId] = selected.map(i => run.eventIndices[i]);
      identities[gateId] = selected.map(i => ({sourceId:rowSources[i], embeddedEventIndex:run.eventIndices[i]}));
      for (const sid of ids) {
        let runCount = 0, sourceCount = 0, sourceParent = 0;
        for (let i = 0; i < n; i++) if (rowSources[i] === sid) { runCount++; sourceCount += mask[i]; if (parent === null || masks[parent][i]) sourceParent++; }
        countsBySource[sid].push(countRow(gateId, parent, sourceCount, sourceParent, runCount));
        const target = group ? sourceMasksBySource[sid] : sourceMasks;
        if (target) {
          target[gateId] = Array(group ? verification.bySource[sid].count : source.count).fill(0);
          for (const i of selected) if (rowSources[i] === sid) target[gateId][run.eventIndices[i]] = 1;
        }
      }
    }
    row('root', null);
    for (const g of out.gates) {
      const inside = predicate(g, run), parent = masks[g.parent];
      masks[g.id] = run.coordinates.map(([x, y], i) => parent[i] && (g.exclude ? !inside(x, y, i) : inside(x, y, i)) ? 1 : 0);
      row(g.id, g.parent);
    }
    const canRecompute = group ? (options.sourceId === undefined ? ids.every(s => sourceStatusBySource[s] === 'available') : sourceStatusBySource[options.sourceId] === 'available') : sourceMasks !== null;
    return {runId:run.id, sourceId:options.sourceId ?? run.sourceId, revision:out.revision, masks, counts, eventIndices, identities,
      sourceMasks, canRecomputeSourceMask:canRecompute, sourceStatus:source.status,
      ...(group ? {countsBySource, sourceMasksBySource, sourceStatusBySource, sourcesStatus:verification.status} : {})};
  }
  function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
    return value;
  }
  function clusterCandidate(model, input, inputRun) {
    const run = validateRun(inputRun), value = json(input);
    if (!(run.version === 2 && run.scope === 'group')) validateClusterRun(run);
    if (!record(value)) fail('cluster population must be an object');
    const out = normalize(model, run.id), parent = value.parent == null ? 'root' : id(value.parent, 'gate.parent');
    if (parent !== 'root' && !out.gates.some(g => g.id === parent)) fail('missing local parent');
    const selected = clusterIds(value.clusterIds, run);
    for (const g of out.gates) if (g.type === 'cluster') clusterIds(g.clusterIds, run);
    const existing = out.gates.find(g => g.type === 'cluster' && g.parent === parent && stable(g.clusterIds) === stable(selected));
    if (existing) return {model:out, id:existing.id, gate:json(existing)};
    out.version = 2;
    return add(out, {type:'cluster', parent, clusterIds:selected,
      label:value.label === undefined ? 'Cluster ' + selected.map(n => n + 1).join(', ') : value.label}, run.id);
  }
  const addCluster = clusterCandidate, ensureCluster = clusterCandidate;
  const preparedStates = new WeakMap();
  function stateOf(prepared) {
    const state = prepared && preparedStates.get(prepared);
    if (!state) fail('expected an owned prepared context');
    return state;
  }
  function readOptions(input) {
    if (!record(input)) fail('options must be an object');
    const out = {};
    for (const key of ['source', 'sources', 'sourceId', 'entryId', 'groupId', 'runId']) {
      const d = Object.getOwnPropertyDescriptor(input, key);
      if (!d) continue;
      if (!own(d, 'value')) fail('options cannot contain accessors');
      if (d.value !== undefined) out[key] = d.value;
    }
    return out;
  }
  function singleSource(run, options) {
    if (options.source !== undefined) return options.source;
    const list = options.sources;
    if (list == null) return undefined;
    if (list instanceof Map) return list.get(run.sourceId);
    if (Array.isArray(list)) return list.find(s => {
      const d = s && typeof s === 'object' ? Object.getOwnPropertyDescriptor(s, 'id') : null;
      return d && own(d, 'value') && d.value === run.sourceId;
    });
    if (!record(list)) fail('sources must be an array, Map or ID map');
    const d = Object.getOwnPropertyDescriptor(list, run.sourceId);
    return d && own(d, 'value') ? d.value : d ? {} : undefined;
  }
  function legacyContext(inputRun) {
    const run = freeze(validateRun(inputRun)), rows = freeze(Array.from({length:run.coordinates.length}, (_, i) => i));
    let projection;
    function rowsOf(sourceId) { if (sourceId !== run.sourceId) fail('requested source is not a declared member'); return rows; }
    function project(sourceId) {
      rowsOf(sourceId); if (projection) return projection;
      function range(j) {
        let lo = Infinity, hi = -Infinity;
        for (const row of run.coordinates) { lo = Math.min(lo, row[j]); hi = Math.max(hi, row[j]); }
        const pad = (hi / 2 - lo / 2) * .12 || Math.max(1, Math.abs(lo) * .06);
        return [Number.isFinite(lo - pad) ? lo - pad : lo, Number.isFinite(hi + pad) ? hi + pad : hi];
      }
      const markerRanges = {};
      // Legacy gate evaluation never required marker matrices. Preserve those
      // runs; only well-formed saved markers contribute display ranges here.
      if (Array.isArray(run.markerValues) && run.markerValues.length === rows.length && Array.isArray(run.provenance.channels))
        for (let j = 0; j < run.provenance.channels.length; j++) {
          if (!run.markerValues.every(row => Array.isArray(row) && typeof row[j] === 'number' && Number.isFinite(row[j]))) continue;
          let lo = Infinity, hi = -Infinity;
          for (const row of run.markerValues) { lo = Math.min(lo, row[j]); hi = Math.max(hi, row[j]); }
          markerRanges[run.provenance.channels[j]] = [lo, hi];
        }
      projection = freeze({...run, projection:{sourceId, runRowIndices:run.projection?.runRowIndices ?? rows,
        runRowCount:run.projection?.runRowCount ?? rows.length}, plotOptions:run.projection && run.plotOptions ? run.plotOptions :
        {xRange:range(0), yRange:range(1), markerRanges, clusterCounts:run.clustering?.counts ?? null, sourceIds:[sourceId], runCount:rows.length}});
      return projection;
    }
    return {run, sources:[{id:run.sourceId}], eventSources:freeze(rows.map(() => run.sourceId)), rowsOf, project};
  }
  function prepare(inputRun, model, options = {}) {
    const opts = readOptions(options);
    const version = inputRun && typeof inputRun === 'object' ? Object.getOwnPropertyDescriptor(inputRun, 'version') : null;
    const scope = inputRun && typeof inputRun === 'object' ? Object.getOwnPropertyDescriptor(inputRun, 'scope') : null;
    const isJoint = version && own(version, 'value') && version.value === 2 || scope && own(scope, 'value') && scope.value === 'group';
    const context = isJoint ? groupFacade().prepareRun(inputRun) : legacyContext(inputRun), run = context.run;
    requested(run, opts);
    const local = freeze(normalize(model, run.id)), group = run.version === 2 && run.scope === 'group';
    if (!group && local.gates.some(g => g.type === 'cluster')) validateClusterRun(run);
    for (const g of local.gates) if (g.type === 'cluster') clusterIds(g.clusterIds, run);
    const ids = context.sources.map(s => s.id), sourceStatusBySource = {}, sourceCounts = {};
    let sourcesStatus;
    if (group) {
      const supplied = opts.sources === undefined && opts.source !== undefined ? [opts.source] : opts.sources;
      const verification = context.validateSources(supplied);
      for (const sid of ids) { sourceStatusBySource[sid] = verification.bySource[sid].status; sourceCounts[sid] = verification.bySource[sid].count; }
      sourcesStatus = verification.status;
      if (opts.source !== undefined && opts.sources !== undefined) {
        const single = context.validateSources([opts.source]);
        for (const sid of ids) if (single.bySource[sid].status !== 'missing' &&
            stable(single.bySource[sid]) !== stable(verification.bySource[sid])) { sourceStatusBySource[sid] = 'mismatch'; sourceCounts[sid] = null; }
        if (ids.some(s => sourceStatusBySource[s] === 'mismatch')) sourcesStatus = 'mismatch';
      }
    } else {
      const source = sourceState(run, singleSource(run, opts));
      sourceStatusBySource[run.sourceId] = source.status; sourceCounts[run.sourceId] = source.count; sourcesStatus = source.status;
    }
    const prepared = Object.freeze({run, model:local});
    const identity = {};
    for (const key of ['sourceId', 'entryId', 'groupId', 'runId']) if (opts[key] !== undefined) identity[key] = opts[key];
    preparedStates.set(prepared, {context, run, model:local, group, ids, identity:freeze(identity), sourceStatusBySource:freeze(sourceStatusBySource),
      sourceCounts:freeze(sourceCounts), sourcesStatus, evaluation:null, selections:new Map(), expansion:null});
    return prepared;
  }
  function countRow(gateId, parent, count, parentCount, runCount) {
    return {id:gateId, parent, count, parent_count:parentCount, run_count:runCount,
      percent_parent:parentCount ? count / parentCount * 100 : null, percent_run:runCount ? count / runCount * 100 : null,
      denominator:parent === null || parent === 'root' ? 'run' : 'local-parent',
      denominator_label:parent === null || parent === 'root' ? '% run' : '% local UMAP parent'};
  }
  function rowEvaluation(state) {
    if (state.evaluation) return state.evaluation;
    const {run, model, context, ids} = state, n = run.coordinates.length;
    const masks = {root:Array(n).fill(1)}, counts = [], countsBySource = {}, totals = {}, parentCounts = {};
    for (const sid of ids) { countsBySource[sid] = []; totals[sid] = context.rowsOf(sid).length; parentCounts[sid] = {}; }
    function append(gateId, parent) {
      const selectedCounts = Object.fromEntries(ids.map(sid => [sid, 0])); let count = 0;
      const mask = masks[gateId];
      for (let i = 0; i < n; i++) if (mask[i]) { count++; selectedCounts[context.eventSources[i]]++; }
      counts.push(countRow(gateId, parent, count, parent === null ? n : counts.find(c => c.id === parent).count, n));
      for (const sid of ids) {
        const sourceCount = selectedCounts[sid];
        countsBySource[sid].push(countRow(gateId, parent, sourceCount, parent === null ? totals[sid] : parentCounts[sid][parent], totals[sid]));
        parentCounts[sid][gateId] = sourceCount;
      }
    }
    append('root', null);
    for (const g of model.gates) {
      const inside = predicate(g, run), parent = masks[g.parent], mask = Array(n);
      for (let i = 0; i < n; i++) { const [x, y] = run.coordinates[i]; mask[i] = parent[i] && (g.exclude ? !inside(x, y, i) : inside(x, y, i)) ? 1 : 0; }
      masks[g.id] = mask; append(g.id, g.parent);
    }
    state.evaluation = freeze({masks, counts, countsBySource});
    return state.evaluation;
  }
  function evaluateRows(prepared, options = {}) {
    const state = stateOf(prepared), supplied = readOptions(options), opts = {...state.identity, ...supplied};
    if (supplied.source !== undefined || supplied.sources !== undefined) fail('changed physical sources require a new prepared context');
    requested(state.run, opts);
    const selected = opts.sourceId, key = selected ?? null;
    if (state.selections.has(key)) return state.selections.get(key);
    const e = rowEvaluation(state), sourceStatus = selected === undefined ? state.sourcesStatus : state.sourceStatusBySource[selected];
    const out = freeze({runId:state.run.id, sourceId:selected ?? state.run.sourceId, revision:state.model.revision,
      masks:e.masks, counts:e.counts, sourceStatus, canRecomputeSourceMask:sourceStatus === 'available',
      ...(state.group ? {countsBySource:e.countsBySource, sourceStatusBySource:state.sourceStatusBySource, sourcesStatus:state.sourcesStatus} : {})});
    state.selections.set(key, out);
    if (state.selections.size > 4) state.selections.delete(state.selections.keys().next().value);
    return out;
  }
  function projectRows(prepared, sourceId) { return stateOf(prepared).context.project(sourceId); }
  function expandSourceMask(prepared, sourceId, gateId = 'root') {
    const state = stateOf(prepared), rows = state.context.rowsOf(sourceId); id(gateId, 'gateId');
    const e = rowEvaluation(state);
    if (!own(e.masks, gateId)) fail('unknown local gate');
    if (state.expansion?.sourceId === sourceId && state.expansion.gateId === gateId) return state.expansion;
    const sourceStatus = state.sourceStatusBySource[sourceId], canRecomputeSourceMask = sourceStatus === 'available';
    const mask = canRecomputeSourceMask ? Array(state.sourceCounts[sourceId]).fill(0) : null, eventIndices = [], identities = [];
    for (const i of rows) if (e.masks[gateId][i]) {
      const embeddedEventIndex = state.run.eventIndices[i];
      eventIndices.push(embeddedEventIndex); identities.push({sourceId, embeddedEventIndex});
      if (mask) mask[embeddedEventIndex] = 1;
    }
    // One-entry cache bounds full-source arrays independently of the row caches.
    state.expansion = freeze({runId:state.run.id, sourceId, gateId, revision:state.model.revision,
      sourceStatus, canRecomputeSourceMask, mask, identities, eventIndices});
    return state.expansion;
  }
  function createPreparedCache({maxEntries = 4} = {}) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 32) fail('prepared cache maxEntries must be between 1 and 32');
    const entries = [], immutable = new WeakSet();
    function frozen(value, stack = new Set()) {
      if (value === null || typeof value !== 'object') return true;
      if (immutable.has(value)) return true;
      if ((!Array.isArray(value) && !record(value)) || !Object.isFrozen(value) || stack.has(value)) return false;
      stack.add(value);
      for (const key of Object.keys(value)) {
        const d = Object.getOwnPropertyDescriptor(value, key);
        if (!d || !own(d, 'value') || !frozen(d.value, stack)) { stack.delete(value); return false; }
      }
      stack.delete(value); immutable.add(value); return true;
    }
    function get(run, model, options = {}, revisionToken = 0) {
      if (revisionToken !== null && !['string', 'number', 'boolean', 'undefined'].includes(typeof revisionToken)) fail('revisionToken must be an immutable scalar');
      if (typeof revisionToken === 'number' && !Number.isFinite(revisionToken)) fail('revisionToken must be finite');
      const opts = readOptions(options), keys = Object.keys(opts), cacheable = frozen(run) && frozen(model) && keys.every(k => frozen(opts[k]));
      if (cacheable) {
        const index = entries.findIndex(e => e.run === run && e.model === model && Object.is(e.revisionToken, revisionToken) &&
          keys.length === Object.keys(e.opts).length && keys.every(k => e.opts[k] === opts[k]));
        if (index >= 0) { const [entry] = entries.splice(index, 1); entries.push(entry); return entry.prepared; }
      }
      const prepared = prepare(run, model, opts);
      if (cacheable) {
        entries.push({run, model, opts, revisionToken, prepared});
        if (entries.length > maxEntries) entries.shift();
      }
      return prepared;
    }
    return Object.freeze({get, clear() { entries.length = 0; }});
  }
  const nodeId = (runId, gateId) => 'embedding:' + encodeURIComponent(id(runId, 'runId')) +
    (gateId == null || gateId === 'root' ? '' : ':gate:' + encodeURIComponent(id(gateId, 'gateId')));
  function readAttachments(model) {
    if (model == null) return {version:1, items:[]};
    const value = json(model);
    if (!record(value) || value.version !== 1 || !Array.isArray(value.items)) fail('unsupported attachment model');
    const ids = new Set(), runs = new Set(), out = {version:1, items:[]};
    for (const a of value.items) {
      if (!record(a)) fail('attachment must be an object');
      const group = a.scope === 'group';
      for (const k of ['id', 'runId', 'groupId', 'parentGate']) id(a[k], 'attachment.' + k);
      if (!group || a.sourceId != null) id(a.sourceId, 'attachment.sourceId');
      if (a.scope !== undefined && !group) fail('unsupported attachment scope');
      if (group) {
        if (!Array.isArray(a.sourceIds) || !a.sourceIds.length || new Set(a.sourceIds).size !== a.sourceIds.length) fail('group attachment needs physical membership');
        a.sourceIds.forEach(s => id(s, 'attachment member source'));
        if (a.sourceId != null && !a.sourceIds.includes(a.sourceId)) fail('attachment representative is not a member');
        if (a.membershipSignature !== undefined && typeof a.membershipSignature !== 'string') fail('invalid attachment membership signature');
      }
      if (ids.has(a.id) || runs.has(a.runId)) fail('duplicate attachment identity');
      if (a.id !== nodeId(a.runId)) fail('attachment display ID must belong to immutable run identity');
      if (a.parentDisplayId != null) id(a.parentDisplayId, 'parent display ID');
      if (a.entryId != null) id(a.entryId, 'entry ID');
      if (typeof a.label !== 'string' || !a.label.trim()) fail('attachment label must be nonempty');
      if (a.detached !== undefined && typeof a.detached !== 'boolean') fail('detached must be boolean');
      ids.add(a.id); runs.add(a.runId);
      out.items.push({id:a.id, runId:a.runId, entryId:a.entryId ?? null, groupId:a.groupId, sourceId:a.sourceId ?? null,
        parentGate:a.parentGate, parentDisplayId:a.parentDisplayId ?? null, label:a.label, detached:!!a.detached,
        ...(group ? {scope:'group', sourceIds:a.sourceIds.slice(), ...(a.membershipSignature === undefined ? {} : {membershipSignature:a.membershipSignature})} : {}),
        ...(typeof a.detachReason === 'string' ? {detachReason:a.detachReason} : {})});
    }
    return out;
  }
  function mountRun(input) {
    if (!record(input)) fail('run must be an object');
    const read = (value, key) => {
      const d = Object.getOwnPropertyDescriptor(value, key);
      if (!d) return undefined;
      if (!own(d, 'value')) fail('run metadata cannot contain accessors');
      return d.value;
    };
    const run = {};
    for (const key of ['id', 'groupId', 'sourceId', 'entryId', 'label', 'version', 'scope', 'sources', 'entries']) {
      const value = read(input, key); if (value !== undefined) run[key] = json(value);
    }
    const p = read(input, 'provenance');
    if (p !== undefined) {
      if (!record(p)) fail('run provenance must be an object');
      run.provenance = {};
      for (const key of ['gate', 'parentDisplayId']) {
        const value = read(p, key); if (value !== undefined) run.provenance[key] = json(value);
      }
    }
    return run;
  }
  function mountMembership(run) {
    const group = run.version === 2 && run.scope === 'group';
    if (!group) return null;
    if (!Array.isArray(run.sources) || !run.sources.length || !Array.isArray(run.entries) || !run.entries.length) fail('group run mount requires source and entry snapshots');
    const sourceIds = run.sources.map(s => id(s.id, 'mount source ID'));
    if (new Set(sourceIds).size !== sourceIds.length) fail('duplicate mount source ID');
    if (run.sourceId !== undefined && !sourceIds.includes(run.sourceId)) fail('mount representative source is not a member');
    for (const e of run.entries) {
      id(e.entryId, 'mount entry ID'); if (!sourceIds.includes(e.sourceId)) fail('mount entry source is not a member');
    }
    if (run.entryId !== undefined && !run.entries.some(e => e.entryId === run.entryId && (run.sourceId === undefined || e.sourceId === run.sourceId))) fail('mount representative entry is not a member');
    return {scope:'group', sourceIds, membershipSignature:stable({sources:run.sources, entries:run.entries})};
  }
  function mountMatches(a, run, membership) {
    if (a.groupId !== run.groupId || a.sourceId !== (run.sourceId ?? null) || (a.entryId !== null && a.entryId !== run.entryId)) return false;
    if (a.scope === 'group' && !membership) return false;
    if (membership && a.scope === 'group' && (stable(a.sourceIds) !== stable(membership.sourceIds) ||
        (a.membershipSignature !== undefined && a.membershipSignature !== membership.membershipSignature))) return false;
    return true;
  }
  function mount(model, inputRun, metadata = {}) {
    const out = readAttachments(model), run = mountRun(inputRun), m = json(metadata);
    if (!record(run) || !record(m)) fail('mount needs run and metadata');
    for (const k of ['id', 'groupId']) id(run[k], 'run.' + k);
    const membership = mountMembership(run);
    if (!membership || run.sourceId !== undefined) id(run.sourceId, 'run.sourceId');
    const existing = out.items.find(a => a.runId === run.id);
    if (existing) {
      if (!mountMatches(existing, run, membership)) fail('immutable run mount provenance changed');
      if (membership) Object.assign(existing, membership);
      return {model:out, id:existing.id, attachment:json(existing)};
    }
    for (const k of ['groupId', 'sourceId', 'entryId']) if (m[k] !== undefined && m[k] !== run[k]) fail('mount provenance mismatch: ' + k);
    const parentGate = m.parentGate ?? run.provenance?.gate ?? 'root', parentDisplayId = m.parentDisplayId ?? run.provenance?.parentDisplayId ?? null;
    id(parentGate, 'parent gate'); if (parentDisplayId !== null) id(parentDisplayId, 'parent display');
    const label = m.label ?? run.label ?? 'UMAP';
    if (typeof label !== 'string' || !label.trim()) fail('attachment label must be nonempty');
    const attachment = {id:nodeId(run.id), runId:run.id, entryId:run.entryId ?? null, groupId:run.groupId, sourceId:run.sourceId ?? null,
      parentGate, parentDisplayId, label, detached:false, ...(membership || {})};
    if (out.items.some(a => a.id === attachment.id)) fail('attachment display ID collision');
    out.items.push(attachment); return {model:out, id:attachment.id, attachment:json(attachment)};
  }
  function asSet(v) {
    if (v === undefined) return null;
    if (v instanceof Set) return new Set(v);
    if (!Array.isArray(v)) fail('prune IDs must be arrays or Sets');
    return new Set(v.map(x => id(x, 'prune ID')));
  }
  function detach(a, reason) { if (!a.detached) { a.detached = true; a.detachReason = reason; } }
  function pruneAttachments(model, options = {}) {
    const out = readAttachments(model), groups = asSet(options.groupIds), sources = asSet(options.sourceIds), displays = asSet(options.displayIds);
    const removed = options.removedParentIds;
    for (const a of out.items) {
      if (groups && !groups.has(a.groupId)) detach(a, 'missing-group');
      // A group mount belongs to the shared run. Pruning one physical member
      // must not remove the other projections; absence of every member detaches.
      if (sources && !(a.scope === 'group' ? a.sourceIds.some(s => sources.has(s)) : sources.has(a.sourceId))) detach(a, 'missing-source');
      const groupParents = options.parentsByGroup instanceof Map ? options.parentsByGroup.get(a.groupId) : options.parentsByGroup?.[a.groupId];
      if (groupParents !== undefined) {
        const parents = asSet(groupParents);
        if (a.parentGate !== 'root' && !parents.has(a.parentGate)) detach(a, 'missing-parent');
      }
      const removedForGroup = record(removed) ? removed[a.groupId] : removed;
      if (removedForGroup !== undefined && asSet(removedForGroup).has(a.parentGate)) detach(a, 'deleted-parent');
      if (displays && a.parentDisplayId !== null && !displays.has(a.parentDisplayId)) detach(a, 'missing-parent-display');
    }
    return out;
  }
  function normalizeAttachments(model, runs = [], options = {}) {
    if (!Array.isArray(runs)) fail('runs must be an array');
    let out = readAttachments(model); const seen = new Set();
    for (const inputRun of runs) {
      const run = mountRun(inputRun);
      if (!record(run)) fail('run must be an object');
      id(run.id, 'run.id'); if (seen.has(run.id)) fail('duplicate run ID'); seen.add(run.id);
      const existing = out.items.find(a => a.runId === run.id), membership = mountMembership(run);
      if (existing) {
        if (!mountMatches(existing, run, membership)) detach(existing, 'run-provenance-changed');
        else if (membership) Object.assign(existing, membership);
      } else out = mount(out, run).model;
    }
    // Missing runs stay in the saved model; no future run with the same ID may
    // silently inherit their old geometry/mount during a normal repair.
    for (const a of out.items) if (!seen.has(a.runId)) detach(a, 'missing-run');
    return pruneAttachments(out, options);
  }
  function renameParent(model, groupId, oldId, newId) {
    id(groupId, 'groupId'); id(oldId, 'old parent'); id(newId, 'new parent');
    if (oldId === 'root' || newId === 'root') fail('cannot rename run root');
    const out = readAttachments(model);
    for (const a of out.items) if (a.groupId === groupId && a.parentGate === oldId && !a.detached) a.parentGate = newId;
    return out;
  }
  function project(attachments, runs, gateModels = {}, options = {}) {
    const model = normalizeAttachments(attachments, runs), nodes = [], edges = [], byRun = new Map(runs.map(r => [r.id, r]));
    const parentNodes = options.parentNodes, hasParents = Array.isArray(parentNodes);
    const parents = new Map((parentNodes || []).map(n => [n.id, n]));
    const groups = options.groups, sources = options.sources;
    const find = (items, value) => items instanceof Map ? items.get(value) : Array.isArray(items) ? items.find(x => x.id === value) : record(items) && own(items, value) ? items[value] : undefined;
    for (const a of model.items) {
      if ((options.groupId !== undefined && a.groupId !== options.groupId) || a.detached) continue;
      const run = byRun.get(a.runId); if (!run) { detach(a, 'missing-run'); continue; }
      const joint = run.version === 2 && run.scope === 'group';
      const selectedSourceId = joint ? options.sourceId ?? null : a.sourceId;
      if (options.sourceId !== undefined && !(joint ? run.sources.some(s => s.id === options.sourceId) : a.sourceId === options.sourceId)) continue;
      const selectedEntry = joint ? run.entries.find(e => e.sourceId === selectedSourceId && (options.entryId === undefined || e.entryId === options.entryId)) : null;
      if (joint && options.entryId !== undefined && !selectedEntry) continue;
      const group = find(groups, a.groupId), source = selectedSourceId === null ? undefined : find(sources, selectedSourceId);
      if (groups !== undefined && !group) { detach(a, 'missing-group'); continue; }
      // A missing physical source remains a visible, saved-coordinate attachment.
      // Source absence blocks source masks; pruning source membership is explicit.
      let parent = a.parentDisplayId === null ? null : parents.get(a.parentDisplayId);
      if (hasParents) {
        if (a.parentDisplayId !== null && (!parent || (parent.populationId ?? parent.gateId ?? parent.id) !== a.parentGate)) { detach(a, 'missing-parent-display'); continue; }
        if (a.parentDisplayId === null) parent = parentNodes.find(n => (n.populationId ?? n.gateId ?? n.id) === a.parentGate && ['root', 'gate'].includes(n.kind)) ||
          parentNodes.find(n => (n.populationId ?? n.gateId ?? n.id) === a.parentGate);
        if (!parent) { detach(a, 'missing-parent'); continue; }
      } else if (group?.plan?.gates && a.parentGate !== 'root' && !group.plan.gates.some(g => g.id === a.parentGate && !g.ui_internal)) { detach(a, 'missing-parent'); continue; }
      const parentDisplayId = parent?.id ?? a.parentDisplayId ?? a.parentGate, baseDepth = (parent?.depth ?? 0) + 1;
      let evaluation = null, error = null, valid = true;
      const status = run.status === 'running' || (run.phase !== undefined && !['completed', 'failed', 'cancelled'].includes(run.phase)) ? 'running' : 'completed';
      if (status === 'completed') {
        try { evaluation = evaluateRows(prepare(run, own(gateModels, run.id) ? gateModels[run.id] : null,
          joint ? {sources, ...(selectedSourceId === null ? {} : {sourceId:selectedSourceId})} : {source})); }
        catch (e) { valid = false; error = e.message; }
      }
      let stale = !!run.stale;
      const signature = run.planSignature ?? run.provenance?.planSignature;
      if (group) stale ||= !signature || !group.plan || stable(json(group.plan)) !== signature;
      const sourceStatus = evaluation?.sourceStatus ?? (source ? 'unverified' : 'missing');
      if (sourceStatus === 'mismatch') stale = true;
      const editable = valid && status === 'completed' && !stale && sourceStatus === 'available' && !!group;
      function append(gateId, label, displayParent, depth, count) {
        const displayId = gateId === null ? a.id : nodeId(run.id, gateId);
        const config = editable ? {kind:'umap', runId:run.id, gateId, viewport:{}, colorBy:'cluster', marker:null,
          ...(joint ? {groupId:a.groupId, sourceId:selectedSourceId, entryId:selectedEntry?.entryId ?? null} : {})} : null;
        const node = {id:displayId, displayId, kind:gateId === null ? 'embedding' : 'embedding-gate', runId:run.id, gateId,
          groupId:a.groupId, sourceId:joint ? selectedSourceId : a.sourceId, entryId:joint ? selectedEntry?.entryId ?? null : a.entryId,
          parentGate:a.parentGate, parent:displayParent, parentDisplayId:displayParent,
          depth, label, status:valid ? status : 'invalid', stale, editable, sourceStatus, config,
          count:count?.count ?? null, counts:count ? json(count) : null, ...(error ? {error} : {})};
        nodes.push(node); edges.push({from:displayParent, to:displayId}); return displayId;
      }
      const displayCounts = joint && selectedSourceId !== null ? evaluation?.countsBySource[selectedSourceId] : evaluation?.counts;
      append(null, a.label, parentDisplayId, baseDepth, displayCounts?.[0]);
      if (evaluation) {
        const local = normalize(own(gateModels, run.id) ? gateModels[run.id] : null, run.id), depths = new Map([['root', baseDepth]]);
        for (const g of local.gates) {
          const depth = depths.get(g.parent) + 1; depths.set(g.id, depth);
          append(g.id, g.label, g.parent === 'root' ? a.id : nodeId(run.id, g.parent), depth, displayCounts.find(c => c.id === g.id));
        }
      }
    }
    return {model, nodes, edges};
  }
  const api = {normalize, add, create:add, addCluster, ensureCluster, update, updateGroup, rename, remove, prune, evaluate, validateRun, representationOf,
    prepare, evaluateRows, projectRows, expandSourceMask, createPreparedCache,
    nodeId, normalizeAttachments, mount, renameParent, pruneAttachments, project};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FacsEmbeddingGates = api;
})(globalThis);
