/* Concatenate quadrant.js + engine.js + compensation-overview.js + this script in a Blob Worker
 * (works from file://). The overview helper is needed only for its own action.
 * Include plot.js to support optional view plotPreview:{type,xRange,yRange}.
 * Supported previews can return plotProduct instead of event columns/masks.
 * Requests: {requestId,action:'init',meta,blocks:{sampleId:gzipBase64}}, then
 * {requestId,action:'view'|'summary'|'validate'|'embedding-input',sampleId,plan,...options}.
 * compensation-overview: {sampleId,currentPlan,candidatePlan,pairs:[{id,x,y:null|PnN}],
 *   phase:'extents'|'tiles',ranges?:{pairId:{x:[lo,hi],y:[lo,hi]}},bins?:48,revision?,
 *   preview?:{mode:'sampled',maxEvents:3000,seed:42}}.
 * Sampled previews select raw embedded indices before any numeric plan; all
 * channels share those indices, including nonfinite events. An independent
 * 32-entry/16 MiB compact-source LRU survives the ordinary full-source LRU.
 * Its charged budget includes raw buffers, index storage, metadata and a
 * conservative allowance for the core's retained compensation/transform state.
 * Sampled numeric/result caches add hard 32/8 MiB limits. Oversized sources are
 * computed but not retained; eviction means the next preview is explicitly cold.
 * Returns compact per-pair bins/summaries, never full event columns; revision is
 * echoed on all overview results. Tile bin buffers are independent cache copies.
 * embedding-input: {gate:'root',channels:[PnN,...],space:'transformed',
 *   maxEvents:3000,seed:42,subset?:{id,rootMask,revision?},allowSmallInput?:false};
 * returns finite row copies plus full-source embedded event indices. Explicit
 * allowSmallInput:true permits 0/1/2 finite candidates for a shared group job;
 * the caller must validate >=3 joint rows. view/summary/validate also pass subset
 * to Core; omitting subset preserves the ordinary full embedded root.
 * Replies: {requestId,result} or {requestId,error:string}. Requests are serialized.
 * Metadata length is event count; offset is a byte offset in the inflated block.
 * Decoded/processed cache is LRU, limited by a soft 192 MiB budget (and at most
 * 64 samples), so batch/table scans over a whole group reuse decoded sources. A
 * single larger active sample is allowed. Compressed blocks remain available to reload.
 * This file intentionally does nothing when require()d in Node.
 */
