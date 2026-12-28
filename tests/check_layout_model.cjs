'use strict';

// Pure layout-document contracts. No DOM and no file writes.
// Usage: node check_layout_model.cjs [assets/report]
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const L = require(path.join(dir, 'layout-model.js'));

const tests = [];
const test = (id, fn) => tests.push({id, fn});

test('layout.create-and-add-items', () => {
  const layout = L.createLayout({groupId: 'g1', name: '主图', page: L.pageSize('a4', 'portrait', 30)});
  assert.equal(layout.page.w, 794);
  assert.equal(layout.page.h, 1123);
  const first = L.addItem(layout, 'figure', {plot: {gate: 'root', x: 'FSC-A', y: 'SSC-A'}}).layout;
  const second = L.addItem(first, 'stat', {gate: 'CD4', metric: 'percent_parent'}).layout;
  assert.equal(second.items.length, 2);
  assert.ok(second.items[1].z > second.items[0].z, 'new items land on top');
  assert.equal(second.items[0].sample, 'current');
  assert.equal(L.addItem(layout, 'figure', {}).layout.items[0].plot.gate, 'root');
});

test('layout.z-order-and-removal', () => {
  let layout = L.createLayout({groupId: 'g1'});
  for (const gate of ['a', 'b', 'c']) layout = L.addItem(layout, 'figure', {plot: {gate}}).layout;
  const ids = layout.items.map(item => item.id);
  let next = L.raise(layout, [ids[0]], 'front');
  assert.deepEqual(next.items.slice().sort((x, y) => x.z - y.z).map(item => item.plot.gate), ['b', 'c', 'a']);
  next = L.raise(layout, [ids[2]], 'back');
  assert.deepEqual(next.items.slice().sort((x, y) => x.z - y.z).map(item => item.plot.gate), ['c', 'a', 'b']);
  next = L.stepZ(layout, [ids[0]], 1);
  assert.deepEqual(next.items.slice().sort((x, y) => x.z - y.z).map(item => item.plot.gate), ['b', 'a', 'c']);
  next = L.removeItems(layout, [ids[1]]);
  assert.deepEqual(next.items.map(item => item.plot.gate), ['a', 'c']);
});

test('layout.snap-grid-and-guides', () => {
  const snapped = L.snapRect({id: 'x', x: 103, y: 47, w: 100, h: 60}, {page: {w: 1000, h: 800}, grid: 10, others: []});
  assert.equal(snapped.x, 100);
  assert.equal(snapped.y, 50);
  const guided = L.snapRect({id: 'x', x: 204, y: 300, w: 100, h: 60},
    {page: {w: 1000, h: 800}, grid: 10, others: [{id: 'y', x: 200, y: 0, w: 50, h: 50}]});
  assert.equal(guided.x, 200, 'left edges align within the threshold');
  assert.ok(guided.guides.some(line => line.axis === 'x' && line.position === 200));
  const priority = L.snapRect({x: 204, y: 304, w: 100, h: 60},
    {page: {w: 1000, h: 800}, grid: 10, others: [{x: 205, y: 0, w: 50, h: 50}]});
  assert.equal(priority.x, 205, 'alignment wins even when its target is not on the grid');
  assert.ok(priority.guides.some(line => line.axis === 'x' && line.position === 205));
  const block = L.snapRect({x: .49, y: .6, w: .2, h: .2},
    {grid: .1, others: [{x: .5, y: .1, w: .2, h: .2}]});
  assert.equal(block.x, .5, 'items without ids can snap to a block edge');
  const disabled = L.snapRect({x: 204, y: 304, w: 100, h: 60},
    {grid: 0, guides: false, others: [{x: 205, y: 0, w: 50, h: 50}]});
  assert.deepEqual([disabled.x, disabled.y, disabled.guides], [204, 304, []], 'disabled snapping does not alter position');
});

