/* Editable panel board. Browser: globalThis.FacsPlotBoard; CommonJS: require('./plotboard.js').
 * Board JSON lives ONLY in state.ui.plotBoard: version:2, layout, panels (36 stable
 * {id,config,ui} records), activePanelId. `slots` is a derived v1 compatibility
 * projection of panels[1..35].config, never an independent source of truth.
 *
 * createController({host, mainPanel, getBoard, setBoard, captureCurrent,
 *   capturePanelUI?, getCopySource?, onActivate, renderPlot, isValid?, describePlot?, captureGate?,
 *   onSampleStep?, getSampleChoices?, onSampleSelect?, getSyncSampleSwitch?,
 *   notify?, layoutSelect?, addButton?, sourceRoot?})
 * emptySubpanelIds() lists visible empty comparison panels in visual column-first
 * order. enterIntoEmpty(config,ui,{onCommit?}) captures the outgoing editor and
 * validates all identities before one auto-enter write; the synchronous hook
 * receives {sourcePanelId,targetPanelId} just before that write and must not
 * mutate the board. dropPanel(ref,config,ui,{onCommit?}) offers the same guarded
 * synchronous hook for replacement. A hook returning false aborts the board
 * write; app owns any external staging/rollback. A full layout is a quiet no-op,
 * never an implicit expansion.
 * Synchronized sample callbacks must be pure and return configs; every matching
 * visible panel receives onSampleSelect with the same target logical entry.
 * setBoard(next, {silent,reason}) must assign even for silent:true; silent syncs
 * must not snapshot/recapture/render recursively. syncActive(config?,ui?) returns
 * the normalized board and silently stores it, without rendering or activating.
 * onActivate(config,panel,index,{signal,isCurrent}) loads config AND panel.ui
 * synchronously, then may return async refresh work. Never recapture the outgoing
 * context from inside onActivate. render() never captures the current context.
 * A visible blank panel can be active and loads onActivate(null,...) once per
 * transition. getCopySource() synchronously returns {config,ui}|null only for
 * blank-active copies; app owns that saved source independently of live editor
 * state. Both fields are validated/cloned, never captured from a blank editor.
 * canAddCurrent() checks visible capacity and saved-source validity for blanks.
 * Single never expands; multi prefers its active blank before other empties.
 * renderPlot(canvas,config,{signal,isCurrent,isValid,panelId,panel,index,ui}) must
 * resolve the config's OWN sample/group/plan. Cache results by panelId if the main
 * editor needs an immediate pointer gesture after activation; app owns pointer
 * replay/mapping readiness. Pointerdown capture activates; it does not cancel or
 * synthesize events. The mainPanel node and its listeners are physically moved
 * into the active .board-panel-body, never cloned/replaced. Empty/invalid active
 * panels park it in a connected hidden/inert container so editor IDs remain
 * resolvable, and show a drop/error message without sample fallback.
 *
 * host owns ALL cards when mainPanel is supplied. CSS: .board-slot[data-panel-id]
 * [data-panel-index] > .board-slot-toolbar + .board-panel-body. Active card has
 * data-panel-active="true" and aria-current="true"; focus has exactly 3 cards,
 * first card spans two rows. Size every plot from its body's actual CSS box/DPR.
 * Legacy drop/clear/swap use comparison indices 0..14. New dropPanel/clearPanel/
 * swapPanels accept stable IDs or full panel indices 0..15; activatePanel uses ID.
 * Without mainPanel, the legacy comparison-only controller remains available.
 */
