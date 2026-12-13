/* Offline advanced analysis. Browser: FacsAdvanced; CommonJS: require('./advanced.js').
 *
 * const advanced = FacsAdvanced.create({
 *   getState:()=>state, getSample:()=>sample(), getEntries:()=>allSamples(),
 *   getSources:()=>physicalSamples, getLaunchView:()=>ordinaryCurrentView(),
 *   jobHost:document.getElementById('analysis-job-host'),
 *   getGroupId:()=>activeGroupId, request:(action,payload)=>call(action,payload),
 *   createWorker:()=>newWorker(vendorSource + '\n' + groupUmapSource + '\n' + umapWorkerSource),
 *   getRuns:()=>state.embeddings || [],
 *   saveRun:run=>saveEmbeddingWithOneUndoAndPersist(run),
 *   notify, download, onRunsChanged, getGroups, onSelectionChanged,
 *   renderPlot // optional: (canvas, plotOptions, context); consumes pointColors/pointAlphas
 * });
 * document.getElementById('open-umap').onclick = () => advanced.openUmap();
 *
 * saveRun is synchronous and owns state.embeddings, undo and HTML persistence.
 * This module never edits state, plans, main plots, gates, or other entrypoints.
 * request('embedding-input', ...) uses PHYSICAL sampleId plus logical entryId,
 * groupId/sourceId and a private plan snapshot. createWorker supplies a NEW,
 * dedicated vendor+umap-worker Blob Worker per run; no CDN or main-thread fallback.
 * renderPlot receives the SAME options as FacsPlot.draw, plus
 * {run, isCurrent, width, height, dpr}; custom renderers draw a private canvas,
 * return optional {rect,toPixel} in CSS pixels for point hits, and honor pointAlphas.
 * Only the newest draw is copied to the interactive canvas; old draws are ignored.
 * openRun(id) views a saved/running attachment without changing app context.
 * attachments(groupId,sourceId,parentGate?) returns scoped display metadata;
 * onRunsChanged() is optional, getGroups() helps stale-plan checks across groups.
 * Runs survive close/context changes; only cancel()/destroy() terminate them.
 * Launch snapshots, marker values and high-dimensional clustering persist with
 * each run. selectClusters(ids,{additive}) uses zero-based saved IDs; additive
 * toggles membership. getSelection()/onSelectionChanged expose copied run identity,
 * eventIndices/count/total/percent and saved transformed channels/medians only.
 * clearSelection(), resetView(), exportSelection() never mutate saved runs.
 * An optional document option supports isolated DOM hosts/tests.
 */