test('layout.align-distribute-size', () => {
  let layout = L.createLayout({groupId: 'g1'});
  const boxes = [{x: 10, y: 10, w: 100, h: 60}, {x: 180, y: 90, w: 80, h: 40}, {x: 400, y: 200, w: 120, h: 80}];
  for (const box of boxes) layout = L.addItem(layout, 'figure', box).layout;
  const ids = layout.items.map(item => item.id);
  let next = L.alignItems(layout, ids, 'left');
  assert.deepEqual(next.items.map(item => item.x), [10, 10, 10]);
  next = L.alignItems(layout, ids, 'top');
  assert.deepEqual(next.items.map(item => item.y), [10, 10, 10]);
  next = L.distributeItems(layout, ids, 'x');
  const sorted = next.items.slice().sort((a, b) => a.x - b.x);
  const gaps = sorted.slice(1).map((item, index) => item.x - (sorted[index].x + sorted[index].w));
  assert.ok(Math.abs(gaps[0] - gaps[1]) < 0.01, 'equal gaps, got ' + JSON.stringify(gaps));
  next = L.sameSize(layout, ids, 'both');
  assert.ok(next.items.every(item => item.w === 100 && item.h === 60 || !ids.includes(item.id)));
});

test('layout.letters-follow-reading-order', () => {
  const items = [{id: 'c', x: 400, y: 300}, {id: 'a', x: 10, y: 10}, {id: 'b', x: 300, y: 12}, {id: 'd', x: 20, y: 320}];
  assert.deepEqual(L.readingOrder(items).map(item => item.id), ['a', 'b', 'd', 'c'], 'same band sorts by x');
  assert.deepEqual(L.lettersFor(3), ['A', 'B', 'C']);
  assert.deepEqual(L.lettersFor(2, 25), ['Z', 'AA']);
});

test('layout.block-grid-and-connectors', () => {
  const blocks = L.blockGrid(4, {w: 200, h: 150, gap: 20});
  assert.deepEqual(blocks.map(block => [block.x, block.y]), [[0, 0], [220, 0], [0, 170], [220, 170]]);
  const curve = L.connectorPath({x: 100, y: 50, w: 100}, {x: 400, y: 400});
  assert.match(curve, /^M 100 50 C /);
  const detour = L.routeConnector({x: 20, y: 20}, {x: 420, y: 320}, {style: 'curve', obstacles: [{x: 150, y: 0, w: 90, h: 220}]});
  assert.match(detour, /\sC\s/, 'a routed curve uses smooth cubic corners instead of rounded elbows');
  assert.match(detour, /^M 20 20 L 20 302 C /, 'an obstacle route bends at the detour instead of hooking at its start');
  const elbow = L.connectorPath({x: 100, y: 50}, {x: 400, y: 400}, {style: 'elbow'});
  assert.equal(elbow, 'M 100 50 L 100 225 L 400 225 L 400 400');
  // The layout canvas is unbounded, so connector endpoints may be negative.
  assert.match(L.connectorPath({x: -120, y: -80, w: 100}, {x: -20, y: -240}), /^M -120 -80 C /,
    'connectorPath accepts negative canvas coordinates');
  assert.match(L.routeConnector({x: -120, y: -80}, {x: -20, y: -240},
    {style: 'curve', toNormal: {x: 0, y: 1}, parentRect: {x: -200, y: -200, w: 100, h: 100}}), /^M -120 -80/,
    'routeConnector accepts negative canvas coordinates');
});

test('layout.curve-connector-crosses-parent-frame-exit', () => {
  const path = L.routeConnector({x: 70, y: 50}, {x: 300, y: 50}, {
    style: 'curve', parentRect: {x: 0, y: 0, w: 100, h: 100}
  });
  assert.equal(path, 'M 70 50 L 100 50 L 300 50', 'a straight run still crosses the parent frame before the child plot');
  const turning = L.routeConnector({x: 70, y: 35}, {x: 300, y: 180}, {
    style: 'curve', parentRect: {x: 0, y: 0, w: 100, h: 100}, obstacles: [{x: 140, y: 80, w: 80, h: 100}]
  });
  assert.match(turning, /^M 70 35 L /, 'a turning route leaves the gate along the frame exit');
  assert.match(turning, /\sC\s/, 'the turn into the route is rounded');
  assert.match(turning, / 300 180$/, 'the route still reaches the child plot boundary');
});

