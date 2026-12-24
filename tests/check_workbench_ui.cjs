'use strict';

// Offline contracts for assets/report/workbench-ui.js (command palette module).
// Usage: node check_workbench_ui.cjs [<assets/report>]
// Uses a tiny in-memory DOM (no dependencies). No files are written.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const assetDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const modulePath = path.join(assetDir, 'workbench-ui.js');
const ui = require(modulePath);

const tests = [];
const test = (name, fn) => tests.push({name, fn});

// ---- minimal DOM -----------------------------------------------------------
class FakeEvent {
  constructor(type, init) {
    this.type = type;
    this.target = null;
    this.defaultPrevented = false;
    Object.assign(this, init || {});
  }
  preventDefault() { this.defaultPrevented = true; }
}

class FakeElement {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.attributes = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = new Map();
    this._text = '';
    this.value = '';
    this.disabled = false;
    this.open = false;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'open') this.open = true;
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'open') this.open = false;
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  removeChild(child) {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get firstChild() { return this.childNodes[0] || null; }
  get textContent() {
    if (this.childNodes.length) return this.childNodes.map(c => c.textContent).join('');
    return this._text;
  }
  set textContent(value) {
    this.childNodes.forEach(c => { c.parentNode = null; });
    this.childNodes = [];
    this._text = String(value == null ? '' : value);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const index = list.indexOf(fn);
    if (index >= 0) list.splice(index, 1);
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    const bubbles = event.bubbles !== false;
    let node = this;
    while (node) {
      const list = (node.listeners.get(event.type) || []).slice();
      for (const fn of list) fn.call(node, event);
      if (!bubbles) break;
      node = node.parentNode;
    }
    return !event.defaultPrevented;
  }
  click() {
    this.dispatchEvent(new FakeEvent('click', {target: this}));
  }
  matches(selector) {
    if (selector === 'dialog[open]') return this.tagName === 'DIALOG' && (this.open || this.hasAttribute('open'));
    return false;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  showModal() {
    if (this.open) throw new Error('InvalidStateError: dialog already open');
    this.open = true;
    this.attributes.set('open', '');
    this.ownerDocument._modalShows = (this.ownerDocument._modalShows || 0) + 1;
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.attributes.delete('open');
    this.dispatchEvent(new FakeEvent('close'));
  }
}

function createFakeDocument() {
  const doc = {
    _modalShows: 0,
    createElement(tag) { return new FakeElement(tag, doc); },
    querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  };
  doc.documentElement = new FakeElement('html', doc);
  doc.body = new FakeElement('body', doc);
  doc.documentElement.appendChild(doc.body);
  doc.getElementById = id => {
    const found = [];
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.getAttribute && child.getAttribute('id') === id) found.push(child);
        walk(child);
      }
    };
    walk(doc.documentElement);
    return found[0] || null;
  };
  return doc;
}

function keydown(input, key, init) {
  const event = new FakeEvent('keydown', Object.assign({key, isComposing: false, keyCode: 0}, init || {}));
  input.dispatchEvent(event);
  return event;
}

function typeQuery(input, value) {
  input.value = value;
  input.dispatchEvent(new FakeEvent('input', {target: input}));
}

function baseCommands(calls) {
  const run = id => () => { calls.push(id); };
  return [
    {id: 'open-sample', label: '打开样本', description: '载入 FCS 文件', keywords: ['open', 'fcs'], shortcut: 'Ctrl+O', disabled: false, run: run('open-sample')},
    {id: 'export-html', label: '导出 HTML', description: '保存当前工作台', keywords: ['export', 'save'], shortcut: 'Ctrl+S', disabled: false, run: run('export-html')},
    {id: 'draw-gate', label: '新建门', description: '在布局中绘制矩形门', keywords: ['gate', 'draw'], shortcut: 'G', disabled: '需要先选择样本', run: run('draw-gate')}
  ];
}