(function (root) {
  'use strict';
  let serial = 0;
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  const errorText = error => error && error.message ? error.message : String(error);
  function fail(message) { throw new Error(message); }
  function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value); }
  // Explicitly turn typed numeric arrays into JSON arrays; reject silent NaN/null
  // conversion, cycles and unsafe keys rather than saving a damaged run/plan.
  function toPlain(value, stack = new Set()) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (ArrayBuffer.isView(value)) {
      if (typeof value.length !== 'number') fail('不支持 DataView；需要数值数组');
      return Array.from(value, item => toPlain(item, stack));
    }
    if (!Array.isArray(value) && !record(value)) fail('分析快照必须只包含有限数值和 JSON 数据');
    const proto = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && proto !== null && Object.getPrototypeOf(proto) !== null) fail('分析快照必须是普通对象');
    if (stack.has(value)) fail('分析快照不能包含循环引用');
    stack.add(value);
    const result = Array.isArray(value) ? [] : {};
    for (const key of Array.isArray(value) ? Array.from({length:value.length}, (_, i) => String(i)) : Object.keys(value)) {
      if (unsafe.has(key)) fail('分析快照包含不安全的字段');
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !own(descriptor, 'value')) fail('分析快照不能包含访问器或稀疏数组');
      if (descriptor.value === undefined && !Array.isArray(value)) continue;
      result[key] = toPlain(descriptor.value, stack);
    }
    stack.delete(value);
    return result;
  }
  function planSignature(plan) {
    const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
      : record(value) ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
      : JSON.stringify(value);
    return canonical(toPlain(plan));
  }
  function savedRepresentation(sample) {
    if (sample.representation || sample.source?.representation) return toPlain(sample.representation || sample.source.representation);
    const model = root.FacsEmbeddingGates || (typeof require === 'function' ? require('./embedding-gates.js') : null);
    return model?.representationOf ? toPlain(model.representationOf(sample)) : null;
  }
  function defaultChannels(sample) {
    return (sample.channels || []).filter(channel => typeof channel.pnn === 'string' &&
      !/^(?:FSC|SSC)/i.test(channel.pnn) && !/^Time(?:$|[-_\s])/i.test(channel.pnn)).map(channel => channel.pnn);
  }
  function number(value, label, lo, hi, integer = true) {
    if (typeof value === 'string' && !value.trim()) fail(label + '不能为空');
    if (typeof value !== 'number' && typeof value !== 'string') fail(label + '必须是数值');
    const n = Number(value);
    if (!Number.isFinite(n) || (integer && !Number.isSafeInteger(n)) || n < lo || n > hi) {
      fail(label + '必须为 ' + lo + ' 至 ' + hi + ' 的' + (integer ? '整数' : '有限数值'));
    }
    return n;
  }
  function validateParameters(input = {}, n) {
    const field = (key, fallback) => input[key] === undefined ? fallback : input[key];
    const params = {
      nNeighbors:number(field('nNeighbors', 15), 'n_neighbors', 2, 100),
      minDist:number(field('minDist', 0.1), 'min_dist', 0, 1, false),
      nEpochs:number(field('nEpochs', 200), 'n_epochs', 50, 1000),
      seed:number(field('seed', 42), 'seed', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
      standardize:field('standardize', true)
    };
    if (typeof params.standardize !== 'boolean') fail('standardize 必须为勾选状态');
    const maxEvents = number(field('maxEvents', 3000), '本次事件上限', 200, 20000);
    if (n !== undefined) {
      number(n, '有效事件数', 3, 20000);
      if (params.nNeighbors >= n) fail('本次只有 ' + n + ' 个有效事件；n_neighbors 必须 ≤ ' + (n - 1) + '，请明确调整后重试');
    }
    return {maxEvents, params};
  }
  const groupRun = run => run?.version === 2 || run?.scope === 'group';
  function groupApi() {
    const api = root.FacsGroupUmap || (typeof require === 'function' ? require('./group-umap.js') : null);
    if (!api) fail('离线 FacsGroupUmap 模块不可用；请先加载 group-umap.js');
    return api;
  }
  function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
    return value;
  }
  function displayLabels() {
    const api = root.FacsDisplayLabels || (typeof require === 'function' ? require('./display-labels.js') : null);
    if (!api) fail('离线 FacsDisplayLabels 模块不可用；请先加载 display-labels.js');
    return api;
  }
  function channelLabel(run, pnn) {
    const provenance = run.provenance || {}, label = provenance.channelLabels?.find(item => item.pnn === pnn);
    return displayLabels().channelLabel(label || pnn, provenance.plan, {space:provenance.space || 'transformed'});
  }
  function rowSources(run) {
    if (groupRun(run)) { groupApi().validateRun(run); return run.eventSources.slice(); }
    return Array(run.coordinates.length).fill(run.sourceId);
  }
  function matchingRuns(runs, groupId, sourceId) {
    return (Array.isArray(runs) ? runs : []).filter(run => record(run) && typeof run.id === 'string' && run.groupId === groupId &&
      (sourceId === undefined || (groupRun(run) ? Array.isArray(run.sources) && run.sources.some(source => source.id === sourceId) : run.sourceId === sourceId)));
  }
  function coordinatesOf(run) {
    const coordinates = toPlain(run.coordinates), indices = toPlain(run.eventIndices);
    if (groupRun(run)) {
      groupApi().validateRun(run);
      return {coordinates, eventIndices:indices, eventSources:toPlain(run.eventSources)};
    }
    if (!Array.isArray(coordinates) || coordinates.length < 3 || coordinates.length > 20000 ||
        coordinates.some(row => !Array.isArray(row) || row.length !== 2 || !row.every(v => typeof v === 'number' && Number.isFinite(v)))) fail('UMAP 返回的二维坐标无效');
    if (!Array.isArray(indices) || indices.length !== coordinates.length ||
        indices.some(index => !Number.isSafeInteger(index) || index < 0) || new Set(indices).size !== indices.length) fail('UMAP 事件索引与坐标不匹配');
    return {coordinates, eventIndices:indices};
  }
  function paddedRange(values) {
    let lo = Infinity, hi = -Infinity;
    for (const value of values) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
    const padding = (hi / 2 - lo / 2) * 0.12 || Math.max(1, Math.abs(lo) * 0.06);
    return [Number.isFinite(lo - padding) ? lo - padding : lo, Number.isFinite(hi + padding) ? hi + padding : hi];
  }
  const count = value => Number.isSafeInteger(value) && value >= 0 ? String(value) : '未知';
  function countText(provenance, n) {
    return '本次显示 ' + count(n) + ' / 报告内嵌 ' + count(provenance.report_embedded_count ?? provenance.available_count) +
      ' / 原始 ' + count(provenance.total_count) + ' 个事件';
  }
  function validateClusteringParameters(input = {}, n, seed = 42) {
    const p = {k:number(input.k ?? 10, '固定聚类数 K', 1, 100),
      seed:number(input.seed ?? seed, '聚类 seed', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
      maxIterations:number(input.maxIterations ?? 100, '聚类迭代上限', 1, 1000),
      tolerance:number(input.tolerance ?? 1e-6, '聚类收敛阈值', 0, 1, false)};
    if (n !== undefined && p.k > n) fail('固定 K=' + p.k + ' 超过本次 ' + n + ' 个有效事件；请明确调小 K');
    return p;
  }
  function clusteringOf(run, required = false) {
    const c = run.clustering, n = run.coordinates.length, width = run.provenance?.channels?.length;
    if (!c && !required) return null;
    if (!record(c) || c.algorithm !== 'k-means' || c.initialization !== 'k-means++' ||
        c.input_space !== 'processed-high-dimensional-markers') fail('高维 k-means++ 聚类结果缺失或空间无效');
    const projected = !!run.projection, params = validateClusteringParameters(c.params, projected ? run.projection.runRowCount : n);
    if (!Array.isArray(c.assignments) || c.assignments.length !== n ||
        c.assignments.some(v => !Number.isSafeInteger(v) || v < 0 || v >= params.k)) fail('聚类标签与本次事件不对齐');
    const counts = Array(params.k).fill(0); c.assignments.forEach(v => counts[v]++);
    if ((!projected && counts.some(v => !v)) || !Array.isArray(c.counts) || planSignature(counts) !== planSignature(c.counts) ||
        !Array.isArray(c.centers) || c.centers.length !== params.k || c.centers.some(row => !Array.isArray(row) ||
          row.length !== width || !row.every(Number.isFinite))) fail('聚类中心或计数与高维输入不匹配');
    return c;
  }
  const clusterPalette = ['#3274a1','#df8542','#389b83','#b85879','#8371b3','#9b8d37','#42a1b2','#bd7451','#7c9f50','#a16ca6'];
  function clusterColor(index) {
    if (index < clusterPalette.length) return clusterPalette[index];
    const h = (index * 137.508) % 360, s = .58, l = .45, a = s * Math.min(l, 1 - l);
    const f = k => { const t = (k + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(t - 3, 9 - t, 1)))).toString(16).padStart(2, '0'); };
    return '#' + f(0) + f(8) + f(4);
  }
  function continuousColor(t) {
    const stops = [[68,1,84],[59,82,139],[33,145,140],[94,201,98],[253,231,37]];
    const p = Math.max(0, Math.min(1, t)) * 4, index = Math.min(3, Math.floor(p)), f = p - index;
    return '#' + stops[index].map((v, j) => Math.round(v + f * (stops[index + 1][j] - v)).toString(16).padStart(2, '0')).join('');
  }
  function colorOptions(run, mode = 'cluster', channel) {
    const n = run.coordinates.length, channels = run.provenance?.channels || [];
    if (mode === 'cluster') {
      const c = clusteringOf(run);
      if (!c) return {pointColors:Array(n).fill('#397d88'), legend:[{label:'旧结果未保存聚类标签', color:'#397d88'}], colorNote:'此历史结果没有聚类；可重新运行以获得高维 k-means++。'};
      return {pointColors:c.assignments.map(clusterColor), legend:(run.plotOptions?.clusterCounts || c.counts).map((size, i) => ({label:'Cluster ' + (i + 1) + ' · ' + size + ' events', color:clusterColor(i)})),
        colorNote:'K=' + c.params.k + '，在所选处理后 marker 高维空间计算；编号不代表已验证细胞类型。'};
    }
    if (mode === 'marker') {
      const j = channels.indexOf(channel), rows = run.markerValues;
      if (j < 0 || !Array.isArray(rows) || rows.length !== n || rows.some(row => !Array.isArray(row) || row.length !== channels.length || !row.every(Number.isFinite))) fail('此结果没有保存所选通道的逐事件 marker 值；不可套用当前方案重新上色');
      const values = rows.map(row => row[j]); let lo = Infinity, hi = -Infinity;
      for (const v of values) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      const savedRange = run.plotOptions?.markerRanges?.[channel];
      if (savedRange) {
        if (!Array.isArray(savedRange) || savedRange.length !== 2 || !savedRange.every(Number.isFinite) || savedRange[0] > savedRange[1]) fail('保存的共同 marker 色阶无效');
        [lo, hi] = savedRange;
      }
      const label = channelLabel(run, channel), halfSpan = hi / 2 - lo / 2;
      return {pointColors:values.map(v => continuousColor(halfSpan ? (v / 2 - lo / 2) / halfSpan : .5)), markerRange:[lo,hi],
        legend:[{label:label + ' · min ' + Number(lo.toPrecision(6)), color:continuousColor(0)},
          {label:'max ' + Number(hi.toPrecision(6)), color:continuousColor(1)}],
        colorNote:label + ' 连续值 · 启动方案的 ' + (run.provenance?.space || 'transformed') + ' 空间（z-score 前）' + (lo === hi ? '；本次通道为常量，所有点同色。' : '。')};
    }
    if (!['sample', 'source', 'group'].includes(mode)) fail('未知 UMAP 上色方式');
    if (groupRun(run) && mode !== 'group') {
      const sources = rowSources(run), ids = run.plotOptions?.sourceIds || run.sources.map(source => source.id);
      const names = id => run.entries.filter(entry => entry.sourceId === id).map(entry => entry.name || entry.entryId).join(' / ') || run.sources.find(source => source.id === id)?.name || id;
      return {pointColors:sources.map(id => clusterColor(ids.indexOf(id))), legend:ids.map((id, i) => ({label:names(id) + ' · ' + id, color:clusterColor(i)})),
        colorNote:'按物理来源上色；共同 UMAP / marker 色阶，逻辑副本复用来源事件，不增加生物学重复。'};
    }
    const label = mode !== 'group' ? run.provenance?.sample_name || run.sourceId : run.provenance?.group_name || run.groupId;
    return {pointColors:Array(n).fill('#397d88'), legend:[{label:String(label || '未知'), color:'#397d88'}],
      colorNote:(groupRun(run) ? '本次共同运行只含一个分组。' : '本次只包含一个物理来源和一个分组；按' + (mode === 'sample' ? '样本' : '分组') + '上色只有一种颜色。') + '逻辑副本不是独立生物学重复。'};
  }
  function plotOptions(run, mode = 'cluster', channel, overrides = {}) {
    if (!record(overrides)) fail('UMAP plotOptions overrides 必须为对象');
    const projected = overrides.sourceId == null ? run : groupRun(run) ? groupApi().project(run, overrides.sourceId) : run.sourceId === overrides.sourceId ? run : fail('UMAP projection sourceId 不属于此运行');
    const data = coordinatesOf(projected), x = data.coordinates.map(row => row[0]), y = data.coordinates.map(row => row[1]);
    const ranges = projected.plotOptions || {}, options = {type:'dots', x, y, mask:Array(x.length).fill(1), xLabel:'UMAP1', yLabel:'UMAP2',
      xRange:ranges.xRange ? ranges.xRange.slice() : paddedRange(x), yRange:ranges.yRange ? ranges.yRange.slice() : paddedRange(y), color:'#397d88', title:run.label || 'UMAP',
      subtitle:countText(run.provenance || {}, ranges.runCount ?? x.length), highlight:null, dark:false, ...colorOptions(projected, mode, channel)};
    for (const key of ['compact','title','subtitle','preview','dark','xRange','yRange']) if (own(overrides,key)) options[key] = toPlain(overrides[key]);
    return options;
  }
  // Shared UMAP renderer. It draws FacsPlot axes once, then uses saved run-row
  // colors/alphas for the exact visible mask. It never treats UMAP as plan PnN.
  function drawPlot(canvas, options, context = {}) {
    if (!root.FacsPlot || typeof root.FacsPlot.draw !== 'function') fail('离线 FacsPlot 绘图模块不可用；仍可导出 CSV / JSON');
    const width = context.width || canvas.width || 720, height = context.height || canvas.height || 540;
    const dpr = Number.isFinite(context.dpr) && context.dpr > 0 ? context.dpr : 1;
    canvas.width = Math.max(1, Math.round(width * dpr)); canvas.height = Math.max(1, Math.round(height * dpr));
    const ctx = canvas.getContext('2d'); ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
    const plot = root.FacsPlot;
    // Older hosts may expose only an axes renderer; saved events are drawn by
    // the shared renderer whenever the complete plotting module is available.
    if (typeof plot.drawSavedScatter !== 'function') return plot.draw(ctx, width, height, {...options, mask:Array(options.x.length).fill(0)});
    return plot.drawSavedScatter(ctx, width, height, {compact:plot.isCompact(width, height), ...options});
  }
  function markerRows(run) {
    const rows = run.markerValues, channels = run.provenance?.channels || [];
    return Array.isArray(rows) && rows.length === run.coordinates.length && channels.length &&
      rows.every(row => Array.isArray(row) && row.length === channels.length && row.every(Number.isFinite)) ? rows : null;
  }
  function clusterIds(run, ids) {
    const c = clusteringOf(run);
    if (!c) return [];
    if (!Array.isArray(ids) || ids.some(id => !Number.isSafeInteger(id) || id < 0 || id >= c.params.k)) fail('所选 cluster 编号无效');
    return [...new Set(ids)].sort((a, b) => a - b);
  }
  function selectionOf(run, ids = []) {
    coordinatesOf(run);
    const selected = clusterIds(run, ids), wanted = new Set(selected), c = clusteringOf(run);
    const indices = c ? c.assignments.flatMap((id, i) => wanted.has(id) ? [i] : []) : [];
    const channels = (run.provenance?.channels || []).slice(), rows = markerRows(run), n = run.coordinates.length;
    const medians = channels.map((_, j) => {
      if (!rows || !indices.length) return null;
      const values = indices.map(i => rows[i][j]).sort((a, b) => a - b), mid = Math.floor(values.length / 2);
      return values.length % 2 ? values[mid] : values[mid - 1] / 2 + values[mid] / 2;
    });
    const sources = rowSources(run);
    return {runId:run.id, sourceId:run.sourceId, groupId:run.groupId, clusterIds:selected,
      eventSources:indices.map(i => sources[i]), identities:indices.map(i => ({sourceId:sources[i], embeddedEventIndex:run.eventIndices[i]})),
      channelLabels:channels.map(pnn => ({pnn,pns:run.provenance?.channelLabels?.find(item => item.pnn === pnn)?.pns || ''})),
      ...(groupRun(run) ? {version:2,scope:'group',sources:toPlain(run.sources),entries:toPlain(run.entries)} : {}),
      eventIndices:indices.map(i => run.eventIndices[i]), count:indices.length, total:n, percent:n ? indices.length / n * 100 : null, channels, medians};
  }
  function toCsv(run, selectedClusters) {
    const data = coordinatesOf(run), c = clusteringOf(run), channels = run.provenance?.channels || [], markers = markerRows(run);
    const wanted = selectedClusters === undefined ? null : new Set(clusterIds(run, selectedClusters));
    const quote = value => { const text = String(value ?? ''); return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text; };
    const sources = rowSources(run);
    const header = ['source_id','event_index','UMAP1','UMAP2', ...(c ? ['cluster'] : []), ...(markers ? channels.map(ch => channelLabel(run,ch) + ' [transformed]') : [])];
    const rows = data.coordinates.flatMap((row, i) => wanted && (!c || !wanted.has(c.assignments[i])) ? [] : [[sources[i], data.eventIndices[i], row[0], row[1],
      ...(c ? [c.assignments[i] + 1] : []), ...(markers ? markers[i] : [])].map(quote).join(',')]);
    return header.map(quote).join(',') + '\r\n' + (rows.length ? rows.join('\r\n') + '\r\n' : '');
  }

  function validateGroupSources(sources, channels, plan) {
    if (!Array.isArray(sources) || !sources.length) fail('当前组没有物理来源');
    if (!Array.isArray(channels) || !channels.length || new Set(channels).size !== channels.length) fail('请至少选择一个唯一实际 PnN marker 通道');
    const warnings = [], known = value => value !== undefined && value !== null && value !== '';
    const compare = (get, label) => {
      const observed = sources.map(source => ({id:source.id,value:get(source)})), values = observed.filter(item => known(item.value));
      if (new Set(values.map(item => planSignature(item.value))).size > 1) fail('共同 UMAP 来源不兼容：' + label + ' [' + values.map(item => item.id + ': ' + JSON.stringify(item.value)).join('；') + ']');
      if (values.length !== observed.length) warnings.push(label + ' 缺失（' + observed.filter(item => !known(item.value)).map(item => item.id).join(', ') + '）；未验证一致性');
    };
    const lookup = (source, pnn) => {
      const rows = (source.channels || []).filter(channel => channel.pnn === pnn);
      if (rows.length !== 1) fail('来源 ' + source.id + ' 缺少或重复实际 PnN：' + pnn + '；不会静默丢弃来源');
      const acquisitions = (source.acquisition?.channels || []).filter(channel => channel.pnn === pnn);
      if (acquisitions.length > 1) fail('来源 ' + source.id + ' 的采集通道重复：' + pnn);
      if (known(rows[0].pns) && known(acquisitions[0]?.pns) && rows[0].pns !== acquisitions[0].pns) fail('来源 ' + source.id + ' 通道 PnS 与采集标签冲突：' + pnn);
      return {...rows[0],...acquisitions[0],pns:rows[0].pns ?? acquisitions[0]?.pns};
    };
    const state = plan.data_state ?? 'uncompensated', compensation = plan.compensation ?? 'none';
    if (!['uncompensated','already_compensated'].includes(state) || state === 'already_compensated' && compensation !== 'none') fail('data_state 或补偿设置无效，拒绝二次补偿');
    for (const source of sources) {
      if (source.data_state != null && source.data_state !== state) fail('来源 ' + source.id + ' data_state 与共同方案不一致');
      if (!Number.isSafeInteger(source.event_count) || source.event_count < 0 || !Number.isSafeInteger(source.total_count) || source.total_count < source.event_count) fail('来源 ' + source.id + ' 的事件计数无效');
      if (!/^[a-f\d]{64}$/i.test(source.source?.sha256 || source.sha256 || '')) warnings.push('来源 ' + source.id + ' 未保存有效 SHA256；身份来源未完全验证');
    }
    const detectors = compensation === 'embedded' ? [...new Set(sources.flatMap(source => source.spillover?.detectors || []))] : record(compensation) ? compensation.detectors || [] : [];
    const comparedChannels = [...new Set([...channels,...detectors])];
    for (const pnn of comparedChannels) {
      for (const source of sources) lookup(source,pnn);
      compare(source => lookup(source,pnn).pns, pnn + ' PnS');
      for (const [field,alias] of [['pnr','range'],['png','gain'],['pne','pne'],['pnv','voltage']]) compare(source => {
        const channel = lookup(source,pnn), value = channel[field] ?? channel[alias];
        return typeof value === 'string' && value.trim() && Number.isFinite(Number(value)) ? Number(value) : value;
      },pnn + ' ' + field);
    }
    compare(source => source.acquisition?.cytometer ?? source.acquisition?.instrument ?? source.cytometer ?? source.instrument ?? source.machine, '仪器标识');
    const resolved = sources.map(source => {
      const spec = compensation === 'embedded' ? source.spillover : compensation;
      if (spec === 'none') return 'none';
      if (!record(spec) || !Array.isArray(spec.detectors) || !spec.detectors.length || new Set(spec.detectors).size !== spec.detectors.length ||
          !Array.isArray(spec.matrix) || spec.matrix.length !== spec.detectors.length || spec.matrix.some(row => !Array.isArray(row) || row.length !== spec.detectors.length || !row.every(Number.isFinite))) fail('来源 ' + source.id + ' 的补偿矩阵无效或缺失');
      for (const detector of spec.detectors) lookup(source,detector);
      const order = spec.detectors.slice().sort(), at = order.map(id => spec.detectors.indexOf(id));
      return {detectors:order,matrix:at.map(i => at.map(j => spec.matrix[i][j]))};
    });
    if (new Set(resolved.map(value => planSignature(value))).size > 1) fail('共同 UMAP 各来源的实际补偿矩阵不一致；请先明确统一补偿');
    return {status:warnings.length ? 'unverified' : 'compatible', warnings,
      compensation:toPlain(resolved[0]),data_state:state,channels:channels.slice()};
  }

  function create(opts) {
    if (!opts) fail('FacsAdvanced.create 需要 callbacks');
    for (const key of ['getState', 'getSample', 'getEntries', 'getGroupId', 'request', 'saveRun']) {
      if (typeof opts[key] !== 'function') fail('FacsAdvanced 缺少 ' + key + ' callback');
    }
    const doc = opts.document || root.document;
    if (!doc || !doc.body || typeof doc.createElement !== 'function') fail('FacsAdvanced 需要 DOM document');
    const clock = doc.defaultView || root, token = ++serial, listeners = [];
    const runs = () => typeof opts.getRuns === 'function' ? opts.getRuns() : opts.getState().embeddings || [];
    const groups = () => typeof opts.getGroups === 'function' ? opts.getGroups() : opts.getState()?.workspace?.groups || [];
    let ui, destroyed = false, active = null, generation = 0, paintGeneration = 0, watch = null;
    let context = null, pinned = null, selectedRun = null, returnFocus = null, lastJob = null;
    let selection = [], viewport = null, mapping = null, plotSize = null, pointer = null, resizeObserver = null, dialogHelper = null;
    let plotListeners = [], legendListeners = [], jobHold = null, jobFade = null, jobTimerGeneration = 0;
    const notify = text => { if (!destroyed && typeof opts.notify === 'function') opts.notify(String(text)); };
    function changed() {
      if (!destroyed && typeof opts.onRunsChanged === 'function') {
        try { opts.onRunsChanged(); } catch (error) { notify('分析附件刷新失败：' + errorText(error)); }
      }
    }
    function listen(node, type, fn, bucket = listeners, options) {
      node.addEventListener(type, fn, options); bucket.push(() => node.removeEventListener(type, fn, options));
    }
    function unlisten(bucket) { for (const remove of bucket.splice(0)) remove(); }
    function cancelJobTimers() {
      jobTimerGeneration++;
      if (jobHold !== null) clock.clearTimeout(jobHold);
      if (jobFade !== null) clock.clearTimeout(jobFade);
      jobHold = jobFade = null;
      if (ui) {
        ui.jobBar.className = 'umap-job-bar';
        if (ui.jobBar.style) { ui.jobBar.style.opacity = ''; ui.jobBar.style.transition = ''; }
      }
    }
    function scheduleJobHide(job) {
      cancelJobTimers();
      const epoch = jobTimerGeneration;
      const current = () => !destroyed && !active && lastJob === job && epoch === jobTimerGeneration;
      jobHold = clock.setTimeout(() => {
        jobHold = null; if (!current()) return;
        if (typeof clock.matchMedia === 'function' && clock.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          ui.jobBar.hidden = true; return;
        }
        ui.jobBar.className = 'umap-job-bar is-fading';
        if (ui.jobBar.style) { ui.jobBar.style.transition = 'opacity 800ms ease'; ui.jobBar.style.opacity = '0'; }
        jobFade = clock.setTimeout(() => { jobFade = null; if (current()) ui.jobBar.hidden = true; }, 800);
      }, 2000);
    }
    function element(tag, id, className, text) {
      const node = doc.createElement(tag);
      if (id) node.id = id;
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }
    function button(id, text, type = 'button') {
      const node = element('button', id, '', text); node.type = type; return node;
    }
    function field(label, node, parent) {
      const holder = element('label', null, '', label); holder.append(node); parent.append(holder); return node;
    }
    function input(id, value, min, max, step = 1) {
      const node = element('input', id); node.type = 'number'; node.value = String(value);
      node.min = String(min); node.max = String(max); node.step = String(step); node.required = true;
      return node;
    }
    function option(parent, value, text) {
      const node = element('option', null, '', text); node.value = value; parent.append(node);
    }
    function formError(text) { if (ui) ui.error.textContent = text || ''; }
    function workerMissing() { return '当前浏览器需 Worker 才能运行离线 UMAP；请使用支持 Worker 的浏览器打开报告（不使用 CDN，不上传数据）'; }
    function build() {
      if (ui) return;
      if (doc.getElementById('umap-dialog')) fail('UMAP 对话框已由另一个控制器占用');
      const jobHost = opts.jobHost || doc.getElementById('analysis-job-host');
      if (!jobHost || typeof jobHost.append !== 'function' || !doc.body.contains(jobHost) || jobHost === doc.body) fail('UMAP 需要 mounted opts.jobHost（#analysis-job-host）任务容器');
      const dialog = element('dialog', 'umap-dialog', 'umap-dialog');
      dialog.setAttribute('aria-labelledby', 'umap-title'); dialog.setAttribute('aria-describedby', 'umap-note');
      const header = element('div', null, 'dialog-heading'), title = element('h2', 'umap-title', '', 'UMAP 降维与探索聚类');
      const closeButton = button('umap-close', '关闭'); closeButton.setAttribute('aria-label', '关闭 UMAP 对话框，运行中的任务继续');
      header.append(title, closeButton);
      const note = element('p', 'umap-note', 'analysis-note', 'UMAP 与高维 k-means++ 仅供探索，不自动命名细胞类型或建门；事件不是生物学重复。计算在本机离线完成。关闭窗口或切换样本不取消任务；请使用取消运行按钮或顶部任务条的取消按钮。');
      const form = element('form', 'umap-form'); form.noValidate = true;
      const fields = element('div', null, 'umap-fields'), sample = element('output', 'umap-sample');
      field('新运行的当前组全部样本', sample, fields);
      const gate = field('父门', element('select', 'umap-gate'), fields);
      const channels = element('fieldset'), legend = element('legend', null, '', '输入 marker 通道 · 实际 PnN');
      const channelList = element('div', 'umap-channels', 'umap-channel-list'); channels.append(legend, channelList);
      const maxEvents = field('全组总事件上限（200–20000）', input('umap-max-events', 3000, 200, 20000), fields);
      const k = field('固定聚类数 K（高维 k-means++）', input('umap-clusters', 10, 1, 100), fields);
      const parameters = element('details', null, 'umap-parameters');
      parameters.append(element('summary', null, '', '运行参数'));
      const parameterFields = element('div', null, 'umap-fields');
      const neighbors = field('n_neighbors（2–100，且小于有效事件数）', input('umap-neighbors', 15, 2, 100), parameterFields);
      const minDist = field('min_dist（0–1）', input('umap-min-dist', 0.1, 0, 1, 0.01), parameterFields);
      const epochs = field('n_epochs（50–1000）', input('umap-epochs', 200, 50, 1000), parameterFields);
      const seed = field('随机种子 seed（UMAP 与聚类分别初始化）', input('umap-seed', 42, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER), parameterFields);
      const standardize = element('input', 'umap-standardize'); standardize.type = 'checkbox'; standardize.checked = true;
      field('逐通道标准化（z-score）', standardize, parameterFields); parameters.append(parameterFields);
      const spaceNote = element('p', null, 'analysis-note', '使用启动方案的 transformed 空间及同一批有限值抽样。UMAP 与聚类共用处理后高维 marker rows；聚类不使用二维 UMAP 坐标。z-score 仅拟合本次抽样。固定 K 不会静默缩小；重复或事件不足时请明确调整。');
      const error = element('p', 'umap-form-error', 'form-error'); error.setAttribute('role', 'alert');
      form.setAttribute('aria-describedby', 'umap-form-error');
      const progressArea = element('div', 'umap-progress-area', 'umap-progress'); progressArea.hidden = true;
      progressArea.setAttribute('tabindex', '-1'); progressArea.setAttribute('aria-busy', 'false');
      const progress = element('progress', 'umap-progress'); progress.max = 1; progress.value = 0;
      progress.setAttribute('aria-label', 'UMAP 与高维聚类运行进度');
      const status = element('p', 'umap-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
      const backgroundNote = element('p', 'umap-background-note', 'umap-background-note analysis-note', '可以关闭此窗口，计算将在后台继续。'); backgroundNote.hidden = true;
      const counts = element('p', 'umap-counts', 'analysis-note'); progressArea.append(progress, status, backgroundNote, counts);
      const actions = element('div', null, 'dialog-actions');
      const run = button('umap-run', '运行 UMAP + 聚类', 'submit'), cancelButton = button('umap-cancel', '取消运行');
      run.className = 'primary'; cancelButton.disabled = true; actions.append(cancelButton, run);
      form.append(fields, channels, parameters, spaceNote, error, progressArea, actions);
      const result = element('section', 'umap-result', 'umap-result'); result.setAttribute('aria-label', '已保存的 UMAP 分析附件');
      const runSelect = field('已有分析附件', element('select', 'umap-runs'), result);
      const outdated = element('span', 'umap-outdated', 'umap-outdated', '方案已变化 · 历史结果'); outdated.hidden = true;
      outdated.setAttribute('role', 'status');
      const resultNote = element('p', 'umap-result-note', 'analysis-note'), resultParameters = element('p', 'umap-result-parameters', 'umap-parameters');
      const colorControls = element('div', null, 'umap-color-controls');
      const colorBy = field('上色', element('select', 'umap-color-by'), colorControls);
      for (const [value, label] of [['cluster','Cluster · 高维聚类'],['marker','通道连续值'],['sample','样本'],['group','分组']]) option(colorBy, value, label);
      colorBy.value = 'cluster';
      const colorMarker = field('通道（启动方案 transformed 值）', element('select', 'umap-color-marker'), colorControls);
      const colorNote = element('p', 'umap-color-note', 'analysis-note'), colorLegend = element('div', 'umap-color-legend', 'umap-color-legend');
      const clusterLegend = element('div', 'umap-cluster-legend', 'umap-cluster-legend');
      clusterLegend.setAttribute('role', 'group'); clusterLegend.setAttribute('aria-label', '选择整个 cluster；Ctrl 或 Command 可多选');
      const toolbar = element('div', null, 'umap-plot-toolbar'); toolbar.setAttribute('role', 'group'); toolbar.setAttribute('aria-label', 'UMAP 视图缩放');
      const zoomIn = button('umap-zoom-in', '放大'), zoomOut = button('umap-zoom-out', '缩小'), reset = button('umap-reset-view', '重置视图');
      toolbar.append(zoomIn, zoomOut, reset);
      const interactionNote = element('p', 'umap-interaction-note', 'analysis-note', '点击点或图例选择整个 cluster；Ctrl / Command 点击可多选。点击空白清除；拖动平移，滚轮缩放。图例支持方向键及 Enter / 空格，Escape 清除。');
      const canvasHost = element('div', 'umap-canvas-host', 'umap-canvas-host');
      const selectionBox = element('section', 'umap-selection', 'umap-selection'); selectionBox.setAttribute('aria-label', '所选探索 cluster 统计');
      const selectionSummary = element('p', 'umap-selection-summary'); selectionSummary.setAttribute('role', 'status'); selectionSummary.setAttribute('aria-live', 'polite');
      const selectionMedians = element('table', 'umap-selection-medians', 'umap-marker-medians');
      const selectionActions = element('div', null, 'dialog-actions'), clearSelectionButton = button('umap-clear-selection', '清除选择'), selectedCsv = button('umap-selected-csv', '导出所选事件 CSV');
      selectedCsv.disabled = clearSelectionButton.disabled = true; selectionActions.append(clearSelectionButton, selectedCsv);
      selectionBox.append(selectionSummary, selectionMedians, selectionActions);
      const exportActions = element('div', null, 'dialog-actions');
      const csv = button('umap-csv', '导出 CSV'), json = button('umap-json', '导出 JSON'), png = button('umap-png', '导出 PNG');
      csv.disabled = json.disabled = png.disabled = true; exportActions.append(csv, json, png);
      result.append(outdated, resultNote, resultParameters, colorControls, colorNote, colorLegend, clusterLegend, toolbar, interactionNote, canvasHost, selectionBox, exportActions);
      dialog.append(header, note, form, result); doc.body.append(dialog);
      const jobBar = element('section', 'umap-job-bar', 'umap-job-bar'); jobBar.hidden = true;
      jobBar.setAttribute('aria-label', '持续运行的 UMAP 分析任务');
      const jobSummary = element('div', null, 'umap-job-summary'), jobLabel = element('strong', 'umap-job-label');
      const jobStatus = element('span', 'umap-job-phase', 'umap-job-phase'); jobStatus.setAttribute('role', 'status'); jobStatus.setAttribute('aria-live', 'polite');
      const jobProgress = element('progress', 'umap-job-progress'); jobProgress.max = 1; jobProgress.value = 0;
      jobProgress.setAttribute('aria-label', '后台 UMAP 分析进度');
      jobSummary.append(jobLabel, jobStatus, jobProgress);
      const jobActions = element('div', null, 'umap-job-actions');
      const jobView = button('umap-job-view', '查看'), jobCancel = button('umap-job-cancel', '取消'), jobDismiss = button('umap-job-dismiss', '收起');
      jobDismiss.hidden = true; jobActions.append(jobView, jobCancel, jobDismiss); jobBar.append(jobSummary, jobActions);
      if (typeof jobHost.prepend === 'function') jobHost.prepend(jobBar);
      else if (typeof jobHost.insertBefore === 'function') jobHost.insertBefore(jobBar,jobHost.firstChild || null);
      else if (!jobHost.children.length) jobHost.append(jobBar);
      else fail('UMAP jobHost 必须支持顶部插入');
      ui = {dialog, header, form, sample, gate, channelList, channelChecks:[], maxEvents, k, neighbors, minDist, epochs, seed,
        standardize, error, progressArea, progress, status, backgroundNote, counts, run, cancelButton, runSelect, outdated,
        result, resultNote, resultParameters, colorBy, colorMarker, colorNote, colorLegend, clusterLegend, canvasHost, csv, json, png, canvas:null,
        zoomIn, zoomOut, reset, selectionSummary, selectionMedians, selectedCsv, clearSelectionButton,
        jobBar, jobLabel, jobStatus, jobProgress, jobView, jobCancel, jobDismiss};
      if (root.FacsDialogs && typeof root.FacsDialogs.enhance === 'function') dialogHelper = root.FacsDialogs.enhance(dialog, {onDismiss:close, header});
      listen(closeButton, 'click', close);
      listen(cancelButton, 'click', () => cancel()); listen(jobCancel, 'click', () => cancel());
      listen(jobView, 'click', () => { if (lastJob) openRun(lastJob.id); });
      listen(jobDismiss, 'click', () => { if (!active) { cancelJobTimers(); jobBar.hidden = true; } });
      if (!dialogHelper) listen(dialog, 'cancel', event => { event.preventDefault(); close(); });
      listen(dialog, 'close', () => { if (!dialog.open) closed(); });
      listen(form, 'submit', event => { event.preventDefault(); return start(); });
      listen(runSelect, 'change', () => {
        if (pinned) { const chosen = (runs() || []).find(run => run.id === runSelect.value); if (chosen) pinned = chosen; }
        showRun(runSelect.value);
      });
      listen(colorBy, 'change', paintRun); listen(colorMarker, 'change', paintRun);
      listen(csv, 'click', () => exportRun('csv')); listen(json, 'click', () => exportRun('json')); listen(png, 'click', () => exportRun('png'));
      listen(selectedCsv, 'click', exportSelection); listen(clearSelectionButton, 'click', clearSelection);
      listen(zoomIn, 'click', () => zoomView(.8)); listen(zoomOut, 'click', () => zoomView(1.25)); listen(reset, 'click', resetView);
      if (typeof clock.addEventListener === 'function') listen(clock, 'resize', () => { if (ui.dialog.open && selectedRun) drawRun(); });
      updateSelection(false);
    }
    function capture() {
      const state = opts.getState(), sample = opts.getSample(), groupId = opts.getGroupId();
      if (!state || !record(state.plan) || !sample || typeof sample.id !== 'string' || !sample.id || typeof groupId !== 'string' || !groupId) fail('当前样本、分组或方案不可用');
      const entries = opts.getEntries(), sourceId = sample.sourceId || sample.id;
      const entry = Array.isArray(entries) && entries.find(value => value.id === sample.id);
      if (!entry || (entry.groupId !== undefined && entry.groupId !== groupId) || (entry.sourceId !== undefined && entry.sourceId !== sourceId) ||
          (state.ui?.sampleId !== undefined && state.ui.sampleId !== sample.id) || (sample.groupId !== undefined && sample.groupId !== groupId)) fail('当前样本已不在此分组或来源已改变');
      if (!Array.isArray(entries)) fail('getEntries 必须返回当前组完整逻辑 entries');
      const members = entries.filter(value => value.groupId === undefined || value.groupId === groupId), physical = new Map(), snapshots = [], seenEntries = new Set();
      const sourceList = typeof opts.getSources === 'function' ? opts.getSources() : [];
      for (const member of members) {
        if (typeof member.id !== 'string' || !member.id || seenEntries.has(member.id)) fail('当前组逻辑 entry ID 缺失或重复');
        seenEntries.add(member.id);
        const id = member.sourceId || member.id, registered = Array.isArray(sourceList) ? sourceList.find(value => value.id === id) : null;
        const hydrated = registered || (member.id === sample.id ? {...sample,...member} : member);
        const source = toPlain({id,...Object.fromEntries(['event_count','total_count','channels','source','sha256','representation','acquisition','spillover','data_state','cytometer','instrument','machine'].filter(key => hydrated[key] !== undefined).map(key => [key,hydrated[key]])),total_count:hydrated.total_count ?? hydrated.event_count});
        source.name = registered?.name || source.source?.name || id;
        source.representation = savedRepresentation(source);
        if (!source.representation || !source.source?.sha256 && !source.sha256) fail('来源 ' + id + ' 缺少 SHA 或内嵌表示快照');
        const representation = source.representation;
        if (representation.version !== 1 || !representation.preprocessing || representation.scope !== 'all' &&
            !Number.isSafeInteger(representation.seed)) fail('来源 ' + id + ' 缺少可验证的采集/抽样表示，不能猜测历史抽样 seed');
        if (!Array.isArray(source.channels) || !source.channels.length) fail('来源 ' + id + ' 缺少通道元数据；getEntries 必须包含全组完整 metadata');
        if (physical.has(id)) {
          const old = {...physical.get(id)}, next = {...source}; delete old.name; delete next.name;
          if (planSignature(old) !== planSignature(next)) fail('同一物理来源 ' + id + ' 的逻辑副本元数据冲突');
        } else physical.set(id,source);
        snapshots.push({entryId:member.id,sourceId:id,name:member.name || (member.id === sample.id ? sample.name : null) || member.id});
      }
      if (!snapshots.length || !physical.has(sourceId)) fail('当前组没有完整可用来源快照');
      const sources = [...physical.values()].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0), launchView = typeof opts.getLaunchView === 'function' ? opts.getLaunchView() : Object.fromEntries(
        ['x','y','type','ranges','colormap','histMode'].filter(key => state.ui?.[key] !== undefined).map(key => [key,state.ui[key]]));
      return freeze({plan:toPlain(state.plan), planSignature:planSignature(state.plan), entryId:sample.id, groupId, sourceId,
        parent:state.ui?.parent || 'root', parentDisplayId:state.ui?.activeViewId || null, sample:toPlain(sample), groupName:groups().find(g => g.id === groupId)?.name || groupId,
        sources,entries:snapshots,launchView:toPlain(launchView || {}),sourceSignature:planSignature({sources,entries:snapshots})});
    }
    function same(a, b) {
      return ['planSignature','entryId','groupId','sourceId','parent','parentDisplayId','sourceSignature'].every(key => a[key] === b[key]);
    }
    function currentSignature(groupId) {
      try { if (opts.getGroupId() === groupId) return planSignature(opts.getState().plan); } catch (_) { /* No active entry. */ }
      const group = groups().find(value => value.id === groupId);
      return group?.plan ? planSignature(group.plan) : null;
    }
    function isStale(run) { return currentSignature(run.groupId) !== run.planSignature; }
    function attachments(groupId, sourceId, parentGate) {
      const stored = opts.getState()?.embeddingAttachments, mounts = Array.isArray(stored?.items) ? stored.items : [];
      const location = run => mounts.find(item => item.runId === run.id) || {parentGate:run.provenance?.gate || 'root', parentDisplayId:run.provenance?.parentDisplayId || null};
      const result = matchingRuns(runs(), groupId, sourceId).filter(run => parentGate === undefined || location(run).parentGate === parentGate).map(run => {
        const mount = location(run), stale = isStale(run);
        let valid = true;
        try { coordinatesOf(run); clusteringOf(run); } catch (_) { valid = false; }
        return {id:run.id, runId:run.id, entryId:run.entryId, groupId, sourceId, parentGate:mount.parentGate, gate:mount.parentGate,
          parentDisplayId:mount.parentDisplayId || null, detached:!!mount.detached, label:mount.label || run.label || 'UMAP',
          status:'completed', phase:'completed', stale, valid, editable:valid && !stale && !mount.detached, draggable:valid && !stale && !mount.detached};
      });
      if (active && active.context.groupId === groupId && (sourceId === undefined || active.context.sources.some(source => source.id === sourceId)) && (parentGate === undefined || active.gate === parentGate)) {
        result.push({id:active.id, runId:active.id, entryId:active.context.entryId, groupId, sourceId, parentGate:active.gate, gate:active.gate,
          label:active.label, status:'running', phase:active.phase, stale:currentSignature(groupId) !== active.context.planSignature});
      }
      return result;
    }
    function stopWorker(job) {
      if (!job?.worker) return;
      const worker = job.worker; job.worker = null; worker.onmessage = worker.onerror = worker.onmessageerror = null;
      try { worker.terminate(); } catch (_) { /* Still discard all messages on teardown. */ }
    }
    function setBusy(busy) {
      if (!ui) return;
      ui.run.disabled = busy || !context || typeof opts.createWorker !== 'function'; ui.cancelButton.disabled = !busy;
      ui.form.setAttribute('aria-busy', String(busy));
      for (const node of [ui.gate, ...ui.channelChecks, ui.maxEvents, ui.k, ui.neighbors, ui.minDist, ui.epochs, ui.seed, ui.standardize]) node.disabled = busy || !context;
    }
    function jobLive(job) { return !destroyed && active === job && job.generation === generation; }
    function showJobProgress(job) {
      const busy = jobLive(job);
      ui.progressArea.hidden = false; ui.progressArea.setAttribute('data-phase', job.phase);
      ui.progressArea.setAttribute('aria-busy', String(busy)); ui.backgroundNote.hidden = !busy;
      ui.status.textContent = job.statusText; ui.counts.textContent = job.countsText || '';
      if (Number.isFinite(job.progressValue)) ui.progress.value = job.progressValue;
      else ui.progress.removeAttribute('value');
    }
    function updateJob(job, phase, text, value) {
      if (!ui || destroyed) return;
      const phaseChanged = job.phase !== phase; job.phase = phase; job.statusText = text;
      job.progressValue = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : null;
      cancelJobTimers(); ui.jobBar.setAttribute('data-phase', phase);
      lastJob = job; ui.jobBar.hidden = false; showJobProgress(job);
      ui.jobLabel.textContent = job.label; ui.jobStatus.textContent = text;
      if (Number.isFinite(job.progressValue)) ui.jobProgress.value = job.progressValue;
      else ui.jobProgress.removeAttribute('value');
      ui.jobCancel.disabled = active !== job; ui.jobCancel.hidden = active !== job; ui.jobDismiss.hidden = active === job;
      ui.jobView.disabled = !jobLive(job) && !(runs() || []).some(run => run.id === job.id);
      if (phase === 'completed') scheduleJobHide(job);
      if (phaseChanged) changed();
    }
    function cancel(message = '已取消；本次结果未保存') {
      const job = active;
      if (!job) return false;
      generation++; active = null; stopWorker(job); setBusy(false);
      updateJob(job, 'cancelled', message, 0); changed(); return true;
    }
    function populate(next) {
      // A running job owns the disabled settings, even after the main view moves.
      next = active?.context || next;
      context = next; ui.sample.textContent = next.groupName + ' · 全部 ' + next.entries.length + ' 个逻辑样本 / ' + next.sources.length + ' 个物理来源（一次共同运行）';
      const gates = [{id:'root'}, ...(next.plan.gates || [])].filter((gate, i, all) => gate && !gate.ui_internal && typeof gate.id === 'string' && all.findIndex(value => value?.id === gate.id) === i);
      ui.gate.replaceChildren(); for (const gate of gates) option(ui.gate, gate.id, gate.id === 'root' ? '全部事件' : gate.id);
      ui.gate.value = gates.some(gate => gate.id === next.parent) ? next.parent : 'root';
      const selected = new Set(defaultChannels(next.sample)); ui.channelChecks = []; ui.channelList.replaceChildren();
      for (const [index, channel] of (next.sample.channels || []).entries()) {
        if (typeof channel.pnn !== 'string') continue;
        const node = element('input', 'umap-channel-' + index); node.type = 'checkbox'; node.name = 'umap-channel'; node.value = channel.pnn; node.checked = selected.has(channel.pnn);
        field(displayLabels().channelLabel(channel, next.plan, {space:'transformed'}), node, ui.channelList); ui.channelChecks.push(node);
      }
      if (active) {
        ui.gate.value = active.gate;
        for (const node of ui.channelChecks) node.checked = active.channels.includes(node.value);
        ui.maxEvents.value = String(active.options.maxEvents); ui.k.value = String(active.clustering.k);
        ui.neighbors.value = String(active.options.params.nNeighbors); ui.minDist.value = String(active.options.params.minDist);
        ui.epochs.value = String(active.options.params.nEpochs); ui.seed.value = String(active.options.params.seed);
        ui.standardize.checked = active.options.params.standardize;
      }
      setBusy(!!active); refreshRuns(ui.runSelect.value);
    }
    function syncContext() {
      if (!ui || !ui.dialog.open || destroyed) return;
      try {
        const next = active?.context || capture();
        if (!context || !same(context, next)) populate(next); else refreshRuns(ui.runSelect.value, true);
      } catch (error) {
        context = null; ui.sample.textContent = '当前没有可运行样本；历史结果仍可查看'; setBusy(!!active);
        if (!pinned) { clearResult(); ui.runSelect.replaceChildren(); }
        formError(errorText(error));
      }
      if (selectedRun) ui.outdated.hidden = !isStale(selectedRun);
    }
    function stopPlot() {
      if (resizeObserver) resizeObserver.disconnect(); resizeObserver = null;
      unlisten(plotListeners); mapping = null; plotSize = null;
      if (pointer && ui?.canvas?.releasePointerCapture) { try { ui.canvas.releasePointerCapture(pointer.id); } catch (_) { /* Pointer already ended. */ } }
      pointer = null;
    }
    function clearResult(emit = true) {
      const hadSelection = selection.length > 0;
      paintGeneration++; stopPlot(); unlisten(legendListeners); selectedRun = null; selection = []; viewport = null;
      ui.canvas = null; ui.canvasHost.replaceChildren(); ui.colorLegend.replaceChildren(); ui.clusterLegend.replaceChildren();
      ui.outdated.hidden = true; ui.resultNote.textContent = ''; ui.resultParameters.textContent = ''; ui.colorNote.textContent = '';
      ui.csv.disabled = ui.json.disabled = ui.png.disabled = true; updateSelection(emit && hadSelection);
    }
    function refreshRuns(preferred, onlyIfChanged = false) {
      if (!context && !pinned) return;
      const scope = pinned || context, candidates = matchingRuns(runs(), scope.groupId, scope.sourceId);
      const rows = candidates.map(run => [run, run.id, run.label, run.planSignature, isStale(run), run.coordinates, run.clustering, run.markerValues]);
      if (onlyIfChanged && ui.runRows && rows.length === ui.runRows.length && rows.every((row, i) => row.every((value, j) => value === ui.runRows[i][j]))) return;
      ui.runRows = rows; ui.runSelect.replaceChildren(); option(ui.runSelect, '', candidates.length ? '选择已保存附件' : '尚无已保存附件');
      for (const run of candidates) option(ui.runSelect, run.id, (run.label || run.id) + (isStale(run) ? ' · 方案已变化 · 历史结果' : ''));
      const value = candidates.some(run => run.id === preferred) ? preferred : candidates.at(-1)?.id || '';
      ui.runSelect.value = value; showRun(value);
    }
    function showRun(id) {
      const previousSelection = selectedRun?.id === id ? selection.slice() : [], previousViewport = selectedRun?.id === id ? viewport : null;
      clearResult(selectedRun?.id !== id); if (!id) return;
      const scope = pinned || context;
      try {
        const existing = matchingRuns(runs(),scope?.groupId,scope?.sourceId).find(run => run.id === id);
        if (!existing) return;
        const run = toPlain(existing); coordinatesOf(run); clusteringOf(run); selectedRun = run;
        ui.outdated.hidden = !isStale(run);
        ui.resultNote.textContent = countText(run.provenance || {}, run.coordinates.length) + '。来源：' + (groupRun(run) ? run.sources.map(source => source.id).join(', ') + '（' + run.entries.length + ' 个逻辑样本）' : run.sourceId) + ' · 分组：' + run.groupId +
          ' · 父门：' + (run.provenance?.gate || 'root') + '。事件身份=(sourceId, embeddedEventIndex)，event_index 是内嵌零基索引，不是原 FCS 行号。' +
          (ui.outdated.hidden ? '已保存的探索附件。' : '当前方案已变化；此图保留启动时快照，未重新计算。') +
          (groupRun(run) ? ' 共同输入：' + (run.provenance.allocations || []).map(allocation => {
            const p = allocation.provenance || {};
            return allocation.sourceId + '：纳入 ' + allocation.selected_count + ' / 有限 ' + count(p.finite_count) + ' / 父门 ' + count(p.selected_count) +
              '，非有限排除 ' + count(p.excluded_nonfinite_count) + (p.empty_reason ? '（' + p.empty_reason + '）' : '');
          }).join('；') + '。' + (run.provenance.compatibility?.warnings || []).join('；') : '');
        const p = run.provenance?.params || {}, c = run.clustering;
        ui.resultParameters.textContent = '通道：' + (run.provenance?.channels || []).map(pnn => channelLabel(run,pnn)).join(', ') + ' · 空间：' + (run.provenance?.space || '未知') +
          ' · n_neighbors=' + (p.nNeighbors ?? '未知') + ' · min_dist=' + (p.minDist ?? '未知') + ' · n_epochs=' + (p.nEpochs ?? '未知') +
          ' · seed=' + (p.seed ?? '未知') + ' · standardize=' + (p.standardize ?? '未知') +
          (c ? ' · k-means++ K=' + c.params.k + ' · iterations=' + c.iterations + (c.converged ? ' · 已收敛' : ' · 达迭代上限，未收敛') : ' · 旧结果未保存聚类');
        const previous = ui.colorMarker.value; ui.colorMarker.replaceChildren();
        for (const channel of run.provenance?.channels || []) option(ui.colorMarker, channel, channelLabel(run,channel));
        ui.colorMarker.value = (run.provenance?.channels || []).includes(previous) ? previous : run.provenance?.channels?.[0] || '';
        if (!run.markerValues && ui.colorBy.value === 'marker') ui.colorBy.value = 'cluster';
        ui.csv.disabled = ui.json.disabled = typeof opts.download !== 'function';
        const cids = run.clustering ? previousSelection.filter(id => id < run.clustering.params.k) : [];
        selection = cids; viewport = previousViewport; buildClusterLegend(); updateSelection(false); paintRun();
      } catch (error) { formError(errorText(error)); }
    }
    function getSelection() { return selectedRun ? selectionOf(selectedRun, selection) : null; }
    function updateSelection(emit = true) {
      if (!ui) return;
      const snapshot = getSelection(), c = selectedRun?.clustering;
      ui.clearSelectionButton.disabled = !snapshot?.count;
      ui.selectedCsv.disabled = !snapshot?.count || typeof opts.download !== 'function';
      ui.selectionSummary.textContent = !selectedRun ? '选择已保存的分析附件以查看 cluster。' : !c ? '此历史结果未保存聚类标签；仍可浏览并导出完整结果。' : !snapshot.count ?
        '尚未选择 cluster · 本次运行输入 ' + snapshot.total + ' 个事件。' : '已选 ' + snapshot.clusterIds.map(id => 'Cluster ' + (id + 1)).join('、') +
          ' · ' + snapshot.count + ' / ' + snapshot.total + ' 个事件 · ' + Number(snapshot.percent.toFixed(2)) + '%（本次运行输入）';
      ui.selectionMedians.replaceChildren(); ui.selectionMedians.hidden = !snapshot?.count;
      if (snapshot?.count) {
        ui.selectionMedians.append(element('caption', null, '', '所选事件 marker 中位数 · 启动方案 transformed 值（z-score 前）'));
        const head = element('thead'), hr = element('tr'), body = element('tbody');
        for (const label of ['Marker（PnN）', '中位数']) { const th = element('th', null, '', label); th.setAttribute('scope', 'col'); hr.append(th); }
        head.append(hr);
        snapshot.channels.forEach((channel, i) => {
          const row = element('tr'), label = element('th', null, '', channelLabel(selectedRun,channel)); label.setAttribute('scope', 'row');
          row.append(label, element('td', null, '', snapshot.medians[i] === null ? '此历史结果未保存 marker 值' : String(Number(snapshot.medians[i].toPrecision(7))))); body.append(row);
        });
        ui.selectionMedians.append(head, body);
      }
      for (const node of ui.clusterLegend.children) {
        const selected = selection.includes(Number(node.getAttribute('data-cluster-id')));
        node.setAttribute('aria-pressed', String(selected)); node.className = 'umap-cluster-item' + (selected ? ' is-selected' : '');
      }
      if (emit && !destroyed && typeof opts.onSelectionChanged === 'function') {
        try { opts.onSelectionChanged(snapshot); } catch (error) { notify('选择状态刷新失败：' + errorText(error)); }
      }
    }
    function selectClusters(ids, {additive = false} = {}) {
      if (!selectedRun || destroyed || !ui.dialog.open) return false;
      const chosen = clusterIds(selectedRun, ids), next = new Set(additive ? selection : []);
      for (const id of chosen) { if (additive && next.has(id)) next.delete(id); else next.add(id); }
      const ordered = [...next].sort((a, b) => a - b);
      if (ordered.length === selection.length && ordered.every((id, i) => id === selection[i])) return true;
      selection = ordered; updateSelection(); drawRun(); return true;
    }
    function clearSelection() { return selectClusters([]); }
    function buildClusterLegend() {
      unlisten(legendListeners); ui.clusterLegend.replaceChildren();
      const run = selectedRun, c = run?.clustering;
      if (!c) return;
      c.counts.forEach((size, id) => {
        const node = button(null, ''); node.className = 'umap-cluster-item'; node.setAttribute('data-cluster-id', id); node.setAttribute('aria-pressed', 'false');
        const swatch = element('span', null, 'umap-legend-swatch', '■'); swatch.setAttribute('aria-hidden', 'true');
        if (swatch.style) swatch.style.color = clusterColor(id);
        node.append(swatch, element('span', null, '', 'Cluster ' + (id + 1) + ' · ' + size + ' events'));
        listen(node, 'click', event => { if (selectedRun === run) selectClusters([id], {additive:!!(event.ctrlKey || event.metaKey)}); }, legendListeners);
        listen(node, 'keydown', event => {
          if (selectedRun !== run) return;
          const nodes = [...ui.clusterLegend.children], key = event.key;
          if (['ArrowLeft','ArrowUp','ArrowRight','ArrowDown','Home','End'].includes(key)) {
            event.preventDefault(); const next = key === 'Home' ? 0 : key === 'End' ? nodes.length - 1 : (id + (['ArrowLeft','ArrowUp'].includes(key) ? -1 : 1) + nodes.length) % nodes.length; nodes[next].focus();
          } else if (key === ' ' || key === 'Enter') {
            event.preventDefault(); selectClusters([id], {additive:!!(event.ctrlKey || event.metaKey)});
          } else if (key === 'Escape') { event.preventDefault(); event.stopPropagation?.(); clearSelection(); }
        }, legendListeners); ui.clusterLegend.append(node);
      });
    }
    function canvasSize(canvas) {
      const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
      const width = rect?.width > 0 ? rect.width : 720, height = rect?.height > 0 ? rect.height : 540;
      const ratio = Number(clock.devicePixelRatio), dpr = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
      const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== w) canvas.width = w; if (canvas.height !== h) canvas.height = h;
      return {width, height, dpr};
    }
    function observeCanvas() {
      if (resizeObserver || !ui.canvas || !ui.dialog.open) return;
      if (typeof clock.ResizeObserver === 'function') {
        const canvas = ui.canvas;
        resizeObserver = new clock.ResizeObserver(() => {
          if (destroyed || !ui.dialog.open || ui.canvas !== canvas) return;
          const rect = canvas.getBoundingClientRect();
          if (!plotSize || Math.abs(rect.width - plotSize.width) > .1 || Math.abs(rect.height - plotSize.height) > .1 || (clock.devicePixelRatio || 1) !== plotSize.dpr) drawRun();
        }); resizeObserver.observe(canvas);
      }
    }
    function eventPoint(event) {
      const canvas = ui.canvas, rect = canvas?.getBoundingClientRect?.();
      if (!rect || !(rect.width > 0) || !(rect.height > 0) || !plotSize || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return null;
      return [(event.clientX - rect.left) * plotSize.width / rect.width, (event.clientY - rect.top) * plotSize.height / rect.height];
    }
    function inPlot(point) {
      const r = mapping?.rect;
      return !!(point && r && point[0] >= r.left && point[0] <= r.left + r.width && point[1] >= r.top && point[1] <= r.top + r.height);
    }
    function hitCluster(point) {
      if (!selectedRun?.clustering || !inPlot(point)) return null;
      let nearest = 36, hit = null;
      selectedRun.coordinates.forEach((xy, i) => {
        if (xy[0] < viewport.xRange[0] || xy[0] > viewport.xRange[1] || xy[1] < viewport.yRange[0] || xy[1] > viewport.yRange[1]) return;
        const pixel = mapping.toPixel(xy), distance = (pixel[0] - point[0]) ** 2 + (pixel[1] - point[1]) ** 2;
        if (distance <= nearest) { nearest = distance; hit = selectedRun.clustering.assignments[i]; }
      }); return hit;
    }
    function zoomView(factor, point) {
      if (!selectedRun || !viewport || destroyed || !ui.dialog.open) return false;
      if (point && !inPlot(point)) return false;
      const r = mapping?.rect, fx = point && r ? (point[0] - r.left) / r.width : .5, fy = point && r ? 1 - (point[1] - r.top) / r.height : .5;
      const next = {};
      for (const [key, fraction] of [['xRange',fx],['yRange',fy]]) {
        const range = viewport[key], anchor = range[0] * (1 - fraction) + range[1] * fraction;
        next[key] = range.map(v => anchor + (v - anchor) * factor);
        if (!next[key].every(Number.isFinite) || !(next[key][1] > next[key][0])) return false;
      }
      viewport = next; drawRun(); return true;
    }
    function resetView() {
      if (!selectedRun || destroyed || !ui.dialog.open) return false;
      const options = plotOptions(selectedRun); viewport = {xRange:options.xRange, yRange:options.yRange}; drawRun(); return true;
    }
    function installCanvas(canvas) {
      canvas.setAttribute('tabindex', '0'); canvas.setAttribute('aria-describedby', 'umap-interaction-note');
      if (canvas.style) canvas.style.touchAction = 'none';
      listen(canvas, 'pointerdown', event => {
        const point = eventPoint(event);
        if (event.button !== undefined && event.button !== 0 || event.isPrimary === false || !point || !viewport) return;
        pointer = {id:event.pointerId, start:point, last:point, moved:false, inPlot:inPlot(point), view:toPlain(viewport)};
        canvas.setPointerCapture?.(event.pointerId); canvas.focus();
      }, plotListeners);
      listen(canvas, 'pointermove', event => {
        if (!pointer || pointer.id !== event.pointerId) return;
        const point = eventPoint(event); if (!point) return;
        if (Math.hypot(point[0] - pointer.start[0], point[1] - pointer.start[1]) > 4) pointer.moved = true;
        if (!pointer.moved || !pointer.inPlot) return;
        const r = mapping?.rect; if (!r) return;
        const next = {}, delta = [point[0] - pointer.start[0], point[1] - pointer.start[1]];
        for (const [key, shift] of [['xRange',-delta[0] / r.width],['yRange',delta[1] / r.height]]) {
          const range = pointer.view[key], amount = (range[1] - range[0]) * shift; next[key] = range.map(v => v + amount);
          if (!next[key].every(Number.isFinite)) return;
        }
        viewport = next; pointer.last = point; event.preventDefault(); drawRun();
      }, plotListeners);
      listen(canvas, 'pointerup', event => {
        if (!pointer || pointer.id !== event.pointerId) return;
        const was = pointer; pointer = null; canvas.releasePointerCapture?.(event.pointerId);
        if (was.moved) return;
        const point = eventPoint(event); if (!point) return;
        const id = hitCluster(point); if (id === null) clearSelection(); else selectClusters([id], {additive:!!(event.ctrlKey || event.metaKey)});
      }, plotListeners);
      for (const type of ['pointercancel','lostpointercapture']) listen(canvas, type, () => { pointer = null; }, plotListeners);
      listen(canvas, 'wheel', event => {
        const point = eventPoint(event); if (!inPlot(point) || !Number.isFinite(event.deltaY) || event.deltaY === 0) return;
        event.preventDefault(); zoomView(Math.exp(Math.max(-1, Math.min(1, event.deltaY * .001))), point);
      }, plotListeners, {passive:false});
      listen(canvas, 'keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation?.(); clearSelection(); }
        else if (['+','=','-','0','Home'].includes(event.key)) { event.preventDefault(); if (event.key === '-' ) zoomView(1.25); else if (event.key === '+' || event.key === '=') zoomView(.8); else resetView(); }
      }, plotListeners);
    }
    function paintRun() {
      if (!selectedRun) return;
      ui.colorLegend.replaceChildren();
      try {
        const options = plotOptions(selectedRun, ui.colorBy.value, ui.colorMarker.value);
        ui.colorMarker.disabled = ui.colorBy.value !== 'marker' || !markerRows(selectedRun); ui.colorNote.textContent = options.colorNote;
        if (ui.colorBy.value !== 'cluster' || !selectedRun.clustering) for (const item of options.legend) {
          const row = element('span', null, 'umap-legend-item'), swatch = element('span', null, 'umap-legend-swatch', '■');
          if (swatch.style) swatch.style.color = item.color; row.append(swatch, element('span', null, '', item.label)); ui.colorLegend.append(row);
        }
        if (!ui.canvas) {
          const canvas = element('canvas', null, 'umap-canvas'); canvas.width = 720; canvas.height = 540;
          if (canvas.style) canvas.style.aspectRatio = '4 / 3';
          canvas.setAttribute('role', 'img'); ui.canvasHost.append(canvas); ui.canvas = canvas; installCanvas(canvas);
        }
        ui.canvas.setAttribute('aria-label', 'UMAP1 × UMAP2 · ' + (selectedRun.label || selectedRun.id) + ' · ' + options.colorNote);
        observeCanvas(); drawRun();
      } catch (error) { formError(errorText(error)); }
    }
    function drawRun() {
      if (!selectedRun || !ui?.canvas || destroyed || !ui.dialog.open) return;
      const run = selectedRun, epoch = ++paintGeneration, canvas = ui.canvas;
      ui.png.disabled = true; mapping = null;
      try {
        const options = plotOptions(run, ui.colorBy.value, ui.colorMarker.value);
        if (!viewport) viewport = {xRange:options.xRange.slice(), yRange:options.yRange.slice()};
        options.xRange = viewport.xRange.slice(); options.yRange = viewport.yRange.slice();
        options.pointAlphas = run.clustering ? run.clustering.assignments.map(id => !selection.length || selection.includes(id) ? .9 : .12) : options.x.map(() => .9);
        options.selectedClusters = selection.slice(); plotSize = canvasSize(canvas);
        const size = {...plotSize}, current = () => !destroyed && ui.dialog.open && paintGeneration === epoch && selectedRun === run && ui.canvas === canvas;
        // An async external renderer gets its own canvas, so an obsolete draw can
        // never overwrite a newer selection/viewport even when it ignores isCurrent.
        const target = opts.renderPlot ? element('canvas', null, 'umap-canvas') : canvas;
        target.width = canvas.width; target.height = canvas.height;
        let result;
        if (opts.renderPlot) result = opts.renderPlot(target, options, {run:toPlain(run), isCurrent:current, width:size.width, height:size.height, dpr:size.dpr});
        else result = drawPlot(canvas, options, size);
        const commit = geometry => {
          if (!current()) return;
          if (target !== canvas) {
            const ctx = canvas.getContext('2d'); ctx.setTransform?.(1, 0, 0, 1, 0, 0); ctx.clearRect?.(0, 0, canvas.width, canvas.height); ctx.drawImage?.(target, 0, 0);
          }
          mapping = geometry?.rect && typeof geometry.toPixel === 'function' ? geometry : null;
          ui.png.disabled = typeof opts.download !== 'function' || typeof canvas.toBlob !== 'function';
        };
        if (result && typeof result.then === 'function') Promise.resolve(result).then(commit).catch(error => { if (current()) formError('UMAP 绘图失败：' + errorText(error)); });
        else commit(result);
      } catch (error) { formError('UMAP 绘图失败：' + errorText(error)); }
    }
    function inputSnapshot(result, job, source) {
      const input = toPlain(result), p = input.provenance;
      if (!Array.isArray(input.values) || input.values.length > job.options.maxEvents ||
          input.values.some(row => !Array.isArray(row) || row.length !== job.channels.length || !row.every(v => typeof v === 'number' && Number.isFinite(v)))) fail('来源 ' + source.id + ' embedding-input 必须返回有限逐事件通道矩阵；不自动丢行');
      if (!Array.isArray(input.eventIndices) || input.eventIndices.length !== input.values.length || input.eventIndices.some(index => !Number.isSafeInteger(index) || index < 0 ||
          index >= source.event_count) || new Set(input.eventIndices).size !== input.eventIndices.length) fail('来源 ' + source.id + ' embedding-input 事件索引无效');
      if (!record(p) || p.sampleId !== source.id || p.gate !== job.gate || p.space !== 'transformed' || planSignature(p.channels) !== planSignature(job.channels) ||
          planSignature(p.plan) !== job.context.planSignature || p.seed !== job.options.params.seed || p.max_events !== job.options.maxEvents || p.event_index_space !== 'embedded-zero-based') fail('embedding-input 来源或方案快照不匹配；结果未保存');
      for (const key of ['selected_count','finite_count','excluded_nonfinite_count','report_embedded_count','total_count']) if (!Number.isSafeInteger(p[key]) || p[key] < 0) fail('来源 ' + source.id + ' 缺少明确的 ' + key + ' 计数；不会悄悄丢行');
      if (p.report_embedded_count !== source.event_count || p.total_count !== source.total_count || p.selected_count > source.event_count ||
          p.finite_count + p.excluded_nonfinite_count !== p.selected_count || input.values.length !== Math.min(p.finite_count,job.options.maxEvents)) fail('来源 ' + source.id + ' 有限/排除/抽样事件计数不一致；结果未保存');
      if (planSignature(p.compensation) !== planSignature(job.context.plan.compensation ?? 'none') || p.data_state !== (job.context.plan.data_state ?? 'uncompensated')) fail('来源 ' + source.id + ' 的实际补偿或数据状态不匹配');
      return {sourceId:source.id,values:input.values,eventIndices:input.eventIndices,provenance:{...p,
        sourceId:source.id,source:source.source || null,representation:source.representation,
        empty_reason:input.values.length ? null : p.selected_count ? '父门事件在所选通道中无有限值' : '父门没有事件'}};
    }
    function jointInput(inputs, job) {
      const sampled = groupApi().sampleRows(inputs,job.options.maxEvents,job.options.params.seed), next = job.context;
      validateParameters({...job.options.params,maxEvents:job.options.maxEvents},sampled.values.length);
      validateClusteringParameters(job.clustering,sampled.values.length);
      const total = key => inputs.reduce((sum,input) => sum + input.provenance[key],0), first = next.sources.find(source => source.id === next.sourceId);
      const provenance = {sampleId:next.sourceId,sourceId:next.sourceId,entryId:next.entryId,groupId:next.groupId,
        sources:toPlain(next.sources),entries:toPlain(next.entries),sample_name:next.sample.name || next.entryId,group_name:next.groupName,
        source:toPlain(first.source || null),representation:toPlain(first.representation),sourceSignature:next.sourceSignature,
        parentDisplayId:job.gate === next.parent ? next.parentDisplayId : null,launchView:toPlain(next.launchView),
        gate:job.gate,channels:job.channels.slice(),channelLabels:job.channels.map(pnn => ({pnn,pns:next.sources.map(source => source.channels.find(channel => channel.pnn === pnn)?.pns).find(Boolean) || ''})),
        plan:toPlain(next.plan),planSignature:next.planSignature,space:'transformed',
        report_embedded_count:total('report_embedded_count'),available_count:total('report_embedded_count'),total_count:total('total_count'),
        selected_count:total('selected_count'),finite_count:total('finite_count'),excluded_nonfinite_count:total('excluded_nonfinite_count'),
        embedded_count:sampled.values.length,embedding_count:sampled.values.length,max_events:job.options.maxEvents,seed:job.options.params.seed,
        sampling:'balanced-physical-sources',allocations:toPlain(sampled.allocations),input_provenance:inputs.map(input => toPlain(input.provenance)),
        compatibility:toPlain(job.compatibility),compensation:toPlain(next.plan.compensation ?? 'none'),data_state:next.plan.data_state ?? 'uncompensated',
        event_index_space:'embedded-zero-based',event_identity:['sourceId','embeddedEventIndex'],statistics_scope:'embedded_events',biological_replicates:false};
      return freeze({version:2,scope:'group',groupId:next.groupId,sources:toPlain(next.sources),entries:toPlain(next.entries),
        values:toPlain(sampled.values),eventIndices:toPlain(sampled.eventIndices),eventSources:toPlain(sampled.eventSources),provenance});
    }
    function finishError(job, error) {
      if (!jobLive(job)) return;
      stopWorker(job); active = null; setBusy(false); updateJob(job, 'failed', '运行失败；本次结果未保存：' + errorText(error), 0);
      formError(errorText(error)); notify(errorText(error)); changed();
    }
    async function start() {
      if (destroyed || !ui.dialog.open || active) return false;
      formError(''); let job;
      try {
        const next = capture();
        if (!context || !same(context, next)) { populate(next); fail('样本或方案已改变；请确认通道与父门后重新运行'); }
        if (typeof opts.createWorker !== 'function') fail(workerMissing());
        const channels = ui.channelChecks.filter(node => node.checked).map(node => node.value);
        if (!channels.length) fail('请至少选择一个实际 PnN marker 通道');
        const gate = ui.gate.value;
        if (gate !== 'root' && !(next.plan.gates || []).some(value => value.id === gate)) fail('所选父门已不存在');
        const options = validateParameters({maxEvents:ui.maxEvents.value, nNeighbors:ui.neighbors.value, minDist:ui.minDist.value,
          nEpochs:ui.epochs.value, seed:ui.seed.value, standardize:ui.standardize.checked});
        const clustering = validateClusteringParameters({k:ui.k.value}, undefined, options.params.seed);
        groupApi();
        const compatibility = validateGroupSources(next.sources,channels,next.plan);
        const gen = ++generation; let id = 'umap-' + Date.now().toString(36) + '-' + token + '-' + gen;
        while ((runs() || []).some(run => run.id === id)) id += '-1';
        job = {id, context:next, generation:gen, channels, gate, options, clustering, compatibility, worker:null, phase:'',
          label:next.groupName + ' / ' + gate + ' · joint UMAP', requestId:'umap-' + token + '-' + gen};
        active = job; pinned = null; setBusy(true);
        job.countsText = '本次显示待计算（总上限 ' + options.maxEvents + '） / 报告内嵌 ' + count(next.sources.reduce((n,s) => n+s.event_count,0)) +
          ' / 原始 ' + count(next.sources.reduce((n,s) => n+s.total_count,0)) + ' 个事件';
        updateJob(job, 'preparing', '准备 · 全组 ' + next.sources.length + ' 个物理来源，共同输入抽样', undefined);
        if (typeof ui.progressArea.scrollIntoView === 'function') ui.progressArea.scrollIntoView({block:'nearest', behavior:'instant'});
        ui.progressArea.focus(); changed();
        const inputs = [];
        for (const source of next.sources) {
          if (!jobLive(job)) return false;
          const member = next.entries.find(entry => entry.sourceId === source.id);
          const payload = {sampleId:source.id,sourceId:source.id,entryId:member.entryId,groupId:next.groupId,
            plan:toPlain(next.plan),gate,channels:channels.slice(),space:'transformed',seed:options.params.seed,maxEvents:options.maxEvents,allowSmallInput:true};
          const raw = await opts.request('embedding-input',payload);
          if (!jobLive(job)) return false;
          inputs.push(inputSnapshot(raw,job,source));
        }
        job.input = jointInput(inputs,job);
        job.countsText = countText(job.input.provenance,job.input.values.length) + '；父门内 ' + count(job.input.provenance.selected_count) +
          '，排除非有限值 ' + count(job.input.provenance.excluded_nonfinite_count) + '。' + compatibility.warnings.join('；');
        let worker;
        try { worker = opts.createWorker(); } catch (error) { fail(workerMissing() + '；' + errorText(error)); }
        job.worker = worker;
        if (!worker || typeof worker.postMessage !== 'function' || typeof worker.terminate !== 'function') fail(workerMissing());
        if (!jobLive(job)) { stopWorker(job); return false; }
        updateJob(job, 'standardizing', '标准化 · 高维 marker 输入准备中（可随时取消）', 0);
        worker.onmessage = event => {
          if (!jobLive(job)) return;
          const message = event?.data;
          if (!message || message.requestId !== job.requestId) return;
          try {
            if (message.error !== undefined) fail(errorText(message.error));
            if (own(message, 'result')) {
              const result = toPlain(message.result), p = result.provenance;
              if (result.version !== 2 || result.scope !== 'group' || result.groupId !== next.groupId ||
                  planSignature(result.sources) !== planSignature(job.input.sources) || planSignature(result.entries) !== planSignature(job.input.entries) ||
                  planSignature(result.eventSources) !== planSignature(job.input.eventSources)) fail('UMAP 共同运行的来源身份或成员快照不匹配；结果未保存');
              const data = coordinatesOf({...result,id:job.id,entryId:next.entryId,sourceId:next.sourceId,planSignature:next.planSignature});
              if (planSignature(data.eventIndices) !== planSignature(job.input.eventIndices) || !record(p) || p.algorithm !== 'UMAP' ||
                  planSignature(p.plan) !== next.planSignature || p.sampleId !== next.sourceId || p.sourceId !== next.sourceId ||
                  p.entryId !== next.entryId || p.groupId !== next.groupId || p.space !== 'transformed' || p.gate !== gate ||
                  p.planSignature !== next.planSignature || planSignature(p.channels) !== planSignature(channels) ||
                  planSignature(p.params) !== planSignature(options.params)) fail('UMAP 返回结果与本次事件或参数不匹配；结果未保存');
              const c = clusteringOf({...result, provenance:{...p, channels}}, true);
              if (planSignature(c.params) !== planSignature(clustering) || planSignature(c.standardization) !== planSignature(p.standardization) ||
                  planSignature(result.markerValues) !== planSignature(job.input.values)) fail('高维聚类参数、标准化或 marker 事件顺序不匹配；结果未保存');
              for (const key of Object.keys(job.input.provenance)) {
                if (own(job.input.provenance,key) && (!own(p,key) || planSignature(p[key]) !== planSignature(job.input.provenance[key]))) fail('UMAP 返回来源表示或挂载快照不匹配；结果未保存');
              }
              const run = {version:2,scope:'group',sources:toPlain(next.sources),entries:toPlain(next.entries),
                id:job.id, entryId:next.entryId, groupId:next.groupId, sourceId:next.sourceId, label:job.label, ...data,
                clustering:c, markerValues:result.markerValues, provenance:Object.assign({}, job.input.provenance, p), planSignature:next.planSignature};
              groupApi().validateRun(run);
              if (!jobLive(job)) return;
              stopWorker(job);
              // Save once into global runs, using only the immutable launch context.
              opts.saveRun(freeze(toPlain(run))); active = null; setBusy(false);
              updateJob(job, 'completed', 'UMAP + 高维聚类已保存；另存 HTML 可保留完整分析附件', 1);
              if (ui.dialog.open && ((!pinned && context?.groupId === run.groupId && context?.sourceId === run.sourceId) || pinned?.id === run.id)) refreshRuns(run.id);
              changed();
            } else if (typeof message.progress === 'number' && Number.isFinite(message.progress)) {
              const phase = message.phase || 'optimizing';
              const text = ({preparing:'准备 · 校验高维 marker 数据', standardizing:'标准化 · 本次抽样 z-score',
                clustering:'高维聚类 · k-means++ ' + count(message.iteration) + ' / ' + count(message.maxIterations),
                graph:'邻接图 · 构建 UMAP 图', initializing:'邻接图 · 构建 UMAP 图',
                optimizing:'优化 ' + count(message.epoch) + ' / ' + count(message.nEpochs) + ' epochs'})[phase] || phase;
              updateJob(job, phase, text, message.progress);
            }
          } catch (error) { finishError(job, error); }
        };
        worker.onerror = event => { event?.preventDefault?.(); finishError(job, new Error('UMAP 线程出错：' + (event?.message || '未知错误'))); };
        worker.onmessageerror = () => finishError(job, new Error('UMAP 线程消息无法解码；本次结果未保存'));
        worker.postMessage({requestId:job.requestId,action:'run',version:2,scope:'group',groupId:next.groupId,
          sources:job.input.sources,entries:job.input.entries,eventSources:job.input.eventSources,
          values:job.input.values,eventIndices:job.input.eventIndices,provenance:job.input.provenance,
          params:toPlain(options.params),clustering:toPlain(clustering)});
        return true;
      } catch (error) {
        if (job) finishError(job, error); else { formError(errorText(error)); notify(errorText(error)); }
        return false;
      }
    }
    function exportSelection() { return exportRun('selected-csv'); }
    async function exportRun(kind) {
      if (!selectedRun || destroyed || !ui.dialog.open || typeof opts.download !== 'function') return;
      const run = selectedRun, epoch = paintGeneration, canvas = ui.canvas;
      const current = () => !destroyed && ui.dialog.open && selectedRun === run && paintGeneration === epoch;
      try {
        const filename = ((run.label || 'UMAP') + '_' + run.id).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 160);
        if (kind === 'selected-csv') { if (selection.length) opts.download('\ufeff' + toCsv(run, selection.slice()), 'text/csv;charset=utf-8', filename + '_selected.csv'); }
        else if (kind === 'csv') opts.download('\ufeff' + toCsv(run), 'text/csv;charset=utf-8', filename + '.csv');
        else if (kind === 'json') opts.download(JSON.stringify(toPlain(run), null, 2), 'application/json', filename + '.json');
        else if (!ui.png.disabled && canvas && typeof canvas.toBlob === 'function') {
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          if (!current()) return;
          if (!blob) fail('UMAP PNG 编码失败'); opts.download(blob, 'image/png', filename + '.png');
        }
      } catch (error) { if (current()) { formError(errorText(error)); notify(errorText(error)); } }
    }
    function stopWatch() { if (watch !== null) clock.clearInterval(watch); watch = null; }
    function closed() {
      stopWatch(); paintGeneration++; stopPlot();
      if (!destroyed && returnFocus && typeof returnFocus.focus === 'function') returnFocus.focus(); returnFocus = null;
    }
    function close() { if (!ui) return; closed(); if (ui.dialog.open) ui.dialog.close(); }
    function openDialog() {
      if (!ui.dialog.open) {
        returnFocus = doc.activeElement;
        if (typeof ui.dialog.showModal !== 'function') fail('当前浏览器需要支持原生 dialog 才能打开 UMAP');
        ui.dialog.showModal();
      }
      if (watch === null) watch = clock.setInterval(syncContext, 200);
    }
    function openUmap() {
      if (destroyed) return false;
      try {
        build(); pinned = null; formError(''); populate(active?.context || capture()); openDialog(); showRun(ui.runSelect.value);
        const job = active || (lastJob?.context.groupId === context.groupId && lastJob.context.sourceId === context.sourceId ? lastJob : null);
        if (job) showJobProgress(job); else ui.progressArea.hidden = true;
        if (typeof opts.createWorker !== 'function') formError(workerMissing());
        (active ? ui.progressArea : ui.gate).focus(); return true;
      } catch (error) { formError(errorText(error)); notify(errorText(error)); return false; }
    }
    function openRun(id) {
      if (destroyed || typeof id !== 'string') return false;
      const run = (runs() || []).find(value => value.id === id), job = active?.id === id ? active : null;
      if (!run && !job) { notify('UMAP 分析附件不存在或任务已取消'); return false; }
      try {
        build(); formError('');
        try { populate(active?.context || capture()); } catch (_) { context = null; setBusy(!!active); }
        pinned = run || {id:job.id, groupId:job.context.groupId, sourceId:job.context.sourceId};
        openDialog(); refreshRuns(run?.id || '');
        if (job) { clearResult(); showJobProgress(job); }
        else if (active) showJobProgress(active);
        else if (lastJob?.id === run.id) showJobProgress(lastJob);
        else ui.progressArea.hidden = true;
        // Attachment/job links open the requested view immediately; fresh
        // openUmap() deliberately keeps its settings-first focus behavior.
        const target = job ? ui.progressArea : ui.result;
        if (typeof target.scrollIntoView === 'function') target.scrollIntoView({block:'start', behavior:'instant'});
        return true;
      } catch (error) { formError(errorText(error)); notify(errorText(error)); return false; }
    }
    function destroy() {
      if (destroyed) return;
      cancel(); close(); cancelJobTimers(); destroyed = true;
      unlisten(listeners); unlisten(legendListeners); dialogHelper?.dispose(); dialogHelper = null;
      if (ui) { ui.dialog.remove(); ui.jobBar.remove(); } context = null; selectedRun = null; pinned = null; selection = [];
    }
    return {openUmap, openRun, attachments, close, cancel, destroy, selectClusters, clearSelection, getSelection, resetView, exportSelection};
  }
  const api = {create, toPlain, planSignature, defaultChannels, validateParameters, validateClusteringParameters,
    matchingRuns, plotOptions, drawPlot, colorOptions, clusteringOf, selectionOf, toCsv, validateGroupSources};
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  root.FacsAdvanced = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