test('layout.curve-connector-enters-the-frame-square', () => {
  const path = L.routeConnector({x: 70, y: 35}, {x: 300, y: 62}, {
    style: 'curve', parentRect: {x: 0, y: 0, w: 100, h: 100}, toNormal: {x: 0, y: -1}
  });
  assert.match(path, / L 300 62$/, 'the line drops onto the top frame instead of running along it');
  const side = L.routeConnector({x: 70, y: 35}, {x: 320, y: 180}, {
    style: 'curve', parentRect: {x: 0, y: 0, w: 100, h: 100}, toNormal: {x: 1, y: 0}
  });
  assert.match(side, / L 320 180$/, 'a right-side entry stays square too');
});

test('layout.elbow-route-output-remains-unchanged', () => {
  const path = L.routeConnector({x: 10, y: 50}, {x: 300, y: 50}, {
    style: 'elbow', parentRect: {x: 0, y: 0, w: 40, h: 100}
  });
  assert.equal(path, 'M 10 50 L 300 50');
});

test('layout.resizeRect-keeps-aspect-for-all-handles', () => {
  const source = {x: 100, y: 80, w: 200, h: 100};
  for (const handle of ['e', 'w', 'n', 's', 'se', 'nw']) {
    const resized = L.resizeRect(source, handle, handle.includes('w') || handle.includes('e') ? 40 : 0, handle.includes('n') || handle.includes('s') ? 30 : 0, 2, 24);
    assert.ok(Math.abs(resized.w / resized.h - 2) < 1e-8, handle + ' keeps aspect');
    assert.ok(resized.w >= 24 && resized.h >= 24);
  }
  const nw = L.resizeRect(source, 'nw', 30, 20, 2, 24);
  assert.equal(nw.x + nw.w, source.x + source.w, 'NW keeps right edge');
  assert.equal(nw.y + nw.h, source.y + source.h, 'NW keeps bottom edge');
});

test('layout.connector-routing-accepts-plot-boundary', () => {
  const path = L.routeConnector({x: 10, y: 50}, {x: 300, y: 50}, {
    style: 'elbow', parentRect: {x: 0, y: 0, w: 40, h: 100}, obstacles: []
  });
  assert.match(path, /^M 10 50/);
  assert.match(path, /300 50$/);
});

test('layout.connector-routing-stays-outside-obstacles', () => {
  const path = L.routeConnector({x: 10, y: 50}, {x: 300, y: 50}, {
    style: 'elbow', parentRect: {x: 0, y: 0, w: 40, h: 100},
    obstacles: [{x: 130, y: 20, w: 40, h: 60}], clearance: 10
  });
  assert.match(path, /^M /);
  assert.doesNotMatch(path, / 130 50 /, 'route should not enter the obstacle center line');
});

test('layout.template-match-by-gate-name', () => {
  let layout = L.createLayout({groupId: 'g1'});
  layout = L.addItem(layout, 'figure', {plot: {gate: 'CD4'}}).layout;
  layout = L.addItem(layout, 'figure', {plot: {gate: 'CD8'}}).layout;
  layout = L.addItem(layout, 'figure', {plot: {gate: 'root'}}).layout;
  const matched = L.matchTemplate(layout, {gateNames: new Map([['CD4', 'T-CD4']])});
  assert.deepEqual(matched.items.map(item => item.plot.gate), ['T-CD4', 'root', 'root']);
  assert.equal(matched.unresolved.length, 1);
  assert.equal(matched.items[1].missingGate, 'CD8');
});

