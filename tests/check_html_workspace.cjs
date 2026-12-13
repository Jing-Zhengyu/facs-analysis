'use strict';

// Offline, in-memory workspace regressions. No DOM, numerical engine, or FCS I/O.
// Run: node check_html_workspace.cjs [absolute/path/to/assets/report]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assetDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const workspacePath = path.join(assetDir, 'workspace.js');
const W = require(workspacePath);
const plain = value => JSON.parse(JSON.stringify(value));
const tests = [];
const test = (name, fn) => tests.push({name, fn});

function plan(gateId = 'cells', minimum = 10) {
  return {schema_version: 1, compensation: 'none', data_state: 'uncompensated',
    panel: {}, transforms: {'FL-A': {type: 'asinh', cofactor: 150}},
    gates: [{id: gateId, parent: 'root', type: 'rectangle', space: 'raw',
      dimensions: [{channel: 'FSC-A', min: minimum}]}], statistics: [], plots: [], seed: 42};
}
function sample(id, name = id + '.fcs', hash = id.repeat(64).slice(0, 64)) {
  return {id, name, channels: [{pnn: 'FSC-A'}, {pnn: 'SSC-A'}, {pnn: 'FL-A'}],
    event_count: 3, total_count: 300, source: {path: '/original/' + name, sha256: hash},
    labels: {condition: 'untreated'}};
}
function metadata() { return {report_id: 'workspace-regression', samples: [sample('a'), sample('b')]}; }
function legacy() {
  return {plan: plan(), ui: {sampleId: 'a', parent: 'cells', selected: 'cells',
    x: 'FSC-A', y: 'SSC-A', type: 'dots', ranges: {'FSC-A': [0, 100]},
    views: {cells: {x: 'FL-A', y: 'SSC-A', type: 'histogram'}},
    tableColumns: [{gate: 'cells', metric: 'count', channel: 'FSC-A', denominator: 'root'}],
    denominator: 'root', treeCollapsed: {cells: true}, theme: 'dark', drawer: 'table',
    colormap: 'viridis', histMode: 'mode'}};
}
function fixture() {
  const state = legacy(), meta = metadata(); W.init(state, meta); W.bind(state, meta);
  return {state, meta, group: W.activeGroup(state)};
}
function frozen(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
}
function unchangedOnError(state, fn, pattern) {
  const before = JSON.stringify(state);
  assert.throws(fn, pattern);
  assert.equal(JSON.stringify(state), before, 'invalid import must not change live state');
}

test('CommonJS and browser global expose the same synchronous API without DOM', () => {
  assert.equal(globalThis.FacsWorkspace, W);
  const sandbox = vm.createContext({});
  vm.runInContext(fs.readFileSync(workspacePath, 'utf8'), sandbox, {filename: workspacePath});
  assert.deepEqual(Object.keys(sandbox.FacsWorkspace).sort(), Object.keys(W).sort());
  const s = legacy(), meta = metadata();
  assert.equal(sandbox.FacsWorkspace.init(s, meta), s);
  assert.equal(sandbox.FacsWorkspace.bind(s, meta), s);
  assert.equal(s.plan, sandbox.FacsWorkspace.activeGroup(s).plan);
});

test('legacy state migrates to 全部样本 and retains physical entry IDs and selection', () => {
  const state = legacy(), meta = metadata(), original = state.plan, beforeMeta = JSON.stringify(meta);
  assert.equal(W.init(state, meta), state);
  assert.equal(state.workspace.version, 1);
  assert.equal(state.workspace.groups.length, 1);
  assert.equal(W.activeGroup(state).name, '全部样本');
  assert.equal(W.activeGroup(state).collapsed, false);
  assert.equal(W.activeGroup(state).plan, original);
  assert.equal(state.ui.sampleId, 'a');
  assert.deepEqual(state.workspace.entries.map(e => [e.id, e.sourceId, e.name]), [['a', 'a', 'a.fcs'], ['b', 'b', 'b.fcs']]);
  assert.equal(JSON.stringify(meta), beforeMeta);
});

test('repeated init does not overwrite a newly replaced state.plan', () => {
  const {state, meta, group} = fixture(), replacement = plan('replacement', 25);
  const ids = state.workspace.entries.map(e => e.id), groupIds = state.workspace.groups.map(g => g.id);
  state.plan = replacement;
  W.init(state, meta); W.init(state, meta);
  assert.equal(state.plan, replacement);
  assert.notEqual(group.plan, replacement);
  W.saveActive(state);
  W.init(state, meta);
  assert.equal(group.plan, replacement);
  assert.equal(state.plan, group.plan);
  assert.deepEqual(state.workspace.entries.map(e => e.id), ids);
  assert.deepEqual(state.workspace.groups.map(g => g.id), [groupIds[0]]);
});

test('saveActive records replacement plans before activating a same-group sample', () => {
  const {state, meta, group} = fixture();
  state.plan = plan('new-gate', 35); state.ui.parent = 'new-gate'; state.ui.selected = 'new-gate';
  W.activate(state, meta, 'b');
  assert.equal(state.plan, group.plan);
  assert.equal(state.plan.gates[0].id, 'new-gate');
  assert.equal(state.ui.parent, 'new-gate');
  assert.equal(state.ui.sampleId, 'b');
});

test('entries in one group share exactly the same gate-plan reference', () => {
  const {state, meta, group} = fixture();
  W.activate(state, meta, 'b');
  state.plan.gates[0].dimensions[0].min = 71;
  W.activate(state, meta, 'a');
  assert.equal(state.plan, group.plan);
  assert.equal(state.plan.gates[0].dimensions[0].min, 71);
  assert.equal(W.activeGroup(state), group);
});

test('descriptors overlay logical names/IDs and preserve read-only physical references', () => {
  const {state, meta} = fixture(), before = JSON.stringify(meta);
  frozen(meta);
  const copy = W.duplicateEntry(state, meta, 'a');
  W.renameEntry(state, copy.id, 'another analysis');
  const rows = W.entries(state, meta), original = rows.find(e => e.id === 'a'), overlay = rows.find(e => e.id === copy.id);
  assert.equal(original.isCopy, false); assert.equal(overlay.isCopy, true);
  assert.equal(overlay.name, 'another analysis'); assert.equal(overlay.sourceId, 'a');
  assert.equal(overlay.channels, meta.samples[0].channels);
  assert.equal(overlay.source, meta.samples[0].source);
  assert.equal(overlay.event_count, 3); assert.equal(overlay.total_count, 300);
  assert.equal(overlay.groupName, 'a.fcs 副本');
  assert.equal(W.entries(state, meta, copy.groupId).length, 1);
  overlay.name = 'overlay edit';
  assert.equal(meta.samples[0].name, 'a.fcs'); assert.equal(copy.name, 'another analysis');
  assert.equal(JSON.stringify(meta), before);
});

test('addGroup deep-clones active gates/transforms and supports empty-plan groups', () => {
  const {state, group} = fixture();
  const g2Id = W.addGroup(state), g2 = state.workspace.groups.find(g => g.id === g2Id);
  assert.equal(g2.name, '分组 1'); assert.notEqual(g2.plan, group.plan);
  assert.notEqual(g2.plan.gates, group.plan.gates);
  assert.notEqual(g2.plan.gates[0].dimensions, group.plan.gates[0].dimensions);
  assert.notEqual(g2.plan.transforms, group.plan.transforms);
  assert.deepEqual(g2.plan, group.plan);
  g2.plan.gates[0].dimensions[0].min = 80;
  g2.plan.transforms['FL-A'].cofactor = 300;
  assert.equal(group.plan.gates[0].dimensions[0].min, 10);
  assert.equal(group.plan.transforms['FL-A'].cofactor, 150);
  assert.equal(W.activeGroup(state), group, 'adding a group must not select it');
  const g3Id = W.addGroup(state, 'blank', {copyPlan: false}), g3 = state.workspace.groups.find(g => g.id === g3Id);
  assert.deepEqual(g3.plan.gates, []); assert.deepEqual(g3.plan.transforms, {});
});