function makeMounted(commandsFn) {
  const doc = createFakeDocument();
  const errors = [];
  const controller = ui.mount({
    document: doc,
    getCommands: commandsFn,
    onError: error => errors.push(error)
  });
  const dialog = doc.getElementById('command-dialog');
  const input = doc.getElementById('command-search');
  return {doc, controller, dialog, input, errors};
}

// ---- filterCommands --------------------------------------------------------
test('filterCommands: empty query returns all commands in stable order', () => {
  const commands = baseCommands([]);
  const result = ui.filterCommands(commands, '   ');
  assert.deepEqual(result.map(c => c.id), commands.map(c => c.id));
  assert.notEqual(result, commands, 'empty query returns a new array');
  assert.deepEqual(ui.filterCommands(commands, '').map(c => c.id), commands.map(c => c.id));
});

test('filterCommands: multi-word case-insensitive match over label/description/keywords', () => {
  const commands = baseCommands([]);
  assert.deepEqual(ui.filterCommands(commands, 'HTML').map(c => c.id), ['export-html']);
  assert.deepEqual(ui.filterCommands(commands, 'EXPORT 保存').map(c => c.id), ['export-html']);
  assert.deepEqual(ui.filterCommands(commands, 'fcs 载入').map(c => c.id), ['open-sample']);
  assert.deepEqual(ui.filterCommands(commands, 'gate 矩形').map(c => c.id), ['draw-gate']);
  assert.deepEqual(ui.filterCommands(commands, 'gate 导出'), []);
});

test('filterCommands: stable order and non-array safety', () => {
  const commands = baseCommands([]);
  const result = ui.filterCommands(commands, 'o');
  assert.deepEqual(result.map(c => c.id), ['open-sample', 'export-html']);
  assert.deepEqual(ui.filterCommands(null, 'x'), []);
  assert.deepEqual(ui.filterCommands(undefined, ''), []);
});

// ---- markup / accessibility ------------------------------------------------
test('dialog creates native markup without forbidden attributes or innerHTML', () => {
  const {doc, dialog, input, controller} = makeMounted(() => baseCommands([]));
  assert.ok(dialog, 'dialog exists');
  assert.equal(dialog.tagName, 'DIALOG');
  assert.equal(dialog.getAttribute('id'), 'command-dialog');
  assert.equal(dialog.getAttribute('aria-labelledby'), 'command-title');
  assert.equal(dialog.getAttribute('closedby'), 'any');
  assert.equal(dialog.getAttribute('role'), null, 'no role=dialog');
  assert.equal(dialog.getAttribute('aria-modal'), null, 'no aria-modal');
  assert.match(dialog.getAttribute('open') || '', /^(open|)$/);

  const title = doc.getElementById('command-title');
  assert.equal(title.tagName, 'H1');
  assert.equal(title.textContent, '快速操作');
  const heading = dialog.querySelector ? null : null;
  // .command-heading contains a form[method=dialog] close button
  const headingEl = dialog.childNodes.find(n => n.getAttribute && n.getAttribute('class') === 'command-heading');
  assert.ok(headingEl, '.command-heading exists');
  const form = headingEl.childNodes.find(n => n.tagName === 'FORM');
  assert.ok(form && form.getAttribute('method') === 'dialog', 'close form uses method=dialog');
  const closeButton = form.childNodes.find(n => n.tagName === 'BUTTON');
  assert.ok(closeButton && closeButton.getAttribute('type') === 'submit');

  const label = dialog.childNodes.find(n => n.tagName === 'LABEL');
  assert.equal(label.getAttribute('for'), 'command-search');
  assert.equal(input.tagName, 'INPUT');
  assert.equal(input.getAttribute('type'), 'search');
  assert.equal(input.getAttribute('autocomplete'), 'off');
  assert.ok(input.hasAttribute('autofocus'));
  assert.equal(input.getAttribute('role'), 'combobox');
  assert.equal(input.getAttribute('aria-autocomplete'), 'list');
  assert.equal(input.getAttribute('aria-controls'), 'command-results');
  assert.equal(input.getAttribute('aria-expanded'), 'false');

  const results = doc.getElementById('command-results');
  assert.equal(results.getAttribute('role'), 'listbox');
  const empty = doc.getElementById('command-empty');
  assert.ok(empty);
  const count = doc.getElementById('command-count');
  assert.equal(count.getAttribute('role'), 'status');
  const footer = dialog.childNodes.find(n => n.getAttribute && n.getAttribute('class') === 'command-footer');
  assert.ok(footer, 'footer.command-footer exists');
  const run = doc.getElementById('command-run');
  assert.ok(footer.childNodes.includes(run), '#command-run lives in footer');
  assert.ok(footer.childNodes.includes(count));
  assert.equal(run.disabled, true);

  // No inert toggling, no focus trap attributes anywhere.
  const walk = node => {
    assert.equal(node.getAttribute && node.getAttribute('inert'), null);
    for (const child of node.childNodes || []) walk(child);
  };
  walk(dialog);

  controller.destroy();
});

