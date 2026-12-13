'use strict';

// Offline workbench contracts for the 统计绘图 tab. Uses the real app, worker,
// stats module and DOM harness; no network, no file writes.
// Usage: node check_html_stats.cjs <assets/report>
const assert = require('node:assert/strict');
const path = require('node:path');
const {createHarness, plan, scriptBody} = require('./facs15_contract_harness.cjs');

const assetDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const tests = [];
const test = (name, fn) => tests.push({name, fn});
const gate = {id: 'P', parent: 'root', type: 'rectangle', space: 'raw', dimensions: [{channel: 'X', min: 0, max: 100}]};
const ids = ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'];

function split(h, groups) {
  const w = h.app.state.workspace, first = w.groups[0];
  const names = Object.keys(groups);
  first.name = names[0];
  for (const name of names) {
    let g = w.groups.find(x => x.name === name);
    if (!g) {
      g = {id: 'group_' + name, name, collapsed: false,
        plan: JSON.parse(JSON.stringify(first.plan)),
        view: JSON.parse(JSON.stringify(first.view || {}))};
      w.groups.push(g);
    }
    for (const id of groups[name]) {
      const entry = w.entries.find(x => x.id === id);
      if (entry) entry.groupId = g.id;
    }
  }
  return w;
}

async function openStats(h) {
  h.app.setTab('stats');
  await h.waitFor(() => h.element('drawer-content').querySelector('.stats-toolbar'));
  return h.element('drawer-content').querySelector('.stats-view');
}

async function makeHarness(options = {}) {
  const h = createHarness(assetDir, {ids, plan: plan([gate]), ...options});
  await h.setup();
  h.app.useRealDrawer();
  if (options.scope !== false) h.app.state.ui.statsOptions.scope = options.scope || 'condition';
  return h;
}

test('default scope shows current-group samples with a bar chart', async () => {
  const h = await makeHarness({scope: false});
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  const view = await openStats(h);
  assert.equal(h.app.state.ui.statsOptions.scope, 'sample');
  assert.equal(h.element('stats-scope').querySelector('option[selected]').getAttribute('value'), 'sample');
  assert.equal(view.querySelector('.stats-samples').querySelector('tbody').children.length, 3);
  assert.ok(!view.querySelector('.stats-summary-table'), 'sample scope uses the per-sample table, not a condition summary');
  assert.match(view.textContent, /当前组样本视图/);
  assert.ok(!view.querySelector('.stats-tests'), 'sample scope must not render a test table');
  assert.match(view.querySelector('.stats-chart svg').getAttribute('data-stat-chart'), /bar/);
});

test('sample grouping input puts replicates on the same x category', async () => {
  const h = await makeHarness({scope: false});
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  await openStats(h);
  const setGroup = async (entry, label) => {
    const input = h.element('drawer-content').querySelector('input[data-entry="' + entry + '"][data-stats-field="group"]');
    assert.ok(input, 'group input for ' + entry);
    input.value = label;
    await h.fire(input, 'change');
  };
  await setGroup('a1', 'rep');
  await setGroup('a2', 'rep');
  const view = h.element('drawer-content').querySelector('.stats-view');
  const svg = view.querySelector('.stats-chart svg');
  assert.match(svg.textContent, /rep \(n=2\)/);
  assert.match(svg.textContent, /a3\.fcs \(n=1\)/);
  assert.equal(h.app.state.ui.statsDesign.a1.group, 'rep');
  assert.equal(view.querySelector('.stats-samples').querySelector('tbody').children.length, 3);
});

test('stats tab renders chart, summary, tests and per-sample table', async () => {
  const h = await makeHarness();
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  const view = await openStats(h);
  assert.ok(view.querySelector('.stats-chart svg[role="img"]'), 'chart must expose an accessible SVG');
  assert.ok(view.querySelector('.stats-chart svg title'), 'chart must have a title');
  assert.equal(view.querySelector('.stats-summary-table').querySelector('tbody').children.length, 2);
  assert.equal(view.querySelector('.stats-samples').querySelector('tbody').children.length, 6);
  assert.ok(view.querySelector('.stats-tests'), 'two conditions with n>=3 must show a test');
  assert.match(view.querySelector('.stats-note').textContent, /事件不是生物学重复/);
  assert.equal(view.querySelector('input[data-entry="a1"][data-stats-field="condition"]').value, 'A');
});

