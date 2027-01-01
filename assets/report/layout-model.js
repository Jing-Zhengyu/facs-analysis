/* Pure layout-document geometry for the free-form figure canvas. No DOM, no
 * state object, no event engine. Browser: globalThis.FacsLayoutModel;
 * CommonJS: require('./layout-model.js').
 *
 * A layout is {version:1, items:[...]} stored per group on state.layouts.items.
 * Items are figures, statistics, free text or panel letters. Every item owns an
 * unscaled CSS-pixel box (x,y,w,h), a z-order, locked and hidden flags. Figure
 * items keep the same plot configuration as a plot-board panel plus display
 * style; a stat may attach to one figure. An applied layout adds blocks: one
 * box per sample whose contents are the template scaled to the block.
 *
 * All functions are pure: they clone what they change and return new values.
 */
(function (root) {
  'use strict';
  const VERSION = 1;
  const FAIL = 'Layout: ';
  const PAGE_PRESETS = Object.freeze({
    a4: Object.freeze({w: 1123, h: 794}),
    a3: Object.freeze({w: 1587, h: 1123}),
    letter: Object.freeze({w: 1056, h: 816}),
    square: Object.freeze({w: 900, h: 900})
  });
  const KINDS = Object.freeze(['figure', 'stat', 'text', 'letter', 'sample']);
  const SAMPLE_FAMILIES = Object.freeze(['sans', 'serif', 'mono']);
  const METRICS = Object.freeze(['count', 'percent_parent', 'percent_total', 'percent_reference',
    'median', 'mean', 'geometric_mean', 'cv', 'rcv', 'std', 'q01', 'q05', 'q25', 'q75', 'q95', 'q99']);
  const SAFE_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
  const UNSAFE = new Set(['__proto__', 'prototype', 'constructor']);

  function fail(message) { throw new Error(FAIL + message); }
  function own(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
  function record(value, label) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(label + ' must be an object');
    return value;
  }
  function num(value, label, positive) {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(label + ' must be a finite number');
    if (positive ? value <= 0 : value < 0) fail(label + ' must be ' + (positive ? 'positive' : 'nonnegative'));
    return value;
  }
  function snum(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(label + ' must be a finite number');
    return value;
  }
  function safeId(value, label) {
    if (typeof value !== 'string' || !SAFE_ID.test(value) || UNSAFE.has(value)) fail(label + ' must be a safe ID');
    return value;
  }
  function clone(value) {
    if (Array.isArray(value)) return value.map(clone);
    if (value && typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value)) {
        if (UNSAFE.has(key)) continue;
        out[key] = clone(value[key]);
      }
      return out;
    }
    return value;
  }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
  function color(value, fallback) {
    return typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)
      ? value : fallback;
  }
  function text(value, label) {
    if (typeof value !== 'string') fail(label + ' must be a string');
    return value;
  }

  function pageSize(preset, orientation = 'landscape', margin = 28) {
    const base = PAGE_PRESETS[preset] || PAGE_PRESETS.a4;
    const rotated = orientation === 'portrait' ? {w: base.h, h: base.w} : {w: base.w, h: base.h};
    num(margin, 'margin');
    return {w: rotated.w, h: rotated.h, margin};
  }

  function emptyLayouts() { return {version: VERSION, items: []}; }

  function nextId(prefix, used) {
    for (let n = 1; ; n++) if (!used.has(prefix + n)) return prefix + n;
  }

  function createLayout({groupId, name, page, id, usedIds = new Set()} = {}) {
    safeId(groupId, 'layout.groupId');
    return {
      id: safeId(id || nextId('layout-', usedIds), 'layout.id'),
      name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : '组图 1',
      groupId,
      page: {
        w: num(page?.w ?? PAGE_PRESETS.a4.w, 'page.w', true),
        h: num(page?.h ?? PAGE_PRESETS.a4.h, 'page.h', true),
        margin: num(page?.margin ?? 28, 'page.margin'),
        background: page?.background === 'transparent' ? 'transparent' : 'white',
        grid: num(page?.grid ?? 10, 'page.grid'),
        gridLines: page?.gridLines === true,
        snap: page?.snap !== false
      },
      options: {
        showGateNames: true,
        figureBackground: true,
        connectors: {on: true, style: 'curve', width: 1, arrow: false},
        letters: {size: 18, color: '#25313c', bold: true}
      },
      items: [],
      applied: null
    };
  }

  function baseItem(kind, box, used) {
    if (!KINDS.includes(kind)) fail('unknown item kind: ' + kind);
    return {
      id: safeId(box?.id || nextId(kind + '-', used), 'item.id'),
      kind,
      // Signed: the canvas is unbounded, so items may sit left of / above origin.
      x: snum(box?.x ?? 0, 'item.x'),
      y: snum(box?.y ?? 0, 'item.y'),
      w: num(box?.w ?? 240, 'item.w', true),
      h: num(box?.h ?? 240, 'item.h', true),
      z: Number.isInteger(box?.z) ? box.z : 1,
      locked: box?.locked === true,
      hidden: box?.hidden === true
    };
  }

  function figureItem(options = {}, used = new Set()) {
    const item = baseItem('figure', options, used);
    const plot = record(options.plot || {}, 'figure.plot');
    return {
      ...item,
      w: num(options.w ?? 260, 'figure.w', true),
      h: num(options.h ?? 260, 'figure.h', true),
      plot: {
        kind: plot.kind === 'umap' ? 'umap' : 'fcs',
        gate: typeof plot.gate === 'string' ? plot.gate : 'root',
        x: typeof plot.x === 'string' ? plot.x : '',
        y: typeof plot.y === 'string' ? plot.y : '',
        type: typeof plot.type === 'string' ? plot.type : 'dots',
        space: typeof plot.space === 'string' ? plot.space : 'transformed',
        ranges: record(plot.ranges || {}, 'figure.plot.ranges'),
        palette: typeof plot.palette === 'string' ? plot.palette : 'classic',
        runId: typeof plot.runId === 'string' ? plot.runId : undefined,
        dotPalette: typeof plot.dotPalette === 'string' ? plot.dotPalette : undefined,
        linePalette: typeof plot.linePalette === 'string' ? plot.linePalette : undefined
      },
      sample: typeof options.sample === 'string' && options.sample !== 'current' ? safeId(options.sample, 'figure.sample') : 'current',
      title: typeof options.title === 'string' ? options.title : '',
      showGate: options.showGate !== false,
      showPercent: options.showPercent !== false,
      style: {
        titleSize: num(options.style?.titleSize ?? 0, 'figure.titleSize'),
        axisSize: num(options.style?.axisSize ?? 0, 'figure.axisSize'),
        axisColor: color(options.style?.axisColor, ''),
        tickSize: num(options.style?.tickSize ?? 0, 'figure.tickSize'),
        tickColor: color(options.style?.tickColor, ''),
        labelSize: num(options.style?.labelSize ?? 0, 'figure.labelSize'),
        labelColor: color(options.style?.labelColor, ''),
        percentSize: num(options.style?.percentSize ?? 12, 'figure.percentSize'),
        percentColor: color(options.style?.percentColor, ''),
        xLabelOffset: snum(options.style?.xLabelOffset ?? 0, 'figure.xLabelOffset'),
        yLabelOffset: snum(options.style?.yLabelOffset ?? 0, 'figure.yLabelOffset')
      }
    };
  }

  function statDisplay(value, item = {}) {
    const source = value && typeof value === 'object' ? value : {};
    const integer = (candidate, fallback) => Number.isInteger(candidate) ? clamp(candidate, 0, 6) : fallback;
    return {
      showGate: source.showGate !== false,
      showMetric: source.showMetric !== false,
      showChannel: source.showChannel === true || (source.showChannel === undefined && !['count', 'percent_parent', 'percent_total', 'percent_reference'].includes(item.metric)), 
      label: typeof source.label === 'string' ? source.label.slice(0, 120) : '',
      valueMode: source.valueMode === 'fixed' ? 'fixed' : 'dynamic',
      fixedValue: typeof source.fixedValue === 'string' ? source.fixedValue.slice(0, 120) : '',
      intensityDigits: integer(source.intensityDigits, Number.isInteger(item.digits) ? clamp(item.digits, 0, 6) : 1),
      percentDigits: integer(source.percentDigits, 2),
      countDigits: integer(source.countDigits, 0)
    };
  }

  function statItem(options = {}, used = new Set()) {
    const item = baseItem('stat', {...options, w: options.w ?? 170, h: options.h ?? 24}, used);
    const metric = METRICS.includes(options.metric) ? options.metric : 'percent_parent';
    return {
      ...item,
      gate: typeof options.gate === 'string' ? options.gate : 'root',
      metric,
      channel: typeof options.channel === 'string' ? options.channel : '',
      denominator: typeof options.denominator === 'string' ? options.denominator : 'root',
      prefix: typeof options.prefix === 'string' ? options.prefix : '',
      digits: Number.isInteger(options.digits) ? clamp(options.digits, 0, 6) : 1,
      display: statDisplay(options.display, options),
      attach: typeof options.attach === 'string' ? safeId(options.attach, 'stat.attach') : null,
      size: num(options.size ?? 13, 'stat.size'),
      color: color(options.color, '#25313c'),
      bold: options.bold === true
    };
  }

  function textItem(options = {}, used = new Set()) {
    const item = baseItem('text', {...options, w: options.w ?? 220, h: options.h ?? 30}, used);
    return {
      ...item,
      text: text(options.text ?? '文字', 'text.text').slice(0, 500),
      size: num(options.size ?? 15, 'text.size'),
      color: color(options.color, '#25313c'),
      bold: options.bold === true,
      align: ['left', 'center', 'right'].includes(options.align) ? options.align : 'left'
    };
  }

  function letterItem(options = {}, used = new Set()) {
    const item = baseItem('letter', {...options, w: options.w ?? 30, h: options.h ?? 30}, used);
    return { ...item, label: typeof options.label === 'string' && options.label ? options.label.slice(0, 3) : 'A',
      size: num(options.size ?? 18, 'letter.size'), color: color(options.color, '#25313c'), bold: options.bold !== false };
  }

  // A sample-name label is dynamic per block, like a statistic: it shows the
  // name of the entry that owns the surrounding block (or the current sample in
  // template view), so one template captions every sample without editing each.
  function sampleDisplay(value) {
    const source = value && typeof value === 'object' ? value : {};
    return {showExtension: source.showExtension !== false, showGroup: source.showGroup === true};
  }

  function sampleItem(options = {}, used = new Set()) {
    const item = baseItem('sample', {...options, w: options.w ?? 220, h: options.h ?? 26}, used);
    return {
      ...item,
      sample: typeof options.sample === 'string' && options.sample !== 'current' ? safeId(options.sample, 'sample.sample') : 'current',
      prefix: typeof options.prefix === 'string' ? options.prefix.slice(0, 60) : '',
      display: sampleDisplay(options.display),
      size: num(options.size ?? 15, 'sample.size'),
      color: color(options.color, '#25313c'),
      bold: options.bold === true,
      family: SAMPLE_FAMILIES.includes(options.family) ? options.family : 'sans',
      align: ['left', 'center', 'right'].includes(options.align) ? options.align : 'left'
    };
  }

  function addItem(layout, kind, options = {}) {
    record(layout, 'layout');
    if (!Array.isArray(layout.items)) fail('layout.items must be an array');
    const used = new Set(layout.items.map(item => item.id));
    const item = kind === 'figure' ? figureItem(options, used)
      : kind === 'stat' ? statItem(options, used)
        : kind === 'text' ? textItem(options, used)
          : kind === 'sample' ? sampleItem(options, used)
            : letterItem(options, used);
    item.z = layout.items.reduce((top, other) => Math.max(top, other.z || 0), 0) + 1;
    const next = clone(layout);
    next.items.push(item);
    return {layout: next, item};
  }

  function updateItem(layout, itemId, patch) {
    record(layout, 'layout');
    const index = layout.items.findIndex(item => item.id === itemId);
    if (index < 0) fail('unknown item: ' + itemId);
    const next = clone(layout);
    const item = next.items[index];
    for (const [key, value] of Object.entries(record(patch, 'patch'))) {
      if (key === 'id' || key === 'kind') continue;
      if (key === 'style') item.style = {...item.style, ...record(value, 'style')};
      else if (key === 'plot') item.plot = {...item.plot, ...record(value, 'plot')};
      else item[key] = value;
    }
    if (finite(item.x) === false || finite(item.y) === false) fail('item.x/y must be finite');
    item.w = Math.max(24, num(item.w, 'item.w', true));
    item.h = Math.max(24, num(item.h, 'item.h', true));
    return {layout: next, item};
  }

  function removeItems(layout, ids) {
    record(layout, 'layout');
    const drop = new Set(ids);
    if (!drop.size) return clone(layout);
    const next = clone(layout);
    next.items = next.items.filter(item => !drop.has(item.id));
    next.items = next.items.map(item => item.attach && drop.has(item.attach) ? {...item, attach: null} : item);
    return next;
  }

  function raise(layout, ids, direction) {
    record(layout, 'layout');
    const picked = new Set(ids);
    const next = clone(layout);
    const sorted = [...next.items].sort((a, b) => (a.z || 0) - (b.z || 0));
    const order = direction === 'front' || direction === 'back' ? sorted : sorted;
    const chosen = order.filter(item => picked.has(item.id));
    const rest = order.filter(item => !picked.has(item.id));
    const composed = direction === 'front' ? [...rest, ...chosen]
      : direction === 'back' ? [...chosen, ...rest] : order;
    composed.forEach((item, index) => { item.z = index + 1; });
    return next;
  }

  function stepZ(layout, ids, delta) {
    record(layout, 'layout');
    const next = clone(layout);
    const sorted = [...next.items].sort((a, b) => (a.z || 0) - (b.z || 0));
    const index = new Map(sorted.map((item, position) => [item.id, position]));
    for (const id of ids) {
      const at = index.get(id);
      if (at === undefined) continue;
      const to = clamp(at + delta, 0, sorted.length - 1);
      if (to === at) continue;
      const [item] = sorted.splice(at, 1);
      sorted.splice(to, 0, item);
      index.clear(); sorted.forEach((entry, position) => index.set(entry.id, position));
    }
    sorted.forEach((item, position) => { item.z = position + 1; });
    return next;
  }

  function alignItems(layout, ids, mode) {
    record(layout, 'layout');
    const picked = layout.items.filter(item => ids.includes(item.id) && !item.locked);
    if (picked.length < 2) return clone(layout);
    const left = Math.min(...picked.map(item => item.x));
    const right = Math.max(...picked.map(item => item.x + item.w));
    const top = Math.min(...picked.map(item => item.y));
    const bottom = Math.max(...picked.map(item => item.y + item.h));
    const next = clone(layout);
    for (const item of next.items) {
      if (!ids.includes(item.id) || item.locked) continue;
      if (mode === 'left') item.x = left;
      else if (mode === 'right') item.x = right - item.w;
      else if (mode === 'hcenter') item.x = (left + right) / 2 - item.w / 2;
      else if (mode === 'top') item.y = top;
      else if (mode === 'bottom') item.y = bottom - item.h;
      else if (mode === 'vcenter') item.y = (top + bottom) / 2 - item.h / 2;
      else fail('unknown align mode: ' + mode);
    }
    return next;
  }

  function distributeItems(layout, ids, axis) {
    record(layout, 'layout');
    const picked = layout.items.filter(item => ids.includes(item.id) && !item.locked)
      .sort((a, b) => axis === 'y' ? a.y - b.y : a.x - b.x);
    if (picked.length < 3) return clone(layout);
    const start = axis === 'y' ? picked[0].y : picked[0].x;
    const last = picked[picked.length - 1];
    const end = axis === 'y' ? last.y + last.h : last.x + last.w;
    const span = end - start;
    const total = picked.reduce((sum, item) => sum + (axis === 'y' ? item.h : item.w), 0);
    const gap = (span - total) / (picked.length - 1);
    const next = clone(layout);
    const byId = new Map(next.items.map(item => [item.id, item]));
    let cursor = start;
    for (const item of picked) {
      const target = byId.get(item.id);
      if (axis === 'y') { target.y = cursor; cursor += target.h + gap; }
      else { target.x = cursor; cursor += target.w + gap; }
    }
    return next;
  }

  function sameSize(layout, ids, axis = 'both') {
    record(layout, 'layout');
    const picked = layout.items.filter(item => ids.includes(item.id) && !item.locked);
    if (picked.length < 2) return clone(layout);
    const w = picked[0].w, h = picked[0].h;
    const next = clone(layout);
    for (const item of next.items) {
      if (!ids.includes(item.id) || item.locked) continue;
      if (axis !== 'y') item.w = w;
      if (axis !== 'x') item.h = h;
    }
    return next;
  }

  function resizeRect(box, handle, dx, dy, aspect = box.w / box.h, minimum = 24) {
    const source = {...box}, ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : source.w / source.h;
    const right = source.x + source.w, bottom = source.y + source.h;
    const corner = handle.length === 2;
    const horizontal = handle.includes('e') || handle.includes('w');
    const vertical = handle.includes('n') || handle.includes('s');
    let w = source.w, h = source.h;
    if (corner) {
      const widthChange = horizontal ? (handle.includes('e') ? dx : -dx) : 0;
      const heightChange = vertical ? (handle.includes('s') ? dy : -dy) : 0;
      if (Math.abs(widthChange / Math.max(1, source.w)) >= Math.abs(heightChange / Math.max(1, source.h))) w = Math.max(minimum, source.w + widthChange);
      else w = Math.max(minimum, (source.h + heightChange) * ratio);
      h = w / ratio;
    } else if (horizontal) { w = Math.max(minimum, source.w + (handle.includes('e') ? dx : -dx)); h = w / ratio; }
    else if (vertical) { h = Math.max(minimum, source.h + (handle.includes('s') ? dy : -dy)); w = h * ratio; }
    const scale = Math.max(1, minimum / w, minimum / h);
    w *= scale; h *= scale;
    let x = source.x, y = source.y;
    if (handle.includes('w')) x = right - w;
    else if (!corner && !horizontal) x = source.x + (source.w - w) / 2;
    else if (corner && !handle.includes('e')) x = right - w;
    if (handle.includes('n')) y = bottom - h;
    else if (!corner && !vertical) y = source.y + (source.h - h) / 2;
    else if (corner && !handle.includes('s')) y = bottom - h;
    // Unbounded canvas: keep the minimum size but allow negative coordinates.
    return {x, y, w, h};
  }

  // Snap a dragged box to the page grid and to other elements' edges/centres.
  // Returns {x,y,guides:[{axis,position}]}. Threshold is in CSS pixels.
  function snapRect(rect, {page, grid = 10, others = [], threshold = 6, guides = true, minX = 0, minY = 0} = {}) {
    const width = rect.w, height = rect.h;
    const x = Math.max(minX, rect.x), y = Math.max(minY, rect.y);
    const lines = [];
    if (page) {
      lines.push({axis: 'x', position: 0}, {axis: 'x', position: page.w},
        {axis: 'y', position: 0}, {axis: 'y', position: page.h});
    }
    for (const other of others) {
      if (!other || (rect.id != null && other.id != null && other.id === rect.id)) continue;
      lines.push({axis: 'x', position: other.x}, {axis: 'x', position: other.x + other.w},
        {axis: 'x', position: other.x + other.w / 2},
        {axis: 'y', position: other.y}, {axis: 'y', position: other.y + other.h},
        {axis: 'y', position: other.y + other.h / 2});
    }
    const hit = [];
    if (guides) {
      for (const line of lines) {
        const edges = line.axis === 'x' ? [x, x + width / 2, x + width] : [y, y + height / 2, y + height];
        for (const edge of edges) {
          if (Math.abs(edge - line.position) <= threshold) hit.push({...line, edge, delta: line.position - edge});
        }
      }
    }
    const nearest = (axis, value, minimum) => hit.filter(item => item.axis === axis && value + item.delta >= minimum)
      .sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta))[0];
    const bestX = nearest('x', x, minX), bestY = nearest('y', y, minY);
    const snapped = (value, hit, minimum) => hit ? value + hit.delta : grid > 0 ? Math.max(minimum, Math.round(value / grid) * grid) : value;
    const snapX = snapped(x, bestX, minX), snapY = snapped(y, bestY, minY);
    return {x: snapX, y: snapY,
      guides: [bestX && {axis: bestX.axis, position: bestX.position},
        bestY && {axis: bestY.axis, position: bestY.position}].filter(Boolean)};
  }

  // Reading order: top band first, then left to right, with a 40 px row tolerance.
  function readingOrder(items) {
    return [...items].sort((a, b) => {
      if (Math.abs(a.y - b.y) > 40) return a.y - b.y;
      return a.x - b.x;
    });
  }

  function lettersFor(count, start = 0) {
    const out = [];
    for (let index = 0; index < count; index++) {
      let n = index + start, label = '';
      do { label = String.fromCharCode(65 + (n % 26)) + label; n = Math.floor(n / 26) - 1; } while (n >= 0);
      out.push(label);
    }
    return out;
  }

  // One page per sample becomes one block on a single canvas: a grid of blocks
  // sized to the template's page area, keeping gaps consistent.
  function blockGrid(count, {x = 0, y = 0, w, h, gap = 24, columns} = {}) {
    num(count, 'block count'); num(w, 'block width', true); num(h, 'block height', true);
    const perRow = Math.max(1, Math.floor(columns) || Math.max(1, Math.ceil(Math.sqrt(count))));
    const blocks = [];
    for (let index = 0; index < count; index++) {
      const column = index % perRow, row = Math.floor(index / perRow);
      blocks.push({x: x + column * (w + gap), y: y + row * (h + gap), w, h});
    }
    return blocks;
  }

  // Connector from the parent figure's gate area to the child figure title.
  function connectorPath(from, to, {style = 'curve'} = {}) {
    record(from, 'connector.from'); record(to, 'connector.to');
    const sx = snum(from.x, 'from.x'), sy = snum(from.y, 'from.y'), sw = num(from.w ?? 0, 'from.w');
    const tx = snum(to.x, 'to.x'), ty = snum(to.y, 'to.y');
    if (style === 'elbow') {
      const midY = (sy + ty) / 2;
      return `M ${round(sx)} ${round(sy)} L ${round(sx)} ${round(midY)} L ${round(tx)} ${round(midY)} L ${round(tx)} ${round(ty)}`;
    }
    const dx = Math.max(24, Math.min(160, Math.abs(tx - sx) / 2 + 24));
    const c1 = sx + (tx >= sx ? dx : -dx), c2 = tx + (tx >= sx ? -dx : dx);
    void sw;
    return `M ${round(sx)} ${round(sy)} C ${round(c1)} ${round(sy)} ${round(c2)} ${round(ty)} ${round(tx)} ${round(ty)}`;
  }

  function rectContains(rect, point, pad = 0) {
    return point.x > rect.x - pad && point.x < rect.x + rect.w + pad && point.y > rect.y - pad && point.y < rect.y + rect.h + pad;
  }
  function segmentClear(a, b, obstacles = [], pad = 8) {
    for (const rect of obstacles || []) {
      if (rectContains(rect, a, pad) || rectContains(rect, b, pad)) continue;
      const horizontal = Math.abs(a.y - b.y) < .01;
      const vertical = Math.abs(a.x - b.x) < .01;
      if (horizontal && a.y > rect.y - pad && a.y < rect.y + rect.h + pad && Math.max(a.x, b.x) > rect.x - pad && Math.min(a.x, b.x) < rect.x + rect.w + pad) return false;
      if (vertical && a.x > rect.x - pad && a.x < rect.x + rect.w + pad && Math.max(a.y, b.y) > rect.y - pad && Math.min(a.y, b.y) < rect.y + rect.h + pad) return false;
    }
    return true;
  }
  function routeConnector(from, to, {style = 'curve', parentRect = null, obstacles = [], clearance = 18, toNormal = null} = {}) {
    record(from, 'route.from'); record(to, 'route.to');
    const start = {x: snum(from.x, 'route.from.x'), y: snum(from.y, 'route.from.y')};
    const end = {x: snum(to.x, 'route.to.x'), y: snum(to.y, 'route.to.y')};
    // Route to a point just outside the child frame, then enter it square so the
    // line never runs along the axis frame it is supposed to touch.
    const outward = toNormal && (toNormal.x || toNormal.y) ? toNormal : null;
    const stop = outward
      ? {x: end.x + outward.x * Math.max(14, clearance), y: end.y + outward.y * Math.max(14, clearance)}
      : end;
    const rect = parentRect && record(parentRect, 'route.parentRect');
    let exit = start, routeStart = start;
    if (rect) {
      const center = {x: rect.x + rect.w / 2, y: rect.y + rect.h / 2};
      const dx = stop.x - center.x, dy = stop.y - center.y;
      const tx = dx ? (dx > 0 ? rect.x + rect.w - center.x : rect.x - center.x) / dx : Infinity;
      const ty = dy ? (dy > 0 ? rect.y + rect.h - center.y : rect.y - center.y) / dy : Infinity;
      const t = Math.min(Math.abs(tx), Math.abs(ty));
      exit = {x: center.x + dx * t, y: center.y + dy * t};
      if (style === 'curve') {
        const vx = exit.x - center.x, vy = exit.y - center.y, distance = Math.hypot(vx, vy);
        if (distance > .01) routeStart = {x: exit.x + vx / distance * (clearance + 1), y: exit.y + vy / distance * (clearance + 1)};
      }
    }
    const routeObstacles = (obstacles || []).filter(obstacle => obstacle && obstacle !== parentRect);
    if (style === 'curve' && rect) routeObstacles.push(rect);
    const safe = routeObstacles.map(obstacle => ({
      x: obstacle.x - clearance, y: obstacle.y - clearance,
      w: obstacle.w + clearance * 2, h: obstacle.h + clearance * 2
    }));
    const routeOrigin = style === 'curve' ? routeStart : exit;
    const xs = new Set([routeOrigin.x, stop.x]), ys = new Set([routeOrigin.y, stop.y]);
    for (const obstacle of safe) {
      xs.add(obstacle.x); xs.add(obstacle.x + obstacle.w);
      ys.add(obstacle.y); ys.add(obstacle.y + obstacle.h);
    }
    const nodes = [];
    for (const x of xs) for (const y of ys) {
      const point = {x, y};
      if (point.x === routeOrigin.x && point.y === routeOrigin.y || point.x === stop.x && point.y === stop.y || !safe.some(rect => rectContains(rect, point))) nodes.push(point);
    }
    const startIndex = nodes.findIndex(point => point.x === routeOrigin.x && point.y === routeOrigin.y);
    const endIndex = nodes.findIndex(point => point.x === stop.x && point.y === stop.y);
    const distances = nodes.map(() => Infinity), previous = nodes.map(() => -1), visited = new Set();
    distances[startIndex] = 0;
    while (visited.size < nodes.length) {
      let at = -1;
      for (let i = 0; i < nodes.length; i++) if (!visited.has(i) && (at < 0 || distances[i] < distances[at])) at = i;
      if (at < 0 || !Number.isFinite(distances[at]) || at === endIndex) break;
      visited.add(at);
      for (let i = 0; i < nodes.length; i++) {
        if (i === at || visited.has(i)) continue;
        const a = nodes[at], b = nodes[i];
        if (Math.abs(a.x - b.x) > .01 && Math.abs(a.y - b.y) > .01) continue;
        if (!segmentClear(a, b, safe, 0)) continue;
        const cost = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        if (distances[at] + cost < distances[i]) { distances[i] = distances[at] + cost; previous[i] = at; }
      }
    }
    let route = [];
    if (Number.isFinite(distances[endIndex])) {
      for (let at = endIndex; at >= 0; at = previous[at]) { route.push(nodes[at]); if (at === startIndex) break; }
      route.reverse();
    } else route = [routeOrigin, {x: routeOrigin.x, y: stop.y}, stop];
    if (style !== 'curve') {
      const points = [start, ...route.slice(1)];
      if (outward) points.push(end);
      return 'M ' + points.map((point, i) => `${i ? 'L ' : ''}${round(point.x)} ${round(point.y)}`).join(' ');
    }
    const points = [];
    const routePoints = rect && Math.hypot(exit.x - routeOrigin.x, exit.y - routeOrigin.y) > .01
      ? [start, exit, ...route]
      : [start, ...route];
    if (outward) routePoints.push(end);
    for (const point of routePoints) {
      const previous = points.at(-1);
      if (!previous || Math.hypot(point.x - previous.x, point.y - previous.y) > .01) points.push(point);
    }
    if (points.length < 2) return `M ${round(start.x)} ${round(start.y)}`;
    if (points.length === 2) return connectorPath(points[0], points[1], {style: 'curve'});
    // The visibility grid hugs obstacle clearance boxes and leaves staircases of
    // a few pixels; collapse them first, otherwise a rounded corner turns every
    // step into a visible wiggle.
    // The framed exit and the square entry stub are structural, so only the
    // routed body between them is simplified.
    const pins = [];
    if (rect && Math.hypot(exit.x - routeOrigin.x, exit.y - routeOrigin.y) > .01) pins.push(1);
    if (outward) pins.push(points.length - 2);
    const simplified = simplifyRoute(points, pins);
    if (simplified.length === 2) return connectorPath(simplified[0], simplified[1], {style: 'curve'});
    const length = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
    const d = [`M ${round(simplified[0].x)} ${round(simplified[0].y)}`];
    let last = simplified[0];
    for (let i = 1; i < simplified.length - 1; i++) {
      const prev = simplified[i - 1], corner = simplified[i], next = simplified[i + 1];
      const incoming = length(prev, corner), outgoing = length(corner, next);
      if (incoming <= .01 || outgoing <= .01) continue;
      const ux = (corner.x - prev.x) / incoming, uy = (corner.y - prev.y) / incoming;
      const vx = (next.x - corner.x) / outgoing, vy = (next.y - corner.y) / outgoing;
      const cross = ux * vy - uy * vx, dot = ux * vx + uy * vy;
      if (Math.abs(cross) < 1e-6 && dot > 0) {
        if (length(last, corner) > .01) d.push(`L ${round(corner.x)} ${round(corner.y)}`);
        last = corner;
        continue;
      }
      const radius = Math.min(18, incoming * .45, outgoing * .45);
      if (!Number.isFinite(radius) || radius <= .5) {
        if (length(last, corner) > .01) d.push(`L ${round(corner.x)} ${round(corner.y)}`);
        last = corner;
        continue;
      }
      const before = {x: corner.x - ux * radius, y: corner.y - uy * radius};
      const after = {x: corner.x + vx * radius, y: corner.y + vy * radius};
      if (length(last, before) > .01) d.push(`L ${round(before.x)} ${round(before.y)}`);
      const c1 = {x: before.x + ux * radius * .55, y: before.y + uy * radius * .55};
      const c2 = {x: after.x - vx * radius * .55, y: after.y - vy * radius * .55};
      d.push(`C ${round(c1.x)} ${round(c1.y)} ${round(c2.x)} ${round(c2.y)} ${round(after.x)} ${round(after.y)}`);
      last = after;
    }
    const destination = simplified.at(-1);
    if (length(last, destination) > .01) d.push(`L ${round(destination.x)} ${round(destination.y)}`);
    return d.join(' ');
  }

  // Two corners separated by only a few pixels cannot both be rounded; keeping
  // both leaves a pinched double bend, so the middle waypoint is dropped.
  function pruneShortHops(points, minimum = 24) {
    let current = points.slice();
    for (let changed = true; changed && current.length > 2;) {
      changed = false;
      for (let i = 1; i < current.length - 1; i++) {
        const span = Math.hypot(current[i].x - current[i - 1].x, current[i].y - current[i - 1].y);
        const next = Math.hypot(current[i + 1].x - current[i].x, current[i + 1].y - current[i].y);
        if (span < minimum || next < minimum) { current.splice(i, 1); changed = true; break; }
      }
    }
    return current;
  }

  // Douglas–Peucker over the routed polyline: keeps the first and last point and
  // any detour that is wider than the tolerance, so obstacles stay avoided.
  function simplifyWaypoints(points, tolerance = 9) {
    if (points.length < 3) return points.slice();
    const first = points[0], last = points.at(-1);
    const dx = last.x - first.x, dy = last.y - first.y, span = Math.hypot(dx, dy);
    let split = -1, worst = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const point = points[i];
      const offset = span < .01 ? Math.hypot(point.x - first.x, point.y - first.y)
        : Math.abs(dy * point.x - dx * point.y + last.x * first.y - last.y * first.x) / span;
      if (offset > worst) { worst = offset; split = i; }
    }
    if (split < 0 || worst <= tolerance) return [first, last];
    const head = simplifyWaypoints(points.slice(0, split + 1), tolerance);
    const tail = simplifyWaypoints(points.slice(split), tolerance);
    return [...head.slice(0, -1), ...tail];
  }

  // Simplifies each run between pinned waypoints on its own, so a pinned
  // parent-frame exit or square entry stub survives the cleanup.
  function simplifyRoute(points, pins = []) {
    const anchors = [...new Set(pins.filter(index => index > 0 && index < points.length - 1))].sort((a, b) => a - b);
    if (!anchors.length) return pruneShortHops(simplifyWaypoints(points));
    const result = [];
    let from = 0;
    for (const anchor of [...anchors, points.length - 1]) {
      const run = pruneShortHops(simplifyWaypoints(points.slice(from, anchor + 1)));
      for (const point of run) if (result.at(-1) !== point) result.push(point);
      from = anchor;
    }
    return result;
  }

  function round(value) { const n = Math.round(value * 100) / 100; return String(Object.is(n, -0) ? 0 : n); }

  function resolveTemplateGate(wanted, savedGate, names) {
    if (wanted === 'root' || (wanted === '全部事件' && savedGate === 'root')) return 'root';
    return names.get(wanted) || (wanted === '全部事件' ? 'root' : undefined);
  }

  // Match a template's figure items to another group's gates by display name.
  // Items whose gate is missing keep their slot and are reported as placeholder.
  function matchTemplate(template, {gateNames, entryIds} = {}) {
    record(template, 'template');
    const names = gateNames || new Map();
    const entries = entryIds || null;
    const items = [];
    const unresolved = [];
    for (const item of template.items || []) {
      const copy = clone(item);
      if (copy.kind === 'figure') {
        const gate = copy.missingGate || copy.gateName || copy.plot?.gate || 'root';
        const resolved = resolveTemplateGate(gate, copy.plot?.gate, names);
        if (!resolved) { unresolved.push(item.id); copy.missingGate = gate; copy.plot = {...copy.plot, gate: 'root'}; }
        else { copy.plot = {...copy.plot, gate: resolved}; delete copy.missingGate; }
        if (entries && copy.sample !== 'current' && !entries.has(copy.sample)) copy.sample = 'current';
      }
      if (copy.kind === 'sample' && entries && copy.sample !== 'current' && !entries.has(copy.sample)) copy.sample = 'current';
      items.push(copy);
    }
    return {items, unresolved};
  }

  // A template is a layout without a group: positions, page and styles stay,
  // figures remember their gate by name so another group can resolve it.
  function templateFromLayout(layout, nameForGate = () => null) {
    record(layout, 'layout');
    return {
      version: VERSION,
      name: String(layout.name || '组图').slice(0, 60),
      page: clone(layout.page),
      options: clone(layout.options),
      items: (layout.items || []).filter(item => item.kind === 'figure' || item.kind === 'text' || item.kind === 'letter' || item.kind === 'stat' || item.kind === 'sample')
        .map(item => {
          const copy = clone(item);
          if (copy.kind === 'figure') {
            const gate = copy.plot?.gate || 'root';
            copy.gateName = copy.missingGate || (gate === 'root' ? 'root' : nameForGate(gate) || gate);
          }
          if (copy.kind === 'stat') {
            for (const key of ['gate', 'denominator']) {
              const gate = copy[key] || 'root';
              copy[key + 'Name'] = gate === 'root' ? 'root' : nameForGate(gate) || gate;
            }
          }
          return copy;
        })
    };
  }

  function instantiateTemplate(template, {groupId, name, nameToId = new Map(), usedIds = new Set()} = {}) {
    safeId(groupId, 'layout.groupId');
    record(template, 'template');
    const layout = createLayout({groupId, name: name || template.name, page: template.page, usedIds});
    const ids = new Map();
    layout.options = clone(template.options || layout.options);
    const unresolved = [];
    for (const item of template.items || []) {
      if (!item || typeof item !== 'object' || !KINDS.includes(item.kind)) continue;
      const copy = clone(item);
      copy.id = nextId(copy.kind + '-', usedIds);
      usedIds.add(copy.id);
      ids.set(item.id, copy.id);
      if (copy.kind === 'stat') {
        for (const key of ['gate', 'denominator']) {
          if (!copy[key + 'Name'] || (key === 'denominator' && copy.metric !== 'percent_reference')) continue;
          const found = resolveTemplateGate(copy[key + 'Name'], copy[key], nameToId);
          if (!found) fail('统计量引用的群体在当前组不存在或有重名：' + copy[key + 'Name']);
          copy[key] = found;
        }
      }
      if (copy.kind === 'figure') {
        const wanted = copy.missingGate || copy.gateName || copy.plot?.gate || 'root';
        const resolved = resolveTemplateGate(wanted, copy.plot?.gate, nameToId);
        if (!resolved) { unresolved.push(wanted); copy.missingGate = wanted; copy.plot = {...(copy.plot || {}), gate: 'root'}; }
        else { copy.plot = {...copy.plot, gate: resolved}; delete copy.missingGate; }
      }
      layout.items.push(copy);
    }
    for (const item of layout.items) if (item.attach) item.attach = ids.get(item.attach) || null;
    return {layout, unresolved};
  }

  function normalizeLayouts(value, {groupIds, entryIds} = {}) {
    if (value === undefined || value === null) return emptyLayouts();
    if (typeof value !== 'object' || Array.isArray(value) || value.version !== VERSION) return emptyLayouts();
    const out = emptyLayouts();
    const seen = new Set();
    for (const raw of Array.isArray(value.items) ? value.items : []) {
      if (!raw || typeof raw !== 'object') continue;
      if (typeof raw.groupId !== 'string' || !SAFE_ID.test(raw.groupId)) continue;
      if (groupIds && !groupIds.has(raw.groupId)) continue;
      if (typeof raw.id !== 'string' || !SAFE_ID.test(raw.id) || seen.has(raw.id)) continue;
      let layout;
      try {
        layout = {
          id: raw.id,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.slice(0, 60) : '组图',
          groupId: raw.groupId,
          page: {
            w: num(raw.page?.w ?? PAGE_PRESETS.a4.w, 'page.w', true),
            h: num(raw.page?.h ?? PAGE_PRESETS.a4.h, 'page.h', true),
            margin: num(raw.page?.margin ?? 28, 'page.margin'),
            background: raw.page?.background === 'transparent' ? 'transparent' : 'white',
            grid: num(raw.page?.grid ?? 10, 'page.grid'),
            gridLines: raw.page?.gridLines === true,
            snap: raw.page?.snap !== false
          },
          options: {
            ...(raw.options?.publication ? {publication: publication(raw.options.publication)} : {}),
            showGateNames: raw.options?.showGateNames !== false,
            figureBackground: raw.options?.figureBackground !== false,
            connectors: {on: raw.options?.connectors?.on !== false,
              style: raw.options?.connectors?.style === 'elbow' ? 'elbow' : 'curve',
              width: num(raw.options?.connectors?.width ?? 1, 'connector width'),
              arrow: raw.options?.connectors?.arrow === true},
            letters: {size: num(raw.options?.letters?.size ?? 18, 'letter size'),
              color: color(raw.options?.letters?.color, '#25313c'),
              bold: raw.options?.letters?.bold !== false}
          },
          items: [],
          applied: null
        };
        for (const item of Array.isArray(raw.items) ? raw.items : []) {
          if (!item || typeof item !== 'object' || !KINDS.includes(item.kind)) continue;
          if (typeof item.id !== 'string' || !SAFE_ID.test(item.id)) continue;
          const box = {x: snum(item.x ?? 0, 'item.x'), y: snum(item.y ?? 0, 'item.y'),
            w: num(item.w ?? 120, 'item.w', true), h: num(item.h ?? 120, 'item.h', true)};
          const base = {id: item.id, kind: item.kind, ...box, z: Number.isInteger(item.z) ? item.z : 1,
            locked: item.locked === true, hidden: item.hidden === true};
          if (item.kind === 'figure') {
            const plot = clone(item.plot || {});
            const falseRootWarning = item.missingGate === '全部事件' && (plot.gate === 'root' || plot.gate === '全部事件');
            if (falseRootWarning) plot.gate = 'root';
            layout.items.push({...base, plot,
              sample: typeof item.sample === 'string' && entryIds && !entryIds.has(item.sample) ? 'current' : (item.sample || 'current'),
              title: typeof item.title === 'string' ? item.title : '',
              missingGate: !falseRootWarning && typeof item.missingGate === 'string' ? item.missingGate : undefined,
              showGate: item.showGate !== false, showPercent: item.showPercent !== false, style: rawStyle(item.style)});
          } else if (item.kind === 'stat') {
            layout.items.push({...base, gate: typeof item.gate === 'string' ? item.gate : 'root',
              metric: METRICS.includes(item.metric) ? item.metric : 'percent_parent',
              channel: typeof item.channel === 'string' ? item.channel : '',
              denominator: typeof item.denominator === 'string' ? item.denominator : 'root',
              prefix: typeof item.prefix === 'string' ? item.prefix : '',
              digits: Number.isInteger(item.digits) ? clamp(item.digits, 0, 6) : 1,
              display: statDisplay(item.display, item),
              attach: typeof item.attach === 'string' ? item.attach : null,
              size: num(item.size ?? 13, 'stat.size'), color: color(item.color, '#25313c'), bold: item.bold === true});
          } else if (item.kind === 'text') {
            layout.items.push({...base, text: String(item.text ?? '').slice(0, 500),
              size: num(item.size ?? 15, 'text.size'), color: color(item.color, '#25313c'),
              bold: item.bold === true, align: ['left', 'center', 'right'].includes(item.align) ? item.align : 'left'});
          } else if (item.kind === 'sample') {
            layout.items.push({...base,
              sample: typeof item.sample === 'string' && entryIds && !entryIds.has(item.sample) ? 'current' : (item.sample || 'current'),
              prefix: typeof item.prefix === 'string' ? item.prefix.slice(0, 60) : '',
              display: sampleDisplay(item.display),
              size: num(item.size ?? 15, 'sample.size'), color: color(item.color, '#25313c'),
              bold: item.bold === true, family: SAMPLE_FAMILIES.includes(item.family) ? item.family : 'sans',
              align: ['left', 'center', 'right'].includes(item.align) ? item.align : 'left'});
          } else {
            layout.items.push({...base, label: typeof item.label === 'string' && item.label ? item.label.slice(0, 3) : 'A',
              size: num(item.size ?? 18, 'letter.size'), color: color(item.color, '#25313c'), bold: item.bold !== false});
          }
        }
        if (raw.applied && Array.isArray(raw.applied.blocks)) {
          const blocks = [];
          for (const block of raw.applied.blocks) {
            if (!block || typeof block.entryId !== 'string' || !SAFE_ID.test(String(block.entryId))) continue;
            if (entryIds && !entryIds.has(block.entryId)) continue;
            blocks.push({entryId: block.entryId, x: snum(block.x ?? 0, 'block.x'), y: snum(block.y ?? 0, 'block.y'),
              w: num(block.w ?? 100, 'block.w', true), h: num(block.h ?? 100, 'block.h', true),
              z: Number.isInteger(block.z) ? block.z : 1});
          }
          if (blocks.length) {
            layout.applied = {blocks, at: num(raw.applied.at ?? 0, 'applied.at')};
            const grid = raw.applied.grid && typeof raw.applied.grid === 'object' ? raw.applied.grid : null;
            if (grid) layout.applied.grid = {
              rows: Math.max(1, Math.round(num(grid.rows ?? 1, 'grid.rows', true))),
              cols: Math.max(1, Math.round(num(grid.cols ?? 1, 'grid.cols', true))),
              gapX: snum(grid.gapX ?? 24, 'grid.gapX'),
              gapY: snum(grid.gapY ?? 24, 'grid.gapY')
            };
          }
        }
        seen.add(layout.id);
        out.items.push(layout);
      } catch (error) { /* Drop one malformed layout, keep the rest. */ }
    }
    return out;
  }

  function rawStyle(style) {
    const source = style && typeof style === 'object' ? style : {};
    return {
      titleSize: num(source.titleSize ?? 0, 'style.titleSize'),
      axisSize: num(source.axisSize ?? 0, 'style.axisSize'),
      axisColor: color(source.axisColor, ''),
      tickSize: num(source.tickSize ?? 0, 'style.tickSize'),
      tickColor: color(source.tickColor, ''),
      labelSize: num(source.labelSize ?? 0, 'style.labelSize'),
      labelColor: color(source.labelColor, ''),
      percentSize: num(source.percentSize ?? 12, 'style.percentSize'),
      percentColor: color(source.percentColor, ''),
      xLabelOffset: snum(source.xLabelOffset ?? 0, 'style.xLabelOffset'),
      yLabelOffset: snum(source.yLabelOffset ?? 0, 'style.yLabelOffset')
    };
  }

  // Physical sizes belong to output, never to normalized sample coordinates.
  function publication(value = {}) {
    const bounded = (v, low, high, fallback) => finite(v) ? clamp(v, low, high) : fallback;
    return {enabled: value.enabled === true, width: bounded(value.width, 10, 1200, 180),
      height: bounded(value.height, 10, 1200, 120), pt: bounded(value.pt, 0, 72, 0),
      dpi: bounded(value.dpi, 72, 1200, 300)};
  }

  function printFrame(w, h, settings) {
    const p = publication(settings);
    if (!p.enabled) return {width:w, height:h, x:0, y:0, scale:1, font:0};
    const width = p.width * 96 / 25.4, height = p.height * 96 / 25.4;
    const scale = Math.min(width / w, height / h);
    return {width, height, x:(width-w*scale)/2, y:(height-h*scale)/2, scale,
      font:p.pt * 96 / 72 / scale, physical:p};
  }

  // Import only portable visual settings. A template has no event data or
  // sample context. Unknown geometry and partial documents fail atomically.
  function readTemplate(source) {
    const failTemplate = () => fail('模板版本、元素或尺寸无效');
    if (source?.version !== VERSION || !Array.isArray(source.items) || source.items.length > 2000) failTemplate();
    const raw = clone(source), seen = new Set();
    for (const item of raw.items) {
      if (!item || !KINDS.includes(item.kind) || seen.has(item.id)) failTemplate();
      seen.add(safeId(item.id,'item.id'));
      if (![item.x,item.y,item.w,item.h].every(finite) || Math.abs(item.x)>1e6 || Math.abs(item.y)>1e6 ||
          item.w > 32768 || item.h > 32768 || item.w<=0 || item.h<=0) failTemplate();
      if (item.kind === 'figure') {
        if (typeof item.plot?.gate !== 'string' || item.w * item.h > 16e6) failTemplate();
        item.plot = figureItem({plot:item.plot}).plot;
      }
      if (item.kind === 'stat' && !METRICS.includes(item.metric)) failTemplate();
    }
    const layout = normalizeLayouts({version: VERSION, items:[{...raw,id:'portable',groupId:'portable',applied:null}]}).items[0];
    if (!layout || layout.items.length!==raw.items.length) failTemplate();
    layout.items.forEach((item,i) => {
      if (item.kind==='figure' || item.kind==='sample') item.sample='current';
      for (const k of ['gateName','denominatorName']) {
        if (typeof raw.items[i][k] === 'string') item[k] = raw.items[i][k];
      }
      if (item.kind==='stat' && item.attach && !layout.items.some(f=>f.id===item.attach && f.kind==='figure')) failTemplate();
    });
    return {version:VERSION,name:layout.name,page:layout.page,options:layout.options,items:layout.items,
      favorite:raw.favorite===true};
  }

  // Find nearest neighbours whose spans overlap on the perpendicular axis.
  function nearestGaps(box, others) {
    const best = {};
    for (const other of others) {
      for (const axis of ['x','y']) {
        const [size,cross,extent] = axis==='x' ? ['w','y','h'] : ['h','x','w'];
        const low = Math.max(box[cross],other[cross]);
        const high = Math.min(box[cross]+box[extent],other[cross]+other[extent]);
        if (low >= high) continue;
        const [a,b] = box[axis] < other[axis] ? [box,other] : [other,box];
        const from = a[axis]+a[size], gap = b[axis]-from;
        if (gap<=0 || (best[axis] && best[axis].gap<=gap)) continue;
        best[axis] = {axis,from,gap,cross:(low+high)/2};
      }
    }
    return Object.values(best);
  }

  function pruneLayouts(value, groupIds) {
    const next = normalizeLayouts(value, {groupIds});
    return next;
  }

  const api = {VERSION, PAGE_PRESETS, KINDS, METRICS, pageSize, emptyLayouts, createLayout,
    templateFromLayout, instantiateTemplate, readTemplate, publication, printFrame, nearestGaps,
    figureItem, statItem, textItem, letterItem, sampleItem, sampleDisplay, addItem, updateItem, removeItems, raise, stepZ,
    alignItems, distributeItems, sameSize, snapRect, readingOrder, lettersFor, blockGrid,
    connectorPath, routeConnector, resizeRect, matchTemplate, normalizeLayouts, pruneLayouts, clone, color};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FacsLayoutModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
