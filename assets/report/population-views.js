/* Pure display identities for population previews. No events, gate evaluation, or DOM.
 * CommonJS: require('./population-views.js'); browser: FacsPopulationViews.
 *
 * Stored in group view.populationViews, version 1:
 *   items: [{id, populationId, view}], gateParentView: {childGateId: displayId}.
 * The first item of each population is its primary display; subsequent items are
 * alternative views of that SAME population. IDs survive renaming and JSON saves.
 * Every API returns fresh JSON and never writes to the plan, gateViews, or input.
 *
 * normalize(model, gates, gateViews={}, options={}) -> model (repair + migration)
 * ensure(model, populationId, view, gates, gateViews={}, options={})
 *   -> {model, id, created}; equality uses effective displayed axes/ranges/type/
 *      transform signature, ignoring hidden histogram Y and unrelated ranges.
 * setStyle(model, displayId, patch) -> model (existing display; strict style-only
 *   patch: colormap, dotPalette, linePalette, histMode; no identity/geometry edits)
 * link(model, childGateId, displayId, gates) -> model (checks actual parent)
 * rename(model, oldPopulationId, newPopulationId) -> model (IDs stay unchanged)
 * prune(model, gates) -> model (no migration; drop invalid references)
 * project(model, gates, gateViews={}, options={}) -> {model, nodes, edges}
 *
 * options: resolveChannel(ch) -> physical PnN, rangeFor(ch, view) -> default
 * display range, definitionView(g) -> derived fallback, fallbackView/rootView.
 * Stored snapshots keep all valid ranges and palette/histogram settings; these
 * callbacks affect equality/projection only, never rewrite the saved axes.
 */