test('addGroup default names skip already used names', () => {
  const {state} = fixture();
  W.addGroup(state); W.addGroup(state, '分组 3');
  const secondId = W.addGroup(state), fourthId = W.addGroup(state);
  assert.equal(state.workspace.groups.find(g => g.id === secondId).name, '分组 2');
  assert.equal(state.workspace.groups.find(g => g.id === fourthId).name, '分组 4');
});

test('groups restore isolated plans/views while global settings stay current', () => {
  const {state, meta, group} = fixture(), group2Id = W.addGroup(state, 'other');
  W.moveEntry(state, meta, 'b', group2Id);
  W.activate(state, meta, 'b');
  state.plan.gates[0].dimensions[0].min = 51;
  state.ui.x = 'FL-A'; state.ui.type = 'histogram'; state.ui.ranges['FL-A'] = [-1, 4];
  state.ui.views.cells.x = 'FSC-A'; state.ui.treeCollapsed = ['cells']; state.ui.theme = 'light';
  state.ui.drawer = 'strategy'; state.ui.colormap = 'gray'; state.ui.histMode = 'count';
  W.activate(state, meta, 'a');
  assert.equal(state.plan, group.plan); assert.equal(state.plan.gates[0].dimensions[0].min, 10);
  assert.equal(state.ui.x, 'FSC-A'); assert.equal(state.ui.type, 'dots');
  assert.deepEqual(state.ui.ranges, {'FSC-A': [0, 100]});
  assert.equal(state.ui.theme, 'light'); assert.equal(state.ui.drawer, 'strategy');
  assert.equal(state.ui.colormap, 'gray'); assert.equal(state.ui.histMode, 'count');
  W.activate(state, meta, 'b');
  assert.equal(state.plan.gates[0].dimensions[0].min, 51);
  assert.equal(state.ui.x, 'FL-A'); assert.equal(state.ui.type, 'histogram');
  assert.deepEqual(state.ui.treeCollapsed, ['cells']);
});

test('saved group views are cloned and exclude global and per-entry fields', () => {
  const {state, meta, group} = fixture();
  const group2Id = W.addGroup(state, 'other');
  W.moveEntry(state, meta, 'b', group2Id);
  W.saveActive(state);
  for (const key of ['sampleId', 'theme', 'drawer', 'colormap', 'histMode']) assert.equal(Object.hasOwn(group.view, key), false);
  const other = state.workspace.groups.find(g => g.id === group2Id);
  const savedRanges = plain(group.view.ranges), savedViews = plain(group.view.views), savedColumns = plain(group.view.tableColumns);
  state.ui.ranges['FSC-A'][0] = -100; state.ui.views.cells.x = 'SSC-A'; state.ui.tableColumns[0].metric = 'mean';
  assert.deepEqual(group.view.ranges, savedRanges); assert.deepEqual(group.view.views, savedViews); assert.deepEqual(group.view.tableColumns, savedColumns);
  W.saveActive(state);
  assert.equal(other.view.ranges['FSC-A'][0], 0);
  W.bind(state, meta);
  state.ui.ranges['FSC-A'][0] = -200;
  assert.equal(group.view.ranges['FSC-A'][0], -100);
});

test('view loading clears old optional fields, repairs gate/channel references, and sanitizes nested views', () => {
  const {state, meta} = fixture(), target = W.addGroup(state, 'empty', {copyPlan: false});
  const g = state.workspace.groups.find(g => g.id === target);
  g.view = {sampleId: 'b', theme: 'system', drawer: 'batch', parent: 'missing', selected: 'missing',
    denominator: 'missing', x: 'not-a-channel', y: 'not-a-channel', type: 'bad',
    ranges: {'FSC-A': [10, 1]}, views: {root: {x: 'FSC-A', type: 'dots', sampleId: 'b', theme: 'light', drawer: 'batch'}},
    treeCollapsed: {root: true, cells: 'bad'}};
  W.moveEntry(state, meta, 'b', target);
  W.activate(state, meta, 'b');
  assert.equal(state.ui.parent, 'root'); assert.equal(state.ui.selected, 'root');
  assert.equal(state.ui.x, 'FSC-A'); assert.equal(state.ui.y, 'SSC-A'); assert.equal(state.ui.type, 'density');
  assert.equal(Object.hasOwn(state.ui, 'denominator'), false);
  assert.equal(state.ui.theme, 'dark'); assert.equal(state.ui.drawer, 'table');
  assert.deepEqual(state.ui.ranges, {});
  assert.deepEqual(state.ui.views.root, {x: 'FSC-A', type: 'dots'});
  assert.deepEqual(state.ui.treeCollapsed, {root: true});
});

test('moving the active entry saves its old plan before entering target group', () => {
  const {state, meta, group: old} = fixture(), targetId = W.addGroup(state, 'target');
  const target = state.workspace.groups.find(g => g.id === targetId);
  target.plan = plan('target-cells', 20); target.view = {parent: 'target-cells', selected: 'target-cells', x: 'FL-A', type: 'histogram'};
  state.plan = plan('latest-old-cells', 91); state.ui.parent = 'latest-old-cells'; state.ui.selected = 'latest-old-cells';
  W.moveEntry(state, meta, 'a', targetId);
  assert.equal(old.plan.gates[0].id, 'latest-old-cells'); assert.equal(old.plan.gates[0].dimensions[0].min, 91);
  assert.equal(old.view.parent, 'latest-old-cells');
  assert.equal(target.plan.gates[0].id, 'target-cells'); assert.equal(target.plan.gates[0].dimensions[0].min, 20);
  assert.equal(state.plan, target.plan); assert.equal(state.ui.sampleId, 'a');
  assert.equal(state.ui.parent, 'target-cells'); assert.equal(state.ui.x, 'FL-A');
  W.activate(state, meta, 'b');
  assert.equal(state.plan, old.plan); assert.equal(state.ui.parent, 'latest-old-cells');
});

test('moving an inactive entry preserves active selection and pending replacement plan', () => {
  const {state, meta, group} = fixture(), targetId = W.addGroup(state, 'target');
  const replacement = plan('recent', 92); state.plan = replacement;
  W.moveEntry(state, meta, 'b', targetId);
  assert.equal(state.ui.sampleId, 'a'); assert.equal(state.plan, replacement); assert.equal(group.plan, replacement);
  const target = state.workspace.groups.find(g => g.id === targetId);
  assert.equal(target.plan.gates[0].id, 'cells');
});

test('moving an entry to its existing group still saves a replaced active plan', () => {
  const {state, meta, group} = fixture(); state.plan = plan('replaced', 65);
  const replacement = state.plan;
  W.moveEntry(state, meta, 'a', group.id);
  assert.equal(group.plan, replacement); assert.equal(state.plan, replacement);
  assert.equal(state.ui.sampleId, 'a');
});

test('default duplicate keeps source/events and creates an independent source-group plan and view', () => {
  const {state, meta, group} = fixture(), beforeMeta = JSON.stringify(meta);
  state.plan = plan('original', 17); state.ui.parent = 'original'; state.ui.selected = 'original';
  const copy = W.duplicateEntry(state, meta, 'a');
  assert.notEqual(copy.id, 'a'); assert.equal(copy.sourceId, 'a'); assert.equal(copy.copyOf, 'a');
  assert.equal(copy.name, 'a.fcs 副本'); assert.notEqual(copy.groupId, group.id);
  const duplicateGroup = state.workspace.groups.find(g => g.id === copy.groupId);
  assert.equal(duplicateGroup.name, copy.name); assert.notEqual(duplicateGroup.plan, group.plan);
  assert.notEqual(duplicateGroup.view, group.view); assert.deepEqual(duplicateGroup.plan, group.plan);
  assert.equal(state.ui.sampleId, 'a');
  W.activate(state, meta, copy.id); state.plan.gates[0].dimensions[0].min = 88;
  W.activate(state, meta, 'a'); assert.equal(state.plan.gates[0].dimensions[0].min, 17);
  assert.equal(JSON.stringify(meta), beforeMeta);
  assert.equal(W.entries(state, meta).filter(e => e.sourceId === 'a').length, 2);
});