test('module source uses textContent, no innerHTML, no document-wide listeners or Esc handler', () => {
  const source = fs.readFileSync(modulePath, 'utf8');
  assert.doesNotMatch(source, /\.innerHTML\s*=/);
  assert.doesNotMatch(source, /insertAdjacentHTML/);
  assert.doesNotMatch(source, /setAttribute\(\s*['"]role['"]\s*,\s*['"]dialog['"]\s*\)/);
  assert.doesNotMatch(source, /setAttribute\(\s*['"]aria-modal['"]/);
  assert.doesNotMatch(source, /['"]Escape['"]/);
  assert.doesNotMatch(source, /doc\.addEventListener|document\.addEventListener/);
  assert.doesNotMatch(source, /\.focus\s*\(/, 'no manual focus calls (no return-focus logic)');
  assert.match(source, /globalThis\.FacsWorkbenchUI|root\.FacsWorkbenchUI/);
});

// ---- open / close / stacking ----------------------------------------------
test('open shows modal once, sets aria-expanded, close cleans state', () => {
  const {doc, dialog, input, controller} = makeMounted(() => baseCommands([]));
  assert.equal(controller.open(), true);
  assert.equal(doc._modalShows, 1);
  assert.equal(dialog.open, true);
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  assert.equal(input.getAttribute('aria-activedescendant'), 'command-option-0');
  assert.equal(doc.getElementById('command-option-0').getAttribute('aria-selected'), 'true');

  assert.equal(controller.open(), true, 'already open returns true without re-showModal');
  assert.equal(doc._modalShows, 1, 'showModal not called twice');

  assert.equal(controller.close(), true);
  assert.equal(dialog.open, false);
  assert.equal(input.getAttribute('aria-expanded'), 'false');
  assert.equal(input.getAttribute('aria-activedescendant'), null);
  assert.equal(controller.close(), false, 'closing closed dialog reports false');

  controller.destroy();
});

test('open refuses when another dialog[open] exists', () => {
  const {doc, dialog, controller} = makeMounted(() => baseCommands([]));
  const other = doc.createElement('dialog');
  other.setAttribute('open', '');
  doc.body.appendChild(other);
  assert.equal(controller.open(), false);
  assert.equal(dialog.open, false);
  assert.equal(doc._modalShows, 0);
  other.remove();
  assert.equal(controller.open(), true);
  controller.destroy();
});

test('native close event (Esc) cleans aria state', () => {
  const {dialog, input, controller} = makeMounted(() => baseCommands([]));
  controller.open();
  dialog.close();
  assert.equal(input.getAttribute('aria-expanded'), 'false');
  assert.equal(input.getAttribute('aria-activedescendant'), null);
  controller.destroy();
});

// ---- navigation / disabled -------------------------------------------------
test('ArrowUp/ArrowDown navigate and skip nothing; initial selection is first enabled', () => {
  const {doc, input, controller} = makeMounted(() => baseCommands([]));
  controller.open();
  const optionAt = i => doc.getElementById('command-option-' + i);
  assert.equal(optionAt(0).getAttribute('aria-selected'), 'true');
  const down = keydown(input, 'ArrowDown');
  assert.equal(down.defaultPrevented, true);
  assert.equal(optionAt(1).getAttribute('aria-selected'), 'true');
  assert.equal(optionAt(0).getAttribute('aria-selected'), 'false');
  assert.equal(input.getAttribute('aria-activedescendant'), 'command-option-1');
  keydown(input, 'ArrowDown');
  assert.equal(optionAt(2).getAttribute('aria-selected'), 'true', 'disabled options remain navigable');
  keydown(input, 'ArrowDown');
  assert.equal(optionAt(2).getAttribute('aria-selected'), 'true', 'stays at end');
  keydown(input, 'ArrowUp');
  keydown(input, 'ArrowUp');
  keydown(input, 'ArrowUp');
  assert.equal(optionAt(0).getAttribute('aria-selected'), 'true', 'stays at start');
  controller.destroy();
});

test('Home/End are not intercepted so the input caret stays native', () => {
  const {input, controller} = makeMounted(() => baseCommands([]));
  controller.open();
  typeQuery(input, 'a');
  const home = keydown(input, 'Home');
  assert.equal(home.defaultPrevented, false);
  const end = keydown(input, 'End');
  assert.equal(end.defaultPrevented, false);
  controller.destroy();
});

test('disabled command is readable but cannot run via Enter or #command-run', () => {
  const calls = [];
  const {doc, input, controller} = makeMounted(() => baseCommands(calls));
  controller.open();
  keydown(input, 'ArrowDown');
  keydown(input, 'ArrowDown'); // draw-gate (disabled)
  const option = doc.getElementById('command-option-2');
  assert.equal(option.getAttribute('aria-disabled'), 'true');
  assert.match(option.textContent, /需要先选择样本/);
  const enter = keydown(input, 'Enter');
  assert.equal(enter.defaultPrevented, true);
  assert.deepEqual(calls, []);
  assert.equal(doc.getElementById('command-dialog').open, true, 'dialog stays open on refused stale/disabled action');
  const runButton = doc.getElementById('command-run');
  assert.equal(runButton.disabled, true);
  runButton.click();
  assert.deepEqual(calls, []);
  controller.destroy();
});

test('shortcut and description render as text', () => {
  const {doc, controller} = makeMounted(() => baseCommands([]));
  controller.open();
  const option = doc.getElementById('command-option-0');
  assert.match(option.textContent, /Ctrl\+O/);
  assert.match(option.textContent, /载入 FCS 文件/);
  const shortcut = option.childNodes.find(n => n.getAttribute && n.getAttribute('class') === 'command-option-shortcut');
  assert.equal(shortcut.textContent, 'Ctrl+O');
  controller.destroy();
});

// ---- IME -------------------------------------------------------------------
test('Enter during IME composition or keyCode 229 does not run', () => {
  const calls = [];
  const {doc, input, controller} = makeMounted(() => baseCommands(calls));
  controller.open();
  const firstActive = input.getAttribute('aria-activedescendant');
  const composingArrow = keydown(input, 'ArrowDown', {isComposing: true, keyCode: 13});
  assert.equal(composingArrow.defaultPrevented, false, 'IME owns ArrowDown default');
  assert.equal(input.getAttribute('aria-activedescendant'), firstActive);
  const arrow229 = keydown(input, 'ArrowUp', {isComposing: false, keyCode: 229});
  assert.equal(arrow229.defaultPrevented, false, 'keyCode 229 yields navigation');
  assert.equal(input.getAttribute('aria-activedescendant'), firstActive);
  typeQuery(input, '打开');
  const composing = keydown(input, 'Enter', {isComposing: true, keyCode: 13});
  assert.equal(composing.defaultPrevented, true);
  const key229 = keydown(input, 'Enter', {isComposing: false, keyCode: 229});
  assert.equal(key229.defaultPrevented, true);
  assert.deepEqual(calls, []);
  assert.equal(doc.getElementById('command-dialog').open, true);
  controller.destroy();
});

// ---- empty result ----------------------------------------------------------
test('zero matches shows #command-empty and count, Enter does nothing', () => {
  const calls = [];
  const {doc, input, controller} = makeMounted(() => baseCommands(calls));
  controller.open();
  typeQuery(input, 'zzz-no-such-command');
  const results = doc.getElementById('command-results');
  assert.equal(results.childNodes.length, 0);
  const empty = doc.getElementById('command-empty');
  assert.equal(empty.hasAttribute('hidden'), false);
  assert.ok(empty.textContent.length > 0);
  assert.match(doc.getElementById('command-count').textContent, /0/);
  assert.equal(input.getAttribute('aria-activedescendant'), null);
  const enter = keydown(input, 'Enter');
  assert.equal(enter.defaultPrevented, true);
  assert.deepEqual(calls, []);
  controller.destroy();
});

// ---- execution / revalidation ---------------------------------------------
test('Enter closes synchronously then runs active command; shortcut shown in count', () => {
  const calls = [];
  const {doc, input, controller} = makeMounted(() => baseCommands(calls));
  controller.open();
  assert.equal(doc.getElementById('command-count').textContent, '共 3 个命令');
  typeQuery(input, '导出');
  assert.equal(doc.getElementById('command-count').textContent, '匹配 1 / 3 个命令');
  const statusAtRun = [];
  let mounted = null;
  const cmds = baseCommands(calls);
  // Wrap run to observe dialog state at call time.
  cmds[1].run = () => {
    statusAtRun.push(mounted.doc.getElementById('command-dialog').open);
    calls.push('export-html');
  };
  controller.destroy();
  mounted = makeMounted(() => cmds);
  mounted.controller.open();
  typeQuery(mounted.input, '导出');
  keydown(mounted.input, 'Enter');
  assert.deepEqual(calls, ['export-html']);
  assert.deepEqual(statusAtRun, [false], 'dialog closed before run()');
  assert.equal(mounted.doc.getElementById('command-dialog').open, false);
  mounted.controller.destroy();
});

test('stale action revalidation: command disabled or removed after render is refused', () => {
  const calls = [];
  let commands = baseCommands(calls);
  const {doc, input, controller} = makeMounted(() => commands);
  controller.open();
  // Disabled after open.
  commands[0].disabled = true;
  keydown(input, 'Enter');
  assert.deepEqual(calls, [], 'disabled after render must not run');
  assert.equal(doc.getElementById('command-option-0').getAttribute('aria-disabled'), 'true');
  // Removed after open: refresh re-reads the list; stale id falls back to the first enabled option.
  commands = commands.filter(c => c.id !== 'open-sample');
  assert.equal(controller.refresh(), true);
  keydown(input, 'Enter');
  assert.deepEqual(calls, ['export-html']);
  controller.destroy();
});

test('revalidation refuses command removed between render and Enter without rerender', () => {
  const calls = [];
  let commands = baseCommands(calls);
  const {input, controller} = makeMounted(() => commands);
  controller.open();
  const before = commands.slice();
  commands = before.filter(c => c.id !== 'open-sample'); // remove, no re-render
  keydown(input, 'Enter');
  assert.deepEqual(calls, [], 'removed command must not run');
  // Fresh list re-rendered so next Enter runs export-html.
  keydown(input, 'Enter');
  assert.deepEqual(calls, ['export-html']);
  controller.destroy();
});

test('run() throw and rejected promise go to onError; destroy() detaches listeners', async () => {
  const {doc, input, controller, errors} = makeMounted(() => [
    {id: 'boom', label: 'Boom', description: '', keywords: [], shortcut: '', disabled: false,
     run: () => { throw new Error('sync-boom'); }},
    {id: 'reject', label: 'Reject', description: '', keywords: [], shortcut: '', disabled: false,
     run: () => Promise.reject(new Error('async-boom'))},
    {id: 'noop', label: 'Noop', description: '', keywords: [], shortcut: '', disabled: false,
     run: () => undefined}
  ]);
  controller.open();
  keydown(input, 'Enter');
  assert.equal(errors.length, 1);
  assert.match(String(errors[0].message), /sync-boom/);
  assert.equal(doc.getElementById('command-dialog').open, false);

  controller.open();
  keydown(input, 'ArrowDown');
  keydown(input, 'Enter');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(errors.length, 2);
  assert.match(String(errors[1].message), /async-boom/);

  controller.destroy();
  assert.equal(doc.getElementById('command-dialog'), null, 'dialog removed from document');
  const target = doc.getElementById;
  assert.ok(target, 'document still usable after destroy');
});

test('#command-run executes the active enabled option', () => {
  const calls = [];
  const {doc, controller} = makeMounted(() => baseCommands(calls));
  controller.open();
  const runButton = doc.getElementById('command-run');
  assert.equal(runButton.disabled, false);
  runButton.click();
  assert.deepEqual(calls, ['open-sample']);
  assert.equal(doc.getElementById('command-dialog').open, false);
  controller.destroy();
});

// ---- injection -------------------------------------------------------------
test('markup in label/description/shortcut is rendered as text, never HTML', () => {
  const payload = '<img src=x onerror="globalThis.__pwned=1"> & <b>bold</b>';
  const calls = [];
  const {doc, input, controller} = makeMounted(() => [
    {id: 'xss', label: payload, description: '<script>bad()</script>', keywords: ['<em>'], shortcut: '<i>x</i>', disabled: false, run: () => calls.push('xss')}
  ]);
  controller.open();
  typeQuery(input, '<script>');
  const option = doc.getElementById('command-option-0');
  assert.equal(option.childNodes.length, 2, 'only .command-option-copy and shortcut spans created');
  assert.equal(option.childNodes[0].childNodes.length, 2);
  assert.equal(option.childNodes[0].childNodes[0].textContent, payload);
  assert.equal(option.childNodes[0].childNodes[0].childNodes.length, 0, 'no parsed markup children');
  assert.equal(option.childNodes[0].childNodes[1].textContent, '<script>bad()</script>');
  assert.equal(option.childNodes[1].textContent, '<i>x</i>');
  assert.equal(globalThis.__pwned, undefined);
  controller.destroy();
});

test('refresh re-reads commands while open; closed refresh is a no-op', () => {
  let commands = baseCommands([]);
  const {doc, controller} = makeMounted(() => commands);
  assert.equal(controller.refresh(), false, 'closed refresh does nothing');
  controller.open();
  commands = [{id: 'new', label: '新命令', description: '', keywords: [], shortcut: '', disabled: false, run: () => {}}];
  assert.equal(controller.refresh(), true);
  assert.equal(doc.getElementById('command-results').childNodes.length, 1);
  assert.match(doc.getElementById('command-option-0').textContent, /新命令/);
  controller.destroy();
});

test('typing re-reads getCommands on every input refresh', () => {
  let commands = baseCommands([]);
  const {input, controller} = makeMounted(() => commands);
  controller.open();
  commands = [{id: 'fresh', label: '新命令', description: '', keywords: [], shortcut: '', disabled: false, run: () => {}}];
  typeQuery(input, '新命令');
  const options = input.ownerDocument.getElementById('command-results').childNodes;
  assert.equal(options.length, 1);
  assert.match(options[0].textContent, /新命令/);
  controller.destroy();
});

// ---- runner ----------------------------------------------------------------
(async () => {
  let passed = 0;
  for (const {name, fn} of tests) {
    try {
      await fn();
      passed += 1;
      console.log('ok - ' + name);
    } catch (error) {
      console.error('FAIL - ' + name);
      console.error(error && error.stack || error);
      process.exitCode = 1;
    }
  }
  console.log('Workbench UI contracts: ' + passed + '/' + tests.length + ' passed');
  if (passed !== tests.length) process.exitCode = 1;
})();
