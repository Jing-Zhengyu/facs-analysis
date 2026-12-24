/* Shared command palette (快速操作) for the offline FACS workbench.
 * Browser: globalThis.FacsWorkbenchUI; CommonJS: require().
 * No network, no dependencies, no state or scientific logic; callers supply
 * getCommands() and onError(). The module only creates/owns #command-dialog and
 * registers listeners on that dialog and its search input.
 *
 * API
 *   FacsWorkbenchUI.mount({document?, getCommands, onError?})
 *     -> {open, refresh, close, destroy} | throws TypeError for missing document/getCommands
 *     open()    -> boolean  opens the native modal once; false when another dialog[open] exists
 *     refresh() -> boolean  when open, re-reads getCommands() and re-renders in place
 *     close()   -> boolean  closes synchronously when open
 *     destroy() -> void     closes, removes listeners and detaches the dialog
 *   FacsWorkbenchUI.filterCommands(commands, query)
 *     -> new array; whitespace-separated tokens, case-insensitive, AND over
 *        label/description/keywords; empty query returns every command in
 *        input order; order is always stable.
 *
 * getCommands() is re-read on every open, refresh, filter refresh and execution.
 * A command is {id, label, description, keywords, shortcut, disabled, run};
 * disabled may be boolean or a non-empty string reason. Disabled or vanished
 * commands are refused before run() (stale actions never execute); disabled
 * options remain navigable/readable. Activation closes the dialog synchronously
 * and then calls run(); synchronous throws and rejected promises go to onError.
 * Matching and all rendered text use textContent (never innerHTML).
 *
 * Markup: native <dialog id="command-dialog" aria-labelledby="command-title"
 * closedby="any"> with h1#command-title, .command-heading > form[method=dialog]
 * close button, label+input#command-search[type=search autocomplete=off
 * autofocus role=combobox aria-autocomplete=list aria-controls=command-results],
 * div#command-results[role=listbox] > div.command-option[role=option
 * aria-selected aria-disabled] (.command-option-copy > .command-option-label +
 * .command-option-description, .command-option-shortcut), p#command-empty and
 * footer.command-footer > #command-count[role=status], keyboard hint, #command-run.
 * No role=dialog/aria-modal/focus trap/inert/Esc handler/return-focus code and no
 * hand-written light-dismiss fallback: native showModal() and closedby="any" own
 * those (Esc and focus return always work; click-outside is progressive).
 * Keyboard: ArrowUp/ArrowDown move the active option, Enter runs it (preventDefault
 * plus IME guard event.isComposing || keyCode===229), Home/End keep native input
 * caret behavior. aria-expanded is true only while open; close clears it and
 * aria-activedescendant.
 */