test('duplicating an inactive entry clones its source group rather than the active group', () => {
  const {state, meta} = fixture(), sourceId = W.addGroup(state, 'source');
  W.moveEntry(state, meta, 'b', sourceId);
  const source = state.workspace.groups.find(g => g.id === sourceId);
  source.plan = plan('source-cells', 64); source.view = {parent: 'source-cells', selected: 'source-cells', x: 'FL-A', type: 'histogram'};
  state.plan = plan('active-cells', 12);
  const copy = W.duplicateEntry(state, meta, 'b'), target = state.workspace.groups.find(g => g.id === copy.groupId);
  assert.equal(target.plan.gates[0].id, 'source-cells'); assert.equal(target.plan.gates[0].dimensions[0].min, 64);
  assert.equal(target.view.x, 'FL-A'); assert.equal(target.view.parent, 'source-cells');
  assert.notEqual(target.plan.gates[0], source.plan.gates[0]);
  assert.equal(state.plan.gates[0].id, 'active-cells'); assert.equal(state.ui.sampleId, 'a');
});

test('explicit duplicate group opts into its shared plan with unique names and stable IDs', () => {
  const {state, meta, group} = fixture();
  const first = W.duplicateEntry(state, meta, 'a', {groupId: group.id});
  const second = W.duplicateEntry(state, meta, 'a', {groupId: group.id});
  assert.equal(first.name, 'a.fcs 副本'); assert.equal(second.name, 'a.fcs 副本 2');
  assert.equal(state.workspace.groups.length, 1); assert.notEqual(first.id, second.id);
  const firstId = first.id; W.init(state, meta); W.bind(state, meta);
  assert.equal(state.workspace.entries.find(e => e.id === firstId), first);
  W.activate(state, meta, first.id); state.plan.gates[0].dimensions[0].min = 46;
  W.activate(state, meta, second.id); assert.equal(state.plan.gates[0].dimensions[0].min, 46);
  assert.equal(state.plan, group.plan);
});

test('duplicating copies preserves provenance without creating cycles', () => {
  const {state, meta} = fixture(), copy = W.duplicateEntry(state, meta, 'a');
  const copy2 = W.duplicateEntry(state, meta, copy.id);
  assert.equal(copy2.sourceId, 'a'); assert.equal(copy2.copyOf, copy.id);
  W.init(state, meta); W.bind(state, meta); W.bundle(state, meta);
});

test('group collapse/rename and logical sample rename preserve source and gates', () => {
  const {state, meta, group} = fixture(), originalPlan = group.plan;
  assert.equal(W.renameGroup(state, group.id, '  treatment A  '), group);
  assert.equal(W.setCollapsed(state, group.id, true), group);
  assert.equal(group.name, 'treatment A'); assert.equal(group.collapsed, true);
  W.renameEntry(state, 'a', '  sample alias  ');
  W.init(state, meta); W.bind(state, meta);
  assert.equal(group.collapsed, true); assert.equal(group.plan, originalPlan);
  assert.equal(W.entries(state, meta)[0].name, 'sample alias'); assert.equal(meta.samples[0].name, 'a.fcs');
  assert.throws(() => W.renameGroup(state, group.id, ' '), /nonempty name/);
  assert.throws(() => W.renameEntry(state, 'a', ''), /nonempty name/);
  assert.throws(() => W.setCollapsed(state, group.id, 'true'), /boolean/);
});

test('bundle round trip preserves groups, plans, logical sources, and copy provenance', () => {
  const {state, meta, group} = fixture(); W.renameGroup(state, group.id, 'baseline');
  const copy = W.duplicateEntry(state, meta, 'a', {name: 'independent'});
  W.activate(state, meta, copy.id); state.plan = plan('copy-cells', 32);
  const exported = W.bundle(state, meta);
  assert.equal(exported.format, 'facs-workspace-1'); assert.equal(exported.version, 1);
  assert.equal(exported.groups.length, 2); assert.equal(exported.entries.length, 3);
  const descriptor = exported.entries.find(e => e.id === copy.id);
  assert.deepEqual(descriptor.source, meta.samples[0].source); assert.equal(descriptor.copyOf, 'a');
  const restored = legacy(); W.loadBundle(restored, meta, plain(exported));
  assert.deepEqual(W.bundle(restored, meta), exported);
  assert.equal(restored.plan, W.activeGroup(restored).plan);
  assert.notEqual(restored.workspace.groups[0].plan, exported.groups[0].plan);
  restored.workspace.groups[1].plan.gates[0].dimensions[0].min = 77;
  assert.equal(exported.groups[1].plan.gates[0].dimensions[0].min, 32);
  assert.equal(restored.workspace.groups[0].plan.gates[0].dimensions[0].min, 10);
});

test('bundle output is independent of live plans and includes latest replacement plan', () => {
  const {state, meta, group} = fixture(); state.plan = plan('new', 48);
  const exported = W.bundle(state, meta);
  assert.equal(group.plan, state.plan); assert.equal(exported.groups[0].plan.gates[0].id, 'new');
  exported.groups[0].plan.gates[0].dimensions[0].min = 1000;
  exported.entries[0].source.path = 'elsewhere';
  assert.equal(state.plan.gates[0].dimensions[0].min, 48);
  assert.equal(meta.samples[0].source.path, '/original/a.fcs');
});

test('bundles resolve renamed physical IDs by a unique SHA256 and retain logical IDs', () => {
  const {state, meta} = fixture(), copy = W.duplicateEntry(state, meta, 'a');
  const exported = W.bundle(state, meta), relocated = plain(meta);
  relocated.samples[0].id = 'new-source-a'; relocated.samples[0].source.path = '/relocated/a.fcs';
  relocated.samples[0].source.sha256 = relocated.samples[0].source.sha256.toUpperCase();
  const restored = legacy(); W.loadBundle(restored, relocated, exported);
  assert.equal(restored.workspace.entries.find(e => e.id === 'a').sourceId, 'new-source-a');
  assert.equal(restored.workspace.entries.find(e => e.id === copy.id).sourceId, 'new-source-a');
  assert.equal(restored.workspace.entries.find(e => e.id === copy.id).copyOf, 'a');
  assert.equal(W.entries(restored, relocated).find(e => e.id === copy.id).channels, relocated.samples[0].channels);
});

test('exact sourceId disambiguates equal hashes but conflicting known hashes are rejected', () => {
  const {state, meta} = fixture(), exported = W.bundle(state, meta);
  const sameHash = plain(meta); sameHash.samples[1].source.sha256 = sameHash.samples[0].source.sha256;
  const data = plain(exported); data.entries[1].source.sha256 = sameHash.samples[1].source.sha256;
  W.loadBundle(legacy(), sameHash, data);
  const conflict = plain(exported); conflict.entries[0].source.sha256 = 'f'.repeat(64);
  unchangedOnError(state, () => W.loadBundle(state, meta, conflict), /sourceId\/SHA256 conflict/);
});

test('SHA256 ambiguity is rejected rather than choosing the first matching physical source', () => {
  const {state, meta} = fixture(), data = W.bundle(state, meta);
  data.entries[0].sourceId = 'old-unavailable-source';
  const ambiguous = plain(meta); ambiguous.samples[1].source.sha256 = ambiguous.samples[0].source.sha256;
  unchangedOnError(state, () => W.loadBundle(state, ambiguous, data), /unique.*got 2/);
});

