/* Tree viewport camera. Layout dimensions stay in unscaled CSS pixels;
 * offsets/anchors are viewport CSS pixels. No gate or plot state is touched.
 * Browser: FacsTreeCamera; CommonJS: require('./tree-camera.js'). */
(function (root) {
  'use strict';
  const MIN_SCALE = .1, MAX_SCALE = 2.5;
  function finite(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Tree camera: ' + label + ' must be finite');
    return value;
  }
  function dimension(value, label, positive = false) {
    finite(value, label);
    if (positive ? value <= 0 : value < 0) throw new Error('Tree camera: ' + label + ' must be ' + (positive ? 'positive' : 'nonnegative'));
    return value;
  }
  function clampScale(value) { return Math.max(MIN_SCALE, Math.min(MAX_SCALE, finite(value, 'scale'))); }
  function clampOffset(value, extent, viewport) { return Math.max(0, Math.min(value, Math.max(0, extent - viewport))); }
  function clampViewport({scrollLeft, scrollTop, contentWidth, contentHeight, viewportWidth, viewportHeight, scale}) {
    dimension(scale, 'scale', true); dimension(contentWidth, 'contentWidth'); dimension(contentHeight, 'contentHeight');
    dimension(viewportWidth, 'viewportWidth'); dimension(viewportHeight, 'viewportHeight');
    return {scrollLeft:clampOffset(finite(scrollLeft, 'scrollLeft'), contentWidth * scale, viewportWidth),
      scrollTop:clampOffset(finite(scrollTop, 'scrollTop'), contentHeight * scale, viewportHeight)};
  }
  function zoomAt({scale, nextScale, scrollLeft, scrollTop, anchorX, anchorY,
    contentWidth, contentHeight, viewportWidth, viewportHeight}) {
    dimension(scale, 'scale', true); dimension(nextScale, 'nextScale', true);
    finite(scrollLeft, 'scrollLeft'); finite(scrollTop, 'scrollTop'); finite(anchorX, 'anchorX'); finite(anchorY, 'anchorY');
    const next = clampScale(nextScale);
    return clampViewport({scrollLeft:(scrollLeft + anchorX) / scale * next - anchorX,
      scrollTop:(scrollTop + anchorY) / scale * next - anchorY,
      contentWidth, contentHeight, viewportWidth, viewportHeight, scale:next});
  }
  function fitScale(tree, viewportWidth, viewportHeight, {min = MIN_SCALE, max = 1, gutter = 24} = {}) {
    dimension(tree.width, 'layout width', true); dimension(tree.height, 'layout height', true);
    dimension(viewportWidth, 'viewportWidth'); dimension(viewportHeight, 'viewportHeight'); dimension(gutter, 'gutter');
    dimension(min, 'min', true); dimension(max, 'max', true);
    min = clampScale(min); max = clampScale(max);
    if (max < min) throw new Error('Tree camera: max must be at least the readable min (' + min + ')');
    return Math.max(min, Math.min(max, (viewportWidth - 2 * gutter) / tree.width, (viewportHeight - 2 * gutter) / tree.height));
  }
  function focusViewport(tree, nodeId, viewportWidth, viewportHeight, scale) {
    dimension(tree.width, 'layout width', true); dimension(tree.height, 'layout height', true);
    dimension(viewportWidth, 'viewportWidth'); dimension(viewportHeight, 'viewportHeight'); dimension(scale, 'scale', true);
    const node = tree.nodes.find(item => item.id === nodeId);
    if (!node) throw new Error('Tree camera: unknown or hidden node: ' + nodeId);
    return clampViewport({scrollLeft:(node.x + node.width / 2) * scale - viewportWidth / 2,
      scrollTop:(node.y + node.height / 2) * scale - viewportHeight / 2,
      contentWidth:tree.width, contentHeight:tree.height, viewportWidth, viewportHeight, scale});
  }
  function normalizeWheelDelta(event, viewportHeight) {
    const raw = Number(event.deltaY || event.deltaX || 0);
    if (!Number.isFinite(raw)) return 0;
    return raw * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(1, viewportHeight || 1) : 1);
  }
  function mount({viewport, stage, content, layout, initial = {}, centerX = false, centerY = false, wheelZoom = true, onChange = () => {}, isCurrent = () => true}) {
    if (!viewport || !stage || !content) throw new Error('Tree camera: viewport, stage and content are required');
    dimension(layout.width, 'layout width', true); dimension(layout.height, 'layout height', true);
    let disposed = false, scale = clampScale(initial.scale ?? fitScale(layout, viewport.clientWidth, viewport.clientHeight));
    let width = viewport.clientWidth, height = viewport.clientHeight;
    const current = () => !disposed && isCurrent();
    const bounds = () => ({contentWidth:layout.width, contentHeight:layout.height,
      viewportWidth:viewport.clientWidth, viewportHeight:viewport.clientHeight, scale});
    function snapshot() {
      const p = clampViewport({...bounds(), scrollLeft:viewport.scrollLeft, scrollTop:viewport.scrollTop});
      return {scale, left:p.scrollLeft, top:p.scrollTop};
    }
    function paint() {
      stage.style.transform = `scale(${scale})`;
      content.style.width = Math.ceil(layout.width * scale) + 'px';
      content.style.height = Math.ceil(layout.height * scale) + 'px';
      // A top-down tree grows sideways; center it while it still fits so a
      // narrow tree does not sit on the left edge. Wider content keeps 0 and
      // remains fully scrollable.
      const slack = centerX ? Math.max(0, viewport.clientWidth - layout.width * scale) : 0;
      stage.style.left = (slack ? Math.round(slack / 2) : 0) + 'px';
      const slackY = centerY ? Math.max(0, viewport.clientHeight - layout.height * scale) : 0;
      stage.style.top = (slackY ? Math.round(slackY / 2) : 0) + 'px';
    }
    function scrollTo(left, top) {
      if (!current()) return snapshot();
      const p = clampViewport({...bounds(), scrollLeft:left, scrollTop:top});
      viewport.scrollLeft = p.scrollLeft; viewport.scrollTop = p.scrollTop;
      const next = snapshot(); onChange(next); return next;
    }
    function setScale(next, anchorX = viewport.clientWidth / 2, anchorY = viewport.clientHeight / 2) {
      if (!current()) return snapshot();
      next = clampScale(next);
      const p = zoomAt({...bounds(), nextScale:next, scrollLeft:viewport.scrollLeft,
        scrollTop:viewport.scrollTop, anchorX, anchorY});
      scale = next; paint(); return scrollTo(p.scrollLeft, p.scrollTop);
    }
    function panBy(dx, dy) { return scrollTo(viewport.scrollLeft + dx, viewport.scrollTop + dy); }
    function fit(options) {
      if (!current()) return snapshot();
      scale = fitScale(layout, viewport.clientWidth, viewport.clientHeight, options); paint();
      return scrollTo((layout.width * scale - viewport.clientWidth) / 2, (layout.height * scale - viewport.clientHeight) / 2);
    }
    function focus(nodeId, {minScale = MIN_SCALE} = {}) {
      if (!current()) return snapshot();
      const next = Math.max(scale, clampScale(minScale));
      const p = focusViewport(layout, nodeId, viewport.clientWidth, viewport.clientHeight, next);
      scale = next; paint(); return scrollTo(p.scrollLeft, p.scrollTop);
    }
    function resize() {
      if (!current()) return snapshot();
      const nextWidth = viewport.clientWidth, nextHeight = viewport.clientHeight;
      if (nextWidth === width && nextHeight === height) return snapshot();
      const left = viewport.scrollLeft + (width - nextWidth) / 2, top = viewport.scrollTop + (height - nextHeight) / 2;
      width = nextWidth; height = nextHeight; paint(); return scrollTo(left, top);
    }
    function wheel(event) {
      if (!current() || !wheelZoom) return;
      const delta = normalizeWheelDelta(event, viewport.clientHeight);
      if (!delta) return;
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const x = Math.max(0, Math.min(viewport.clientWidth, event.clientX - rect.left - (viewport.clientLeft || 0)));
      const y = Math.max(0, Math.min(viewport.clientHeight, event.clientY - rect.top - (viewport.clientTop || 0)));
      setScale(scale * Math.exp(Math.max(-64, Math.min(64, -delta * .002))), x, y);
    }
    function scroll() { if (current()) scrollTo(viewport.scrollLeft, viewport.scrollTop); }
    viewport.addEventListener('wheel', wheel, {passive:false});
    viewport.addEventListener('scroll', scroll);
    const view = viewport.ownerDocument?.defaultView || root;
    const Resize = view.ResizeObserver || root.ResizeObserver;
    const observer = typeof Resize === 'function' ? new Resize(resize) : null;
    observer?.observe?.(viewport); view.addEventListener?.('resize', resize);
    function destroy() {
      if (disposed) return;
      disposed = true; observer?.disconnect?.(); view.removeEventListener?.('resize', resize);
      viewport.removeEventListener('wheel', wheel); viewport.removeEventListener('scroll', scroll);
    }
    paint(); scrollTo(initial.left || 0, initial.top || 0);
    return {snapshot, setScale, scrollTo, panBy, fit, focus, resize, destroy};
  }
  const api = {MIN_SCALE, MAX_SCALE, clampScale, clampViewport, zoomAt, fitScale, focusViewport, normalizeWheelDelta, mount};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FacsTreeCamera = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