(function (root) {
  'use strict';

  const EMPTY_TEXT = '没有匹配的命令';
  const TITLE_TEXT = '快速操作';
  const LABEL_TEXT = '搜索命令';
  const CLOSE_TEXT = '关闭';
  const RUN_TEXT = '执行';
  const HINT_TEXT = '↑↓ 选择 · Enter 执行 · Esc 关闭';

  function textOf(value) {
    if (typeof value === 'string') return value;
    if (value == null) return '';
    return String(value);
  }

  function tokensOf(query) {
    const text = textOf(query).trim().toLowerCase();
    return text ? text.split(/\s+/).filter(Boolean) : [];
  }

  function haystackOf(command) {
    if (!command || typeof command !== 'object') return '';
    const keywords = Array.isArray(command.keywords)
      ? command.keywords
      : [command.keywords];
    const parts = [textOf(command.label), textOf(command.description)];
    for (const keyword of keywords) parts.push(textOf(keyword));
    return parts.join(' ').toLowerCase();
  }

  function filterCommands(commands, query) {
    if (!Array.isArray(commands)) return [];
    const tokens = tokensOf(query);
    if (!tokens.length) return commands.slice();
    const matches = [];
    for (const command of commands) {
      const haystack = haystackOf(command);
      let ok = true;
      for (const token of tokens) {
        if (haystack.indexOf(token) < 0) { ok = false; break; }
      }
      if (ok) matches.push(command);
    }
    return matches;
  }

  // Returns null when enabled; true or the non-empty reason string when disabled.
  function disabledReason(command) {
    if (!command || typeof command !== 'object') return true;
    const value = command.disabled;
    if (!value) return null;
    if (typeof value === 'string') return value;
    return true;
  }

  function mount(options) {
    const opts = options || {};
    const doc = opts.document || (typeof globalThis !== 'undefined' ? globalThis.document : undefined);
    const getCommands = opts.getCommands;
    const onError = opts.onError;
    if (!doc || typeof doc.createElement !== 'function') {
      throw new TypeError('FacsWorkbenchUI.mount requires a document');
    }
    if (typeof getCommands !== 'function') {
      throw new TypeError('FacsWorkbenchUI.mount requires getCommands()');
    }

    let currentCommands = [];
    let view = [];
    let optionNodes = [];
    let activeIndex = -1;
    let activeId = null;
    let destroyed = false;
    let dialog = null;
    let input = null;
    let results = null;
    let emptyEl = null;
    let countEl = null;
    let runButton = null;

    function make(tag, attributes, text) {
      const el = doc.createElement(tag);
      if (attributes) {
        for (const name of Object.keys(attributes)) el.setAttribute(name, attributes[name]);
      }
      if (text !== undefined) el.textContent = text;
      return el;
    }

    function setHidden(el, hidden) {
      if (hidden) el.setAttribute('hidden', '');
      else el.removeAttribute('hidden');
    }

    function reportError(error) {
      if (typeof onError !== 'function') return;
      try { onError(error); } catch (ignored) { /* callback failure is caller-owned */ }
    }

    function readCommands() {
      let raw;
      try {
        raw = getCommands();
      } catch (error) {
        reportError(error);
        return [];
      }
      if (!Array.isArray(raw)) return [];
      const out = [];
      const seen = new Set();
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const id = typeof item.id === 'string' ? item.id : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(item);
      }
      return out;
    }

    function isOpen() {
      if (!dialog) return false;
      return dialog.open === true || dialog.hasAttribute('open');
    }

    function hasOtherOpenDialog() {
      if (typeof doc.querySelectorAll !== 'function') return false;
      let list;
      try { list = doc.querySelectorAll('dialog[open]'); } catch (error) { return false; }
      if (!list) return false;
      for (let i = 0; i < list.length; i += 1) {
        if (list[i] !== dialog) return true;
      }
      return false;
    }

    function firstEnabledIndex(list) {
      for (let i = 0; i < list.length; i += 1) {
        if (disabledReason(list[i]) === null) return i;
      }
      return -1;
    }

    function clearChildren(el) {
      while (el.firstChild) el.removeChild(el.firstChild);
    }

    function updateRunButton() {
      if (!runButton) return;
      const active = activeIndex >= 0 && activeIndex < view.length ? view[activeIndex] : null;
      const canRun = Boolean(active && disabledReason(active) === null);
      runButton.disabled = !canRun;
      runButton.setAttribute('aria-disabled', canRun ? 'false' : 'true');
    }

    function updateSelection() {
      for (let i = 0; i < optionNodes.length; i += 1) {
        optionNodes[i].setAttribute('aria-selected', i === activeIndex ? 'true' : 'false');
      }
      if (activeIndex >= 0 && optionNodes[activeIndex]) {
        input.setAttribute('aria-activedescendant', optionNodes[activeIndex].getAttribute('id'));
      } else {
        input.removeAttribute('aria-activedescendant');
      }
      updateRunButton();
    }

    function buildOption(command, index) {
      const reason = disabledReason(command);
      const isDisabled = reason !== null;
      const option = make('div', {
        'class': 'command-option',
        id: 'command-option-' + index,
        role: 'option',
        'aria-selected': index === activeIndex ? 'true' : 'false',
        'aria-disabled': isDisabled ? 'true' : 'false',
        'data-command-index': String(index)
      });
      if (typeof reason === 'string' && reason) option.setAttribute('title', reason);
      const copy = make('div', {'class': 'command-option-copy'});
      const label = make('span', {'class': 'command-option-label'}, textOf(command.label));
      copy.appendChild(label);
      let description = textOf(command.description);
      if (typeof reason === 'string' && reason) {
        description = description ? description + ' · ' + reason : reason;
      }
      copy.appendChild(make('span', {'class': 'command-option-description'}, description));
      option.appendChild(copy);
      const shortcut = textOf(command.shortcut);
      if (shortcut) option.appendChild(make('span', {'class': 'command-option-shortcut'}, shortcut));
      return option;
    }

    function render() {
      view = filterCommands(currentCommands, input.value);
      let index = -1;
      if (activeId) {
        for (let i = 0; i < view.length; i += 1) {
          if (view[i].id === activeId) { index = i; break; }
        }
      }
      if (index < 0) index = firstEnabledIndex(view);
      if (index < 0 && view.length) index = 0;
      activeIndex = index;
      activeId = index >= 0 ? view[index].id : null;

      clearChildren(results);
      optionNodes = [];
      for (let i = 0; i < view.length; i += 1) {
        const option = buildOption(view[i], i);
        optionNodes.push(option);
        results.appendChild(option);
      }
      setHidden(emptyEl, view.length > 0);
      if (!view.length) emptyEl.textContent = EMPTY_TEXT;

      const total = currentCommands.length;
      if (tokensOf(input.value).length) {
        countEl.textContent = '匹配 ' + view.length + ' / ' + total + ' 个命令';
      } else {
        countEl.textContent = '共 ' + total + ' 个命令';
      }

      input.setAttribute('aria-expanded', isOpen() ? 'true' : 'false');
      updateSelection();
    }

    function clearOpenState() {
      if (input) {
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
      }
      view = [];
      optionNodes = [];
      activeIndex = -1;
      activeId = null;
      if (results) clearChildren(results);
      if (emptyEl) setHidden(emptyEl, true);
      if (countEl) countEl.textContent = '';
      if (runButton) {
        runButton.disabled = true;
        runButton.setAttribute('aria-disabled', 'true');
      }
    }

    function move(delta) {
      if (!view.length) return;
      let next;
      if (activeIndex < 0) next = delta > 0 ? 0 : view.length - 1;
      else next = activeIndex + delta;
      if (next < 0) next = 0;
      if (next >= view.length) next = view.length - 1;
      if (next === activeIndex) return;
      activeIndex = next;
      activeId = view[next].id;
      updateSelection();
      const node = optionNodes[next];
      if (node && typeof node.scrollIntoView === 'function') {
        try { node.scrollIntoView({block: 'nearest'}); } catch (ignored) { /* optional */ }
      }
    }

    // Re-reads getCommands() and refuses vanished/disabled commands (stale actions).
    function executeActive() {
      if (!dialog || destroyed || !isOpen()) return false;
      if (!view.length || activeIndex < 0 || activeIndex >= view.length) return false;
      const chosen = view[activeIndex];
      const id = chosen && typeof chosen.id === 'string' ? chosen.id : '';
      if (!id) return false;

      const fresh = readCommands();
      let command = null;
      for (const item of fresh) {
        if (item.id === id) { command = item; break; }
      }
      if (!command || disabledReason(command) !== null || typeof command.run !== 'function') {
        currentCommands = fresh;
        render();
        return false;
      }

      close();
      let result;
      try {
        result = command.run();
      } catch (error) {
        reportError(error);
        return true;
      }
      if (result && (typeof result === 'object' || typeof result === 'function') &&
          typeof result.then === 'function') {
        Promise.resolve(result).catch(reportError);
      }
      return true;
    }

    function onInputKeydown(event) {
      if (!event) return;
      const key = event.key;
      const modified = Boolean(event.ctrlKey || event.metaKey || event.altKey);
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        if (modified) return;
        // Let an active IME own candidate navigation; never prevent its default.
        if (event.isComposing || event.keyCode === 229) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        move(key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (key === 'Enter') {
        if (modified) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (event.isComposing || event.keyCode === 229) return;
        executeActive();
      }
    }

    function onInput() {
      if (!dialog || !isOpen()) return;
      currentCommands = readCommands();
      render();
    }

    function onDialogClick(event) {
      if (!dialog || !isOpen()) return;
      let node = event ? event.target : null;
      while (node && node !== dialog) {
        if (typeof node.getAttribute === 'function') {
          const id = node.getAttribute('id');
          if (id === 'command-run') {
            executeActive();
            return;
          }
          const optionIndex = node.getAttribute('data-command-index');
          if (optionIndex !== null && node.getAttribute('role') === 'option') {
            const parsed = Number(optionIndex);
            if (Number.isInteger(parsed) && parsed >= 0 && parsed < view.length) {
              activeIndex = parsed;
              activeId = view[parsed].id;
              updateSelection();
              if (disabledReason(view[parsed]) === null) executeActive();
            }
            return;
          }
        }
        node = node.parentNode;
      }
    }

    function onDialogClose() {
      clearOpenState();
    }

    function open() {
      if (destroyed || !dialog) return false;
      if (isOpen()) {
        refresh();
        return true;
      }
      if (hasOtherOpenDialog()) return false;
      if (typeof dialog.showModal !== 'function') return false;
      try {
        dialog.showModal();
      } catch (error) {
        return false;
      }
      input.value = '';
      activeId = null;
      activeIndex = -1;
      currentCommands = readCommands();
      render();
      return true;
    }

    function refresh() {
      if (destroyed || !dialog || !isOpen()) return false;
      currentCommands = readCommands();
      render();
      return true;
    }

    function close() {
      if (destroyed || !dialog) return false;
      const wasOpen = isOpen();
      clearOpenState();
      if (wasOpen) {
        try { dialog.close(); } catch (ignored) { /* already closed */ }
      }
      return wasOpen;
    }

    function destroy() {
      if (destroyed || !dialog) return;
      close();
      destroyed = true;
      input.removeEventListener('keydown', onInputKeydown);
      input.removeEventListener('input', onInput);
      dialog.removeEventListener('click', onDialogClick);
      dialog.removeEventListener('close', onDialogClose);
      if (typeof dialog.remove === 'function') dialog.remove();
      else if (dialog.parentNode && typeof dialog.parentNode.removeChild === 'function') {
        dialog.parentNode.removeChild(dialog);
      }
      dialog = null;
      input = null;
      results = null;
      emptyEl = null;
      countEl = null;
      runButton = null;
    }

    // Build the native dialog tree. No role=dialog/aria-modal/inert/focus trap.
    dialog = make('dialog', {
      id: 'command-dialog',
      'aria-labelledby': 'command-title',
      closedby: 'any'
    });

    const heading = make('div', {'class': 'command-heading'});
    const title = make('h1', {id: 'command-title'}, TITLE_TEXT);
    const closeForm = make('form', {method: 'dialog'});
    closeForm.appendChild(make('button', {type: 'submit', 'class': 'command-close'}, CLOSE_TEXT));
    heading.appendChild(title);
    heading.appendChild(closeForm);

    const searchLabel = make('label', {for: 'command-search', 'class': 'command-search-label'}, LABEL_TEXT);
    input = make('input', {
      id: 'command-search',
      type: 'search',
      autocomplete: 'off',
      autofocus: '',
      role: 'combobox',
      'aria-autocomplete': 'list',
      'aria-controls': 'command-results',
      'aria-expanded': 'false'
    });
    input.value = '';

    results = make('div', {id: 'command-results', role: 'listbox', 'aria-label': '命令'});
    emptyEl = make('p', {id: 'command-empty'}, EMPTY_TEXT);
    setHidden(emptyEl, true);

    const footer = make('div', {'class': 'command-footer'});
    countEl = make('span', {id: 'command-count', role: 'status'});
    const hint = make('span', {'class': 'command-hint'}, HINT_TEXT);
    runButton = make('button', {id: 'command-run', type: 'button'}, RUN_TEXT);
    runButton.disabled = true;
    runButton.setAttribute('aria-disabled', 'true');
    footer.appendChild(countEl);
    footer.appendChild(hint);
    footer.appendChild(runButton);

    dialog.appendChild(heading);
    dialog.appendChild(searchLabel);
    dialog.appendChild(input);
    dialog.appendChild(results);
    dialog.appendChild(emptyEl);
    dialog.appendChild(footer);

    const parent = doc.body || doc.documentElement;
    parent.appendChild(dialog);

    input.addEventListener('keydown', onInputKeydown);
    input.addEventListener('input', onInput);
    dialog.addEventListener('click', onDialogClick);
    dialog.addEventListener('close', onDialogClose);

    return Object.freeze({open, refresh, close, destroy});
  }

  const api = Object.freeze({mount, filterCommands});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FacsWorkbenchUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