test('missing sources or hashes never fall back to same filename/path/first sample', () => {
  const {state, meta} = fixture(), data = W.bundle(state, meta);
  data.entries[0].sourceId = 'unavailable'; data.entries[0].source.sha256 = '';
  unchangedOnError(state, () => W.loadBundle(state, meta, data), /missing physical source/);
  data.entries[0].source.sha256 = 'c'.repeat(64);
  unchangedOnError(state, () => W.loadBundle(state, meta, data), /unique.*got 0/);
});

test('init rejects duplicate physical/group/entry IDs and missing source/group references', () => {
  const {state, meta} = fixture();
  const duplicatedMeta = plain(meta); duplicatedMeta.samples.push(plain(duplicatedMeta.samples[0]));
  assert.throws(() => W.init(legacy(), duplicatedMeta), /duplicate physical source ID/);
  for (const [mutate, pattern] of [
    [s => s.workspace.groups.push(plain(s.workspace.groups[0])), /duplicate group ID/],
    [s => s.workspace.entries.push(plain(s.workspace.entries[0])), /duplicate entry ID/],
    [s => s.workspace.entries[0].groupId = 'absent', /missing group/],
    [s => s.workspace.entries[0].sourceId = 'absent', /missing physical source/],
    [s => s.workspace.version = 99, /version/],
    [s => s.workspace.groups = [], /groups/],
    [s => s.workspace.groups[0].collapsed = 'false', /boolean/]
  ]) {
    const bad = plain(state); mutate(bad); assert.throws(() => W.init(bad, meta), pattern);
  }
});

test('invalid bundles validate group/entry IDs, basic plans, and provenance atomically', () => {
  const {state, meta} = fixture(), data = W.bundle(state, meta);
  for (const [mutate, pattern] of [
    [d => d.version = 3, /format\/version/],
    [d => d.format = 'other', /format\/version/],
    [d => d.groups.push(plain(d.groups[0])), /duplicate group ID/],
    [d => d.entries.push(plain(d.entries[0])), /duplicate entry ID/],
    [d => d.entries[0].groupId = 'missing', /missing group/],
    [d => delete d.entries[0].id, /entry.id/],
    [d => d.groups[0].plan.gates = {}, /gates must be an array/],
    [d => d.groups[0].plan.transforms = [], /transforms must be an object/],
    [d => d.groups[0].plan.gates.push(plain(d.groups[0].plan.gates[0])), /duplicate or reserved gate ID/],
    [d => d.entries[0].copyOf = 'missing', /copyOf/],
    [d => d.entries[0].copyOf = 'a', /copyOf/],
    [d => d.entries[0].copyOf = 'b', /copyOf/],
    [d => d.entries[0].source.path = {}, /path must be a string/]
  ]) {
    const bad = plain(data); mutate(bad); unchangedOnError(state, () => W.loadBundle(state, meta, bad), pattern);
  }
});

test('copyOf chains must not contain missing entries, different sources, or cycles', () => {
  const {state, meta} = fixture(), copy = W.duplicateEntry(state, meta, 'a'), data = W.bundle(state, meta);
  data.entries.find(e => e.id === 'a').copyOf = copy.id;
  unchangedOnError(state, () => W.loadBundle(state, meta, data), /cycle/);
});

test('prototype-pollution keys are rejected in imported workspace/plan/view data', () => {
  const {state, meta} = fixture(), data = W.bundle(state, meta);
  const dangerous = JSON.parse('{"__proto__":{"workspacePolluted":true}}');
  for (const mutate of [
    d => d.groups[0].plan.panel = dangerous,
    d => d.groups[0].view = {ranges: dangerous},
    d => d.groups[0].plan.constructor = {prototype: {workspacePolluted: true}},
    d => d.entries[0].id = '__proto__'
  ]) {
    const bad = plain(data); mutate(bad); unchangedOnError(state, () => W.loadBundle(state, meta, bad), /unsafe|safe ID/);
  }
  assert.equal({}.workspacePolluted, undefined);
});

test('cycles, exotic objects, accessors, and non-finite JSON data are rejected', () => {
  const {state, meta} = fixture(), data = W.bundle(state, meta);
  const cycle = plain(data); cycle.groups[0].plan.extra = cycle;
  unchangedOnError(state, () => W.loadBundle(state, meta, cycle), /cycle/);
  const exotic = plain(data); exotic.groups[0].plan.extra = new Date();
  unchangedOnError(state, () => W.loadBundle(state, meta, exotic), /JSON data/);
  const nonfinite = plain(data); nonfinite.groups[0].plan.gates[0].dimensions[0].min = NaN;
  unchangedOnError(state, () => W.loadBundle(state, meta, nonfinite), /JSON data/);
  const getter = plain(data); let called = false;
  Object.defineProperty(getter, 'danger', {enumerable: true, get() { called = true; return 'bad'; }});
  unchangedOnError(state, () => W.loadBundle(state, meta, getter), /accessors/);
  assert.equal(called, false);
});

test('live accidental cross-group nested plan sharing is detached on init/saveActive', () => {
  const {state, meta, group} = fixture(), otherId = W.addGroup(state, 'other');
  const other = state.workspace.groups.find(g => g.id === otherId);
  other.plan.gates = group.plan.gates; other.plan.transforms = group.plan.transforms;
  W.init(state, meta);
  assert.notEqual(other.plan.gates, group.plan.gates); assert.notEqual(other.plan.transforms, group.plan.transforms);
  assert.equal(state.plan, group.plan);
  state.plan = other.plan; W.saveActive(state);
  assert.equal(state.plan, group.plan); assert.notEqual(group.plan, other.plan);
  assert.notEqual(group.plan.gates, other.plan.gates);
});

test('JSON undo/redo snapshots restore plan alias and active group without overwriting plans', () => {
  const {state, meta} = fixture(), copy = W.duplicateEntry(state, meta, 'a');
  W.saveActive(state); const before = plain(state);
  assert.notEqual(before.plan, before.workspace.groups[0].plan, 'JSON snapshots cannot preserve object identity');
  W.activate(state, meta, copy.id); state.plan = plan('copy-only', 99); state.ui.parent = 'copy-only'; state.ui.selected = 'copy-only';
  W.saveActive(state); const after = plain(state);
  W.bind(before, meta);
  assert.equal(before.plan, W.activeGroup(before).plan); assert.equal(before.ui.sampleId, 'a');
  assert.equal(before.plan.gates[0].id, 'cells'); assert.equal(before.ui.parent, 'cells');
  W.bind(after, meta);
  assert.equal(after.plan, W.activeGroup(after).plan); assert.equal(after.ui.sampleId, copy.id);
  assert.equal(after.plan.gates[0].id, 'copy-only'); assert.equal(after.ui.parent, 'copy-only');
  after.plan.gates[0].dimensions[0].min = 123;
  assert.equal(after.workspace.groups[0].plan.gates[0].dimensions[0].min, 10);
  assert.equal(before.plan.gates[0].dimensions[0].min, 10);
});

test('invalid restored selection selects first logical entry and explicit bind restores its group', () => {
  const {state, meta} = fixture(), copy = W.duplicateEntry(state, meta, 'a');
  W.activate(state, meta, copy.id); state.plan = plan('copy-only'); W.saveActive(state);
  const restored = plain(state); restored.ui.sampleId = 'not-present';
  const savedPlan = restored.plan;
  W.init(restored, meta); assert.equal(restored.ui.sampleId, 'a'); assert.equal(restored.plan, savedPlan);
  W.bind(restored, meta); assert.equal(restored.plan, restored.workspace.groups[0].plan);
  assert.equal(restored.plan.gates[0].id, 'cells');
});