(function () {
  'use strict';
  if (typeof self === 'undefined' || typeof self.postMessage !== 'function' ||
      typeof document !== 'undefined' ||
      (typeof process !== 'undefined' && process.versions && process.versions.node)) return;
  const core = globalThis.FacsCore;
  const MAX_SAMPLES = 64, MAX_BYTES = 192 * 1024 * 1024;
  const MAX_PREVIEW_SOURCES = 32, MAX_PREVIEW_BYTES = 16 * 1024 * 1024;
  const samples = new Map(), cache = new Map(), previewSources = new Map();
  let blocks = Object.create(null), queue = Promise.resolve(), initialized = false, overview = null;
  let previewBytes = 0, previewOverview = null;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  const time = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
  function fail(message) { throw new Error(message); }
  function inspectDescriptor(sample) {
    if (!sample || typeof sample.id !== 'string' || !sample.id || !Number.isSafeInteger(sample.event_count) || sample.event_count < 0 || !Array.isArray(sample.channels)) fail('Invalid sample metadata');
    if (sample.total_count !== undefined && (!Number.isSafeInteger(sample.total_count) || sample.total_count < sample.event_count)) fail('total_count must be >= embedded event_count');
    const names = new Set(), spans = [];
    let bytes = 0;
    for (const ch of sample.channels) {
      if (!ch || typeof ch.pnn !== 'string' || !ch.pnn || names.has(ch.pnn)) fail('Missing/duplicate PnN in sample ' + sample.id);
      names.add(ch.pnn);
      if (ch.dtype !== 'f4' && ch.dtype !== 'f8') fail('Unsupported raw dtype: ' + ch.dtype);
      if (ch.length !== sample.event_count || !Number.isSafeInteger(ch.length) || !Number.isSafeInteger(ch.offset) || ch.offset < 0) fail('Invalid raw column length/offset for ' + ch.pnn);
      const end = ch.offset + ch.length * (ch.dtype === 'f4' ? 4 : 8);
      if (!Number.isSafeInteger(end)) fail('Raw byte range exceeds safe integer range');
      spans.push([ch.offset, end]); bytes = Math.max(bytes, end);
    }
    spans.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++) if (spans[i][0] < spans[i - 1][1]) fail('Overlapping raw columns');
    return bytes;
  }
  function drop(id) {
    const entry = cache.get(id);
    if (entry) { core.clearCache(entry.columns); if (overview) overview.clear(entry.columns); }
    cache.delete(id);
  }
  function trim(active) {
    let bytes = 0;
    for (const entry of cache.values()) bytes += entry.bytes;
    for (const [id, entry] of cache) {
      if (cache.size <= MAX_SAMPLES && bytes <= MAX_BYTES) break;
      if (id === active) continue;
      bytes -= entry.bytes; drop(id);
    }
  }
  async function inflate(encoded, expectedBytes) {
    if (typeof atob !== 'function' || typeof DecompressionStream !== 'function') fail('This browser needs atob and DecompressionStream(gzip) for offline reports');
    if (typeof encoded !== 'string') fail('Missing compressed event block');
    const binary = atob(encoded), compressed = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) compressed[i] = binary.charCodeAt(i);
    const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const output = new Uint8Array(expectedBytes);
    let offset = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (offset + chunk.value.byteLength > expectedBytes) fail('Inflated event bytes exceed metadata length');
        output.set(chunk.value, offset); offset += chunk.value.byteLength;
      }
    } catch (error) {
      try { await reader.cancel(); } catch (_) { /* Keep original decoding error. */ }
      throw error;
    } finally { reader.releaseLock(); }
    if (offset !== expectedBytes) fail('Inflated event byte count does not match metadata');
    return output;
  }
  async function decodeColumns(sample, encoded) {
    const expectedBytes = inspectDescriptor(sample);
    const bytes = await inflate(encoded, expectedBytes), data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const columns = sample.channels.map(ch => {
      const Type = ch.dtype === 'f4' ? Float32Array : Float64Array, width = Type.BYTES_PER_ELEMENT;
      if (LITTLE_ENDIAN) {
        // Blocks are little-endian: read the same IEEE bits through a typed view
        // (aligned) or an aligned copy, instead of one DataView call per value.
        const start = bytes.byteOffset + ch.offset;
        return start % width === 0 ? new Type(bytes.buffer, start, ch.length) : new Type(bytes.buffer.slice(start, start + ch.length * width));
      }
      const column = new Type(ch.length);
      for (let i = 0; i < ch.length; i++) column[i] = width === 4 ? data.getFloat32(ch.offset + i * 4, true) : data.getFloat64(ch.offset + i * 8, true);
      return column;
    });
    return {columns, bytes: expectedBytes + sample.event_count * sample.channels.length * 16};
  }
  // Validate every staged block and plan before changing either registry. A
  // repeated identical registration is idempotent; existing IDs never change.
  async function registerSources(message) {
    if (!initialized) fail('Worker has not been initialized');
    if (!Array.isArray(message.samples) || !message.samples.length || !message.blocks || typeof message.blocks !== 'object') fail('register-sources needs nonempty samples and blocks');
    const staged = new Map(), added = [];
    for (const sample of message.samples) {
      inspectDescriptor(sample);
      if (staged.has(sample.id)) fail('Duplicate registration ID: ' + sample.id);
      if (!own(message.blocks, sample.id) || typeof message.blocks[sample.id] !== 'string') fail('Missing event block for ' + sample.id);
      if (samples.has(sample.id) && (JSON.stringify(samples.get(sample.id)) !== JSON.stringify(sample) || blocks[sample.id] !== message.blocks[sample.id])) fail('Append-only source ID conflict: ' + sample.id);
      staged.set(sample.id, sample);
    }
    for (const [id, sample] of staged) {
      const decoded = await decodeColumns(sample, message.blocks[id]);
      try {
        const plan = message.plans && own(message.plans, id) ? message.plans[id] : {schema_version: 1, compensation: 'none', gates: []};
        const evaluated = core.evaluate(sample, decoded.columns, plan);
        if (Object.keys(evaluated.errors).length) fail('Import plan is incompatible for ' + id + ': ' + JSON.stringify(evaluated.errors));
        for (const label of [...Object.keys(plan.panel || {}), ...Object.keys(plan.transforms || {}), ...(plan.statistics || []).map(x => x.channel), ...(plan.plots || []).flatMap(x => [x.x, x.y].filter(Boolean))]) core.resolveChannel(sample, label, plan);
      } finally { core.clearCache(decoded.columns); }
    }
    for (const [id, sample] of staged) if (!samples.has(id)) {
      samples.set(id, sample); blocks[id] = message.blocks[id]; added.push(id);
    }
    return {registered: true, sample_ids: Array.from(staged.keys()), added_ids: added, sample_count: samples.size};
  }
  async function getSample(id, scan = false) {
    if (!initialized) fail('Worker has not been initialized');
    const sample = samples.get(id);
    if (!sample) fail('Unknown sampleId: ' + id);
    let entry = cache.get(id);
    if (entry) { cache.delete(id); cache.set(id, entry); return {sample, entry, retained: true}; }
    const expectedBytes = inspectDescriptor(sample);
    const used = () => Array.from(cache.values()).reduce((n, e) => n + e.bytes, 0);
    const fits = () => cache.size < MAX_SAMPLES && used() + expectedBytes * 3 <= MAX_BYTES;
    // A scan over a group (batch tiles, table rows) never evicts. It is cached
    // only when even the conservative decode-time charge fits; otherwise it is
    // computed transiently, so the cached sources keep hitting on every pass
    // instead of all missing in a cyclic LRU scan.
    const charge = expectedBytes + sample.event_count * sample.channels.length * 16;
    if (scan && !(cache.size < MAX_SAMPLES && used() + Math.max(charge, expectedBytes * 3) <= MAX_BYTES)) {
      return {sample, entry: await decodeColumns(sample, blocks[id]), retained: false};
    }
    // Make room before allocating the next full sample, rather than after peak use.
    for (const [oldId] of cache) {
      if (fits()) break;
      drop(oldId);
    }
    entry = await decodeColumns(sample, blocks[id]);
    cache.set(id, entry); trim(id);
    return {sample, entry, retained: true};
  }
  // Replace the conservative decode-time charge with what the core retains.
  function recharge(entry) {
    const actual = typeof core.retainedBytes === 'function' ? core.retainedBytes(entry.columns) : 0;
    if (actual > 0) entry.bytes = actual + (1 << 20);
  }
  function previewOptions(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.mode !== 'sampled') fail('Overview preview.mode must be sampled');
    const maxEvents = value.maxEvents === undefined ? 3000 : value.maxEvents;
    const seed = value.seed === undefined ? 42 : value.seed;
    if (!Number.isSafeInteger(maxEvents) || maxEvents < 1 || maxEvents > 20000) fail('Overview preview.maxEvents must be an integer from 1 to 20000');
    if (!Number.isSafeInteger(seed)) fail('Overview preview.seed must be a safe integer');
    return {mode: 'sampled', maxEvents, seed};
  }
  function previewSignature(value) {
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'number' && !Number.isFinite(value)) fail('Preview source metadata must contain finite JSON values');
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) return '[' + value.map(previewSignature).join(',') + ']';
    return '{' + Object.keys(value).filter(key => value[key] !== undefined).sort().map(key =>
      JSON.stringify(key) + ':' + previewSignature(value[key])).join(',') + '}';
  }
  function previewKey(sample, options) {
    // The source registry is immutable between init calls. Include the full
    // channel descriptors (order/dtype/offset too), SHA and both representations;
    // file/display names and the candidate plan never determine event identity.
    return previewSignature({version: 1, sourceId: sample.id,
      sha256: sample.source?.sha256 ?? null,
      representation: sample.representation ?? null,
      source_representation: sample.source?.representation ?? null,
      event_count: sample.event_count, total_count: sample.total_count ?? sample.event_count,
      channels: sample.channels, spillover: sample.spillover ?? null,
      sampling: 'seeded-reservoir-v1', maxEvents: options.maxEvents, seed: options.seed});
  }
  function previewIndices(count, cap, seed) {
    const indices = Array.from({length: Math.min(count, cap)}, (_, i) => i);
    let state = seed >>> 0;
    // Fixed mulberry32 reservoir over RAW indices, before compensation,
    // transforms or finite filtering. Never select each channel independently.
    for (let event = cap; event < count; event++) {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = Math.imul(state ^ state >>> 15, 1 | state);
      t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
      const at = Math.floor((((t ^ t >>> 14) >>> 0) / 4294967296) * (event + 1));
      if (at < cap) indices[at] = event;
    }
    return indices.sort((a, b) => a - b);
  }
  function dropPreview(key) {
    const value = previewSources.get(key);
    if (!value) return;
    core.clearCache(value.columns);
    if (previewOverview) previewOverview.clear(value.columns);
    previewSources.delete(key); previewBytes -= value.bytes;
  }
  async function getPreview(id, options) {
    if (!initialized) fail('Worker has not been initialized');
    const original = samples.get(id);
    if (!original) fail('Unknown sampleId: ' + id);
    const key = previewKey(original, options);
    let entry = previewSources.get(key);
    if (entry) {
      previewSources.delete(key); previewSources.set(key, entry);
      return {entry, hit: true, retained: true};
    }
    // Cold only: ordinary getSample can decode once or reuse an already loaded
    // full source. No full source/column is captured by the compact cache.
    const loaded = await getSample(id), eventIndices = previewIndices(original.event_count, options.maxEvents, options.seed);
    const count = eventIndices.length;
    let offset = 0;
    const channels = original.channels.map(ch => {
      const result = {...ch, offset, length: count};
      offset += count * (ch.dtype === 'f4' ? 4 : 8);
      return result;
    });
    const sample = {...original, event_count: count, channels,
      representation: {version: 1, scope: 'sampled', event_count: count,
        total_count: original.total_count ?? original.event_count,
        sampling: 'seeded-reservoir-v1', sampling_key: key}};
    // Charge raw buffers plus the core's maximum retained comp+transform
    // columns/root; overview's own bounded numeric/result caches are separate.
    const bytes = offset + count * channels.length * 16 + count * 11 +
      (key.length + JSON.stringify(sample).length) * 2 + channels.length * 128 + 1024;
    const retained = bytes <= MAX_PREVIEW_BYTES;
    if (retained) {
      for (const [oldKey] of previewSources) {
        if (previewSources.size < MAX_PREVIEW_SOURCES && previewBytes + bytes <= MAX_PREVIEW_BYTES) break;
        dropPreview(oldKey);
      }
    }
    const columns = channels.map((ch, c) => {
      const column = ch.dtype === 'f4' ? new Float32Array(count) : new Float64Array(count);
      for (let i = 0; i < count; i++) column[i] = loaded.entry.columns[c][eventIndices[i]];
      return column;
    });
    entry = {sample, columns, bytes, original, eventIndices, key};
    if (retained) { previewSources.set(key, entry); previewBytes += bytes; }
    return {entry, hit: false, retained};
  }
  async function sampledOverview(message) {
    let compact;
    try {
      const options = previewOptions(message.preview);
      if (!globalThis.FacsCompOverview) fail('FacsCompOverview helper is missing');
      if (!previewOverview) previewOverview = globalThis.FacsCompOverview.create(core, {
        maxNumericEntries: MAX_PREVIEW_SOURCES * 2, maxNumericEntriesPerSource: 2,
        maxNumericBytes: 32 * 1024 * 1024, maxResultBytes: 8 * 1024 * 1024});
      compact = await getPreview(message.sampleId, options);
      const {entry, hit} = compact;
      const result = previewOverview.compute(entry.sample, entry.columns, message);
      result.preview = {...options, selected_count: entry.eventIndices.length,
        embedded_count: entry.original.event_count,
        total_count: entry.original.total_count ?? entry.original.event_count,
        sampling: 'seeded-reservoir-v1', sampling_key: entry.key,
        eventIndices: entry.eventIndices.slice(), cache_hit: hit};
      return result;
    } catch (error) { fail('source ' + message.sampleId + ': ' + (error.message || String(error))); }
    finally {
      if (compact && !compact.retained) {
        core.clearCache(compact.entry.columns); previewOverview.clear(compact.entry.columns);
      }
    }
  }
  function initialize(message) {
    if (!core) fail('FacsCore engine is missing');
    if (!message.meta || !Array.isArray(message.meta.samples) || !message.blocks || typeof message.blocks !== 'object') fail('init needs meta.samples and blocks');
    const next = new Map();
    for (const sample of message.meta.samples) {
      inspectDescriptor(sample);
      if (next.has(sample.id)) fail('Duplicate sample id: ' + sample.id);
      if (!own(message.blocks, sample.id) || typeof message.blocks[sample.id] !== 'string') fail('Missing event block for ' + sample.id);
      next.set(sample.id, sample);
    }
    for (const [id] of cache) drop(id);
    for (const [key] of previewSources) dropPreview(key);
    if (overview) overview.clear();
    if (previewOverview) previewOverview.clear();
    samples.clear();
    for (const [id, sample] of next) samples.set(id, sample);
    blocks = Object.create(null);
    for (const [id] of samples) blocks[id] = message.blocks[id];
    initialized = true;
    return {initialized: true, sample_count: samples.size, sample_ids: Array.from(samples.keys())};
  }
  function embeddingInput(sample, columns, message) {
    const space = message.space === undefined ? 'transformed' : message.space;
    if (!['raw', 'comp', 'transformed'].includes(space)) fail('Unknown embedding space: ' + space);
    const requested = message.channels;
    if (!Array.isArray(requested) || !requested.length) fail('Embedding needs at least one actual PnN channel');
    const indices = requested.map(label => {
      const index = core.resolveChannel(sample, label, message.plan);
      if (sample.channels[index].pnn !== label) fail('Embedding channels must use exact actual PnN labels: ' + label);
      return index;
    });
    if (new Set(indices).size !== indices.length) fail('Duplicate embedding channels');
    const maxEvents = message.maxEvents === undefined ? 3000 : message.maxEvents;
    const seed = message.seed === undefined ? 42 : message.seed;
    if (!Number.isSafeInteger(maxEvents) || maxEvents < 3 || maxEvents > 20000) fail('Embedding maxEvents must be an integer from 3 to 20000');
    if (!Number.isSafeInteger(seed)) fail('Embedding seed must be a safe integer');
    if (message.allowSmallInput !== undefined && typeof message.allowSmallInput !== 'boolean') fail('Embedding allowSmallInput must be boolean');
    const gate = message.gate === undefined ? 'root' : message.gate;
    if (typeof gate !== 'string' || !gate) fail('Embedding needs a gate ID');
    // evaluate/columns reuse the engine cache; no second compensation or inverse.
    const evaluation = core.evaluate(sample, columns, message.plan, message);
    if (!own(evaluation.masks, gate)) fail('Unknown embedding gate: ' + gate);
    if (evaluation.masks[gate] === null) fail('Embedding gate ' + gate + ' failed: ' + evaluation.errors[gate]);
    const mask = evaluation.masks[gate], data = indices.map(index => evaluation.columns[space][index]);
    let selectedCount = 0, finiteCount = 0, state = seed >>> 0;
    const eventIndices = [];
    // Reservoir sampling covers every finite event in the embedded gate, not a
    // view/scatter subsample. mulberry32 is fixed here for reproducibility.
    const random = () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = Math.imul(state ^ state >>> 15, 1 | state);
      t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    for (let event = 0; event < sample.event_count; event++) {
      if (!mask[event]) continue;
      selectedCount++;
      if (!data.every(column => Number.isFinite(column[event]))) continue;
      finiteCount++;
      if (eventIndices.length < maxEvents) eventIndices.push(event);
      else {
        const at = Math.floor(random() * finiteCount);
        if (at < maxEvents) eventIndices[at] = event;
      }
    }
    if (finiteCount < 3 && message.allowSmallInput !== true) fail('Embedding needs at least 3 finite gate events; found ' + finiteCount + ' of ' + selectedCount);
    eventIndices.sort((a, b) => a - b);
    const values = eventIndices.map(event => data.map(column => column[event]));
    const plan = message.plan || {};
    return {values, eventIndices, provenance: {
      sampleId: sample.id, gate, channels: requested.slice(), space,
      total_count: sample.total_count === undefined ? sample.event_count : sample.total_count,
      embedded_count: values.length, selected_count: selectedCount,
      available_count: sample.event_count, report_embedded_count: sample.event_count, finite_count: finiteCount,
      embedding_count: values.length, excluded_nonfinite_count: selectedCount - finiteCount,
      max_events: maxEvents, seed, sampling: 'mulberry32-reservoir-sorted',
      sampling_seed_uint32: seed >>> 0, event_index_space: 'embedded-zero-based',
      compensation: plan.compensation === undefined ? 'none' : plan.compensation,
      data_state: plan.data_state === undefined ? 'uncompensated' : plan.data_state,
      plan: JSON.parse(JSON.stringify(plan)),
      ...(own(message, 'subset') ? {subset:{id:message.subset.id, revision:message.subset.revision ?? null,
        root_count:evaluation.counts[0].count, event_index_space:'embedded-zero-based'}} : {}),
      ...(message.allowSmallInput === true ? {allow_small_input:true} : {}),
      statistics_scope: 'embedded_events', biological_replicates: false,
      note: 'Exploratory event embedding; events are not independent biological replicates.'
    }};
  }
  function controlData(sample, columns, message) {
    if ((message.plan?.data_state ?? 'uncompensated') !== 'uncompensated') fail('control-data requires uncompensated acquisition data; already_compensated input is unsupported');
    if (!Array.isArray(message.channels) || !message.channels.length) fail('control-data needs exact PnN channels');
    const indices = message.channels.map(label => {
      const index = core.resolveChannel(sample, label, message.plan);
      if (sample.channels[index].pnn !== label) fail('control-data channels must be exact PnN: ' + label);
      return index;
    });
    if (new Set(indices).size !== indices.length) fail('Duplicate control-data channels');
    const gate = message.gate === undefined ? 'root' : message.gate;
    const evaluation = core.evaluate(sample, columns, message.plan);
    if (!own(evaluation.masks, gate) || evaluation.masks[gate] === null) fail('Invalid control-data gate: ' + gate + (evaluation.errors[gate] ? ': ' + evaluation.errors[gate] : ''));
    const limit = message.maxEvents;
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) fail('control-data maxEvents must be a positive integer when supplied');
    const mask = evaluation.masks[gate], eventIndices = [];
    let selectedEvents = 0, state = 42;
    const random = () => { state = (state + 0x6D2B79F5) >>> 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    for (let i = 0; i < mask.length; i++) if (mask[i]) {
      selectedEvents++;
      if (limit === undefined || eventIndices.length < limit) eventIndices.push(i);
      else { const at = Math.floor(random() * selectedEvents); if (at < limit) eventIndices[at] = i; }
    }
    eventIndices.sort((a, b) => a - b);
    const rows = eventIndices.map(event => indices.map(index => columns[index][event]));
    const representation = sample.representation || sample.source?.representation || {
      version: 1, preprocessing: 'flowkit-preprocess-v1',
      scope: sample.event_count === sample.total_count ? 'all' : 'sampled',
      event_count: sample.event_count, total_count: sample.total_count ?? sample.event_count,
      channels: sample.channels.map(ch => ch.pnn)
    };
    const sha256 = sample.source?.sha256 || null;
    return {rows, channels: message.channels.slice(), eventIndices, provenance: {
      sampleId: sample.id, space: 'raw', preprocessed: true, data_state: message.plan?.data_state ?? 'uncompensated',
      totalEvents: sample.total_count ?? sample.event_count, embeddedEvents: sample.event_count,
      selectedEvents, returnedEvents: rows.length, gate,
      sourceSignature: JSON.stringify({sha256, representation}), sha256, representation,
      acquisition: sample.acquisition || null, event_index_space: 'embedded-zero-based',
      sampling: limit === undefined ? 'all-selected-events' : 'mulberry32-reservoir-sorted',
      seed: limit === undefined ? null : 42, nonfinite_policy: 'retained',
      gate_plan: JSON.parse(JSON.stringify(message.plan || {}))
    }};
  }
  async function handle(message) {
    const started = time();
    if (!message || typeof message !== 'object') fail('Request must be an object');
    if (message.action === 'init') return initialize(message);
    if (message.action === 'register-sources') return registerSources(message);
    if (!['view', 'summary', 'validate', 'containment', 'embedding-input', 'control-data', 'compensation-overview'].includes(message.action)) fail('Unknown worker action: ' + message.action);
    // Route BEFORE getSample: warm previews never touch the two-source full LRU.
    // An absent preview preserves the exact historical request/response path.
    if (message.action === 'compensation-overview' && message.preview !== undefined) {
      const result = await sampledOverview(message);
      result.elapsed_ms = time() - started;
      return result;
    }
    let loaded;
    try { loaded = await getSample(message.sampleId, message.scan === true && (message.action === 'view' || message.action === 'summary')); }
    catch (error) {
      if (message.action === 'compensation-overview') fail('source ' + message.sampleId + ': ' + (error.message || String(error)));
      throw error;
    }
    const {sample, entry} = loaded;
    let result;
    if (message.action === 'view') {
      const preview = message.plotPreview, makeProduct = globalThis.FacsPlot?.makePreviewProduct;
      const compact = preview && makeProduct ? columns => makeProduct({
        ...columns, type:preview.type, xRange:preview.xRange, yRange:preview.yRange,
        dark:preview.dark, colormap:preview.colormap
      }) : undefined;
      result = core.view(sample, entry.columns, message.plan, message, compact);
    }
    else if (message.action === 'summary') result = core.summary(sample, entry.columns, message.plan, message.stats, message);
    else if (message.action === 'containment') result = core.containment(sample, entry.columns, message.plan, message);
    else if (message.action === 'embedding-input') result = embeddingInput(sample, entry.columns, message);
    else if (message.action === 'control-data') result = controlData(sample, entry.columns, message);
    else if (message.action === 'compensation-overview') {
      if (!globalThis.FacsCompOverview) fail('source ' + sample.id + ': FacsCompOverview helper is missing');
      if (!overview) overview = globalThis.FacsCompOverview.create(core);
      result = overview.compute(sample, entry.columns, message);
    } else {
      const evaluation = core.evaluate(sample, entry.columns, message.plan, message);
      result = {valid: Object.keys(evaluation.errors).length === 0, counts: evaluation.counts, errors: evaluation.errors};
    }
    result.elapsed_ms = time() - started;
    if (loaded.retained) recharge(entry);
    else { core.clearCache(entry.columns); if (overview) overview.clear(entry.columns); }
    trim(message.sampleId);
    return result;
  }
  self.onmessage = function (event) {
    const message = event.data;
    queue = queue.then(async function () {
      const requestId = message && message.requestId;
      try {
        const result = await handle(message), transfers = [];
        // view returns copies: transferring never detaches the cached columns/masks.
        if (message.action === 'view') {
          for (const key of ['x', 'y', 'mask', 'highlight']) if (result[key]?.buffer) transfers.push(result[key].buffer);
          for (const key of ['bins', 'highBins', 'ranks']) if (result.plotProduct?.[key]?.buffer) transfers.push(result.plotProduct[key].buffer);
        }
        if (message.action === 'compensation-overview') {
          for (const pair of result.pairs) for (const key of ['beforeBins', 'afterBins']) if (pair[key] && pair[key].buffer) transfers.push(pair[key].buffer);
        }
        self.postMessage({requestId, result}, transfers);
      } catch (error) { self.postMessage({requestId, error: error && error.message ? error.message : String(error)}); }
    });
  };
})();
