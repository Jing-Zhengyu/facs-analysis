/* Offline UMAP, one run per dedicated worker. Blob source order:
 * vendor/umap-js.min.js + '\n' + group-umap.js + '\n' + umap-worker.js.
 * v2 requests/results additionally carry {version:2,scope:'group',groupId,
 * sources,entries,eventSources}; provenance mirrors sources/entries and labels.
 * Joint identity pairs are validated before one shared zscore/kmeans/UMAP fit.
 * Vendor global: UMAP.UMAP; adapter global/CommonJS: FacsUmap.run(message, progress).
 * Request: {requestId,action:'run',values:number[][],eventIndices:number[],
 *   provenance,params:{nNeighbors:15,minDist:0.1,nEpochs:200,seed:42,standardize:true},
 *   clustering?:{k:10,seed:42,maxIterations:100,tolerance:1e-6}}.
 * Replies: {requestId,progress,epoch?,nEpochs?,phase,iteration?,maxIterations?}
 * then {requestId,result:{coordinates,eventIndices,provenance,clustering?,markerValues?}}
 * or {requestId,error}. Cluster jobs report preparing/standardizing/clustering/
 * graph/optimizing phases. k-means++ uses the same processed high-dimensional
 * marker rows as UMAP, never 2D coordinates. Cluster labels are zero-based;
 * display/CSV labels are one-based. Vendor version/license remain unchanged.
 * Cancel by terminating this worker and discard any stale requestId. This stops
 * graph construction as well as optimization, without blocking the UI thread.
 * Coordinates are exploratory; they are not biological gates or replicates.
 */