test('repeated explicit bind is idempotent after saveActive, without view reference sharing', () => {
  const {state, meta} = fixture(); W.saveActive(state);
  const expected = JSON.stringify(state), p = state.plan;
  W.bind(state, meta); W.bind(state, meta);
  assert.equal(state.plan, p); assert.equal(JSON.stringify(state), expected);
  assert.notEqual(state.ui.ranges, W.activeGroup(state).view.ranges);
  assert.notEqual(state.ui.views, W.activeGroup(state).view.views);
});

test('UUID and fallback paths generate stable collision-free logical IDs', () => {
  const text = fs.readFileSync(workspacePath, 'utf8'), sandbox = vm.createContext({crypto: {randomUUID: () => 'same-uuid'}});
  vm.runInContext(text, sandbox, {filename: workspacePath});
  const api = sandbox.FacsWorkspace, state = legacy(), meta = metadata(); api.init(state, meta); api.bind(state, meta);
  const copies = Array.from({length: 8}, () => api.duplicateEntry(state, meta, 'a'));
  const ids = [...state.workspace.entries.map(e => e.id), ...state.workspace.groups.map(g => g.id)];
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(copies.some(e => e.id === 'entry-same-uuid'));
  assert.ok(copies.some(e => e.id !== 'entry-same-uuid'));
  const previous = state.workspace.entries.map(e => e.id); api.init(state, meta); api.bind(state, meta);
  assert.deepEqual(state.workspace.entries.map(e => e.id), previous);
  const fallback = vm.createContext({crypto: {randomUUID() { throw new Error('unavailable'); }}});
  vm.runInContext(text, fallback, {filename: workspacePath});
  const s2 = legacy(); fallback.FacsWorkspace.init(s2, meta); fallback.FacsWorkspace.bind(s2, meta);
  assert.match(fallback.FacsWorkspace.duplicateEntry(s2, meta, 'a').id, /^entry-[a-z0-9]+-[a-z0-9]+$/);
});

test('unknown API targets and invalid options fail before creating new groups or entries', () => {
  const {state, meta} = fixture(), before = JSON.stringify(state);
  assert.throws(() => W.activate(state, meta, 'missing'), /unknown logical entry/);
  assert.throws(() => W.moveEntry(state, meta, 'a', 'missing'), /unknown group/);
  assert.throws(() => W.duplicateEntry(state, meta, 'a', {groupId: 'missing'}), /unknown group/);
  assert.throws(() => W.addGroup(state, 'x', {copyPlan: 'false'}), /copyPlan/);
  assert.throws(() => W.entries(state, meta, 'missing'), /unknown group/);
  assert.equal(JSON.stringify(state), before);
});

test('empty physical inputs and entry lists still permit a bound plan and group export', () => {
  const state = {plan: plan(), ui: {}}, meta = {samples: []};
  W.init(state, meta); W.bind(state, meta); W.saveActive(state);
  assert.equal(state.ui.sampleId, null); assert.equal(state.plan, state.workspace.groups[0].plan);
  assert.deepEqual(W.entries(state, meta), []);
  const data = W.bundle(state, meta), restored = {ui: {}};
  W.loadBundle(restored, meta, data);
  assert.deepEqual(W.bundle(restored, meta), data);
});

test('removeEntries is exported through CommonJS and the browser global', () => {
  assert.equal(typeof W.removeEntries, 'function');
  const sandbox = vm.createContext({});
  vm.runInContext(fs.readFileSync(workspacePath, 'utf8'), sandbox, {filename: workspacePath});
  const state = legacy(), meta = frozen(metadata()); sandbox.FacsWorkspace.init(state, meta);
  const result = sandbox.FacsWorkspace.removeEntries(state, meta, ['b']);
  assert.deepEqual(plain(result), {removed: ['b'], activeEntryId: 'a', empty: false});
});

test('removing an inactive entry preserves active plan/view and frozen physical descriptors/events', () => {
  const {state, meta, group} = fixture();
  meta.samples[0].events = [[1, 2, 3]]; meta.samples[1].events = [[4, 5, 6]];
  const physical = meta.samples.slice(), beforeMeta = JSON.stringify(meta); frozen(meta);
  const replacement = plan('pending', 81); state.plan = replacement;
  state.ui.parent = 'pending'; state.ui.selected = 'pending';
  state.ui.sampleSelection = ['a', 'b', 'a', 'gone']; state.ui.sampleAnchor = 'b';
  state.ui.plotBoard = {slots: [{entryId: 'b'}]};
  const board = state.ui.plotBoard, uiView = Object.fromEntries(['parent', 'selected', 'x', 'y', 'type', 'ranges', 'views'].map(k => [k, state.ui[k]]));
  assert.deepEqual(W.removeEntries(state, meta, ['b']), {removed: ['b'], activeEntryId: 'a', empty: false});
  assert.deepEqual(state.workspace.entries.map(e => e.id), ['a']);
  assert.equal(state.plan, replacement); assert.equal(group.plan, replacement);
  for (const [key, value] of Object.entries(uiView)) assert.equal(state.ui[key], value);
  assert.deepEqual(state.ui.sampleSelection, ['a']); assert.equal(state.ui.sampleAnchor, null);
  assert.equal(state.ui.plotBoard, board, 'plot board cleanup belongs to the controller');
  assert.equal(meta.samples.length, 2); assert.equal(meta.samples[0], physical[0]); assert.equal(meta.samples[1], physical[1]);
  assert.equal(W.entries(state, meta)[0].source, physical[0].source);
  assert.equal(W.entries(state, meta)[0].events, physical[0].events); assert.equal(JSON.stringify(meta), beforeMeta);
});

test('removing the active entry in its group retains pending plan/view and repairs channel references', () => {
  const {state, meta, group} = fixture(), replacement = plan('recent', 42);
  state.plan = replacement; state.ui.parent = 'recent'; state.ui.selected = 'recent';
  state.ui.x = 'unavailable'; state.ui.y = 'unavailable';
  state.ui.sampleSelection = ['a', 'b']; state.ui.sampleAnchor = 'b';
  assert.deepEqual(W.removeEntries(state, meta, ['a']), {removed: ['a'], activeEntryId: 'b', empty: false});
  assert.equal(state.plan, replacement); assert.equal(group.plan, replacement);
  assert.equal(state.ui.parent, 'recent'); assert.equal(state.ui.selected, 'recent');
  assert.equal(state.ui.x, 'FSC-A'); assert.equal(state.ui.y, 'SSC-A');
  assert.deepEqual(state.ui.sampleSelection, ['b']); assert.equal(state.ui.sampleAnchor, 'b');
});

test('batch removal deduplicates caller IDs and preserves surviving order and the pending plan', () => {
  const {state, meta, group} = fixture();
  const c = W.duplicateEntry(state, meta, 'a', {groupId: group.id});
  const d = W.duplicateEntry(state, meta, 'b', {groupId: group.id});
  W.activate(state, meta, 'b');
  state.ui.sampleSelection = ['a', 'b', c.id, d.id]; state.ui.sampleAnchor = 'a';
  const replacement = plan('batch', 53); state.plan = replacement;
  const result = W.removeEntries(state, meta, [c.id, 'b', c.id]);
  assert.deepEqual(result, {removed: [c.id, 'b'], activeEntryId: 'a', empty: false});
  assert.deepEqual(state.workspace.entries.map(e => e.id), ['a', d.id]);
  assert.equal(group.plan, replacement); assert.equal(state.plan, replacement);
  assert.deepEqual(state.ui.sampleSelection, ['a', d.id]); assert.equal(state.ui.sampleAnchor, 'a');
  assert.equal(d.analysisCopy, true); assert.equal(Object.hasOwn(d, 'copyOf'), false);
});

