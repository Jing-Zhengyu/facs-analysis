'use strict';

// Regression: importing several FCS files in one batch commits the later files
// with activate=false. Selecting one of those later samples must resolve its
// physical source (with channels) even though no refresh() ran after the append.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHarness} = require('./facs15_contract_harness.cjs');

const assetDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const firstPath = process.argv[3];
const secondPath = process.argv[4];
assert.ok(firstPath && secondPath, 'Two distinct FCS fixtures are required');

function fileOf(filePath, name) {
  const bytes = fs.readFileSync(filePath);
  return {name, size: bytes.length, type: 'application/octet-stream', lastModified: 0, webkitRelativePath: '',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)};
}

(async () => {
  const h = createHarness(assetDir, {ids: [], ui: {sampleId: null, x: null, y: null, ranges: {}}});
  await h.setup();
  const controller = h.app.optional.importController || h.app.optional.fcsImportController;
  const files = [
    fileOf(firstPath, '001_batch_first.fcs'),
    fileOf(secondPath, '002_batch_second.fcs'),
  ];
  const staged = controller.importFiles(files);
  await h.settle();
  const dialog = await h.waitFor(() => h.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), staged);
  assert.ok(dialog, 'Batch import must open its confirmation dialog');
  await h.fire('fcs-import-confirm', 'click');
  await staged;
  await h.waitFor(() => h.app.state.workspace.entries.length === 2);
  await h.settle();

  const entries = h.app.state.workspace.entries;
  assert.equal(entries.length, 2, 'Both sources must be imported');
  assert.equal(h.meta.samples.length, 2);
  const rows = h.element('sample-list').querySelectorAll('.sample-row');
  assert.equal(rows.length, 2);

  // Select the second sample, whose import committed with activate=false.
  const second = rows[1];
  h.doc.dispatchSync(second, 'pointerdown', {pointerId: 31, button: 0, isPrimary: true, clientX: 10, clientY: 10});
  h.doc.dispatchSync(second, 'pointerup', {pointerId: 31, clientX: 10, clientY: 10});
  h.doc.dispatchSync(second, 'click', {});
  await h.settle();

  assert.equal(h.app.state.ui.sampleId, entries[1].id, 'Clicking the second sample selects it');
  const statuses = [...h.element('comparison-board').querySelectorAll('[data-board-status]')];
  assert.ok(statuses.length > 0, 'The plot board must expose its panel status');
  assert.ok(!statuses.some(row => row.getAttribute('data-board-status') === 'invalid' && /Sample needs channels/.test(row.textContent)),
    'The imported second sample must not fail with "Sample needs channels"');
  assert.ok(!/Sample needs channels/.test(h.element('status').textContent));
  const sourceId = entries[1].sourceId;
  assert.ok(h.requests.some(request => request.action === 'view' && request.sampleId === sourceId),
    'Selecting the second imported sample must request its view');
  await h.ready();
  assert.equal(h.element('plot-error').textContent, '');
  console.log('Workbench batch import contracts passed');
})().catch(error => { console.error(error); process.exit(1); });
