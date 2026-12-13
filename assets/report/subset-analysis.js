/* Pure channel-analysis branches rooted in verified UMAP-local populations.
 * Browser: FacsSubsetAnalysis; CommonJS: require('./subset-analysis.js').
 * state.subsetAnalyses = {version:1,items:[{id,runId,gateId,groupId,label,
 *   plan,view,revision}]}. normalize/ensure/find never mutate their inputs.
 * ensure(store,{runId,gateId,groupId,plan,view,label}) -> {store,branch,created};
 * re-entering a run/gate/group reuses its branch and preserves edited plan/view.
 * Main owns revision increments on ordinary branch plan/view edits and supplies
 * a cloned baseline compensation/transforms plan (no UMAP axes).
 * evaluateContext(branch,run,gateModel,{sources,sourceId,planSignature?,groups?})
 * -> {rootMask,identity,runCount,subsetCount,sourceId}. rootMask is Uint8Array in
 * FULL SOURCE EMBEDDED order, never original-FCS rows or joint UMAP row order.
 * identity is an exact stable provenance string including model/branch revisions.
 * Pass Core subset:{id:context.identity,rootMask:context.rootMask} (revision is
 * optional). Full raw/comp/transformed columns and embedded indices stay intact.
 * FacsEmbeddingGates owns validated immutable run/model snapshots. Only the
 * requested source/gate expands into a full-source mask; returned masks are fresh.
 * A bounded prepared cache accepts deeply immutable JSON inputs only.
 * Current ordinary-group staleness can only be checked when main supplies its
 * current planSignature/groups or marks run.stale; branch.plan is independent.
 */