(function (root) {
  'use strict';
  const own = (v, key) => Object.prototype.hasOwnProperty.call(v, key);
  const unsafe = new Set(['__proto__', 'constructor', 'prototype']);
  const types = new Set(['density', 'contour', 'dots', 'histogram']);
  const dotPalettes = new Set(['blue', 'teal', 'purple', 'orange', 'gray']);
  const linePalettes = new Set(['auto', 'blue', 'teal', 'purple', 'orange', 'gray']);
  const styleValues = {colormap: new Set(['classic', 'viridis', 'gray']), dotPalette: dotPalettes,
    linePalette: linePalettes, densityStyle: new Set(['thumbnail', 'native']), histMode: new Set(['count', 'mode'])};
  const validId = v => typeof v === 'string' && !!v.trim() && !unsafe.has(v);
  const record = v => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === null || Object.getPrototypeOf(p) === null;
  };
  function fail(text) { throw new Error('Population views: ' + text); }
  // Model data is persisted JSON. Accessors, exotic objects and cyclic records
  // are rejected rather than executed/coerced while recovering malformed models.
  function json(v, stack = new Set()) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (!v || typeof v !== 'object' || (!Array.isArray(v) && !record(v)) || stack.has(v)) fail('expected acyclic JSON data');
    stack.add(v);
    const result = Array.isArray(v) ? [] : {};
    for (const key of Array.isArray(v) ? Array.from({length: v.length}, (_, i) => String(i)) : Object.keys(v)) {
      if (unsafe.has(key)) fail('unsafe JSON key');
      const d = Object.getOwnPropertyDescriptor(v, key);
      if (!d || !own(d, 'value')) fail('accessors and sparse arrays are not JSON data');
      if (d.value !== undefined) result[key] = json(d.value, stack);
      else if (Array.isArray(v)) fail('undefined array value');
    }
    stack.delete(v);
    return result;
  }
  function attempt(v) { try { return json(v); } catch (_) { return null; } }
  const range = v => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number' && Number.isFinite(x)) && v[0] < v[1];
  function snapshot(value) {
    if (!record(value)) return null;
    const v = attempt(value);
    if (!v) return null;
    const out = {ranges: {}};
    for (const axis of ['x', 'y']) if (validId(v[axis])) out[axis] = v[axis];
    if (types.has(v.type)) out.type = v.type;
    if (dotPalettes.has(v.dotPalette)) out.dotPalette = v.dotPalette;
    if (linePalettes.has(v.linePalette)) out.linePalette = v.linePalette;
    if (['thumbnail', 'native'].includes(v.densityStyle)) out.densityStyle = v.densityStyle;
    if (record(v.ranges)) for (const [ch, limits] of Object.entries(v.ranges)) if (validId(ch) && range(limits)) out.ranges[ch] = limits.slice();
    for (const key of ['colormap', 'histMode', 'transformSignature', 'viewOrigin']) {
      if (typeof v[key] === 'string') out[key] = v[key];
    }
    return out;
  }
  const complete = v => !!v && validId(v.x) && types.has(v.type) && (v.type === 'histogram' || validId(v.y));
  function index(gates) {
    if (!Array.isArray(gates)) fail('gates must be an array');
    const all = new Map();
    for (const g of gates) {
      if (!record(g) || !validId(g.id) || g.id === 'root' || all.has(g.id)) fail('gates need unique safe IDs');
      if (g.parent !== undefined && !validId(g.parent)) fail('gate parent must be a safe ID');
      all.set(g.id, g);
    }
    const logical = new Map([...all].filter(([, g]) => !g.ui_internal));
    return {all, logical};
  }
  function empty() { return {version: 1, items: [], gateParentView: {}}; }
  function read(model) {
    const out = empty();
    if (!record(model)) return out;
    const v = attempt(model);
    if (!v || v.version !== 1 || !Array.isArray(v.items)) return out;
    const ids = new Set();
    for (const item of v.items) {
      if (!record(item) || !validId(item.id) || !validId(item.populationId) || ids.has(item.id)) continue;
      if ((item.id === 'root') !== (item.populationId === 'root' && !out.items.some(i => i.populationId === 'root'))) {
        // Only the first root display owns the Tree.layout reserved root ID.
        if (item.id === 'root' || (item.populationId === 'root' && !out.items.some(i => i.populationId === 'root'))) continue;
      }
      const view = snapshot(item.view);
      if (!complete(view) && item.populationId !== 'root') continue;
      if (!view) continue;
      ids.add(item.id);
      const entry = {id: item.id, populationId: item.populationId, view};
      // Alternative displays carry their own UI name; the primary display keeps
      // showing the live population name and never stores one.
      if (typeof item.name === 'string' && item.name.trim()) entry.name = item.name.trim().slice(0, 80);
      out.items.push(entry);
    }
    if (record(v.gateParentView)) for (const [gateId, displayId] of Object.entries(v.gateParentView)) {
      if (validId(gateId) && validId(displayId)) out.gateParentView[gateId] = displayId;
    }
    return out;
  }
  function physical(ch, options) {
    if (typeof options.resolveChannel === 'function') {
      try { const value = options.resolveChannel(ch); if (validId(value)) return value; } catch (_) { /* unresolved snapshots stay comparable by name */ }
    }
    return ch;
  }
  function effectiveRange(v, ch, options) {
    const target = physical(ch, options);
    // Exact physical key wins over any aliases that happen to be retained.
    if (range(v.ranges?.[target])) return v.ranges[target];
    if (range(v.ranges?.[ch])) return v.ranges[ch];
    for (const [key, limits] of Object.entries(v.ranges || {})) if (physical(key, options) === target && range(limits)) return limits;
    if (typeof options.rangeFor === 'function') {
      try { const limits = options.rangeFor(target, v); if (range(limits)) return limits; } catch (_) { /* unknown old range stays unknown */ }
    }
    return null;
  }
  function canonical(v) {
    if (v && typeof v === 'object' && !Array.isArray(v)) return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])]));
    return Array.isArray(v) ? v.map(canonical) : v;
  }
  function transformKey(v, axes, options) {
    if (typeof v.transformSignature !== 'string') return null;
    try {
      const parsed = JSON.parse(v.transformSignature);
      if (!record(parsed)) return v.transformSignature;
      const byChannel = new Map();
      for (const [ch, spec] of Object.entries(parsed)) byChannel.set(physical(ch, options), canonical(spec));
      // Only transforms of displayed dimensions affect display equality. Missing
      // signatures remain distinct from known defaults; no old history is guessed.
      return axes.map(ch => byChannel.get(ch) ?? null);
    } catch (_) { return v.transformSignature; }
  }
  function key(v, options) {
    const axes = [physical(v.x, options), ...(v.type === 'histogram' ? [] : [physical(v.y, options)])];
    return JSON.stringify([v.type, axes, [effectiveRange(v, v.x, options), ...(v.type === 'histogram' ? [] : [effectiveRange(v, v.y, options)])], transformKey(v, axes, options)]);
  }
  function primary(model, populationId) { return model.items.find(i => i.populationId === populationId); }
  function nextId(model, ix, preferred) {
    const used = new Set([...model.items.map(i => i.id), ...ix.all.keys(), 'root']);
    if (preferred && !model.items.some(i => i.id === preferred)) return preferred;
    let n = 1;
    while (used.has('view-' + n)) n++;
    return 'view-' + n;
  }
  function fallback(g, ix, options) {
    const base = snapshot(options.fallbackView) || {ranges: {}};
    let derived = null;
    if (typeof options.definitionView === 'function') {
      try { derived = snapshot(options.definitionView(g)); } catch (_) { /* use recoverable gate dimensions below */ }
    }
    const shape = g.ui_exclusion ? ix.all.get(g.ui_exclusion.boundaryId) || g : g;
    const ds = (Array.isArray(shape.dimensions) ? shape.dimensions : []).map(d => d?.channel).filter(validId);
    const out = derived || {...base, ranges: {...base.ranges}, x: ds[0] || base.x, y: ds[1] || base.y, type: ds.length === 1 ? 'histogram' : base.type || 'density'};
    out.viewOrigin = 'derived';
    return out;
  }
  function retained(model, ix) {
    const out = read(model);
    out.items = out.items.filter(i => i.populationId === 'root' || ix.logical.has(i.populationId));
    const byDisplay = new Map(out.items.map(i => [i.id, i]));
    for (const [childId, displayId] of Object.entries(out.gateParentView)) {
      const child = ix.logical.get(childId), parent = byDisplay.get(displayId);
      if (!child || !parent || parent.populationId !== (child.parent || 'root')) delete out.gateParentView[childId];
    }
    return out;
  }
  function insert(model, populationId, view, ix, options) {
    const existing = model.items.find(i => i.populationId === populationId && key(i.view, options) === key(view, options));
    if (existing) return {id: existing.id, created: false};
    const item = {id: nextId(model, ix), populationId, view: json(view)};
    model.items.push(item);
    return {id: item.id, created: true, item};
  }
  function prune(model, gates) { return retained(model, index(gates)); }
  function normalize(model, gates, gateViews = {}, options = {}) {
    const ix = index(gates), out = retained(model, ix);
    if (!primary(out, 'root')) out.items.unshift({id: 'root', populationId: 'root', view: snapshot(options.rootView || options.fallbackView) || {ranges: {}, viewOrigin: 'derived'}});
    for (const [populationId, g] of ix.logical) {
      if (primary(out, populationId)) continue;
      const saved = record(gateViews) && own(gateViews, populationId) ? snapshot(gateViews[populationId]) : null;
      const view = complete(saved) ? saved : fallback(g, ix, options);
      if (!complete(view)) continue;
      out.items.push({id: nextId(out, ix, populationId), populationId, view});
    }
    // Recover only views saved when a child was defined. ui.views/current axes
    // are navigation state, not evidence of an earlier child creation display.
    for (const [childId, g] of ix.logical) {
      if (own(out.gateParentView, childId)) continue;
      const saved = record(gateViews) && own(gateViews, childId) ? snapshot(gateViews[childId]) : null;
      if (!complete(saved) || saved.viewOrigin === 'derived') continue;
      const parentId = g.parent || 'root', first = primary(out, parentId);
      if (!first) continue;
      if (parentId === 'root' && !complete(first.view)) {
        first.view = json(saved);
        out.gateParentView[childId] = first.id;
      } else out.gateParentView[childId] = insert(out, parentId, saved, ix, options).id;
    }
    return out;
  }
  function ensure(model, populationId, value, gates, gateViews = {}, options = {}) {
    const ix = index(gates);
    if (populationId !== 'root' && !ix.logical.has(populationId)) fail('unknown logical population: ' + populationId);
    const view = snapshot(value);
    if (!complete(view)) fail('view needs displayed axes and a supported plot type');
    const out = normalize(model, gates, gateViews, options), first = primary(out, populationId);
    if (!first) {
      const id = nextId(out, ix, populationId);
      out.items.push({id, populationId, view});
      return {model: out, id, created: true};
    }
    if (populationId === 'root' && !complete(first.view)) {
      first.view = view;
      return {model: out, id: first.id, created: false};
    }
    return {model: out, ...insert(out, populationId, view, ix, options)};
  }
  function setStyle(model, displayId, patch) {
    if (!validId(displayId)) fail('display ID must be a safe ID');
    if (!record(patch)) fail('style patch must be an object');
    const clean = {};
    for (const field of Reflect.ownKeys(patch)) {
      if (typeof field !== 'string' || !own(styleValues, field)) fail('unsupported style field: ' + String(field));
      const d = Object.getOwnPropertyDescriptor(patch, field);
      if (!d || !own(d, 'value')) fail('style patch must not contain accessors');
      if (!styleValues[field].has(d.value)) fail('invalid ' + field);
      clean[field] = d.value;
    }
    // Clone directly, without read/normalize: styling never repairs, migrates,
    // adds or drops a display, nor updates a child's creation-time snapshot.
    if (!record(model)) fail('style update needs a population view model');
    const out = json(model);
    if (out.version !== 1 || !Array.isArray(out.items)) fail('style update needs a version 1 population view model');
    const matches = out.items.filter(item => record(item) && item.id === displayId);
    if (matches.length !== 1 || !validId(matches[0].populationId) || !record(matches[0].view)) fail('unknown or invalid display: ' + displayId);
    Object.assign(matches[0].view, clean);
    return out;
  }
  function link(model, childGateId, displayId, gates) {
    const ix = index(gates), out = retained(model, ix), child = ix.logical.get(childGateId), parent = out.items.find(i => i.id === displayId);
    if (!child) fail('unknown logical child: ' + childGateId);
    if (!parent || parent.populationId !== (child.parent || 'root')) fail('display must belong to the actual biological parent');
    out.gateParentView[childGateId] = displayId;
    return out;
  }
  function rename(model, oldPopulationId, newPopulationId) {
    if (!validId(oldPopulationId) || !validId(newPopulationId) || oldPopulationId === 'root' || newPopulationId === 'root') fail('rename needs safe non-root population IDs');
    const out = read(model);
    if (oldPopulationId === newPopulationId) return out;
    if (out.items.some(i => i.populationId === newPopulationId) || own(out.gateParentView, newPopulationId)) fail('rename target already exists');
    for (const item of out.items) if (item.populationId === oldPopulationId) item.populationId = newPopulationId;
    if (own(out.gateParentView, oldPopulationId)) {
      out.gateParentView[newPopulationId] = out.gateParentView[oldPopulationId];
      delete out.gateParentView[oldPopulationId];
    }
    return out;
  }
  function matchesAxes(g, view, ix, options) {
    if (!g) return false;
    const shape = g.ui_exclusion ? ix.all.get(g.ui_exclusion.boundaryId) || g : g;
    if (!['rectangle', 'polygon', 'ellipse', 'quadrant'].includes(shape.type)) return false;
    const axes = [physical(view.x, options), ...(view.type === 'histogram' ? [] : [physical(view.y, options)])];
    const ds = (shape.dimensions || []).map(d => physical(d.channel, options));
    return ds.length === axes.length && axes.every(ch => ds.includes(ch));
  }
  function matchingChildren(populationId, view, ix, options) {
    return [...ix.logical.values()].filter(g => (g.parent || 'root') === populationId && matchesAxes(g, view, ix, options)).map(g => g.id);
  }
  function project(model, gates, gateViews = {}, options = {}) {
    const ix = index(gates), normalized = normalize(model, gates, gateViews, options);
    const first = new Map();
    for (const item of normalized.items) if (!first.has(item.populationId)) first.set(item.populationId, item);
    const depths = new Map([['root', 0]]);
    function depth(populationId, path = new Set()) {
      if (depths.has(populationId)) return depths.get(populationId);
      if (path.has(populationId)) fail('cyclic biological parents');
      const g = ix.logical.get(populationId);
      if (!g) fail('missing logical parent: ' + populationId);
      path.add(populationId);
      const result = depth(g.parent || 'root', path) + 1;
      path.delete(populationId); depths.set(populationId, result);
      return result;
    }
    const used = new Set(Object.values(normalized.gateParentView));
    const nodes = [];
    for (const item of normalized.items) {
      const isPrimary = first.get(item.populationId) === item, isRoot = item.populationId === 'root';
      // Alternative root displays are real cards too: an axes change on a
      // locked root population has to stay visible so it can be dragged.
      if (isRoot && !isPrimary && !used.has(item.id) && item.view?.viewOrigin !== 'derived') continue;
      const g = ix.logical.get(item.populationId), parentId = g?.parent || 'root';
      const parentDisplayId = isRoot ? null : normalized.gateParentView[item.populationId] || first.get(parentId)?.id;
      if (!isRoot && !parentDisplayId) fail('missing logical parent display: ' + parentId);
      const kind = isRoot ? (isPrimary ? 'root' : 'root-view') : isPrimary ? 'gate' : 'view';
      const previewParent = item.populationId;
      const previewGateId = null;
      const overlays = matchingChildren(item.populationId, item.view, ix, options);
      nodes.push({id: item.id, displayId: item.id, name: item.name || null, populationId: item.populationId, kind, view: json(item.view), gateId: g?.id || null,
        parent: parentDisplayId, parentDisplayId, depth: depth(item.populationId), previewParent, previewGateId,
        preview: {parent: previewParent, gateId: previewGateId, ownGateId: matchesAxes(g, item.view, ix, options) ? g.id : null, overlayGateIds: overlays}});
    }
    // Biological depth, rather than display edges, controls columns. Root source
    // cards also live at depth zero and never make a new biological population.
    nodes.sort((a, b) => a.depth - b.depth);
    const edges = nodes.filter(n => n.parentDisplayId !== null).map(n => ({from: n.parentDisplayId, to: n.id}));
    return {model: normalized, nodes, edges};
  }
  function viewKey(value, options = {}) {
    const view = snapshot(value);
    if (!complete(view)) fail('view needs displayed axes and a supported plot type');
    return key(view, options);
  }
  const api = {normalize, ensure, setStyle, link, rename, prune, project, viewKey};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FacsPopulationViews = api;
})(globalThis);