(function (root) {
  'use strict';
  const VERSION = '1.4.0', MAX_EVENTS = 20000;
  const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
  const fail = message => { throw new Error(message); };
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const defaulted = (params, name, value) => params[name] === undefined ? value : params[name];
  function mulberry32(seed) {
    let state = seed >>> 0;
    return function () {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = Math.imul(state ^ state >>> 15, 1 | state);
      t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function parameters(input, n) {
    if (input !== undefined && !object(input)) fail('UMAP params must be an object');
    const p = input || {}, upper = Math.min(100, n - 1);
    const result = {
      nNeighbors: defaulted(p, 'nNeighbors', Math.min(15, upper)),
      minDist: defaulted(p, 'minDist', 0.1),
      nEpochs: defaulted(p, 'nEpochs', 200),
      seed: defaulted(p, 'seed', 42),
      standardize: defaulted(p, 'standardize', true)
    };
    if (!Number.isInteger(result.nNeighbors) || result.nNeighbors < 2 || result.nNeighbors > upper) fail('UMAP nNeighbors must be an integer from 2 to ' + upper);
    if (typeof result.minDist !== 'number' || !Number.isFinite(result.minDist) || result.minDist < 0 || result.minDist > 1) fail('UMAP minDist must be a finite number from 0 to 1');
    if (!Number.isInteger(result.nEpochs) || result.nEpochs < 50 || result.nEpochs > 1000) fail('UMAP nEpochs must be an integer from 50 to 1000');
    if (!Number.isSafeInteger(result.seed)) fail('UMAP seed must be a safe integer');
    if (typeof result.standardize !== 'boolean') fail('UMAP standardize must be a boolean');
    return result;
  }
  function prepare(values, enabled) {
    const n = values.length, width = values[0].length;
    const mean = [], std = [], constant = [], scales = [], normalizedMeans = [], normalizedStds = [];
    for (let j = 0; j < width; j++) {
      let scale = 0, low = Infinity, high = -Infinity;
      for (const row of values) {
        const value = row[j];
        scale = Math.max(scale, Math.abs(value)); low = Math.min(low, value); high = Math.max(high, value);
      }
      let total = 0, correction = 0;
      for (const row of values) {
        const value = scale ? row[j] / scale : 0, next = total + value;
        correction += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
        total = next;
      }
      const center = Math.max(-1, Math.min(1, (total + correction) / n));
      let squared = 0;
      for (const row of values) {
        const delta = (scale ? row[j] / scale : 0) - center;
        squared += delta * delta;
      }
      const deviation = Math.sqrt(squared / n), isConstant = low === high;
      const mu = center * scale, sigma = isConstant ? 1 : deviation * scale;
      if (!Number.isFinite(mu) || !Number.isFinite(sigma) || !(sigma > 0) || (!isConstant && !(deviation > 0))) fail('UMAP column ' + j + ' exceeds finite standardization precision');
      if (isConstant) constant.push(j);
      mean.push(mu); std.push(sigma); scales.push(scale); normalizedMeans.push(center); normalizedStds.push(isConstant ? 1 : deviation);
    }
    if (constant.length === width) fail('UMAP needs at least one nonconstant channel; all selected columns are constant');
    const constantSet = new Set(constant);
    // Always make a row-deep copy: umap-js must never mutate the input matrix.
    const data = values.map(row => row.map((value, j) => enabled
      ? constantSet.has(j) ? 0 : (value / scales[j] - normalizedMeans[j]) / normalizedStds[j]
      : value));
    for (const row of data) if (!row.every(Number.isFinite)) fail('UMAP standardization produced a non-finite value');
    // Avoid overflowing Euclidean distances when standardization is disabled.
    let bound = 0;
    for (let j = 0; j < width; j++) {
      let low = Infinity, high = -Infinity;
      for (const row of data) { low = Math.min(low, row[j]); high = Math.max(high, row[j]); }
      bound += (high - low) * (high - low);
    }
    if (!Number.isFinite(bound)) fail('UMAP Euclidean distances exceed the numeric range; enable standardization or rescale channels');
    return {data, standardization: {
      enabled, method: enabled ? 'zscore' : 'none', ddof: 0, mean, std,
      constant_columns: constant, constant_column_policy: 'retained; zero after zscore; std=1',
      fit_scope: 'embedding_input_rows'
    }};
  }
  function clusterParameters(input, n, fallbackSeed = 42) {
    if (!object(input)) fail('k-means parameters must be an object');
    const result = {k:defaulted(input, 'k', 10), seed:defaulted(input, 'seed', fallbackSeed),
      maxIterations:defaulted(input, 'maxIterations', 100), tolerance:defaulted(input, 'tolerance', 1e-6)};
    if (!Number.isSafeInteger(result.k) || result.k < 1 || result.k > Math.min(100, n)) fail('k-means K must be an integer from 1 to ' + Math.min(100, n) + '; K is never reduced automatically');
    if (!Number.isSafeInteger(result.seed)) fail('k-means seed must be a safe integer');
    if (!Number.isSafeInteger(result.maxIterations) || result.maxIterations < 1 || result.maxIterations > 1000) fail('k-means maxIterations must be an integer from 1 to 1000');
    if (typeof result.tolerance !== 'number' || !Number.isFinite(result.tolerance) || result.tolerance < 0 || result.tolerance > 1) fail('k-means tolerance must be a finite number from 0 to 1');
    return result;
  }
  function squaredDistance(a, b) {
    let sum = 0;
    for (let j = 0; j < a.length; j++) sum += (a[j] - b[j]) ** 2;
    if (!Number.isFinite(sum)) fail('k-means distances exceed the numeric range; enable standardization or rescale channels');
    return sum;
  }
  // Lloyd k-means with one seeded k-means++ initialization, always on the exact
  // processed marker rows passed to UMAP. No 2D coordinates enter this function.
  function kmeans(values, input = {}, onProgress) {
    if (!Array.isArray(values) || !values.length || !Array.isArray(values[0]) || !values[0].length ||
        values.some(row => !Array.isArray(row) || row.length !== values[0].length || !row.every(v => typeof v === 'number' && Number.isFinite(v)))) fail('k-means needs rectangular finite marker rows');
    const n = values.length, width = values[0].length, params = clusterParameters(input, n);
    const distinct = new Set(values.map(row => JSON.stringify(row)));
    if (distinct.size < params.k) fail('k-means K=' + params.k + ' exceeds ' + distinct.size + ' distinct processed marker rows; choose a smaller K explicitly');
    const random = mulberry32(params.seed), initialIndices = [Math.floor(random() * n)], centers = [values[initialIndices[0]].slice()];
    const nearest = Array(n).fill(Infinity);
    for (let c = 1; c < params.k; c++) {
      let largest = 0;
      for (let i = 0; i < n; i++) { nearest[i] = Math.min(nearest[i], squaredDistance(values[i], centers[c - 1])); largest = Math.max(largest, nearest[i]); }
      if (!(largest > 0)) fail('k-means initialization lost distinct centers at finite precision');
      // Normalize weights before summing to avoid overflowing D-squared mass.
      const mass = nearest.reduce((sum, value) => sum + value / largest, 0);
      let target = random() * mass, chosen = -1;
      for (let i = 0; i < n; i++) {
        if (!(nearest[i] > 0)) continue;
        chosen = i; target -= nearest[i] / largest;
        if (target < 0) break;
      }
      initialIndices.push(chosen); centers.push(values[chosen].slice());
    }
    let assignments = Array(n).fill(-1), counts = [], iterations = 0, converged = false, emptyRepairs = 0;
    for (; iterations < params.maxIterations;) {
      let changed = false;
      const distances = [], next = [], sizes = Array(params.k).fill(0);
      for (let i = 0; i < n; i++) {
        let best = 0, distance = squaredDistance(values[i], centers[0]);
        for (let c = 1; c < params.k; c++) {
          const candidate = squaredDistance(values[i], centers[c]);
          if (candidate < distance) { distance = candidate; best = c; }
        }
        next.push(best); distances.push(distance); sizes[best]++;
      }
      for (let c = 0; c < params.k; c++) {
        if (sizes[c]) continue;
        let farthest = -1;
        for (let i = 0; i < n; i++) if (sizes[next[i]] > 1 && (farthest < 0 || distances[i] > distances[farthest])) farthest = i;
        if (farthest < 0) fail('k-means cannot repair an empty cluster without changing fixed K');
        sizes[next[farthest]]--; next[farthest] = c; sizes[c]++; distances[farthest] = 0; emptyRepairs++;
      }
      const means = Array.from({length:params.k}, () => Array(width).fill(0)), seen = Array(params.k).fill(0);
      for (let i = 0; i < n; i++) {
        const c = next[i], size = ++seen[c]; changed ||= assignments[i] !== c;
        // Weighted mean avoids an overflowing sum even for large finite rows.
        for (let j = 0; j < width; j++) means[c][j] = means[c][j] * ((size - 1) / size) + values[i][j] / size;
      }
      let shift = 0;
      for (let c = 0; c < params.k; c++) { shift = Math.max(shift, squaredDistance(means[c], centers[c])); centers[c] = means[c]; }
      assignments = next; counts = sizes; iterations++;
      if (typeof onProgress === 'function') onProgress({iteration:iterations, maxIterations:params.maxIterations});
      if (!changed || shift <= params.tolerance ** 2) { converged = true; break; }
    }
    let inertia = 0;
    for (let i = 0; i < n; i++) inertia += squaredDistance(values[i], centers[assignments[i]]);
    if (!Number.isFinite(inertia)) fail('k-means inertia exceeds the numeric range; enable standardization or rescale channels');
    // Stable numeric labels by lexicographic center order; no cell-type names.
    const order = centers.map((_, i) => i).sort((a, b) => {
      for (let j = 0; j < width; j++) if (centers[a][j] !== centers[b][j]) return centers[a][j] < centers[b][j] ? -1 : 1;
      return a - b;
    });
    const remap = []; order.forEach((old, i) => { remap[old] = i; });
    return {algorithm:'k-means', initialization:'k-means++', implementation:'facs-offline-lloyd-1',
      params, assignments:assignments.map(c => remap[c]), centers:order.map(c => centers[c]), counts:order.map(c => counts[c]),
      initial_center_row_indices:order.map(c => initialIndices[c]), iterations, converged, inertia, empty_cluster_repairs:emptyRepairs,
      input_space:'processed-high-dimensional-markers', metric:'squared-euclidean', n_features:width, n_rows:n,
      label_base:0, label_order:'lexicographic-center', n_initializations:1, random:'mulberry32', random_seed_uint32:params.seed >>> 0,
      interpretation:'Exploratory cluster numbers only; not validated biological cell types or independent replicates.'};
  }
  async function run(message, onProgress) {
    const started = now(), runStarted = new Date().toISOString();
    if (!object(message) || message.action !== 'run') fail('Unknown UMAP action; expected run');
    const values = message.values;
    if (!Array.isArray(values) || values.length < 3 || values.length > MAX_EVENTS) fail('UMAP needs 3 to 20000 finite event rows');
    if (!Array.isArray(values[0]) || !values[0].length) fail('UMAP values need at least one channel');
    const width = values[0].length;
    for (let i = 0; i < values.length; i++) {
      if (!Array.isArray(values[i]) || values[i].length !== width || !values[i].every(value => typeof value === 'number' && Number.isFinite(value))) fail('UMAP values must be rectangular and finite; invalid row ' + i);
    }
    const eventIndices = message.eventIndices;
    if (!Array.isArray(eventIndices) || eventIndices.length !== values.length) fail('UMAP eventIndices must match the event rows');
    const group = message.version === 2 || message.scope === 'group';
    const seen = new Set();
    for (let i = 0; i < eventIndices.length; i++) {
      const index = eventIndices[i], key = group ? JSON.stringify([message.eventSources?.[i],index]) : index;
      if (!Number.isSafeInteger(index) || index < 0 || seen.has(key)) fail('UMAP eventIndices must be unique nonnegative safe integers within each physical source identity pair');
      seen.add(key);
    }
    if (message.provenance !== undefined && !object(message.provenance)) fail('UMAP provenance must be an object');
    let provenance = message.provenance || {}, groupFields = {};
    if (group) {
      const facade = root.FacsGroupUmap || (typeof require === 'function' ? require('./group-umap.js') : null);
      if (!facade) fail('Offline FacsGroupUmap is missing; prepend group-umap.js before umap-worker.js');
      const validated = facade.validateRun({id:'worker-group-input',version:message.version,scope:message.scope,groupId:message.groupId,
        sourceId:provenance.sourceId,entryId:provenance.entryId,planSignature:provenance.planSignature,
        sources:message.sources,entries:message.entries,eventSources:message.eventSources,eventIndices,
        coordinates:values.map(() => [0,0]),markerValues:values,provenance});
      provenance = validated.provenance;
      groupFields = {version:2,scope:'group',groupId:validated.groupId,sources:validated.sources,entries:validated.entries,eventSources:validated.eventSources};
    } else if (message.eventSources !== undefined && (!Array.isArray(message.eventSources) || message.eventSources.length !== eventIndices.length ||
        message.eventSources.some(sourceId => sourceId !== (provenance.sourceId || provenance.sampleId)))) fail('Legacy UMAP eventSources must match its fixed physical source');
    if (provenance.channels !== undefined && (!Array.isArray(provenance.channels) || provenance.channels.length !== width)) fail('UMAP provenance channels must match the input columns');
    const params = parameters(message.params, values.length);
    if (!root.UMAP || typeof root.UMAP.UMAP !== 'function') fail('Offline umap-js 1.4.0 is missing; prepend vendor/umap-js.min.js to this Blob worker');
    const clustered = message.clustering !== undefined;
    const emit = update => { if (typeof onProgress === 'function') onProgress(update); };
    emit({progress:0, epoch:0, nEpochs:params.nEpochs, phase:clustered ? 'preparing' : 'initializing'});
    if (clustered) emit({progress:.02, epoch:0, nEpochs:params.nEpochs, phase:'standardizing'});
    const prepared = prepare(values, params.standardize);
    let clustering;
    if (clustered) {
      const clusterParams = clusterParameters(message.clustering, values.length, params.seed);
      emit({progress:.04, phase:'clustering', iteration:0, maxIterations:clusterParams.maxIterations});
      clustering = kmeans(prepared.data, clusterParams, update => emit({progress:.04 + .15 * update.iteration / update.maxIterations,
        phase:'clustering', ...update}));
      clustering.channels = (provenance.channels || []).slice();
      clustering.standardization = prepared.standardization;
      clustering.event_index_space = 'embedded-zero-based';
      clustering.event_identity = ['sourceId', 'embeddedEventIndex'];
    }
    const progress = (epoch, phase) => emit({progress:clustered ? .2 + .8 * epoch / params.nEpochs : epoch / params.nEpochs,
      epoch, nEpochs:params.nEpochs, phase});
    progress(0, clustered ? 'graph' : 'initializing');
    const model = new root.UMAP.UMAP({
      nComponents: 2, nNeighbors: params.nNeighbors, minDist: params.minDist,
      nEpochs: params.nEpochs, spread: 1, random: mulberry32(params.seed)
    });
    const coordinates = await model.fitAsync(prepared.data, epoch => {
      progress(epoch, 'optimizing');
      return true;
    });
    if (!Array.isArray(coordinates) || coordinates.length !== values.length || coordinates.some(row => !Array.isArray(row) || row.length !== 2 || !row.every(Number.isFinite))) fail('UMAP returned invalid or non-finite 2D coordinates');
    return {...groupFields,coordinates: coordinates.map(row => row.slice()), eventIndices: eventIndices.slice(),
      ...(clustering ? {clustering, markerValues:values.map(row => row.slice())} : {}),
      provenance: Object.assign({}, provenance, {
        algorithm: 'UMAP', implementation: 'umap-js', version: VERSION,
        params, standardization: prepared.standardization,
        ...(clustering ? {clustering:{algorithm:clustering.algorithm, initialization:clustering.initialization,
          implementation:clustering.implementation, params:clustering.params, input_space:clustering.input_space,
          converged:clustering.converged, iterations:clustering.iterations}, event_identity:['sourceId', 'embeddedEventIndex'],
          marker_values_space:provenance.space || 'input'} : {}),
        metric: 'euclidean', n_components: 2, initialization: 'umap-js-random',
        random: 'mulberry32', random_seed_uint32: params.seed >>> 0,
        embedding_count: values.length, run_started_utc: runStarted,
        elapsed_ms: now() - started,
        interpretation: 'Exploratory projection; events are not biological replicates. Coordinates do not define biological gates. JavaScript random initialization is not Python spectral initialization.'
      })};
  }
  const api = {run, kmeans, prepare, clusterParameters, version: VERSION};
  root.FacsUmap = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof self !== 'undefined' && typeof self.postMessage === 'function' &&
      typeof document === 'undefined' &&
      !(typeof process !== 'undefined' && process.versions && process.versions.node)) {
    let used = false;
    self.onmessage = async function (event) {
      const message = event.data, requestId = message && message.requestId;
      if (used) { self.postMessage({requestId, error: 'UMAP worker accepts one run; create a new worker for each run'}); return; }
      used = true;
      try {
        const result = await run(message, update => self.postMessage(Object.assign({requestId}, update)));
        self.postMessage({requestId, result});
      } catch (error) { self.postMessage({requestId, error: error && error.message ? error.message : String(error)}); }
    };
  }
})(globalThis);
