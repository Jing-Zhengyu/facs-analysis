/* Viewport budget for the WHOLE single/dual/quad board. No plot rendering here.
 * Browser: FacsBoardLayout; CommonJS: require('./board-layout.js').
 * create({board, anchor?, measureTop?, footer?, observe?: Element[],
 *         getLayout?: () => string, bottomMargin?: number}) // default margin 16
 *   -> {schedule, refresh, getHeight, destroy}.
 * measureTop() returns document-coordinate CSS px. Otherwise anchor || board
 * uses rect.top + scrollY, so scrolling the page cannot grow/shrink the board.
 * An anchor must mark the board top, independent of the board's own height.
 * footer is the plot footnote, NOT the page footer below the results drawer.
 * observe supplies header/banner/breadcrumb/scope/toolbar/UMAP-options elements,
 * including currently hidden elements. The controller observes these plus the
 * board, its parent, anchor and footer. Main calls schedule() on layout changes.
 * height = max(0, floor(viewportHeight - documentTop - footerOuterHeight
 *                        - boardMarginBottom - bottomMargin)).
 * rect.top already includes board margin-top; do not subtract that margin twice.
 * visualViewport.height wins, then innerHeight/documentElement.clientHeight.
 * Visual viewport offsets/scroll positions never enter the budget.
 * schedule() coalesces to one RAF, with an 80 ms maximum-wait timer fallback.
 * refresh() cancels pending work and measures synchronously; getHeight() is the
 * last applied number or null. Unsupported/hidden/detached layouts do not write.
 * Only --plot-board-height is written, and only if its current value differs.
 * <=480px CSS stacks readable cards and deliberately relaxes total-height fit.
 */
(function (root) {
  'use strict';
  const property = '--plot-board-height';
  const layouts = new Set(['single', 'dual', 'quad']);
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  function create(options = {}) {
    const board = options.board;
    if (!board || typeof board.getBoundingClientRect !== 'function' || !board.style) {
      throw new TypeError('FacsBoardLayout.create requires a board element');
    }
    if (options.measureTop != null && typeof options.measureTop !== 'function') {
      throw new TypeError('FacsBoardLayout measureTop must be a function');
    }
    if (options.getLayout != null && typeof options.getLayout !== 'function') {
      throw new TypeError('FacsBoardLayout getLayout must be a function');
    }
    const doc = board.ownerDocument;
    const view = doc?.defaultView || root.window || root;
    const anchor = options.anchor || board;
    const footer = options.footer;
    const bottomMargin = finite(options.bottomMargin) ? Math.max(0, options.bottomMargin) : 16;
    const styleOf = element => view.getComputedStyle?.(element) || {};
    const pixels = value => { const number = parseFloat(value); return Number.isFinite(number) ? number : 0; };
    let destroyed = false, pending = false, frame = null, timer = null, height = null;
    let observer = null, mutations = null;
    function cancel() {
      pending = false;
      if (frame !== null) view.cancelAnimationFrame?.(frame);
      if (timer !== null) view.clearTimeout(timer);
      frame = timer = null;
    }
    function hidden(element) {
      return element.hidden || element.isConnected === false || styleOf(element).display === 'none';
    }
    function measure() {
      if (destroyed || hidden(board)) return height;
      const layout = options.getLayout ? options.getLayout() :
        board.dataset?.boardLayout || board.getAttribute?.('data-board-layout');
      if (!layouts.has(layout)) return height;
      const visualHeight = view.visualViewport?.height;
      const viewportHeight = [visualHeight, view.innerHeight, doc?.documentElement?.clientHeight]
        .find(value => finite(value) && value > 0);
      const scrollY = finite(view.scrollY) ? view.scrollY : finite(view.pageYOffset) ? view.pageYOffset : 0;
      const top = options.measureTop ? options.measureTop() : anchor.getBoundingClientRect().top + scrollY;
      if (!finite(top) || !finite(viewportHeight)) return height;
      let footerHeight = 0;
      if (footer && !hidden(footer)) {
        const rect = footer.getBoundingClientRect(), style = styleOf(footer);
        footerHeight = Math.max(0, finite(rect.height) ? rect.height : rect.bottom - rect.top) +
          pixels(style.marginTop) + pixels(style.marginBottom);
      }
      if (!finite(footerHeight)) return height;
      const next = Math.max(0, Math.floor(viewportHeight - top - footerHeight -
        pixels(styleOf(board).marginBottom) - bottomMargin));
      const value = next + 'px';
      // Comparing the actual property also repairs an external style reset.
      if (board.style.getPropertyValue(property).trim() !== value) board.style.setProperty(property, value);
      height = next;
      return height;
    }
    function flush() {
      if (!pending || destroyed) return;
      cancel();
      measure();
    }
    function schedule() {
      if (destroyed || pending) return;
      pending = true;
      timer = view.setTimeout(flush, 80);
      if (typeof view.requestAnimationFrame === 'function') frame = view.requestAnimationFrame(flush);
    }
    function refresh() {
      cancel();
      return measure();
    }
    const targets = new Set([board, board.parentElement, anchor, footer, ...(options.observe || [])]);
    if (typeof view.ResizeObserver === 'function') {
      observer = new view.ResizeObserver(schedule);
      for (const element of targets) if (element?.getBoundingClientRect) observer.observe(element);
    }
    // Layout attributes may change without changing the current board box.
    // Observe only attributes; the controller never observes its own style writes.
    if (typeof view.MutationObserver === 'function') {
      mutations = new view.MutationObserver(schedule);
      mutations.observe(board, {attributes: true, attributeFilter: ['data-board-layout', 'hidden']});
    }
    view.addEventListener?.('resize', schedule);
    view.visualViewport?.addEventListener('resize', schedule);
    schedule();
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      cancel();
      observer?.disconnect();
      mutations?.disconnect();
      view.removeEventListener?.('resize', schedule);
      view.visualViewport?.removeEventListener('resize', schedule);
    }
    return {schedule, refresh, getHeight: () => height, destroy};
  }
  const api = Object.freeze({create});
  root.FacsBoardLayout = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis === 'object' ? globalThis : this);