test('removing an active entry across groups saves old edits before binding the target plan/view', () => {
  const {state, meta, group: old} = fixture(), targetId = W.addGroup(state, 'target');
  W.moveEntry(state, meta, 'b', targetId);
  const target = state.workspace.groups.find(g => g.id === targetId);
  target.plan = plan('target-cells', 22);
  target.view = {parent: 'target-cells', selected: 'target-cells', x: 'FL-A', y: 'bad-channel', type: 'histogram', ranges: {'FL-A': [-1, 2]}};
  const replacement = plan('unsaved-old', 93); state.plan = replacement;
  state.ui.parent = 'unsaved-old'; state.ui.selected = 'unsaved-old';
  assert.deepEqual(W.removeEntries(state, meta, ['a']), {removed: ['a'], activeEntryId: 'b', empty: false});
  assert.equal(old.plan, replacement); assert.equal(old.view.parent, 'unsaved-old');
  assert.equal(state.plan, target.plan); assert.equal(target.plan.gates[0].id, 'target-cells');
  assert.equal(state.ui.parent, 'target-cells'); assert.equal(state.ui.selected, 'target-cells');
  assert.equal(state.ui.x, 'FL-A'); assert.equal(state.ui.y, 'SSC-A'); assert.equal(state.ui.type, 'histogram');
  assert.deepEqual(state.ui.ranges, {'FL-A': [-1, 2]}); assert.equal(state.ui.theme, 'dark');
  assert.equal(state.workspace.groups.length, 1, 'group emptied by its last sample is removed');
});

test('active replacement chooses the nearest surviving workspace neighbor and prefers expanded groups', () => {
  const {state, meta, group} = fixture(), c = W.duplicateEntry(state, meta, 'a', {groupId: group.id});
  W.activate(state, meta, 'b');
  assert.equal(W.removeEntries(state, meta, ['b']).activeEntryId, c.id, 'next neighbor wins equal distance');
  assert.equal(W.removeEntries(state, meta, [c.id]).activeEntryId, 'a', 'previous neighbor handles the last row');
  const hidden = W.duplicateEntry(state, meta, 'a'), visible = W.duplicateEntry(state, meta, 'a', {groupId: group.id});
  W.setCollapsed(state, hidden.groupId, true);
  assert.equal(W.removeEntries(state, meta, ['a']).activeEntryId, visible.id, 'expanded group wins over a closer collapsed group');
  W.setCollapsed(state, group.id, true);
  assert.equal(W.removeEntries(state, meta, [visible.id]).activeEntryId, hidden.id, 'all-collapsed fallback still binds a surviving entry');
});

test('removing all logical entries preserves groups, binds the first group, and never reimports physical sources', () => {
  const {state, meta, group: first} = fixture(), copy = W.duplicateEntry(state, meta, 'a');
  W.activate(state, meta, copy.id);
  const old = W.activeGroup(state), replacement = plan('last-active', 97); state.plan = replacement;
  state.ui.parent = 'last-active'; state.ui.selected = 'last-active';
  state.ui.sampleSelection = state.workspace.entries.map(e => e.id); state.ui.sampleAnchor = copy.id;
  const groupIds = state.workspace.groups.map(g => g.id), beforeMeta = JSON.stringify(meta); frozen(meta);
  const ids = state.workspace.entries.map(e => e.id);
  assert.deepEqual(W.removeEntries(state, meta, ids), {removed: ids, activeEntryId: null, empty: true});
  assert.deepEqual(state.workspace.entries, []); assert.equal(state.ui.sampleId, null);
  assert.equal(old.plan, replacement); assert.equal(old.view.parent, 'last-active');
  assert.equal(state.plan, first.plan); assert.equal(W.activeGroup(state), first); assert.equal(state.ui.parent, 'cells');
  assert.deepEqual(state.ui.sampleSelection, []); assert.equal(state.ui.sampleAnchor, null);
  assert.deepEqual(state.workspace.groups.map(g => g.id), [groupIds[0]]);
  W.saveActive(state); W.init(state, meta); W.bind(state, meta); W.init(state, meta);
  assert.deepEqual(W.entries(state, meta), []); assert.equal(state.ui.sampleId, null);
  const data = W.bundle(state, meta), restored = legacy(); W.loadBundle(restored, meta, data);
  assert.deepEqual(W.bundle(restored, meta), data); assert.equal(restored.ui.sampleId, null);
  assert.equal(restored.plan, restored.workspace.groups[0].plan); assert.equal(JSON.stringify(meta), beforeMeta);
});

test('removing the final entry from the first group retains its newest plan and view', () => {
  const {state, meta, group} = fixture(); W.removeEntries(state, meta, ['b']);
  const replacement = plan('final-edit', 44); state.plan = replacement;
  state.ui.parent = 'final-edit'; state.ui.selected = 'final-edit'; state.ui.x = 'FL-A';
  assert.deepEqual(W.removeEntries(state, meta, ['a']), {removed: ['a'], activeEntryId: null, empty: true});
  assert.equal(state.plan, replacement); assert.equal(group.plan, replacement);
  assert.equal(group.view.parent, 'final-edit'); assert.equal(state.ui.parent, 'final-edit'); assert.equal(state.ui.x, 'FL-A');
  W.bind(state, meta); assert.equal(state.plan, replacement); assert.deepEqual(state.workspace.entries, []);
});

test('deleted copy parents reconnect to the nearest surviving same-source ancestor', () => {
  const {state, meta} = fixture(), c1 = W.duplicateEntry(state, meta, 'a');
  const c2 = W.duplicateEntry(state, meta, c1.id), c3 = W.duplicateEntry(state, meta, c2.id);
  W.removeEntries(state, meta, [c1.id, c2.id]);
  assert.equal(c3.copyOf, 'a'); assert.equal(c3.sourceId, 'a');
  assert.equal(W.entries(state, meta).find(e => e.id === c3.id).isCopy, true);
  W.init(state, meta); W.bind(state, meta); W.bundle(state, meta);
});

test('removing a physical source entry preserves orphan copy identity and frozen source information', () => {
  const {state, meta} = fixture(), c1 = W.duplicateEntry(state, meta, 'a');
  const c2 = W.duplicateEntry(state, meta, c1.id), sibling = W.duplicateEntry(state, meta, 'a');
  const source = meta.samples[0], beforeMeta = JSON.stringify(meta); frozen(meta);
  W.removeEntries(state, meta, ['a']);
  assert.equal(Object.hasOwn(c1, 'copyOf'), false); assert.equal(c1.analysisCopy, true);
  assert.equal(Object.hasOwn(sibling, 'copyOf'), false); assert.equal(sibling.analysisCopy, true);
  assert.equal(c2.copyOf, c1.id, 'a surviving parent link is retained');
  const row = W.entries(state, meta).find(e => e.id === c1.id);
  assert.equal(row.isCopy, true); assert.equal(row.sourceId, source.id); assert.equal(row.source, source.source); assert.equal(row.channels, source.channels);
  assert.equal(row.event_count, source.event_count); assert.equal(row.total_count, source.total_count);
  W.removeEntries(state, meta, [c1.id]);
  assert.equal(Object.hasOwn(c2, 'copyOf'), false); assert.equal(c2.analysisCopy, true);
  W.init(state, meta); W.bind(state, meta); assert.equal(JSON.stringify(meta), beforeMeta);
});

