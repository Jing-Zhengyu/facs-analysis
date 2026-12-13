/* Shared native modal ergonomics; no replacement focus trap or canvas sizing.
 * FacsDialogs.enhance(dialog, {onDismiss?, header?, minWidth?, minHeight?})
 *   -> stable {reset(), fitContent({force?, minWidth?}?), dispose()}.
 * fitContent returns whether geometry changed; keeps the current width and fits
 * natural content height within viewport/minimums. User moves/resizes are kept
 * unless force is true. Closed, disposed or actively manipulated dialogs skip.
 * Re-enhance updates options/owner callback.
 * header: element or scoped selector; default existing header/title. Bare
 * headings are wrapped (never cloned); existing header controls keep their nodes
 * in a normal-flow action group. onDismiss(event) owns close/cancel; programmatic close does
 * not invoke it. Native cancel is intercepted only when an owner is supplied.
 * Keyboard on the focusable header: Alt+arrows move, Alt+Shift+arrows resize,
 * Alt+Home reset. On resize buttons: arrows resize their edge, Home resets.
 * Ctrl/Meta, composition, editable/selectable text and controls are untouched.
 * CSS: .facs-dialog, .facs-dialog-titlebar.facs-dialog-header (focus/drag row),
 * .facs-dialog-actions (original controls + reset), .facs-dialog-reset,
 * .facs-dialog-resize-handle[data-direction=n/ne/e/se/s/sw/w/nw]. Titlebar CSS
 * reaches the dialog top via margins/padding; actions/reset use normal flex flow,
 * headings shrink/wrap and actions can wrap on narrow screens. Real outer edges
 * resize before content handling; inner title/padding drags. Handles retain keys
 * independently of pointer hit testing and should not overlay inner controls.
 * [data-dialog-edge] and --facs-dialog-edge-cursor let CSS propagate the real
 * border cursor to controls/title descendants. Resize buttons remain keyboard
 * targets, pinned to the visible client border on scroll (pointer-events:none).
 * .is-dialog-positioned/.is-dialog-dragging/.is-dialog-resizing.
 * Owners call dispose on teardown; close releases document/window listeners and
 * pointer capture, and a shared MutationObserver also disposes removed dialogs.
 */