test('tab labels and focus mode match the drawing views', async () => {
  const h = await makeHarness();
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  assert.equal(h.doc.getElementById('tab-stats').textContent, '统计绘图');
  assert.equal(h.doc.getElementById('tab-merged').textContent, '合并绘图');
  await openStats(h);
  assert.ok(h.doc.querySelector('.analysis-pane').classList.contains('is-data-view'), '统计绘图 must take over the analysis pane');
  h.app.setTab('merged');
  await h.settle();
  assert.ok(h.doc.querySelector('.analysis-pane').classList.contains('is-data-view'), '合并绘图 must take over the analysis pane');
  h.app.setTab('strategy');
  await h.settle();
  assert.ok(!h.doc.querySelector('.analysis-pane').classList.contains('is-data-view'), 'leaving the drawing views must restore the normal pane');
});

test('multiple metrics render separate charts and an overlay', async () => {
  const h = await makeHarness();
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  await openStats(h);
  const root = h.element('drawer-content');
  root.querySelector('[data-stats-metric="percent_parent"]').checked = true;
  let box = root.querySelector('[data-stats-metric="median"]');
  box.checked = true;
  await h.fire(box, 'change');
  assert.equal(h.app.state.ui.statsOptions.metrics.join('|'), 'percent_parent|median');
  let view = h.element('drawer-content').querySelector('.stats-view');
  assert.equal(view.querySelectorAll('.stats-chart-card').length, 2);
  assert.equal(view.querySelector('.stats-summary-table').querySelector('tbody').children.length, 4);
  assert.match(view.querySelector('.stats-summary-table').querySelector('thead').textContent, /指标/);
  assert.match(view.querySelector('.stats-tests').textContent, /指标/);
  const sampleHead = view.querySelector('.stats-samples').querySelector('thead').textContent;
  assert.match(sampleHead, /% 父门/);
  assert.match(sampleHead, /Median/);
  const overlay = view.querySelector('#stats-multi-chart');
  overlay.value = 'overlay';
  await h.fire(overlay, 'change');
  view = h.element('drawer-content').querySelector('.stats-view');
  assert.ok(view.querySelector('.stats-chart svg[data-stat-chart="multi"]'));
});

test('condition edit persists and regroups conditions', async () => {
  const h = await makeHarness();
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  await openStats(h);
  const input = h.element('drawer-content').querySelector('input[data-entry="b1"][data-stats-field="condition"]');
  input.value = 'Treated';
  await h.fire(input, 'change');
  assert.equal(h.app.state.ui.statsDesign.b1.condition, 'Treated');
  const view = h.element('drawer-content').querySelector('.stats-view');
  assert.equal(view.querySelector('input[data-entry="b1"][data-stats-field="condition"]').value, 'Treated');
  assert.equal(view.querySelector('.stats-summary-table').querySelector('tbody').children.length, 3);
});

test('excluding samples drops below n=3 and suppresses tests', async () => {
  const h = await makeHarness();
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  await openStats(h);
  for (const id of ['b1', 'b2']) {
    const box = h.element('drawer-content').querySelector('input[data-entry="' + id + '"][data-stats-field="exclude"]');
    box.checked = true;
    await h.fire(box, 'change');
  }
  const view = h.element('drawer-content').querySelector('.stats-view');
  assert.ok(h.app.state.ui.statsDesign.b1.exclude && h.app.state.ui.statsDesign.b2.exclude);
  assert.equal(view.querySelector('.stats-summary-table').querySelector('tbody').children.length, 2);
  assert.ok(!view.querySelector('.stats-tests'), 'n<3 must not produce a test table');
  assert.match(view.textContent, /样本数不足|未做检验/);
});