test('analysisCopy provenance round trips bundles and resolves relocated sources by SHA256', () => {
  const {state, meta} = fixture(), copy = W.duplicateEntry(state, meta, 'a');
  W.removeEntries(state, meta, ['a']);
  const data = W.bundle(state, meta), descriptor = data.entries.find(e => e.id === copy.id);
  assert.equal(descriptor.analysisCopy, true); assert.equal(Object.hasOwn(descriptor, 'copyOf'), false);
  assert.deepEqual(descriptor.source, meta.samples[0].source); assert.equal(descriptor.sourceId, 'a');
  const restored = legacy(); W.loadBundle(restored, meta, plain(data));
  assert.deepEqual(W.bundle(restored, meta), data); assert.equal(W.entries(restored, meta).find(e => e.id === copy.id).isCopy, true);
  const relocated = plain(meta); relocated.samples[0].id = 'relocated-a';
  W.loadBundle(restored, relocated, data);
  const row = W.entries(restored, relocated).find(e => e.id === copy.id);
  assert.equal(row.isCopy, true); assert.equal(row.sourceId, 'relocated-a'); assert.equal(row.source, relocated.samples[0].source);
  W.init(restored, relocated); W.bind(restored, relocated);
  assert.deepEqual(restored.workspace.entries.map(e => e.id), ['b', copy.id]);
});

test('analysisCopy is optional boolean metadata and malformed imports remain atomic', () => {
  const {state, meta} = fixture(), data = W.bundle(state, meta);
  for (const value of [true, false]) {
    const input = plain(data); input.entries[0].analysisCopy = value;
    const restored = legacy(); W.loadBundle(restored, meta, input);
    assert.equal(W.entries(restored, meta)[0].isCopy, value);
    assert.equal(W.bundle(restored, meta).entries[0].analysisCopy, value);
  }
  for (const value of ['true', 1, null, {}]) {
    const bad = plain(data); bad.entries[0].analysisCopy = value;
    unchangedOnError(state, () => W.loadBundle(state, meta, bad), /analysisCopy must be boolean/);
    const live = plain(state); live.workspace.entries[0].analysisCopy = value;
    assert.throws(() => W.init(live, meta), /analysisCopy must be boolean/);
  }
});

test('batch deletion undo/redo snapshots restore entries, copy links, selection, and plan aliases', () => {
  const {state, meta} = fixture(), c1 = W.duplicateEntry(state, meta, 'a');
  const c2 = W.duplicateEntry(state, meta, c1.id);
  W.activate(state, meta, c1.id); state.plan = plan('copy-edits', 84);
  state.ui.parent = 'copy-edits'; state.ui.selected = 'copy-edits';
  state.ui.sampleSelection = ['a', c1.id]; state.ui.sampleAnchor = c1.id;
  W.saveActive(state); const before = plain(state), beforeBundle = W.bundle(state, meta);
  W.removeEntries(state, meta, ['a', c1.id]); W.saveActive(state);
  const after = plain(state), afterBundle = W.bundle(state, meta);
  W.bind(before, meta);
  assert.deepEqual(W.bundle(before, meta), beforeBundle); assert.equal(before.plan, W.activeGroup(before).plan);
  assert.equal(before.ui.sampleId, c1.id); assert.deepEqual(before.ui.sampleSelection, ['a', c1.id]); assert.equal(before.ui.sampleAnchor, c1.id);
  assert.equal(before.workspace.entries.find(e => e.id === c2.id).copyOf, c1.id);
  W.bind(after, meta);
  assert.deepEqual(W.bundle(after, meta), afterBundle); assert.equal(after.plan, W.activeGroup(after).plan);
  assert.equal(after.workspace.entries.find(e => e.id === c2.id).analysisCopy, true);
  assert.deepEqual(after.ui.sampleSelection, []); assert.equal(after.ui.sampleAnchor, null);
});

test('invalid deletion IDs fail atomically before saving, normalizing, or migrating state', () => {
  const {state, meta, group} = fixture(), replacement = plan('pending-unsaved', 89); state.plan = replacement;
  state.ui.sampleSelection = ['a', 'gone']; state.ui.sampleAnchor = 'gone';
  const savedPlan = group.plan, savedView = group.view, entries = state.workspace.entries;
  for (const [ids, pattern] of [
    [['a', 'missing'], /unknown logical entry/], [['a', ''], /safe ID/], [['a', null], /safe ID/],
    [['a', 4], /safe ID/], [['a', '__proto__'], /safe ID/], ['a', /array/], [null, /array/], [undefined, /array/]
  ]) unchangedOnError(state, () => W.removeEntries(state, meta, ids), pattern);
  assert.equal(state.plan, replacement); assert.equal(group.plan, savedPlan); assert.equal(group.view, savedView); assert.equal(state.workspace.entries, entries);
  const old = legacy(); unchangedOnError(old, () => W.removeEntries(old, meta, ['a', 'missing']), /unknown logical entry/);
  assert.equal(Object.hasOwn(old, 'workspace'), false);
  const noOpBefore = JSON.stringify(state);
  assert.deepEqual(W.removeEntries(state, meta, []), {removed: [], activeEntryId: 'a', empty: false});
  assert.equal(JSON.stringify(state), noOpBefore); assert.equal(group.plan, savedPlan);
});

test('valid legacy deletion migrates once and empty repeated removal remains a no-op', () => {
  const state = legacy(), meta = metadata();
  assert.deepEqual(W.removeEntries(state, meta, ['a', 'b', 'a']), {removed: ['a', 'b'], activeEntryId: null, empty: true});
  const before = JSON.stringify(state);
  assert.deepEqual(W.removeEntries(state, meta, []), {removed: [], activeEntryId: null, empty: true});
  assert.equal(JSON.stringify(state), before);
  unchangedOnError(state, () => W.removeEntries(state, meta, ['a']), /unknown logical entry/);
  W.init(state, meta); W.bind(state, meta); assert.deepEqual(state.workspace.entries, []);
});

test('workspace v2 round trips separate entry plans, group mode, views and columns', () => {
  const {state, meta, group} = fixture();
  group.gatesApplyToAll = false;
  state.plan = plan('first', 10);
  state.ui.views = {first:{x:'FSC-A'},missing:{x:'FSC-A'}};
  state.ui.tableColumns = [{gate:'first',metric:'count',channel:'FSC-A',ignored:'private'}];
  state.workspace.entries[1].plan = plan('second', 50);
  const exported = W.bundle(state, meta);
  assert.equal(exported.version, 2);
  assert.equal(exported.groups[0].gatesApplyToAll, false);
  assert.equal(exported.groups[0].view.views.missing, undefined);
  assert.deepEqual(exported.groups[0].view.tableColumns, [{gate:'first',metric:'count',channel:'FSC-A'}]);
  assert.equal(exported.groups[0].view.theme, undefined);
  assert.deepEqual(exported.entries.map(e => e.plan.gates[0].id), ['first','second']);
  const restored = legacy(); W.loadBundle(restored, meta, exported);
  assert.equal(restored.plan.gates[0].id, 'first');
  W.activate(restored, meta, 'b');
  assert.equal(restored.plan.gates[0].id, 'second');
  const invalid = plain(exported); delete invalid.entries[1].plan;
  unchangedOnError(restored, () => W.loadBundle(restored, meta, invalid), /entry.plan/);
});

test('workspace source matching only canonicalizes equivalent full representations', () => {
  const {state, meta} = fixture();
  const source = meta.samples[0]; source.total_count = source.event_count;
  source.representation = {version:1,preprocessing:'flowkit-preprocess-v1',scope:'all',event_count:3,total_count:3,channels:['SSC-A','FSC-A','FL-A'],seed:null};
  const exported = W.bundle(state, meta, {version:2}), relocated = plain(meta);
  relocated.samples[0].id = 'relocated';
  relocated.samples[0].representation.channels.reverse();
  delete relocated.samples[0].representation.seed;
  const restored = legacy(); W.loadBundle(restored, relocated, exported);
  assert.equal(restored.workspace.entries[0].sourceId, 'relocated');
  const incompatible = plain(exported);
  incompatible.entries[0].source.representation.channels.pop();
  unchangedOnError(restored, () => W.loadBundle(restored, relocated, incompatible), /unique.*got 0/);
  for (const scope of ['sampled','subset']) {
    const reduced = plain(meta), r = reduced.samples[0].representation;
    Object.assign(r,{scope,event_count:2,total_count:3,seed:42});
    reduced.samples[0].event_count = 2;
    const sampled = W.bundle(state, reduced, {version:2});
    sampled.entries[0].source.representation.channels.reverse();
    unchangedOnError(restored, () => W.loadBundle(restored, reduced, sampled), /representation conflict/);
  }
});