(function (root) {
  'use strict';
  const instances = new WeakMap(), documents = new WeakMap();
  const geometryProperties = ['position', 'inset', 'left', 'top', 'right', 'bottom', 'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'box-sizing', 'transform'];
  const directions = {n: '上边', ne: '右上角', e: '右边', se: '右下角', s: '下边', sw: '左下角', w: '左边', nw: '左上角'};
  const headerHelp = 'Alt 加方向键移动；Alt 加 Shift 加方向键调整大小；Alt 加 Home 重置位置和大小。';
  const controls = 'a,button,input,select,textarea,option,label,summary,[contenteditable],[role="button"],[role="link"],[role="textbox"],[role="slider"],[role="combobox"],[data-dialog-no-drag],[data-dialog-selectable],.selectable';
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const number = (value, fallback) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
  const primary = event => event.button === 0 && event.isPrimary !== false &&
    (event.type !== 'pointerdown' || event.buttons === undefined || event.buttons === 1);
  const modified = event => event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
  const later = fn => Promise.resolve().then(fn);
  function saveStyle(style) {
    return geometryProperties.map(key => [key, style.getPropertyValue?.(key) || '', style.getPropertyPriority?.(key) || '']);
  }
  function restoreStyle(style, values) {
    for (const [key, value, priority] of values) {
      if (value) style.setProperty(key, value, priority);
      else style.removeProperty(key);
    }
  }
  function documentState(doc, win) {
    let state = documents.get(doc);
    if (state) return state;
    state = {items: new Set(), order: [], observer: null};
    const Observer = win.MutationObserver || root.MutationObserver;
    if (typeof Observer === 'function') {
      state.observer = new Observer(() => { for (const item of [...state.items]) item.sync(); });
      state.observer.observe(doc.documentElement || doc, {subtree: true, childList: true, attributes: true, attributeFilter: ['open']});
    }
    documents.set(doc, state);
    return state;
  }
  function enhance(dialog, options = {}) {
    if (!dialog || String(dialog.tagName).toLowerCase() !== 'dialog') throw new TypeError('FacsDialogs.enhance needs a native dialog');
    const existing = instances.get(dialog);
    if (existing) { existing.update(options); return existing.api; }
    const doc = dialog.ownerDocument || root.document, win = doc.defaultView || root;
    const state = documentState(doc, win), initialStyle = saveStyle(dialog.style);
    const originalClosedBy = dialog.getAttribute('closedby'), hadClass = dialog.classList.contains('facs-dialog');
    const nativeDismiss = !!(win.HTMLDialogElement?.prototype && 'closedBy' in win.HTMLDialogElement.prototype);
    let config = {...options}, disposed = false, seenConnected = !!dialog.isConnected, opened = false, dismissing = false;
    let header = null, headerSaved = null, resetButton = null, gesture = null, backdrop = null, multiple = false, cssMinimums = null, hoverCursor = null;
    let userGeometry = false, fittingContent = false;
    const pressed = new Set(), handles = [], permanent = [], session = [];
    function listen(bag, node, type, fn, settings) {
      if (!node?.addEventListener) return;
      node.addEventListener(type, fn, settings);
      bag.push(() => node.removeEventListener(type, fn, settings));
    }
    function forget(bag) { for (const remove of bag.splice(0)) remove(); }
    function modal(node) {
      if (!node?.open || node.isConnected === false) return false;
      try { return node.matches(':modal'); } catch (_) { return true; }
    }
    function top() {
      if (!modal(dialog)) return false;
      const all = Array.from(doc.querySelectorAll('dialog')).filter(modal);
      // Native focus identifies the top modal even when it is not enhanced.
      const focused = all.filter(node => node.contains(doc.activeElement));
      if (focused.length) return focused[focused.length - 1] === dialog;
      const ordered = state.order.filter(node => all.includes(node));
      return (ordered[ordered.length - 1] || all[all.length - 1]) === dialog;
    }
    function viewport() {
      const visual = win.visualViewport;
      const width = number(visual?.width, number(win.innerWidth, number(doc.documentElement?.clientWidth, 1024)));
      const height = number(visual?.height, number(win.innerHeight, number(doc.documentElement?.clientHeight, 768)));
      const x = Number(visual?.offsetLeft) || 0, y = Number(visual?.offsetTop) || 0;
      const pad = Math.min(8, width / 4, height / 4);
      return {left: x + pad, top: y + pad, right: x + width - pad, bottom: y + height - pad};
    }
    function limits() {
      const bounds = viewport();
      let css; try { css = win.getComputedStyle?.(dialog); } catch (_) {}
      if (!dialog.classList.contains('is-dialog-positioned')) cssMinimums = {width: parseFloat(css?.minWidth) || 0, height: parseFloat(css?.minHeight) || 0};
      const maxWidth = bounds.right - bounds.left, maxHeight = bounds.bottom - bounds.top;
      return {...bounds, maxWidth, maxHeight,
        minWidth: Math.min(maxWidth, Math.max(number(config.minWidth, 280), cssMinimums?.width || 0)),
        minHeight: Math.min(maxHeight, Math.max(number(config.minHeight, 160), cssMinimums?.height || 0))};
    }
    function fitted(rect, bounds = limits()) {
      const width = clamp(number(rect.width, bounds.minWidth), bounds.minWidth, bounds.maxWidth);
      const height = clamp(number(rect.height, bounds.minHeight), bounds.minHeight, bounds.maxHeight);
      return {left: clamp(Number(rect.left) || 0, bounds.left, bounds.right - width),
        top: clamp(Number(rect.top) || 0, bounds.top, bounds.bottom - height), width, height};
    }
    function positionHandles() {
      if (!dialog.open || fittingContent) return;
      const rect = dialog.getBoundingClientRect();
      let css; try { css = win.getComputedStyle?.(dialog); } catch (_) {}
      const px = key => parseFloat(css?.[key]) || 0;
      // clientWidth/clientHeight are rounded integers in browsers; keep the
      // handles one CSS pixel inside the scrollport so their edge cannot create
      // a transient scrollbar at fractional dialog sizes.
      const width = Math.max(0, number(dialog.clientWidth, rect.width - px('borderLeftWidth') - px('borderRightWidth')) - 1);
      const height = Math.max(0, number(dialog.clientHeight, rect.height - px('borderTopWidth') - px('borderBottomWidth')) - 1);
      const x = Number(dialog.scrollLeft) || 0, y = Number(dialog.scrollTop) || 0;
      // Absolute children otherwise scroll into the content. Physical insets also
      // override the logical CSS insets in RTL. Keep focus rings wholly inside
      // the visible client box, away from native scrollbar tracks and clipping.
      for (const handle of handles) {
        const direction = handle.dataset.direction, corner = direction.length === 2;
        const w = corner ? Math.min(13, width) : /[ew]/.test(direction) ? Math.min(7, width) : Math.max(1, width - 26);
        const h = corner ? Math.min(13, height) : /[ns]/.test(direction) ? Math.min(7, height) : Math.max(1, height - 26);
        const left = x + (direction.includes('w') ? 0 : direction.includes('e') ? width - w : (width - w) / 2);
        const top = y + (direction.includes('n') ? 0 : direction.includes('s') ? height - h : (height - h) / 2);
        for (const [key, value] of Object.entries({inset: 'auto', left: left + 'px', top: top + 'px', width: w + 'px', height: h + 'px'})) {
          if (handle.style[key] !== value) handle.style[key] = value;
        }
      }
    }
    function apply(rect) {
      const style = dialog.style;
      for (const [key, value] of Object.entries({position: 'fixed', inset: 'auto', left: rect.left + 'px', top: rect.top + 'px',
        right: 'auto', bottom: 'auto', margin: '0', width: rect.width + 'px', height: rect.height + 'px',
        minWidth: '0', minHeight: '0', maxWidth: 'none', maxHeight: 'none', boxSizing: 'border-box', transform: 'none'})) style[key] = value;
      dialog.classList.add('is-dialog-positioned');
      positionHandles();
    }
    function fitContent(options = {}) {
      if (disposed || !dialog.open || gesture || fittingContent || (userGeometry && !options.force)) return false;
      const bounds = limits();
      if (options.minWidth !== undefined) bounds.minWidth = Math.min(bounds.maxWidth, Math.max(bounds.minWidth, number(options.minWidth, bounds.minWidth)));
      const current = dialog.getBoundingClientRect(), rect = fitted(current, bounds);
      const saved = saveStyle(dialog.style), positioned = dialog.classList.contains('is-dialog-positioned');
      const scroll = {left: dialog.scrollLeft, top: dialog.scrollTop};
      const displays = handles.map(handle => [handle, handle.style.getPropertyValue('display'), handle.style.getPropertyPriority('display')]);
      let height;
      fittingContent = true;
      try {
        // Scroll-pinned absolute handles must not inflate natural scrollHeight.
        for (const [handle] of displays) handle.style.setProperty('display', 'none', 'important');
        apply(rect);
        dialog.style.height = 'auto';
        dialog.style.minHeight = '0'; dialog.style.maxHeight = 'none';
        let css; try { css = win.getComputedStyle?.(dialog); } catch (_) {}
        const border = (parseFloat(css?.borderTopWidth) || 0) + (parseFloat(css?.borderBottomWidth) || 0);
        const scrollbar = Math.max(0, (dialog.offsetHeight || 0) - (dialog.clientHeight || 0) - border);
        height = Math.max(dialog.getBoundingClientRect().height, (Number(dialog.scrollHeight) || 0) + border + scrollbar);
      } finally {
        restoreStyle(dialog.style, saved);
        if (!positioned) dialog.classList.remove('is-dialog-positioned');
        for (const [handle, value, priority] of displays) {
          if (value) handle.style.setProperty('display', value, priority); else handle.style.removeProperty('display');
        }
        dialog.scrollLeft = scroll.left; dialog.scrollTop = scroll.top;
        fittingContent = false;
      }
      const next = fitted({...rect, height}, bounds);
      const changed = ['left', 'top', 'width', 'height'].some(key => Math.abs(next[key] - current[key]) > .5);
      if (changed) { clearHover(); apply(next); }
      dialog.scrollLeft = scroll.left;
      // Old scroll-pinned handles can retain an obsolete scroll extent after a
      // shrink. Clamp against measured content, then reposition at the new edge.
      dialog.scrollTop = clamp(Number(scroll.top) || 0, 0, Math.max(0, height - next.height));
      positionHandles();
      userGeometry = false;
      return changed;
    }
    function fit() {
      if (!dialog.open) return;
      const rect = dialog.getBoundingClientRect(), next = fitted(rect);
      if (dialog.classList.contains('is-dialog-positioned') || ['left', 'top', 'width', 'height'].some(key => Math.abs(next[key] - rect[key]) > .5)) apply(next);
      else positionHandles();
    }
    function resized(start, dx, dy, direction) {
      const b = limits(), rect = fitted(start, b), right = rect.left + rect.width, bottom = rect.top + rect.height;
      if (direction.includes('e')) rect.width = clamp(rect.width + dx, b.minWidth, b.right - rect.left);
      if (direction.includes('s')) rect.height = clamp(rect.height + dy, b.minHeight, b.bottom - rect.top);
      if (direction.includes('w')) { rect.left = clamp(rect.left + dx, b.left, right - b.minWidth); rect.width = right - rect.left; }
      if (direction.includes('n')) { rect.top = clamp(rect.top + dy, b.top, bottom - b.minHeight); rect.height = bottom - rect.top; }
      return rect;
    }
    function endGesture() {
      const old = gesture; gesture = null;
      dialog.classList.remove('is-dialog-dragging', 'is-dialog-resizing');
      if (old) { try { if (dialog.hasPointerCapture?.(old.id)) dialog.releasePointerCapture(old.id); } catch (_) {} }
    }
    function reset() {
      if (disposed) return;
      clearHover(); endGesture(); backdrop = null; userGeometry = false;
      restoreStyle(dialog.style, initialStyle); dialog.classList.remove('is-dialog-positioned');
      fit();
    }
    function invokeOwner(event) {
      if (dismissing || !top()) return;
      if (typeof config.onDismiss !== 'function') return false;
      event.preventDefault?.();
      dismissing = true;
      try { config.onDismiss(event); } finally { dismissing = false; }
      return true;
    }
    function dismiss(event) {
      if (invokeOwner(event) !== false) return;
      // Keep owner native cancel listeners meaningful on browsers without closedBy.
      if (typeof dialog.requestClose === 'function') dialog.requestClose();
      else {
        const EventType = win.Event || root.Event;
        const cancel = new EventType('cancel', {cancelable: true});
        if (dialog.dispatchEvent(cancel)) dialog.close();
      }
    }
    function outside(event) {
      if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return false;
      const rect = dialog.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    }
    function onScrollbar(event, r = dialog.getBoundingClientRect()) {
      const ow = dialog.offsetWidth, oh = dialog.offsetHeight;
      if (!(ow > 0 && oh > 0) || !Number.isFinite(dialog.clientWidth) || !Number.isFinite(dialog.clientHeight)) return false;
      let css; try { css = win.getComputedStyle?.(dialog); } catch (_) {}
      const sx = r.width / ow, sy = r.height / oh;
      const left = r.left + (parseFloat(css?.borderLeftWidth) || 0) * sx;
      const right = r.right - (parseFloat(css?.borderRightWidth) || 0) * sx;
      const top = r.top + (parseFloat(css?.borderTopWidth) || 0) * sy;
      const bottom = r.bottom - (parseFloat(css?.borderBottomWidth) || 0) * sy;
      const clientLeft = r.left + (dialog.clientLeft || 0) * sx, clientTop = r.top + (dialog.clientTop || 0) * sy;
      const clientRight = clientLeft + dialog.clientWidth * sx, clientBottom = clientTop + dialog.clientHeight * sy;
      const x = event.clientX, y = event.clientY;
      // Keep native scrollbar tracks (including RTL's left track) interactive;
      // the actual outer border remains available for resize.
      return x >= left && x < right && y >= top && y < bottom &&
        ((clientLeft - left > 1 && x < clientLeft) || (right - clientRight > 1 && x >= clientRight) ||
         (clientTop - top > 1 && y < clientTop) || (bottom - clientBottom > 1 && y >= clientBottom));
    }
    function edgeDirection(event) {
      if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return '';
      const r = dialog.getBoundingClientRect(), x = event.clientX, y = event.clientY;
      if (x < r.left || x > r.right || y < r.top || y > r.bottom || onScrollbar(event, r)) return '';
      const band = event.pointerType === 'touch' || win.matchMedia?.('(pointer: coarse)').matches ? 10 : 6;
      const vertical = y - r.top <= band ? 'n' : r.bottom - y <= band ? 's' : '';
      const horizontal = x - r.left <= band ? 'w' : r.right - x <= band ? 'e' : '';
      return vertical + horizontal;
    }
    function clearHover() {
      dialog.removeAttribute('data-dialog-edge');
      dialog.style.removeProperty('--facs-dialog-edge-cursor');
      if (!hoverCursor) return;
      const [value, priority] = hoverCursor; hoverCursor = null;
      if (value) dialog.style.setProperty('cursor', value, priority);
      else dialog.style.removeProperty('cursor');
    }
    function hover(event) {
      if (gesture || multiple || pressed.size || !top() || event.pointerType === 'touch' || event.isPrimary === false || modified(event) || event.buttons) { clearHover(); return; }
      const direction = edgeDirection(event);
      if (!direction) { clearHover(); return; }
      if (!hoverCursor) hoverCursor = [dialog.style.getPropertyValue('cursor'), dialog.style.getPropertyPriority('cursor')];
      const cursor = ({n: 'ns', s: 'ns', e: 'ew', w: 'ew', ne: 'nesw', sw: 'nesw', nw: 'nwse', se: 'nwse'})[direction] + '-resize';
      if (dialog.getAttribute('data-dialog-edge') !== direction) dialog.setAttribute('data-dialog-edge', direction);
      dialog.style.setProperty('--facs-dialog-edge-cursor', cursor);
      dialog.style.setProperty('cursor', cursor);
    }
    function pointerDown(event) {
      clearHover();
      if (!top()) return;
      if (pressed.has(event.pointerId) || pressed.size || !primary(event)) {
        multiple = true; backdrop = null; endGesture();
      }
      pressed.add(event.pointerId);
      if (!multiple && primary(event) && !modified(event) && event.target === dialog && outside(event)) {
        backdrop = {id: event.pointerId, type: event.pointerType};
      } else backdrop = null;
    }
    function pointerMove(event) {
      if (!gesture) {
        if (hoverCursor && (!dialog.contains(event.target) || !edgeDirection(event) || !top() || event.buttons || modified(event))) clearHover();
        return;
      }
      if (event.pointerId !== gesture.id) return;
      if (!top() || event.isPrimary === false || (event.buttons !== undefined && !(event.buttons & 1))) { endGesture(); return; }
      const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      if (dx || dy) userGeometry = true;
      if (gesture.direction) apply(resized(gesture.rect, dx, dy, gesture.direction));
      else {
        const b = limits(), rect = fitted(gesture.rect, b);
        rect.left = clamp(rect.left + dx, b.left, b.right - rect.width);
        rect.top = clamp(rect.top + dy, b.top, b.bottom - rect.height); apply(rect);
      }
      event.preventDefault();
    }
    function pointerUp(event) {
      const matching = gesture?.id === event.pointerId;
      const dismissBackdrop = !nativeDismiss && !gesture && !multiple && backdrop?.id === event.pointerId &&
        backdrop.type === event.pointerType && primary(event) && !modified(event) && event.target === dialog && outside(event) && top();
      pressed.delete(event.pointerId); backdrop = null;
      if (matching) endGesture();
      if (!pressed.size) multiple = false;
      if (dismissBackdrop) dismiss(event);
    }
    function pointerCancel(event) {
      clearHover(); pressed.delete(event.pointerId); backdrop = null;
      if (gesture?.id === event.pointerId) endGesture();
      multiple = pressed.size > 0;
    }
    function clearPointers() { clearHover(); endGesture(); pressed.clear(); backdrop = null; multiple = false; }
    function selectable(target) {
      const blocked = target.closest?.(controls);
      if (blocked) return true;
      for (let node = target; node && node !== dialog; node = node.parentElement) {
        let css; try { css = win.getComputedStyle?.(node); } catch (_) {}
        if (css?.userSelect === 'text' || css?.userSelect === 'all') return true;
        if (node === header) break;
      }
      const selection = win.getSelection?.();
      return !!(selection && !selection.isCollapsed && selection.containsNode?.(target, true));
    }
    function upperPadding(event, target) {
      if (!header || !dialog.contains(header) || (target !== dialog && !target?.contains?.(header))) return false;
      const rect = dialog.getBoundingClientRect(), row = header.getBoundingClientRect();
      // Padding may target the dialog or an enclosing form, not the title node.
      // Test the real row bottom so wrapping titles/actions extend the drag band.
      return event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= Math.min(rect.bottom, row.bottom);
    }
    function start(event) {
      sync();
      if (!top() || gesture || multiple || !primary(event) || modified(event) || event.defaultPrevented) return;
      if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY) || onScrollbar(event)) return;
      const target = event.target?.nodeType === 3 ? event.target.parentElement : event.target;
      // Capture real border hits before forms/controls consume the event. Scroll
      // offsets, padding and the keyboard handles' boxes never define this band.
      const direction = edgeDirection(event);
      if (!direction && ((!header?.contains(target) && !upperPadding(event, target)) || selectable(target))) return;
      clearHover(); backdrop = null;
      pressed.add(event.pointerId);
      gesture = {id: event.pointerId, x: event.clientX, y: event.clientY, rect: fitted(dialog.getBoundingClientRect()), direction};
      apply(gesture.rect);
      dialog.classList.add(direction ? 'is-dialog-resizing' : 'is-dialog-dragging');
      try { dialog.setPointerCapture(event.pointerId); } catch (_) {} // Document listeners also cover capture-less harnesses.
      event.preventDefault();
    }
    function keydown(event) {
      if (!top() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.isComposing) return;
      const target = event.target, handle = handles.find(node => node === target);
      const atHeader = target === header;
      if ((!handle && !atHeader) || (atHeader && target.closest?.(controls))) return;
      if ((event.key === 'Home' && handle && !event.altKey && !event.shiftKey) || (event.key === 'Home' && event.altKey && !event.shiftKey)) {
        event.preventDefault(); event.stopPropagation(); reset(); return;
      }
      const delta = {ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10]}[event.key];
      if (!delta || (!handle && !event.altKey) || (handle && event.shiftKey && !event.altKey)) return;
      const rect = fitted(dialog.getBoundingClientRect());
      clearHover(); userGeometry = true;
      if (handle || event.shiftKey) apply(resized(rect, delta[0], delta[1], handle?.dataset.direction || 'se'));
      else {
        const b = limits(); rect.left = clamp(rect.left + delta[0], b.left, b.right - rect.width);
        rect.top = clamp(rect.top + delta[1], b.top, b.bottom - rect.height); apply(rect);
      }
      event.preventDefault(); event.stopPropagation();
    }
    function restoreHeader() {
      if (!header) return;
      const saved = headerSaved, row = header;
      for (const [name, had] of saved.classes) if (!had) row.classList.remove(name);
      for (const [name, value] of saved.attrs) value === null ? row.removeAttribute(name) : row.setAttribute(name, value);
      // Reverse the moves so adjacent controls return to their exact positions.
      for (const move of [...saved.moved].reverse()) {
        if (!row.contains(saved.actions) || move.node.parentNode !== saved.actions) continue; // Respect owner removals/moves.
        move.parent.insertBefore(move.node, move.before?.parentNode === move.parent ? move.before : null);
      }
      if (saved.ownActions) {
        const parent = saved.actions.parentNode;
        if (parent) for (const node of Array.from(saved.actions.childNodes)) parent.insertBefore(node, saved.actions);
        saved.actions.remove();
      }
      if (saved.wrapped) {
        const parent = row.parentNode;
        for (const node of Array.from(row.childNodes)) {
          if (parent) parent.insertBefore(node, row);
          else node.remove(); // Do not resurrect markup the owner replaced.
        }
        row.remove();
      }
      header = null; headerSaved = null;
    }
    function installHeader() {
      let next = config.header;
      if (typeof next === 'string') next = dialog.querySelector(next);
      if (!next || !dialog.contains(next)) next = dialog.querySelector('[data-dialog-header],.dialog-heading,.dialog-header,header') || dialog.querySelector('h2,h1,h3,h4,h5,h6');
      // A bare title stays the public header option, while its generated row owns
      // focus/drag/actions. Never wrap it again during observer or owner updates.
      if (header && dialog.contains(header) && header.contains(headerSaved.actions) &&
        (next === header || (next === headerSaved.source && (!next || header.contains(next))))) {
        if (!headerSaved.actions.contains(resetButton)) headerSaved.actions.appendChild(resetButton);
        return;
      }
      resetButton?.remove(); restoreHeader();
      if (!resetButton) {
        resetButton = doc.createElement('button'); resetButton.type = 'button'; resetButton.className = 'facs-dialog-reset';
        resetButton.textContent = '重置位置'; resetButton.setAttribute('aria-label', '重置对话框位置和大小'); resetButton.title = headerHelp;
        listen(permanent, resetButton, 'click', event => { if (top()) { event.preventDefault(); reset(); } });
      }
      // Headerless dialogs get a small action row, never a fabricated heading.
      const wrapped = !next || /^H[1-6]$/.test(next.tagName);
      header = wrapped ? doc.createElement('div') : next;
      headerSaved = {source: next, wrapped, moved: [], classes: ['facs-dialog-header', 'facs-dialog-titlebar'].map(name => [name, header.classList.contains(name)]),
        attrs: ['tabindex', 'aria-description', 'aria-keyshortcuts', 'title'].map(name => [name, header.getAttribute(name)])};
      if (next && wrapped) { next.parentNode.insertBefore(header, next); header.appendChild(next); }
      else if (!next) dialog.insertBefore(header, dialog.firstChild || dialog.childNodes[0] || null);
      header.classList.add('facs-dialog-header', 'facs-dialog-titlebar');
      if (!header.hasAttribute('tabindex')) header.setAttribute('tabindex', '0');
      header.setAttribute('aria-description', [header.getAttribute('aria-description'), headerHelp].filter(Boolean).join(' '));
      header.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Alt+Shift+ArrowUp Alt+Shift+ArrowDown Alt+Home');
      if (!header.hasAttribute('title')) header.setAttribute('title', headerHelp);
      let actions = Array.from(header.children).find(node => node.classList.contains('facs-dialog-actions'));
      headerSaved.ownActions = !actions;
      if (!actions) { actions = doc.createElement('div'); actions.className = 'facs-dialog-actions'; }
      headerSaved.actions = actions;
      // Move intact control nodes/containers, preserving listeners and form state.
      // A heading containing its own controls is left intact to preserve its name.
      const moved = Array.from(header.children).filter(node => node !== actions && !/^H[1-6]$/.test(node.tagName) &&
        (node.matches(controls) || node.querySelector(controls)) && !node.querySelector('h1,h2,h3,h4,h5,h6'));
      headerSaved.moved = moved.map(node => ({node, parent: header, before: node.nextSibling}));
      for (const node of moved) actions.appendChild(node);
      if (!actions.parentNode) header.appendChild(actions);
      // Reset precedes the original close/control group; both remain normal flow.
      actions.insertBefore(resetButton, actions.firstChild || actions.childNodes[0] || null);
    }
    function sync() {
      if (disposed) return;
      if (dialog.isConnected) seenConnected = true;
      else if (seenConnected) { dispose(); return; }
      installHeader();
      for (const handle of handles) if (!dialog.contains(handle)) dialog.appendChild(handle);
      positionHandles();
      if (dialog.open && !opened) {
        opened = true; state.order = state.order.filter(node => node !== dialog); state.order.push(dialog);
        listen(session, doc, 'pointerdown', pointerDown, true);
        listen(session, doc, 'pointermove', pointerMove, {capture: true, passive: false});
        listen(session, doc, 'pointerup', pointerUp, true);
        listen(session, doc, 'pointercancel', pointerCancel, true);
        listen(session, win, 'blur', clearPointers);
        listen(session, win, 'resize', () => { clearPointers(); fit(); });
        listen(session, win.visualViewport, 'resize', () => { clearPointers(); fit(); });
        listen(session, win.visualViewport, 'scroll', () => { clearPointers(); fit(); });
        fit();
      } else if (!dialog.open && opened) {
        opened = false; clearPointers(); forget(session); state.order = state.order.filter(node => node !== dialog);
      }
    }
    function dispose() {
      if (disposed) return;
      disposed = true; clearPointers(); forget(session); forget(permanent);
      resetButton?.remove(); for (const handle of handles) handle.remove(); restoreHeader();
      restoreStyle(dialog.style, initialStyle);
      if (!hadClass) dialog.classList.remove('facs-dialog');
      dialog.classList.remove('is-dialog-positioned');
      if (originalClosedBy === null) dialog.removeAttribute('closedby'); else dialog.setAttribute('closedby', originalClosedBy);
      instances.delete(dialog); state.items.delete(item); state.order = state.order.filter(node => node !== dialog);
      if (!state.items.size) { state.observer?.disconnect(); documents.delete(doc); }
    }
    const api = {reset, fitContent, dispose};
    const item = {api, sync, update(next) { config = {...config, ...next}; installHeader(); sync(); if (dialog.open) fit(); }};
    instances.set(dialog, item); state.items.add(item);
    dialog.classList.add('facs-dialog'); dialog.setAttribute('closedby', 'any');
    installHeader();
    for (const [direction, label] of Object.entries(directions)) {
      const handle = doc.createElement('button'); handle.type = 'button'; handle.className = 'facs-dialog-resize-handle'; handle.dataset.direction = direction;
      handle.setAttribute('aria-label', '调整对话框大小：' + label);
      handle.setAttribute('aria-description', '方向键调整大小；Home 重置位置和大小。');
      handle.title = '调整大小：' + label; dialog.appendChild(handle); handles.push(handle);
    }
    listen(permanent, dialog, 'pointerdown', start, true);
    listen(permanent, dialog, 'pointermove', hover, true);
    listen(permanent, dialog, 'pointerleave', clearHover);
    listen(permanent, dialog, 'scroll', () => { clearHover(); positionHandles(); });
    listen(permanent, dialog, 'focusin', event => { if (handles.includes(event.target)) positionHandles(); });
    listen(permanent, dialog, 'keydown', keydown);
    listen(permanent, dialog, 'lostpointercapture', event => { if (gesture?.id === event.pointerId) { endGesture(); backdrop = null; } });
    listen(permanent, dialog, 'cancel', event => {
      if (event.defaultPrevented) return;
      if (!top()) { event.preventDefault(); return; }
      if (invokeOwner(event)) event.stopImmediatePropagation();
    }, true);
    listen(permanent, dialog, 'close', () => { if (!dialog.open) sync(); }); // Ignore a queued close from an earlier opening.
    listen(permanent, dialog, 'beforetoggle', () => { later(sync); });
    sync();
    return api;
  }
  const api = {enhance};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FacsDialogs = api;
})(globalThis);