test('same-source copies are deduped and cross-condition sources are excluded', async () => {
  const h = await makeHarness();
  const w = split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  const gA = w.groups.find(g => g.name === 'A'), gB = w.groups.find(g => g.name === 'B');
  w.entries.push({id: 'a1copy', sourceId: 'a1', name: 'a1 copy', groupId: gA.id});
  let view = await openStats(h);
  let rows = [...view.querySelector('.stats-samples').querySelector('tbody').children];
  assert.equal(rows.length, 7);
  assert.ok(rows.some(r => /同源副本/.test(r.textContent)));
  assert.equal(view.querySelector('.stats-summary-table').querySelector('tbody').children[0].children[1].textContent, '3');

  // Same physical source in two conditions is a design conflict, not n+1.
  w.entries.push({id: 'a1inB', sourceId: 'a1', name: 'a1 in B', groupId: gB.id});
  h.app.state.ui.statsDesign = {};
  view = await openStats(h);
  assert.match(view.textContent, /同一来源出现在多个条件/);
  const summary = [...view.querySelector('.stats-summary-table').querySelector('tbody').children].map(r => [r.children[0].textContent, r.children[1].textContent]);
  assert.deepEqual(summary, [['A', '2'], ['B', '3']]);
});

test('paired mode accepts complete pairs and reports Wilcoxon', async () => {
  const h = await makeHarness();
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  await openStats(h);
  for (const id of ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']) {
    const input = h.element('drawer-content').querySelector('input[data-entry="' + id + '"][data-stats-field="pair"]');
    input.value = 'p' + id.slice(1);
    await h.fire(input, 'change');
  }
  const paired = h.element('stats-paired');
  paired.checked = true;
  await h.fire(paired, 'change');
  const view = h.element('drawer-content').querySelector('.stats-view');
  assert.match(view.textContent, /Wilcoxon 符号秩/);
  assert.ok(h.app.state.ui.statsDesign.a1.pair === 'p1' && h.app.state.ui.statsDesign.b1.pair === 'p1');
});

test('CSV and SVG exports carry the current selection', async () => {
  const h = await makeHarness();
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  await openStats(h);
  await h.fire(h.element('stats-values-csv'), 'click');
  const values = h.downloads.findLast(d => /_stats_values\.csv$/.test(d.filename));
  assert.ok(values, 'values CSV must download');
  assert.match(String(values.value), /condition,pair,exclude/);
  await h.fire(h.element('stats-tests-csv'), 'click');
  assert.ok(h.downloads.findLast(d => /_stats_tests\.csv$/.test(d.filename)));
  await h.fire(h.element('stats-svg'), 'click');
  const svg = h.downloads.findLast(d => /_stats\.svg$/.test(d.filename));
  assert.ok(svg);
  assert.match(String(svg.value), /<svg[^>]+role="img"/);
});

test('stats design and options survive a saved HTML round trip', async () => {
  const h = await makeHarness();
  split(h, {A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3']});
  await openStats(h);
  const input = h.element('drawer-content').querySelector('input[data-entry="b1"][data-stats-field="condition"]');
  input.value = 'Treated 2';
  await h.fire(input, 'change');
  const saved = await h.saveHTML();
  const state = JSON.parse(scriptBody(saved, 'facs-state'));
  assert.equal(state.ui.statsDesign.b1.condition, 'Treated 2');
  assert.equal(state.ui.statsOptions.metric, 'percent_parent');
  assert.equal(state.ui.statsOptions.gate, 'root');
});

test('old reports without stats UI state get safe defaults', async () => {
  const h = createHarness(assetDir, {ids, plan: plan([gate]), ui: {sampleId: 'a1', parent: 'root', selected: 'root', x: 'X', y: 'Y'}});
  await h.setup();
  assert.equal(h.app.state.ui.statsOptions.metric, 'percent_parent');
  assert.equal(h.app.state.ui.statsOptions.gate, 'root');
  assert.equal(Object.keys(h.app.state.ui.statsDesign).length, 0);
});

(async () => {
  let passed = 0;
  for (const {name, fn} of tests) {
    try {
      await fn();
      passed++;
      console.log('ok ' + name);
    } catch (error) {
      console.error('not ok ' + name + '\n' + (error && error.stack || error));
      process.exitCode = 1;
    }
  }
  console.log('FACS stats contracts: ' + passed + '/' + tests.length + ' passed');
})();