const {createHarness} = require('./facs15_contract_harness.cjs');
const importPlan = (h, data) => h.element('plan-file').onchange({target:{files:[{text:async()=>JSON.stringify(data)}],value:'fixture.json'}});

test('app round trips scoped plans, keeps plots, and validates exact physical IDs', async () => {
  const h=createHarness(assetDir); await h.ready();
  const s=h.app.state, g=W.activeGroup(s);
  // A logical ID may coincide with a different registered physical ID.
  s.workspace.entries[0].id='alias'; s.workspace.entries[1].id='s1'; s.ui.sampleId='alias';
  const originalPlots=[{name:'original',type:'histogram',x:'X',gate:'root'}];
  s.plan.plots=originalPlots;
  s.ui.tableColumns=[{gate:'root',metric:'median',channel:'X'}];
  const exported=plain(h.app.buildPlan());
  assert.deepEqual(exported.plots,originalPlots);
  assert.equal(exported.html_scope.mode,'group');
  assert.deepEqual(exported.html_scope.entries.map(e=>[e.id,e.sourceId]),[['alias','s1'],['s1','s2']]);
  exported.html_scope.view.theme='malicious';
  exported.html_scope.view.plotBoard={invalid:true};
  const theme=s.ui.theme, undo=h.app.undoDepth;
  h.requests.length=0;
  await importPlan(h,exported);
  assert.deepEqual(h.requests.filter(r=>r.action==='validate').map(r=>r.sampleId),['s1','s2']);
  assert.equal(h.app.undoDepth,undo+1); assert.equal(h.app.state.ui.theme,theme);
  assert.equal(h.app.state.ui.plotBoard?.invalid,undefined);
  assert.deepEqual(plain(h.app.state.ui.tableColumns),[{gate:'root',metric:'median',channel:'X'}]);
  const active=W.activeGroup(h.app.state); active.gatesApplyToAll=false;
  const perEntry=plain(h.app.buildPlan());
  assert.equal(perEntry.html_scope.mode,'entry');
  assert.deepEqual(perEntry.html_scope.entries.map(e=>e.sourceId),['s1']);
  assert.equal(g.id,active.id);
  h.requests.length=0;
  await importPlan(h,perEntry);
  assert.deepEqual(h.requests.filter(r=>r.action==='validate').map(r=>r.sampleId),['s1']);
  assert.equal(h.app.state.workspace.entries[1].plan,undefined);
});

test('app rejects unsupported facades and rolls back validation errors and raced imports', async () => {
  const h=createHarness(assetDir); await h.ready();
  const planToLoad={schema_version:1,gates:[{id:'new',type:'rectangle',dimensions:[{channel:'X',min:3}]}]};
  for (const facade of [{format:'facs-workspace-99'}, {workspace:{version:2}}, {groups:[],entries:[]}]) {
    const before=JSON.stringify(h.app.state),undo=h.app.undoDepth;
    await importPlan(h,{...planToLoad,...facade});
    assert.equal(JSON.stringify(h.app.state),before); assert.equal(h.app.undoDepth,undo);
    assert.match(h.element('status').textContent,/导入失败/);
  }
  const before=JSON.stringify(h.app.state),undo=h.app.undoDepth;
  let sent=[];
  h.interceptRequests((request,send)=>{
    if(request.action==='validate')sent.push(request.sampleId);
    if(request.action==='validate'&&request.sampleId==='s2')h.app.deliver({requestId:request.requestId,result:{valid:false,errors:{new:'fixture rejection'}}});
    else send();
  });
  await importPlan(h,planToLoad);
  assert.deepEqual(sent,['s1','s2']); assert.equal(JSON.stringify(h.app.state),before); assert.equal(h.app.undoDepth,undo);
  assert.match(h.element('status').textContent,/fixture rejection/);
  let resume;
  h.interceptRequests((request,send)=>{if(request.action==='validate'&&request.sampleId==='s2')resume=send;else send();});
  const pending=importPlan(h,planToLoad);
  await h.waitFor(()=>resume,pending);
  h.app.state.workspace.entries[1].name='renamed while validating';
  const changed=JSON.stringify(h.app.state);
  resume(); await pending;
  assert.equal(JSON.stringify(h.app.state),changed); assert.equal(h.app.undoDepth,undo);
});

test('app validates separate plans for workspace v2 logical copies of one source', async () => {
  const h=createHarness(assetDir); await h.ready();
  const initial=h.app.state, group=W.activeGroup(initial);
  group.gatesApplyToAll=false;
  const copy=W.duplicateEntry(initial,h.meta,'s1',{groupId:group.id});
  const data=W.bundle(initial,h.meta,{version:2});
  data.entries.find(e=>e.id===copy.id).plan.gates=[{id:'copy-only',type:'rectangle',dimensions:[{channel:'X',min:50}]}];
  const invalid=plain(data);
  invalid.entries.find(e=>e.id===copy.id).plan.gates[0].dimensions[0].channel='missing';
  const before=JSON.stringify(initial), undo=h.app.undoDepth;
  await importPlan(h,invalid);
  assert.equal(JSON.stringify(h.app.state),before);assert.equal(h.app.undoDepth,undo);
  h.requests.length=0;
  await importPlan(h,data);
  assert.equal(h.app.undoDepth,undo+1);
  const checked=h.requests.filter(r=>r.action==='validate'&&r.sampleId==='s1');
  assert.equal(checked.length,2);
  assert.ok(checked[1].plan.gates.some(g=>g.id==='copy-only'));
  assert.equal(h.app.state.workspace.entries.find(e=>e.id===copy.id).plan.gates[0].id,'copy-only');
});

test('scoped plan roundtrip survives regenerated legacy group IDs and checks representation', async () => {
  const first=createHarness(assetDir), reopened=createHarness(assetDir);
  await first.ready(); await reopened.ready();
  const exported=plain(first.app.buildPlan()), before=JSON.stringify(reopened.app.state);
  assert.notEqual(exported.html_scope.group.id,W.activeGroup(reopened.app.state).id);
  const changed=plain(exported);
  changed.html_scope.entries[1].representation.channels.pop();
  await importPlan(reopened,changed);
  assert.equal(JSON.stringify(reopened.app.state),before);
  assert.match(reopened.element('status').textContent,/物理来源/);
  await importPlan(reopened,exported);
  assert.equal(reopened.app.undoDepth,1);
});

test('app import restores live state and history after commit failure', async () => {
  const h=createHarness(assetDir); await h.ready();
  const owner=h.app.state, before=JSON.stringify(owner), undo=h.app.undoDepth;
  const originalSave=h.app.workspace.saveActive;
  h.app.workspace.saveActive=value=>{
    if(value===h.app.state&&value!==owner)throw new Error('injected commit failure');
    return originalSave(value);
  };
  await importPlan(h,plain(h.app.buildPlan()));
  assert.equal(h.app.state,owner);
  assert.equal(JSON.stringify(owner),before);
  assert.equal(h.app.undoDepth,undo);
  assert.match(h.element('status').textContent,/injected commit failure/);
});

(async()=>{
  let passed = 0;
  for (const {name, fn} of tests) {
    try { await fn(); passed++; console.log('PASS ' + name); }
    catch (error) { console.error('FAIL ' + name + '\n' + (error.stack || error)); }
  }
  console.log(`HTML workspace fixtures: ${passed}/${tests.length} passed`);
  if (passed !== tests.length) process.exitCode = 1;
})();
