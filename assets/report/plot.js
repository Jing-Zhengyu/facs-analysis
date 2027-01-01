/* Offline FACS plotting. No dependencies, network, event handlers or attached DOM.
 * Coordinates and ranges are already transformed; transforms only label raw units.
 * Public: draw(ctx, CSSWidth, CSSHeight, options), svg(w,h,options,gates=[]),
 * drawSavedScatter(ctx,w,h,options) -> draw mapping with zero-mask axes, then
 * clipped 2 CSS px saved pointColors/pointAlphas, dim rows first. Offscale rows
 * are skipped; caller owns canvas sizing/DPR. isCompact(w,h) -> w<380 || h<260.
 * ticks([lo,hi], transform, count=6) -> {value,position,label}[],
 * palette(name, t) -> CSS color; palette(name) -> 256 CSS colors; layout(w,h,opts).
 * preview:true|{fontScale:1} opts into compact preview-only display metrics;
 * previewMetrics(opts) -> recommended {width,height,padding,fonts,tickLength}.
 * previewSize() -> fixed near-square CSS dimensions; neither helper reads data.
 * dotPalettes() -> fresh {value,label} choices; pointStyle(finiteCount,options)
 * -> {count,alpha,diameter,color,dotPalette}. Only dots reads dotPalette.
 * linePalettes() -> fresh {value,label} choices including auto; lineColor(options)
 * -> CSS hex from linePalette + dark, or validated color (#2563eb fallback) for
 * auto/missing/unknown. Only contour/histogram base ink reads linePalette.
 * draw().axisLabels.{x,y} reports actual fitted text/font/center/availableWidth/
 * measured width/bounds; owners should use this directly for label overlays.
 * Dots/density/highlights share RGBA pixels with SVG PNG and DOM-free fallback.
 * All finite parent events are used. Offscale values are clamped to edge bins /
 * event pixels, counted separately, and never silently discarded or sampled.
 * Histogram finiteness uses x only. histMax is the displayed y maximum: peak
 * count (at least 1), or 100 in mode. Mapping functions use transformed x/y;
 * histogram mapping uses count or percent-of-parent-maximum for y.
 */
