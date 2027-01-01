'use strict';
// Run with node tests/check_layout_hotfix.cjs [assets/report].
const assert = require('node:assert/strict');
const path = require('node:path');
const {createHarness} = require('./facs15_contract_harness.cjs');
const assets = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));

async function editor() {
  const h = createHarness(assets, {ids: ['s1', 's2', 's3', 's4']});
  await h.setup();
  h.app.useRealDrawer();
  h.doc.createElementNS ||= (_ns, tag) => h.doc.createElement(tag);
  h.app.state.ui.drawer = 'layout';
  await h.app.renderDrawer();
  await h.settle();
  h.find = selector => h.element('drawer-content').querySelector(selector);
  h.click = async selector => { h.find(selector).click(); await h.settle(); };
  h.history = async action => { h.app.history(action); await h.settle(); };
  return h;
}

async function createUndo() {
  const h = await editor(), first = h.app.state.ui.layoutId;
  const group = h.app.state.layouts.items[0].groupId;
  await h.click('.layout-new');
  const second = h.app.state.ui.layoutId;
  assert.notEqual(first, second);
  assert.equal(h.app.state.layouts.items.length, 2);
  await h.history('undo');
  assert.equal(h.app.state.layouts.items.length, 1, 'undo must remove the new layout');
  assert.equal(h.app.state.ui.layoutByGroup[group], first);
  await h.history('redo');
  assert.equal(h.app.state.layouts.items.length, 2);
  assert.equal(h.app.state.ui.layoutByGroup[group], second);
}

async function switchUndo() {
  const h = await editor(), first = h.app.state.ui.layoutId;
  const group = h.app.state.layouts.items[0].groupId;
  await h.click('.layout-new');
  const second = h.app.state.ui.layoutId, picker = h.find('.layout-layout-select');
  picker.value = first;
  await h.fire(picker, 'change');
  await h.settle();
  assert.equal(h.app.state.ui.layoutByGroup[group], first);
  await h.history('undo');
  assert.equal(h.app.state.ui.layoutByGroup[group], second, 'undo must restore the previous layout for this group');
  assert.equal(h.app.state.ui.layoutId, second);
  await h.history('redo');
  assert.equal(h.app.state.ui.layoutByGroup[group], first);
  assert.equal(h.app.state.ui.layoutId, first);
}

async function gapAfterResize() {
  const h = await editor();
  await h.click('.layout-mode-samples');
  const layout = () => h.app.state.layouts.items[0];
  const applied = () => layout().applied;
  const initialWidth = applied().blocks[0].w;
  const canvas = h.find('.layout-canvas'), grip = h.find('.layout-block .layout-handle-se');
  h.doc.dispatchSync(grip, 'pointerdown', {pointerId: 1, clientX: 40, clientY: 40, button: 0});
  h.doc.dispatchSync(canvas, 'pointermove', {pointerId: 1, clientX: 110, clientY: 110});
  h.doc.dispatchSync(canvas, 'pointerup', {pointerId: 1, clientX: 110, clientY: 110});
  await h.settle();
  assert.ok(applied().blocks[0].w > initialWidth, 'pointer resize must enlarge the first sample block');
  await h.click('[data-inspector-tab="arrange"]');
  const prior = JSON.stringify(applied());
  const firstWidth = () => parseFloat(h.find('.layout-block').style.width);
  const width = firstWidth(), gap = h.find('.layout-grid-gap-x');
  gap.value = '47';
  await h.fire(gap, 'input');
  assert.equal(JSON.stringify(applied()), prior, 'preview must not touch the document');
  assert.equal(firstWidth(), width, 'preview must preserve the resized block');
  await h.fire(gap, 'keydown', {key: 'Escape'});
  assert.equal(firstWidth(), width);
  gap.value = '47';
  await h.fire(gap, 'input');
  await h.fire(gap, 'keydown', {key: 'Enter'});
  await h.settle();
  const {blocks, grid} = applied(), before = JSON.parse(prior);
  assert.equal(blocks[0].w, before.blocks[0].w, 'gap commit must preserve the resized block');
  assert.equal(blocks[0].h, before.blocks[0].h);
  assert.equal(grid.gapX, 47);
  const page = layout().page;
  const dx = (blocks[1].x - blocks[0].x - blocks[0].w) * (page.w - 2 * page.margin);
  const dy = (blocks[grid.cols].y - blocks[0].y - blocks[0].h) * (page.h - 2 * page.margin);
  assert.ok(Math.abs(dx - 47) < 1e-6 && Math.abs(dy - grid.gapY) < 1e-6, 'gaps must use the widest column and tallest row');
  await h.history('undo');
  assert.deepEqual(JSON.parse(JSON.stringify(applied())), before);
  await h.history('redo');
  assert.equal(applied().grid.gapX, 47);
  assert.equal(applied().blocks[0].w, before.blocks[0].w);
}

(async () => {
  for (const test of [createUndo, switchUndo, gapAfterResize]) {
    try { await test(); console.log('PASS', test.name); }
    catch (error) { console.error('FAIL', test.name, error); process.exitCode = 1; }
  }
})();
