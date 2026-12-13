'use strict';

// Workbench group plan chips: compensation/gate badges and cross-group apply.
// Usage: node check_html_group_chips.cjs <assets/report>
const assert = require('node:assert/strict');
const path = require('node:path');
const {createHarness, plan} = require('./facs15_contract_harness.cjs');

const assetDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const tests = [];
const test = (name, fn) => tests.push({name, fn});
const gate = {id: 'P', parent: 'root', type: 'rectangle', space: 'raw', dimensions: [{channel: 'X', min: 0, max: 100}]};
const ids = ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'];

function split(h) {
  const w = h.app.state.workspace, first = w.groups[0];
  first.name = 'A';
  const b = {id: 'group_B', name: 'B', collapsed: false,
    plan: JSON.parse(JSON.stringify(first.plan)),
    view: JSON.parse(JSON.stringify(first.view || {}))};
  w.groups.push(b);
  for (const id of ['b1', 'b2', 'b3']) w.entries.find(e => e.id === id).groupId = b.id;
  return {a: first, b};
}

async function makeHarness() {
  const h = createHarness(assetDir, {ids, plan: plan([gate])});
  await h.setup();
  h.app.useRealDrawer();
  const groups = split(h);
  await h.app.refresh();
  await h.settle();
  return {h, ...groups};
}

test('group header exposes draggable gate and compensation chips', async () => {
  const {h, a} = await makeHarness();
  let gates = h.element('sample-list').querySelector('[data-plan-chip="gates"][data-group-id="' + a.id + '"]');
  assert.ok(gates);
  assert.match(gates.textContent, /1 个门/);
  a.plan.compensation = {detectors: ['X', 'Y'], matrix: [[1, 0], [0, 1]]};
  await h.app.refresh();
  await h.settle();
  const comp = h.element('sample-list').querySelector('[data-plan-chip="compensation"][data-group-id="' + a.id + '"]');
  assert.ok(comp, 'compensated source must expose a compensation chip');
  assert.match(comp.textContent, /已补偿/);
  assert.equal(gates.textContent.trim(), '1 个门');
});

test('different custom compensation matrices get different chip colors', async () => {
  const {h, a, b} = await makeHarness();
  a.plan.compensation = {detectors: ['X', 'Y'], matrix: [[1, 0], [0, 1]]};
  b.plan.compensation = {detectors: ['X', 'Y'], matrix: [[1, 0.15], [0.05, 1]]};
  await h.app.refresh();
  await h.settle();
  const ca = h.element('sample-list').querySelector('[data-plan-chip="compensation"][data-group-id="' + a.id + '"]');
  const cb = h.element('sample-list').querySelector('[data-plan-chip="compensation"][data-group-id="' + b.id + '"]');
  assert.ok(ca && cb);
  assert.notEqual(ca.getAttribute('style'), cb.getAttribute('style'));
});

test('gates apply to another group when channels match', async () => {
  const {h, a, b} = await makeHarness();
  const check = h.app.optional.groupPlanCompatibility(a.id, b.id, 'gates');
  assert.ok(check.ok, check.reason);
  assert.equal(h.app.optional.applyGroupPlanPart(a.id, b.id, 'gates'), true);
  assert.equal(b.plan.gates.length, a.plan.gates.length);
  assert.deepEqual(b.plan.gates.map(g => g.id), a.plan.gates.map(g => g.id));
});

test('compensation applies to another group when detectors match', async () => {
  const {h, a, b} = await makeHarness();
  a.plan.compensation = {detectors: ['X', 'Y'], matrix: [[1, 0], [0, 1]]};
  const check = h.app.optional.groupPlanCompatibility(a.id, b.id, 'compensation');
  assert.ok(check.ok, check.reason);
  assert.equal(h.app.optional.applyGroupPlanPart(a.id, b.id, 'compensation'), true);
  assert.equal(b.plan.compensation.detectors.join('|'), 'X|Y');
  assert.equal(b.plan.data_state, 'uncompensated');
});

test('pointer drag applies the gate chip to the group under the pointer', async () => {
  const {h, a, b} = await makeHarness();
  const list = h.element('sample-list');
  const chip = list.querySelector('[data-plan-chip="gates"][data-group-id="' + a.id + '"]');
  const target = [...list.querySelectorAll('.sample-group')].find(node => node.dataset.group === b.id);
  assert.ok(chip, 'gate chip not found');
  assert.ok(target, 'target group not found');
  h.doc.pointTarget = target;
  await h.doc.fire(chip, 'pointerdown', {button: 0, pointerId: 1, isPrimary: true, clientX: 10, clientY: 10});
  await h.doc.fire(h.doc, 'pointermove', {pointerId: 1, isPrimary: true, clientX: 24, clientY: 24});
  await h.doc.fire(h.doc, 'pointerup', {pointerId: 1, isPrimary: true, clientX: 24, clientY: 24});
  await h.settle();
  assert.equal(b.plan.gates.length, a.plan.gates.length);
});

test('missing channels produce a clear refusal and no mutation', async () => {
  const {h, a, b} = await makeHarness();
  a.plan.gates.push({id: 'Zgate', parent: 'root', type: 'rectangle', space: 'raw', dimensions: [{channel: 'Z', min: 0, max: 100}]});
  for (const sample of h.meta.samples.filter(s => s.id.startsWith('b'))) sample.channels = sample.channels.filter(c => c.pnn !== 'Z');
  const before = JSON.stringify(b.plan);
  const check = h.app.optional.groupPlanCompatibility(a.id, b.id, 'gates');
  assert.equal(check.ok, false);
  assert.match(check.reason, /通道不一致/);
  assert.match(check.reason, /Z/);
  assert.equal(h.app.optional.applyGroupPlanPart(a.id, b.id, 'gates'), false);
  assert.equal(JSON.stringify(b.plan), before);
  assert.match(h.element('status').textContent, /通道不一致/);
});

test('per-entry plans and already-compensated targets are refused', async () => {
  const {h, a, b} = await makeHarness();
  b.gatesApplyToAll = false;
  let check = h.app.optional.groupPlanCompatibility(a.id, b.id, 'gates');
  assert.equal(check.ok, false);
  assert.match(check.reason, /逐样本方案/);
  b.gatesApplyToAll = true;
  a.plan.compensation = {detectors: ['X', 'Y'], matrix: [[1, 0], [0, 1]]};
  b.plan.data_state = 'already_compensated';
  check = h.app.optional.groupPlanCompatibility(a.id, b.id, 'compensation');
  assert.equal(check.ok, false);
  assert.match(check.reason, /已标记为数据已补偿/);
});

async function main() {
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
  console.log('FACS group chips contracts: ' + passed + '/' + tests.length + ' passed');
}
main();