(function (root) {
  'use strict';

  const VERSION = '1.2.0';
  const NS = 'http://www.w3.org/2000/svg';
  const FONT = 'Segoe UI, Microsoft YaHei, Arial, sans-serif';
  const TYPES = ['density', 'contour', 'dots', 'histogram'];
  const STOPS = {
    classic: [[0, 0, 0, 255], [.25, 0, 255, 255], [.5, 0, 205, 0], [.75, 255, 255, 0], [1, 255, 0, 0]],
    viridis: [[0, 68, 1, 84], [.2, 65, 68, 135], [.4, 42, 120, 142], [.6, 34, 168, 132], [.8, 122, 209, 81], [1, 253, 231, 37]],
    gray: [[0, 210, 210, 210], [1, 24, 24, 24]]
  };
  // FlowJo 10.6.2 classic pseudocolor: HSV hue 240°→0° in 50 discrete levels,
  // each channel truncated (floor), matching the exported flow-cytometry plots.
  const FLOWJO_CLASSIC_LEVELS = (() => {
    const out = [];
    for (let k = 0; k < 50; k++) {
      const sector = (240 - 240 * k / 49) / 60;
      let r = 0, g = 0, b = 0;
      if (sector >= 3) { g = (4 - sector) * 255; b = 255; }
      else if (sector >= 2) { g = 255; b = (sector - 2) * 255; }
      else if (sector >= 1) { r = (2 - sector) * 255; g = 255; }
      else { r = 255; g = sector * 255; }
      out.push([Math.floor(r), Math.floor(g), Math.floor(b)]);
    }
    return out;
  })();
  const DOT_PALETTES = {
    blue: {label:'Blue', light:'#1d4ed8', dark:'#60a5fa'},
    teal: {label:'Teal', light:'#0f766e', dark:'#2dd4bf'},
    purple: {label:'Purple', light:'#7e22ce', dark:'#c084fc'},
    orange: {label:'Orange', light:'#c2410c', dark:'#fb923c'},
    gray: {label:'Gray', light:'#4b5563', dark:'#d1d5db'}
  };
  const LUTS = Object.create(null);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const finite = Number.isFinite;
  let svgSerial = 0;

  function color(value, fallback) {
    return typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)
      ? value : fallback;
  }

  function rgb(value) {
    let hex = color(value, '#2563eb').slice(1);
    if (hex.length < 5) hex = hex.split('').map(c => c + c).join('');
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
  }

  function paletteRGB(name) {
    name = Object.prototype.hasOwnProperty.call(STOPS, name) ? name : 'classic';
    if (LUTS[name]) return LUTS[name];
    // Classic keeps its 256-entry public shape for legends and existing callers,
    // but each entry resolves to one of the 50 discrete FlowJo levels.
    if (name === 'classic') {
      const lut = [];
      for (let i = 0; i < 256; i++) lut.push(FLOWJO_CLASSIC_LEVELS[Math.min(49, Math.floor(49 * i / 255))]);
      LUTS[name] = lut;
      return lut;
    }
    const stops = STOPS[name], lut = [];
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let j = 1;
      while (j < stops.length - 1 && t > stops[j][0]) j++;
      const a = stops[j - 1], b = stops[j], f = (t - a[0]) / (b[0] - a[0]);
      lut.push([1, 2, 3].map(k => Math.round(a[k] + f * (b[k] - a[k]))));
    }
    LUTS[name] = lut;
    return lut;
  }

  function palette(name, t) {
    if (name === 'classic' && t !== undefined) {
      const level = FLOWJO_CLASSIC_LEVELS[Math.min(49, Math.floor(clamp(Number(t) || 0, 0, 1) * 49))];
      return 'rgb(' + level.join(',') + ')';
    }
    const lut = paletteRGB(name);
    const css = c => 'rgb(' + c.join(',') + ')';
    return t === undefined ? lut.map(css) : css(lut[Math.round(clamp(Number(t) || 0, 0, 1) * 255)]);
  }

  function dotPalettes() {
    return Object.keys(DOT_PALETTES).map(value => ({value, label:DOT_PALETTES[value].label}));
  }

  function linePalettes() {
    return [{value:'auto', label:'Auto'}, ...dotPalettes()];
  }

  function lineColor(options) {
    const o = options || {};
    return Object.prototype.hasOwnProperty.call(DOT_PALETTES, o.linePalette)
      ? DOT_PALETTES[o.linePalette][o.dark ? 'dark' : 'light'] : color(o.color, '#2563eb');
  }

  function pointStyle(count, options) {
    const o = options || {};
    count = finite(count) && count > 0 ? Math.floor(count) : 0;
    const name = Object.prototype.hasOwnProperty.call(DOT_PALETTES, o.dotPalette) ? o.dotPalette : 'blue';
    const [alpha, diameter] = count <= 10 ? [.94, 3] : count <= 100 ? [.90, 2.8]
      : count <= 1000 ? [.84, 2.4] : count <= 10000 ? [.68, 1.9] : [.55, 1.5];
    return {count, alpha:count ? alpha : 0, diameter, color:DOT_PALETTES[name][o.dark ? 'dark' : 'light'], dotPalette:name};
  }

  function escapeXML(value) {
    return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }

  function size(value) {
    return finite(Number(value)) ? Math.max(1, Number(value)) : 400;
  }

  function validRange(value) {
    if (!value) return [0, 1];
    const a = Number(value[0]), b = Number(value[1]);
    if (!finite(a) || !finite(b) || b < a) throw new RangeError('Plot ranges must be finite and ascending.');
    if (a === b) {
      const d = Math.abs(a) * .01 || 1;
      const lo = a - d, hi = b + d;
      return [finite(lo) ? lo : a, finite(hi) ? hi : b];
    }
    return [a, b];
  }

  function fraction(v, range) {
    const span = range[1] - range[0];
    return finite(span) ? (v - range[0]) / span : (v / 2 - range[0] / 2) / (range[1] / 2 - range[0] / 2);
  }

  function interpolate(range, t) {
    return range[0] * (1 - t) + range[1] * t;
  }

  function isCompact(w, h) { return w < 380 || h < 260; }

  function gateStyle(dark, palette = 'auto') {
    const colors = {
      indigo:['#414fc0','#adbaff'],
      pine:['#096858','#78dfc3'],
      iris:['#7641ac','#d3adff'],
      clay:['#a6412b','#ffa990'],
      slate:['#395065','#c0d1e1'],
      auto:['#0074a6','#63c6ed'],teal:['#087f78','#68d9c7'],violet:['#7155a8','#baa4ee'],rose:['#ad4c72','#ed9cbc']};
    const pair = Object.prototype.hasOwnProperty.call(colors, palette) ? colors[palette] : colors.auto;
    const stroke = pair[dark ? 1 : 0];
    return {stroke, fill:stroke + (dark ? '24' : '18'), label:stroke, background:dark ? '#142330f2' : '#fffffff2'};
  }

  function previewSize() { return {width:242, height:232}; }

  function previewMetrics(options) {
    const o = options || {}, preview = o.preview && typeof o.preview === 'object' ? o.preview : {};
    const requested = preview.fontScale == null ? o.fontScale : preview.fontScale;
    // Scaling affects labels only. At low tree zoom the owner may use 1 / zoom;
    // never multiply the data, ranges, masks, or gate geometry by this factor.
    const fontScale = finite(Number(requested)) && Number(requested) > 0 ? clamp(Number(requested), .5, preview.fillSpace ? 1.25 : 3) : 1;
    if (preview.fillSpace) {
      const fonts = {min:8,tick:9 * fontScale,axis:10 * fontScale,title:12 * fontScale,subtitle:10 * fontScale};
      const header = (o.title ? fonts.title + 4 : 0) + (o.subtitle ? fonts.subtitle + 4 : 0);
      return {...previewSize(),fontScale,fonts,tickLength:3,padding:{left:Math.ceil(40 * fontScale),right:8,top:6 + header,bottom:Math.ceil(34 * fontScale)}};
    }
    const fonts = {min:Math.max(8, 8 * fontScale), tick:Math.max(8, 10 * fontScale), axis:Math.max(8, 12 * fontScale),
      title:Math.max(8, 12 * fontScale), subtitle:Math.max(8, 10 * fontScale)};
    const title = String(o.title == null ? '' : o.title).trim().length > 0;
    const subtitle = String(o.subtitle == null ? '' : o.subtitle).trim().length > 0;
    // Keep enough room for readable y ticks + rotated axis label. Blank headers
    // reserve only half a tick's height, rather than a phantom title/subtitle.
    const tickLength = 4, header = (title ? fonts.title + 4 : 0) + (subtitle ? fonts.subtitle + 4 : 0);
    const padding = {left:Math.max(42, Math.ceil(fonts.axis + 2.2 * fonts.tick + 8)),
      right:Math.max(10, Math.ceil(fonts.tick)), top:Math.ceil(fonts.tick / 2 + 3 + header),
      bottom:Math.max(36, Math.ceil(tickLength + fonts.tick + fonts.axis + 10))};
    return {...previewSize(), fontScale, fonts, padding, tickLength};
  }

  // Presentation only: retain the existing classic fallback for missing/unknown
  // colormaps. Saved scatter, other graph types and dark themes keep their style.
  function lightClassicDensity(options) {
    const o = options || {};
    return (o.type || 'density') === 'density' && !o.dark && o.colormap !== 'gray' && o.colormap !== 'viridis';
  }

  function classicTickLabel(tick, transform, range) {
    const v = tick.value;
    return !nonlinear(transform, range) && Math.abs(v) >= 1000
      ? (v < 0 ? '−' : '') + String(Number((Math.abs(v) / 1000).toPrecision(7))) + 'K' : tick.label;
  }

  function classicPadding(options, padding, fs, axisSize, tickLength) {
    if (!lightClassicDensity(options) || options.preview?.fillSpace) return padding;
    const labels = ticks(validRange(options.yRange), options.yTransform, 6)
      .map(t => classicTickLabel(t, options.yTransform, validRange(options.yRange)));
    const chars = Math.max(1, ...labels.map(t => Array.from(t).length));
    return {...padding, left:Math.max(padding.left, Math.ceil(axisSize + chars * fs * .65 + tickLength + 14)),
      right:Math.max(padding.right, Math.ceil(fs * 2)),
      bottom:Math.max(padding.bottom, Math.ceil(tickLength + fs + axisSize + 15))};
  }

  function layout(w, h, options) {
    w = size(w); h = size(h); options = options || {};
    if (options.overview) {
      // Keep a square data region and reserve the trailing column for the population readout.
      const room=Math.max(1,w-61), side=Math.max(1,Math.min(room,h-6));
      const left=3+(room-side)/2,top=(h-side)/2;
      return {left,top,width:side,height:side,right:left+side,bottom:top+side};
    }
    if (options.preview) {
      const metrics = previewMetrics(options);
      const p = classicPadding(options, metrics.padding, metrics.fonts.tick, metrics.fonts.axis, metrics.tickLength);
      // Only very small caller-supplied canvases compress margins. Recommended
      // previews use the full padding and a square plot region on both renderers.
      const sx = Math.min(1, w / 180), sy = Math.min(1, h / 180);
      const aw = Math.max(1, w - (p.left + p.right) * sx), ah = Math.max(1, h - (p.top + p.bottom) * sy);
      const side = Math.min(aw, ah), left = p.left * sx + (aw - side) / 2, top = p.top * sy + (ah - side) / 2;
      return {left, top, width:side, height:side, right:left + side, bottom:top + side};
    }
    const compact = !!options.compact, sx = Math.min(1, w / 180), sy = Math.min(1, h / 180);
    const requestedAxis = finite(Number(options.axisFontSize)) && Number(options.axisFontSize) > 0 ? Number(options.axisFontSize) : 0;
    const axisSize = requestedAxis || (compact ? 11 : 13);
    const padding = classicPadding(options, {left:compact ? 44 : 70, right:compact ? 14 : 24,
      top:options.subtitle ? (compact ? 42 : 50) : (compact ? 26 : 32), bottom:compact ? 40 : 62},
      compact ? 10 : 12, axisSize, compact ? 4 : 5);
    const l = padding.left * sx, r = padding.right * sx;
    const t = padding.top * sy, b = padding.bottom * sy;
    const aw = Math.max(1, w - l - r), ah = Math.max(1, h - t - b), side = Math.min(aw, ah);
    const left = l + (aw - side) / 2, top = t + (ah - side) / 2;
    return {left, top, width: side, height: side, right: left + side, bottom: top + side};
  }

  function callTransform(transform, method, value) {
    if (!transform || typeof transform[method] !== 'function') return value;
    try {
      const v = transform[method](value);
      return typeof v === 'number' ? v : NaN;
    } catch (_) { return NaN; }
  }

  function nonlinear(transform, range) {
    if (!transform) return false;
    const spec = transform.spec;
    const kind = String((spec && typeof spec === 'object' ? spec.type : spec) || transform.type || transform.key || '').toLowerCase();
    if (/^(linear|identity|none|raw)$/.test(kind)) return false;
    if (/(log|biex|asinh|hyper|fasinh)/.test(kind)) return true;
    // Unknown engine keys are permitted: detect nonlinearity from the inverse,
    // rather than assuming that every transform object is logarithmic.
    const a = callTransform(transform, 'inverse', range[0]);
    const b = callTransform(transform, 'inverse', range[1]);
    if (!finite(a) || !finite(b)) return true;
    const tolerance = Math.max(1, Math.abs(a), Math.abs(b)) * 1e-6;
    // Quarter probes also detect symmetric signed transforms (whose midpoint
    // is exactly zero and therefore indistinguishable from linear at .5).
    return [.25, .5, .75].some(t => {
      const v = callTransform(transform, 'inverse', interpolate(range, t));
      return finite(v) && Math.abs(v - (a * (1 - t) + b * t)) > tolerance;
    });
  }

  function superscript(value) {
    const chars = {'-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹'};
    return String(value).split('').map(c => chars[c] || c).join('');
  }

  function formatTick(value, powers) {
    if (!finite(value)) return '';
    if (value === 0 || Object.is(value, -0)) return '0';
    const sign = value < 0 ? '−' : '', a = Math.abs(value), exp = Math.log10(a), e = Math.round(exp);
    if (powers && Math.abs(exp - e) < 1e-9) return sign + '10' + superscript(e);
    if (a >= 1e6 || a < .001) {
      const parts = a.toExponential(2).split('e');
      const k = Number(parts[1]), mantissa = Number(parts[0]);
      return sign + (mantissa === 1 ? '' : mantissa + '×') + '10' + superscript(k);
    }
    return sign + String(Number(a.toPrecision(7)));
  }

  function niceValues(a, b, count) {
    const span = b - a;
    if (!(span > 0) || !finite(span)) return [a, a / 2 + b / 2, b].filter(finite);
    const raw = span / Math.max(1, count - 1), unit = Math.pow(10, Math.floor(Math.log10(raw)));
    if (!(unit > 0)) return [a, b];
    const q = raw / unit, step = (q <= 1 ? 1 : q <= 2 ? 2 : q <= 2.5 ? 2.5 : q <= 5 ? 5 : 10) * unit;
    const start = Math.ceil(a / step - 1e-10), out = [];
    for (let i = 0; i < 100; i++) {
      const v = Number(((start + i) * step).toPrecision(14));
      if (v > b + step * 1e-9) break;
      if (v >= a - step * 1e-9) out.push(v === 0 ? 0 : v);
    }
    return out.length ? out : [a, b];
  }

  function ticks(range, transform, count, fourth) {
    // Also accept ticks(lo, hi, count, transform) and ticks(lo, hi, transform, count).
    if (typeof range === 'number') {
      const a = range, b = transform, third = count;
      range = [a, b];
      transform = typeof third === 'object' ? third : fourth;
      count = typeof third === 'number' ? third : fourth;
    }
    range = validRange(range);
    count = clamp(Math.round(Number(count) || 6), 2, 16);
    let a = callTransform(transform, 'inverse', range[0]), b = callTransform(transform, 'inverse', range[1]);
    const powers = nonlinear(transform, range);
    const make = value => {
      const position = callTransform(transform, 'forward', value), f = fraction(position, range);
      return finite(position) && f >= -1e-9 && f <= 1 + 1e-9
        ? {value, position, label: formatTick(value, powers)} : null;
    };
    if (!finite(a) || !finite(b)) {
      return niceValues(range[0], range[1], count).map(position => ({
        value: callTransform(transform, 'inverse', position), position
      })).filter(t => finite(t.value)).map(t => ({value: t.value, position: t.position, label: formatTick(t.value, powers)}));
    }
    if (a > b) { const temp = a; a = b; b = temp; }
    if (!powers) return niceValues(a, b, count).map(make).filter(Boolean).sort((u, v) => u.position - v.position);

    const candidates = [], used = new Set();
    function add(v, priority) {
      if (v < a || v > b || used.has(v)) return;
      const tick = make(v);
      if (tick) { tick.priority = priority; candidates.push(tick); used.add(v); }
    }
    if (a <= 0 && b >= 0) add(0, 10000);
    const maxAbs = Math.max(Math.abs(a), Math.abs(b));
    const minAbs = a > 0 ? a : b < 0 ? Math.abs(b) : 0;
    const high = maxAbs > 0 ? Math.min(308, Math.ceil(Math.log10(maxAbs))) : 0;
    const low = Math.max(-323, minAbs > 0 ? Math.floor(Math.log10(minAbs)) : high - 20);
    for (let e = high; e >= low; e--) {
      const v = Math.pow(10, e);
      add(v, 1000 + e); add(-v, 1000 + e);
    }
    // Narrow log ranges can contain no full decades; include 2 and 5 then
    // ordinary raw-unit ticks instead of returning an unlabelled axis.
    if (candidates.length < 2) {
      for (let e = high; e >= low; e--) {
        const v = Math.pow(10, e);
        for (const m of [2, 5]) { add(m * v, e); add(-m * v, e); }
      }
      if (candidates.length < 2) niceValues(a, b, count).forEach(v => add(v, -1000));
    }
    candidates.sort((u, v) => v.priority - u.priority || u.position - v.position);
    // Preserve a nearby negative decade beside zero in the Logicle linear
    // region; axes() does the final text-width collision check in CSS pixels.
    const selected = [], gap = .34 / Math.max(2, count - 1);
    for (const t of candidates) {
      if (selected.every(s => Math.abs(fraction(t.position, range) - fraction(s.position, range)) >= gap)) selected.push(t);
      if (selected.length >= count + 1) break;
    }
    if (!selected.length) return [make(a), make(b)].filter(Boolean);
    return selected.sort((u, v) => u.position - v.position).map(t => ({value: t.value, position: t.position, label: t.label}));
  }

  function accumulatePlot(x, y, mask, highlight, n, xr, yr, gridSize, grid, counts, bins, highBins) {
    let finiteCount = 0, offscaleCount = 0, highlightCount = 0;
    for (let i = 0; i < n; i++) {
      if (mask && mask[i] !== 1) continue;
      const xv = x[i], yv = bins ? 0 : y[i];
      if (!finite(xv) || !finite(yv)) continue;
      finiteCount++;
      if (highlight && highlight[i] === 1) highlightCount++;
      if (xv < xr[0] || xv > xr[1] || (!bins && (yv < yr[0] || yv > yr[1]))) offscaleCount++;
      const fx = clamp(fraction(xv, xr), 0, 1);
      if (bins) {
        const j = Math.min(255, Math.floor(fx * 256));
        bins[j]++;
        if (highBins && highlight[i] === 1) highBins[j]++;
      } else if (grid || counts) {
        const fy = clamp(1 - fraction(yv, yr), 0, 1);
        if (grid) {
          const gx = Math.min(gridSize - 1, Math.floor(fx * gridSize));
          const gy = Math.min(gridSize - 1, Math.floor(fy * gridSize));
          grid[gy * gridSize + gx]++;
        }
        if (counts) counts[nearestCell(fx, fy)]++;
      }
    }
    return {finiteCount, offscaleCount, highlightCount};
  }

  // Worker thumbnail only. Use the renderer's own accumulation and FlowJo
  // budget/tie rules. The classic light path draws only occupied nearest cells.
  function makePreviewProduct(o) {
    const histogram = o.type === 'histogram';
    if (!histogram && (!lightClassicDensity(o) || o.highlight)) return null;
    const n = histogram ? o.x.length : Math.min(o.x.length, o.y.length);
    // Retain full columns when the fixed-size product won't be smaller, or
    // density would need the classic renderer's float32 reference fallback.
    if (histogram ? n < 128 || n > 0xffffffff : n < 4096 || n >= 16777216) return null;
    const xr = validRange(o.xRange), yr = histogram ? [0, 1] : validRange(o.yRange);
    const bins = histogram ? new Uint32Array(256) : null;
    const highBins = histogram && o.highlight ? new Uint32Array(256) : null;
    const counts = histogram ? null : new Uint32Array(65536);
    const totals = accumulatePlot(o.x, o.y, o.mask, o.highlight, n, xr, yr, 0, null, counts, bins, highBins);
    const product = {type:o.type, xr, yr, ...totals};
    if (histogram) return {...product, bins, highBins};
    const levelFor = classicLevels(counts, totals.finiteCount);
    const ranks = new Uint8Array(counts.length);
    for (let p = 0; p < counts.length; p++) if (counts[p]) ranks[p] = 1 + levelFor[counts[p]];
    return {...product, ranks};
  }

  function prepare(w, h, options) {
    const o = options || {}, type = o.type || 'density';
    if (TYPES.indexOf(type) < 0) throw new RangeError('Unknown FACS plot type: ' + type);
    const histogram = type === 'histogram', x = o.x || [], y = o.y || [], mask = o.mask, highlight = o.highlight;
    const xr = validRange(o.xRange), yr = histogram ? [0, 1] : validRange(o.yRange);
    const n = histogram ? x.length : Math.min(x.length, y.length);
    const gridSize = type === 'density' ? 256 : type === 'contour' ? 128 : 0;
    // Classic density (light or dark) colors from nearest-cell counts, gathered
    // here in the same pass over the events instead of a second pass per draw.
    // The floor grid, its smoothing and densityMax stay part of the result (a frozen
    // numerical contract), even where light classic coloring does not read them.
    const classic = type === 'density' && o.colormap !== 'gray' && o.colormap !== 'viridis';
    const product = o.plotProduct;
    if (product && (product.type !== type || product.xr[0] !== xr[0] || product.xr[1] !== xr[1]
      || product.yr[0] !== yr[0] || product.yr[1] !== yr[1]
      || !(histogram ? product.bins?.length === 256 : lightClassicDensity(o) && !highlight && product.ranks?.length === 65536))) {
      throw new RangeError('Incompatible FACS preview product.');
    }
    const grid = !product && gridSize ? new Float64Array(gridSize * gridSize) : null;
    const counts = !product && classic ? new Uint32Array(65536) : null;
    const bins = histogram ? product?.bins || new Float64Array(256) : null;
    const highBins = histogram ? product ? product.highBins : highlight ? new Float64Array(256) : null : null;
    const {finiteCount, offscaleCount, highlightCount} = product || accumulatePlot(x, y, mask, highlight, n, xr, yr, gridSize, grid, counts, bins, highBins);
    let peak = 0;
    if (bins) for (let i = 0; i < bins.length; i++) peak = Math.max(peak, bins[i]);
    const mode = o.histMode === 'mode', histMax = histogram ? (mode ? 100 : Math.max(1, peak)) : 0;
    const rect = layout(w, h, o), actualYR = histogram ? [0, histMax] : yr;
    const m = {
      o, w: size(w), h: size(h), type, histogram, x, y, mask, highlight, n, xr, yr: actualYR,
      rect, finiteCount, offscaleCount, highlightCount, bins, highBins, peak, histMax,
      mode, gridSize, grid, counts, smooth: null, levels: null,
      background: o.background || (o.dark ? '#111827' : '#ffffff'),
      foreground: o.dark ? '#e5e7eb' : '#243244',
      muted: o.dark ? '#bdcbd8' : '#415769',
      border: o.dark ? '#778497' : '#778497',
      baseColor: type === 'contour' || histogram ? lineColor(o) : color(o.color, '#2563eb'),
      highlightColor: color(o.highlightColor, color(o.color, '#e24a33'))
    };
    m.toPixel = point => [rect.left + fraction(point[0], xr) * rect.width,
      rect.bottom - fraction(point.length > 1 ? point[1] : 0, actualYR) * rect.height];
    m.fromPixel = point => [interpolate(xr, (point[0] - rect.left) / rect.width),
      interpolate(actualYR, (rect.bottom - point[1]) / rect.height)];
    if (grid) {
      m.smooth = smoothGrid(grid, gridSize, type === 'contour' ? 2 : 1);
      let max = 0;
      for (let i = 0; i < m.smooth.length; i++) max = Math.max(max, m.smooth[i]);
      m.densityMax = max;
      if (type === 'contour') m.levels = probabilityLevels(m.smooth);
    }
    return m;
  }

  function eachEvent(m, callback) {
    for (let i = 0; i < m.n; i++) {
      if (m.mask && m.mask[i] !== 1) continue;
      const xv = m.x[i], yv = m.histogram ? 0 : m.y[i];
      if (!finite(xv) || !finite(yv)) continue;
      callback(clamp(fraction(xv, m.xr), 0, 1), m.histogram ? 0 : clamp(1 - fraction(yv, m.yr), 0, 1), i);
    }
  }

  function smoothGrid(input, n, iterations) {
    let src = input;
    const kernel = [1, 4, 6, 4, 1];
    const mirror = v => v < 0 ? -v - 1 : v >= n ? 2 * n - v - 1 : v;
    const temp = new Float64Array(n * n);
    // Interior taps are unrolled; every sum still starts at 0 and adds the five
    // weighted taps in the same order, so the result is bit-identical.
    for (let pass = 0; pass < iterations; pass++) {
      const dest = new Float64Array(n * n);
      for (let y = 0; y < n; y++) {
        const row = y * n;
        for (let x = 0; x < n; x++) {
          let sum = 0;
          if (x >= 2 && x < n - 2) {
            const i = row + x;
            sum += 1 * src[i - 2]; sum += 4 * src[i - 1]; sum += 6 * src[i]; sum += 4 * src[i + 1]; sum += 1 * src[i + 2];
          } else for (let d = -2; d <= 2; d++) sum += kernel[d + 2] * src[row + mirror(x + d)];
          temp[row + x] = sum / 16;
        }
      }
      for (let y = 0; y < n; y++) {
        const inner = y >= 2 && y < n - 2;
        for (let x = 0; x < n; x++) {
          let sum = 0;
          if (inner) {
            const i = y * n + x;
            sum += 1 * temp[i - 2 * n]; sum += 4 * temp[i - n]; sum += 6 * temp[i]; sum += 4 * temp[i + n]; sum += 1 * temp[i + 2 * n];
          } else for (let d = -2; d <= 2; d++) sum += kernel[d + 2] * temp[mirror(y + d) * n + x];
          dest[y * n + x] = sum / 16;
        }
      }
      src = dest;
    }
    return src;
  }

  function sampleDensity(m, fx, fy) {
    const n = m.gridSize, x = clamp(fx * n - .5, 0, n - 1), y = clamp(fy * n - .5, 0, n - 1);
    const a = Math.floor(x), b = Math.floor(y), ax = x - a, by = y - b;
    const a1 = Math.min(n - 1, a + 1), b1 = Math.min(n - 1, b + 1), g = m.smooth;
    return (g[b * n + a] * (1 - ax) + g[b * n + a1] * ax) * (1 - by)
      + (g[b1 * n + a] * (1 - ax) + g[b1 * n + a1] * ax) * by;
  }

  function probabilityLevels(grid) {
    const sorted = Array.from(grid).filter(v => v > 0).sort((a, b) => b - a);
    let total = 0;
    for (const v of sorted) total += v;
    if (!(total > 0)) return [];
    const out = [], targets = [.1, .2, .3, .4, .5, .6, .7, .8, .9, .98];
    let sum = 0, index = 0;
    for (const probability of targets) {
      while (index < sorted.length && sum < probability * total) sum += sorted[index++];
      const threshold = sorted[Math.max(0, index - 1)];
      if (!out.length || Math.abs(threshold - out[out.length - 1].threshold) > Math.max(1e-12, threshold * 1e-9)) {
        out.push({probability, threshold});
      }
    }
    return out;
  }

  const MARCH = [[], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], null, [[0, 2]], [[3, 2]],
    [[2, 3]], [[0, 2]], null, [[1, 2]], [[1, 3]], [[0, 1]], [[0, 3]], []];

  function contourSegments(m, threshold) {
    const n = m.gridSize, g = m.smooth, segments = [];
    const get = (x, y) => x < 0 || x >= n || y < 0 || y >= n ? 0 : g[y * n + x];
    for (let y = -1; y < n; y++) for (let x = -1; x < n; x++) {
      const v = [get(x, y), get(x + 1, y), get(x + 1, y + 1), get(x, y + 1)];
      const code = (v[0] >= threshold ? 1 : 0) | (v[1] >= threshold ? 2 : 0)
        | (v[2] >= threshold ? 4 : 0) | (v[3] >= threshold ? 8 : 0);
      if (!code || code === 15) continue;
      let edges = MARCH[code];
      if (!edges) {
        const q = (v[0] - threshold) * (v[2] - threshold) - (v[1] - threshold) * (v[3] - threshold);
        edges = q >= 0 ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]];
      }
      const corners = [[x + .5, y + .5], [x + 1.5, y + .5], [x + 1.5, y + 1.5], [x + .5, y + 1.5]];
      const point = edge => {
        const j = (edge + 1) % 4, denom = v[j] - v[edge];
        const t = denom ? clamp((threshold - v[edge]) / denom, 0, 1) : .5;
        return [(corners[edge][0] + t * (corners[j][0] - corners[edge][0])) / n,
          (corners[edge][1] + t * (corners[j][1] - corners[edge][1])) / n];
      };
      for (const pair of edges) {
        const p = point(pair[0]), q = point(pair[1]);
        if (p[0] !== q[0] || p[1] !== q[1]) segments.push([p[0], p[1], q[0], q[1]]);
      }
    }
    return segments;
  }

  function makeCanvas(w, h, reference) {
    try {
      const doc = reference && reference.canvas && reference.canvas.ownerDocument || root.document;
      let canvas;
      if (doc && typeof doc.createElement === 'function') canvas = doc.createElement('canvas');
      else if (typeof root.OffscreenCanvas === 'function') canvas = new root.OffscreenCanvas(w, h);
      if (!canvas) return null;
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      return ctx ? {canvas, ctx} : null;
    } catch (_) { return null; }
  }

  function blankImage(m) {
    const n = clamp(Math.ceil(m.rect.width), 1, 1536);
    return {width: n, height: n, data: new Uint8ClampedArray(n * n * 4)};
  }

  function luminance(c) {
    const linear = c.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); });
    return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
  }

  function densityColor(m, lut, t) {
    const dark = !!m.o.dark;
    if (m.o.colormap === 'gray') {
      const v = Math.round(dark ? 176 + 68 * t : 144 - 120 * t);
      return [v, v, v];
    }
    const c = lut[Math.round(t * 255)];
    // Classic is the original blue/cyan/green/yellow/red LUT, including its
    // bright middle/high colors. Visibility belongs to event footprints below.
    if (m.o.colormap !== 'viridis') return c;
    const ink = dark ? [229, 231, 235] : [36, 50, 68];
    const mix = (dark ? .20 : .12) * Math.max(0, 1 - t / .35);
    const base = c.map((v, i) => Math.round(v * (1 - mix) + ink[i] * mix));
    const background = luminance(dark ? [17, 24, 39] : [255, 255, 255]);
    const contrast = value => { const l = luminance(value); return (Math.max(l, background) + .05) / (Math.min(l, background) + .05); };
    if (contrast(base) >= 3.05) return base;
    // Sparse events can normalize to yellow/red as well as the low end. Keep
    // every density ink visible against the theme, without changing its weight.
    const blend = f => base.map((v, i) => Math.round(v * (1 - f) + ink[i] * f));
    let lo = 0, hi = 1;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (contrast(blend(mid)) >= 3.05) hi = mid; else lo = mid;
    }
    return blend(hi);
  }

  // Unsmoothed FlowJo colors use nearest-cell counts on a 256x256 grid,
  // independently of the smoothed field used by other renderers and footprints.
  function nearestCell(x, y) {
    return Math.min(255, Math.floor((1 - y) * 256 + .5)) * 256 + Math.min(255, Math.floor(x * 256 + .5));
  }
  function nearestCounts(m) {
    if (m.counts) return m.counts;
    const counts = new Uint32Array(65536);
    eachEvent(m, (x, y) => { counts[nearestCell(x, y)]++; });
    return counts;
  }
  // FlowJo native budget/ties levels per cell count. Counting sort over the
  // integer counts visits exactly the ascending values the reference sorts, so
  // the same float32 budget arithmetic runs in the same order. Returns null when
  // a count reaches 2^24 (float32 no longer exact); callers then use the reference.
  function classicLevels(counts, finiteCount) {
    let maxCount = 0;
    for (let p = 0; p < counts.length; p++) if (counts[p] > maxCount) maxCount = counts[p];
    if (maxCount >= 16777216) return null;
    const freq = new Uint32Array(maxCount + 1);
    for (let p = 0; p < counts.length; p++) freq[counts[p]]++;
    const levelFor = new Int8Array(maxCount + 1), quantum = Math.fround(Math.fround(finiteCount) / 50);
    let budget = quantum, level = 0, first = true;
    for (let v = 1; v <= maxCount; v++) {
      const k = freq[v];
      if (!k) continue;
      const value = Math.fround(v);
      for (let j = 0; j < k; j++) {
        budget = Math.fround(budget - value);
        while (budget < 0 && level < 49) { level++; budget = Math.fround(budget + quantum); }
        if (j === 0) levelFor[v] = first ? 0 : level;
        first = false;
      }
    }
    return levelFor;
  }
  function classicColorScale(m) {
    const counts = nearestCounts(m), levelFor = classicLevels(counts, m.finiteCount);
    if (levelFor) return (x, y) => levelFor[counts[nearestCell(x, y)]];
    return referenceClassicColorScale(m);
  }
  function referenceClassicColorScale(m) {
    const n = 256, grid = new Float64Array(n * n);
    const cell = (x, y) => Math.min(n - 1, Math.floor((1 - y) * n + .5)) * n
      + Math.min(n - 1, Math.floor(x * n + .5));
    eachEvent(m, (x, y) => { grid[cell(x, y)]++; });
    const values = Array.from(grid, Math.fround).filter(v => v > Math.fround(.005)).sort((a, b) => a - b);
    const thresholds = [], colors = [], quantum = Math.fround(Math.fround(m.finiteCount) / 50);
    let budget = quantum, level = 0;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      budget = Math.fround(budget - Math.fround(value));
      while (budget < 0 && level < 49) { level++; budget = Math.fround(budget + quantum); }
      if (i === 0 || value !== values[i - 1]) { thresholds.push(value); colors.push(i === 0 ? 0 : level); }
    }
    const rank = density => {
      let lo = 0, hi = thresholds.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (thresholds[mid] <= density) lo = mid + 1; else hi = mid;
      }
      return lo ? colors[lo - 1] : 0;
    };
    return (x, y) => rank(grid[cell(x, y)]);
  }

  function classicDensityImage(m) {
    const image = blankImage(m), n = image.width;
    const light = lightClassicDensity(m.o), ink = rgb(m.foreground), scale = n / m.rect.width;
    if (light) {
      // Native（细点）is the app's only density style. The legacy thumbnail grid
      // remains reachable only for old saved files and historical fixtures.
      const preview = previewSize();
      const side = m.o.densityStyle === 'native' ? n : Math.ceil(layout(preview.width, preview.height, {...m.o,
        preview:true, compact:true, title:'', subtitle:''}).width);
      const ranks = new Int16Array(side * side).fill(-1);
      const block = (gx, gy, level) => {
        const x0 = Math.floor(gx * side / 256), x1 = Math.max(x0 + 1, Math.floor((gx + 1) * side / 256));
        const y0 = Math.floor(gy * side / 256), y1 = Math.max(y0 + 1, Math.floor((gy + 1) * side / 256));
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
          const p = yy * side + xx;
          if (level > ranks[p]) ranks[p] = level;
        }
      };
      const productRanks = m.o.plotProduct?.ranks;
      if (productRanks) {
        for (let p = 0; p < productRanks.length; p++) if (productRanks[p]) block(p & 255, 255 - (p >> 8), productRanks[p] - 1);
      } else {
        const counts = nearestCounts(m), levelFor = classicLevels(counts, m.finiteCount);
        if (levelFor) {
          // Every event of one nearest cell has the same level and paints the same
          // block with max(), so painting each occupied cell once is identical.
          for (let p = 0; p < counts.length; p++) if (counts[p]) block(p & 255, 255 - (p >> 8), levelFor[counts[p]]);
        } else {
          const colorLevel = referenceClassicColorScale(m);
          eachEvent(m, (x, y) => block(Math.min(255, Math.floor(x * 256 + .5)), 255 - Math.min(255, Math.floor((1 - y) * 256 + .5)), colorLevel(x, y)));
        }
      }
      const data = image.data;
      for (let yy = 0; yy < n; yy++) {
        const sy = Math.min(side - 1, Math.floor((yy + .5) * side / n)) * side;
        for (let xx = 0; xx < n; xx++) {
          const level = ranks[sy + Math.min(side - 1, Math.floor((xx + .5) * side / n))];
          if (level < 0) continue;
          const c = FLOWJO_CLASSIC_LEVELS[level], i = (yy * n + xx) * 4;
          data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
        }
      }
      return image;
    }
    const weights = new Float64Array(n * n), distances = new Float64Array(n * n);
    const cores = new Uint8Array(n * n), colorLevel = classicColorScale(m);
    const radiusCSS = light ? (m.finiteCount <= 100 ? 1.3 : m.finiteCount <= 1000 ? 1 : m.finiteCount < 10000 ? .65 : .5)
      : m.finiteCount <= 100 ? 1.3 : m.finiteCount <= 1000 ? 1.15 : m.finiteCount <= 10000 ? 1 : .75;
    eachEvent(m, (x, y) => {
      const px = clamp(x * n, .5, n - .5), py = clamp(y * n, .5, n - .5);
      const d = sampleDensity(m, x, y);
      const c = FLOWJO_CLASSIC_LEVELS[colorLevel(x, y)];
      // One isolated grid cell has a smoothed peak <= 36/256. Give those
      // actual events the sparse footprint even inside a very large parent.
      // This footprint does not change density values or the chosen color.
      const radius = Math.max(.5, (!light && d <= 36 / 256 ? Math.max(1.3, radiusCSS) : radiusCSS) * scale);
      const outer2 = Math.pow(radius + (light ? 0 : .2), 2), core2 = Math.pow(Math.max(.5, radius - .6 * scale), 2);
      const nearestX = Math.floor(px), nearestY = Math.floor(py);
      const x0 = Math.max(0, Math.floor(px - radius)), x1 = Math.min(n - 1, Math.floor(px + radius));
      const y0 = Math.max(0, Math.floor(py - radius)), y1 = Math.min(n - 1, Math.floor(py + radius));
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
        const distance = Math.pow(xx + .5 - px, 2) + Math.pow(yy + .5 - py, 2);
        if (distance > outer2 && !(light && xx === nearestX && yy === nearestY)) continue;
        const p = yy * n + xx, i = p * 4;
        // Union the colored cores independently of event order. Even a nearby
        // event's outline must never punch a hole in a dense red core.
        if (distance <= core2 || (xx === nearestX && yy === nearestY)) cores[p] = 1;
        if (image.data[i + 3] && (weights[p] > d || (weights[p] === d && distances[p] <= distance))) continue;
        weights[p] = d; distances[p] = distance;
        image.data[i] = c[0]; image.data[i + 1] = c[1]; image.data[i + 2] = c[2]; image.data[i + 3] = 255;
      }
    });
    // At most the thin outer edge uses theme ink. All colored pixels retain
    // the winning event's exact LUT color; gaps remain fully transparent.
    for (let p = 0; p < cores.length; p++) {
      const i = p * 4;
      if (!light && !cores[p] && image.data[i + 3]) { image.data[i] = ink[0]; image.data[i + 1] = ink[1]; image.data[i + 2] = ink[2]; }
    }
    return image;
  }

  function densityImage(m) {
    if (m.o.colormap !== 'gray' && m.o.colormap !== 'viridis') return classicDensityImage(m);
    const image = blankImage(m), n = image.width, lut = paletteRGB(m.o.colormap);
    const inks = lut.map((_, i) => densityColor(m, lut, i / 255));
    const weights = new Float64Array(n * n), distances = new Float64Array(n * n), divisor = Math.log1p(m.densityMax) || 1;
    const radiusCSS = m.finiteCount <= 100 ? 1.3 : m.finiteCount <= 1000 ? 1.15 : m.finiteCount <= 10000 ? 1 : .75;
    const radius = Math.max(.5, radiusCSS * n / m.rect.width), radius2 = Math.pow(radius + .2, 2);
    eachEvent(m, (x, y) => {
      const px = clamp(x * n, .5, n - .5), py = clamp(y * n, .5, n - .5);
      const d = sampleDensity(m, x, y), c = inks[Math.round(clamp(Math.log1p(d) / divisor, 0, 1) * 255)];
      const x0 = Math.max(0, Math.floor(px - radius)), x1 = Math.min(n - 1, Math.floor(px + radius));
      const y0 = Math.max(0, Math.floor(py - radius)), y1 = Math.min(n - 1, Math.floor(py + radius));
      // Every painted pixel belongs to a real event's small footprint. The
      // smoothed density only supplies that event's color, never extra cells.
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
        const distance = Math.pow(xx + .5 - px, 2) + Math.pow(yy + .5 - py, 2);
        if (distance > radius2) continue;
        const p = yy * n + xx, i = p * 4;
        if (image.data[i + 3] && (weights[p] > d || (weights[p] === d && distances[p] <= distance))) continue;
        weights[p] = d; distances[p] = distance;
        image.data[i] = c[0]; image.data[i + 1] = c[1]; image.data[i + 2] = c[2]; image.data[i + 3] = 255;
      }
    });
    return image;
  }

  function pointImage(m, predicate, ink, alpha, diameter) {
    const image = blankImage(m), n = image.width, c = rgb(ink);
    const radius = Math.max(.5, (diameter || 1.3) * n / m.rect.width / 2);
    eachEvent(m, (x, y, i) => {
      if (predicate && !predicate(x, y, i)) return;
      const px = clamp(x * n, .5, n - .5), py = clamp(y * n, .5, n - .5);
      const x0 = Math.max(0, Math.floor(px - radius)), x1 = Math.min(n - 1, Math.floor(px + radius));
      const y0 = Math.max(0, Math.floor(py - radius)), y1 = Math.min(n - 1, Math.floor(py + radius));
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
        if (Math.pow(xx + .5 - px, 2) + Math.pow(yy + .5 - py, 2) > Math.pow(radius + .2, 2)) continue;
        const p = (yy * n + xx) * 4;
        image.data[p] = c[0]; image.data[p + 1] = c[1]; image.data[p + 2] = c[2];
        image.data[p + 3] += Math.round((255 - image.data[p + 3]) * alpha);
      }
    });
    return image;
  }

  function highlightImage(m) {
    // Highlighted events cover their own event marks with the highlight ink and
    // are painted last, so a selected or tracked population stays clearly on top.
    // Base-layer ink is never modified: only covered where an event is highlighted.
    const image = blankImage(m), n = image.width, scale = n / m.rect.width, ink = rgb(m.highlightColor);
    const diameter = m.type === 'dots' ? pointStyle(m.finiteCount, m.o).diameter : m.type === 'density' ? 1.6 : 1.6;
    const radius = Math.max(.6, diameter * scale / 2) + .25;
    eachEvent(m, (x, y, i) => {
      if (!m.highlight || m.highlight[i] !== 1) return;
      const px = clamp(x * n, .5, n - .5), py = clamp(y * n, .5, n - .5);
      const x0 = Math.max(0, Math.floor(px - radius)), x1 = Math.min(n - 1, Math.floor(px + radius));
      const y0 = Math.max(0, Math.floor(py - radius)), y1 = Math.min(n - 1, Math.floor(py + radius));
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
        if (Math.pow(xx + .5 - px, 2) + Math.pow(yy + .5 - py, 2) > Math.pow(radius + .2, 2)) continue;
        const p = (yy * n + xx) * 4;
        image.data[p] = ink[0]; image.data[p + 1] = ink[1]; image.data[p + 2] = ink[2]; image.data[p + 3] = 255;
      }
    });
    return image;
  }

  function imageCanvas(image, reference) {
    const surface = makeCanvas(image.width, image.height, reference);
    if (!surface) return null;
    const data = surface.ctx.createImageData(image.width, image.height);
    data.data.set(image.data);
    surface.ctx.putImageData(data, 0, 0);
    return surface.canvas;
  }

  function drawImageLayer(ctx, m, image) {
    const r = m.rect, canvas = imageCanvas(image, ctx);
    if (canvas) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(canvas, r.left, r.top, r.width, r.height);
      return;
    }
    // Paint the identical RGBA pixels without a detached canvas. Adjacent equal
    // pixels are one run; never stamp again in input order (density dominance).
    const sx = r.width / image.width, sy = r.height / image.height, data = image.data;
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width;) {
      const i = (y * image.width + x) * 4;
      if (!data[i + 3]) { x++; continue; }
      let end = x + 1;
      while (end < image.width) {
        const j = (y * image.width + end) * 4;
        if (data[j] !== data[i] || data[j + 1] !== data[i + 1] || data[j + 2] !== data[i + 2] || data[j + 3] !== data[i + 3]) break;
        end++;
      }
      ctx.fillStyle = 'rgb(' + data[i] + ',' + data[i + 1] + ',' + data[i + 2] + ')';
      ctx.globalAlpha = data[i + 3] / 255;
      ctx.fillRect(r.left + x * sx, r.top + y * sy, (end - x) * sx, sy);
      x = end;
    }
    ctx.globalAlpha = 1;
  }

  // Portable lossless PNG fallback keeps SVG self-contained even without a DOM
  // (e.g. Node exports or OffscreenCanvas, whose blob API is asynchronous).
  let crcTable;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[i] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function base64(bytes) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', chunks = [];
    let part = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = bytes[i + 1] || 0, c = bytes[i + 2] || 0;
      part += chars[a >>> 2] + chars[((a & 3) << 4) | (b >>> 4)]
        + (i + 1 < bytes.length ? chars[((b & 15) << 2) | (c >>> 6)] : '=')
        + (i + 2 < bytes.length ? chars[c & 63] : '=');
      if (part.length >= 8192) { chunks.push(part); part = ''; }
    }
    chunks.push(part);
    return chunks.join('');
  }

  function pngURL(image) {
    const stride = image.width * 4, raw = new Uint8Array((stride + 1) * image.height);
    for (let y = 0; y < image.height; y++) raw.set(image.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
    const blockCount = Math.ceil(raw.length / 65535), z = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
    z[0] = 0x78; z[1] = 0x01;
    let at = 2, a = 1, b = 0;
    for (let start = 0; start < raw.length; start += 65535) {
      const len = Math.min(65535, raw.length - start);
      z[at++] = start + len === raw.length ? 1 : 0;
      z[at++] = len & 255; z[at++] = len >>> 8; z[at++] = (~len) & 255; z[at++] = ((~len) >>> 8) & 255;
      z.set(raw.subarray(start, start + len), at); at += len;
      for (let i = start; i < start + len; i++) { a = (a + raw[i]) % 65521; b = (b + a) % 65521; }
    }
    const u32 = (arr, offset, v) => { arr[offset] = v >>> 24; arr[offset + 1] = v >>> 16; arr[offset + 2] = v >>> 8; arr[offset + 3] = v; };
    u32(z, at, ((b << 16) | a) >>> 0);
    function chunk(type, data) {
      const out = new Uint8Array(data.length + 12);
      u32(out, 0, data.length);
      for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
      out.set(data, 8); u32(out, out.length - 4, crc32(out.subarray(4, out.length - 4)));
      return out;
    }
    const ihdr = new Uint8Array(13);
    u32(ihdr, 0, image.width); u32(ihdr, 4, image.height); ihdr[8] = 8; ihdr[9] = 6;
    const chunks = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
    const png = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
    at = 0;
    for (const c of chunks) { png.set(c, at); at += c.length; }
    return 'data:image/png;base64,' + base64(png);
  }

  function imageURL(image) {
    try {
      const canvas = imageCanvas(image);
      if (canvas && typeof canvas.toDataURL === 'function') {
        const url = canvas.toDataURL('image/png');
        if (url.indexOf('data:image/png') === 0) return url;
      }
    } catch (_) { /* native raster export unavailable; lossless JS fallback */ }
    return pngURL(image);
  }

  function canvasPainter(ctx) {
    return {
      measure(text, fontSize) { ctx.font = fontSize + 'px ' + FONT; return ctx.measureText(text).width; },
      line(x1, y1, x2, y2, ink, width) {
        ctx.strokeStyle = ink; ctx.lineWidth = width || 1;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      },
      text(text, x, y, options) {
        ctx.save(); ctx.fillStyle = options.color; ctx.font = options.size + 'px ' + FONT;
        ctx.textAlign = options.anchor === 'middle' ? 'center' : options.anchor === 'end' ? 'right' : 'left';
        ctx.textBaseline = 'middle';
        if (options.rotate) { ctx.translate(x, y); ctx.rotate(options.rotate * Math.PI / 180); ctx.fillText(text, 0, 0); }
        else ctx.fillText(text, x, y);
        ctx.restore();
      }
    };
  }

  function fittedText(painter, text, x, y, fontSize, width, options) {
    text = String(text == null ? '' : text);
    if (!text || width < 5) return null;
    const original = text;
    let s = fontSize, measured = painter.measure(text, s);
    if (measured > width) {
      s = Math.max(options.minSize || 8, s * width / measured);
      measured = painter.measure(text, s);
      if (measured > width) {
        const chars = Array.from(text);
        let lo = 0, hi = chars.length;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          if (painter.measure(chars.slice(0, mid).join('') + '…', s) <= width) lo = mid; else hi = mid - 1;
        }
        text = painter.measure('…', s) <= width ? chars.slice(0, lo).join('') + '…' : '';
        measured = painter.measure(text, s);
      }
    }
    if (!text) return null;
    painter.text(text, x, y, Object.assign({size: s, original}, options));
    return {text, fullText:original, fontSize:s, fontFamily:FONT, font:s + 'px ' + FONT,
      availableWidth:width, center:[x, y], width:measured, rotate:options.rotate || 0, color:options.color,
      measurement:painter.measurement || 'canvas'};
  }

  function classicMinorTicks(p, m, major, range, transform, horizontal, length, ink, width) {
    if (major.length < 2 || nonlinear(transform, range)) return;
    const step = (major[1].value - major[0].value) / 5;
    if (!(step > 0) || !finite(step)) return;
    const r = m.rect, side = horizontal ? r.width : r.height;
    const position = value => fraction(callTransform(transform, 'forward', value), range) * side;
    if (Math.abs(position(major[0].value + step) - position(major[0].value)) < 7) return;
    const a = callTransform(transform, 'inverse', range[0]), b = callTransform(transform, 'inverse', range[1]);
    if (!finite(a) || !finite(b)) return;
    const start = Math.ceil(Math.min(a, b) / step - 1e-9), end = Math.floor(Math.max(a, b) / step + 1e-9);
    if (end - start > 100) return;
    const draw = length * .62;
    for (let i = start; i <= end; i++) {
      const value = Number((i * step).toPrecision(14));
      if (major.some(t => Math.abs(t.value - value) < step * 1e-7)) continue;
      const offset = position(value);
      if (!finite(offset) || offset < 0 || offset > side) continue;
      if (horizontal) p.line(r.left + offset, r.bottom, r.left + offset, r.bottom + draw, ink, width);
      else p.line(r.left - draw, r.bottom - offset, r.left, r.bottom - offset, ink, width);
    }
  }

  // Log-like axes (log/logicle/asinh): decimal minor ticks at 2×…×9×10^e in
  // every decade, like log paper. Spacing is checked in pixels so the closer
  // upper multiples (8, 9) only drop out when the axis is too small.
  function logMinorTicks(p, m, major, range, transform, horizontal, length, ink, width) {
    if (major.length < 2 || !nonlinear(transform, range)) return;
    const a = callTransform(transform, 'inverse', range[0]), b = callTransform(transform, 'inverse', range[1]);
    if (!finite(a) || !finite(b)) return;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    if (!(hi > 0)) return;
    const r = m.rect, side = horizontal ? r.width : r.height;
    const position = value => fraction(callTransform(transform, 'forward', value), range) * side;
    const majorPositions = major.map(t => fraction(t.position, range) * side).filter(finite);
    const maxExp = Math.floor(Math.log10(hi));
    const minExp = Math.max(-12, maxExp - 12);
    const candidates = [];
    for (let e = maxExp; e >= minExp; e--) {
      const base = Math.pow(10, e);
      for (let digit = 2; digit <= 9; digit++) {
        const value = base * digit;
        if (!(value > lo && value < hi)) continue;
        const offset = position(value);
        if (finite(offset) && offset >= 0 && offset <= side) candidates.push(offset);
      }
    }
    candidates.sort((u, v) => u - v);
    const placed = [], gap = 3, draw = length * .62;
    for (const offset of candidates) {
      if (majorPositions.some(pos => Math.abs(pos - offset) < gap)) continue;
      if (placed.some(pos => Math.abs(pos - offset) < gap)) continue;
      placed.push(offset);
      if (horizontal) p.line(r.left + offset, r.bottom, r.left + offset, r.bottom + draw, ink, width);
      else p.line(r.left - draw, r.bottom - offset, r.left, r.bottom - offset, ink, width);
    }
  }

  function axes(p, m) {
    const r = m.rect, preview = m.o.preview ? previewMetrics(m.o) : null;
    const compact = !!m.o.compact || !!preview;
    const requestedTick = finite(Number(m.o.tickFontSize)) && Number(m.o.tickFontSize) > 0 ? Number(m.o.tickFontSize) : 0;
    const fs = requestedTick || (preview ? preview.fonts.tick : compact ? 10 : 12);
    const tickLength = preview ? 4 : compact ? 6 : 7;
    const tickWidth = 1.5, minorWidth = 1.25;
    const labelOptions = preview ? {minSize:preview.fonts.min} : {};
    const scale = preview ? preview.fontScale : 1;
    const classic = lightClassicDensity(m.o), border = classic ? '#000000' : m.border;
    const tickInk = color(m.o.tickColor, classic ? '#000000' : m.muted);
    const tickStroke = tickInk;
    const axisInk = color(m.o.axisLabelColor, classic ? '#000000' : m.foreground);
    // Use the same target spacing for both sides of the square. Formatting is
    // local to this style; public ticks() still returns its original raw labels.
    const tx = ticks(m.xr, m.o.xTransform, clamp(Math.floor(r.width / ((classic ? 55 : 65) * scale)) + 1, 2, 7));
    const ty = ticks(m.yr, m.histogram ? null : m.o.yTransform, clamp(Math.floor(r.height / ((classic ? 55 : 48) * scale)) + 1, 2, 7));
    if (classic || m.o.preview?.fillSpace) {
      for (const [list, transform, range] of [[tx,m.o.xTransform,m.xr],[ty,m.o.yTransform,m.yr]])
        for (const t of list) t.label = classicTickLabel(t, transform, range);
    }
    if (classic) {
      p.line(r.left, r.top, r.right, r.top, border, 1);
      p.line(r.right, r.top, r.right, r.bottom, border, 1);
      classicMinorTicks(p, m, tx, m.xr, m.o.xTransform, true, tickLength, tickStroke, minorWidth);
      classicMinorTicks(p, m, ty, m.yr, m.o.yTransform, false, tickLength, tickStroke, minorWidth);
    }
    logMinorTicks(p, m, tx, m.xr, m.o.xTransform, true, tickLength, tickStroke, minorWidth);
    logMinorTicks(p, m, ty, m.yr, m.o.yTransform, false, tickLength, tickStroke, minorWidth);
    p.line(r.left, r.top, r.left, r.bottom, border, 1);
    p.line(r.left, r.bottom, r.right, r.bottom, border, 1);
    let previousRight = -Infinity;
    for (const t of tx) {
      const x = r.left + clamp(fraction(t.position, m.xr), 0, 1) * r.width;
      p.line(x, r.bottom, x, r.bottom + tickLength, tickStroke, tickWidth);
      const width = p.measure(t.label, fs), labelX = clamp(x, width / 2 + 2, Math.max(width / 2 + 2, m.w - width / 2 - 2));
      if (labelX - width / 2 < previousRight + 5) continue;
      fittedText(p, t.label, labelX, Math.min(m.h - fs / 2 - 1, r.bottom + tickLength + fs / 2 + 5), fs,
        Math.min(70 * scale, m.w - 4), {...labelOptions, anchor: 'middle', color: tickInk});
      previousRight = labelX + width / 2;
    }
    let previousY = Infinity;
    for (const t of ty) {
      const y = r.bottom - clamp(fraction(t.position, m.yr), 0, 1) * r.height;
      p.line(r.left - tickLength, y, r.left, y, tickStroke, tickWidth);
      if (preview && previousY - y < fs + 4) continue;
      fittedText(p, t.label, r.left - tickLength - 4, clamp(y, fs / 2 + 1, m.h - fs / 2 - 1), fs,
        Math.max(4, r.left - tickLength - (preview ? preview.fonts.axis + 3 : compact ? 15 : 24)),
        {...labelOptions, anchor: 'end', color: tickInk});
      previousY = y;
    }
    m.axisLabels = {x:null, y:null};
    if (m.w >= 90 && m.h >= 90) {
      const requestedAxis = finite(Number(m.o.axisFontSize)) && Number(m.o.axisFontSize) > 0 ? Number(m.o.axisFontSize) : 0;
      const axisSize = preview ? preview.fonts.axis : requestedAxis || (compact ? 11 : 13);
      let xLabelY = preview ? Math.min(m.h - axisSize / 2 - 3, r.bottom + tickLength + fs + axisSize / 2 + 9)
        : Math.min(m.h - 10, r.bottom + (compact ? 31 : 43));
      const xCenter = (r.left + r.right) / 2, yCenter = (r.top + r.bottom) / 2;
      const xBounds = {left:6, top:0, right:m.w - 6, bottom:m.h};
      xLabelY += finite(Number(m.o.xLabelOffset)) ? Number(m.o.xLabelOffset) : 0;
      m.axisLabels.x = fittedText(p, m.o.xLabel, xCenter, xLabelY, axisSize,
        Math.max(0, 2 * Math.min(xCenter - xBounds.left, xBounds.right - xCenter)),
        {...labelOptions, anchor:'middle', color:axisInk});
      if (m.axisLabels.x) m.axisLabels.x.bounds = xBounds;
      // A rotated label can use the blank margins above/below the plot, up to
      // the canvas edge or the existing x-title band, without moving any data.
      const yBounds = {left:0, top:6, right:m.w,
        bottom:Math.min(m.h - 6, m.axisLabels.x ? xLabelY - m.axisLabels.x.fontSize / 2 - 3 : m.h - 6)};
      const yLabel = m.o.yLabel || (m.histogram ? (m.mode ? '% of maximum' : 'Count') : '');
      const yLabelX = (preview ? axisSize / 2 + 3 : Math.max(10, r.left - (compact ? 35 : 57)))
        + (finite(Number(m.o.yLabelOffset)) ? Number(m.o.yLabelOffset) : 0);
      m.axisLabels.y = fittedText(p, yLabel, yLabelX,
        yCenter, axisSize, Math.max(0, 2 * Math.min(yCenter - yBounds.top, yBounds.bottom - yCenter)),
        {...labelOptions, anchor:'middle', color:axisInk, rotate:-90});
      if (m.axisLabels.y) m.axisLabels.y.bounds = yBounds;
    }
    if (preview) {
      let headerBottom = r.top - (preview.fonts.tick / 2 + 3);
      if (String(m.o.subtitle == null ? '' : m.o.subtitle).trim()) {
        fittedText(p, m.o.subtitle, r.left, headerBottom - preview.fonts.subtitle / 2, preview.fonts.subtitle,
          Math.max(1, m.w - r.left - 8), {...labelOptions, anchor: 'start', color: m.muted});
        headerBottom -= preview.fonts.subtitle + 4;
      }
      fittedText(p, m.o.title, r.left, headerBottom - preview.fonts.title / 2, preview.fonts.title,
        Math.max(1, m.w - r.left - 8), {...labelOptions, anchor: 'start', color: m.foreground});
    } else {
      const titleY = Math.max(9, r.top - (m.o.subtitle ? 30 : 17));
      fittedText(p, m.o.title, r.left, titleY, compact ? 12 : 14,
        Math.max(1, m.w - r.left - 8), {anchor: 'start', color: m.foreground});
      if (m.o.subtitle) fittedText(p, m.o.subtitle, r.left, Math.max(9, r.top - 12), compact ? 9 : 11,
        Math.max(1, m.w - r.left - 8), {anchor: 'start', color: m.muted});
    }
  }

  function histogramValue(m, bins, index) {
    return m.mode ? (m.peak ? bins[index] / m.peak * 100 : 0) : bins[index];
  }

  function histogramPath(m, bins, callback) {
    const r = m.rect;
    callback('M', r.left, r.bottom);
    for (let i = 0; i < bins.length; i++) {
      const y = r.bottom - histogramValue(m, bins, i) / m.histMax * r.height;
      callback('L', r.left + i / bins.length * r.width, y);
      callback('L', r.left + (i + 1) / bins.length * r.width, y);
    }
    callback('L', r.right, r.bottom);
  }

  function drawHistogram(ctx, m, bins, ink, opacity, outline) {
    ctx.beginPath();
    histogramPath(m, bins, (op, x, y) => op === 'M' ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
    ctx.closePath();
    if (!outline) { ctx.fillStyle = ink; ctx.globalAlpha = opacity; ctx.fill(); }
    ctx.globalAlpha = outline ? .42 : 1; ctx.strokeStyle = ink; ctx.lineWidth = outline ? .85 : 1.35; ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawPoints(ctx, m, predicate, ink, alpha, diameter) {
    const r = m.rect, half = diameter / 2;
    ctx.fillStyle = ink; ctx.globalAlpha = alpha;
    eachEvent(m, (x, y, i) => {
      if (!predicate || predicate(x, y, i)) ctx.fillRect(r.left + x * r.width - half, r.top + y * r.height - half, diameter, diameter);
    });
    ctx.globalAlpha = 1;
  }

  function draw(ctx, w, h, options) {
    if (!ctx || typeof ctx.save !== 'function') throw new TypeError('A CanvasRenderingContext2D is required.');
    const m = prepare(w, h, options), r = m.rect;
    ctx.save();
    try {
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
      if ('filter' in ctx) ctx.filter = 'none';
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      // Do not change the transform: the caller already established its DPR.
      ctx.clearRect(0, 0, m.w, m.h); ctx.fillStyle = m.background; ctx.fillRect(0, 0, m.w, m.h);
      ctx.save();
      try {
        ctx.beginPath(); ctx.rect(r.left, r.top, r.width, r.height); ctx.clip();
        let baseImage;
        if (m.histogram) {
          drawHistogram(ctx, m, m.bins, m.baseColor, .18);
          if (m.highlightCount) drawHistogram(ctx, m, m.highBins, m.highlightColor, .9);
        } else if (m.type === 'density') {
          baseImage = densityImage(m);
          drawImageLayer(ctx, m, baseImage);
        } else if (m.type === 'contour') {
          const outer = m.levels.length ? m.levels[m.levels.length - 1].threshold : Infinity;
          drawPoints(ctx, m, (x, y) => sampleDensity(m, x, y) < outer, m.baseColor, .38, 1.2);
          ctx.strokeStyle = m.baseColor; ctx.lineWidth = 1; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
          for (const level of m.levels) {
            ctx.beginPath();
            for (const seg of contourSegments(m, level.threshold)) {
              ctx.moveTo(r.left + seg[0] * r.width, r.top + seg[1] * r.height);
              ctx.lineTo(r.left + seg[2] * r.width, r.top + seg[3] * r.height);
            }
            ctx.stroke();
          }
        } else if (m.finiteCount) {
          const style = pointStyle(m.finiteCount, m.o);
          baseImage = pointImage(m, null, style.color, style.alpha, style.diameter);
          drawImageLayer(ctx, m, baseImage);
        }
        if (!m.histogram && m.highlight && m.highlightCount) {
          drawImageLayer(ctx, m, highlightImage(m));
        }
      } finally { ctx.restore(); }
      if (!m.o.overview) axes(canvasPainter(ctx), m);
    } finally { ctx.restore(); }
    return {rect:r, histMax:m.histMax, finite_count:m.finiteCount, offscale_count:m.offscaleCount, highlight_count:m.highlightCount,
      toPixel:m.toPixel, fromPixel:m.fromPixel, axisLabels:m.axisLabels};
  }

  function drawSavedScatter(ctx, w, h, options) {
    const o = options || {}, x = o.x || [], y = o.y || [];
    // Use the public entry point so callers can observe or wrap base painting.
    // An empty parent mask gives only the shared axes/labels and exact mapping.
    const mapping = api.draw(ctx, w, h, {...o, type:'dots', mask:new Uint8Array(x.length)});
    if (!mapping || !mapping.toPixel || !mapping.rect || typeof ctx.fillRect !== 'function') return mapping;
    const r = mapping.rect, xr = validRange(o.xRange), yr = validRange(o.yRange), n = Math.min(x.length, y.length);
    ctx.save();
    try {
      ctx.globalCompositeOperation = 'source-over'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
      if ('filter' in ctx) ctx.filter = 'none';
      ctx.beginPath(); ctx.rect(r.left, r.top, r.width, r.height); ctx.clip();
      // Preserve saved marker/cluster ink, alpha, 2px size and input row order
      // within each brightness pass. Unlike ordinary density, skip offscale.
      for (const bright of [false, true]) for (let i = 0; i < n; i++) {
        const alpha = o.pointAlphas ? o.pointAlphas[i] : .9;
        if ((o.mask && !o.mask[i]) || !finite(x[i]) || !finite(y[i]) || (alpha >= .5) !== bright
          || x[i] < xr[0] || x[i] > xr[1] || y[i] < yr[0] || y[i] > yr[1]) continue;
        const p = mapping.toPixel([x[i], y[i]]);
        ctx.globalAlpha = alpha; ctx.fillStyle = (o.pointColors && o.pointColors[i]) || o.color || '#397d88';
        ctx.fillRect(p[0] - 1, p[1] - 1, 2, 2);
      }
    } finally { ctx.restore(); }
    return mapping;
  }

  const number = v => { const n = Math.round(v * 10000) / 10000; return String(Object.is(n, -0) ? 0 : n); };

  function svg(w, h, options, gates) {
    // gates is reserved; the app owns gate geometry and can append its overlay.
    void gates;
    const m = prepare(w, h, options), r = m.rect, id = 'facs-plot-clip-' + (++svgSerial);
    const out = ['<svg xmlns="' + NS + '" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="' + number(m.w)
      + '" height="' + number(m.h) + '" viewBox="0 0 ' + number(m.w) + ' ' + number(m.h) + '">'];
    out.push('<title>' + escapeXML(m.o.title || 'FACS plot') + '</title>');
    out.push('<desc>' + escapeXML(m.finiteCount + ' finite parent events; ' + m.offscaleCount + ' offscale events clamped to the display boundary.') + '</desc>');
    out.push('<defs><clipPath id="' + id + '"><rect x="' + number(r.left) + '" y="' + number(r.top) + '" width="' + number(r.width)
      + '" height="' + number(r.height) + '"/></clipPath></defs>');
    out.push('<rect width="' + number(m.w) + '" height="' + number(m.h) + '" fill="' + m.background + '"/>');
    out.push('<g clip-path="url(#' + id + ')">');
    function imageLayer(image) {
      const url = imageURL(image);
      out.push('<image x="' + number(r.left) + '" y="' + number(r.top) + '" width="' + number(r.width) + '" height="' + number(r.height)
        + '" preserveAspectRatio="none" href="' + url + '" xlink:href="' + url + '"/>');
    }
    function points(predicate, ink, alpha, diameter, approximateCount) {
      if (approximateCount > 5000) { imageLayer(pointImage(m, predicate, ink, alpha, diameter)); return; }
      const parts = [];
      eachEvent(m, (x, y, i) => {
        if (!predicate || predicate(x, y, i)) parts.push('<circle cx="' + number(r.left + x * r.width) + '" cy="' + number(r.top + y * r.height)
          + '" r="' + number(diameter / 2) + '"/>');
      });
      out.push('<g fill="' + ink + '" fill-opacity="' + alpha + '">' + parts.join('') + '</g>');
    }
    let baseImage;
    if (m.histogram) {
      const step = (bins, ink, opacity, outline) => {
        const path = [];
        histogramPath(m, bins, (op, x, y) => path.push(op + number(x) + ' ' + number(y)));
        out.push('<path d="' + path.join(' ') + ' Z" fill="' + (outline ? 'none' : ink) + '" fill-opacity="' + opacity
          + '" stroke="' + ink + '" stroke-width="' + (outline ? '.85' : '1.35') + '"' + (outline ? ' stroke-opacity=".42"' : '') + '/>');
      };
      step(m.bins, m.baseColor, .18);
      if (m.highlightCount) step(m.highBins, m.highlightColor, .9);
    } else if (m.type === 'density') { baseImage = densityImage(m); imageLayer(baseImage); }
    else if (m.type === 'contour') {
      const outer = m.levels.length ? m.levels[m.levels.length - 1].threshold : Infinity;
      points((x, y) => sampleDensity(m, x, y) < outer, m.baseColor, .38, 1.2, m.finiteCount);
      for (const level of m.levels) {
        const path = contourSegments(m, level.threshold).map(s => 'M' + number(r.left + s[0] * r.width) + ' ' + number(r.top + s[1] * r.height)
          + 'L' + number(r.left + s[2] * r.width) + ' ' + number(r.top + s[3] * r.height)).join('');
        if (path) out.push('<path d="' + path + '" fill="none" stroke="' + m.baseColor
          + '" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" data-probability="' + level.probability + '"/>');
      }
    } else if (m.finiteCount) {
      const style = pointStyle(m.finiteCount, m.o);
      baseImage = pointImage(m, null, style.color, style.alpha, style.diameter);
      imageLayer(baseImage);
    }
    if (!m.histogram && m.highlight && m.highlightCount) {
      imageLayer(highlightImage(m));
    }
    out.push('</g>');
    const measureSurface = makeCanvas(1, 1);
    const measureContext = measureSurface && typeof measureSurface.ctx.measureText === 'function' ? measureSurface.ctx : null;
    const painter = {
      measurement:measureContext ? 'canvas' : 'estimate',
      measure(text, fs) {
        if (measureContext) { measureContext.font = fs + 'px ' + FONT; return measureContext.measureText(text).width; }
        return Array.from(text).reduce((sum, c) => sum + (c.charCodeAt(0) > 255 ? .85 : /[ilI1.,' ]/.test(c) ? .3 : .58), 0) * fs;
      },
      line(x1, y1, x2, y2, ink, width) {
        out.push('<path d="M' + number(x1) + ' ' + number(y1) + 'L' + number(x2) + ' ' + number(y2) + '" fill="none" stroke="' + ink
          + '" stroke-width="' + number(width || 1) + '"/>');
      },
      text(text, x, y, o) {
        out.push('<text x="' + number(x) + '" y="' + number(y) + '" text-anchor="' + o.anchor
          + '" dominant-baseline="central" font-family="' + FONT + '" font-size="' + number(o.size) + '" fill="' + o.color + '"'
          + (o.rotate ? ' transform="rotate(' + o.rotate + ' ' + number(x) + ' ' + number(y) + ')"' : '') + '>'
          + '<title>' + escapeXML(o.original || text) + '</title>' + escapeXML(text) + '</text>');
      }
    };
    axes(painter, m);
    out.push('<metadata data-facs-axis-labels="1">' + escapeXML(JSON.stringify({axisLabels:m.axisLabels,
      fullText:{x:String(m.o.xLabel == null ? '' : m.o.xLabel),
        y:String(m.o.yLabel || (m.histogram ? (m.mode ? '% of maximum' : 'Count') : ''))}})) + '</metadata>');
    out.push('</svg>');
    return out.join('');
  }

  const api = {draw, drawSavedScatter, gateStyle, isCompact, ticks, palette, dotPalettes, linePalettes, lineColor, pointStyle, svg, layout, previewSize, previewMetrics, makePreviewProduct, formatTick, escapeXML, version:VERSION};
  root.FacsPlot = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
