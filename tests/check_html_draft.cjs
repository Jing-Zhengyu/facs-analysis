'use strict';

// Browser-draft contracts for the offline workbench. A draft stores the
// workspace/plan/view state only (never the events), so reopening a copy can
// lose the samples that were imported into the page. These cases pin the
// behaviour that made "恢复草稿" look like a no-op: the restore must not throw,
// must keep what it can, and must say what could not come back.
// Usage: node check_html_draft.cjs <assets/report> [--case=<substring>] [--import-fcs=<file>]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, plain } = require('./facs15_contract_harness.cjs');

const assetDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const flag = name => process.argv.slice(3).find(a => a.startsWith('--' + name + '='))?.slice(name.length + 3);
const selected = flag('case') || '', tests = [];
const test = (id, fn) => tests.push({ id, fn });

const blankHarness = (extra = {}) => createHarness(assetDir, {
  ids: [], ui: { sampleId: null, x: null, y: null, ranges: {} }, ...extra,
});
const draftKey = h => 'facs-draft-' + h.meta.report_id;
// The app debounces storage writes through setTimeout(350), which the harness
// never runs; every case therefore seeds `draftSaved` and calls saveDraft()
// directly, which is the same code the debounce would call.
function seedDraft(h, state, extra = {}) {
  const draft = { at: Date.now(), baseline: 'seed', state, ...extra };
  h.app.setDraftSaved(draft);
  h.element('restore-banner').hidden = false;
  return draft;
}

test('draft.waits-for-missing-source-without-discarding-its-plan', async () => {
  const h = blankHarness();
  await h.setup();
  const state = plain(h.app.state);
  const groupId = state.workspace.groups[0].id;
  state.workspace.groups[0].plan.gates.push({
    id: 'Gate 1', parent: 'root', space: 'transformed', type: 'rectangle',
    dimensions: [{ channel: 'X', min: 0, max: 10 }], color: '#0e7cb5',
  });
  state.workspace.entries.push({ id: 'draft-entry-1', name: '001_page_import.fcs', groupId, sourceId: 'fcs-vanished-1' });
  state.ui.sampleId = 'draft-entry-1';
  seedDraft(h, state);
  const undoBefore = h.app.undoDepth;

  await h.fire('restore-draft', 'click');
  await h.ready();
  await h.settle();

  assert.equal(h.element('restore-banner').hidden, false);
  assert.equal(h.app.state.workspace.entries.length, 0);
  assert.ok(!h.app.state.plan.gates.some(g => g.id === 'Gate 1'));
  assert.match(h.element('restore-banner-text').textContent, /1 份来源缺失/);
  assert.equal(h.app.undoDepth, undoBefore);
});

test('draft.restore-keeps-entries-whose-sources-are-still-there', async () => {
  const h = createHarness(assetDir, { ids: ['s1'], ui: { sampleId: 's1', x: 'X', y: 'Y', ranges: {} } });
  await h.setup();
  const state = plain(h.app.state);
  state.workspace.entries.push({ id: 'draft-copy-1', name: '002_s1_copy.fcs', groupId: state.workspace.groups[0].id, sourceId: 's1' });
  seedDraft(h, state);

  await h.fire('restore-draft', 'click');
  await h.ready();
  await h.settle();

  assert.equal(h.element('restore-banner').hidden, true);
  assert.equal(h.app.state.workspace.entries.length, 2, 'Entries with a live source restore as they are');
  assert.equal(h.element('status').textContent.includes('数据不在本文件中'), false);
  assert.match(h.element('status').textContent, /已恢复此浏览器中的草稿/);
});

