/* Free-form layout canvas: place population figures, statistics, text and panel
 * letters on a paged canvas, with parent/child connectors, and apply the same
 * layout to every sample in a group as a block grid. Owns DOM only; all geometry
 * and validation live in layout-model.js and every write goes through the
 * controller options supplied by app.js.
 *
 * FacsLayoutEditor.create({document, getState, getMeta, getEntries, getPlan,
 *   activeGroupId, groupName, renderFigure, figureSvg, statValue, snapshot,
 *   commit, setLayouts, notify, download, getDark, gateLabel, gateColor})
 */
(function (root) {
  'use strict';
  const M = () => root.FacsLayoutModel || (typeof require === 'function' ? require('./layout-model.js') : null);
  const MIME_POPULATION = 'application/x-facs-population';
  const MIME_STAT = 'application/x-facs-stat';
  // A plot dragged from the gate tree / panel is already a full plot config.
  const MIME_PLOT = 'application/x-facs-plot+json';
  const HANDLES = Object.freeze(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
  // Sample-name labels offer the three families users actually reach for in a
  // figure legend: the UI sans face, a serif face, and a monospaced face.
  const SAMPLE_FONTS = Object.freeze({
    sans: '"Segoe UI", "Microsoft YaHei", Arial, sans-serif',
    serif: 'Georgia, "Songti SC", SimSun, serif',
    mono: 'Consolas, "Courier New", monospace'
  });
  function sampleFont(item) { return SAMPLE_FONTS[item?.family] || SAMPLE_FONTS.sans; }

  // Canvas encoders generally stamp PNGs with a nominal 96 dpi. Set the
  // publication resolution in pHYs too, without decoding or re-encoding IDAT.
  async function pngResolution(blob, dpi) {
    const bytes = new Uint8Array(21), view = new DataView(bytes.buffer);
    view.setUint32(0,9); bytes.set([112,72,89,115],4);
    const ppm = Math.round(dpi/.0254);
    view.setUint32(8,ppm);view.setUint32(12,ppm);bytes[16]=1;
    let crc=0xffffffff;
    for (const n of bytes.subarray(4,17)) {
      crc ^= n;
      for (let j=0;j<8;j++) crc=(crc>>>1)^((crc & 1)?0xedb88320:0);
    }
    view.setUint32(17,crc^0xffffffff);
    let offset=8;
    while (offset+12<=blob.size) {
      const chunk=new DataView(await blob.slice(offset,offset+8).arrayBuffer());
      const end=offset+12+chunk.getUint32(0),type=chunk.getUint32(4);
      if (end>blob.size) break;
      if (type===0x70485973 || type===0x49444154) { // pHYs or IDAT
        return new Blob([blob.slice(0,offset),bytes,blob.slice(type===0x70485973?end:offset)],{type:'image/png'});
      }
      offset=end;
    }
    throw new Error('PNG 结构无效，无法写入分辨率');
  }

  function create(options) {
    const doc = options.document || root.document;
    const notify = options.notify || (() => {});
    const model = M();
    if (!model) throw new Error('Layout editor needs FacsLayoutModel');
    let host = null, viewport = null, stage = null, content = null, canvasArea = null, zoom = 1;
    let shell = null, fullscreenHost = null, fullscreenState = null;
    // Screen offset of the content origin; the canvas has no scroll extents.
    const camera = {x: 0, y: 0};
    let cameraMode = 'cover', cameraIdentity = null;
    let selection = new Set(), drag = null, disposed = false;
    let sampleBlocks = [], samplePaintTimer = null, sampleJobRunning = false;
    let connectorTimer = null;
    const connectorDirty = new Set();
    let spaceDown = false, panTool = false, pan = null, dragMoved = false, insideCanvas = false, cleanupDocument = null, resizeObserver = null;
    let dragPayload = null, guideLayer = null, dropIndicator = null, marquee = null;
    // Pointer capture on the canvas retargets click/dblclick to the canvas itself,
    // so remember what the press actually hit (and still resolve by coordinates).
    let pointerDownTarget = null;
    let gapPreview = null, previewDialog = null, templateIndex = 0;
    const limit = (value, low, high) => Math.max(low, Math.min(high, value));

    const state = () => options.getState();
    const layouts = () => state().layouts || model.emptyLayouts();
    const groupId = () => options.activeGroupId();
    const groupLayouts = () => (layouts().items || []).filter(layout => layout.groupId === groupId());
    // Every group remembers which layout was selected last (and which view mode
    // it was in). A single global ui.layoutId used to be overwritten as soon as
    // another group mounted its 组图 tab, so coming back showed 组图 1 instead of
    // the layout the user had arranged. Legacy files/drafts keep ui.layoutId as
    // the fallback for the active group.
    const selectedLayoutId = () => {
      const ui = state().ui || {}, map = ui.layoutByGroup;
      const saved = map && typeof map === 'object' ? map[groupId()] : null;
      return typeof saved === 'string' && saved ? saved : (typeof ui.layoutId === 'string' ? ui.layoutId : null);
    };
    function rememberSelectedLayout(id) {
      const ui = state().ui || (state().ui = {});
      const map = ui.layoutByGroup && typeof ui.layoutByGroup === 'object' && !Array.isArray(ui.layoutByGroup) ? {...ui.layoutByGroup} : {};
      if (id) map[groupId()] = id; else delete map[groupId()];
      ui.layoutByGroup = map;
      ui.layoutId = id || null;
    }
    const currentLayout = () => {
      const list = groupLayouts();
      const wanted = selectedLayoutId();
      return list.find(layout => layout.id === wanted) || list[0] || null;
    };

    function commitLayouts(next, text, before) {
      // Snapshot before replacing the layouts: callers that omit `before` used
      // to capture the already-mutated state, so undo restored the deletion.
      const prior = before || options.snapshot();
      options.setLayouts(next);
      options.commit(prior, text);
    }
    function writeLayout(layout, text, before) {
      const all = model.clone(layouts());
      const index = all.items.findIndex(item => item.id === layout.id);
      if (index < 0) all.items.push(layout); else all.items[index] = layout;
      commitLayouts(all, text, before);
    }

    // ------------------------------------------------------------ viewport
    // Unbounded canvas: a camera (screen offset + zoom) maps content pixels to
    // the viewport. Nothing is clipped to a page; item coordinates are free and
    // exports derive their size from the visible content bounds.
    function pageOf() {
      const layout = currentLayout();
      if (!layout) return {w: model.PAGE_PRESETS.a4.w, h: model.PAGE_PRESETS.a4.h};
      if (viewMode() === 'samples' && layout.applied?.blocks?.length) {
        const margin = layout.page.margin;
        const areaW = Math.max(1, layout.page.w - margin * 2), areaH = Math.max(1, layout.page.h - margin * 2);
        const right = Math.max(...layout.applied.blocks.map(block => margin + (block.x + block.w) * areaW), layout.page.w);
        const bottom = Math.max(...layout.applied.blocks.map(block => margin + (block.y + block.h) * areaH), layout.page.h);
        return {w: Math.ceil(right + margin), h: Math.ceil(bottom + margin)};
      }
      return layout.page;
    }
    // Bounds in content space (page origin), so camera and export share one frame.
    function layoutBounds(layout, pad = 18, mode = viewMode()) {
      if (!layout) { const page = pageOf(); return {x: 0, y: 0, w: page.w, h: page.h}; }
      if (mode === 'samples' && layout.applied?.blocks?.length) {
        const boxes = layout.applied.blocks.map(block => blockMetrics(layout, block));
        const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
        const right = Math.max(...boxes.map(box => box.x + box.w)), bottom = Math.max(...boxes.map(box => box.y + box.h));
        return {x: x - pad, y: y - pad, w: right - x + pad * 2, h: bottom - y + pad * 2};
      }
      const margin = layout.page?.margin || 0, box = contentBounds(layout, pad);
      return {x: margin + box.x, y: margin + box.y, w: box.w, h: box.h};
    }
    function applyZoom() {
      if (!stage || !content) return;
      content.style.left = '0px';
      content.style.top = '0px';
      content.style.width = '0px';
      content.style.height = '0px';
      content.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${zoom})`;
      content.style.transformOrigin = '0 0';
      // The dot grid belongs to the canvas, so it scales and pans with the camera.
      // Below ~14 screen px the dots would merge into a grey wash, so the tile
      // grows by whole grid steps instead (still aligned with the snap grid).
      const layout = currentLayout(), base = Math.max(6, Number(layout?.page?.grid) || 24) * zoom;
      let step = base;
      if (step < 14) step *= Math.ceil(14 / step);
      stage.style.backgroundSize = `${step}px ${step}px`;
      stage.style.backgroundPosition = `${mod(camera.x, step)}px ${mod(camera.y, step)}px`;
      // Dots by default; the 画布 switch swaps them for ruled grid lines.
      stage.classList.toggle('is-grid-lines', layout?.page?.gridLines === true);
      syncZoomDisplay();
      scheduleSamplePaint();
    }
    function syncZoomDisplay() {
      const picker = shell?.querySelector('.layout-zoom-preset');
      if (!picker) return;
      const exact = Math.round(zoom * 1000) / 10;
      const current = picker.querySelector('.layout-zoom-current');
      if (current) current.textContent = exact + '%';
      picker.value = 'current';
    }
    function mod(value, size) { return ((value % size) + size) % size; }
    function centerCamera(bounds, k) {
      const width = viewport?.clientWidth || 0, height = viewport?.clientHeight || 0;
      camera.x = width / 2 - (bounds.x + bounds.w / 2) * k;
      camera.y = height / 2 - (bounds.y + bounds.h / 2) * k;
      zoom = k;
    }
    function updateCamera(resetScroll = false) {
      if (!viewport || !viewport.clientWidth || !viewport.clientHeight) return;
      const layout = currentLayout(), width = viewport.clientWidth, height = viewport.clientHeight;
      const hasContent = viewMode() === 'template' && layout?.items.some(item => !item.hidden);
      const hasBlocks = viewMode() === 'samples' && layout?.applied?.blocks?.length;
      if (cameraMode === 'manual' && !resetScroll) { applyZoom(); return; }
      if (hasContent || hasBlocks) {
        const bounds = layoutBounds(layout);
        const pad = 48;
        const fit = Math.min(8, (width - pad) / Math.max(1, bounds.w), (height - pad) / Math.max(1, bounds.h));
        const k = cameraMode === 'content' ? Math.max(.15, fit) : Math.max(.15, Math.min(1, fit));
        centerCamera(bounds, k);
      } else {
        zoom = 1;
        camera.x = Math.round(width / 2);
        camera.y = Math.round(height / 2);
      }
      applyZoom();
    }

    function fitToWorkspace(mode = 'content') {
      cameraMode = mode;
      updateCamera(true);
    }
    function resetView() {
      cameraMode = 'manual';
      const layout = currentLayout();
      const bounds = layout && (layout.items?.some(item => !item.hidden) || layout.applied?.blocks?.length) ? layoutBounds(layout) : {x: 0, y: 0, w: 1, h: 1};
      centerCamera(bounds, 1);
      applyZoom();
    }

    function rememberViewMode(mode) {
      const ui = state().ui || (state().ui = {});
      const value = mode === 'samples' && hasApplied() ? 'samples' : 'template';
      const map = ui.layoutViewByGroup && typeof ui.layoutViewByGroup === 'object' && !Array.isArray(ui.layoutViewByGroup) ? {...ui.layoutViewByGroup} : {};
      map[groupId()] = value;
      ui.layoutViewByGroup = map;
      ui.layoutViewMode = value;
      return value;
    }
    function setViewMode(mode) {
      rememberViewMode(mode);
      options.persist?.();
      selection.clear();
      paint();
      ensureTemplateSampleName();
    }

    // The 抓手 tool turns the whole viewport into a pan surface: the cursor
    // becomes grab and a left-button drag moves the camera instead of picking
    // or marquee-selecting. Keep the button and viewport class in step with
    // the flag from every entry point (mount, paint, toolbar refresh).
    function syncPanToolUi() {
      viewport?.classList.toggle('is-pan-tool', panTool);
      const button = shell?.querySelector('.layout-toolbar .layout-pan-tool');
      if (!button) return;
      button.setAttribute('aria-pressed', String(panTool));
      button.classList.toggle('is-active', panTool);
    }
    function setPanTool(on) {
      panTool = !!on;
      if (!panTool && pan) endPan();
      syncPanToolUi();
      updateToolbar();
    }

    function updateToolbar() {
      syncPanToolUi();
      const bar = shell?.querySelector('.layout-toolbar');
      if (!bar) return;
      const mode = viewMode(), layout = currentLayout(), samples = bar.querySelector('.layout-mode-samples');
      const tab = toolbarTab();
      for (const button of bar.querySelectorAll('.layout-tab-button')) {
        const on = button.dataset.layoutTab === tab;
        button.setAttribute('aria-selected', String(on));
        button.classList.toggle('is-active', on);
        // Roving tabindex: the app's drawer setTab also walks [data-tab], so the
        // layout tabs use their own attribute and keep keyboard focus here.
        button.tabIndex = on ? 0 : -1;
      }
      for (const panel of bar.querySelectorAll('.layout-tab-panel')) panel.hidden = panel.dataset.tabPanel !== tab;
      // Alignment follows the selection in either view; distribute needs one
      // more box than align because it keeps both ends of the row fixed.
      syncActionState();
      // 全部样品 is always available: switching to it applies the current
      // template look to every sample on demand.
      if (samples) { samples.disabled = false; samples.removeAttribute('aria-disabled'); }
      // setAttribute (not toggleAttribute): the initial markup carries
      // aria-pressed="true"/"false", and toggleAttribute(name, true) keeps that
      // stale value, so after a remount 模板 stayed highlighted in samples mode.
      bar.querySelector('.layout-mode-template')?.setAttribute('aria-pressed', String(mode === 'template'));
      samples?.setAttribute('aria-pressed', String(mode === 'samples'));
      bar.querySelector('.layout-fit-content')?.toggleAttribute('hidden', mode !== 'template');
      const toolbar=bar.querySelector('.layout-tool-buttons');
      if (toolbar && !('focusGroup' in toolbar) &&
          !Array.from(toolbar.querySelectorAll('button')).some(button=>button.tabIndex===0 && !button.hidden)) {
        for (const button of toolbar.querySelectorAll('button')) button.tabIndex=button===samples ? 0 : -1;
      }
      const status = bar.querySelector('.layout-toolbar-status');
      if (status) status.textContent = panTool
        ? '抓手模式 · 拖动画布平移（再点抓手或按 Esc 退出）'
        : mode === 'samples'
          ? `${layout?.applied?.blocks?.length || 0} 个样品 · 空格拖动画布`
          : '模板编辑 · 空格拖动画布';
      const full = bar.querySelector('.layout-fullscreen-button');
      if (full) {
        full.setAttribute('aria-pressed', String(!!fullscreenState));
        full.textContent = fullscreenState ? '⤡ 退出全屏' : '⛶ 全屏';
      }
    }
    // Align/distribute/apply live in the inspector tabs now; keep their state in
    // step with the selection in both places the editor can show them.
    function syncActionState() {
      const mode = viewMode();
      const alignCount = mode === 'samples' ? selectedBlocks().length : alignableItems().length;
      for (const root of [shell?.querySelector('.layout-toolbar'), shell?.querySelector('.layout-inspector')]) {
        if (!root) continue;
        for (const button of root.querySelectorAll('[data-align-need]')) {
          button.disabled = alignCount < (Number(button.dataset.alignNeed) || 2);
        }
        const count = root.querySelector('.layout-align-count');
        if (count) count.textContent = alignCount ? `已选 ${alignCount} 个` : '未选中元素';
      }
    }
    function zoomAt(factor) {
      if (!viewport) return;
      const next = Math.max(.15, Math.min(8, zoom * factor));
      if (Math.abs(next - zoom) < 0.0005 || drag || marquee || pan) return;
      // Zoom around the centre of what is actually displayed, not the cursor.
      const px = (viewport.clientWidth || viewport.getBoundingClientRect().width || 0) / 2;
      const py = (viewport.clientHeight || viewport.getBoundingClientRect().height || 0) / 2;
      cameraMode = 'manual';
      camera.x = px - (px - camera.x) * (next / zoom);
      camera.y = py - (py - camera.y) * (next / zoom);
      zoom = next;
      applyZoom();
    }
    function onWheel(event) {
      event.preventDefault();
      const delta = Number(event.deltaY || event.deltaX || 0);
      if (!Number.isFinite(delta) || !delta) return;
      zoomAt(Math.exp(Math.max(-60, Math.min(60, -delta * 0.002))));
    }

    // ------------------------------------------------------------- rendering
    function dropSamplePaints() {
      if (samplePaintTimer !== null) clearTimeout(samplePaintTimer);
      if (connectorTimer !== null) clearTimeout(connectorTimer);
      samplePaintTimer = connectorTimer = null;
      sampleBlocks = [];
      connectorDirty.clear();
    }

    function scheduleSamplePaint() {
      if (disposed || samplePaintTimer !== null || sampleJobRunning || !sampleBlocks.length) return;
      samplePaintTimer = setTimeout(() => {
        samplePaintTimer = null;
        const box = viewport?.getBoundingClientRect();
        if (!box || !(box.width > 0 && box.height > 0)) return;
        const page = doc.documentElement;
        const left = Math.max(0, box.left), top = Math.max(0, box.top);
        const right = Math.min(page?.clientWidth || box.right, box.right);
        const bottom = Math.min(page?.clientHeight || box.bottom, box.bottom);
        if (right <= left || bottom <= top) return;
        const overscan = 160;
        let winner = -1, best = Infinity;
        for (let i = 0; i < sampleBlocks.length; i++) {
          const rect = sampleBlocks[i].holder.getBoundingClientRect();
          if (!(rect.width > 0 && rect.height > 0)) continue;
          const gap = Math.max(left - rect.right, rect.left - right, top - rect.bottom, rect.top - bottom, 0);
          if (gap <= overscan && gap < best) { winner = i; best = gap; }
          if (gap === 0) break;
        }
        if (winner < 0) return;
        const block = sampleBlocks[winner], job = block.jobs.shift();
        if (!block.jobs.length) sampleBlocks.splice(winner, 1);
        if (!content?.contains(block.holder)) { scheduleSamplePaint(); return; }
        sampleJobRunning = true;
        Promise.resolve().then(job).finally(() => { sampleJobRunning = false; scheduleSamplePaint(); });
      }, 0);
    }

    function queueConnectorRefresh(block, node) {
      if (!content?.contains(node)) return;
      connectorDirty.add(block);
      if (connectorTimer !== null) return;
      connectorTimer = setTimeout(() => {
        connectorTimer = null;
        for (const target of connectorDirty) refreshConnectors(target);
        connectorDirty.clear();
      }, 0);
    }

    function itemElement(item, scale, block, blockEntryId = null, blockPaint = null) {
      const node = doc.createElement('div');
      node.className = 'layout-item layout-item-' + item.kind + (item.locked ? ' is-locked' : '') + (item.hidden ? ' is-hidden' : '');
      node.dataset.itemId = item.id;
      node.style.left = item.x + 'px';
      node.style.top = item.y + 'px';
      node.style.width = item.w + 'px';
      node.style.height = item.h + 'px';
      node.style.zIndex = String(item.z || 1);
      if (scale && scale !== 1) node.style.transform = `scale(${scale})`;
      if (item.kind === 'figure') {
        if (currentLayout()?.options?.figureBackground === false) node.style.background = 'transparent';
        const canvas = doc.createElement('canvas');
        canvas.className = 'layout-figure';
        const width = Math.max(40, Math.round(item.w)), height = Math.max(40, Math.round(item.h));
        node.appendChild(canvas);
        const entry = entryFor(item, blockEntryId);
        const render = async () => {
          if (!content?.contains(node)) return;
          try { await options.renderFigure?.(entry, item, {canvas, width, height, scale}); }
          catch (error) {
            if (!content?.contains(node)) return;
            const flag = doc.createElement('p');
            flag.className = 'layout-placeholder';
            flag.textContent = error?.message || '图不可用';
            node.replaceChildren(flag);
          }
          // Connectors need both figures' measured axes. Draw once when this
          // block's figures finish instead of rerouting for every image.
          if (!blockPaint || --blockPaint.figuresRemaining === 0) queueConnectorRefresh(blockPaint, node);
        };
        if (blockPaint) {
          blockPaint.figuresRemaining++;
          blockPaint.jobs.push(render);
        } else void Promise.resolve().then(render);
        if (item.showGate && currentLayout()?.options?.showGateNames !== false) {
          const badge = doc.createElement('span');
          badge.className = 'layout-gate-badge';
          badge.textContent = options.gateLabel?.(item.plot.gate) || item.plot.gate || '全部事件';
          badge.style.setProperty('--gate-color', options.gateColor?.(item.plot.gate) || '#617587');
          node.appendChild(badge);
        }
        if (item.missingGate) {
          const flag = doc.createElement('span');
          flag.className = 'layout-missing';
          flag.textContent = '缺少门：' + item.missingGate;
          node.appendChild(flag);
        }
      } else if (item.kind === 'stat') {
        const span = doc.createElement('span');
        span.className = 'layout-stat';
        span.style.fontSize = item.size + 'px';
        span.style.color = item.color;
        span.style.fontWeight = item.bold ? '600' : '400';
        span.textContent = '…';
        node.appendChild(span);
        const render = async () => {
          if (!content?.contains(node)) return;
          try {
            const value = await options.statValue?.(entryFor(item, blockEntryId), item);
            span.textContent = value?.text ?? '—';
            if (value?.error) node.title = value.error;
          } catch (error) { span.textContent = '—'; node.title = error.message; }
        };
        if (blockPaint) blockPaint.jobs.push(render);
        else void Promise.resolve().then(render);
      } else if (item.kind === 'text') {
        const span = doc.createElement('span');
        span.className = 'layout-text';
        span.textContent = item.text;
        span.style.fontSize = item.size + 'px';
        span.style.color = item.color;
        span.style.fontWeight = item.bold ? '600' : '400';
        span.style.textAlign = item.align;
        node.appendChild(span);
      } else if (item.kind === 'sample') {
        // Dynamic caption: the block's own entry in 全部样品 mode, otherwise the
        // sample currently open in the workbench.
        const span = doc.createElement('span');
        span.className = 'layout-sample-name';
        const value = sampleTextFor(item, blockEntryId);
        span.title = value;
        // Keep an inner box so a too-narrow caption (esp. centered/right
        // aligned) ellipsizes at the end instead of clipping the leading
        // characters of the sample name.
        const text = doc.createElement('span');
        text.className = 'layout-sample-text';
        text.textContent = value;
        span.appendChild(text);
        span.style.fontSize = item.size + 'px';
        span.style.color = item.color;
        span.style.fontWeight = item.bold ? '600' : '400';
        span.style.fontFamily = sampleFont(item);
        span.style.textAlign = item.align;
        node.appendChild(span);
      } else {
        const span = doc.createElement('span');
        span.className = 'layout-letter';
        span.textContent = item.label;
        span.style.fontSize = item.size + 'px';
        span.style.color = item.color;
        span.style.fontWeight = item.bold ? '700' : '500';
        node.appendChild(span);
      }
      if (!block) {
        for (const handle of HANDLES) {
          const grip = doc.createElement('span');
          grip.className = 'layout-handle layout-handle-' + handle;
          grip.dataset.handle = handle;
          node.appendChild(grip);
        }
      }
      return node;
    }

    function entryFor(item, blockEntryId = null, {entries = options.getEntries() || [], layout = currentLayout(), sampleId = state().ui?.sampleId} = {}) {
      const attached = item?.attach && layout?.items?.find(entry => entry.id === item.attach);
      const binding = attached?.sample && attached.sample !== 'current' ? attached.sample
        : item?.sample && item.sample !== 'current' ? item.sample : null;
      // In applied mode the block owns the sample context. Explicit fixed
      // bindings, including a host figure for an attached statistic, override it.
      const wanted = binding || blockEntryId || sampleId;
      return entries.find(entry => entry.id === wanted) || (blockEntryId || binding ? null : entries[0] || null);
    }

    function sampleDisplay(item) {
      const source = item?.display || {};
      return {showExtension: source.showExtension !== false, showGroup: source.showGroup === true};
    }
    function sampleTextFor(item, blockEntryId = null, resolution) {
      const entry = entryFor(item, blockEntryId, resolution);
      if (!entry) return '（无样品）';
      const display = sampleDisplay(item);
      let name = String(entry.name || '');
      if (!display.showExtension) name = name.replace(/\.fcs$/i, '');
      if (display.showGroup && entry.groupName) name = entry.groupName + ' · ' + name;
      return String(item.prefix || '') + name;
    }

    // A stat attached to a figure sits just inside that figure's lower-left
    // corner; moving or resizing the figure carries it along.
    function effective(item, items) {
      if (item.kind !== 'stat' || !item.attach) return item;
      const host = items.find(entry => entry.id === item.attach);
      if (!host) return item;
      return {...item, x: host.x + 8, y: host.y + host.h - item.h - 8};
    }

    function renderItems(layer, items, {scale = 1, block = false, blockEntryId = null, blockPaint = null} = {}) {
      layer.replaceChildren();
      const sorted = [...items].filter(item => !item.hidden).sort((a, b) => (a.z || 0) - (b.z || 0));
      for (const item of sorted) layer.appendChild(itemElement(effective(item, items), scale, block, blockEntryId, blockPaint));
    }

    function contentBounds(layout, pad = 18) {
      const visible = (layout.items || []).filter(item => !item.hidden);
      if (!visible.length) return {x: 0, y: 0, w: layout.page.w, h: layout.page.h};
      const boxes = visible.map(item => effective(item, layout.items));
      const x = Math.min(...boxes.map(item => item.x));
      const y = Math.min(...boxes.map(item => item.y));
      const right = Math.max(...boxes.map(item => item.x + item.w));
      const bottom = Math.max(...boxes.map(item => item.y + item.h));
      // Unbounded: content may sit (and extend) anywhere, including negative
      // coordinates. Export and camera use this same box.
      return {x: x - pad, y: y - pad, w: right - x + pad * 2, h: bottom - y + pad * 2};
    }

    function blockMetrics(layout, block) {
      const margin = layout.page.margin;
      const areaW = Math.max(1, layout.page.w - margin * 2), areaH = Math.max(1, layout.page.h - margin * 2);
      const width = Math.max(1, block.w * areaW), height = Math.max(1, block.h * areaH);
      const bounds = contentBounds(layout);
      const scale = Math.min(width / Math.max(1, bounds.w), height / Math.max(1, bounds.h));
      return {margin, areaW, areaH, width, height, w: width, h: height, bounds, scale,
        x: margin + block.x * areaW, y: margin + block.y * areaH};
    }

    function refreshConnectors(block = null) {
      if (!content) return;
      const layout = currentLayout();
      if (!layout) return;
      if (block) {
        if (content.contains(block.holder)) renderConnectors(block.layer, layout.items, {blockEntryId:block.entryId});
        return;
      }
      const top = content.querySelector(':scope > .layout-connectors');
      if (top && viewMode() !== 'samples') {
        const bounds = contentBounds(layout), margin = layout.page.margin;
        top.style.left = (margin + bounds.x) + 'px';
        top.style.top = (margin + bounds.y) + 'px';
        top.setAttribute('width', String(bounds.w));
        top.setAttribute('height', String(bounds.h));
        top.setAttribute('viewBox', `${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`);
        renderConnectors(top, layout.items);
      }
    }

    function connectorRecords(items, blockEntryId = null, resolution) {
      const layout = resolution?.layout || currentLayout();
      const connectors = layout?.options?.connectors || {on: true, style: 'curve', width: 1, arrow: false};
      if (!connectors.on) return {connectors, records: []};
      const figures = items.filter(item => item.kind === 'figure' && !item.hidden);
      const byGate = new Map(figures.map(item => [item.plot.gate, item]));
      const records = [];
      for (const child of figures) {
        const parentGate = options.parentGate?.(child.plot.gate);
        if (!parentGate || parentGate === child.plot.gate) continue;
        const parent = byGate.get(parentGate);
        if (!parent) continue;
        const parentEntry = entryFor(parent, blockEntryId, resolution), childEntry = entryFor(child, blockEntryId, resolution);
        if (!parentEntry || !childEntry || parentEntry.id !== childEntry.id) continue;
        const area = options.gateArea?.(parent, child.plot.gate, parentEntry) || null;
        const from = parentGatePoint(parent, area, child);
        const childArea = options.plotArea?.(child, childEntry) || null;
        const to = figureBorderPoint(child, parent, childArea);
        if (!from || !to) continue;
        // Approach from just outside the card, then a short stub onto the axis
        // frame: the line stops at the edge instead of crossing the figure.
        const lead = null;
        const obstacles = figures.filter(figure => figure !== parent && figure !== child).map(figure => ({x: figure.x, y: figure.y, w: figure.w, h: figure.h}));
        records.push({from, to: {x: to.x, y: to.y}, toNormal: {x: to.nx || 0, y: to.ny || 0}, lead, obstacles,
          parent, child, color: options.gateColor?.(child.plot.gate) || '#617587'});
      }
      return {connectors, records};
    }

    // One rule for every side: the route ends on the axis frame edge the line
    // meets, so the connector always touches the axis and never wanders around
    // the card to another side.
    function connectorPathFor(record, connectors) {
      try {
        return model.routeConnector(record.from, record.to, {style: connectors.style, parentRect: record.parent, obstacles: record.obstacles, toNormal: record.toNormal});
      } catch (_) { return ''; }
    }

    function renderConnectors(layer, items, {scale = 1, blockEntryId = null, offsetX = 0, offsetY = 0} = {}) {
      void scale;
      layer.replaceChildren();
      const {connectors, records} = connectorRecords(items, blockEntryId);
      if (!records.length) return;
      const group = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
      if (offsetX || offsetY) group.setAttribute('transform', `translate(${offsetX} ${offsetY})`);
      for (const record of records) {
        const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        const d = connectorPathFor(record, connectors);
        if (!d) continue;
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', record.color);
        path.setAttribute('stroke-width', String(connectors.width || 1));
        path.setAttribute('stroke-opacity', '.85');
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('marker-end', connectors.arrow ? 'url(#layout-arrow)' : '');
        group.appendChild(path);
      }
      if (connectors.arrow) {
        const defs = doc.createElementNS('http://www.w3.org/2000/svg', 'defs');
        defs.innerHTML = '<marker id="layout-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="#617587"/></marker>';
        group.appendChild(defs);
      }
      layer.appendChild(group);
    }

    function figureCenter(figure) { return {x: figure.x + figure.w / 2, y: figure.y + figure.h / 2}; }
    function figureBorderPoint(figure, toward, area = null) {
      const box = area?.plotRect || area?.rect || (area && Number.isFinite(area.left) ? area : null);
      const rect = box ? {x: figure.x + box.left, y: figure.y + box.top, w: box.width, h: box.height} : figure;
      const center = {x: rect.x + rect.w / 2, y: rect.y + rect.h / 2}, target = figureCenter(toward);
      const dx = target.x - center.x, dy = target.y - center.y;
      if (!dx && !dy) return {x: rect.x, y: center.y, nx: -1, ny: 0};
      const tx = dx ? (dx > 0 ? rect.x + rect.w - center.x : rect.x - center.x) / dx : Infinity;
      const ty = dy ? (dy > 0 ? rect.y + rect.h - center.y : rect.y - center.y) / dy : Infinity;
      const t = Math.min(Math.abs(tx), Math.abs(ty));
      const facing = t === Math.abs(tx)
        ? {x: center.x + dx * t, y: center.y + dy * t, nx: dx > 0 ? 1 : -1, ny: 0}
        : {x: center.x + dx * t, y: center.y + dy * t, nx: 0, ny: dy > 0 ? 1 : -1};
      // A line that enters through the left or bottom side has to cross the tick
      // and axis-title bands; prefer the clean sides when that costs little.
      if (t === Math.abs(tx) && dx < 0 || t === Math.abs(ty) && dy > 0) {
        const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
        const options = [
          {point: {x: clamp(target.x, rect.x + rect.w * .2, rect.x + rect.w * .8), y: rect.y, nx: 0, ny: -1}, cost: 0},
          {point: {x: rect.x + rect.w, y: clamp(target.y, rect.y + rect.h * .2, rect.y + rect.h * .8), nx: 1, ny: 0}, cost: 60},
          {point: {x: rect.x, y: clamp(target.y, rect.y + rect.h * .25, rect.y + rect.h * .75), nx: -1, ny: 0}, cost: 90},
          {point: {x: clamp(target.x, rect.x + rect.w * .2, rect.x + rect.w * .8), y: rect.y + rect.h, nx: 0, ny: 1}, cost: 90}
        ];
        let best = null;
        for (const option of options) {
          const distance = Math.hypot(option.point.x - target.x, option.point.y - target.y);
          const cost = distance + option.cost;
          if (!best || cost < best.cost) best = {cost, point: option.point};
        }
        if (best && best.cost <= Math.hypot(facing.x - target.x, facing.y - target.y) + 220) return best.point;
      }
      return facing;
    }
    function parentGatePoint(figure, area, child) {
      const points = area?.points;
      if (!Array.isArray(points) || points.length < 2) return {x: figure.x + figure.w / 2, y: figure.y + figure.h};
      const center = figureCenter(figure), target = figureCenter(child), dx = target.x - center.x, dy = target.y - center.y;
      return points.map(p => ({x: figure.x + p[0], y: figure.y + p[1]}))
        .sort((a, b) => ((b.x - center.x) * dx + (b.y - center.y) * dy) - ((a.x - center.x) * dx + (a.y - center.y) * dy))[0];
    }

    // ----------------------------------------------------------------- paint
    function hasApplied(layout = currentLayout()) { return Boolean(layout?.applied?.blocks?.length); }
    function viewMode() {
      const ui = state().ui || {}, map = ui.layoutViewByGroup;
      const saved = map && typeof map === 'object' && !Array.isArray(map) ? map[groupId()] : undefined;
      const mode = saved === 'samples' || saved === 'template' ? saved : ui.layoutViewMode;
      return mode === 'samples' && hasApplied() ? 'samples' : 'template';
    }

    function paint() {
      if (disposed || !content) return;
      gapPreview = null;
      const layout = currentLayout();
      const identity = layout ? `${layout.id}:${viewMode()}` : '';
      const changed = cameraIdentity !== identity;
      if (!changed && (drag || marquee || pan)) return;
      if (changed) {
        cancelPointer();
        if (cameraIdentity !== null) selection.clear();
        cameraIdentity = identity; cameraMode = 'cover';
      }
      if (changed) updateCamera(true); else applyZoom();
      updateToolbar();
      dropSamplePaints();
      content.replaceChildren();
      guideLayer = null;
      if (!layout) {
        const empty = doc.createElement('p');
        empty.className = 'layout-empty';
        empty.textContent = '还没有组图：从右侧群体栏把群体拖到画布上，或点“新建组图”。';
        content.appendChild(empty);
        updateInspector();
        return;
      }
      const margin = layout.page.margin;
      const bounds = contentBounds(layout);
      guideLayer = doc.createElement('div');
      guideLayer.className = 'layout-guides';
      guideLayer.style.inset = margin + 'px';
      guideLayer.hidden = false;
      content.appendChild(guideLayer);

      // The connector layer covers the content box only; the SVG viewBox maps
      // item coordinates so paths stay correct outside the old page.
      const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'layout-connectors');
      svg.style.left = (margin + bounds.x) + 'px';
      svg.style.top = (margin + bounds.y) + 'px';
      svg.setAttribute('width', String(bounds.w));
      svg.setAttribute('height', String(bounds.h));
      svg.setAttribute('viewBox', `${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`);
      content.appendChild(svg);

      if (viewMode() === 'samples' && layout.applied?.blocks?.length) {
        // Legacy layouts caption each block with this plain DOM label. Once the
        // template owns an editable 文件名 element, that one names the block, so
        // the duplicate label would only add a second, non-exported name.
        const hasSampleItem = layout.items.some(item => item.kind === 'sample' && !item.hidden);
        for (const block of layout.applied.blocks) {
          const metrics = blockMetrics(layout, block);
          const holder = doc.createElement('div');
          holder.className = 'layout-block';
          holder.dataset.blockEntry = block.entryId;
          holder.style.left = metrics.x + 'px';
          holder.style.top = metrics.y + 'px';
          holder.style.width = metrics.width + 'px';
          holder.style.height = metrics.height + 'px';
          holder.style.zIndex = String(block.z || 1);
          const inner = doc.createElement('div');
          inner.className = 'layout-block-inner';
          inner.style.left = (-metrics.bounds.x * metrics.scale) + 'px';
          inner.style.top = (-metrics.bounds.y * metrics.scale) + 'px';
          inner.style.width = layout.page.w + 'px';
          inner.style.height = layout.page.h + 'px';
          inner.style.transform = `scale(${metrics.scale})`;
          const blockPaint = {holder, entryId:block.entryId, jobs:[], layer:null, figuresRemaining:0};
          renderItems(inner, layout.items, {block:true, blockEntryId:block.entryId, blockPaint});
          const blockSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
          blockSvg.setAttribute('class', 'layout-connectors');
          blockSvg.style.left = metrics.bounds.x + 'px';
          blockSvg.style.top = metrics.bounds.y + 'px';
          blockSvg.setAttribute('width', String(metrics.bounds.w));
          blockSvg.setAttribute('height', String(metrics.bounds.h));
          blockSvg.setAttribute('viewBox', `${metrics.bounds.x} ${metrics.bounds.y} ${metrics.bounds.w} ${metrics.bounds.h}`);
          inner.appendChild(blockSvg);
          blockPaint.layer = blockSvg;
          // Figure completion refreshes connectors for this sample alone.
          if (blockPaint.jobs.length) sampleBlocks.push(blockPaint);
          holder.appendChild(inner);
          if (!hasSampleItem) {
            const label = doc.createElement('span');
            label.className = 'layout-sample-label';
            label.textContent = (options.getEntries() || []).find(entry => entry.id === block.entryId)?.name || '样品已删除';
            holder.appendChild(label);
          }
          for (const handle of HANDLES) {
            const grip = doc.createElement('span');
            grip.className = 'layout-handle layout-block-handle layout-handle-' + handle;
            grip.dataset.handle = handle;
            holder.appendChild(grip);
          }
          content.appendChild(holder);
        }
        renderConnectors(svg, [], {});
        scheduleSamplePaint();
      } else {
        content.appendChild(svg);
        const itemsLayer = doc.createElement('div');
        itemsLayer.className = 'layout-items';
        itemsLayer.style.inset = margin + 'px';
        content.appendChild(itemsLayer);
        // The origin follows 原点边距, so changing it is visible even on an
        // otherwise empty template.
        const origin = doc.createElement('span');
        origin.className = 'layout-origin';
        origin.style.left = margin + 'px';
        origin.style.top = margin + 'px';
        origin.title = '原点';
        content.appendChild(origin);
        renderItems(itemsLayer, layout.items);
        renderConnectors(svg, layout.items);
      }
      updateInspector();
      applySelection();
    }

    // ------------------------------------------------------------- selection
    function applySelection() {
      if (!content) return;
      for (const node of content.querySelectorAll('.layout-item')) {
        node.classList.toggle('is-selected', selection.has(node.dataset.itemId));
      }
      for (const node of content.querySelectorAll('.layout-block')) {
        node.classList.toggle('is-selected', selection.has('block:' + node.dataset.blockEntry));
      }
      updateToolbar();
    }

    function selectedItems() {
      const layout = currentLayout();
      if (!layout) return [];
      return layout.items.filter(item => selection.has(item.id));
    }
    // Alignment skips what the user cannot move by hand: locked, hidden and
    // figure-attached items follow their host instead of the selection box.
    function alignableItems() {
      return selectedItems().filter(item => !item.locked && !item.hidden && !item.attach);
    }
    function selectedBlocks() {
      const layout = currentLayout();
      const picked = new Set([...selection].filter(id => id.startsWith('block:')).map(id => id.slice(6)));
      if (!picked.size) return [];
      return (layout?.applied?.blocks || []).filter(block => picked.has(block.entryId));
    }

    function clearGuides() {
      guideLayer?.replaceChildren();
    }

    function showGuides(lines, gaps) {
      if (!guideLayer) return;
      guideLayer.replaceChildren();
      for (const line of lines) {
        const node = doc.createElement('span');
        node.className = 'layout-guide layout-guide-' + line.axis;
        const vertical = line.axis === 'x';
        node.style[vertical ? 'left' : 'top'] = line.position + 'px';
        node.style[vertical ? 'width' : 'height'] = 1 / zoom + 'px';
        const start = vertical ? 'top' : 'left';
        const length = vertical ? 'height' : 'width';
        const offset = vertical ? camera.y : camera.x;
        node.style[start] = (-offset / zoom - currentLayout().page.margin) + 'px';
        node.style[length] = (vertical ? viewport.clientHeight : viewport.clientWidth) / zoom + 'px';
        guideLayer.appendChild(node);
      }
      for (const g of gaps) {
        const horizontal = g.axis === 'x', line = doc.createElement('span');
        line.className = 'layout-measure layout-measure-' + g.axis;
        line.style.left = (horizontal ? g.from : g.cross) + 'px';
        line.style.top = (horizontal ? g.cross : g.from) + 'px';
        line.style[horizontal ? 'width' : 'height'] = g.gap + 'px';
        line.style[horizontal ? 'height' : 'width'] = 1 / zoom + 'px';
        const label = doc.createElement('span');
        label.textContent = Math.round(g.gap * 10) / 10 + ' px';
        label.style.transform = 'translate(-50%,-50%) scale(' + (1/zoom) + ')';
        line.appendChild(label);
        guideLayer.appendChild(line);
      }
    }

    // ------------------------------------------------------------ interaction
    function pageScale() { return zoom; }

    function pointerPoint(event) {
      const rect = viewport.getBoundingClientRect(), scale = pageScale();
      let x = (event.clientX - rect.left - camera.x) / scale, y = (event.clientY - rect.top - camera.y) / scale;
      const layout = currentLayout();
      if (layout && viewMode() !== 'samples') {
        x -= layout.page.margin; y -= layout.page.margin;
      }
      return {x, y};
    }

    function absolutePointerPoint(event) {
      const rect = viewport.getBoundingClientRect(), scale = pageScale();
      return {x: (event.clientX - rect.left - camera.x) / scale, y: (event.clientY - rect.top - camera.y) / scale};
    }

    function viewportPoint(event) {
      const rect = viewport.getBoundingClientRect();
      return {x: event.clientX - rect.left, y: event.clientY - rect.top};
    }

    function startPan(event) {
      if (!viewport) return;
      pan = {id: event.pointerId, x: event.clientX, y: event.clientY,
        camX: camera.x, camY: camera.y, moved: false};
      viewport.classList.add('is-panning');
      viewport.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    }

    function movePan(event) {
      if (!pan || pan.id !== event.pointerId) return;
      const dx = event.clientX - pan.x, dy = event.clientY - pan.y;
      if (Math.hypot(dx, dy) > 3) pan.moved = true;
      camera.x = pan.camX + dx;
      camera.y = pan.camY + dy;
      cameraMode = 'manual';
      applyZoom();
      event.preventDefault();
    }

    function endPan(event) {
      if (!pan || (event?.pointerId !== undefined && event.pointerId !== pan.id)) return;
      const finished = pan;
      pan = null;
      viewport?.classList.remove('is-panning');
      if (viewport?.hasPointerCapture?.(finished.id)) try { viewport.releasePointerCapture(finished.id); } catch (_) {}
      dragMoved = finished.moved;
    }

    function marqueeBox(start, end) {
      return {x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
        w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y)};
    }

    function intersects(a, b) {
      return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
    }

    function startMarquee(event) {
      const start = pointerPoint(event);
      marquee = {id: event.pointerId, start, current: start, additive: event.shiftKey || event.ctrlKey || event.metaKey, moved: false};
      const node = doc.createElement('span');
      node.className = 'layout-marquee';
      content.appendChild(node);
      marquee.node = node;
      event.preventDefault();
      content.setPointerCapture?.(event.pointerId);
    }

    function moveMarquee(event) {
      if (!marquee || marquee.id !== event.pointerId) return;
      marquee.current = pointerPoint(event);
      const box = marqueeBox(marquee.start, marquee.current);
      marquee.moved = marquee.moved || box.w > 3 || box.h > 3;
      if (marquee.node) {
        const margin = currentLayout()?.page?.margin || 0;
        marquee.node.style.left = box.x + (viewMode() === 'samples' ? 0 : margin) + 'px';
        marquee.node.style.top = box.y + (viewMode() === 'samples' ? 0 : margin) + 'px';
        marquee.node.style.width = box.w + 'px';
        marquee.node.style.height = box.h + 'px';
      }
      event.preventDefault();
    }

    function endMarquee(event) {
      if (!marquee || (event?.pointerId !== undefined && event.pointerId !== marquee.id)) return;
      const finished = marquee;
      marquee = null;
      finished.node?.remove();
      if (finished.moved) {
        const layout = currentLayout();
        const box = marqueeBox(finished.start, finished.current);
        let ids = layout?.items.filter(item => !item.hidden && intersects(item, box)).map(item => item.id) || [];
        if (layout?.applied?.blocks?.length) {
          ids = layout.applied.blocks.filter(block => intersects(blockMetrics(layout, block), box))
            .map(block => 'block:' + block.entryId);
        }
        selection = finished.additive ? new Set([...selection, ...ids]) : new Set(ids);
      } else if (!finished.additive) selection.clear();
      applySelection(); updateInspector();
      if (content.hasPointerCapture?.(finished.id)) try { content.releasePointerCapture(finished.id); } catch (_) {}
    }

    function movePointer(event) {
      if (pan) { movePan(event); return; }
      if (marquee) { moveMarquee(event); return; }
      if (!drag && canvasArea) {
        // While the 抓手 tool is on the viewport owns the cursor; don't let an
        // axis label hover swap the grab cursor for a resize one.
        const hit = panTool ? null : axisLabelHit(event);
        canvasArea.style.cursor = hit ? (hit.axis === 'x' ? 'ns-resize' : 'ew-resize') : '';
      }
      moveDrag(event);
    }

    function endPointer(event) {
      if (pan) { endPan(event); return; }
      if (marquee) { endMarquee(event); return; }
      if (drag && event.pointerId === drag.pointerId) endDrag(true);
    }

    function cancelPointer(event) {
      const id = pan?.id ?? marquee?.id ?? drag?.pointerId;
      if (id === undefined || (event?.pointerId !== undefined && event.pointerId !== id)) return;
      endPan({pointerId: id});
      marquee?.node?.remove(); marquee = null;
      const redraw = drag?.moved;
      if (drag) endDrag(false, false);
      if (canvasArea?.hasPointerCapture?.(id)) canvasArea.releasePointerCapture(id);
      if (event && redraw) paint();
    }

    function isInteractiveTarget(target) {
      const tag = target?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || target?.isContentEditable;
    }
    // Esc shortcuts may fire while a toolbar button has focus; only a real
    // text-entry control should keep the key for itself.
    function isTextEntryTarget(target) {
      const tag = target?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable;
    }

    function handleGlobalKeyDown(event) {
      if (previewDialog?.open || event.target?.closest?.('dialog[open]')) return;
      if (event.key==='Escape' && gapPreview) {
        event.preventDefault(); event.stopPropagation(); cancelGridPreview(); return;
      }
      if (fullscreenState && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        exitFullscreen();
        return;
      }
      // Esc leaves the 抓手 tool, but never while a text field is focused and
      // only after fullscreen has had its own Esc above.
      if (panTool && event.key === 'Escape' && !isTextEntryTarget(event.target)) {
        setPanTool(false);
        return;
      }
      if (!insideCanvas || isInteractiveTarget(event.target)) return;
      if (event.key === ' ' || event.code === 'Space') {
        spaceDown = true;
        host?.classList.add('layout-space-down'); viewport?.classList.add('is-space-down');
        event.preventDefault();
      }
    }

    function releaseSpace(event) {
      if (event.key === ' ' || event.code === 'Space') {
        spaceDown = false;
        host?.classList.remove('layout-space-down'); viewport?.classList.remove('is-space-down');
      }
    }

    function handleWindowBlur() {
      spaceDown = false;
      host?.classList.remove('layout-space-down'); viewport?.classList.remove('is-space-down');
      cancelPointer({});
    }

    function beginInlineEdit(event) {
      const at = doc.elementFromPoint?.(event.clientX, event.clientY);
      const node = event.target.closest?.('.layout-item')
        || at?.closest?.('.layout-item')
        || pointerDownTarget?.closest?.('.layout-item');
      const layout = currentLayout();
      if (!node || !layout) return;
      const item = layout.items.find(entry => entry.id === node.dataset.itemId);
      if (!item || item.locked) return;
      if (item.kind === 'text' || item.kind === 'letter') {
        const value = root.prompt?.(item.kind === 'letter' ? '面板字母' : '组图文字', item.kind === 'letter' ? item.label : item.text);
        if (value == null) return;
        patchItem(item, item.kind === 'letter' ? {label: String(value).slice(0, 3).toUpperCase()} : {text: String(value).slice(0, 500)});
      } else if (item.kind === 'sample') {
        const value = root.prompt?.('文件名前缀（可留空）', item.prefix || '');
        if (value == null) return;
        patchItem(item, {prefix: String(value).slice(0, 60)});
      } else if (item.kind === 'stat') {
        selection = new Set([item.id]); applySelection(); updateInspector();
        notify('统计项请在右侧修改标签、数值显示、字号和颜色；科学统计绑定不会被改动');
      }
    }

    function axisLabelHit(event) {
      if (viewMode() !== 'template' || !options.axisArea) return null;
      const layout = currentLayout();
      if (!layout) return null;
      const point = pointerPoint(event);
      const figures = layout.items.filter(item => item.kind === 'figure' && !item.hidden && !item.locked)
        .sort((a, b) => (b.z || 0) - (a.z || 0));
      for (const item of figures) {
        const axes = options.axisArea(item, entryFor(item));
        if (!axes) continue;
        for (const axis of ['x', 'y']) {
          const label = axes[axis];
          if (!label?.center || !Number.isFinite(label.width)) continue;
          const local = {x: point.x - item.x, y: point.y - item.y};
          const text = Math.max(24, Number(label.width) || 24);
          const thick = Math.max(14, (Number(label.fontSize) || 12) * 1.7);
          const halfW = label.rotate ? thick / 2 : text / 2 + 4;
          const halfH = label.rotate ? text / 2 + 4 : thick / 2;
          if (Math.abs(local.x - label.center[0]) <= halfW && Math.abs(local.y - label.center[1]) <= halfH) return {item, axis, entry: entryFor(item)};
        }
      }
      return null;
    }
    function startAxisDrag(event, hit) {
      selection = new Set([hit.item.id]);
      applySelection(); updateInspector();
      const origin = hit.axis === 'x' ? Number(hit.item.style?.xLabelOffset) || 0 : Number(hit.item.style?.yLabelOffset) || 0;
      drag = {kind: 'axis', item: hit.item, axis: hit.axis, entry: hit.entry, pointerId: event.pointerId,
        start: pointerPoint(event), origin, offset: origin, moved: false, before: options.snapshot()};
      viewport?.classList.add('is-dragging-object');
      event.preventDefault();
    }
    function previewAxisDrag() {
      if (drag?.kind !== 'axis') return;
      const node = content?.querySelector(`.layout-item[data-item-id="${cssEscape(drag.item.id)}"] canvas`);
      if (!node) return;
      const style = {...drag.item.style, [drag.axis === 'x' ? 'xLabelOffset' : 'yLabelOffset']: drag.offset};
      Promise.resolve(options.renderFigure?.(drag.entry, {...drag.item, style},
        {canvas: node, width: Math.max(40, Math.round(drag.item.w)), height: Math.max(40, Math.round(drag.item.h)), scale: 1}))
        .then(() => refreshConnectors()).catch(() => {});
    }
    function beginDrag(event) {
      if (gapPreview) cancelGridPreview();
      const button = event.button === undefined ? 0 : event.button;
      if (event.isPrimary === false || (button !== 0 && button !== 1) || drag || pan || marquee) return;
      // Panning wins over every hit test: with the 抓手 tool on, while Space is
      // held, or for a middle-button drag, pressing anywhere (element or empty
      // canvas) moves the camera. Form controls inside the canvas keep their
      // own input behaviour.
      if (button === 1 || panTool || spaceDown) {
        if (isInteractiveTarget(event.target)) return;
        startPan(event);
        if (button === 1) event.preventDefault();
        return;
      }
      const handle = event.target.closest?.('.layout-handle');
      const node = event.target.closest?.('.layout-item, .layout-block');
      if (!node) {
        if (!event.target.closest?.('.layout-viewport')) return;
        startMarquee(event);
        return;
      }
      const layout = currentLayout();
      if (!layout) return;
      if (!handle) {
        const axisHit = axisLabelHit(event);
        if (axisHit) { startAxisDrag(event, axisHit); return; }
      }
      if (event.target.closest?.('.layout-block')) {
        startBlockDrag(event, event.target.closest('.layout-block'));
        return;
      }
      const id = node.dataset.itemId;
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      if (additive) {
        if (selection.has(id)) selection.delete(id); else selection.add(id);
      } else if (!selection.has(id)) {
        selection.clear();
        selection.add(id);
      }
      applySelection(); updateInspector();
      const item = layout.items.find(entry => entry.id === id);
      if (!item || item.locked) return;
      if (item.kind === 'stat' && item.attach) {
        const next = model.updateItem(layout, item.id, {attach: null, x: item.x + 8, y: item.y + item.h - 8}).layout;
        writeLayout(next, '统计量改为独立放置');
        paint();
        return;
      }
      if (!selection.has(id)) return;
      const items = (handle ? [item] : selectedItems()).filter(entry => !entry.locked && !entry.hidden && !entry.attach);
      drag = {
        kind: handle ? 'resize' : 'move',
        handle: handle?.dataset.handle,
        pointerId: event.pointerId,
        start: pointerPoint(event),
        items: items.map(({id, x, y, w, h}) => ({id, x, y, w, h})),
        moved: false,
        before: options.snapshot()
      };
      viewport?.classList.add('is-dragging-object');
      event.preventDefault();
    }

    function startBlockDrag(event, holder) {
      const layout = currentLayout();
      const block = layout?.applied?.blocks?.find(entry => entry.entryId === holder.dataset.blockEntry);
      if (!block) return;
      const margin = layout.page.margin, areaW = Math.max(1, layout.page.w - margin * 2), areaH = Math.max(1, layout.page.h - margin * 2);
      const point = pointerPoint(event);
      const handle = event.target.closest('.layout-block-handle');
      const id = 'block:' + block.entryId;
      if (!selection.has(id) || handle) {
        if (!event.shiftKey && !event.ctrlKey && !event.metaKey) selection.clear();
        if (event.shiftKey || event.ctrlKey || event.metaKey) {
          if (selection.has(id)) selection.delete(id); else selection.add(id);
        } else selection.add(id);
      }
      applySelection();
      updateInspector();
      if (!selection.has(id)) return;
      const selected = handle ? [block] : layout.applied.blocks.filter(entry => selection.has('block:' + entry.entryId));
      drag = {
        kind: handle ? 'block-resize' : 'block-move',
        handle: handle?.dataset.handle,
        pointerId: event.pointerId,
        start: point,
        block: {...block},
        blocks: selected.map(entry => ({...entry})),
        areaW, areaH,
        before: options.snapshot()
      };
      viewport?.classList.add('is-dragging-object');
      event.preventDefault();
    }

    function snappedOffset(layout, boxes, others, dx, dy, axisLock) {
      const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
      const w = Math.max(...boxes.map(box => box.x + box.w)) - x;
      const h = Math.max(...boxes.map(box => box.y + box.h)) - y;
      // Both the template and the block coordinates are relative to the origin.
      const candidate = {x: x + dx, y: y + dy, w, h};
      // No page edges and no origin floor: the canvas is unbounded, so only the
      // grid and the other elements provide snapping.
      const snapped = model.snapRect(candidate, {
        others,
        grid: layout.page.snap ? layout.page.grid : 0, guides: layout.page.snap,
        threshold: 6 / zoom, minX: -Infinity, minY: -Infinity
      });
      if (axisLock === 'x') snapped.y = y;
      if (axisLock === 'y') snapped.x = x;
      showGuides(snapped.guides.filter(g => !axisLock || g.axis===axisLock),
        model.nearestGaps({...candidate, x:snapped.x, y:snapped.y}, others));
      return {dx: snapped.x - x, dy: snapped.y - y};
    }

    function moveDrag(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const layout = currentLayout();
      if (!layout) return;
      const point = pointerPoint(event);
      let dx = point.x - drag.start.x, dy = point.y - drag.start.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) * zoom < 3) return;
        drag.moved = true;
      }
      // Shift locks the move to the dominant axis, like a design tool.
      const axisLock = event.shiftKey && (drag.kind === 'move' || drag.kind === 'block-move')
        ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : null;
      if (drag.kind === 'axis') {
        const raw = drag.axis === 'x' ? dy : dx;
        const offset = Math.max(-400, Math.min(400, Math.round(drag.origin + raw)));
        if (offset !== drag.offset) { drag.offset = offset; previewAxisDrag(); }
        return;
      }
      if (drag.kind === 'block-move' || drag.kind === 'block-resize') {
        const {areaW, areaH} = drag;
        if (drag.kind === 'block-move') {
          const pixels = ({x, y, w, h}) => ({x: x * areaW, y: y * areaH, w: w * areaW, h: h * areaH});
          const moving = new Set(drag.blocks.map(block => block.entryId));
          const others = layout.applied.blocks.filter(block => !moving.has(block.entryId)).map(pixels);
          ({dx, dy} = snappedOffset(layout, drag.blocks.map(pixels), others, dx, dy, axisLock));
          if (axisLock === 'x') dy = 0; else if (axisLock === 'y') dx = 0;
          drag.nextBlocks = drag.blocks.map(source => ({...source,
            x: source.x + dx / areaW, y: source.y + dy / areaH}));
        } else {
          const block = model.resizeRect(drag.block, drag.handle, dx / areaW, dy / areaH, drag.block.w / drag.block.h, .05);
          drag.nextBlocks = [{...drag.block, ...block}];
        }
        previewBlocks(layout, drag.nextBlocks);
        return;
      }
      if (drag.kind === 'move') {
        const moving = new Set(drag.items.map(item => item.id));
        const others = layout.items.filter(item => !item.hidden && !moving.has(item.id) && !moving.has(item.attach))
          .map(item => effective(item, layout.items));
        ({dx, dy} = snappedOffset(layout, drag.items, others, dx, dy, axisLock));
        if (axisLock === 'x') dy = 0; else if (axisLock === 'y') dx = 0;
      }
      for (const entry of drag.items) {
        const box = drag.kind === 'move' ? {...entry, x: entry.x + dx, y: entry.y + dy}
          : model.resizeRect(entry, drag.handle, dx, dy, entry.w / entry.h, 24);
        entry.next = {x: box.x, y: box.y, w: box.w, h: box.h};
        previewBox(content.querySelector(`.layout-item[data-item-id="${cssEscape(entry.id)}"]`), box);
      }
      const preview = layout.items.map(item => {
        const box = drag.items.find(entry => entry.id === item.id)?.next;
        return box ? {...item, ...box} : item;
      });
      for (const item of preview) if (item.attach) {
        previewBox(content.querySelector(`.layout-item[data-item-id="${cssEscape(item.id)}"]`), effective(item, preview));
      }
      const connectors = content.querySelector(':scope > .layout-connectors');
      if (connectors) renderConnectors(connectors, preview);
    }

    function previewBox(node, {x, y, w, h}) {
      if (!node) return;
      node.style.left = x + 'px'; node.style.top = y + 'px';
      node.style.width = w + 'px'; node.style.height = h + 'px';
    }

    function previewBlocks(layout, blocks) {
      for (const block of blocks) {
        const holder = content.querySelector(`.layout-block[data-block-entry="${cssEscape(block.entryId)}"]`);
        if (!holder) continue;
        const metrics = blockMetrics(layout, block), inner = holder.querySelector('.layout-block-inner');
        previewBox(holder, metrics);
        if (inner) {
          inner.style.left = (-metrics.bounds.x * metrics.scale) + 'px';
          inner.style.top = (-metrics.bounds.y * metrics.scale) + 'px';
          inner.style.transform = `scale(${metrics.scale})`;
        }
      }
    }

    function endDrag(commit, repaint = true) {
      const finished = drag;
      drag = null;
      viewport?.classList.remove('is-dragging-object');
      clearGuides();
      const layout = currentLayout();
      if (!layout || !finished.moved) return;
      if (finished.kind === 'axis') {
        if (commit) {
          const style = {...finished.item.style, [finished.axis === 'x' ? 'xLabelOffset' : 'yLabelOffset']: finished.offset};
          writeLayout(model.updateItem(layout, finished.item.id, {style}).layout, '调整坐标轴标签', finished.before);
        }
        if (repaint) paint();
        return;
      }
      if (commit && finished.nextBlocks) {
        const next = model.clone(layout), byId = new Map(finished.nextBlocks.map(block => [block.entryId, block]));
        next.applied.blocks = next.applied.blocks.map(block => byId.get(block.entryId) || block);
        writeLayout(next, '调整样品块', finished.before);
      } else if (commit) {
        let next = layout;
        for (const entry of finished.items || []) if (entry.next) next = model.updateItem(next, entry.id, entry.next).layout;
        writeLayout(next, finished.kind === 'move' ? '移动组图元素' : '调整组图元素大小', finished.before);
      }
      if (repaint) paint();
    }

    // -------------------------------------------------------------- keyboard
    function onKey(event) {
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
      if (event.key === ' ' || event.code === 'Space') {
        spaceDown = true;
        event.preventDefault();
        host?.classList.add('layout-space-down'); viewport?.classList.add('is-space-down');
        return;
      }
      const layout = currentLayout();
      if (!layout || !selection.size) return;
      const step = event.shiftKey ? 10 : 1;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault(); deleteSelection(); return;
      }
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        const before = options.snapshot();
        let next = layout;
        for (const item of selectedItems()) if (!item.locked) next = model.updateItem(next, item.id, {x: item.x + dx, y: item.y + dy}).layout;
        writeLayout(next, '微调组图元素', before); paint(); return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        selection = new Set(layout.items.map(item => item.id)); applySelection(); updateInspector(); return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
        event.preventDefault(); duplicateSelection(); return;
      }
    }

    function deleteSelection() {
      const layout = currentLayout();
      if (!layout || !selection.size) return;
      const ids = [...selection].filter(id => !id.startsWith('block:'));
      if (!ids.length) return;
      const before = options.snapshot();
      writeLayout(model.removeItems(layout, ids), '删除组图元素', before);
      selection.clear(); paint();
    }

    function duplicateSelection() {
      const layout = currentLayout();
      const items = selectedItems();
      if (!layout || !items.length) return;
      const before = options.snapshot();
      let next = layout;
      selection.clear();
      for (const item of items) {
        const copy = model.clone(item);
        copy.id = undefined;
        const added = model.addItem(next, item.kind, {...copy, x: item.x + 18, y: item.y + 18});
        next = added.layout;
        selection.add(added.item.id);
      }
      writeLayout(next, '复制组图元素', before); paint();
    }

    // --------------------------------------------------------------- drop
    function setDropActive(on) {
      dropIndicator?.classList.toggle('is-active', on);
      const editor = dropIndicator?.closest('.layout-editor');
      editor?.classList.toggle('is-drop-active', on);
      editor?.querySelector('.layout-canvas')?.classList.toggle('is-drop-active', on);
    }
    function dropType(transfer) {
      const types = Array.from(transfer?.types || []);
      return [MIME_STAT, MIME_POPULATION, MIME_PLOT].find(type => types.includes(type));
    }

    // A drop is accepted anywhere inside the editor. Requiring the pointer to
    // sit on the sheet itself made the settings column and toolbar reject drops,
    // which reads as "the canvas will not accept anything".
    function acceptLayoutDrag(event) {
      if (!event.target.closest?.('.layout-editor') || viewMode() !== 'template' || !dropType(event.dataTransfer)) return false;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      return true;
    }
    function onDragOver(event) {
      if (acceptLayoutDrag(event)) setDropActive(true);
    }

    function onDrop(event) {
      setDropActive(false);
      const type = dropType(event.dataTransfer);
      if (!type) return;
      if (viewMode() !== 'template') { notify('“全部样品”视图不能修改模板；切到“模板”后再拖入'); return; }
      event.preventDefault();
      event.stopPropagation();
      let payload;
      try { payload = JSON.parse(event.dataTransfer.getData(type)); } catch { return; }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
      const figure = type !== MIME_STAT;
      if (figure && payload.kind && payload.kind !== 'fcs') { notify('组图只接受普通 FCS 图或统计量'); return; }
      if (figure && !(options.getEntries() || []).length) { notify('当前分组还没有样品：先导入 FCS 或打开带数据的报告'); return; }
      const layout = currentLayout() || ensureLayoutForActiveGroup().layout;
      if (!layout) return;
      const point = pointerPoint(event);
      const before = options.snapshot();
      // The canvas is unbounded: drop centred on the pointer, no page clamp.
      const box = {x: Math.round(point.x - 120), y: Math.round(point.y - 120)};
      let added;
      if (figure) {
        added = model.addItem(layout, 'figure', {...box, plot: {
          kind: 'fcs', gate: payload.gate || 'root', x: payload.x || '', y: payload.y || '',
          type: payload.type || 'dots', space: payload.space || 'transformed', ranges: payload.ranges || {},
          palette: payload.colormap || payload.palette || 'classic',
          dotPalette: payload.dotPalette, linePalette: payload.linePalette,
          histMode: payload.histMode, densityStyle: payload.densityStyle}});
      } else {
        added = model.addItem(layout, 'stat', {...box, w: 190, h: 26,
          gate: payload.gate || 'root', metric: payload.metric || 'percent_parent',
          channel: payload.channel || '', denominator: payload.denominator || 'root'});
      }
      let next = added.layout;
      // A template's first figure brings the editable sample-name caption with
      // it, so the file name is visible while editing the template (and in every
      // applied block) without an extra manual step.
      if (figure && !next.items.some(item => item.kind === 'sample')) {
        next = model.addItem(next, 'sample', sampleNameBox(added.item)).layout;
      }
      writeLayout(next, figure ? '添加群体图' : '添加统计量', before);
      selection = new Set([added.item.id]);
      // Keep the population rail's blue selection on the gate that was just
      // dropped instead of leaving it wherever the previous interaction put it.
      if (figure) options.onFigureDrop?.(added.item.plot?.gate || null);
      paint();
    }

    // ----------------------------------------------------------- inspector
    let inspectorTab = 'layout';
    // One binding point for the align/arrange/output controls: they live in the
    // inspector's tabs now and that panel is rebuilt on every paint.
    function wireLayoutActions(root) {
      if (!root) return;
      for (const button of root.querySelectorAll('[data-align-mode]')) button.onclick = () => alignSelection(button.dataset.alignMode);
      for (const button of root.querySelectorAll('[data-distribute]')) button.onclick = () => distributeSelection(button.dataset.distribute);
      for (const button of root.querySelectorAll('.layout-tb-layer')) button.onclick = () => layerAction(button.dataset.layer);
      const on = (selector, handler) => { const el = root.querySelector(selector); if (el) el.onclick = handler; };
      on('.layout-tb-select-all', () => { const layout = currentLayout(); if (!layout) return; selection = new Set(layout.items.map(item => item.id)); applySelection(); updateInspector(); });
      on('.layout-tb-duplicate', () => duplicateSelection());
      on('.layout-tb-delete', () => deleteSelection());
      on('.layout-tb-add-text', () => { const layout = currentLayout(); if (layout) addText(layout); });
      on('.layout-tb-add-letters', () => { const layout = currentLayout(); if (layout) addLetters(layout); });
      on('.layout-tb-add-sample', () => { const layout = currentLayout(); if (layout) addSampleName(layout); });
      // Sample grid: typing either rows or columns derives the other from the
      // sample count, so the pair always covers every sample.
      const rowsInput = root.querySelector('.layout-grid-rows');
      const colsInput = root.querySelector('.layout-grid-cols');
      const gapXInput = root.querySelector('.layout-grid-gap-x');
      const gapYInput = root.querySelector('.layout-grid-gap-y');
      if (rowsInput && colsInput) {
        const count = Math.max(1, (options.getEntries() || []).length);
        const sync = source => {
          const value = Math.max(1, Math.min(count, Math.round(Number(source.value)) || 1));
          source.value = String(value);
          if (source === rowsInput) {
            gridRows = value; gridCols = Math.ceil(count / value); colsInput.value = String(gridCols);
          } else {
            gridCols = value; gridRows = Math.ceil(count / value); rowsInput.value = String(gridRows);
          }
          gridCount = count;
        };
        rowsInput.oninput = () => sync(rowsInput);
        colsInput.oninput = () => sync(colsInput);
        const feedback = root.querySelector('.layout-grid-status');
        const initial = gridFor(count,currentLayout());
        function describe(draft, g) {
          const overlap = (g.rows>1 && g.gapY<0) || (g.cols>1 && g.gapX<0);
          feedback.textContent = (draft?'预览 · ':'已应用 · ') + g.rows + ' 行 × ' + g.cols +
            ' 列 · 行距 ' + g.gapY + ' / 列距 ' + g.gapX + ' px' +
            (overlap?' · 样品块有重叠':'') + (draft?' · Enter 确认，Esc 还原':'');
        }
        describe(false,initial);
        function gapsValid() {
          return [gapXInput,gapYInput].every(input => input.value!=='' && Number.isInteger(Number(input.value)) && Math.abs(Number(input.value))<=4000);
        }
        const preview = () => {
          const layout = currentLayout();
          if (!layout?.applied) return;
          gapPreview = {layout, reset() {
            gapXInput.value=String(initial.gapX); gapYInput.value=String(initial.gapY);
            describe(false,initial);
          }};
          if (!gapsValid()) {
            previewBlocks(layout,layout.applied.blocks);
            feedback.textContent='请输入 −4000 到 4000 之间的整数，Esc 还原'; return;
          }
          const next = applyGridGaps(layout,Number(gapXInput.value),Number(gapYInput.value),true);
          if (!next) return;
          previewBlocks(layout,next.applied.blocks);
          describe(true,next.applied.grid);
          scheduleSamplePaint();
        };
        function apply(positions) {
          const layout = currentLayout();
          if (!layout || !gapsValid()) { notify('行距和列距需为 −4000 至 4000 的整数',true); return; }
          gapPreview = null;
          const gaps = [Number(gapXInput.value),Number(gapYInput.value)];
          if (positions) applyGrid(layout, Number(rowsInput.value), Number(colsInput.value),...gaps);
          else applyGridGaps(layout,...gaps);
        }
        for (const input of [gapXInput,gapYInput,rowsInput,colsInput]) {
          const gap = input===gapXInput || input===gapYInput;
          if (gap) input.oninput = preview;
          input.onkeydown = event => {
            if (event.isComposing || event.key!=='Enter') return;
            event.preventDefault(); event.stopPropagation(); apply(!gap);
          };
        }
        on('.layout-grid-apply', () => apply(true));
        on('.layout-grid-gap-apply', () => apply(false));
      }
      on('.layout-export-preview', () => previewExport());
      on('.layout-tb-export-svg', () => exportLayout('svg'));
      on('.layout-tb-export-png', () => exportLayout('png', Number(root.querySelector('.layout-tb-png-scale')?.value) || 2));
    }
    function updateInspector() {
      if (gapPreview) cancelGridPreview();
      const panel = shell?.querySelector('.layout-inspector');
      if (!panel) return;
      const layout = currentLayout();
      panel.replaceChildren();
      const list = groupLayouts();
      // Header row: the collapse control owns the top-left corner; the title
      // sits at the right end of the same row.
      const header = doc.createElement('div');
      header.className = 'layout-inspector-head';
      header.innerHTML = '<button type="button" class="layout-inspector-collapse" title="收起组图选项" aria-label="收起组图选项"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button><strong>组图</strong>';
      header.querySelector('.layout-inspector-collapse').onclick = () => setPane('inspector', true);
      const head = doc.createElement('div');
      head.className = 'layout-panel-head';
      head.innerHTML = `<label class="layout-field" aria-label="组图"><select class="layout-layout-select">${
        (list.length ? list : []).map(entry => `<option value="${escapeXML(entry.id)}"${entry.id === layout?.id ? ' selected' : ''}>${escapeXML(entry.name)}</option>`).join('')
      }</select></label><button type="button" class="layout-new">新建</button><button type="button" class="layout-rename">重命名</button><button type="button" class="layout-remove">删除</button><button type="button" class="layout-fit">适应窗口</button>`;
      // One row: back arrow, title, layout picker and its actions.
      header.appendChild(head);
      panel.appendChild(header);
      head.querySelector('.layout-layout-select').onchange = event => {
        const before = options.snapshot();
        rememberSelectedLayout(event.target.value);
        options.commit(before, '切换组图');
        paint();
      };
      head.querySelector('.layout-new').onclick = newLayout;
      head.querySelector('.layout-rename').onclick = renameLayout;
      head.querySelector('.layout-remove').onclick = removeLayout;
      head.querySelector('.layout-fit').onclick = () => { fitToWorkspace('cover'); };

      const tabs = doc.createElement('div');
      tabs.className = 'layout-inspector-tabs';
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', '组图选项选项卡');
      for (const [key, label] of [['layout', '组图'], ['align', '对齐'], ['arrange', '排列'], ['output', '输出']]) {
        const tab = doc.createElement('button');
        tab.type = 'button'; tab.className = 'layout-inspector-tab';
        tab.dataset.inspectorTab = key; tab.textContent = label;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', String(inspectorTab === key));
        tab.tabIndex = inspectorTab === key ? 0 : -1;
        tab.onclick = () => {
          inspectorTab = key; updateInspector();
          panel.querySelector('[data-inspector-tab="' + key + '"]')?.focus({preventScroll:true});
        };
        tab.onkeydown = event => {
          if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
          const buttons = [...tabs.querySelectorAll('button')], index = buttons.indexOf(tab);
          const next = event.key==='Home'?0:event.key==='End'?buttons.length-1:
            (index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;
          event.preventDefault(); buttons[next].click();
        };
        tabs.appendChild(tab);
      }
      panel.appendChild(tabs);
      if (inspectorTab !== 'layout') {
        const box = doc.createElement('section');
        box.className = 'layout-section layout-inspector-tabpanel';
        box.innerHTML = inspectorTab === 'align' ? alignTabMarkup() : inspectorTab === 'arrange' ? arrangeTabMarkup() : outputTabMarkup();
        panel.appendChild(box);
        wireLayoutActions(box);
        if (inspectorTab==='output' && layout) box.appendChild(publicationSection(layout));
        syncActionState();
        return;
      }
      if (!layout) return;
      panel.appendChild(pageSection(layout));
      if ([...selection].some(id => id.startsWith('block:'))) panel.appendChild(blockLayerSection());
      panel.appendChild(itemSection(layout));
      panel.appendChild(connectorSection(layout));
      panel.appendChild(templateSection(layout));
    }

    // The three tool groups that used to sit under the toolbar's tabs.
    function alignTabMarkup() {
      return '<h3>对齐与分布</h3>'
        + '<div class="layout-toolbar-group"><span class="layout-toolbar-label">对齐</span>'
        + '<button type="button" class="layout-align-button" data-align-mode="left" data-align-need="2" title="按选中范围的左边缘对齐">左对齐</button>'
        + '<button type="button" class="layout-align-button" data-align-mode="center-x" data-align-need="2" title="按选中范围的水平中线对齐">水平居中</button>'
        + '<button type="button" class="layout-align-button" data-align-mode="right" data-align-need="2" title="按选中范围的右边缘对齐">右对齐</button>'
        + '<button type="button" class="layout-align-button" data-align-mode="top" data-align-need="2" title="按选中范围的顶边对齐">顶端对齐</button>'
        + '<button type="button" class="layout-align-button" data-align-mode="center-y" data-align-need="2" title="按选中范围的垂直中线对齐">垂直居中</button>'
        + '<button type="button" class="layout-align-button" data-align-mode="bottom" data-align-need="2" title="按选中范围的底边对齐">底端对齐</button></div>'
        + '<div class="layout-toolbar-group"><span class="layout-toolbar-label">分布</span>'
        + '<button type="button" class="layout-align-button" data-distribute="x" data-align-need="3" title="水平方向等距分布，首尾不动">水平等距</button>'
        + '<button type="button" class="layout-align-button" data-distribute="y" data-align-need="3" title="垂直方向等距分布，首尾不动">垂直等距</button></div>'
        + '<span class="layout-align-count">未选中元素</span>';
    }
    function arrangeTabMarkup() {
      let grid = '';
      if (viewMode() === 'samples') {
        const layout = currentLayout();
        const count = Math.max(1, (options.getEntries() || []).length);
        const g = gridFor(count, layout);
        grid = '<h3>样品网格</h3>'
          + '<div class="layout-toolbar-group"><span class="layout-toolbar-label">排列</span>'
          + `<label class="layout-toolbar-field">行 <input type="number" class="layout-grid-rows" min="1" max="${count}" step="1" value="${g.rows}"></label>`
          + `<label class="layout-toolbar-field">列 <input type="number" class="layout-grid-cols" min="1" max="${count}" step="1" value="${g.cols}"></label>`
          + '<button type="button" class="layout-grid-apply" title="按这个行×列重新摆放全部样品块；块的大小保持模板原始尺寸">重排行列</button>'
          + `<span class="layout-grid-count">${count} 个样品</span></div>`
          + '<div class="layout-toolbar-group"><span class="layout-toolbar-label">间距</span>'
          + `<label class="layout-toolbar-field" title="上下两行样品块之间的间距，负值可让上下两行重叠">行距 px <input type="number" class="layout-grid-gap-y" min="-4000" max="4000" step="1" value="${g.gapY}"></label>`
          + `<label class="layout-toolbar-field" title="左右两列样品块之间的间距，负值可让左右两列重叠">列距 px <input type="number" class="layout-grid-gap-x" min="-4000" max="4000" step="1" value="${g.gapX}"></label>`
          + '<button type="button" class="layout-grid-gap-apply" title="只调整现有样品块的行距与列距，不改变行列数；负值可让样品块重叠">仅调间距</button>'
          + '<span class="layout-grid-count">负值可重叠</span></div><p class="layout-grid-status layout-hint" role="status"></p>';
      }
      return grid + '<h3>层级与选择</h3>'
        + '<div class="layout-toolbar-group"><span class="layout-toolbar-label">层级</span>'
        + '<button type="button" class="layout-tb-layer" data-layer="front">置顶</button>'
        + '<button type="button" class="layout-tb-layer" data-layer="up">上移</button>'
        + '<button type="button" class="layout-tb-layer" data-layer="down">下移</button>'
        + '<button type="button" class="layout-tb-layer" data-layer="back">置底</button></div>'
        + '<div class="layout-toolbar-group"><span class="layout-toolbar-label">选择</span>'
        + '<button type="button" class="layout-tb-select-all">全选</button>'
        + '<button type="button" class="layout-tb-duplicate">复制</button>'
        + '<button type="button" class="layout-tb-delete">删除</button></div>'
        + '<div class="layout-toolbar-group"><span class="layout-toolbar-label">添加</span>'
        + '<button type="button" class="layout-tb-add-text">加文字</button>'
        + '<button type="button" class="layout-tb-add-sample" title="添加随样品变化的文件名标签；可拖动、改字体与颜色">加文件名</button>'
        + '<button type="button" class="layout-tb-add-letters">面板字母 A/B/C</button></div>';
    }
    function outputTabMarkup() {
      return '<h3>输出</h3><button type="button" class="layout-export-preview primary">预览与检查</button>'
        + '<div class="layout-toolbar-group layout-export-row"><span class="layout-toolbar-label">图片</span>'
        + '<button type="button" class="layout-tb-export-svg">导出 SVG</button>'
        + '<button type="button" class="layout-tb-export-png">导出 PNG</button>'
        + '<label class="layout-toolbar-field">缩放 <select class="layout-tb-png-scale"><option value="1">1×</option><option value="2" selected>2×</option><option value="3">3×</option></select></label></div>';
    }

    function publicationSection(layout) {
      const box=doc.createElement('section'), setting=model.publication(layout.options?.publication);
      box.className='layout-publication';
      const enabled=doc.createElement('input'); enabled.type='checkbox'; enabled.checked=setting.enabled;
      enabled.className='layout-print-enabled';
      const choices=selectInput([['custom','自定义'],['85','单栏 · 85 mm'],['180','双栏 · 180 mm'],['A4','A4 · 210 × 297 mm'],['A4L','A4 横向 · 297 × 210 mm']], 'custom', choice=>{
        if (choice==='custom') return;
        if (choice.startsWith('A4')) {
          width.value=choice==='A4'?'210':'297'; height.value=choice==='A4'?'297':'210';
        } else {
          const bounds=layoutBounds(currentLayout(),currentLayout().page.margin);
          width.value=choice;
          height.value=String(limit(Math.round(Number(choice)*bounds.h/bounds.w*10)/10,10,1200));
        }
        enabled.checked=true; save();
      });
      const numeric=(key,label,min,max)=>{
        const input=numberInput(setting[key],()=>{choices.value='custom';save();},{min,max,step:.1});
        input.className='layout-print-'+key;
        input.addEventListener('keydown',e=>{if(e.key==='Enter')input.blur();});
        input.title=label;
        return input;
      };
      const width=numeric('width','宽 mm',10,1200),height=numeric('height','高 mm',10,1200),
        font=numeric('pt','统一字号 pt',0,72);
      const dpi=selectInput([['96','96'],['150','150'],['300','300'],['600','600'],['1200','1200']],String(setting.dpi),()=>save());
      dpi.className='layout-print-dpi';
      const row=doc.createElement('div'); row.className='layout-row';
      row.append(field('宽 mm',width),field('高 mm',height),field('字号 pt',font),field('PNG 分辨率 dpi',dpi));
      const hint=doc.createElement('p');hint.className='layout-hint';
      const details=doc.createElement('div');details.append(field('预设',choices),row);
      box.append(field('指定出版画布尺寸',enabled),details,hint);
      function sync() {
        details.hidden=!enabled.checked;
        const picker=shell.querySelector('.layout-tb-png-scale');
        if (picker) picker.disabled=enabled.checked;
        hint.textContent=enabled.checked ? '等比居中，留白补齐。字号 0 沿用原字，其他值为目标字号。轴标可能缩排，门标签受字号上下限约束。PNG 按 dpi 计算像素。' :
          '按可见内容裁切，保留原点边距。PNG 按所选倍率输出。';
      }
      function save() {
        for (const el of [width,height,font]) {
          if (el.value==='' || Number(el.value)<Number(el.min) || Number(el.value)>Number(el.max)) {
            notify(el.title+' 超出范围，已恢复原值',true);
            el.value=String(setting[el===width?'width':el===height?'height':'pt']);return;
          }
        }
        const here=currentLayout(); if (here?.id!==layout.id) return;
        Object.assign(setting,{enabled:enabled.checked,width:Number(width.value),height:Number(height.value),pt:Number(font.value),dpi:Number(dpi.value)});
        const next=model.clone(here);next.options.publication=model.clone(setting);
        writeLayout(next,'调整组图出版参数');sync();
      }
      enabled.onchange=save;sync();
      return box;
    }

    function field(label, control, hint) {
      const wrap = doc.createElement('label');
      const checkbox = control.type === 'checkbox';
      wrap.className = checkbox ? 'layout-field layout-check' : 'layout-field';
      const name = doc.createElement('span');
      name.textContent = label;
      if (checkbox) wrap.append(control, name); else wrap.append(name, control);
      if (hint) { const small = doc.createElement('small'); small.textContent = hint; wrap.appendChild(small); }
      return wrap;
    }
    function numberInput(value, onChange, {min = -10000, max = 10000, step = 1} = {}) {
      const input = doc.createElement('input');
      input.type = 'number'; input.value = String(Math.round(value * 10) / 10);
      input.min = String(min); input.max = String(max); input.step = String(step);
      input.onchange = () => { const next = Number(input.value); if (Number.isFinite(next)) onChange(next); };
      return input;
    }
    function selectInput(optionsList, value, onChange) {
      const select = doc.createElement('select');
      for (const [key, label] of optionsList) {
        const option = doc.createElement('option');
        option.value = key; option.textContent = label;
        if (key === value) option.selected = true;
        select.appendChild(option);
      }
      select.onchange = () => onChange(select.value);
      return select;
    }

    function pageSection(layout) {
      const box = doc.createElement('section');
      box.className = 'layout-section';
      box.innerHTML = '<h3>画布</h3>';
      const hint = doc.createElement('p');
      hint.className = 'layout-hint';
      hint.textContent = layout.options?.publication?.enabled ?
        '输出使用指定出版尺寸，内容等比居中。' : '无边界画布。导出按内容裁切，四周保留原点边距。';
      box.appendChild(hint);
      const marginRow = doc.createElement('div');
      marginRow.className = 'layout-row';
      const marginField = field('原点边距 mm', numberInput(mm(layout.page.margin), value => updatePage(layout, {margin: px(value)}), {min: 0, max: 60}));
      marginField.title = '内容原点相对画布左上角的距离；也是导出时四周的留白，样品排列按它缩进';
      marginRow.append(marginField,
        field('网格 px', numberInput(layout.page.grid, value => updatePage(layout, {grid: Math.max(0, Math.round(value))}), {min: 0, max: 100})));
      box.appendChild(marginRow);
      // Keep the switches together instead of stacking four full-width rows.
      const checks = doc.createElement('div');
      checks.className = 'layout-checks';
      const snap = doc.createElement('input');
      snap.type = 'checkbox'; snap.checked = layout.page.snap !== false;
      snap.onchange = () => updatePage(layout, {snap: snap.checked});
      const snapField = field('吸附网格', snap);
      snapField.title = '吸附网格与参考线';
      const white = doc.createElement('input'); white.type = 'checkbox'; white.checked = layout.page.background !== 'transparent';
      white.onchange = () => updatePage(layout, {background: white.checked ? 'white' : 'transparent'});
      const whiteField = field('白色背景', white);
      whiteField.title = '关闭后导出 PNG 的页面透明';
      const figureBg = doc.createElement('input'); figureBg.type = 'checkbox'; figureBg.checked = layout.options.figureBackground !== false;
      figureBg.onchange = () => patchOptions(layout, {figureBackground: figureBg.checked});
      const figureField = field('图周围白底', figureBg);
      figureField.title = '关闭后每张图的白底变透明，只留坐标轴与事件';
      const names = doc.createElement('input'); names.type = 'checkbox'; names.checked = layout.options.showGateNames !== false;
      names.onchange = () => patchOptions(layout, {showGateNames: names.checked});
      const nameField = field('显示门名', names);
      nameField.title = '只隐藏图上方门名标签；门轮廓和比例不变';
      const gridLines = doc.createElement('input');
      gridLines.type = 'checkbox'; gridLines.className = 'layout-page-grid-lines';
      gridLines.checked = layout.page.gridLines === true;
      gridLines.onchange = () => updatePage(layout, {gridLines: gridLines.checked});
      const gridLinesField = field('网格线', gridLines);
      gridLinesField.title = '把画布的点状网格换成网格线；只影响编辑视图，不导出';
      checks.append(snapField, whiteField, figureField, nameField, gridLinesField);
      box.appendChild(checks);
      return box;
    }

    function patchGeometry(item, patch) {
      const next = {...patch};
      if (Object.prototype.hasOwnProperty.call(patch, 'w') && !Object.prototype.hasOwnProperty.call(patch, 'h')) next.h = Math.max(24, Math.round(patch.w / Math.max(.0001, item.w / item.h)));
      if (Object.prototype.hasOwnProperty.call(patch, 'h') && !Object.prototype.hasOwnProperty.call(patch, 'w')) next.w = Math.max(24, Math.round(patch.h * (item.w / item.h)));
      patchItem(item, next);
    }
    function updatePage(layout, patch) {
      const before = options.snapshot();
      const next = model.clone(layout);
      Object.assign(next.page, patch);
      writeLayout(next, '调整页面设置', before);
      paint();
    }

    function itemSection(layout) {
      const box = doc.createElement('section');
      box.className = 'layout-section';
      const items = selectedItems();
      box.innerHTML = `<h3>元素${items.length ? `（已选 ${items.length}）` : ''}</h3>`;
      if (!items.length) {
        const hint = doc.createElement('p');
        hint.className = 'layout-hint';
        hint.textContent = '从右侧群体栏拖群体到画布可新建图；点选元素后在这里调整。';
        box.appendChild(hint);
        return box;
      }
      const item = items[0];
      const geometry = doc.createElement('div');
      geometry.className = 'layout-row';
      geometry.append(
        field('X', numberInput(item.x, value => patchItem(item, {x: Math.round(value)}))),
        field('Y', numberInput(item.y, value => patchItem(item, {y: Math.round(value)}))),
        field('宽（等比例）', numberInput(item.w, value => patchGeometry(item, {w: Math.max(24, Math.round(value))}))),
        field('高（等比例）', numberInput(item.h, value => patchGeometry(item, {h: Math.max(24, Math.round(value))}))));
      for (const input of geometry.querySelectorAll('input')) input.disabled = !!item.locked;
      box.appendChild(geometry);
      const layerRow = doc.createElement('div');
      layerRow.className = 'layout-actions';
      layerRow.append(button('置顶', () => layerAction('front')), button('上移', () => layerAction('up')),
        button('下移', () => layerAction('down')), button('置底', () => layerAction('back')));
      box.appendChild(layerRow);
      const flags = doc.createElement('div');
      flags.className = 'layout-row';
      const lock = doc.createElement('input'); lock.type = 'checkbox'; lock.checked = item.locked;
      lock.onchange = () => patchItem(item, {locked: lock.checked});
      const hide = doc.createElement('input'); hide.type = 'checkbox'; hide.checked = item.hidden;
      hide.onchange = () => patchItem(item, {hidden: hide.checked});
      flags.append(field('锁定', lock), field('隐藏', hide));
      box.appendChild(flags);

      if (item.kind === 'figure') box.appendChild(figureFields(item));
      if (item.kind === 'stat') box.appendChild(statFields(layout, item));
      if (item.kind === 'text') box.appendChild(textFields(item));
      if (item.kind === 'sample') box.appendChild(sampleFields(item));
      if (item.kind === 'letter') box.appendChild(letterFields(item));
      return box;
    }

    function insertSection(layout) {
      const box = doc.createElement('section');
      box.className = 'layout-section';
      box.innerHTML = '<h3>添加</h3>';
      const row = doc.createElement('div');
      row.className = 'layout-actions';
      const text = button('加文字', () => addText(layout));
      text.className = 'layout-add-text';
      const sample = button('加文件名', () => addSampleName(layout));
      sample.className = 'layout-add-sample';
      sample.title = '添加随样品变化的文件名标签；可拖动、改字体与颜色';
      const letters = button('面板字母', () => addLetters(layout));
      letters.className = 'layout-add-letters';
      letters.title = '按阅读顺序添加 A/B/C 面板字母';
      const all = button('全选', () => { selection = new Set(layout.items.map(item => item.id)); applySelection(); updateInspector(); });
      const drop = button('删除所选', deleteSelection);
      row.append(text, sample, letters, all, drop);
      box.appendChild(row);
      return box;
    }

    function figureFields(item) {
      const box = doc.createElement('div');
      box.className = 'layout-sub';
      const title = doc.createElement('input');
      title.type = 'text'; title.value = item.title || ''; title.placeholder = '可留空';
      title.onchange = () => patchItem(item, {title: title.value});
      box.appendChild(field('图标题', title));
      const showGate = doc.createElement('input'); showGate.type = 'checkbox'; showGate.checked = item.showGate !== false;
      showGate.onchange = () => patchItem(item, {showGate: showGate.checked});
      box.appendChild(field('显示门标签', showGate));
      const showPercent = doc.createElement('input'); showPercent.type = 'checkbox'; showPercent.checked = item.showPercent !== false;
      showPercent.onchange = () => patchItem(item, {showPercent: showPercent.checked});
      box.appendChild(field('显示分群比例', showPercent, '画在门内；字号和颜色在下方调整'));
      const samples = [['current', '当前样品'], ...(options.getEntries() || []).map(entry => [entry.id, entry.name])];
      box.appendChild(field('样品', selectInput(samples, item.sample || 'current', value => patchItem(item, {sample: value}))));
      const styles = doc.createElement('div');
      styles.className = 'layout-row';
      styles.append(
        field('轴标题字号', numberInput(item.style?.axisSize || 0, value => patchStyle(item, {axisSize: value}), {min: 0, max: 40})),
        field('刻度字号', numberInput(item.style?.tickSize || 0, value => patchStyle(item, {tickSize: value}), {min: 0, max: 30})),
        field('圈门比例字号', numberInput(item.style?.percentSize ?? 12, value => patchStyle(item, {percentSize: Math.max(6, Math.min(48, Math.round(value)))}), {min: 6, max: 48})));
      box.appendChild(styles);
      const colors = doc.createElement('div');
      colors.className = 'layout-row';
      colors.append(
        field('轴标题颜色', colorInput(item.style?.axisColor, value => patchStyle(item, {axisColor: value}))),
        field('刻度颜色', colorInput(item.style?.tickColor, value => patchStyle(item, {tickColor: value}))),
        field('圈门比例颜色', colorInput(item.style?.percentColor, value => patchStyle(item, {percentColor: value}))));
      box.appendChild(colors);
      const offsets = doc.createElement('div');
      offsets.className = 'layout-row';
      offsets.append(
        field('轴标题水平偏移', numberInput(item.style?.yLabelOffset || 0, value => patchStyle(item, {yLabelOffset: value}))),
        field('轴标题垂直偏移', numberInput(item.style?.xLabelOffset || 0, value => patchStyle(item, {xLabelOffset: value}))));
      box.appendChild(offsets);
      return box;
    }

    function statFields(layout, item) {
      const box = doc.createElement('div');
      box.className = 'layout-sub';
      const gateNames = options.gateChoices?.() || [];
      box.appendChild(field('门', selectInput([['root', '全部事件'], ...gateNames], item.gate, value => patchItem(item, {gate: value}))));
      const metrics = [['percent_parent', '占父群体 %'], ['percent_total', '占全部 %'], ['percent_reference', '对照 %'],
        ['count', '事件数'], ['median', 'Median'], ['mean', 'Mean'], ['geometric_mean', 'Geo. mean'], ['cv', 'CV %'],
        ['rcv', 'Robust CV %'], ['std', 'SD'], ['q01', 'P01'], ['q05', 'P05'], ['q25', 'P25'], ['q75', 'P75'], ['q95', 'P95'], ['q99', 'P99']];
      box.appendChild(field('指标', selectInput(metrics, item.metric, value => patchItem(item, {metric: value}))));
      if (!['percent_parent', 'percent_total', 'percent_reference', 'count'].includes(item.metric)) {
        const channels = options.channelChoices?.() || [];
        box.appendChild(field('通道', selectInput([['', '当前强度通道'], ...channels], item.channel, value => patchItem(item, {channel: value}))));
      }
      const display = statDisplay(item);
      const displayFlags = doc.createElement('div'); displayFlags.className = 'layout-row';
      for (const [key, label] of [['showGate', '显示门名'], ['showMetric', '显示指标'], ['showChannel', '显示通道名']]) {
        const check = doc.createElement('input'); check.type = 'checkbox'; check.checked = display[key];
        check.onchange = () => patchStatDisplay(item, {[key]: check.checked});
        displayFlags.appendChild(field(label, check));
      }
      box.appendChild(displayFlags);
      const labelInput = doc.createElement('input'); labelInput.type = 'text'; labelInput.value = display.label; labelInput.placeholder = '可选：自定义标签';
      labelInput.onchange = () => patchStatDisplay(item, {label: labelInput.value});
      box.appendChild(field('显示标签', labelInput));
      const mode = selectInput([['dynamic', '随样品动态计算'], ['fixed', '固定显示文字']], display.valueMode,
        value => patchStatDisplay(item, {valueMode: value}));
      box.appendChild(field('数值显示', mode));
      if (display.valueMode === 'fixed') {
        const fixed = doc.createElement('input'); fixed.type = 'text'; fixed.value = display.fixedValue; fixed.placeholder = '仅显示此文字，不随样品更新';
        fixed.onchange = () => patchStatDisplay(item, {fixedValue: fixed.value});
        box.appendChild(field('固定文字', fixed, '不改变统计数据；批量结果也不会随样品变化'));
      }
      const row = doc.createElement('div'); row.className = 'layout-row';
      const digits = numberInput(display.intensityDigits, value => patchStatDisplay(item, {intensityDigits: Math.max(0, Math.min(6, Math.round(value)))}), {min: 0, max: 6});
      const percentDigits = numberInput(display.percentDigits, value => patchStatDisplay(item, {percentDigits: Math.max(0, Math.min(6, Math.round(value)))}), {min: 0, max: 6});
      const countDigits = numberInput(display.countDigits, value => patchStatDisplay(item, {countDigits: Math.max(0, Math.min(6, Math.round(value)))}), {min: 0, max: 6});
      row.append(field('强度小数位', digits), field('%小数位', percentDigits), field('事件数小数位', countDigits)); box.appendChild(row);
      const styleRow = doc.createElement('div'); styleRow.className = 'layout-row';
      styleRow.append(field('字号', numberInput(item.size, value => patchItem(item, {size: value}), {min: 6, max: 72})),
        field('颜色', colorInput(item.color, value => patchItem(item, {color: value})))); box.appendChild(styleRow);
      const attach = doc.createElement('select');
      attach.innerHTML = '<option value="">独立放置</option>' + (layout.items.filter(entry => entry.kind === 'figure')
        .map(entry => `<option value="${escapeXML(entry.id)}">贴附到 ${escapeXML(entry.title || options.gateLabel?.(entry.plot.gate) || '图')}</option>`).join(''));
      attach.value = item.attach || '';
      attach.onchange = () => {
        const target = layout.items.find(entry => entry.id === attach.value);
        patchItem(item, target ? {attach: target.id, x: target.x + 8, y: target.y + target.h - item.h - 8} : {attach: null});
      };
      box.appendChild(field('位置', attach));
      return box;
    }

    function textFields(item) {
      const box = doc.createElement('div');
      box.className = 'layout-sub';
      const area = doc.createElement('textarea');
      area.value = item.text; area.rows = 3;
      area.onchange = () => patchItem(item, {text: area.value});
      box.appendChild(field('文字', area));
      const row = doc.createElement('div');
      row.className = 'layout-row';
      row.append(field('字号', numberInput(item.size, value => patchItem(item, {size: value}), {min: 6, max: 96})),
        field('颜色', colorInput(item.color, value => patchItem(item, {color: value}))));
      box.appendChild(row);
      const bold = doc.createElement('input'); bold.type = 'checkbox'; bold.checked = item.bold;
      bold.onchange = () => patchItem(item, {bold: bold.checked});
      box.appendChild(field('粗体', bold));
      return box;
    }

    function sampleFields(item) {
      const box = doc.createElement('div');
      box.className = 'layout-sub';
      const display = sampleDisplay(item);
      const preview = doc.createElement('p');
      preview.className = 'layout-hint';
      preview.textContent = '随样品变化：模板里显示当前样品，全部样品模式每个块显示自己的样品。';
      box.appendChild(preview);
      const samples = [['current', '当前样品（随块）'], ...(options.getEntries() || []).map(entry => [entry.id, entry.name])];
      box.appendChild(field('样品来源', selectInput(samples, item.sample || 'current', value => patchItem(item, {sample: value}))));
      const checks = doc.createElement('div');
      checks.className = 'layout-row';
      const ext = doc.createElement('input'); ext.type = 'checkbox'; ext.checked = display.showExtension;
      ext.onchange = () => patchSampleDisplay(item, {showExtension: ext.checked});
      const group = doc.createElement('input'); group.type = 'checkbox'; group.checked = display.showGroup;
      group.onchange = () => patchSampleDisplay(item, {showGroup: group.checked});
      checks.append(field('显示 .fcs 扩展名', ext), field('显示分组名', group));
      box.appendChild(checks);
      const prefix = doc.createElement('input');
      prefix.type = 'text'; prefix.value = item.prefix || ''; prefix.placeholder = '可选，例如 P1 ';
      prefix.onchange = () => patchItem(item, {prefix: prefix.value});
      box.appendChild(field('前缀', prefix));
      const row = doc.createElement('div');
      row.className = 'layout-row';
      row.append(field('字号', numberInput(item.size, value => patchItem(item, {size: value}), {min: 6, max: 96})),
        field('颜色', colorInput(item.color, value => patchItem(item, {color: value}))));
      box.appendChild(row);
      const fontRow = doc.createElement('div');
      fontRow.className = 'layout-row';
      fontRow.append(
        field('字体', selectInput([['sans', '无衬线（默认）'], ['serif', '衬线'], ['mono', '等宽']], item.family || 'sans', value => patchItem(item, {family: value}))),
        field('对齐', selectInput([['left', '左'], ['center', '中'], ['right', '右']], item.align || 'left', value => patchItem(item, {align: value}))));
      box.appendChild(fontRow);
      const bold = doc.createElement('input'); bold.type = 'checkbox'; bold.checked = item.bold;
      bold.onchange = () => patchItem(item, {bold: bold.checked});
      box.appendChild(field('粗体', bold));
      return box;
    }

    function letterFields(item) {
      const box = doc.createElement('div');
      box.className = 'layout-sub';
      const label = doc.createElement('input');
      label.type = 'text'; label.value = item.label; label.maxLength = 3;
      label.onchange = () => patchItem(item, {label: label.value.toUpperCase()});
      box.appendChild(field('字母', label));
      const row = doc.createElement('div');
      row.className = 'layout-row';
      row.append(field('字号', numberInput(item.size, value => patchItem(item, {size: value}), {min: 6, max: 96})),
        field('颜色', colorInput(item.color, value => patchItem(item, {color: value}))));
      box.appendChild(row);
      return box;
    }

    function connectorSection(layout) {
      const box = doc.createElement('section');
      box.className = 'layout-section';
      box.innerHTML = '<h3>父子连线</h3>';
      const on = doc.createElement('input'); on.type = 'checkbox'; on.checked = layout.options.connectors.on !== false;
      on.onchange = () => patchOptions(layout, {connectors: {...layout.options.connectors, on: on.checked}});
      const arrow = doc.createElement('input'); arrow.type = 'checkbox'; arrow.checked = layout.options.connectors.arrow;
      arrow.onchange = () => patchOptions(layout, {connectors: {...layout.options.connectors, arrow: arrow.checked}});
      const checks = doc.createElement('div');
      checks.className = 'layout-checks layout-checks-tight';
      checks.append(field('显示连线', on), field('箭头', arrow));
      box.appendChild(checks);
      const style = selectInput([['curve', '曲线'], ['elbow', '折线']], layout.options.connectors.style,
        value => patchOptions(layout, {connectors: {...layout.options.connectors, style: value}}));
      const width = numberInput(layout.options.connectors.width, value => patchOptions(layout, {connectors: {...layout.options.connectors, width: Math.max(.5, value)}}), {min: .5, max: 6, step: .5});
      const row = doc.createElement('div');
      row.className = 'layout-row';
      row.append(field('线型', style), field('线宽', width));
      box.appendChild(row);
      return box;
    }

    function templates() {
      const store = options.getTemplates?.() || {version: 1, items: []};
      return Array.isArray(store.items) ? store : {version: 1, items: []};
    }

    function templateSection(layout) {
      const box = doc.createElement('section');
      box.className = 'layout-section';
      box.innerHTML = '<h3>模板</h3>';
      const name = doc.createElement('input');
      name.type = 'text'; name.value = layout.name;
      const row = doc.createElement('div');
      row.className = 'layout-inline-row';
      const nameField = field('模板名称', name);
      nameField.classList.add('layout-field-grow');
      row.appendChild(nameField);
      const save = button('另存为模板', () => {
        const store = model.clone(templates());
        const template = model.templateFromLayout({...layout, name: name.value || layout.name}, id => options.gateLabel?.(id));
        const before=options.snapshot();
        templateIndex = store.items.push(template)-1;
        options.setTemplates(store);
        options.commit(before, '已保存模板「' + template.name + '」');
        paint();
      });
      save.className = 'layout-save-template';
      row.appendChild(save);
      box.appendChild(row);
      const upload=doc.createElement('input');
      upload.type='file'; upload.accept='.json,application/json'; upload.hidden=true;
      upload.className='layout-template-file';
      upload.onchange=async()=>{
        const file=upload.files?.[0], owner=state(), id=groupId();
        if (!file) return;
        try {
          if (file.size>4*1024*1024) throw new Error('模板文件超过 4 MiB');
          const payload=JSON.parse(await file.text());
          if (payload?.format!=='facs-layout-template' || payload.version!==1) throw new Error('请选择组图模板 JSON');
          const template=model.readTemplate(payload.template);
          if (disposed || owner!==state() || !shell || groupId()!==id) throw new Error('工作区已切换，请重试');
          const before=options.snapshot(), store=model.clone(templates());
          templateIndex=store.items.push(template)-1;
          options.setTemplates(store); options.commit(before,'已导入模板「'+template.name+'」，样品随当前组切换');
          updateInspector();
        } catch (error) {notify('导入组图模板失败 · '+error.message,true);}
        finally { upload.value=''; }
      };
      const importBtn=button('导入模板 JSON',()=>upload.click());
      importBtn.className='layout-import-template';
      const actions=doc.createElement('div'); actions.className='layout-actions'; actions.append(importBtn,upload);
      box.appendChild(actions);
      const list = templates().items;
      if (!list.length) {
        const hint = document.createElement('p');
        hint.className = 'layout-hint';
        hint.textContent = '模板按门名称匹配，可以套用到其他分组。';
        box.appendChild(hint);
        return box;
      }
      const select = doc.createElement('select');
      select.className = 'layout-template-select';
      templateIndex=limit(templateIndex,0,list.length-1);
      const current=()=>list[Number(select.value)];
      const thumb=doc.createElement('div'); thumb.className='layout-template-thumb';
      const favorite=button('收藏',()=>{
        const index=Number(select.value), before=options.snapshot(), store=model.clone(templates());
        store.items[index].favorite=!store.items[index].favorite;
        options.setTemplates(store); options.commit(before,'更新模板收藏');
        updateInspector();
      });
      favorite.className='layout-favorite-template';
      const saveFile=button('导出模板 JSON',()=>{
        try {
          const template=model.readTemplate(current());
          const data=JSON.stringify({format:'facs-layout-template',version:1,template},null,2);
          options.download(data,'application/json',safeName(template.name)+'.template.json');
        } catch (error) { notify('导出组图模板失败 · '+error.message,true); }
      });
      saveFile.className='layout-export-template'; saveFile.title='导出结构与标签，不含事件；固定样本改为当前样本';
      actions.append(saveFile);
      const sorted=list.map((t,i)=>({t,i})).sort((a,b)=>Number(!!b.t.favorite)-Number(!!a.t.favorite));
      for (const {t,i} of sorted) {
        const option=doc.createElement('option');
        option.value=String(i); option.textContent=(t.favorite?'★ ':'')+t.name;
        select.appendChild(option);
      }
      const draw=()=>{
        templateIndex=Number(select.value);
        const template=current();
        favorite.setAttribute('aria-pressed',String(!!template.favorite));
        const items=template.items.filter(t=>!t.hidden);
        thumb.replaceChildren();
        if (!items.length) {thumb.textContent='空模板';return;}
        const bounds=contentBounds(template,8);
        const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
        svg.setAttribute('viewBox',[bounds.x,bounds.y,bounds.w,bounds.h].join(' '));
        svg.setAttribute('role','img'); svg.setAttribute('aria-label',template.name+' · '+items.length+' 个元素的布局缩略图');
        for(const raw of items) {
          const item=effective(raw,items);
          const rect=doc.createElementNS('http://www.w3.org/2000/svg','rect');
          for(const [key,value] of Object.entries({x:item.x,y:item.y,width:item.w,height:item.h})) rect.setAttribute(key,String(value));
          rect.setAttribute('fill','currentColor');
          rect.setAttribute('fill-opacity',item.kind==='figure'?'.20':'.65');
          rect.setAttribute('stroke','currentColor'); rect.setAttribute('vector-effect','non-scaling-stroke');
          svg.appendChild(rect);
        }
        thumb.appendChild(svg);
      };
      select.value=String(templateIndex);select.onchange=draw;draw();
      box.append(field('已有模板',select),thumb);
      const applyRow = doc.createElement('div');
      applyRow.className = 'layout-actions';
      const apply = button('套用到当前分组', () => {
        try {applyTemplate(current());} catch(error) {notify('套用失败 · '+error.message,true);}
      });
      apply.className = 'layout-use-template';
      const drop = button('删除模板', () => {
        const before=options.snapshot(), store = model.clone(templates());
        store.items.splice(Number(select.value), 1);
        options.setTemplates(store);
        options.commit(before, '已删除模板');
        paint();
      });
      applyRow.append(apply, favorite, drop);
      box.appendChild(applyRow);
      return box;
    }

    function applyTemplate(template) {
      if (!template) return;
      const targets = options.gateChoices?.() || [];
      const before=options.snapshot();
      const nameToId=new Map();
      for (const [id,label] of targets) nameToId.set(label,nameToId.has(label)?null:id);
      const usedIds = new Set((layouts().items || []).map(item => item.id));
      const made = model.instantiateTemplate(template, {
        groupId: groupId(), name: template.name, nameToId, usedIds
      });
      const next = model.clone(layouts());
      next.items.push(made.layout);
      options.setLayouts(next);
      rememberSelectedLayout(made.layout.id);
      options.commit(before, made.unresolved.length
        ? `已套用模板；${made.unresolved.length} 个门未找到，显示为占位`
        : '已套用模板');
      paint();
    }

    function applySection(layout) {
      const box = doc.createElement('section');
      box.className = 'layout-section';
      box.innerHTML = '<h3>应用到分组</h3>';
      const entries = options.getEntries() || [];
      const hint = doc.createElement('p');
      hint.className = 'layout-hint';
      hint.textContent = layout.applied
        ? `已生成 ${layout.applied.blocks.length} 个样品块；块内布局锁定，只能整体移动、缩放和调层级。`
        : `把模板套用到当前分组的 ${entries.length} 个样品，每个样品一块。`;
      box.appendChild(hint);
      const row = doc.createElement('div');
      row.className = 'layout-actions';
      const apply = button(layout.applied ? '重新应用（保留块位置）' : '应用到分组', () => applyToGroup(layout));
      apply.className = 'layout-apply';
      const clear = button('清除样品排列', () => clearApplied(layout));
      clear.className = 'layout-clear';
      clear.title = '删除“应用到分组”生成的样品排列，回到模板视图；模板元素不受影响';
      row.append(apply, clear);
      box.appendChild(row);
      return box;
    }

    function exportSection(layout) {
      const box = doc.createElement('section');
      box.className = 'layout-section';
      box.innerHTML = '<h3>导出</h3>';
      const scale = selectInput([['1', '1×'], ['2', '2×'], ['3', '3×']], '2', () => {});
      scale.title = 'PNG 缩放';
      const row = doc.createElement('div');
      row.className = 'layout-actions layout-export-row';
      const svgButton = button('导出 SVG', () => exportLayout('svg'));
      svgButton.className = 'layout-export-svg';
      const pngButton = button('导出 PNG', () => exportLayout('png', Number(scale.value)));
      pngButton.className = 'layout-export-png';
      const scaleField = field('PNG', scale);
      scaleField.classList.add('layout-field-inline');
      row.append(svgButton, pngButton, scaleField);
      box.appendChild(row);
      return box;
    }

    function button(label, action) {
      const node = doc.createElement('button');
      node.type = 'button'; node.textContent = label;
      node.onclick = action;
      return node;
    }
    function colorInput(value, onChange) {
      const input = doc.createElement('input');
      input.type = 'color';
      input.value = /^#[0-9a-f]{6}$/i.test(value || '') ? value : '#25313c';
      input.onchange = () => onChange(input.value);
      return input;
    }
    function statDisplay(item) {
      return {...(item.display || {}), showGate: item.display?.showGate !== false,
        showMetric: item.display?.showMetric !== false, showChannel: item.display?.showChannel === true || (item.display?.showChannel === undefined && !['count', 'percent_parent', 'percent_total', 'percent_reference'].includes(item.metric)), 
        label: item.display?.label || '', valueMode: item.display?.valueMode === 'fixed' ? 'fixed' : 'dynamic',
        fixedValue: item.display?.fixedValue || '', intensityDigits: item.display?.intensityDigits ?? item.digits ?? 1,
        percentDigits: item.display?.percentDigits ?? 2, countDigits: item.display?.countDigits ?? 0};
    }
    function patchStatDisplay(item, patch) {
      const layout = currentLayout(); if (!layout) return;
      writeLayout(model.updateItem(layout, item.id, {display: {...statDisplay(item), ...patch}}).layout, '调整统计显示'); paint();
    }
    function patchSampleDisplay(item, patch) {
      const layout = currentLayout(); if (!layout) return;
      writeLayout(model.updateItem(layout, item.id, {display: {...sampleDisplay(item), ...patch}}).layout, '调整文件名显示'); paint();
    }
    function patchItem(item, patch) {
      const layout = currentLayout();
      if (!layout) return;
      let next = patch;
      // Free text keeps its box hugging the words so a short caption does not
      // leave a large empty frame (or selection outline) around it.
      if (item.kind === 'text' && ('text' in patch || 'size' in patch || 'bold' in patch)) {
        const text = 'text' in patch ? patch.text : item.text;
        const size = 'size' in patch ? patch.size : item.size;
        const bold = 'bold' in patch ? patch.bold : item.bold;
        next = {...patch, ...textBoxFit(text, size, bold)};
      }
      writeLayout(model.updateItem(layout, item.id, next).layout, '调整组图元素'); paint();
    }
    function patchStyle(item, patch) {
      const layout = currentLayout();
      if (!layout) return;
      writeLayout(model.updateItem(layout, item.id, {style: {...item.style, ...patch}}).layout, '调整图样式'); paint();
    }
    function patchOptions(layout, patch) {
      const next = model.clone(layout);
      Object.assign(next.options, patch);
      writeLayout(next, '调整组图选项'); paint();
    }
    function layerAction(mode) {
      const layout = currentLayout();
      const ids = [...selection].filter(id => !id.startsWith('block:'));
      if (!layout || !ids.length) return;
      const next = mode === 'up' ? model.stepZ(layout, ids, 1) : mode === 'down' ? model.stepZ(layout, ids, -1)
        : model.raise(layout, ids, mode);
      writeLayout(next, '调整层级'); paint();
    }

    // ------------------------------------------------------- align/distribute
    // One geometry pass for both views: template items live in content pixels,
    // applied sample blocks in normalised page units (0..1). Only the rounding
    // differs, so the same align/distribute maths serves both.
    const ALIGN_MODES = new Set(['left', 'center-x', 'right', 'top', 'center-y', 'bottom']);
    function alignTarget() {
      return viewMode() === 'samples'
        ? {kind: 'block', list: selectedBlocks()}
        : {kind: 'item', list: alignableItems()};
    }
    function alignRound(kind, value) {
      return kind === 'item' ? Math.round(value) : Math.round(value * 1e4) / 1e4;
    }
    function alignSelection(mode) {
      const layout = currentLayout();
      if (!layout || !ALIGN_MODES.has(mode)) return;
      const {kind, list} = alignTarget();
      if (list.length < 2) { notify('先选中至少 2 个元素再对齐'); return; }
      const minX = Math.min(...list.map(box => box.x));
      const maxX = Math.max(...list.map(box => box.x + box.w));
      const minY = Math.min(...list.map(box => box.y));
      const maxY = Math.max(...list.map(box => box.y + box.h));
      const target = box => {
        if (mode === 'left') return {x: minX, y: box.y};
        if (mode === 'center-x') return {x: (minX + maxX) / 2 - box.w / 2, y: box.y};
        if (mode === 'right') return {x: maxX - box.w, y: box.y};
        if (mode === 'top') return {x: box.x, y: minY};
        if (mode === 'center-y') return {x: box.x, y: (minY + maxY) / 2 - box.h / 2};
        return {x: box.x, y: maxY - box.h};
      };
      const next = model.clone(layout);
      const pool = kind === 'item' ? next.items : (next.applied?.blocks || []);
      const byKey = new Map(pool.map(box => [kind === 'item' ? box.id : box.entryId, box]));
      let changed = false;
      for (const box of list) {
        const live = byKey.get(kind === 'item' ? box.id : box.entryId);
        if (!live) continue;
        const goal = target(box);
        const x = alignRound(kind, goal.x), y = alignRound(kind, goal.y);
        if (x !== live.x || y !== live.y) { live.x = x; live.y = y; changed = true; }
      }
      if (!changed) return;
      writeLayout(next, kind === 'block' ? '对齐样品块' : '对齐组图元素');
      paint();
    }
    function distributeSelection(axis) {
      const layout = currentLayout();
      if (!layout || (axis !== 'x' && axis !== 'y')) return;
      const {kind, list} = alignTarget();
      if (list.length < 3) { notify('分布需要先选中至少 3 个元素'); return; }
      const size = axis === 'x' ? 'w' : 'h';
      const sorted = [...list].sort((a, b) => (a[axis] - b[axis]) || (a[size] - b[size]));
      const first = sorted[0], last = sorted[sorted.length - 1];
      const total = sorted.reduce((sum, box) => sum + box[size], 0);
      const gap = ((last[axis] + last[size]) - first[axis] - total) / (sorted.length - 1);
      // Negative gaps come from overlapping boxes or very different sizes; fall
      // back to equal centre spacing so the first and last element stay put.
      const useCentres = gap < 0;
      const firstCentre = first[axis] + first[size] / 2;
      const centreStep = ((last[axis] + last[size] / 2) - firstCentre) / (sorted.length - 1);
      const next = model.clone(layout);
      const pool = kind === 'item' ? next.items : (next.applied?.blocks || []);
      const byKey = new Map(pool.map(box => [kind === 'item' ? box.id : box.entryId, box]));
      let cursor = first[axis], centre = firstCentre, changed = false;
      for (const box of sorted) {
        const live = byKey.get(kind === 'item' ? box.id : box.entryId);
        const at = alignRound(kind, useCentres ? centre - box[size] / 2 : cursor);
        if (live && live[axis] !== at) { live[axis] = at; changed = true; }
        cursor += box[size] + gap;
        centre += centreStep;
      }
      if (!changed) return;
      writeLayout(next, kind === 'block' ? '分布样品块' : '分布组图元素');
      paint();
    }


    // Sample blocks overlap once they are moved or scaled, so the same four
    // layer actions the items have must exist for the applied blocks.
    function blockLayerAction(mode) {
      const layout = currentLayout();
      const blocks = layout?.applied?.blocks || [];
      const picked = new Set([...selection].filter(id => id.startsWith('block:')).map(id => id.slice(6)));
      if (!layout || !picked.size) return;
      const before = options.snapshot();
      const next = model.clone(layout);
      const sorted = [...next.applied.blocks].sort((a, b) => (a.z || 0) - (b.z || 0));
      const chosen = sorted.filter(block => picked.has(block.entryId));
      const rest = sorted.filter(block => !picked.has(block.entryId));
      let composed;
      if (mode === 'front') composed = [...rest, ...chosen];
      else if (mode === 'back') composed = [...chosen, ...rest];
      else {
        composed = [...sorted];
        const delta = mode === 'up' ? 1 : -1;
        for (const block of delta > 0 ? [...composed].reverse() : composed) {
          if (!picked.has(block.entryId)) continue;
          const at = composed.indexOf(block), to = Math.max(0, Math.min(composed.length - 1, at + delta));
          if (to === at) continue;
          composed.splice(at, 1); composed.splice(to, 0, block);
        }
      }
      composed.forEach((block, index) => { block.z = index + 1; });
      writeLayout(next, '调整样品块层级', before);
      paint();
    }
    function blockLayerSection() {
      const box = doc.createElement('section');
      box.className = 'layout-section';
      box.innerHTML = '<h3>样品块</h3>';
      const hint = doc.createElement('p');
      hint.className = 'layout-hint';
      hint.textContent = '重叠时用于调整前后覆盖顺序；块内元素仍随模板变化。';
      const row = doc.createElement('div');
      row.className = 'layout-actions';
      row.append(button('置顶', () => blockLayerAction('front')), button('上移', () => blockLayerAction('up')),
        button('下移', () => blockLayerAction('down')), button('置底', () => blockLayerAction('back')));
      const block = selectedBlocks()[0], layout = currentLayout();
      if (block && selectedBlocks().length===1) {
        const m = blockMetrics(layout, block);
        const update = (key, value) => {
          const next = model.clone(layout);
          const target = next.applied.blocks.find(b => b.entryId===block.entryId);
          if (key==='x' || key==='y') target[key] = value / (key==='x'?m.areaW:m.areaH);
          else {
            const factor = Math.max(1,value) / m[key];
            target.w *= factor; target.h *= factor;
          }
          writeLayout(next, '调整样品块尺寸和位置'); paint();
        };
        const geo = doc.createElement('div'); geo.className = 'layout-row';
        for (const [key,name,value] of [['x','X',m.x-m.margin],['y','Y',m.y-m.margin],['w','宽（等比）',m.w],['h','高（等比）',m.h]]) {
          geo.appendChild(field(name,numberInput(value,v=>update(key,v),{step:.1,min:key==='x'||key==='y'?-1e6:1,max:1e6})));
        }
        box.appendChild(geo);
      }
      box.append(hint, row);
      return box;
    }

    // Text is an annotation on the template. In 全部样品 view every block is
    // scaled to the template content bounds, so a text started at the viewport
    // centre (which can sit far outside those bounds) used to enlarge them and
    // shrink every sample figure at once. Start it in the middle of the
    // content instead: the framing stays as the user arranged it, and the new
    // text is right where they are looking.
    // Measure the rendered text so the box hugs its content. Line height follows
    // the inherited 1.5 used by .layout-text; the 1 px item border takes 2 px.
    function textBoxFit(text, size, bold) {
      const value = String(text ?? ''), px = Math.max(6, Number(size) || 15);
      const lines = value.split('\n');
      const probe = content?.querySelector?.('.layout-text');
      const styleOf = el => { try { return doc.defaultView?.getComputedStyle?.(el); } catch (_) { return null; } };
      const family = styleOf(probe)?.fontFamily || styleOf(host)?.fontFamily || '"Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", sans-serif';
      let measured = null;
      try { measured = doc.createElement('canvas').getContext?.('2d'); } catch (_) { measured = null; }
      let max = 0;
      if (measured) {
        measured.font = `${bold ? 600 : 400} ${px}px ${family}`;
        for (const line of lines) max = Math.max(max, measured.measureText(line).width || 0);
      } else {
        for (const line of lines) max = Math.max(max, line.length * px * 0.6);
      }
      return {w: Math.max(24, Math.ceil(max) + 6), h: Math.max(24, Math.ceil(px * 1.5 * lines.length) + 2)};
    }

    function addText(layout) {
      const before = options.snapshot();
      const text = '双击这里改文字', fontSize = 15;
      const size = textBoxFit(text, fontSize, false);
      let point;
      if (viewMode() === 'samples' && layout.applied?.blocks?.length) {
        const bounds = contentBounds(layout, 0);
        // A box wider/taller than the content would grow the bounds anyway, so
        // keep it inside even for a small single-figure template. The user can
        // still drag it out or resize it afterwards.
        size.w = Math.max(24, Math.min(size.w, Math.round(bounds.w)));
        size.h = Math.max(24, Math.min(size.h, Math.round(bounds.h)));
        point = {x: bounds.x + (bounds.w - size.w) / 2, y: bounds.y + (bounds.h - size.h) / 2};
      } else {
        // Start text where the user is looking: the centre of the current view.
        const centre = absolutePointerPoint({clientX: (viewport?.getBoundingClientRect().left || 0) + (viewport?.clientWidth || 0) / 2,
          clientY: (viewport?.getBoundingClientRect().top || 0) + (viewport?.clientHeight || 0) / 2});
        point = {x: centre.x - layout.page.margin, y: centre.y - layout.page.margin};
      }
      const added = model.addItem(layout, 'text', {...size, x: Math.round(point.x), y: Math.round(point.y), text});
      writeLayout(added.layout, '添加文字', before);
      selection = new Set([added.item.id]); paint();
    }

    function addLetters(layout) {
      const figures = model.readingOrder(layout.items.filter(item => item.kind === 'figure' && !item.hidden));
      const before = options.snapshot();
      let next = model.removeItems(layout, layout.items.filter(item => item.kind === 'letter').map(item => item.id));
      const labels = model.lettersFor(figures.length);
      figures.forEach((figure, index) => {
        const added = model.addItem(next, 'letter', {
          x: figure.x + 6, y: figure.y + 4, w: 28, h: 28,
          label: labels[index], size: next.options.letters.size, color: next.options.letters.color, bold: next.options.letters.bold
        });
        next = added.layout;
      });
      writeLayout(next, '按阅读顺序添加面板字母', before);
      selection.clear(); paint();
    }

    function sampleNameBox(host) {
      if (host) return {x: host.x, y: Math.round(host.y + host.h + 6), w: Math.max(120, Math.round(host.w)), h: 26};
      // Without a figure, start where the user is looking (content pixels, not
      // screen pixels), like 加文字 does.
      const centre = absolutePointerPoint({
        clientX: (viewport?.getBoundingClientRect().left || 0) + (viewport?.clientWidth || 0) / 2,
        clientY: (viewport?.getBoundingClientRect().top || 0) + (viewport?.clientHeight || 0) / 2});
      return {x: Math.round(centre.x - 110), y: Math.round(centre.y - 13), w: 220, h: 26};
    }

    function addSampleName(layout, anchor = null) {
      const before = options.snapshot();
      const figures = model.readingOrder(layout.items.filter(item => item.kind === 'figure' && !item.hidden));
      const added = model.addItem(layout, 'sample', sampleNameBox(anchor || figures[0] || null));
      writeLayout(added.layout, '添加文件名', before);
      selection = new Set([added.item.id]); paint();
    }

    // The template view is where the figure is edited, so it shows the sample
    // file name by default: opening or entering it once adds an editable label
    // under the first figure when the layout has none. Deleting it is respected
    // for the rest of the session (`autoNamed`), and 加文件名 brings it back.
    const autoNamed = new Set();
    function ensureTemplateSampleName() {
      const layout = currentLayout();
      if (!layout || viewMode() !== 'template' || autoNamed.has(layout.id)) return;
      if (layout.items.some(item => item.kind === 'sample')) { autoNamed.add(layout.id); return; }
      const figures = model.readingOrder(layout.items.filter(item => item.kind === 'figure' && !item.hidden));
      if (!figures.length) return;
      autoNamed.add(layout.id);
      const before = options.snapshot();
      const added = model.addItem(layout, 'sample', sampleNameBox(figures[0]));
      writeLayout(added.layout, '模板中显示文件名（可拖动、改字体和颜色）', before);
      paint();
    }

    // ------------------------------------------------------- sample grid
    const DEFAULT_GRID_GAP = 24;
    let gridRows = 0, gridCols = 0, gridCount = 0, gridGapX = DEFAULT_GRID_GAP, gridGapY = DEFAULT_GRID_GAP;
    // Native-size grid: one block is exactly the template's content box, so a
    // figure or a text keeps its template pixel size however many rows and
    // columns are chosen. Only the positions change; a grid that outgrows the
    // page simply expands the canvas and the exported area.
    function gridGeometry(layout, rows, cols, gapX = DEFAULT_GRID_GAP, gapY = DEFAULT_GRID_GAP) {
      const margin = layout.page.margin;
      const areaW = Math.max(1, layout.page.w - margin * 2);
      const areaH = Math.max(1, layout.page.h - margin * 2);
      const bounds = contentBounds(layout);
      const blockW = Math.max(1, bounds.w), blockH = Math.max(1, bounds.h);
      // Negative gaps overlap neighbouring blocks; clamp at -block size so a
      // column/row can fully stack on its neighbour without inverting the grid.
      const gap = {x: Math.max(-blockW, Number(gapX) || 0), y: Math.max(-blockH, Number(gapY) || 0)};
      const totalW = cols * blockW + (cols - 1) * gap.x;
      const totalH = rows * blockH + (rows - 1) * gap.y;
      return {
        w: blockW / areaW, h: blockH / areaH,
        gapX: gap.x / areaW, gapY: gap.y / areaH,
        offsetX: Math.max(0, (areaW - totalW) / 2) / areaW,
        offsetY: Math.max(0, (areaH - totalH) / 2) / areaH
      };
    }
    function gridGaps(layout) {
      const saved = layout?.applied?.grid;
      return {
        gapX: Number.isFinite(saved?.gapX) ? saved.gapX : DEFAULT_GRID_GAP,
        gapY: Number.isFinite(saved?.gapY) ? saved.gapY : DEFAULT_GRID_GAP
      };
    }
    // The rows/cols/gaps shown in the inspector: the grid last applied to this
    // layout, else one inferred from the blocks, else a sensible default.
    function gridFor(count, layout) {
      const n = Math.max(1, Math.round(count) || 1);
      const gaps = gridGaps(layout);
      const saved = layout?.applied?.grid;
      if (saved?.rows && saved?.cols) {
        return {rows: Math.max(1, Math.min(n, Math.round(saved.rows))),
          cols: Math.max(1, Math.min(n, Math.round(saved.cols))), ...gaps};
      }
      const blocks = layout?.applied?.blocks || [];
      if (blocks.length) {
        const columns = Math.max(1, new Set(blocks.map(block => Math.round(block.x * 1000))).size);
        return {rows: Math.ceil(blocks.length / columns), cols: columns, ...gaps};
      }
      if (gridCount === n && gridRows && gridCols) return {rows: gridRows, cols: gridCols, gapX: gridGapX, gapY: gridGapY};
      const aspect = layout?.page ? layout.page.w / layout.page.h : 1.4;
      const cols = Math.max(1, Math.min(6, Math.round(Math.sqrt(n * aspect)) || 1));
      return {rows: Math.ceil(n / cols), cols, ...gaps};
    }
    function applyGrid(layout, rows, cols, gapX = DEFAULT_GRID_GAP, gapY = DEFAULT_GRID_GAP) {
      const blocks = layout.applied?.blocks || [];
      if (!blocks.length) { notify('当前还没有样品排列'); return; }
      const entries = options.getEntries() || [];
      const n = Math.max(blocks.length, entries.length, 1);
      rows = Math.max(1, Math.min(n, Math.round(rows) || 1));
      cols = Math.max(1, Math.min(n, Math.round(cols) || 1));
      if (rows * cols < blocks.length) rows = Math.ceil(blocks.length / cols);
      gapX = Math.round(Number(gapX) || 0);
      gapY = Math.round(Number(gapY) || 0);
      // Keep the group's sample order; any orphan block goes last.
      const order = entries.map(entry => entry.id);
      const byId = new Map(blocks.map(block => [block.entryId, block]));
      const list = order.filter(id => byId.has(id)).map(id => byId.get(id));
      for (const block of blocks) if (!list.includes(block)) list.push(block);
      const g = gridGeometry(layout, rows, cols, gapX, gapY);
      const next = model.clone(layout);
      next.applied = {...layout.applied, grid: {rows, cols, gapX, gapY}, at: Date.now(),
        blocks: list.map((block, index) => {
          const column = index % cols, row = Math.floor(index / cols);
          return {...block,
            x: g.offsetX + column * (g.w + g.gapX),
            y: g.offsetY + row * (g.h + g.gapY),
            w: g.w, h: g.h};
        })};
      gridRows = rows; gridCols = cols; gridCount = entries.length || blocks.length;
      gridGapX = gapX; gridGapY = gapY;
      writeLayout(next, `样品排列改为 ${rows} 行 × ${cols} 列（行距 ${gapY} px，列距 ${gapX} px）`);
      paint();
    }
    function cancelGridPreview() {
      const pending = gapPreview; gapPreview = null;
      if (!pending || pending.layout!==currentLayout()) return;
      pending.reset();
      previewBlocks(pending.layout,pending.layout.applied.blocks);
      scheduleSamplePaint();
    }
    // Gap-only preview and commit share the same tracks. A manual resize
    // changes the width of its column and the height of its row. Clamp each
    // step independently so negative gaps can stack but never reverse tracks.
    function trackOrigins(sizes, gap) {
      let cursor = 0, extent = 0;
      const positions = sizes.map(size => {
        const start = cursor;
        extent = Math.max(extent, start + size);
        cursor += Math.max(0, size + gap);
        return start;
      });
      const offset = Math.max(0, (1 - extent) / 2);
      return positions.map(position => position + offset);
    }
    function applyGridGaps(layout, gapX = DEFAULT_GRID_GAP, gapY = DEFAULT_GRID_GAP, previewOnly = false) {
      const blocks = layout.applied?.blocks || [];
      if (!blocks.length) { notify('当前还没有样品排列'); return; }
      const entries = options.getEntries() || [];
      const n = Math.max(blocks.length, entries.length, 1);
      const current = gridFor(n, layout);
      const cols = Math.max(1, Math.min(n, Math.round(current.cols) || 1));
      let rows = Math.max(1, Math.min(n, Math.round(current.rows) || 1));
      if (rows * cols < blocks.length) rows = Math.ceil(blocks.length / cols);
      gapX = Math.round(Number(gapX) || 0);
      gapY = Math.round(Number(gapY) || 0);
      // Keep the group's sample order; any orphan block goes last.
      const order = entries.map(entry => entry.id);
      const byId = new Map(blocks.map(block => [block.entryId, block]));
      const list = order.filter(id => byId.has(id)).map(id => byId.get(id));
      for (const block of blocks) if (!list.includes(block)) list.push(block);
      const widths = Array(cols).fill(0), heights = Array(rows).fill(0);
      list.forEach((block, i) => {
        const col = i % cols, row = Math.floor(i / cols);
        widths[col] = Math.max(widths[col], block.w);
        heights[row] = Math.max(heights[row], block.h);
      });
      const {w, h, margin} = layout.page;
      const left = trackOrigins(widths, gapX / Math.max(1, w - 2 * margin));
      const top = trackOrigins(heights, gapY / Math.max(1, h - 2 * margin));
      const next = model.clone(layout);
      next.applied = {...layout.applied, grid: {rows, cols, gapX, gapY}, at: Date.now(),
        blocks: list.map((block, i) => ({...block, x: left[i % cols], y: top[Math.floor(i / cols)]}))};
      if (previewOnly) return next;
      gridRows = rows; gridCols = cols; gridCount = entries.length || blocks.length;
      gridGapX = gapX; gridGapY = gapY;
      writeLayout(next, `样品间距改为 行距 ${gapY} px，列距 ${gapX} px`);
      paint();
    }

    async function applyToGroup(layout) {
      const entries = options.getEntries() || [];
      if (!entries.length) { notify('当前分组没有样品'); return; }
      const before = options.snapshot();
      const existing = new Map((layout.applied?.blocks || []).map(block => [block.entryId, block]));
      const gaps = gridGaps(layout);
      const saved = layout.applied?.grid;
      // Re-entering 全部样品 (or adding samples to an applied grid) keeps the
      // rows x cols the user tuned; only a layout with no grid yet falls back to
      // the automatic arrangement. Otherwise switching groups/tabs and coming
      // back silently replaced the adjusted spacing with an auto grid.
      const keepGrid = Boolean(saved && layout.applied?.blocks?.length
        && Number.isFinite(saved.cols) && saved.cols >= 1 && Number.isFinite(saved.rows) && saved.rows >= 1);
      let columns, rows;
      if (keepGrid) {
        columns = Math.max(1, Math.min(entries.length, Math.round(saved.cols)));
        rows = Math.min(entries.length, Math.max(Math.round(saved.rows), Math.ceil(entries.length / columns)));
      } else {
        const aspect = layout.page.w / layout.page.h;
        columns = Math.max(1, Math.min(6, Math.round(Math.sqrt(entries.length * aspect)) || 1));
        rows = Math.ceil(entries.length / columns);
      }
      const g = gridGeometry(layout, rows, columns, gaps.gapX, gaps.gapY);
      const blocks = entries.map((entry, index) => {
        const previous = existing.get(entry.id);
        const column = index % columns, row = Math.floor(index / columns);
        return previous ? {...previous} : {
          entryId: entry.id,
          x: g.offsetX + column * (g.w + g.gapX),
          y: g.offsetY + row * (g.h + g.gapY),
          w: g.w, h: g.h, z: 1
        };
      });
      const next = model.clone(layout);
      next.applied = {blocks, grid: {rows, cols: columns, gapX: gaps.gapX, gapY: gaps.gapY}, at: Date.now()};
      gridRows = rows; gridCols = columns; gridCount = entries.length;
      gridGapX = gaps.gapX; gridGapY = gaps.gapY;
      writeLayout(next, `已应用到 ${blocks.length} 个样品`, before);
      paint();
    }

    function clearApplied(layout) {
      const next = model.clone(layout);
      next.applied = null;
      if (viewMode() === 'samples') { rememberViewMode('template'); options.persist?.(); }
      writeLayout(next, '清除样品排列');
      paint();
    }

    // ------------------------------------------------------------- layouts
    function ensureLayoutForActiveGroup() {
      const list = groupLayouts();
      const wanted = selectedLayoutId();
      const existing = list.find(layout => layout.id === wanted) || list[0];
      if (existing) {
        rememberSelectedLayout(existing.id);
        return {layout: existing, created: false};
      }
      const before = options.snapshot();
      const used = new Set((layouts().items || []).map(item => item.id));
      const layout = model.createLayout({groupId: groupId(), name: '组图 ' + (list.length + 1), usedIds: used});
      const next = model.clone(layouts());
      next.items.push(layout);
      options.setLayouts(next);
      rememberSelectedLayout(layout.id);
      options.commit(before, '自动新建组图');
      return {layout, created: true};
    }

    function newLayout() {
      const before = options.snapshot();
      const used = new Set((layouts().items || []).map(item => item.id));
      const layout = model.createLayout({groupId: groupId(), name: '组图 ' + (groupLayouts().length + 1), usedIds: used});
      const next = model.clone(layouts());
      next.items.push(layout);
      options.setLayouts(next);
      rememberSelectedLayout(layout.id);
      options.commit(before, '新建组图');
      paint();
    }

    function renameLayout() {
      const layout = currentLayout();
      if (!layout) return;
      const name = root.prompt?.('组图名称', layout.name);
      if (!name) return;
      const next = model.clone(layout);
      next.name = String(name).slice(0, 60);
      writeLayout(next, '重命名组图'); paint();
    }

    function removeLayout() {
      const layout = currentLayout();
      if (!layout) return;
      const next = model.clone(layouts());
      next.items = next.items.filter(item => item.id !== layout.id);
      commitLayouts(next, '删除组图');
      rememberSelectedLayout(null);
      paint();
    }

    function replaceLayout(layout) {
      const next = model.clone(layouts());
      const index = next.items.findIndex(item => item.id === layout.id);
      if (index >= 0) next.items[index] = layout;
      return next;
    }

    // -------------------------------------------------------------- export
    // Resolve one scene for both formats before the first await. Figure
    // callbacks use live plans/appearance, so stale work is never published.
    function exportContext(layout, mode = viewMode()) {
      const owner = state(), id = groupId();
      const entries = options.getEntries() || [], sampleId = owner.ui?.sampleId;
      const signature = () => {
        const live = state(), ui = live.ui || {}, workspace = live.workspace;
        return JSON.stringify([currentLayout(), viewMode(), groupId(), ui.sampleId, ui.noSample,
          ui.drawer, ui.x, ui.gateLabelPos, ui.gatePalette, ui.uiPalette, ui.gateShade, options.getDark?.(),
          live.plan, workspace?.groups?.find(group => group.id === id)?.plan,
          workspace?.entries?.filter(entry => entry.groupId === id), options.getEntries()]);
      };
      const key = signature();
      const check = () => {
        if (disposed || state() !== owner || signature() !== key) throw new Error('导出期间版面、样品或方案已改变，请重新导出');
      };
      const frozen = model.clone(layout);
      const visible = frozen.items.filter(item => !item.hidden).sort((a, b) => (a.z || 0) - (b.z || 0));
      if (!visible.length) throw new Error('当前组图没有可见元素');
      const entryIds = new Set(entries.map(entry => entry.id));
      const blocks = mode === 'samples' ? (frozen.applied?.blocks || [])
        .filter(block => !block.hidden && entryIds.has(block.entryId))
        .sort((a, b) => (a.z || 1) - (b.z || 1)) : [];
      if (mode === 'samples' && !blocks.length) throw new Error('当前组图没有可导出的样品块');
      if (mode === 'samples') frozen.applied.blocks = blocks;
      const bounds = layoutBounds(frozen, Math.max(0, frozen.page.margin), mode);
      const regions = mode === 'samples' ? blocks.map(block => {
        const m = blockMetrics(frozen, block);
        return {entryId: block.entryId, x: m.x - m.bounds.x * m.scale - bounds.x,
          y: m.y - m.bounds.y * m.scale - bounds.y, scale: m.scale};
      }) : [{entryId: null, x: frozen.page.margin - bounds.x, y: frozen.page.margin - bounds.y, scale: 1}];
      const resolution = {entries: model.clone(entries), layout: frozen, sampleId};
      const width=Math.max(1,Math.ceil(bounds.w)),height=Math.max(1,Math.ceil(bounds.h));
      const frame=model.printFrame(width,height,frozen.options?.publication);
      const warnings=new Set();
      const boxes=mode==='samples' ? blocks.map(b=>blockMetrics(frozen,b)) : visible.map(t=>effective(t,frozen.items));
      if (boxes.some((a,i)=>boxes.some((b,j)=>i<j && (!a.attach || a.attach!==b.id) && (!b.attach || b.attach!==a.id) &&
        a.x+0.01<b.x+b.w && b.x+0.01<a.x+a.w && a.y+0.01<b.y+b.h && b.y+0.01<a.y+a.h))) {
        warnings.add('画面中有重叠的元素，请核对遮挡和图层顺序。');
      }
      return {mode,layout:frozen,visible,regions,resolution,check,width,height,frame,warnings};
    }

    async function buildSvg({layout, visible, regions, resolution, check, frame, warnings}) {
      const {width,height,physical}=frame;
      const size = physical ? 'width="'+physical.width+'mm" height="'+physical.height+'mm"' : 'width="'+width+'" height="'+height+'"';
      const parts=['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '+size+' viewBox="0 0 '+width+' '+height+'">',
        '<rect width="'+width+'" height="'+height+'" fill="'+(layout.page.background==='transparent'?'none':'#fff')+'"/>',
        '<g transform="translate('+frame.x+' '+frame.y+') scale('+frame.scale+')">'];
      const measure=doc.createElement('canvas').getContext?.('2d');
      if (layout.options?.connectors?.arrow) parts.push('<defs><marker id="layout-arrow-export" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="#617587"/></marker></defs>');
      for (const {entryId, x, y, scale} of regions) {
        check();
        parts.push(`<g transform="translate(${x} ${y}) scale(${scale})">`);
        for (const raw of visible) {
          const item = {...effective(raw, layout.items)}, entry = entryFor(item, entryId, resolution);
          if (frame.font) {
            const size=frame.font/scale;
            if (item.kind==='figure') {
              item.style={...item.style,axisSize:size,tickSize:size,percentSize:size};
              if (size*12>Math.min(item.w,item.h)) warnings.add('字号相对于图形偏大，请检查轴标题或刻度裁切。');
            } else item.size=size;
          }
          const addText=(value)=>{
            let textWidth=item.w;
            const lines=String(value).split('\n');
            if (measure?.measureText) {
              measure.font=(item.bold?'600 ':'400 ')+item.size+'px '+(item.font||'Segoe UI, Microsoft YaHei, Arial, sans-serif');
              textWidth=Math.max(...lines.map(line=>measure.measureText(line).width));
            }
            const h=item.size*(1+(lines.length-1)*1.5);
            const ox=item.x-(textWidth-item.w)*(item.align==='center'?.5:item.align==='right'?1:0);
            const left=frame.x+(x+scale*ox)*frame.scale,top=frame.y+(y+scale*item.y)*frame.scale;
            if (left<-.01 || top<-.01 || left+textWidth*scale*frame.scale>width+.01 || top+h*scale*frame.scale>height+.01) {
              warnings.add('文字超出导出画布，可能被裁切。');
            }
            if (textWidth>item.w+1 || h>item.h+1) warnings.add('部分标签超出文字框，请检查文件名、字号和相邻内容。');
            parts.push(svgText(item,value));
          };
          if (item.kind === 'figure') {
            if (item.missingGate) throw new Error('模板缺少群体：'+item.missingGate);
            if (!entry) throw new Error('来源样品不可用：' + (item.title || item.plot?.gate || item.id));
            const inner = await options.figureSvg?.(entry, item, {width: item.w, height: item.h});
            check();
            if (!inner) throw new Error('无法绘制组图图形：' + (item.title || item.id));
            if (/<text\b[^>]*>[^<]*(?:…|\.{3})<\/text>/i.test(inner)) {
              warnings.add('图中有省略显示的文字，请检查刻度与轴标题。');
            }
            parts.push(`<g transform="translate(${item.x} ${item.y})">${inner}</g>`);
          } else if (item.kind === 'stat') {
            const value = await options.statValue?.(entry, item);
            check();
            if (!value || value.error) throw new Error(value?.error || '无法计算组图统计');
            addText(value.text ?? '');
          } else if (item.kind === 'sample') {
            item.font=sampleFont(item); addText(sampleTextFor(item,entryId,resolution));
          } else {
            addText(item.kind==='text'?item.text:item.label);
          }
        }
        const {connectors, records} = connectorRecords(layout.items, entryId, resolution);
        for (const record of records) {
          const path = connectorPathFor(record, connectors);
          if (path) parts.push(`<path d="${path}" fill="none" stroke="${escapeXML(record.color)}" stroke-width="${connectors.width || 1}" stroke-opacity=".85" stroke-linecap="round" stroke-linejoin="round"${connectors.arrow ? ' marker-end="url(#layout-arrow-export)"' : ''}/>`);
        }
        parts.push('</g>');
      }
      return parts.join('') + '</g></svg>';
    }

    function svgText(item, value) {
      const anchor = item.align === 'center' ? 'middle' : item.align === 'right' ? 'end' : 'start';
      const x = item.x + (anchor === 'middle' ? item.w / 2 : anchor === 'end' ? item.w : 0);
      const weight = item.bold ? ' font-weight="600"' : '';
      const family = item.font || 'Segoe UI, Microsoft YaHei, Arial, sans-serif';
      const lines=String(value).split('\n');
      const text=lines.length===1?escapeXML(value):lines.map((line,i)=>'<tspan x="'+x+'" dy="'+(i?1.5:0)+'em">'+escapeXML(line)+'</tspan>').join('');
      return `<text x="${x}" y="${item.y + item.size * .8}" font-family="${escapeXML(family)}" ` +
        `font-size="${item.size}" fill="${escapeXML(item.color)}"${weight} text-anchor="${anchor}">${text}</text>`;
    }

    let exportInProgress = false;
    async function previewExport(kind='svg', mode=viewMode()) {
      const factor=Number(shell?.querySelector('.layout-tb-png-scale')?.value)||2;
      return exportLayout(kind,factor,true,mode);
    }
    function confirmPreview(scope,svg,kind,w,h) {
      const browser=doc.defaultView||root;
      const url=browser.URL.createObjectURL(new browser.Blob([svg],{type:'image/svg+xml'}));
      const dialog=doc.createElement('dialog');
      previewDialog=dialog;
      dialog.className='layout-preview-dialog';
      dialog.setAttribute('aria-labelledby','layout-preview-title');
      dialog.innerHTML='<h2 id="layout-preview-title">组图导出预览</h2><p class="layout-preview-size"></p>'+
        '<div class="layout-preview-paper"><img alt="当前组图导出效果"></div>'+
        '<p class="layout-preview-warnings" role="status"></p>'+
        '<form method="dialog" class="layout-actions"><button value="cancel">返回编辑</button>'+
        '<button value="svg">导出 SVG</button><button value="png">导出 PNG</button></form>';
      const p=scope.frame.physical;
      dialog.querySelector('.layout-preview-size').textContent=scope.layout.name+' · '+(scope.mode==='samples'?scope.regions.length+' 个样品':'模板')+
        (p?' · '+p.width+' × '+p.height+' mm · '+p.dpi+' dpi':'')+' · PNG '+w+' × '+h+' px';
      const warnings=dialog.querySelector('.layout-preview-warnings');
      if (w>32767 || h>32767 || w*h>64000000) {
        scope.warnings.add('PNG 尺寸过大，请降低分辨率或选择 SVG。');
        dialog.querySelector('button[value="png"]').disabled=true;
      }
      warnings.textContent=[...scope.warnings].join(' ') || '未检测到明显的框重叠或文字越界。请核对轴标题和图中标签。';
      const image=dialog.querySelector('img');
      image.onerror=()=>{warnings.textContent='预览加载失败，请返回检查。';};
      image.src=url;
      const action=dialog.querySelector('button[value="'+(kind==='png'?'png':'svg')+'"]');
      action.classList.add('primary');
      (doc.body||doc.documentElement).appendChild(dialog);
      return new Promise((resolve,reject)=>{
        const finish=()=>{ browser.URL.revokeObjectURL(url); dialog.remove(); previewDialog=null; };
        dialog.addEventListener('close',()=>{finish();resolve(dialog.returnValue);},{once:true});
        try{dialog.showModal();}catch(error){finish();reject(error);}
      });
    }
    async function exportLayout(kind, factor = 2, preview=false, mode=viewMode()) {
      if (exportInProgress) { notify('组图正在导出，请稍候'); return; }
      exportInProgress = true;
      try {
        const layout = currentLayout();
        if (!layout) throw new Error('没有可导出的组图');
        if (drag || marquee) throw new Error('请完成当前编辑后再导出');
        if (!options.download) throw new Error('下载不可用');
        if (gapPreview) throw new Error('请先按 Enter 应用样品间距，或按 Esc 还原');
        const scope = exportContext(layout,mode);
        const svg = await buildSvg(scope);
        scope.check();
        const scale=scope.frame.physical?scope.frame.physical.dpi/96:factor;
        const w=Math.round(scope.frame.width*scale),h=Math.round(scope.frame.height*scale);
        if (preview) {
          kind=await confirmPreview(scope,svg,kind,w,h);
          if (!['png','svg'].includes(kind)) return;
        }
        const filename=safeName(scope.layout.name)+'.'+kind;
        scope.check();
        if (kind === 'svg') { options.download(svg, 'image/svg+xml', filename); return; }
        const browser = doc.defaultView || root, url = browser.URL.createObjectURL(new browser.Blob([svg], {type: 'image/svg+xml'}));
        try {
          const image = new browser.Image();
          await new Promise((resolve, reject) => {
            image.onload = resolve; image.onerror = () => reject(new Error('无法读取组图 SVG')); image.src = url;
          });
          scope.check();
          const canvas = doc.createElement('canvas');
          if (w>32767 || h>32767 || w*h>64000000) throw new Error('PNG 尺寸过大，请降低分辨率或改用 SVG');
          canvas.width=w;canvas.height=h;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('无法创建 PNG 画布，请降低缩放倍率');
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          scope.check();
          if (!blob) throw new Error('无法编码 PNG，请降低缩放倍率');
          const output=scope.frame.physical ? await pngResolution(blob,scope.frame.physical.dpi) : blob;
          scope.check();
          options.download(output, 'image/png', filename);
        } finally { browser.URL.revokeObjectURL(url); }
      } catch (error) {
        notify('组图导出失败：' + (error?.message || String(error)), true);
      } finally { exportInProgress = false; }
    }

    function safeName(name) { return String(name || '组图').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 40); }
    function escapeXML(value) {
      return String(value ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}[ch]));
    }
    function cssEscape(value) { return String(value).replace(/["\\]/g, '\\$&'); }
    function mm(px) { return Math.round(px / 96 * 25.4 * 10) / 10; }
    function px(mmValue) { return Math.round(mmValue / 25.4 * 96); }

    // ------------------------------------------------------- panes / fullscreen
    const TOOLBAR_TABS = ['view', 'align', 'arrange', 'output'];
    function toolbarTab() {
      const saved = state().ui?.layoutToolbarTab;
      return TOOLBAR_TABS.includes(saved) ? saved : 'view';
    }
    function setToolbarTab(tab) {
      if (!TOOLBAR_TABS.includes(tab) || tab === toolbarTab()) return;
      const ui = state().ui || (state().ui = {});
      ui.layoutToolbarTab = tab;
      options.persist?.();
      updateToolbar();
    }
    function panes() {
      const ui = state().ui || (state().ui = {});
      const saved = ui.layoutPanes;
      // The toolbar can no longer be collapsed; keep the saved flag out of the way.
      return {toolbar: false, rail: saved?.rail === true, inspector: saved?.inspector === true};
    }
    function setPane(key, value) {
      const ui = state().ui || (state().ui = {});
      ui.layoutPanes = {...panes(), [key]: !!value};
      applyPaneState();
      options.persist?.();
    }
    function applyPaneState() {
      const p = panes();
      shell?.classList.remove('toolbar-collapsed');
      shell?.classList.toggle('inspector-collapsed', p.inspector);
      shell?.querySelector('.layout-toolbar')?.classList.remove('is-collapsed');
      shell?.querySelector('.layout-inspector-toggle')?.setAttribute('aria-expanded', String(!p.inspector));
      fullscreenHost?.classList.toggle('rail-collapsed', p.rail);
      const railToggle = fullscreenHost?.querySelector('.layout-rail-collapse');
      if (railToggle) {
        railToggle.dataset.collapsed = String(p.rail);
        railToggle.title = p.rail ? '展开群体栏' : '收起群体栏';
        railToggle.setAttribute('aria-label', p.rail ? '展开群体栏' : '收起群体栏');
        railToggle.setAttribute('aria-expanded', String(!p.rail));
      }
      // Outside fullscreen the rail is the app's own right-hand pane and is always
      // visible: the toolbar no longer carries a rail switch.
      doc.querySelector?.('.workbench')?.classList.remove('layout-rail-collapsed');
    }
    function ensureFullscreenHost() {
      if (!fullscreenHost) {
        fullscreenHost = doc.createElement('div');
        fullscreenHost.className = 'layout-fullscreen';
        fullscreenHost.hidden = true;
        fullscreenHost.innerHTML = '<div class="layout-fullscreen-rail" aria-label="群体与统计"></div><div class="layout-fullscreen-main"></div>';
        (doc.body || doc.documentElement).appendChild(fullscreenHost);
      }
      // The collapse button lives in the rail's top-right corner and must survive
      // leaving/re-entering fullscreen.
      const slot = fullscreenHost.querySelector('.layout-fullscreen-rail');
      let toggle = slot.querySelector('.layout-rail-collapse');
      if (!toggle) {
        toggle = doc.createElement('button');
        toggle.type = 'button';
        toggle.className = 'layout-rail-collapse';
        toggle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        slot.prepend(toggle);
      }
      toggle.onclick = () => setPane('rail', !panes().rail);
      return fullscreenHost;
    }
    function enterFullscreen() {
      if (!shell || fullscreenState) return;
      const rail = options.getRail?.() || null;
      const box = ensureFullscreenHost();
      fullscreenState = {parent: shell.parentNode, next: shell.nextSibling,
        rail, railParent: rail?.parentNode || null, railNext: rail?.nextSibling || null};
      const slot = box.querySelector('.layout-fullscreen-rail');
      for (const child of [...slot.children]) if (!child.classList.contains('layout-rail-collapse')) child.remove();
      if (rail) slot.appendChild(rail);
      box.querySelector('.layout-fullscreen-main').appendChild(shell);
      box.hidden = false;
      doc.body?.classList.add('layout-fullscreen-open');
      applyPaneState();
      updateToolbar();
      setTimeout(() => { if (!disposed && fullscreenState) updateCamera(true); }, 0);
    }
    function exitFullscreen() {
      if (!fullscreenState) return;
      const {parent, next, rail, railParent, railNext} = fullscreenState;
      fullscreenState = null;
      if (parent) parent.insertBefore(shell, next && next.parentNode === parent ? next : null);
      if (rail && railParent) railParent.insertBefore(rail, railNext && railNext.parentNode === railParent ? railNext : null);
      // Keep the rail's collapse button in place; only the moved pane leaves.
      if (fullscreenHost) fullscreenHost.hidden = true;
      doc.body?.classList.remove('layout-fullscreen-open');
      applyPaneState();
      updateToolbar();
      setTimeout(() => { if (!disposed && viewport) updateCamera(true); }, 0);
    }
    function toggleFullscreen() { if (fullscreenState) exitFullscreen(); else enterFullscreen(); }

    // ---------------------------------------------------------------- mount
    function setupToolbarKeys(bar) {
      const group = bar.querySelector('.layout-tool-buttons');
      if ('focusGroup' in group) return;
      const controls = () => Array.from(group.querySelectorAll('button')).filter(b=>!b.hidden&&!b.disabled);
      const mark = target => { for (const b of group.querySelectorAll('button')) b.tabIndex = b===target ? 0 : -1; };
      mark(controls()[0]);
      group.addEventListener('focusin', e => { if (controls().includes(e.target)) mark(e.target); });
      group.addEventListener('keydown', e => {
        const buttons=controls(), index=buttons.indexOf(e.target);
        if (index<0 || e.ctrlKey || e.metaKey || e.altKey || !['ArrowRight','ArrowLeft','Home','End'].includes(e.key)) return;
        const rtl = doc.defaultView?.getComputedStyle?.(group)?.direction==='rtl';
        const step = ((e.key==='ArrowRight')!==rtl) ? 1 : -1;
        const next = e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+step+buttons.length)%buttons.length;
        e.preventDefault(); buttons[next].focus();
      });
    }
    function setupSplitter() {
      const pane=shell.querySelector('.layout-inspector-shell');
      const handle=doc.createElement('div');
      handle.className='layout-splitter'; handle.tabIndex=0;
      handle.setAttribute('role','separator');
      handle.setAttribute('aria-orientation','vertical');
      handle.setAttribute('aria-label','组图选项宽度');
      handle.setAttribute('aria-valuemin','270'); handle.setAttribute('aria-valuemax','640');
      handle.title='拖动或左右方向键调整宽度，双击恢复';
      pane.appendChild(handle);
      let origin=null;
      const set=(width, save=false)=>{
        width=limit(Math.round(width)||390,270,640);
        shell.style.setProperty('--layout-panel-width',width+'px');
        handle.setAttribute('aria-valuenow',String(width)); handle.setAttribute('aria-valuetext',width+' 像素');
        if (save) { state().ui.layoutInspectorWidth=width; options.persist?.(); }
      };
      const reset=()=>set(state().ui?.layoutInspectorWidth);
      reset();
      handle.onpointerdown=e=>{
        if (e.button!==0 || origin) return;
        origin={x:e.clientX,w:pane.getBoundingClientRect().width,id:e.pointerId};
        handle.setPointerCapture(e.pointerId); e.preventDefault();
      };
      handle.onpointermove=e=>{ if (e.pointerId===origin?.id) set(origin.w+origin.x-e.clientX); };
      handle.onpointerup=e=>{
        if (e.pointerId!==origin?.id) return;
        set(origin.w+origin.x-e.clientX,true); origin=null;
      };
      handle.onpointercancel=handle.onlostpointercapture=()=>{ if (origin) { origin=null; reset(); } };
      handle.ondblclick=()=>set(390,true);
      handle.onkeydown=e=>{
        const cur=pane.getBoundingClientRect().width, step=e.shiftKey?40:10;
        if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
        e.preventDefault(); set(e.key==='Home'?270:e.key==='End'?640:cur+(e.key==='ArrowLeft'?step:-step),true);
      };
    }

    function mount(target) {
      ensureLayoutForActiveGroup();
      if (host === target && viewport && content) {
        canvasArea.dataset.group = groupId() || '';
        applyPaneState();
        updateToolbar();
        paint();
        return;
      }
      host = target;
      host.replaceChildren();
      shell = doc.createElement('div');
      shell.className = 'layout-editor';
      shell.innerHTML = '<div class="layout-toolbar">'
        + '<div role="toolbar" aria-label="组图工具" focusgroup="toolbar wrap" class="layout-tool-buttons">'
        + '<div class="layout-toolbar-body">'
        + '<div class="layout-toolbar-group"><span class="layout-toolbar-label">显示</span>'
        + '<button type="button" class="layout-mode-template" aria-pressed="true">模板</button>'
        + '<button type="button" class="layout-mode-samples" aria-pressed="false">全部样品</button></div>'
        + '<div class="layout-toolbar-group">'
        + '<button type="button" class="layout-fullscreen-button" aria-pressed="false" title="在浏览器内全屏编辑组图">⛶ 全屏</button>'
        + '<button type="button" class="layout-fit-content">适应内容</button>'
        + '<button type="button" class="layout-reset-view" title="回到内容并保持 100%">重置视图</button>'
        + '<button type="button" class="layout-zoom-reset">100%</button>'
        + '<button type="button" class="layout-pan-tool" aria-pressed="false" title="抓手：点击后拖动平移画布（空格也可临时平移）">抓手</button></div>'
        + '</div></div>'
        + '<select aria-label="画布缩放比例" class="layout-zoom-preset"><option class="layout-zoom-current" value="current" hidden>100%</option>'
        + [25,50,75,100,150,200,400,800].map(x => '<option value="' + x + '">' + x + '%</option>').join('') + '</select>'
        + '<span class="layout-toolbar-status"></span>'
        + '</div>'
        + '<div class="layout-canvas" tabindex="0"><div class="layout-viewport"><div class="layout-stage"><div class="layout-content"></div></div></div><div class="layout-guides"></div><p class="layout-drop-hint">把右侧群体栏里的群体拖到这里</p></div>'
        + '<div class="layout-inspector-shell"><button type="button" class="layout-inspector-toggle" aria-expanded="true" title="展开组图选项" aria-label="展开组图选项"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button><aside class="layout-inspector" aria-label="组图选项"></aside></div>';
      host.appendChild(shell);
      viewport = shell.querySelector('.layout-viewport');
      stage = shell.querySelector('.layout-stage');
      content = shell.querySelector('.layout-content');
      guideLayer = shell.querySelector('.layout-guides');
      dropIndicator = shell.querySelector('.layout-drop-hint');
      setupSplitter();
      const toolbar = shell.querySelector('.layout-toolbar');
      setupToolbarKeys(toolbar);
      const picker = shell.querySelector('.layout-zoom-preset');
      picker.onchange = () => {
        if (picker.value!=='current') zoomAt(Number(picker.value)/100/zoom);
        syncZoomDisplay();
      };
      const layoutTabs = [...toolbar.querySelectorAll('.layout-tab-button')];
      layoutTabs.forEach((tab, index) => {
        tab.onclick = () => setToolbarTab(tab.dataset.layoutTab);
        tab.onkeydown = event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? layoutTabs.length - 1
            : (index + (event.key === 'ArrowRight' ? 1 : -1) + layoutTabs.length) % layoutTabs.length;
          setToolbarTab(layoutTabs[next].dataset.layoutTab);
          layoutTabs[next].focus();
        };
      });
      toolbar.querySelector('.layout-mode-template').onclick = () => setViewMode('template');
      toolbar.querySelector('.layout-mode-samples').onclick = async () => {
        const layout = currentLayout();
        if (!layout) return;
        // Switching to 全部样品 applies the current template look to every
        // sample on demand; existing blocks keep their positions.
        await applyToGroup(layout);
        setViewMode('samples');
      };
      toolbar.querySelector('.layout-fit-content').onclick = () => fitToWorkspace('content');
      toolbar.querySelector('.layout-reset-view').onclick = () => resetView();
      toolbar.querySelector('.layout-zoom-reset').onclick = () => {
        zoomAt(1 / zoom);
      };
      const panButton = toolbar.querySelector('.layout-pan-tool');
      if (panButton) panButton.onclick = () => setPanTool(!panTool);
      toolbar.querySelector('.layout-fullscreen-button').onclick = () => toggleFullscreen();
      wireLayoutActions(toolbar);
      shell.querySelector('.layout-inspector-toggle').onclick = () => setPane('inspector', false);
      applyPaneState();
      canvasArea = shell.querySelector('.layout-canvas');
      canvasArea.dataset.group = groupId() || '';
      canvasArea.addEventListener('pointerenter', () => { insideCanvas = true; });
      canvasArea.addEventListener('pointerleave', () => { if (!pan && !drag && !marquee) insideCanvas = false; });
      canvasArea.addEventListener('dblclick', beginInlineEdit);
      canvasArea.addEventListener('pointerdown', event => {
        pointerDownTarget = event.target;
        insideCanvas = true;
        canvasArea.focus({preventScroll: true});
        beginDrag(event);
        if (drag || marquee) try { canvasArea.setPointerCapture(event.pointerId); } catch { /* Pointer already ended. */ }
      });
      canvasArea.addEventListener('pointermove', movePointer);
      canvasArea.addEventListener('pointerup', endPointer);
      canvasArea.addEventListener('pointercancel', cancelPointer);
      canvasArea.addEventListener('lostpointercapture', cancelPointer);
      const endDropHighlight = () => setDropActive(false);
      doc.addEventListener('dragend', endDropHighlight, true);
      doc.addEventListener('dragover', onDragOver, true);
      shell.addEventListener('drop', onDrop, true);
      canvasArea.addEventListener('keydown', onKey);
      canvasArea.addEventListener('keyup', releaseSpace);
      canvasArea.addEventListener('blur', handleWindowBlur);
      doc.addEventListener('keydown', handleGlobalKeyDown, true);
      doc.addEventListener('keyup', releaseSpace, true);
      doc.defaultView?.addEventListener?.('blur', handleWindowBlur);
      doc.addEventListener('scroll', scheduleSamplePaint, {capture:true, passive:true});
      cleanupDocument = () => {
        doc.removeEventListener('scroll', scheduleSamplePaint, true);
        doc.removeEventListener('keydown', handleGlobalKeyDown, true);
        doc.removeEventListener('keyup', releaseSpace, true);
        doc.removeEventListener?.('dragover', onDragOver, true);
      doc.removeEventListener?.('dragend', endDropHighlight, true);
      doc.defaultView?.removeEventListener?.('blur', handleWindowBlur);
      };
      viewport.addEventListener('wheel', onWheel, {passive: false});
      const Resize = doc.defaultView?.ResizeObserver || root.ResizeObserver;
      resizeObserver = typeof Resize === 'function' ? new Resize(() => {
        if (!disposed && !drag && !pan && !marquee) updateCamera();
      }) : null;
      resizeObserver?.observe?.(viewport);
      paint();
      ensureTemplateSampleName();
    }

    function unmount() {
      gapPreview = null;
      if (previewDialog?.open) previewDialog.close();
      dropSamplePaints();
      exitFullscreen();
      cleanupDocument?.();
      cleanupDocument = null;
      resizeObserver?.disconnect?.();
      resizeObserver = null;
      host?.replaceChildren?.();
      doc.querySelector?.('.workbench')?.classList.remove('layout-rail-collapsed');
      host?.classList.remove('layout-space-down');
      viewport?.classList.remove('is-pan-tool', 'is-panning', 'is-space-down');
      host = null; viewport = null; stage = null; content = null; shell = null;
      insideCanvas = false; spaceDown = false; panTool = false; pan = null; marquee = null;
      selection.clear(); drag = null;
    }

    // Undo/redo replaces the whole state, but the editor keeps the camera it
    // had, which may still frame the previous content (e.g. a text that briefly
    // inflated the bounds). In an auto-fit mode, refit to the restored content
    // so what the user sees again is the layout they had arranged. A manual
    // zoom/pan is left untouched.
    function resyncView() {
      if (!content) return;
      if (cameraMode === 'cover' || cameraMode === 'content') updateCamera(true);
      paint();
    }

    return {
      mount, unmount, refresh: paint, resyncView, previewExport,
      destroy() { disposed = true; unmount(); },
      addPopulation(payload, point) {
        const layout = currentLayout();
        if (!layout) return null;
        const before = options.snapshot();
        const added = model.addItem(layout, 'figure', {...point, plot: payload.plot || payload});
        let next = added.layout;
        if (!next.items.some(item => item.kind === 'sample')) next = model.addItem(next, 'sample', sampleNameBox(added.item)).layout;
        writeLayout(next, '添加群体图', before);
        selection = new Set([added.item.id]); paint();
        return added.item.id;
      }
    };
  }

  const api = {create, pngResolution, MIME_POPULATION: 'application/x-facs-population', MIME_STAT: 'application/x-facs-stat',
    parseSafe: value => { try { return JSON.parse(value); } catch (_) { return null; } }};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FacsLayoutEditor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