(function (root) {
  'use strict';
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  const types = new Set(['density', 'contour', 'dots', 'histogram']);
  const layouts = Object.freeze({
    single: {count:1, cols:1, slots:0}, dual: {count:2, cols:2, slots:1},
    focus: {count:3, cols:2, slots:2},
    quad: {count:4, cols:2, slots:3}, nine: {count:9, cols:3, slots:8},
    twelve: {count:12, cols:4, slots:11}, twenty: {count:20, cols:5, slots:19},
    'twenty-five': {count:25, cols:5, slots:24},
    'thirty-six': {count:36, cols:6, slots:35}
  });
  const MAX_SLOTS = 35, PLOT_MIME = 'application/x-facs-plot+json';
  const SLOT_MIME = 'application/x-facs-plot-slot+json';
  const LAYOUT_MIMES = ['application/x-facs-population', 'application/x-facs-stat'];
  let controllerSerial = 0;

  function fail(message) { throw new Error('PlotBoard: ' + message); }
  function record(v, label) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) fail(label + ' must be a plain object');
    const p = Object.getPrototypeOf(v);
    if (p !== null && Object.getPrototypeOf(p) !== null) fail(label + ' must be a plain object');
    return v;
  }
  function field(v, key) {
    const d = Object.getOwnPropertyDescriptor(v, key);
    if (!d) return undefined;
    if (!own(d, 'value')) fail(key + ' must not be an accessor');
    return d.value;
  }
  function id(value, label) {
    if (typeof value !== 'string' || !value.trim() || unsafe.has(value)) fail(label + ' must be a nonempty safe string');
    return value;
  }
  function slotIndex(index) {
    if (!Number.isInteger(index) || index < 0 || index >= MAX_SLOTS) fail('slot index must be 0..34');
    return index;
  }
  function layoutSpec(layout = 'single') {
    if (layout === 'sixteen') layout = 'twenty';
    if (typeof layout !== 'string' || !own(layouts, layout)) fail('unknown layout');
    return Object.assign({}, layouts[layout]);
  }
  // Returns a new, JSON-only view snapshot; no event arrays or plan references.
  function validateConfig(input) {
    record(input, 'config');
    const kind = field(input, 'kind');
    if (kind === 'umap') {
      const view = root.FacsUmapView || (typeof require === 'function' ? require('./umap-view.js') : null);
      if (!view?.normalizeConfig) fail('UMAP PlotView module is unavailable');
      return view.normalizeConfig(input);
    }
    if (kind !== undefined && kind !== 'fcs' && kind !== 'subset') fail('unknown panel config kind');
    const c = {kind:kind === 'subset' ? 'subset' : 'fcs'};
    for (const key of ['entryId', 'groupId', 'gate', 'x']) c[key] = id(field(input, key), key);
    if(c.kind==='subset')for(const key of ['branchId','runId','sourceId'])c[key]=id(field(input,key),key);
    else if(field(input,'sourceId')!==undefined)c.sourceId=id(field(input,'sourceId'),'sourceId');
    c.type = field(input, 'type');
    if (!types.has(c.type)) fail('invalid plot type');
    const y = field(input, 'y');
    if (c.type !== 'histogram' || (y !== undefined && y !== null && y !== '')) c.y = id(y, 'y');
    else c.y = null;
    if(c.kind==='subset'&&[c.x,c.y].some(ch=>ch==='UMAP1'||ch==='UMAP2'))fail('subset axes must be ordinary channels');
    const space = field(input, 'space');
    if (space !== undefined && space !== 'transformed') fail('comparison space must be transformed');
    c.space = 'transformed';
    c.ranges = {};
    const ranges = field(input, 'ranges');
    if (ranges !== undefined) {
      record(ranges, 'ranges');
      for (const ch of Object.keys(ranges)) {
        id(ch, 'range channel');
        const pair = field(ranges, ch);
        if (!Array.isArray(pair) || pair.length !== 2) fail('range must contain two finite ascending numbers');
        const lo = field(pair, '0'), hi = field(pair, '1');
        if (typeof lo !== 'number' || typeof hi !== 'number' || !Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) fail('range must contain two finite ascending numbers');
        c.ranges[ch] = [lo, hi];
      }
    }
    c.colormap = field(input, 'colormap') ?? 'classic';
    if (!['classic', 'viridis', 'gray'].includes(c.colormap)) fail('invalid colormap');
    const dotPalette = field(input, 'dotPalette');
    if (dotPalette !== undefined) {
      if (!['blue', 'teal', 'purple', 'orange', 'gray'].includes(dotPalette)) fail('invalid dot palette');
      c.dotPalette = dotPalette;
    }
    if (own(input, 'linePalette')) {
      const linePalette = field(input, 'linePalette');
      if (!['auto', 'blue', 'teal', 'purple', 'orange', 'gray'].includes(linePalette)) fail('invalid line palette');
      c.linePalette = linePalette;
    }
    c.densityStyle = 'native';
    if (own(input, 'densityStyle')) {
      const densityStyle = field(input, 'densityStyle');
      if (!['thumbnail', 'native'].includes(densityStyle)) fail('invalid density style');
    }
    c.histMode = field(input, 'histMode') ?? 'count';
    if (!['count', 'mode'].includes(c.histMode)) fail('invalid histogram mode');
    return c;
  }
  function describeConfig(config) {
    return config.kind === 'umap' ? 'UMAP · ' + config.runId + (config.gateId ? ' / ' + config.gateId : '') : config.entryId + ' / ' + config.gate;
  }
  // Clone only JSON data, rejecting getters, unsafe keys, cycles and non-finite
  // values. Per-panel UI may grow with the editor; preserve its unknown JSON
  // fields as well as views/history rather than truncating a saved session.
  function jsonData(value, label = 'panel UI', seen = new Set(), depth = 0) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'object' || depth > 80 || seen.has(value)) fail(label + ' must contain finite JSON data');
    if (!Array.isArray(value)) record(value, label);
    seen.add(value);
    const result = Array.isArray(value) ? [] : {};
    for (const key of Object.keys(value)) {
      if (unsafe.has(key)) fail(label + ' contains an unsafe key');
      result[key] = jsonData(field(value, key), label, seen, depth + 1);
    }
    seen.delete(value);
    return result;
  }
  // Without a plan this is a lossless UI snapshot: do not resolve highlight
  // conflicts before the caller has selected the panel's own group/branch plan.
  // normalizePanelUI(value, plan) optionally applies the pure highlight policy.
  function normalizePanelUI(value, plan) {
    if (value == null) value = {};
    record(value, 'panel.ui');
    const ui = Object.assign({selected:null, tool:'select', views:{}, history:[], activeViewId:null,
      trackingGate:null, trackingEnabled:false, backgate:false}, jsonData(value));
    if (plan !== undefined) {
      const mode = root.FacsHighlightMode || (typeof require === 'function' ? require('./highlight-mode.js') : null);
      if (!mode?.normalize) fail('Highlight mode module is unavailable');
      Object.assign(ui, mode.normalize(ui, plan));
    }
    return ui;
  }
  function refreshSlots(board) {
    board.slots = board.panels.slice(1).map(panel => panel.config === null ? null : validateConfig(panel.config));
    return board;
  }
  function normalizeBoard(input) {
    if (input === undefined || input === null) input = {};
    record(input, 'board');
    const version = field(input, 'version'), layout = field(input, 'layout');
    if (version !== undefined && version !== 1 && version !== 2) fail('unsupported board version');
    const values = field(input, 'panels'), legacy = field(input, 'slots');
    if (values !== undefined && !Array.isArray(values)) fail('board.panels must be an array');
    if (legacy !== undefined && !Array.isArray(legacy)) fail('board.slots must be an array');
    if (values && values.length > 36) fail('board has more than 36 panels');
    if (legacy && legacy.length > MAX_SLOTS) fail('board has more than 35 comparison slots');
    const used = new Set(), panels = [];
    for (let i = 0; i < (values ? values.length : 0); i++) {
      const value = record(field(values, String(i)), 'panel');
      const panelId = id(field(value, 'id'), 'panel.id');
      if (used.has(panelId)) fail('duplicate panel id');
      used.add(panelId);
      const config = field(value, 'config');
      panels.push({id:panelId, config:config == null ? null : validateConfig(config), ui:normalizePanelUI(field(value, 'ui'))});
    }
    for (let i = panels.length; i < 36; i++) {
      let panelId = 'panel-' + (i + 1), suffix = 1;
      while (used.has(panelId)) panelId = 'panel-' + (i + 1) + '-' + (++suffix);
      used.add(panelId);
      const config = !values && i > 0 && legacy ? field(legacy, String(i - 1)) : null;
      panels.push({id:panelId, config:config == null ? null : validateConfig(config), ui:normalizePanelUI()});
    }
    const requested = field(input, 'activePanelId');
    const activePanelId = typeof requested === 'string' && used.has(requested) ? requested : panels[0].id;
    const wanted = layout === 'sixteen' ? 'twenty' : layout;
    return refreshSlots({version:2, layout:typeof wanted === 'string' && own(layouts, wanted) ? wanted : 'single', panels, activePanelId});
  }
  function panelIndex(board, ref) {
    const index = typeof ref === 'string' ? board.panels.findIndex(panel => panel.id === ref) : ref;
    if (!Number.isInteger(index) || index < 0 || index > 35) fail('unknown panel id or index');
    return index;
  }
  function setPanel(board, ref, config, ui) {
    const next = normalizeBoard(board), index = panelIndex(next, ref);
    next.panels[index].config = config === null ? null : validateConfig(config);
    if (ui !== undefined) next.panels[index].ui = normalizePanelUI(ui);
    return refreshSlots(next);
  }
  function swapPanels(board, from, to) {
    const next = normalizeBoard(board), a = panelIndex(next, from), b = panelIndex(next, to);
    [next.panels[a], next.panels[b]] = [next.panels[b], next.panels[a]];
    return refreshSlots(next);
  }
  function setSlot(board, index, config) { slotIndex(index); return setPanel(board, index + 1, config); }
  function swapSlots(board, from, to) { slotIndex(from); slotIndex(to); return swapPanels(board, from + 1, to + 1); }

  // Compatibility-only entry for older callers without mainPanel. The current
  // workbench uses createController; keep this adapter and migration tests.
  function createLegacyController(opts) {
    record(opts, 'controller options');
    const {host, getBoard, setBoard, captureCurrent, renderPlot, activatePlot} = opts;
    if (!host || !host.ownerDocument || typeof host.replaceChildren !== 'function') fail('host must be a DOM element');
    for (const [key, value] of Object.entries({getBoard, setBoard, captureCurrent, renderPlot, activatePlot})) {
      if (typeof value !== 'function') fail(key + ' callback is required');
    }
    const doc = host.ownerDocument, sourceRoot = opts.sourceRoot || doc;
    const token = 'facs-board-' + (++controllerSerial);
    const listeners = [], pending = new Set();
    let generation = 0, destroyed = false, swapFrom = null, drag = null, pointer = null;
    const board = () => normalizeBoard(getBoard());
    const notify = message => { if (!destroyed && typeof opts.notify === 'function') opts.notify(String(message)); };
    const errorText = error => error && error.message ? error.message : String(error);
    function listen(node, type, fn, options) {
      node.addEventListener(type, fn, options);
      listeners.push(() => node.removeEventListener(type, fn, options));
    }
    function validity(config) {
      if (!opts.isValid) return '';
      const result = opts.isValid(validateConfig(config));
      if (result && typeof result.then === 'function') fail('isValid must be synchronous');
      if (result === undefined || result === true || (result && result.valid === true)) return '';
      if (typeof result === 'string') return result || '样本、分组或门已不存在';
      if (result === false || (result && result.valid === false)) return result.message || '样本、分组或门已不存在';
      fail('isValid must return true, false, a reason, or {valid, message}');
    }
    function check(config) { const reason = validity(config); if (reason) fail(reason); }
    function cancel() {
      generation++;
      for (const task of pending) task.abort();
      pending.clear();
    }
    function element(tag, className, text) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }
    function button(action, text, disabled = false) {
      const node = element('button', 'board-slot-button', text);
      node.type = 'button'; node.disabled = disabled;
      node.setAttribute('data-board-action', action);
      return node;
    }
    function findSlot(target) {
      const slot = target && typeof target.closest === 'function' && target.closest('[data-board-slot]');
      return slot && host.contains(slot) ? Number(slot.getAttribute('data-board-slot')) : null;
    }
    function setStatus(row, text, invalid = false) {
      row.status.textContent = text; row.status.hidden = !text;
      row.card.setAttribute('data-board-status', invalid ? 'invalid' : (text ? 'loading' : 'ready'));
      row.card.setAttribute('aria-busy', text && !invalid ? 'true' : 'false');
      row.edit.disabled = invalid;
      // Never retain a previously valid image when its sample/plan/gate is gone.
      if (invalid && row.canvas.parentNode) row.canvas.remove();
    }
    async function paint(row, config, epoch) {
      const Controller = (doc.defaultView && doc.defaultView.AbortController) || root.AbortController;
      const abort = Controller ? new Controller() : {signal:undefined, abort() {}};
      pending.add(abort);
      const current = () => !destroyed && generation === epoch && !abort.signal?.aborted && host.contains(row.card);
      try {
        check(config);
        if (!current()) return;
        const privateConfig = validateConfig(config);
        setStatus(row, '正在绘制…');
        await renderPlot(row.canvas, privateConfig, {
          signal:abort.signal, isCurrent:current,
          isValid:() => current() && !validity(config)
        });
        if (!current()) return;
        check(config);
        setStatus(row, '');
      } catch (error) {
        if (current()) setStatus(row, '此图已失效：' + errorText(error), true);
      } finally { pending.delete(abort); }
    }
    function render() {
      if (destroyed) return Promise.resolve([]);
      // Every generation gets NEW canvases before async work starts. Even a
      // renderer ignoring AbortSignal can only draw into its detached old canvas.
      const next = board();
      const active = doc.activeElement;
      const focusIndex = findSlot(active), focusAction = active?.getAttribute?.('data-board-action');
      cancel();
      const epoch = generation, spec = layoutSpec(next.layout), cards = [], rows = [];
      host.hidden = !spec.slots;
      host.setAttribute('data-board-layout', next.layout);
      if (opts.layoutSelect) opts.layoutSelect.value = next.layout;
      if (opts.addButton) opts.addButton.disabled = !hasCapacity(next);
      for (let i = 0; i < spec.slots; i++) {
        const config = next.slots[i], card = element('section', 'board-slot');
        card.setAttribute('data-board-slot', String(i));
        card.setAttribute('aria-label', '比较图 ' + (i + 2));
        const displayTitle = config && typeof opts.describePlot === 'function' ? String(opts.describePlot(config)) : config ? describeConfig(config) : '';
        const title = element('div', 'board-slot-title', '图 ' + (i + 2) + (displayTitle ? ' · ' + displayTitle : ''));
        const toolbar = element('div', 'board-slot-toolbar');
        const handle = button('handle', '拖动交换', !config);
        handle.draggable = !!config;
        handle.setAttribute('aria-label', '拖动比较图 ' + (i + 2) + ' 交换位置');
        handle.setAttribute('data-board-handle', String(i));
        const put = button('put', '放入当前图');
        const edit = button('edit', '编辑此图', !config);
        const swap = button('swap', swapFrom === null ? '交换位置' : (swapFrom === i ? '取消交换' : '交换到此处'));
        swap.setAttribute('aria-pressed', String(swapFrom === i));
        const clear = button('clear', '清空', !config);
        toolbar.append(handle, put, edit, swap, clear);
        const status = element('div', 'board-slot-empty', config ? '正在绘制…' : '拖放图形，或放入当前图');
        status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
        card.append(title, toolbar, status);
        if (config) {
          const canvas = element('canvas', 'board-slot-canvas');
          canvas.width = 640; canvas.height = 480;
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', '只读比较图 ' + (i + 2) + '：' + describeConfig(config) + (config.kind === 'umap' ? '，UMAP1 × UMAP2' : '，' + config.x + (config.y ? ' × ' + config.y : '') + '，' + config.type));
          card.append(canvas); card.setAttribute('aria-busy', 'true');
          rows.push({card, canvas, status, edit, config});
        } else card.setAttribute('data-board-status', 'empty');
        cards.push(card);
      }
      host.replaceChildren(...cards);
      if (focusIndex !== null && focusAction && cards[focusIndex]) {
        const target = cards[focusIndex].querySelector('[data-board-action="' + focusAction + '"]');
        if (target && !target.disabled) target.focus();
      }
      return Promise.all(rows.map(row => paint(row, row.config, epoch)));
    }
    function persist(next) {
      if (destroyed) return false;
      const before = board(), clean = normalizeBoard(next);
      if (JSON.stringify(before) === JSON.stringify(clean)) return false;
      setBoard(clean); // Exactly one callback/undo checkpoint per UI operation.
      render().catch(error => notify(errorText(error)));
      return true;
    }
    function guarded(fn) {
      if (destroyed) return false;
      try { return fn(); } catch (error) { notify(errorText(error)); return false; }
    }
    function setLayout(layout) {
      return guarded(() => { layoutSpec(layout); const next = board(); next.layout = layout; swapFrom = null; return persist(next); });
    }
    function drop(index, config) {
      return guarded(() => { slotIndex(index); const value = validateConfig(config); check(value); return persist(setSlot(board(), index, value)); });
    }
    function clear(index) { return guarded(() => persist(setSlot(board(), index, null))); }
    function swap(from, to) { return guarded(() => { swapFrom = null; return persist(swapSlots(board(), from, to)); }); }
    function captureSnapshot(callback) {
      const value = callback();
      // Clone synchronous captures before yielding: main UI ranges may be a live
      // object and can change while the drag/drop handler is still on the stack.
      return value && typeof value.then === 'function'
        ? Promise.resolve(value).then(validateConfig) : validateConfig(value);
    }
    async function placeCurrent(index, add = false) {
      if (destroyed) return false;
      const epoch = generation;
      try {
        const config = await captureSnapshot(captureCurrent);
        if (destroyed || epoch !== generation) return false;
        check(config);
        const next = board();
        if (add) {
          if (next.layout === 'single') next.layout = 'focus';
          const n = layoutSpec(next.layout).slots;
          index = next.slots.slice(0, n).findIndex(item => item === null);
          if (index < 0) { notify('比较槽位已满；请选择一个槽位放入当前图'); return false; }
        }
        return persist(setSlot(next, index, config));
      } catch (error) { if (!destroyed && epoch === generation) notify(errorText(error)); return false; }
    }
    function hasCapacity(next) {
      const count = layoutSpec(next.layout === 'single' ? 'focus' : next.layout).slots;
      return next.slots.slice(0, count).some(config => config === null);
    }
    function canAddCurrent() { return !destroyed && hasCapacity(board()); }
    function addCurrent() { return placeCurrent(null, true); }
    function sourceConfig(source) {
      if (source === 'current') return captureSnapshot(captureCurrent);
      const value = validateConfig(typeof source === 'string' ? JSON.parse(source) : source);
      return value.kind !== 'umap' && opts.captureGate ? captureSnapshot(() => opts.captureGate(value)) : value;
    }
    async function activate(index) {
      const epoch = generation;
      try {
        const config = board().slots[index];
        if (!config || destroyed) return;
        check(config);
        if (epoch === generation) await activatePlot(validateConfig(config));
      } catch (error) { if (!destroyed && epoch === generation) notify(errorText(error)); }
    }
    listen(host, 'click', event => {
      const control = event.target?.closest?.('[data-board-action]');
      if (!control || !host.contains(control) || control.disabled) return;
      const index = findSlot(control), action = control.getAttribute('data-board-action');
      if (index === null) return;
      if (action === 'put') placeCurrent(index);
      if (action === 'clear') clear(index);
      if (action === 'edit') activate(index);
      if (action === 'swap') {
        if (swapFrom !== null && swapFrom !== index) swap(swapFrom, index);
        else {
          swapFrom = swapFrom === index ? null : index;
          if (swapFrom !== null) notify('选择目标槽位的“交换到此处”；再次点击可取消');
          render().catch(error => notify(errorText(error)));
        }
      }
    });
    listen(sourceRoot, 'dragstart', event => {
      if (destroyed || !event.dataTransfer || event.defaultPrevented) return;
      const handle = event.target?.closest?.('[data-board-handle]');
      const source = event.target?.closest?.('[data-plot-source]');
      try {
        if (handle && host.contains(handle)) {
          const index = findSlot(handle);
          if (!board().slots[index]) { event.preventDefault(); return; }
          drag = {index, epoch:generation};
          event.dataTransfer.setData(SLOT_MIME, JSON.stringify({board:token, index}));
          event.dataTransfer.effectAllowed = 'move';
        } else if (source) {
          const value = source.getAttribute('data-plot-source');
          // Capture immediately, not after the user changes sample or axes.
          const promise = Promise.resolve(sourceConfig(value)).then(validateConfig);
          promise.catch(() => {});
          drag = {config:promise, epoch:generation};
          event.dataTransfer.setData(PLOT_MIME, value);
          event.dataTransfer.effectAllowed = 'copy';
        }
        pointer = null;
      } catch (error) { drag = null; event.preventDefault(); notify(errorText(error)); }
    });
    function accepts(event) {
      const list = Array.from(event.dataTransfer?.types || []);
      return !!drag || list.includes(PLOT_MIME) || list.includes(SLOT_MIME);
    }
    listen(host, 'dragover', event => {
      if (findSlot(event.target) === null || !accepts(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = drag && own(drag, 'index') ? 'move' : 'copy';
    });
    listen(host, 'drop', async event => {
      const index = findSlot(event.target);
      if (index === null || !accepts(event)) return;
      event.preventDefault(); event.stopPropagation();
      const activeDrag = drag, epoch = generation;
      drag = null; pointer = null;
      try {
        if (activeDrag && activeDrag.epoch !== epoch) return;
        const transfer = event.dataTransfer;
        const moved = transfer?.getData(SLOT_MIME);
        if (moved) {
          const data = JSON.parse(moved);
          if (data.board !== token) fail('cannot swap slots from a different comparison board');
          swap(data.index, index); return;
        }
        if (activeDrag && own(activeDrag, 'index')) { swap(activeDrag.index, index); return; }
        const value = activeDrag ? await activeDrag.config : await sourceConfig(transfer?.getData(PLOT_MIME));
        if (!destroyed && epoch === generation) drop(index, value);
      } catch (error) { if (!destroyed && epoch === generation) notify(errorText(error)); }
    });
    listen(sourceRoot, 'dragend', () => { drag = null; pointer = null; });
    // Touch/pen can exchange slots without HTML drag-and-drop. Mouse normally
    // takes the native drag path; the toolbar swap button is the keyboard path.
    listen(host, 'pointerdown', event => {
      const handle = event.target?.closest?.('[data-board-handle]');
      if (!handle || handle.disabled || (event.button !== undefined && event.button !== 0)) return;
      pointer = {id:event.pointerId, index:findSlot(handle), x:event.clientX, y:event.clientY, moved:false, epoch:generation};
    });
    listen(sourceRoot, 'pointermove', event => {
      if (!pointer || event.pointerId !== pointer.id) return;
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= 6) pointer.moved = true;
      if (pointer.moved) event.preventDefault();
    }, {passive:false});
    listen(sourceRoot, 'pointerup', event => {
      if (!pointer || event.pointerId !== pointer.id) return;
      const value = pointer; pointer = null;
      if (!value.moved || value.epoch !== generation || destroyed) return;
      const target = typeof doc.elementFromPoint === 'function' ? doc.elementFromPoint(event.clientX, event.clientY) : event.target;
      const index = findSlot(target);
      if (index !== null) { event.preventDefault(); swap(value.index, index); }
    });
    listen(sourceRoot, 'pointercancel', () => { pointer = null; });
    listen(sourceRoot, 'keydown', event => {
      if (event.key === 'Escape' && (swapFrom !== null || pointer || drag)) {
        swapFrom = null; pointer = null; drag = null;
        render().catch(error => notify(errorText(error)));
      }
    });
    if (opts.layoutSelect) listen(opts.layoutSelect, 'change', () => setLayout(opts.layoutSelect.value));
    if (opts.addButton) listen(opts.addButton, 'click', addCurrent);
    function destroy() {
      if (destroyed) return;
      destroyed = true; cancel(); drag = null; pointer = null; swapFrom = null;
      for (const remove of listeners) remove();
      host.replaceChildren();
    }
    return {render, setLayout, drop, clear, swap, addCurrent, canAddCurrent, destroy};
  }

  function createController(opts) {
    record(opts, 'controller options');
    if (!opts.mainPanel) return createLegacyController(opts);
    const {host, mainPanel, getBoard, setBoard, captureCurrent, renderPlot} = opts;
    const onActivate = opts.onActivate || opts.activatePlot;
    if (!host?.ownerDocument || typeof host.replaceChildren !== 'function') fail('host must be a DOM element');
    if (mainPanel === host || mainPanel.contains(host) || mainPanel.ownerDocument !== host.ownerDocument) fail('mainPanel must be a separate element in the same document');
    for (const [key, value] of Object.entries({getBoard,setBoard,captureCurrent,renderPlot,onActivate})) {
      if (typeof value !== 'function') fail(key + ' callback is required');
    }
    const doc = host.ownerDocument, sourceRoot = opts.sourceRoot || doc;
    const originalParent = mainPanel.parentNode, originalNext = mainPanel.nextSibling;
    // Keep the actual editor discoverable by document.getElementById while no
    // panel can display it. A body-level sibling is outside the card grid and
    // host delegation; hidden + inert excludes it from layout, focus and input.
    const parking = doc.createElement('div');
    parking.className = 'board-editor-parking'; parking.hidden = true; parking.inert = true;
    parking.setAttribute('hidden',''); parking.setAttribute('inert','');
    parking.setAttribute('aria-hidden','true'); parking.setAttribute('data-board-editor-parking','');
    parking.setAttribute('style','display:none !important;pointer-events:none !important');
    const parkingParent = doc.body || (originalParent && !host.contains(originalParent) ? originalParent : host.parentNode) || doc.documentElement || host;
    parkingParent.append(parking);
    function parkEditor() {
      if (!doc.contains(parking)) parkingParent.append(parking);
      if (mainPanel.parentNode !== parking) parking.append(mainPanel);
    }
    const token = 'facs-panels-' + (++controllerSerial), listeners = [];
    const Abort = doc.defaultView?.AbortController || root.AbortController;
    const aborter = () => Abort ? new Abort() : {signal:undefined,abort() {}};
    let generation = 0, revision = 0, operation = 0, destroyed = false, initializing = false;
    let initialized = false, contextPanelId = null, contextBlank = null, migrationPending = false;
    let activation = null, drag = null, pointer = null;
    let rows = new Map(), resizeQueued = false, drainTimer = null, inFlight = null;
    const overscan = 240, previewRequests = new Map();
    let previewBytes = 0;
    const Resize = doc.defaultView?.ResizeObserver || root.ResizeObserver;
    const resizeObserver = Resize ? new Resize(entries => {
      for (const entry of entries) {
        const row = rows.get(findId(entry.target));
        if (!row?.canvas || row.body !== entry.target) continue;
        const box = entry.contentRect || row.body.getBoundingClientRect?.();
        if (!box || box.width <= 0 || box.height <= 0) continue;
        const size = box.width + 'x' + box.height;
        if (row.size !== size) { row.size = size; row.needsResize = true; }
      }
      onViewportChange();
    }) : null;
    const Intersection = doc.defaultView?.IntersectionObserver || root.IntersectionObserver;
    // Geometry gives a synchronous visible-before-overscan order, including
    // before the first observer delivery. The observer wakes it on layout shifts.
    const viewportObserver = Intersection ? new Intersection(scheduleDrain, {rootMargin:overscan+'px', threshold:0}) : null;
    const innerObserver = Intersection ? new Intersection(scheduleDrain, {threshold:0}) : null;
    const board = () => normalizeBoard(getBoard());
    const text = error => error?.message || String(error);
    const notify = message => { if (!destroyed) opts.notify?.(String(message)); };
    const isPromise = value => value && typeof value.then === 'function';
    const later = (value, fn) => isPromise(value) ? Promise.resolve(value).then(fn) : fn(value);
    const caught = fn => {
      if (destroyed) return false;
      try {
        const value = fn();
        return isPromise(value) ? value.catch(error => { if (!destroyed) notify(text(error)); return false; }) : value;
      } catch (error) { notify(text(error)); return false; }
    };
    function listen(node, type, fn, options) {
      node.addEventListener(type, fn, options);
      listeners.push(() => node.removeEventListener(type, fn, options));
    }
    function el(tag, className, label) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (label !== undefined) node.textContent = label;
      return node;
    }
    function button(action, label, disabled = false) {
      const node = el('button', 'board-slot-button', label);
      node.type = 'button'; node.disabled = disabled;
      node.setAttribute('data-board-action', action);
      return node;
    }
    function validity(config) {
      if (!config) return '此面板为空';
      const result = opts.isValid ? opts.isValid(validateConfig(config)) : true;
      if (isPromise(result)) fail('isValid must be synchronous');
      if (result === undefined || result === true || result?.valid === true) return '';
      if (typeof result === 'string') return result || '样本、分组或门已不存在';
      if (result === false || result?.valid === false) return result?.message || '样本、分组或门已不存在';
      fail('isValid must return true, false, a reason, or {valid, message}');
    }
    function check(config) { const reason = validity(config); if (reason) fail(reason); }
    function findCard(target) {
      const card = target?.closest?.('[data-panel-id]');
      return card && host.contains(card) ? card : null;
    }
    function findId(target) { return findCard(target)?.getAttribute('data-panel-id') || null; }
    function write(next, reason, silent = false) {
      const clean = normalizeBoard(next), before = board();
      if (JSON.stringify(clean) === JSON.stringify(before) && field(getBoard() || {}, 'version') === 2) return false;
      revision++;
      setBoard(clean, {silent, reason});
      updateAddButton();
      return true;
    }
    function activePanel() {
      const next = board();
      return next.panels.find(panel => panel.id === next.activePanelId);
    }
    function isMulti() { return layoutSpec(board().layout).count > 1; }
    // Hidden cells never provide capacity and single never expands. A blank
    // active panel is the explicit destination before any other visible empty.
    function addTarget(next) {
      const visible = next.panels.slice(0, layoutSpec(next.layout).count);
      return visible.find(panel => panel.id === next.activePanelId && panel.config === null)
        || visible.find(panel => panel.config === null);
    }
    function copySource() {
      if (typeof opts.getCopySource !== 'function') return null;
      const value = opts.getCopySource();
      if (value === null || value === undefined) return null;
      const PromiseType=doc.defaultView?.Promise||root.Promise;
      if (typeof PromiseType==='function' && value instanceof PromiseType) {
        // The synchronous availability API cannot adopt a pending source.
        Promise.resolve(value).catch(() => {});
        fail('getCopySource must synchronously return {config,ui} or null');
      }
      record(value, 'copy source');
      if(field(value,'then')!==undefined)fail('copy source must be a synchronous record');
      const config = validateConfig(field(value, 'config')), local = field(value, 'ui');
      record(local, 'copy source.ui');
      const ui = normalizePanelUI(local);
      check(config);
      return {config, ui};
    }
    function canAddCurrent() {
      if (destroyed) return false;
      try {
        const next = board(), active = next.panels.find(panel => panel.id === next.activePanelId);
        if (!addTarget(next)) return false;
        return active.config === null ? !!copySource() : !validity(active.config);
      } catch (_) { return false; }
    }
    // Sort a derived list, never the stable panel array or card DOM. Real boxes
    // account for responsive grids; a 3px band absorbs subpixel row alignment.
    function visualPanels(next) {
      const spec=layoutSpec(next.layout), visible=next.panels.slice(0,spec.count), tolerance=3;
      const boxes=visible.map((panel,index)=>{
        const card=rows.get(panel.id)?.card, rect=card&&host.contains(card)&&card.getBoundingClientRect?.();
        return {panel,index,x:rect?.left,y:rect?.top,width:rect?.width,height:rect?.height};
      });
      const meaningful=boxes.every(box=>[box.x,box.y,box.width,box.height].every(Number.isFinite)&&box.width>0&&box.height>0)
        &&boxes.some(box=>Math.abs(box.x-boxes[0].x)>tolerance||Math.abs(box.y-boxes[0].y)>tolerance);
      if(!meaningful) {
        let cols=spec.cols;
        const getStyle=doc.defaultView?.getComputedStyle;
        const tracks=typeof getStyle==='function'?getStyle.call(doc.defaultView,host)?.gridTemplateColumns:'';
        if(typeof tracks==='string') {
          const widths=tracks.replace(/\[[^\]]*\]/g,'').trim().split(/\s+/);
          if(widths.length&&widths.every(width=>/^\d+(?:\.\d+)?px$/.test(width)))cols=widths.length;
        }
        for(const box of boxes) {
          // Focus reserves its first column for the tall main plot, unless a
          // responsive single-column grid has stacked all three cards.
          box.x=next.layout==='focus'&&cols>1?(box.index===0?0:1):box.index%cols;
          box.y=next.layout==='focus'&&cols>1?(box.index===0?0:box.index-1):Math.floor(box.index/cols);
        }
      }
      // Reading order: left to right, then top to bottom.
      return boxes.slice().sort((a,b)=>a.y-b.y||a.x-b.x||a.index-b.index).map(box=>box.panel);
    }
    function emptyTargets(next) {
      if(next.layout==='single')return [];
      const mainId=next.panels[0].id;
      return visualPanels(next).filter(panel=>panel.id!==mainId&&panel.id!==next.activePanelId&&panel.config===null);
    }
    function emptySubpanelIds() { return destroyed?[]:emptyTargets(board()).map(panel=>panel.id); }
    function canEnterEmpty() { return emptySubpanelIds().length>0; }
    function updateAddButton() { if (opts.addButton) opts.addButton.disabled = !canAddCurrent(); }
    function privateCapture(callback, clean) {
      const value = callback();
      // Clone before yielding so synchronous capture cannot retain live ranges.
      return isPromise(value) ? Promise.resolve(value).then(clean) : clean(value);
    }
    function captureUI() {
      return typeof opts.capturePanelUI === 'function'
        ? privateCapture(opts.capturePanelUI, normalizePanelUI) : undefined;
    }
    function rememberContext(panel) {
      contextPanelId = panel.id;
      contextBlank = panel.config === null;
    }
    function saveOutgoing(next) {
      const panel = next.panels.find(p => p.id === next.activePanelId);
      if (!panel?.config || contextPanelId !== panel.id || contextBlank !== false || validity(panel.config)) return next;
      const config = privateCapture(captureCurrent, validateConfig), ui = captureUI();
      const store = values => {
        check(values[0]);
        panel.config = values[0];
        if (values[1] !== undefined) panel.ui = values[1];
        return refreshSlots(next);
      };
      return isPromise(config) || isPromise(ui) ? Promise.all([config, ui]).then(store) : store([config,ui]);
    }
    function initialize() {
      if (initialized || initializing || destroyed) return;
      initializing = true;
      try {
        const raw = getBoard(), next = normalizeBoard(raw);
        // An explicit v2 empty panel stays empty. Only the v1 main plot is seeded
        // from the old editing context; all 15 comparison slots are retained.
        if ((!raw || field(raw, 'version') !== 2) && next.panels[0].config === null) {
          // A workbench without a selected sample (the blank copy above all, and
          // a draft whose embedded samples are gone) has no editing context to
          // seed the main panel from. That is not a panel error: leave the panel
          // empty, write the v2 board once, and keep the status line for real
          // messages such as a restored draft.
          let config, ui;
          try { config = privateCapture(captureCurrent, validateConfig); ui = captureUI(); }
          catch (error) { config = null; ui = undefined; }
          if (config === null) { /* nothing to migrate yet */ }
          else if (isPromise(config) || isPromise(ui)) {
            // The migration write below advances revision once before this
            // capture resolves. Any later edit/activation still invalidates it.
            const rev = revision + 1;
            migrationPending = true;
            Promise.all([config,ui]).then(values => {
              if (destroyed || revision !== rev || contextPanelId !== null) return;
              const latest = board();
              if (latest.panels[0].config) return;
              latest.panels[0].config = values[0];
              if (values[1] !== undefined) latest.panels[0].ui = values[1];
              rememberContext(latest.panels[0]);
              write(refreshSlots(latest), 'migrate-panels', true);
            }).catch(error => { if (!destroyed && revision === rev) notify(text(error)); }).finally(() => {
              migrationPending = false;
              if (!destroyed) repaint();
            });
          } else {
            next.panels[0].config = config;
            if (ui !== undefined) next.panels[0].ui = ui;
            rememberContext(next.panels[0]);
          }
        }
        initialized = true;
        write(refreshSlots(next), 'migrate-panels', true);
      } finally { initializing = false; }
    }
    function cancelPaints() {
      generation++;
      if (drainTimer !== null) clearTimeout(drainTimer);
      drainTimer = null;
      for (const row of rows.values()) finishPreview(row);
      inFlight?.abort.abort();
      // An already posted Worker job may still be running. Keep its slot until
      // it settles so successive board changes cannot fill the Worker FIFO.
    }
    function finishPreview(row) {
      row.previewDone?.();
      row.previewDone = null;
    }
    function scheduleDrain() {
      if (destroyed || drainTimer !== null || inFlight) return;
      drainTimer = setTimeout(() => {
        drainTimer = null;
        drain();
      }, 0);
    }
    function onViewportChange() {
      if (resizeQueued || destroyed) return;
      resizeQueued = true;
      Promise.resolve().then(() => {
        resizeQueued = false;
        if (destroyed) return;
        for (const row of rows.values()) if (row.needsResize && row.canvas && host.contains(row.card)) {
          row.needsResize = false;
          if (inFlight?.row === row) inFlight.abort.abort();
          if (row.card.getAttribute('data-board-status') === 'invalid') continue;
          // Isolate a renderer that is still writing to its old canvas.
          row.canvas.remove();
          row.canvas = makeCanvas(row); row.body.append(row.canvas);
          row.needsPaint = true;
        }
        scheduleDrain();
      });
    }
    function viewport() {
      const width = doc.documentElement?.clientWidth || doc.defaultView?.innerWidth || root.innerWidth;
      const height = doc.documentElement?.clientHeight || doc.defaultView?.innerHeight || root.innerHeight;
      if (!(width > 0 && height > 0)) return null;
      const box = {left:0, top:0, right:width, bottom:height};
      const style = doc.defaultView?.getComputedStyle?.bind(doc.defaultView) || root.getComputedStyle?.bind(root);
      if (!style) return box;
      // The browser also clips against nested scrolling ancestors. Apply the
      // same clipping when IntersectionObserver is unavailable.
      for (let node = host; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
        const css = style(node), rect = node.getBoundingClientRect?.();
        if (!rect || !css) continue;
        if (/^(auto|scroll|hidden|clip)$/.test(css.overflowX)) {
          box.left = Math.max(box.left, rect.left);
          box.right = Math.min(box.right, rect.right);
        }
        if (/^(auto|scroll|hidden|clip)$/.test(css.overflowY)) {
          box.top = Math.max(box.top, rect.top);
          box.bottom = Math.min(box.bottom, rect.bottom);
        }
      }
      return box;
    }
    function previewPriority(row, box) {
      if (!box) return 0; // Nonvisual/older hosts still get all their previews.
      if (box.left >= box.right || box.top >= box.bottom) return 2;
      const rect = row.card.getBoundingClientRect?.();
      if (!rect || !(rect.width > 0 && rect.height > 0)) return 2;
      const dx = Math.max(box.left - rect.right, rect.left - box.right, 0);
      const dy = Math.max(box.top - rect.bottom, rect.top - box.bottom, 0);
      if (!dx && !dy) return 0;
      return dx <= overscan && dy <= overscan ? 1 : 2;
    }
    function drain() {
      if (destroyed || inFlight) return;
      const box = viewport();
      let next = null, bestPriority = 2;
      for (const row of rows.values()) {
        if (!row.needsPaint || !row.canvas || !host.contains(row.card)) continue;
        const priority = previewPriority(row, box);
        if (priority === 2) {
          setStatus(row, '', 'deferred');
          finishPreview(row);
        } else if (priority < bestPriority) {
          next = row; bestPriority = priority;
        }
      }
      if (!next) return;
      const task = {row:next, abort:aborter(), canvas:next.canvas, epoch:generation};
      inFlight = task;
      next.needsPaint = false;
      void paint(task).finally(() => {
        inFlight = null;
        // A resize during the job may have scheduled the same card again.
        if (!next.needsPaint) finishPreview(next);
        scheduleDrain();
      });
    }
    function requestPreview(payload, current) {
      if (!current()) return Promise.resolve(null);
      // Subset masks are byte-level inputs. Avoid serializing or hashing them
      // on the UI thread, and do not reuse by a weaker identity than the engine.
      if (payload.subset) return opts.requestView(payload);
      const key = JSON.stringify(payload), existing = previewRequests.get(key);
      if (existing) {
        previewRequests.delete(key);
        previewRequests.set(key, existing);
        return existing.promise;
      }
      const item = {bytes:0, promise:Promise.resolve(opts.requestView(payload))};
      previewRequests.set(key, item);
      item.promise.then(result => {
        if (previewRequests.get(key) !== item) return;
        const product = result.plotProduct || {};
        const bytes = 2 * key.length + 1024 + (result.counts?.length || 0) * 192
          + ['x','y','mask','highlight'].reduce((sum, k) => sum + (result[k]?.byteLength || 0), 0)
          + Object.values(product).reduce((sum, value) => sum + (value?.byteLength || 0), 0);
        if (bytes > 24 * 1024 * 1024) { previewRequests.delete(key); return; }
        item.bytes = bytes; previewBytes += bytes;
        while (previewRequests.size > 32 || previewBytes > 24 * 1024 * 1024) {
          const oldest = previewRequests.keys().next().value;
          previewBytes -= previewRequests.get(oldest).bytes;
          previewRequests.delete(oldest);
        }
      }, () => { if (previewRequests.get(key) === item) previewRequests.delete(key); });
      return item.promise;
    }
    function setStatus(row, message, state) {
      row.status.textContent = message; row.status.hidden = !message;
      row.card.setAttribute('data-board-status', state);
      row.card.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
      if (state === 'invalid' && row.canvas?.parentNode) row.canvas.remove();
    }
    async function paint({row, epoch, abort, canvas}) {
      const original = JSON.stringify({config:row.panel.config,ui:row.panel.ui});
      const current = () => {
        if(destroyed || generation !== epoch || row.canvas !== canvas || abort.signal?.aborted || !host.contains(row.card))return false;
        const live=board().panels.find(panel=>panel.id===row.panel.id);
        return !!live && JSON.stringify({config:live.config,ui:live.ui})===original;
      };
      const quiet = !!row.quietRepaint;
      try {
        if (!current()) return;
        check(row.panel.config);
        if (quiet) { row.card.setAttribute('data-board-status','loading'); row.card.setAttribute('aria-busy','true'); row.status.hidden=true; }
        else setStatus(row, '正在绘制…', 'loading');
        await renderPlot(canvas, validateConfig(row.panel.config), {
          signal:abort.signal, isCurrent:current,
          isValid:() => current() && !validity(row.panel.config),
          requestView: typeof opts.requestView === 'function' ? payload => requestPreview(payload, current) : undefined,
          panelId:row.panel.id, panel:jsonData(row.panel), index:row.index, ui:normalizePanelUI(row.panel.ui)
        });
        if (!current()) return;
        check(row.panel.config);
        row.quietRepaint=false;
        setStatus(row, '', 'ready');
      } catch (error) {
        if (current()) {
          row.quietRepaint=false;
          const reason = text(error);
          setStatus(row, '此图已失效：' + reason, 'invalid');
          // A plot whose population was deleted is cleared like Delete on the
          // cell; transient load errors keep the cell so the next refresh can win.
          if (/已被删除或改名/.test(reason)) {
            const id = row.card?.getAttribute?.('data-panel-id');
            if (id) setTimeout(() => { try { clearPanel(id); } catch (_) {} }, 0);
          }
        }
      }
    }
    function sharedRun(config) {
      if(config?.kind!=='umap')return null;
      if(typeof opts.getRuns!=='function')return config.origin?.runId===config.runId?true:null;
      const runs=opts.getRuns();if(!Array.isArray(runs))fail('getRuns must synchronously return an array');
      const matches=runs.filter(run=>run.id===config.runId);if(matches.length!==1)return null;
      const run=matches[0];return run.version===2&&run.scope==='group'?run:null;
    }
    function assertSample(config,choice,previous=config) {
      if(config.kind!==previous.kind)fail('sample switch cannot change panel kind');
      if(config.sourceId!==undefined&&choice.sourceId!==undefined&&config.sourceId!==choice.sourceId)fail('sample/source mismatch');
      if(config.kind==='umap') {
        if(config.runId!==previous.runId||JSON.stringify(config.origin)!==JSON.stringify(previous.origin))fail('sample switch cannot replace immutable UMAP run origin');
        if(config.sourceId!==choice.sourceId)fail('UMAP sample/source mismatch');
        const run=sharedRun(previous);if(!run)fail('legacy UMAP run has fixed source identity');
        if(run!==true&&(!run.entries.some(e=>e.entryId===choice.entryId&&e.sourceId===choice.sourceId)||run.groupId!==choice.groupId))fail('UMAP sample is not a declared run member');
      }
      if(config.kind==='subset') {
        if(config.runId!==previous.runId||config.branchId!==previous.branchId)fail('sample switch cannot replace subset branch/run identity');
        if(config.sourceId!==choice.sourceId)fail('subset sample/source mismatch');
      }
    }
    function choicesFor(config) {
      if (!config || config.kind==='umap'&&!sharedRun(config) || typeof opts.getSampleChoices !== 'function') return [];
      const values = opts.getSampleChoices(validateConfig(config));
      if (!Array.isArray(values)) fail('getSampleChoices must synchronously return an array');
      const entries=new Set();
      return values.map(value => {
        const choice={entryId:id(field(record(value,'sample choice'),'entryId'),'entryId'),
          groupId:id(field(value,'groupId'),'groupId'),label:String(field(value,'label') ?? field(value,'entryId'))};
        if(entries.has(choice.entryId))fail('duplicate sample choice entry');entries.add(choice.entryId);
        const sourceId=field(value,'sourceId');if(sourceId!==undefined||config.kind==='umap'||config.kind==='subset')choice.sourceId=id(sourceId,'sourceId');
        if(field(value,'runId')!==undefined&&field(value,'runId')!==config.runId)fail('sample choice belongs to another UMAP run');
        assertSample({...config,...choice},choice,config);return choice;
      });
    }
    function makeCanvas(row) {
      const canvas = el('canvas','board-slot-canvas'); canvas.width=640; canvas.height=480;
      canvas.setAttribute('role','img');
      canvas.setAttribute('aria-label','图 '+(row.index+1)+'：'+describeConfig(row.panel.config)+'，单击激活并编辑');
      return canvas;
    }
    function sampleControls(panel,index) {
      const samples = el('div','board-panel-samples board-sample-controls'), choices = choicesFor(panel.config);
      const groupChoices = choices.filter(choice => choice.groupId === panel.config?.groupId);
      let parentConfig = null, parentReason = '';
      if (panel.config && typeof opts.getParentConfig === 'function') {
        try { parentConfig = opts.getParentConfig(validateConfig(panel.config), panel); }
        catch (error) { parentReason = text(error); }
      }
      const up = button('level-up','↑',!parentConfig);
      up.className += ' level-up';
      up.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 16V5M4.5 10.5 10 5l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      up.setAttribute('aria-label','返回上一层级');
      up.title = parentConfig ? '返回上一层级' : parentReason || '已在最顶层';
      const position = groupChoices.findIndex(choice => choice.entryId === panel.config?.entryId);
      const previous = button('sample-prev','‹',position < 0 || groupChoices.length < 2);
      previous.className += ' sample-step';
      previous.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M12.5 4 6.5 10l6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      previous.setAttribute('aria-label','上一个组内样本');
      const next = button('sample-next','›',position < 0 || groupChoices.length < 2);
      next.className += ' sample-step';
      next.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M7.5 4l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      next.setAttribute('aria-label','下一个组内样本');
      if (position >= 0 && groupChoices.length > 1) {
        const count = el('span','board-panel-sample-count board-sample-position',(position + 1) + '/' + groupChoices.length);
        samples.append(previous,count,next);
      }
      if (choices.length || panel.config && typeof opts.getSampleChoices==='function' && panel.config.kind!=='umap') {
        const label = choice => { const text=String(choice.label), at=text.indexOf(' / '); return at<0?text:text.slice(at+3); };
        const select = el('select','board-panel-sample-select');
        select.setAttribute('data-board-action','sample-select'); select.setAttribute('aria-label','选择图 '+(index+1)+' 的样本');
        for (const choice of choices) {
          const option = el('option','',label(choice)); option.value = choice.entryId;
          option.setAttribute('data-group-id',choice.groupId); select.append(option);
        }
        // Do not silently display the first choice when the current entry moved.
        if (panel.config && !choices.some(choice => choice.entryId === panel.config.entryId)) {
          const missing = el('option','',opts.isFiltering?.()?'当前样本不在筛选结果中':'当前样本已失效'); missing.value = panel.config?.entryId || ''; missing.disabled = true;
          select.append(missing);
        }
        select.value = panel.config?.entryId || choices[0]?.entryId || '';
        select.disabled=!choices.length;
        samples.append(select);
      }
      samples.append(up);
      const syncOn = typeof opts.getSyncSampleSwitch === 'function' && opts.getSyncSampleSwitch();
      if (syncOn && panel.config) {
        const visible=board().panels.slice(0,layoutSpec(board().layout).count).filter(value=>value.config);
        const key=value=>value.config.groupId+''+value.config.entryId,keys=[...new Set(visible.map(key))],tone=keys.indexOf(key(panel));
        if(tone>=0){const tones=['#2f7fb8','#3f9668','#b57a1f','#7b5bb0','#b0476f','#3a8f9c'];samples.style?.setProperty?.('--sync-tone',tones[tone%tones.length]);}
        samples.className += ' sync-sample';
      }
      return samples;
    }
    function refreshSampleMenus() {
      if (destroyed || initializing) return;
      for (const row of rows.values()) {
        const old=row.card.querySelector('.board-panel-samples');
        if (!old || !row.panel.config) continue;
        const focused=old.contains(doc.activeElement) ? doc.activeElement.getAttribute('data-board-action') : null;
        const fresh=sampleControls(row.panel,row.index);
        old.replaceWith(fresh);
        if(focused)fresh.querySelector('[data-board-action="'+focused+'"]')?.focus?.({preventScroll:true});
      }
    }
    function makeRow(panel, index, active, multi) {
      const card = el('section', 'board-slot board-panel'), body = el('div','board-panel-body');
      card.setAttribute('data-panel-id',panel.id); card.setAttribute('data-panel-index',String(index));
      card.setAttribute('data-panel-active',String(active)); card.setAttribute('aria-current',String(active));
      if (index > 0) card.setAttribute('data-board-slot',String(index - 1));
      card.tabIndex = 0;
      if (active && typeof opts.activeAccent === "function") { try { const accent = opts.activeAccent(); if (accent) card.style.setProperty("--gate-theme-color", String(accent)); } catch {} }
      const toolbar = el('div','board-slot-toolbar board-slot-header'), title = el('div','board-slot-title');
      const display = panel.config && opts.describePlot ? String(opts.describePlot(validateConfig(panel.config)))
        : panel.config ? describeConfig(panel.config) : '空面板';
      const fullTitle = 'P' + (index + 1) + ' ' + display;
      const fullTitleId = token + '-title-' + index;
      card.setAttribute('aria-labelledby', fullTitleId);
      // Keep a full-text title for both the card name and its visual preview.
      let parts = null;
      if (panel.config && typeof opts.describePlotParts === 'function') {
        try { parts = opts.describePlotParts(validateConfig(panel.config)); } catch { parts = null; }
      }
      title.classList.add('board-title-split');
      title.append(el('span','board-title-index','P' + (index + 1)));
      const name = el('span','board-title-name');
      if (parts && parts.sample != null) {
        // Hosts may supply pre-escaped markup for the sample name (the workbench
        // splits the auto 001_ prefix into its own chip); plain text otherwise.
        const sample = el('span','board-title-sample');
        if (parts.sampleHtml != null) sample.innerHTML = String(parts.sampleHtml);
        else sample.textContent = String(parts.sample);
        name.append(sample);
        // The population name is already shown in the gate badge under the
        // title; only add it here when the host explicitly supplies one.
        if (parts.gate != null && String(parts.gate).trim() !== '') name.append(el('span','board-title-sep',' / '),el('span','board-title-gate',String(parts.gate)));
      } else if (panel.config) name.append(display);
      const preview = el('span','board-title-preview',fullTitle);
      preview.setAttribute('id',fullTitleId);
      title.append(name,preview);
      toolbar.append(title);

      const status = el('div','board-slot-empty');
      status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
      body.append(status); card.append(toolbar,body);
      const row = {panel,index,card,body,status,canvas:null};
      if (!panel.config) {
        const put = button('put','放入图');
        put.className += ' board-slot-put';
        put.setAttribute('aria-label','放入图（P' + (index + 1) + '）');
        body.append(put);
        setStatus(row,'','empty');
        return row;
      }
      const badge = el('span','board-panel-active-label',active && multi ? '活动' : ''); badge.hidden = !active || !multi;
      badge.setAttribute('data-panel-active-label','');
      const samples = sampleControls(panel,index);
      const handle = button('handle','⠿',!panel.config); handle.draggable = !!panel.config;
      handle.setAttribute('data-board-handle',panel.id); handle.setAttribute('aria-label','拖动图 '+(index+1)+' 排序；Alt 加左右方向键交换');
      const menu = el('details','board-panel-menu'), summary = el('summary','','⋯');
      menu.setAttribute('name',token + '-menus');
      summary.setAttribute('aria-label','面板菜单');
      const actions = el('div','board-panel-menu-items');
      actions.append(button('put','放入当前图'),button('clear','清空',!panel.config));
      menu.append(summary,actions); toolbar.append(badge,samples);
      if (multi) {
        const focus = button('focus-view','放大查看');
        focus.className += ' board-focus-toggle';
        focus.setAttribute('aria-controls','comparison-board');
        toolbar.append(focus);
      }
      toolbar.append(handle,menu);
      let reason;
      try { reason = validity(panel.config); } catch (error) { reason = text(error); }
      if (reason) { setStatus(row,'此图已失效：'+reason,'invalid'); return row; }
      if (active) {
        body.append(mainPanel); setStatus(row,'','ready');
      } else {
        row.canvas=makeCanvas(row); body.append(row.canvas); setStatus(row,'正在绘制…','loading');
      }
      return row;
    }
    function loadContext(panel, index, reason) {
      activation?.abort(); activation=aborter();
      const abort=activation, panelId=panel.id, signature=JSON.stringify(panel.config);
      const current=()=>!destroyed && activation===abort && !abort.signal?.aborted
        && board().activePanelId===panelId && JSON.stringify(activePanel()?.config)===signature;
      rememberContext(panel);
      try {
        const result=onActivate(panel.config ? validateConfig(panel.config) : null,jsonData(panel),index,
          {signal:abort.signal,isCurrent:current,reason});
        if (isPromise(result)) Promise.resolve(result).catch(error=>{if(current())notify(text(error));});
      } catch (error) {
        notify(text(error));
        const row=rows.get(panelId);
        if(row){ parkEditor(); setStatus(row,'无法激活此图：'+text(error),'invalid'); }
        contextPanelId=null; contextBlank=null;
      }
    }
    function render(activateReason) {
      if (destroyed || initializing) return Promise.resolve([]);
      try { initialize(); } catch(error) { notify(text(error)); return Promise.resolve([]); }
      const next=board(), spec=layoutSpec(next.layout), focused=doc.activeElement;
      const focusId=findId(focused), focusAction=focused?.getAttribute?.('data-board-action');
      cancelPaints(); resizeObserver?.disconnect(); viewportObserver?.disconnect(); innerObserver?.disconnect();
      const epoch=generation, cards=[], painting=[], previousRows=rows; rows=new Map();
      host.hidden=false; host.setAttribute('data-board-layout',next.layout); host.setAttribute('data-panel-board','');
      if(opts.layoutSelect)opts.layoutSelect.value=next.layout;
      updateAddButton();
      // An unchanged active cell stays connected, including its editor body.
      // Rebuilding only the other cards avoids lostpointercapture during refresh.
      const oldActive=previousRows.get(next.activePanelId), activeIndex=next.panels.findIndex(panel=>panel.id===next.activePanelId);
      // The single view renders the active panel itself; panels stay in their
      // current order so switching back to a multi layout is unchanged.
      const visiblePanels=spec.count===1?[next.panels[activeIndex]||next.panels[0]]:next.panels.slice(0,spec.count);
      const activeDisplayIndex=spec.count===1?0:activeIndex;
      const canKeep=oldActive && mainPanel.parentNode===oldActive.body && host.contains(oldActive.card)
        && (spec.count===1||activeIndex<spec.count) && next.panels[activeIndex]?.config && !validity(next.panels[activeIndex].config)
        && typeof host.insertBefore==='function';
      if(!canKeep)mainPanel.remove();
      const paintVersion=opts.getPaintVersion?.()??0;
      const baseKey=(panel,i,active)=>JSON.stringify([panel.config,panel.ui,i,active,spec.count,opts.compactTitles?.()]);
      const paintKey=(panel,i,active)=>JSON.stringify([panel.config,panel.ui,i,active,spec.count,paintVersion]);
      for(let i=0;i<visiblePanels.length;i++) {
        const panel=visiblePanels[i], active=panel.id===next.activePanelId, key=paintKey(panel,i,active), base=baseKey(panel,i,active);
        let row, reused=false;
        if(active&&canKeep) {
          // Build a fresh header without detaching/reparenting the live editor.
          row=makeRow(panel,i,false,spec.count>1);row.canvas?.remove();
          row.canvas=null;row.body.remove();
          row.body=oldActive.body;row.status=oldActive.status;
          const header=row.card.children[0];oldActive.card.children[0]?.remove();
          oldActive.card.insertBefore(header,oldActive.body);row.card=oldActive.card;if(active&&typeof opts.activeAccent==="function"){try{const accent=opts.activeAccent();if(accent)row.card.style.setProperty("--gate-theme-color",String(accent));}catch{}}
          row.card.setAttribute('data-panel-index',String(i));row.card.setAttribute('data-panel-active','true');row.card.setAttribute('aria-current','true');
          row.card.setAttribute('aria-label','图 '+(i+1)+(spec.count>1?'，活动面板':''));
          if(i>0)row.card.setAttribute('data-board-slot',String(i-1));
          else row.card.removeAttribute?.('data-board-slot');
          const badge=header.querySelector('[data-panel-active-label]');if(badge){badge.textContent=spec.count>1?'活动':'';badge.hidden=spec.count===1;}
          setStatus(row,'','ready');row.paintKey=key;row.baseKey=base;
        } else {
          // An untouched, finished cell keeps its canvas and bitmap: no rebuild,
          // no repaint. A cell still loading is rebuilt instead, because the
          // switch that aborted its paint would otherwise leave 正在绘制… forever.
          const previous=previousRows.get(panel.id);
          if(previous&&previous.baseKey===base&&previous.canvas&&host.contains(previous.card)
            &&previous.card.getAttribute('data-panel-index')===String(i)
            &&previous.card.getAttribute('data-panel-active')===String(active)
            &&previous.card.getAttribute('data-board-status')==='ready') {
            row=previous;reused=true;row.panel=panel;row.index=i;
            if(row.paintKey!==key){row.paintKey=key;row.quietRepaint=true;}
          } else { row=makeRow(panel,i,active,spec.count>1); row.paintKey=key; }
          row.baseKey=base;
        }
        if(opts.isPinned?.(panel)&&spec.count>1)row.card.setAttribute('data-reference','true');
        else row.card.removeAttribute?.('data-reference');
        row.card.tabIndex=active?0:-1;
        rows.set(panel.id,row);cards.push(row.card);if(row.canvas&&(!reused||row.quietRepaint))painting.push(row);
      }
      if(canKeep) {
        const retained=new Set(cards);
        for(const child of Array.from(host.children))if(!retained.has(child))child.remove();
        for(let i=0;i<cards.length;i++)if(host.children[i]!==cards[i])host.insertBefore(cards[i],host.children[i]||null);
      } else host.replaceChildren(...cards);
      if (!mainPanel.parentNode) parkEditor();
      for (const row of rows.values()) if (row.canvas) {
        resizeObserver?.observe(row.body);
        viewportObserver?.observe(row.card);
        innerObserver?.observe(row.card);
      }
      const work = [];
      for (const row of painting) {
        const box = row.body.getBoundingClientRect?.();
        if (box) row.size = box.width + 'x' + box.height;
        row.needsPaint = true;
        work.push(new Promise(resolve => { row.previewDone = resolve; }));
      }
      if(focusId&&focusAction) {
        const target=rows.get(focusId)?.card.querySelector('[data-board-action="'+focusAction+'"]');
        if(target&&!target.disabled)target.focus();
      }
      const panel=next.panels[activeIndex];
      if (panel && (activateReason || contextPanelId!==panel.id || contextBlank!==(panel.config===null))
        && (!migrationPending || contextPanelId!==null)
        && rows.get(panel.id)?.card.getAttribute('data-board-status')!=='invalid') {
        loadContext(panel,activeDisplayIndex,activateReason || 'restore-panel');
      }
      // onActivate can synchronously post the editor request or even re-render.
      // Preview work only starts on a later turn, for the latest board.
      if (epoch === generation) scheduleDrain();
      return Promise.all(work);
    }
    function repaint(activateReason) { const work=render(activateReason); work.catch(error=>notify(text(error))); }
    function syncActive(config, ui) {
      return caught(()=>{
        initialize();
        const next=board(), panel=next.panels.find(p=>p.id===next.activePanelId), rev=revision;
        // A cleared/invalid parked editor is not an implicit source for an empty
        // active panel. Explicit config can still fill it during import/restore.
        if(config===undefined&&(!panel.config||contextPanelId!==panel.id||contextBlank!==false))return next;
        const value=config===undefined ? privateCapture(captureCurrent,validateConfig) : config===null ? null : validateConfig(config);
        const local=ui===undefined ? config===null||panel.config===null ? normalizePanelUI() : captureUI() : normalizePanelUI(ui);
        const store=values=>{
          if(destroyed || revision!==rev || board().activePanelId!==panel.id)return false;
          panel.config=values[0]; if(values[1]!==undefined)panel.ui=values[1];
          // Silent sync never activates. Leave a populated->blank transition
          // pending so the next render clears the live editor exactly once.
          if(panel.config)rememberContext(panel);
          refreshSlots(next); write(next,'sync-active',true); return normalizeBoard(next);
        };
        return isPromise(value)||isPromise(local) ? Promise.all([value,local]).then(store) : store([value,local]);
      });
    }
    function mutate(reason, transform, load = false, onCommit = null) {
      return caught(()=>{
        initialize(); const next=board(), rev=revision, epoch=generation, serial=++operation, signature=JSON.stringify(next);
        const current=()=>!destroyed&&revision===rev&&generation===epoch&&operation===serial&&JSON.stringify(board())===signature;
        const result=later(saveOutgoing(next),saved=>{
          if(!current())return false;
          const beforeActive=saved.activePanelId, changed=transform(saved);
          if(changed===false)return false;
          refreshSlots(saved);
          if(!current()||JSON.stringify(normalizeBoard(saved))===signature)return false;
          if(onCommit) {
            const result=onCommit(saved);
            if(isPromise(result)){Promise.resolve(result).catch(()=>{});fail('onCommit must be synchronous');}
            if(result===false||!current())return false;
          }
          const written=write(saved,reason);
          const switching=beforeActive!==saved.activePanelId||load;
          repaint(switching ? reason : undefined);
          return written;
        });
        return isPromise(result)?Promise.resolve(result).catch(error=>{if(current())notify(text(error));return false;}):result;
      });
    }
    function assertEnterSource(config,source) {
      if(config.entryId!==source.entryId||config.groupId!==source.groupId
        ||config.sourceId!==undefined&&source.sourceId!==undefined&&config.sourceId!==source.sourceId)fail('auto-enter sample/source mismatch');
      if(config.runId!==undefined&&source.runId!==undefined&&config.runId!==source.runId)fail('auto-enter cannot replace source run');
      if(config.kind==='umap'&&source.kind==='umap'&&JSON.stringify(config.origin)!==JSON.stringify(source.origin))fail('auto-enter cannot replace immutable UMAP origin');
      if(config.kind==='subset'&&source.kind==='subset'&&config.branchId!==source.branchId)fail('auto-enter cannot replace source branch');
    }
    function enterIntoEmpty(config,ui,options={}) {
      return caught(()=>{
        // Capacity is checked before migration, captures or any external hook.
        if(!emptyTargets(board()).length)return false;
        initialize();
        const next=board(), source=next.panels.find(panel=>panel.id===next.activePanelId);
        if(!emptyTargets(next).length)return false;
        if(next.panels.indexOf(source)>=layoutSpec(next.layout).count)fail('auto-enter source is hidden');
        const clean=validateConfig(config), local=normalizePanelUI(ui);
        record(options,'auto-enter options'); const hook=field(options,'onCommit');
        if(hook!==undefined&&typeof hook!=='function')fail('onCommit must be a synchronous function');
        check(source.config);check(clean);assertEnterSource(clean,source.config);
        const rev=revision,epoch=generation,serial=++operation,signature=JSON.stringify(next),sourceConfig=validateConfig(source.config);
        const current=()=>!destroyed&&revision===rev&&generation===epoch&&operation===serial&&JSON.stringify(board())===signature;
        return later(saveOutgoing(next),saved=>{
          if(!current())return false;
          const outgoing=saved.panels.find(panel=>panel.id===source.id);
          check(outgoing.config);check(clean);assertEnterSource(outgoing.config,sourceConfig);assertEnterSource(clean,outgoing.config);
          const target=emptyTargets(saved)[0];
          if(!target||!current())return false;
          if(hook) {
            const result=hook(Object.freeze({sourcePanelId:source.id,targetPanelId:target.id}));
            if(isPromise(result)){Promise.resolve(result).catch(()=>{});fail('onCommit must be synchronous');}
            if(result===false||!current()||emptyTargets(board())[0]?.id!==target.id)return false;
          }
          target.config=clean;target.ui=local;saved.activePanelId=target.id;refreshSlots(saved);
          const written=write(saved,'auto-enter');
          repaint('auto-enter');return written;
        });
      });
    }
    function activatePanel(panelId) {
      return caught(()=>{
        initialize(); const next=board(), index=panelIndex(next,panelId), panel=next.panels[index];
        if(index>=layoutSpec(next.layout).count)fail('panel is hidden by the current layout');
        if(panel.config)check(panel.config);
        if(next.activePanelId===panel.id)return false;
        return mutate('activate-panel',saved=>{saved.activePanelId=panel.id;});
      });
    }
    function visibleActive(next) {
      const spec=layoutSpec(next.layout);
      if(spec.count===1){
        if(!next.panels.some(panel=>panel.id===next.activePanelId))next.activePanelId=next.panels[0].id;
        return;
      }
      const visible=next.panels.slice(0,spec.count);
      if(!visible.some(panel=>panel.id===next.activePanelId))next.activePanelId=(visible.find(panel=>panel.config)||visible[0]).id;
    }
    function setLayout(layout) {
      return caught(()=>{layoutSpec(layout);return mutate('set-layout',next=>{
        next.layout=layout;
        // Single view renders whichever panel is active, without moving it in
        // the panel order; returning to a multi layout therefore keeps the
        // original arrangement and the same active subplot.
        if(layoutSpec(layout).count===1){
          if(!next.panels.some(panel=>panel.id===next.activePanelId))next.activePanelId=next.panels[0].id;
        } else visibleActive(next);
      });});
    }
    // Fill one visible page as a single undoable transaction. The active editor
    // is captured first and no hidden panel or pinned reference is rewritten.
    function fillPage(configs, referenceId, panelUI) {
      return mutate('fill-page',next=>{
        const visible=next.panels.slice(0,layoutSpec(next.layout).count);
        const targets=visible.filter(p=>p.id!==referenceId);
        if(!Array.isArray(configs)||!configs.length||configs.length>targets.length)fail('没有可用的目标图位');
        const entries=configs.map(cfg=>{const copy=validateConfig(cfg);check(copy);return copy;});
        const pinned=visible.find(p=>p.id===referenceId);
        if(referenceId&&(!pinned?.config||pinned.config.groupId!==entries[0].groupId))fail('参考图已失效');
        if(entries.some(c=>c.groupId!==entries[0].groupId))fail('仅可填入同组样本');
        targets.forEach((p,i)=>{p.config=entries[i]||null;p.ui=normalizePanelUI(p.config?panelUI:undefined);});
        next.activePanelId=targets[0].id;
      },true);
    }
    function dropPanel(ref,config,ui,options={}) {
      return caught(()=>{
        const clean=validateConfig(config), local=normalizePanelUI(ui);check(clean);
        record(options,'drop-panel options');const hook=field(options,'onCommit');
        if(hook!==undefined&&typeof hook!=='function')fail('onCommit must be a synchronous function');
        let targetId,sourceId;
        return mutate('drop-panel',next=>{
          check(clean);
          const index=panelIndex(next,ref), panel=next.panels[index];
          sourceId=next.activePanelId;targetId=panel.id;
          panel.config=clean; panel.ui=local;
          if(index<layoutSpec(next.layout).count)next.activePanelId=panel.id;
        },true,hook?()=>hook(Object.freeze({sourcePanelId:sourceId,targetPanelId:targetId})):null);
      });
    }
    function clearPanel(ref) {
      return caught(()=>{
        initialize(); const initial=board(), target=initial.panels[panelIndex(initial,ref)];
        if(target.config===null)return false;
        return mutate('clear-panel',next=>{
          const panel=next.panels.find(value=>value.id===target.id);
          panel.config=null; panel.ui=normalizePanelUI();
        },target.id===initial.activePanelId);
      });
    }
    // One mutation for several cells: clearing them one by one races the async
    // render and later calls can be rejected.
    function clearPanels(refs) {
      return caught(()=>{
        initialize(); const initial=board();
        const ids = new Set((refs || []).map(ref => initial.panels[panelIndex(initial, ref)].id));
        if (!initial.panels.some(panel => ids.has(panel.id) && panel.config !== null)) return false;
        return mutate('clear-panels', next => {
          for (const panel of next.panels) if (ids.has(panel.id)) { panel.config = null; panel.ui = normalizePanelUI(); }
        }, ids.has(initial.activePanelId));
      });
    }
    function swapPanelPositions(from,to) {
      return mutate('swap-panels',next=>{
        const a=panelIndex(next,from), b=panelIndex(next,to);
        [next.panels[a],next.panels[b]]=[next.panels[b],next.panels[a]];
        visibleActive(next);
      });
    }
    const drop=(index,config)=>caught(()=>{slotIndex(index);return dropPanel(index+1,config);});
    const clear=index=>caught(()=>{slotIndex(index);return clearPanel(index+1);});
    const swap=(from,to)=>caught(()=>{slotIndex(from);slotIndex(to);return swapPanelPositions(from+1,to+1);});
    function captureSnapshot(callback) { return privateCapture(callback,validateConfig); }
    function currentSnapshot(next) {
      const active=next.panels.find(panel=>panel.id===next.activePanelId);
      if(active.config===null)return copySource();
      check(active.config);
      const config=captureSnapshot(captureCurrent),ui=captureUI();
      return later(isPromise(config)||isPromise(ui)?Promise.all([config,ui]):[config,ui],values=>{
        check(values[0]);return {config:values[0],ui:values[1]};
      });
    }
    function placeCurrent(ref,add=false) {
      return caught(()=>{
        // Full single/multi adds are quiet and do not migrate/capture the editor.
        if(add&&!addTarget(board()))return false;
        initialize(); const next=board(), active=next.panels.find(panel=>panel.id===next.activePanelId);
        const target=add?addTarget(next):next.panels[panelIndex(next,ref)];
        if(!target)return false;
        const rev=revision,epoch=generation,serial=++operation,signature=JSON.stringify(next),blank=active.config===null;
        const current=()=>!destroyed&&revision===rev&&generation===epoch&&operation===serial&&JSON.stringify(board())===signature;
        let snapshot;
        // No valid remembered source is an unavailable command, not an error.
        if(blank) {
          try { snapshot=currentSnapshot(next); } catch (_) { updateAddButton();return false; }
          if(!snapshot){updateAddButton();return false;}
        } else snapshot=currentSnapshot(next);
        const sourceSignature=blank?JSON.stringify(snapshot):null;
        const finish=source=>{
          if(!current())return false;
          check(source.config);
          const local=normalizePanelUI(source.ui);
          if(blank) {
            let latest;
            try { latest=copySource(); } catch (_) { updateAddButton();return false; }
            if(!latest||JSON.stringify(latest)!==sourceSignature||!current())return false;
          } else if(contextPanelId===active.id&&contextBlank===false) {
            // The one capture supplies both outgoing preservation and the copy.
            // A second capture could race with itself or read a cleared editor.
            active.config=validateConfig(source.config);
            if(source.ui!==undefined)active.ui=normalizePanelUI(source.ui);
          }
          if(!current())return false;
          target.config=validateConfig(source.config);target.ui=local;
          if(next.panels.indexOf(target)<layoutSpec(next.layout).count)next.activePanelId=target.id;
          refreshSlots(next);
          const written=write(next,add?'add-current':'drop-panel');
          const selected=next.panels.find(panel=>panel.id===next.activePanelId);
          repaint(add?'add-current':'drop-panel');
          return written;
        };
        const result=later(snapshot,finish);
        return isPromise(result)?Promise.resolve(result).catch(error=>{if(current())notify(text(error));return false;}):result;
      });
    }
    const addCurrent=()=>placeCurrent(null,true);
    function sampleChoice(config,direction,entryId) {
      const choices=choicesFor(config),group=choices.filter(choice=>choice.groupId===config.groupId);
      if(!direction) {
        const choice=choices.find(value=>value.entryId===entryId);
        if(!choice)fail('sample choice no longer exists');
        return choice;
      }
      const position=group.findIndex(choice=>choice.entryId===config.entryId);
      if(position<0||!group.length){notify('当前筛选下无可用的组内样本；保留此图');return null;}
      return group.length===1?null:group[(position+(direction>0?1:-1)+group.length)%group.length];
    }
    function synchronizedSampleChange(panelId,direction,entryId) {
      const next=board(),initiator=next.panels.find(panel=>panel.id===panelId),original=validateConfig(initiator.config);
      check(original);
      const rev=revision,epoch=generation,serial=++operation,signature=JSON.stringify(next),abort=aborter();
      const current=()=>!destroyed&&operation===serial&&revision===rev&&generation===epoch&&JSON.stringify(board())===signature;
      return later(saveOutgoing(next),saved=>{
        if(!current()){abort.abort();return false;}
        const source=saved.panels.find(panel=>panel.id===panelId);check(source.config);
        assertEnterSource(source.config,original);
        const choice=sampleChoice(source.config,direction,entryId);
        if(!choice)return false;
        if(choice.groupId!==source.config.groupId)fail('synchronized sample switching cannot cross groups');
        const matching=saved.panels.slice(0,layoutSpec(saved.layout).count).filter(panel=>panel.config&&!opts.isPinned?.(panel)
          &&panel.config.groupId===source.config.groupId&&panel.config.entryId===source.config.entryId);
        if(typeof opts.onSampleSelect!=='function')fail('synchronized sample switching requires pure onSampleSelect callbacks');
        const precheck=panel=>{
          check(panel.config);
          const target=choicesFor(panel.config).find(value=>value.entryId===choice.entryId&&value.groupId===choice.groupId);
          if(!target)fail('selected sample is unavailable in a synchronized panel');
          if(target.sourceId!==choice.sourceId&&target.sourceId!==undefined&&choice.sourceId!==undefined)fail('synchronized sample/source mismatch');
          const candidate=validateConfig({...panel.config,...target});
          assertSample(candidate,target,panel.config);check(candidate);return target;
        };
        // Complete member/origin checks for every panel before invoking any
        // callback. One missing UMAP/subset member fails the whole operation.
        const targets=matching.map(precheck);
        const values=[];
        try {
          for(let index=0;index<matching.length;index++) {
            if(!current())break;
            const panel=matching[index],result=opts.onSampleSelect(validateConfig(panel.config),choice.entryId,jsonData(panel),
              {isCurrent:current,signal:abort.signal,choice:{...targets[index]},direction});
            const clean=value=>{if(value===undefined)fail('synchronized sample callback must return a config');return validateConfig(value);};
            values.push(isPromise(result)?Promise.resolve(result).then(clean):clean(result));
          }
        } catch(error) {
          abort.abort();for(const value of values)if(isPromise(value))value.catch(()=>{});throw error;
        }
        return later(values.some(isPromise)?Promise.all(values):values,configs=>{
          if(!current()){abort.abort();return false;}
          for(let index=0;index<matching.length;index++) {
            const panel=matching[index],config=configs[index],target=precheck(panel);
            if(config.entryId!==choice.entryId||config.groupId!==choice.groupId)fail('sample callback returned a different sample than the selected choice');
            assertSample(config,target,panel.config);check(config);
          }
          if(!current()){abort.abort();return false;}
          for(let index=0;index<matching.length;index++) {
            const panel=matching[index];panel.config=configs[index];
            if(panel.config.kind==='umap'||panel.config.kind==='subset')panel.ui=normalizePanelUI();
          }
          saved.activePanelId=panelId;refreshSlots(saved);
          const written=write(saved,'sync-sample-change');
          repaint('sync-sample-change');return written;
        });
      });
    }
    function sampleChange(ref,direction,entryId) {
      return caught(()=>{
        initialize(); const initial=board(), index=panelIndex(initial,ref), id=initial.panels[index].id;
        if(layoutSpec(initial.layout).count>1&&opts.isPinned?.(initial.panels[index]))fail('参考样本已固定。请先取消固定或切换其他图位。');
        if(initial.panels[index].config?.kind==='umap'&&!sharedRun(initial.panels[index].config))fail('legacy UMAP run has fixed source identity');
        if(layoutSpec(initial.layout).count>1&&typeof opts.getSyncSampleSwitch==='function'&&opts.getSyncSampleSwitch()) {
          if(index>=layoutSpec(initial.layout).count)fail('panel is hidden by the current layout');
          check(initial.panels[index].config);
          const choice=sampleChoice(initial.panels[index].config,direction,entryId);
          if(!choice)return false;
          if(choice.groupId===initial.panels[index].config.groupId)return synchronizedSampleChange(id,direction,entryId);
        }
        const begin=(synced=false)=>{
          if(!synced) {
            const saved=syncActive();
            if(isPromise(saved))return saved.then(value=>value?begin(true):false);
          }
          const next=board(), panel=next.panels.find(p=>p.id===id); check(panel.config);
          const choices=choicesFor(panel.config), group=choices.filter(choice=>choice.groupId===panel.config.groupId);
          const position=group.findIndex(choice=>choice.entryId===panel.config.entryId);
          let choice;
          if(direction) {
            if(position<0||group.length===0){notify('当前筛选下无可用的组内样本；保留此图');return false;}
            if(group.length===1)return false;
            choice=group[(position+(direction>0?1:-1)+group.length)%group.length];
          } else {
            choice=choices.find(value=>value.entryId===entryId);
            if(!choice)fail('sample choice no longer exists');
          }
          const serial=++operation,rev=revision,signature=JSON.stringify(panel.config),abort=aborter();
          const current=()=>!destroyed&&operation===serial&&revision===rev&&board().activePanelId===id
            &&JSON.stringify(activePanel()?.config)===signature;
          const special=panel.config.kind==='umap'||panel.config.kind==='subset';
          const callback=special?opts.onSampleSelect:direction?opts.onSampleStep:opts.onSampleSelect;
          if(special&&typeof callback!=='function')fail('UMAP/subset sample selection requires onSampleSelect validation');
          let value=typeof callback==='function'
            ?callback(validateConfig(panel.config),special?choice.entryId:direction||entryId,jsonData(panel),{isCurrent:current,signal:abort.signal,choice:{...choice},direction})
            :{...validateConfig(panel.config),entryId:choice.entryId,groupId:choice.groupId,...(choice.sourceId?{sourceId:choice.sourceId}:{})};
          if(value!==undefined&&!isPromise(value))value=validateConfig(value);
          return later(value,result=>{
            if(!current()) {
              abort.abort();
              // A documented callback may commit the selected config itself
              // (including syncActive/persist) instead of returning one. Accept
              // only that same panel and exact choice; never adopt a later user
              // action or a response after switching active panels.
              const live=activePanel();
              if(result===undefined&&!destroyed&&operation===serial&&board().activePanelId===id
                &&live?.config?.entryId===choice.entryId&&live.config.groupId===choice.groupId) {
                assertSample(live.config,choice,panel.config);check(live.config);
                if(special){const saved=board(),target=saved.panels.find(p=>p.id===id);target.ui=normalizePanelUI();refreshSlots(saved);write(saved,'sample-change');repaint('sample-change');return true;}
                rememberContext(live);repaint();return true;
              }
              return false;
            }
            const captured=result===undefined?captureSnapshot(captureCurrent):validateConfig(result);
            return later(captured,config=>{
              if(!current())return false;
              if(direction&&config.groupId!==panel.config.groupId)fail('sample stepping cannot cross groups');
              if(config.entryId!==choice.entryId||config.groupId!==choice.groupId)fail('sample callback returned a different sample than the selected choice');
              assertSample(config,choice,panel.config);check(config);
              // Do not recapture the outgoing global config here: an optional
              // callback may already have installed the newly selected sample.
              const latest=board(),target=latest.panels.find(p=>p.id===id);
              target.config=config;if(special)target.ui=normalizePanelUI();refreshSlots(latest);write(latest,'sample-change');
              repaint('sample-change');return true;
            });
          });
        };
        if(initial.activePanelId===id)return begin();
        return later(activatePanel(id),()=>board().activePanelId===id?begin():false);
      });
    }
    const stepSample=(ref,direction)=>sampleChange(ref,direction<0?-1:1);
    const selectSample=(ref,entryId)=>sampleChange(ref,0,entryId);
    // Replace one panel with its parent level. The callback owns the view
    // semantics (gate tree, UMAP run, subset branch); this controller only
    // validates and swaps the config so the panel keeps its own history.
    const levelUp=ref=>caught(()=>{
      const next=board(),panel=next.panels[panelIndex(next,ref)];
      if(!panel.config||typeof opts.getParentConfig!=='function')return false;
      const parent=opts.getParentConfig(validateConfig(panel.config),panel);
      if(!parent)return false;
      return dropPanel(panel.id,parent,panel.ui);
    });
    function panelMenu(target) {
      const menu=target?.closest?.('.board-panel-menu');
      return menu&&host.contains(menu)?menu:null;
    }
    function closeMenus(except=null) {
      for(const menu of host.querySelectorAll('.board-panel-menu'))if(menu!==except&&menu.open)menu.open=false;
    }
    // Capture on the document, ahead of the host's first-stroke activation. Only
    // close <details>; no render, preventDefault or propagation changes here.
    listen(doc,'pointerdown',event=>{
      if(event.isPrimary===false||(event.button!==undefined&&event.button!==0))return;
      closeMenus(panelMenu(event.target));
    },true);
    // Keep native summary toggling/keyboard behavior. Closing the previous menu
    // before the default click action also covers browsers without details[name].
    listen(host,'click',event=>{
      const menu=panelMenu(event.target);
      if(menu&&event.target?.closest?.('summary'))closeMenus(menu);
    },true);
    listen(host,'toggle',event=>{
      const menu=panelMenu(event.target);
      if(menu===event.target&&menu.open)closeMenus(menu);
    },true);
    listen(host,'pointerdown',event=>{
      if(event.button!==undefined&&event.button!==0)return;
      const card=findCard(event.target), control=event.target?.closest?.('[data-board-action]');
      if(!card||control||event.target?.closest?.('summary'))return;
      const id=card.getAttribute('data-panel-id');
      if(id!==board().activePanelId&&card.getAttribute('data-board-status')!=='invalid')activatePanel(id);
    },true);
    listen(host,'click',event=>{
      const control=event.target?.closest?.('[data-board-action]'),id=findId(event.target);
      if(!id)return;
      if(control&&host.contains(control)) {
        if(control.disabled)return;
        const action=control.getAttribute('data-board-action');
        if(action==='put')placeCurrent(id);
        else if(action==='clear')clearPanel(id);
        else if(action==='sample-prev')stepSample(id,-1);
        else if(action==='sample-next')stepSample(id,1);
        else if(action==='level-up')levelUp(id);
      } else if(!event.target?.closest?.('summary')&&id!==board().activePanelId)activatePanel(id);
    });
    listen(host,'change',event=>{
      const control=event.target?.closest?.('[data-board-action="sample-select"]'),id=findId(control);
      if(id&&control&&!control.disabled){selectSample(id,control.value);return;}
    });
    listen(host,'keydown',event=>{
      const id=findId(event.target),control=event.target?.closest?.('[data-board-action]');
      if(!id)return;
      if(event.altKey&&control?.getAttribute('data-board-action')==='handle'&&['ArrowLeft','ArrowRight'].includes(event.key)) {
        const next=board(),from=panelIndex(next,id),to=from+(event.key==='ArrowLeft'?-1:1);
        if(to>=0&&to<layoutSpec(next.layout).count){event.preventDefault();swapPanelPositions(id,to);}
      } else if(!control&&['Enter',' '].includes(event.key)&&event.target===findCard(event.target)) {
        event.preventDefault();activatePanel(id);
      }
    });
    function sourceConfig(source) {
      if(source==='current') {
        const snapshot=currentSnapshot(board());
        return later(snapshot,value=>{if(!value)fail('没有可复制的图形');return value;});
      }
      const value=validateConfig(typeof source==='string'?JSON.parse(source):source);
      const config=value.kind!=='umap'&&opts.captureGate?captureSnapshot(()=>opts.captureGate(value)):value;
      return later(config,clean=>({config:clean,ui:undefined}));
    }
    listen(sourceRoot,'dragstart',event=>{
      if(destroyed||!event.dataTransfer||event.defaultPrevented)return;
      const handle=event.target?.closest?.('[data-board-handle]'),source=event.target?.closest?.('[data-plot-source]');
      try {
        if(handle&&host.contains(handle)) {
          const id=findId(handle);if(!board().panels.find(panel=>panel.id===id)?.config){event.preventDefault();return;}
          drag={id,epoch:generation};event.dataTransfer.setData(SLOT_MIME,JSON.stringify({board:token,panelId:id}));
          event.dataTransfer.effectAllowed='move';
        } else if(source) {
          const value=source.getAttribute('data-plot-source'),config=Promise.resolve(sourceConfig(value));config.catch(()=>{});
          drag={config,epoch:generation};event.dataTransfer.setData(PLOT_MIME,value);event.dataTransfer.effectAllowed='copy';
          host.classList.add('plot-drop-active');
        }
        pointer=null;
      } catch(error){drag=null;event.preventDefault();notify(text(error));}
    });
    function accepts(event) {
      const types=Array.from(event.dataTransfer?.types||[]);
      return !!drag||types.includes(PLOT_MIME)||types.includes(SLOT_MIME);
    }
    function acceptsLayoutDrop(event) { return LAYOUT_MIMES.some(type => Array.from(event.dataTransfer?.types||[]).includes(type)); }
    function clearDropHover() {
      for (const node of host.querySelectorAll('.plot-drop-hover')) node.classList.remove('plot-drop-hover');
    }
    listen(host,'dragleave',event=>{ if(!host.contains(event.relatedTarget)) clearDropHover(); });
    listen(host,'dragover',event=>{
      if(acceptsLayoutDrop(event))return;
      if(!findId(event.target)||!accepts(event))return;
      event.preventDefault();event.dataTransfer.dropEffect=drag?.id?'move':'copy';
      const body=event.target?.closest?.('.board-panel-body');
      for (const node of host.querySelectorAll('.plot-drop-hover')) if(node!==body)node.classList.remove('plot-drop-hover');
      if(body&&body!==null&&!drag?.id) body.classList.add('plot-drop-hover');
    });
    listen(host,'drop',async event=>{
      if(acceptsLayoutDrop(event))return;
      const id=findId(event.target);if(!id||!accepts(event))return;
      event.preventDefault();event.stopPropagation();host.classList.remove('plot-drop-active');clearDropHover();
      const currentDrag=drag,epoch=generation,rev=revision;drag=null;pointer=null;
      try {
        if(currentDrag&&currentDrag.epoch!==epoch)return;
        const transfer=event.dataTransfer,moved=transfer?.getData(SLOT_MIME);
        if(moved) {
          const data=JSON.parse(moved);if(data.board!==token)fail('cannot swap panels from a different comparison board');
          swapPanelPositions(data.panelId,id);return;
        }
        if(currentDrag?.id){swapPanelPositions(currentDrag.id,id);return;}
        const source=currentDrag?await currentDrag.config:await sourceConfig(transfer?.getData(PLOT_MIME));
        if(!destroyed&&generation===epoch&&revision===rev)dropPanel(id,source.config,source.ui);
      } catch(error){if(!destroyed&&generation===epoch)notify(text(error));}
    });
    listen(sourceRoot,'dragend',()=>{drag=null;pointer=null;host.classList.remove('plot-drop-active');clearDropHover();});
    listen(host,'pointerdown',event=>{
      const handle=event.target?.closest?.('[data-board-handle]');
      if(!handle||handle.disabled||(event.button!==undefined&&event.button!==0))return;
      pointer={id:event.pointerId,panelId:findId(handle),x:event.clientX,y:event.clientY,moved:false,epoch:generation};
    });
    listen(sourceRoot,'pointermove',event=>{
      if(!pointer||event.pointerId!==pointer.id)return;
      if(Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y)>=6)pointer.moved=true;
      if(pointer.moved)event.preventDefault();
    },{passive:false});
    listen(sourceRoot,'pointerup',event=>{
      if(!pointer||event.pointerId!==pointer.id)return;
      const value=pointer;pointer=null;if(!value.moved||value.epoch!==generation||destroyed)return;
      const id=findId(typeof doc.elementFromPoint==='function'?doc.elementFromPoint(event.clientX,event.clientY):event.target);
      if(id){event.preventDefault();swapPanelPositions(value.panelId,id);}
    });
    listen(sourceRoot,'pointercancel',()=>{pointer=null;});
    listen(doc,'keydown',event=>{
      if(event.key!=='Escape')return;
      const focused=doc.activeElement,menu=panelMenu(focused);
      const returnFocus=menu?.open&&focused!==menu.querySelector('summary');
      closeMenus();
      if(returnFocus)menu.querySelector('summary')?.focus();
      drag=null;pointer=null;
    },true);
    if(opts.layoutSelect)listen(opts.layoutSelect,'change',()=>setLayout(opts.layoutSelect.value));
    if(opts.addButton)listen(opts.addButton,'click',addCurrent);
    // Capturing scroll also covers an embedded board with nested scrollers.
    listen(doc,'scroll',scheduleDrain,{capture:true,passive:true});
    const view = doc.defaultView?.addEventListener ? doc.defaultView : root;
    if (view.addEventListener) listen(view,'resize',() => {
      if (!resizeObserver) for (const row of rows.values()) if (row.canvas) row.needsResize = true;
      onViewportChange();
    });
    function destroy() {
      if(destroyed)return;destroyed=true;operation++;cancelPaints();resizeObserver?.disconnect();viewportObserver?.disconnect();innerObserver?.disconnect();activation?.abort();drag=null;pointer=null;
      previewRequests.clear(); previewBytes = 0;
      for(const remove of listeners)remove();
      mainPanel.remove();host.replaceChildren();rows.clear();
      if(originalParent) {
        if(originalNext?.parentNode===originalParent&&typeof originalParent.insertBefore==='function')originalParent.insertBefore(mainPanel,originalNext);
        else originalParent.append(mainPanel);
      }
      parking.remove();
    }
    return {render,setLayout,drop,clear,swap,addCurrent,canAddCurrent,destroy,syncActive,activePanel,activatePanel,isMulti,
      refreshSampleMenus,fillPage,dropPanel,clearPanel,clearPanels,swapPanels:swapPanelPositions,stepSample,selectSample,emptySubpanelIds,canEnterEmpty,enterIntoEmpty};
  }

  const api = {layoutSpec, normalizeBoard, normalizePanelUI, setPanel, swapPanels, setSlot, swapSlots, validateConfig, createController, create:createController};
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  root.FacsPlotBoard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