(function (root) {
  'use strict';
  const own = (v, k) => Object.prototype.hasOwnProperty.call(v, k);
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  const validId = v => typeof v === 'string' && !!v.trim() && !unsafe.has(v);
  function fail(text) { throw new Error('Subset analysis: ' + text); }
  function id(v, label) { if (!validId(v)) fail(label + ' must be a safe nonempty ID'); return v; }
  function record(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v) || ArrayBuffer.isView(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === null || Object.getPrototypeOf(p) === null;
  }
  function json(v, stack = new Set(), depth = 0) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (!v || typeof v !== 'object' || depth > 80 || stack.has(v)) fail('expected finite acyclic JSON data');
    if (ArrayBuffer.isView(v)) {
      if (typeof v.length !== 'number') fail('DataView is not JSON data');
      return Array.from(v, item => json(item, stack, depth + 1));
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
  function noUmapChannel(value) {
    if (value === 'UMAP1' || value === 'UMAP2') fail('ordinary branch cannot use UMAP axes');
  }
  function ordinaryMetadata(v) {
    if (Array.isArray(v)) { v.forEach(ordinaryMetadata); return; }
    if (!record(v)) return;
    if (v.kind === 'umap' || v.space === 'umap') fail('ordinary branch cannot contain UMAP geometry/views');
    for (const k of ['x', 'y', 'channel', 'statChannel', 'marker']) noUmapChannel(v[k]);
    if (Array.isArray(v.channels)) v.channels.forEach(noUmapChannel);
    Object.values(v).forEach(ordinaryMetadata);
  }
  function ordinaryPlan(input) {
    const p = input === undefined ? {schema_version:1, compensation:'none', transforms:{}, gates:[], statistics:[]} : json(input);
    if (!record(p) || p.schema_version !== undefined && p.schema_version !== 1) fail('ordinary plan must use schema_version=1');
    if (p.gates !== undefined && !Array.isArray(p.gates)) fail('ordinary plan gates must be an array');
    if (p.transforms !== undefined && !record(p.transforms) || p.panel !== undefined && !record(p.panel)) fail('ordinary plan panel/transforms must be objects');
    for (const key of Object.keys(p.transforms || {})) noUmapChannel(key);
    for (const [key, value] of Object.entries(p.panel || {})) { noUmapChannel(key); noUmapChannel(record(value) ? value.channel : value); }
    for (const gate of p.gates || []) {
      if (!record(gate) || !['rectangle', 'polygon', 'ellipse', 'boolean', 'quadrant'].includes(gate.type)) fail('ordinary plan requires channel geometry/Boolean gates');
      if (gate.space !== undefined && !['raw', 'comp', 'transformed'].includes(gate.space)) fail('ordinary gate space must be raw, comp or transformed');
      if (gate.type === 'quadrant') {
        if (!Array.isArray(gate.dimensions) || gate.dimensions.length !== 2 ||
            gate.dimensions.some(d => !record(d) || typeof d.channel !== 'string' || !d.channel.trim()) ||
            gate.dimensions[0].channel === gate.dimensions[1].channel) fail('quadrant needs two distinct channel dimensions');
        dependency('FacsQuadrant', 'quadrant.js').normalize(gate.quadrant);
      }
    }
    ordinaryMetadata(p); return p;
  }
  function branchSnapshot(input) {
    const b = json(input);
    if (!record(b)) fail('branch must be an object');
    for (const key of ['id', 'runId', 'gateId', 'groupId']) id(b[key], 'branch.' + key);
    if (typeof b.label !== 'string' || !b.label.trim()) fail('branch label must be nonempty');
    const revision = b.revision === undefined ? 0 : b.revision;
    if (!Number.isSafeInteger(revision) || revision < 0) fail('branch revision must be a nonnegative safe integer');
    const plan = ordinaryPlan(b.plan), view = b.view === undefined ? {} : json(b.view);
    if (!record(view)) fail('branch view must be an object');
    ordinaryMetadata(view);
    return {id:b.id, runId:b.runId, gateId:b.gateId, groupId:b.groupId, label:b.label, plan, view, revision};
  }
  const tuple = b => stable([b.runId, b.gateId, b.groupId]);
  function normalize(input) {
    if (input == null) return {version:1, items:[]};
    const value = json(input);
    if (!record(value) || value.version !== 1 || !Array.isArray(value.items)) fail('unsupported subset-analysis store');
    const ids = new Set(), contexts = new Set(), items = value.items.map(branchSnapshot);
    for (const b of items) {
      if (ids.has(b.id) || contexts.has(tuple(b))) fail('duplicate branch ID or run/gate/group context');
      ids.add(b.id); contexts.add(tuple(b));
    }
    return {version:1, items};
  }
  function ensure(input, options) {
    const store = normalize(input), o = json(options);
    if (!record(o)) fail('ensure needs branch options');
    for (const key of ['runId', 'gateId', 'groupId']) id(o[key], key);
    const existing = store.items.find(b => tuple(b) === tuple(o));
    if (existing) return {store, branch:json(existing), created:false};
    const branch = branchSnapshot({id:'subset:' + encodeURIComponent(tuple(o)), runId:o.runId, gateId:o.gateId,
      groupId:o.groupId, label:o.label ?? (o.gateId === 'root' ? 'UMAP subset' : o.gateId),
      plan:o.plan, view:o.view, revision:0});
    if (store.items.some(b => b.id === branch.id)) fail('branch ID collision');
    store.items.push(branch); return {store, branch:json(branch), created:true};
  }
  function find(store, branchId) {
    id(branchId, 'branchId'); return normalize(store).items.find(b => b.id === branchId) || null;
  }
  function dependency(name, file) {
    if (root[name]) return root[name];
    if (typeof require === 'function') return require('./' + file);
    fail(name + ' is unavailable');
  }
  function sourcesList(input) {
    let values;
    if (input instanceof Map) values = [...input.values()];
    else if (Array.isArray(input)) values = input;
    else if (record(input)) values = Object.keys(input).map(key => {
      const d = Object.getOwnPropertyDescriptor(input, key);
      if (!d || !own(d, 'value')) fail('source metadata cannot contain accessors');
      if (!record(d.value) || d.value.id !== key) fail('source map key/id mismatch');
      return d.value;
    });
    else fail('explicit sources metadata is required');
    if (input instanceof Map) for (const [key, value] of input) if (!record(value) || value.id !== key) fail('source map key/id mismatch');
    const sources = values.map(jsonSource), seen = new Set();
    for (const source of sources) {
      id(source.id, 'physical source.id');
      if (seen.has(source.id)) fail('duplicate physical source identity');
      seen.add(source.id);
    }
    return sources;
  }
  function jsonSource(v) { const s = json(v); if (!record(s)) fail('physical source must be an object'); return s; }
  function sourceSha(source) { return source.source?.sha256 ?? source.sha256 ?? source.sourceSha256 ?? null; }
  function physicalRepresentation(source, gates) {
    if (!Number.isSafeInteger(source.event_count) || source.event_count < 0 ||
        source.total_count !== undefined && (!Number.isSafeInteger(source.total_count) || source.total_count < source.event_count)) fail('invalid physical source event counts');
    if (!Array.isArray(source.channels) || !source.channels.length) fail('physical source channels are unavailable');
    const names = source.channels.map(ch => id(ch?.pnn, 'physical channel'));
    const representation = gates.representationOf(source);
    if (new Set(names).size !== names.length || stable(names.slice().sort()) !== stable(representation.channels.slice().sort())) fail('physical channels/representation mismatch');
    const hashes = [source.source?.sha256, source.sha256, source.sourceSha256].filter(v => v != null);
    if (hashes.some(h => typeof h !== 'string' || !h.trim()) || new Set(hashes.map(h => h.toLowerCase())).size > 1) fail('conflicting physical source SHA');
    return representation;
  }
  function staleCheck(run, branch, options) {
    if (run.stale === true || run.provenance?.stale === true) fail('stale run cannot recompute a channel subset');
    const signature = run.planSignature ?? run.provenance?.planSignature;
    if (options.planSignature !== undefined && options.planSignature !== signature) fail('stale run plan signature');
    if (options.groups !== undefined) {
      const groups = sourcesList(options.groups), group = groups.find(g => g.id === branch.groupId);
      if (!group || !group.plan || !signature || stable(group.plan) !== signature) fail('stale or missing launch group plan');
    }
  }
  function binaryCopy(input, length) {
    if (!(Array.isArray(input) || ArrayBuffer.isView(input) && typeof input.length === 'number') || input.length !== length) fail('verified full-source rootMask is unavailable');
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) { if (input[i] !== 0 && input[i] !== 1) fail('verified rootMask must be numeric binary'); out[i] = input[i]; }
    return out;
  }
  function checkRunJson(v, stack = new Set(), depth = 0) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number' && Number.isFinite(v)) return;
    if (!v || typeof v !== 'object' || depth > 80 || stack.has(v)) fail('expected finite acyclic JSON data');
    if (ArrayBuffer.isView(v)) {
      if (typeof v.length !== 'number') fail('DataView is not JSON data');
      for (let i = 0; i < v.length; i++) checkRunJson(v[i], stack, depth + 1);
      return;
    }
    if (!Array.isArray(v) && !record(v)) fail('expected plain JSON objects');
    stack.add(v);
    const keys = Array.isArray(v) ? Array.from({length:v.length}, (_, i) => String(i)) : Object.keys(v);
    for (const key of keys) {
      if (unsafe.has(key)) fail('unsafe JSON key');
      const d = Object.getOwnPropertyDescriptor(v, key);
      if (!d || !own(d, 'value')) fail('accessors and sparse arrays are not JSON data');
      if (d.value === undefined && !Array.isArray(v)) continue;
      checkRunJson(d.value, stack, depth + 1);
    }
    stack.delete(v);
  }
  // Cache only owned preparations of deeply frozen JSON inputs. Mutable run,
  // model, source arrays/Maps and nested metadata are revalidated on every call.
  // Four entries bound retained row masks; E separately bounds source expansion.
  const preparedContexts = [];
  function immutableJson(value, stack = new Set()) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (!value || typeof value !== 'object' || stack.has(value) || !Object.isFrozen(value) ||
        !Array.isArray(value) && !record(value)) return false;
    stack.add(value);
    const keys = Array.isArray(value) ? Array.from({length:value.length}, (_, i) => String(i)) : Object.keys(value);
    for (const key of keys) {
      const d = Object.getOwnPropertyDescriptor(value, key);
      if (unsafe.has(key) || !d || !own(d, 'value') || !immutableJson(d.value, stack)) { stack.delete(value); return false; }
    }
    stack.delete(value); return true;
  }
  function prepareContext(gates, run, model, inputSources, sources) {
    const index = preparedContexts.findIndex(e => e.gates === gates && e.run === run && e.model === model && e.sources === inputSources);
    if (index >= 0) {
      const [entry] = preparedContexts.splice(index, 1); preparedContexts.push(entry); return entry.prepared;
    }
    // Source selection is checked below with the established subset errors.
    // Preparing without sourceId also allows one frozen context across sources.
    let prepared;
    try { prepared = gates.prepare(run, model, {sources}); }
    catch (error) {
      // Preserve this module's historical run-JSON errors without another clone
      // or traversal on successful preparation. Model/semantic errors pass on.
      checkRunJson(run); throw error;
    }
    if (immutableJson(run) && immutableJson(model) && immutableJson(inputSources)) {
      preparedContexts.push({gates, run, model, sources:inputSources, prepared});
      if (preparedContexts.length > 4) preparedContexts.shift();
    }
    return prepared;
  }
  function evaluateContext(inputBranch, inputRun, gateModel, options = {}) {
    const branch = branchSnapshot(inputBranch);
    if (!record(options)) fail('context options must be an object');
    const sourceId = id(options.sourceId, 'sourceId'), sources = sourcesList(options.sources);
    const source = sources.find(s => s.id === sourceId);
    if (!source) fail('missing physical source: ' + sourceId);
    const gates = dependency('FacsEmbeddingGates', 'embedding-gates.js');
    const representation = physicalRepresentation(source, gates);
    const version = inputRun && Object.getOwnPropertyDescriptor(inputRun, 'version');
    if (version && !own(version, 'value')) fail('accessors and sparse arrays are not JSON data');
    if (version?.value !== undefined && ![1, 2].includes(version.value)) fail('unsupported run version');
    const prepared = prepareContext(gates, inputRun, gateModel, options.sources, sources);
    const {run, model} = prepared, groupRun = run.version === 2 || run.scope === 'group';
    if (run.projection !== undefined) fail('subset context requires the complete joint run, not a source projection');
    if (run.id !== branch.runId || run.groupId !== branch.groupId) fail('branch run/group mismatch');
    staleCheck(run, branch, options);
    let savedSource;
    if (groupRun) {
      if (run.version !== 2 || run.scope !== 'group') fail('invalid group run');
      savedSource = run.sources.find(s => s.id === sourceId);
      if (!savedSource) fail('source is not a declared run member');
    } else {
      if (run.sourceId !== sourceId) fail('branch source does not match fixed legacy run');
      savedSource = {source:run.provenance.source ?? null, representation:run.provenance.representation ?? run.provenance.source?.representation ?? null};
    }
    if (branch.gateId !== 'root' && !model.gates.some(g => g.id === branch.gateId)) fail('missing local UMAP gate');
    // This is the only full-source expansion. Joint row masks remain internal to
    // the prepared evaluator; neither other sources nor other gates are expanded.
    const expanded = gates.expandSourceMask(prepared, sourceId, branch.gateId);
    if (expanded.sourceStatus !== 'available' || expanded.canRecomputeSourceMask !== true) fail('source representation is ' + (expanded.sourceStatus || 'unverified'));
    const rootMask = binaryCopy(expanded.mask, source.event_count);
    const identity = 'subset-context:' + stable({branchId:branch.id, branchRevision:branch.revision, runId:run.id,
      groupId:run.groupId, gateId:branch.gateId, modelRevision:model.revision, model,
      planSignature:run.planSignature ?? run.provenance.planSignature ?? null,
      sourceId, sourceSha256:sourceSha(source), representation, savedSource,
      launchGate:run.provenance.gate ?? 'root'});
    // Core adds exact mask bits to its cache key; identity need not duplicate
    // potentially 20000 coordinate rows in every worker request.
    return {rootMask, identity, runCount:run.coordinates.length,
      subsetCount:rootMask.reduce((a, b) => a + b, 0), sourceId};
  }
  const api = {normalize, ensure, find, evaluateContext};
  root.FacsSubsetAnalysis = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