test('layout.normalize-drops-unknown-groups-and-styles', () => {
  const good = L.createLayout({groupId: 'g1', id: 'layout-1'});
  const value = {version: 1, items: [good,
    {...good, id: 'layout-2', groupId: 'gone'},
    {...good, id: 'layout-3', page: {w: -5}}]};
  const cleaned = L.normalizeLayouts(value, {groupIds: new Set(['g1'])});
  assert.deepEqual(cleaned.items.map(item => item.id), ['layout-1']);
  assert.equal(L.normalizeLayouts({version: 9, items: [good]}).items.length, 0, 'unknown version is dropped whole');
  const styled = L.normalizeLayouts({version: 1, items: [{...good, items: [
    {id: 'figure-1', kind: 'figure', x: 0, y: 0, w: 10, h: 10, style: {axisSize: 14, axisColor: '#ff0000', tickSize: 9}}]}]});
  assert.equal(styled.items[0].items[0].style.axisSize, 14);
  assert.equal(styled.items[0].items[0].style.axisColor, '#ff0000');
  assert.equal(styled.items[0].items[0].style.tickColor, '');
});

test('layout.background-and-gate-name-options', () => {
  const made = L.createLayout({groupId: 'g1', id: 'layout-options'});
  assert.equal(made.page.background, 'white');
  assert.equal(made.options.showGateNames, true);
  assert.equal(made.options.figureBackground, true);
  const cleaned = L.normalizeLayouts({version: 1, items: [{...made,
    page: {...made.page, background: 'transparent'}, options: {...made.options, showGateNames: false, figureBackground: false}}]},
    {groupIds: new Set(['g1'])});
  assert.equal(cleaned.items[0].page.background, 'transparent');
  assert.equal(cleaned.items[0].options.showGateNames, false);
  assert.equal(cleaned.items[0].options.figureBackground, false);
});

test('layout.stat-display-settings-survive-normalization', () => {
  const layout = {...L.createLayout({groupId: 'g1', id: 'layout-display'}), items: [{id: 'stat-1', kind: 'stat', x: 0, y: 0, w: 160, h: 24,
    gate: 'Gate3', metric: 'median', channel: 'GFP-A', denominator: 'root', digits: 1,
    display: {showGate: false, showChannel: true, label: 'T cells', valueMode: 'dynamic', intensityDigits: 2}}]};
  const cleaned = L.normalizeLayouts({version: 1, items: [layout]}, {groupIds: new Set(['g1'])});
  const stat = cleaned.items[0].items[0];
  assert.equal(stat.display.showGate, false);
  assert.equal(stat.display.showChannel, true);
  assert.equal(stat.display.label, 'T cells');
  assert.equal(stat.display.intensityDigits, 2);
  assert.equal(stat.gate, 'Gate3', 'display edits must not change scientific gate binding');
});

test('layout.normalize-keeps-blocks-and-drops-orphans', () => {
  const layout = {...L.createLayout({groupId: 'g1', id: 'layout-9'}),
    applied: {at: 3, blocks: [{entryId: 'e1', x: 0, y: 0, w: 300, h: 300, z: 1},
      {entryId: 'gone', x: 0, y: 0, w: 300, h: 300, z: 2}]}};
  const cleaned = L.normalizeLayouts({version: 1, items: [layout]}, {groupIds: new Set(['g1']), entryIds: new Set(['e1'])});
  assert.deepEqual(cleaned.items[0].applied.blocks.map(block => block.entryId), ['e1']);
});

test('layout.normalize-keeps-negative-sample-grid-gaps', () => {
  const layout = {...L.createLayout({groupId: 'g1', id: 'layout-gap'}),
    applied: {at: 3, grid: {rows: 2, cols: 2, gapX: -80, gapY: -120},
      blocks: [{entryId: 'e1', x: 0, y: 0, w: 300, h: 300, z: 1}]}};
  const cleaned = L.normalizeLayouts({version: 1, items: [layout]}, {groupIds: new Set(['g1']), entryIds: new Set(['e1'])});
  assert.equal(cleaned.items[0].applied.grid.gapX, -80, 'negative column gaps survive normalization');
  assert.equal(cleaned.items[0].applied.grid.gapY, -120, 'negative row gaps survive normalization');
});

(async () => {
  let passed = 0;
  for (const {id, fn} of tests) {
    try { fn(); passed++; console.log('PASS ' + id); }
    catch (error) { console.error('FAIL ' + id + '\n' + (error.stack || error)); }
  }
  console.log(`Layout model contracts: ${passed}/${tests.length} passed`);
  process.exitCode = passed === tests.length ? 0 : 1;
})();