test('draft.rebinds-per-sample-plan-after-reimport', async () => {
  const fcsPath = flag('import-fcs');
  assert.ok(fcsPath, 'Use the pytest wrapper or supply --import-fcs=<synthetic.fcs>');
  // 1. Blank workbench: import FCS into the page, gate, then save a draft.
  const h = blankHarness();
  await h.setup();
  const controller = h.app.optional.importController || h.app.optional.fcsImportController;
  const bytes = fs.readFileSync(path.resolve(fcsPath));
  const file = { name: '001_probe.fcs', size: bytes.length, type: 'application/octet-stream', lastModified: 0, webkitRelativePath: '',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  const staged = controller.importFiles([file]);
  await h.settle();
  const dialog = await h.waitFor(() => h.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), staged);
  assert.ok(dialog, 'Staged import must ask for confirmation');
  await h.fire('fcs-import-confirm', 'click');
  await staged;
  await h.ready();
  assert.equal(h.app.state.workspace.entries.length, 1);
  assert.equal(h.meta.samples.length, 1, 'The imported FCS is registered for this session only');
  const entry = h.app.state.workspace.entries[0];
  entry.name = '草稿重命名样本';
  h.app.state.workspace.groups[0].gatesApplyToAll = false;
  entry.plan = plain(h.app.state.plan);
  entry.plan.gates.push({id:'Entry-only gate', parent:'root', space:'transformed', type:'rectangle', dimensions:[{channel:'X', min:0, max:10}]});
  h.app.state.plan = entry.plan;
  h.app.saveDraft();
  assert.match(h.element('save-status').textContent, /不含页面导入的 1 个样本数据/,
    'The saved draft must admit it does not carry the page-imported events');
  const stored = h.storage.get(draftKey(h));
  assert.ok(stored, 'The draft reached storage');
  const reportId = h.meta.report_id, savedHTML = h.html;

  // 2. Reopen the same blank file: the page-imported source is gone again.
  const reopened = createHarness(assetDir, { html: savedHTML, storage: { seed: { ['facs-draft-' + reportId]: stored } } });
  await reopened.setup();
  assert.equal(reopened.meta.samples.length, 0, 'Reopening the blank file has no embedded sources');
  reopened.app.setDraftSaved(JSON.parse(stored));
  reopened.element('restore-banner').hidden = false;

  await reopened.fire('restore-draft', 'click');
  await reopened.ready();
  await reopened.settle();

  assert.equal(reopened.element('restore-banner').hidden, false, 'The missing source must not consume the draft');
  assert.match(reopened.element('restore-banner-text').textContent, /来源缺失/);
  const retry = reopened.app.optional.importController.importFiles([file]);
  await reopened.waitFor(() => reopened.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), retry);
  await reopened.fire('fcs-import-confirm', 'click'); await retry; await reopened.ready();
  await reopened.fire('restore-draft', 'click'); await reopened.ready();
  assert.equal(reopened.element('restore-banner').hidden, true);
  const recovered = reopened.app.state.workspace.entries[0];
  assert.equal(recovered.id, entry.id);
  assert.equal(recovered.name, entry.name);
  assert.ok(recovered.plan.gates.some(g => g.id === 'Entry-only gate'));
});

test('draft.full-storage-never-deletes-other-reports', async () => {
  const older = { at: 1, state: {} }, newer = { at: 2, state: {} };
  const options = { ids: [], ui: { sampleId: null, x: null, y: null, ranges: {} },
    storage: { quota: Infinity, seed: { 'facs-draft-older': JSON.stringify(older), 'facs-draft-newer': JSON.stringify(newer) } } };
  const h = createHarness(assetDir, options);
  await h.setup();
  const key = draftKey(h);
  const payload = JSON.stringify({ at: Date.now(), baseline: null, appearanceBaseline: null, state: h.app.state });
  // Room for the new draft plus one other report, but not for both.
  options.storage.quota = payload.length + key.length + ('facs-draft-newer'.length + JSON.stringify(newer).length);

  h.app.saveDraft();

  assert.match(h.element('save-status').textContent, /草稿未能保存/);
  assert.equal(h.storage.has('facs-draft-older'), true);
  assert.equal(h.storage.has('facs-draft-newer'), true);
  assert.equal(h.storage.has(key), false);
});

test('draft.write-keeps-other-drafts-when-it-cannot-fit-at-all', async () => {
  const options = { ids: [], ui: { sampleId: null, x: null, y: null, ranges: {} },
    storage: { quota: 40, seed: { 'facs-draft-other': JSON.stringify({ at: 1, state: {} }) } } };
  const h = createHarness(assetDir, options);
  await h.setup();

  h.app.saveDraft();

  assert.match(h.element('save-status').textContent, /草稿未能保存/, 'A full bucket must be reported, not hidden');
  assert.match(h.element('status').textContent, /草稿未能保存/);
  assert.equal(h.storage.has('facs-draft-other'), true, 'A hopeless write never costs another report its draft');
});

test('draft.detects-a-first-write-from-another-tab', async () => {
  const h = createHarness(assetDir, { ids: ['s1'] });
  await h.setup();
  const key = draftKey(h), remote = JSON.stringify({ at: Date.now(), state: plain(h.app.state) });
  h.storage.set(key, remote);
  h.app.state.ui.showSampleRail = false;
  h.app.saveDraft();
  assert.equal(h.storage.get(key), remote);
  assert.equal(h.app.state.ui.showSampleRail, false);
  assert.match(h.element('save-status').textContent, /另一标签页/);
  await h.fire('discard-draft', 'click');
  assert.equal(h.storage.has(key), false);
  assert.equal(h.app.state.ui.showSampleRail, false);
});

(async () => {
  let passed = 0;
  const cases = tests.filter(t => !selected || t.id.includes(selected));
  assert.ok(cases.length, 'No matching draft contract cases');
  for (const { id, fn } of cases) {
    try { await fn(); passed++; console.log('PASS ' + id); }
    catch (error) { console.error('FAIL ' + id + '\n' + (error.stack || error)); }
  }
  console.log(`FACS draft contracts: ${passed}/${cases.length} passed`);
  process.exitCode = passed === cases.length ? 0 : 1;
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
