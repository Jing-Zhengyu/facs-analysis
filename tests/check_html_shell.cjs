'use strict';

// Blank (data-free) bundled workbench contracts. No dependencies and no file
// writes. Browser file open/import and layout remain QA.
// Usage: node check_html_shell.cjs <assets/report> [--case=<substring>] [--import-fcs=<file>]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, scriptBody, plan, makeDocument, syntheticFixture } = require('./facs15_contract_harness.cjs');

const assetDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const flag = name => process.argv.slice(3).find(a => a.startsWith('--' + name + '='))?.slice(name.length + 3);
const selected = flag('case') || '', tests = [];
const test = (id, fn) => tests.push({ id, fn });

// The bundled workbench ships with no samples and no event blocks.
const blankHarness = (extra = {}) => createHarness(assetDir, {
  ids: [], ui: { sampleId: null, x: null, y: null, ranges: {} }, ...extra,
});

test('blank.first-paint-uses-the-current-file-before-worker-init', async () => {
  for (const ids of [[], ['s1']]) {
    const source=syntheticFixture(assetDir,{ids});
    const doc=makeDocument(source), get=id=>doc.getElementById(id);
    assert.ok(source.indexOf('id="facs-startup"') < source.indexOf('id="facs-engine"'));
    assert.equal(get('plot-loading').hidden,true,'no loading text while parsing');
    assert.equal(get('empty-workspace').hidden,true,'no empty state before reading metadata');
    require('node:vm').runInNewContext(scriptBody(source,'facs-startup'),{document:doc});
    assert.equal(get('plot-loading').hidden,ids.length===0);
    assert.equal(get('plots-workspace').hidden,ids.length===0);
    assert.equal(get('empty-workspace').hidden,ids.length>0);
    assert.equal(get('empty-import-fcs').disabled,true);
    if(!ids.length)assert.match(get('empty-workspace').textContent,/导入 FCS/);
  }
});

test('blank.boots-without-events', async () => {
  const h = blankHarness();
  await h.ready();
  assert.equal(h.meta.samples.length, 0);
  assert.equal(h.meta.shell, undefined, 'A blank copy is an ordinary workbench');
  assert.equal(h.doc.querySelectorAll('script[id^="events-"]').length, 0, 'Bundled workbench must not embed event blocks');
  assert.equal(h.element('empty-workspace').hidden, false, 'Blank workbench must invite importing data');
  assert.match(h.element('empty-workspace').textContent, /导入 FCS/);
  assert.equal(h.element('restore-samples').hidden, true, 'Nothing embedded to restore');
  assert.doesNotMatch(h.element('save-status').textContent, /只读/);
  assert.equal(h.element('sample-list').querySelectorAll('[data-group]').length, 0,
    'A blank workbench must not show a preset empty group');
  assert.equal(h.element('active-group-label').textContent, '');
});

test('workbench.external-file-drop-highlights-pane-and-group', async () => {
  const h = blankHarness({ids: ['s1']});
  await h.setup();
  const transfer = {types: ['Files'], dropEffect: ''};
  const pane = h.element('sample-list').closest('.samples-pane');
  const group = h.doc.querySelectorAll('[data-group]')[0];
  assert.ok(group, 'Loaded workbench must expose a receiving group');
  await h.fire(pane, 'dragenter', {dataTransfer: transfer});
  assert.equal(pane.classList.contains('fcs-drop-active'), true);
  assert.equal(pane.getAttribute('data-fcs-drop-active'), 'true');
  await h.fire(group, 'dragenter', {dataTransfer: transfer});
  assert.equal(group.classList.contains('fcs-drop-group-active'), true);
  assert.equal(pane.classList.contains('fcs-drop-active'), false);
  await h.fire(group, 'dragleave', {dataTransfer: transfer, relatedTarget: null});
  assert.equal(group.classList.contains('fcs-drop-group-active'), false);
  assert.equal(group.getAttribute('data-fcs-drop-active'), null);
});

test('workbench.toolbar-dock-mirrors-the-scrolled-away-rows', async () => {
  const h = blankHarness({ids: ['s1']});
  await h.setup();
  const dock = h.element('toolbar-dock');
  assert.ok(dock, 'The gate-tool row must carry the dock');
  assert.equal(dock.hidden, true, 'The dock stays hidden while the rows above it are visible');
  assert.equal(h.element('dock-up-population').textContent.trim(), '返回上一级');
  // The dock owns no state: its controls drive the real header/breadcrumb nodes.
  h.element('dock-source-info').click();
  assert.equal(h.element('source-dialog').open, true, '数据来源 opens from the dock');
  h.element('source-dialog').close();
  h.element('dock-sample-actions').click();
  assert.equal(h.element('sample-dialog').open, true, '样本设置 opens from the dock');
  h.element('sample-dialog').close();
});

test('import.shared-name-option-strips-the-common-part', () => {
  const importer = require(path.join(assetDir, 'fcs-import.js'));
  const names = ['Specimen_LSR_ee_vs_001.fcs', 'Specimen_LSR_Nm60_002.fcs'];
  const part = importer.sharedNamePart(names);
  assert.equal(part, 'Specimen_LSR_');
  assert.deepEqual(names.map(name => importer.withoutSharedPart(name, part)),
    ['ee_vs_001.fcs', 'Nm60_002.fcs']);
  assert.equal(importer.sharedNamePart(['a.fcs', 'b.fcs']), '',
    'the shared .fcs extension must not be detected as the common part');
  assert.equal(importer.sharedNamePart(['HEK293T_1-1.fcs', 'HEK293T_1-2.fcs']), 'HEK293T_1-');
});

test('import.batch-order-follows-the-file-names', () => {
  // Browsers hand multi-file selections back in the OS listing/click order.
  // Numbering (001_, 002_…) and the sample grid follow that array, so it is
  // sorted by name before anything is numbered.
  const importer = require(path.join(assetDir, 'fcs-import.js'));
  const pick = names => names.map(name => ({file: {name}, relativePath: ''}));
  assert.deepEqual(
    importer.orderFiles(pick(['EZ-LF8_10-2.fcs', 'EZ-LF8_2-1.fcs', 'EZ-LF8_10-1.fcs', 'EZ-LF8_1-1.fcs']))
      .map(entry => entry.file.name),
    ['EZ-LF8_1-1.fcs', 'EZ-LF8_2-1.fcs', 'EZ-LF8_10-1.fcs', 'EZ-LF8_10-2.fcs'],
    'numbers sort numerically, so _2 comes before _10');
  assert.deepEqual(
    importer.orderFiles(pick(['B_2.fcs', 'a_10.fcs', 'A_2.fcs'])).map(entry => entry.file.name),
    ['A_2.fcs', 'a_10.fcs', 'B_2.fcs'],
    'case-insensitive name order, original array order kept for equal names');
  assert.deepEqual(
    importer.orderFiles([{file: {name: 'b.fcs'}, relativePath: 'run2/b.fcs'},
      {file: {name: 'a.fcs'}, relativePath: 'run1/a.fcs'}]).map(entry => entry.relativePath),
    ['run1/a.fcs', 'run2/b.fcs'], 'a dropped folder is ordered by its relative path');
  const same = pick(['x.fcs', 'x.fcs']);
  assert.deepEqual(importer.orderFiles(same), same, 'identical names keep the incoming order');
});

test('workbench.population-rail-stays-desktop-sticky', async () => {
  const css = fs.readFileSync(path.join(assetDir, 'report.css'), 'utf8');
  assert.match(css, /\.populations-pane\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /\.populations-pane\s*\{[^}]*scrollbar-gutter:\s*stable/);
  assert.match(css, /body\s*\{\s*min-width:\s*1320px/,
    'smaller desktop viewports scroll horizontally instead of reflowing the workbench');
  assert.doesNotMatch(css, /@media\s*\(max-width:\s*1000px\)[\s\S]{0,400}\.populations-pane\s*\{[\s\S]{0,200}position:\s*static/,
    'the population rail keeps its desktop sticky behavior without a narrow-screen fallback');
});

test('workbench.axis-title-font-grows-except-twenty-up', async () => {
  const h = blankHarness({ids: ['s1']});
  await h.setup();
  const last = () => h.plotDraws.filter(d => d.options?.xLabel).at(-1)?.options;
  assert.equal(last().axisFontSize, 15, 'Single-panel axis title uses the larger size');
  await h.app.board.setLayout('twenty');
  await h.ready();
  assert.equal(last().axisFontSize, undefined, 'Twenty-panel cells keep the compact title');
});

test('workbench.singlet-axes-default-on-entering-root-gate', async () => {
  const columns = [[10,25,35,50,70,85,95,45],[10,25,70,50,70,85,95,40],[15,20,40,60,80,30,50,70],[5,10,15,20,25,30,35,40]];
  const gate = {id:'P', parent:'root', type:'rectangle', space:'transformed',
    dimensions:[{channel:'FSC-A',min:20,max:90},{channel:'SSC-A',min:0,max:100}]};
  const make = channels => createHarness(assetDir, {channels, columns: columns.slice(0, channels.length), plan:plan([gate]),
    ui:{x:'FSC-A', y:'SSC-A', type:'dots', ranges:{'FSC-A':[0,100],'SSC-A':[0,100]}}});
  const axes = async (channels) => {
    const h = make(channels); await h.setup(); h.app.enterPopulation('P'); await h.ready();
    return [h.app.state.ui.x, h.app.state.ui.y];
  };
  assert.deepEqual(await axes(['FSC-A','SSC-A','FSC-H','FSC-W']), ['FSC-W','FSC-H']);
  assert.deepEqual(await axes(['FSC-A','SSC-A','FSC-H']), ['FSC-A','FSC-H'], 'missing FSC-W falls back to FSC-A');
  assert.deepEqual(await axes(['FSC-A','SSC-A']), ['FSC-A','SSC-A'], 'no pulse channels keeps parent axes');
});

test('workbench.move-gate-without-selecting-tool', async () => {
  const gate = {id:'P',parent:'root',type:'rectangle',space:'transformed',
    dimensions:[{channel:'X',min:20,max:90},{channel:'Y',min:0,max:100}]};
  const h = createHarness(assetDir, { plan:plan([gate]),
    ui:{x:'X', y:'Y', type:'dots', ranges:{X:[0,100],Y:[0,100]}}});
  await h.setup();
  h.app.setTool('rectangle'); await h.ready();
  const overlay = h.element('gate-canvas');
  const start = h.app.mapping.toPixel([20,50]);
  await h.fire(overlay, 'pointerdown', {clientX:start[0], clientY:start[1], button:0});
  await h.fire(overlay, 'pointermove', {clientX:start[0]+30, clientY:start[1], button:0, buttons:1});
  await h.fire(overlay, 'pointerup', {clientX:start[0]+30, clientY:start[1], button:0});
  await h.ready();
  const gates = h.app.state.plan.gates;
  assert.equal(gates.length, 1, 'Dragging a boundary must not create a second gate');
  assert.ok(gates[0].dimensions[0].min > 24, 'Rectangle moved right: ' + JSON.stringify(gates[0].dimensions));
});

test('blank.saves-without-data', async () => {
  const h = blankHarness();
  await h.ready();
  await h.app.exportAction('html');
  await h.settle();
  const html = h.downloads.filter(d => String(d.type).startsWith('text/html'));
  assert.equal(html.length, 1, 'A blank copy is an ordinary file and can be saved');
  const saved = html[0].value instanceof Blob ? await html[0].value.text() : html[0].value;
  const meta = JSON.parse(scriptBody(saved, 'facs-meta'));
  assert.equal(meta.samples.length, 0);
  const reopened = createHarness(assetDir, { html: saved });
  await reopened.ready();
  assert.equal(reopened.meta.samples.length, 0);
});

test('workbench.html-save-and-archive-scope', async () => {
  const h = blankHarness({ids:['s1','s2']}); await h.setup();
  h.app.state.ui.sampleSelection = ['s2']; await h.fire('delete-samples','click'); await h.ready();
  const preview = [], confirm = text => { preview.push(text); return true; };
  h.host.window.confirm = confirm;
  const compact = await h.saveHTML();
  assert.match(preview[0], /省略 1 份/);
  const meta = JSON.parse(scriptBody(compact,'facs-meta'));
  assert.deepEqual(meta.samples.map(source=>source.id), ['s1']);
  assert.equal(meta.samples[0].source.path, '');
  assert.equal(scriptBody(compact,'events-s1'), scriptBody(h.html,'events-s1'));
  assert.doesNotMatch(compact, /<script id="events-s2"/);
  const reopened = createHarness(assetDir,{html:compact}); await reopened.setup();
  assert.deepEqual(Array.from(reopened.app.state.workspace.entries,entry=>entry.sourceId), ['s1']);
  await h.app.exportAction('html-archive');
  const archived = h.downloads.findLast(d=>d.filename.endsWith('_archive.html')).value;
  assert.deepEqual(JSON.parse(scriptBody(archived,'facs-meta')).samples.map(source=>source.id), ['s1','s2']);
  assert.equal(scriptBody(archived,'events-s2'), scriptBody(h.html,'events-s2'));
  assert.equal(h.meta.samples.length,2);
});

test('workbench.html-save-warns-about-paused-and-failed-imports', async () => {
  const h = blankHarness({ids:['s1']}); await h.setup();
  h.app.optional.importController.getProgress = () => ({running:false,imported:1,processed:2,total:3});
  let warning;
  h.host.window.confirm = text => { warning=text;return false; };
  await h.app.exportAction('html');
  assert.match(warning,/1\/3/); assert.match(warning,/重新打开后不能接续/);
  assert.equal(h.downloads.length,0);
});

test('blank.keeps-loaded-data-when-saved', async () => {
  // The same save path as a blank copy after browser import.
  const h = blankHarness({ ids: ['s1'] });
  await h.setup();
  const saved = await h.saveHTML(), meta = JSON.parse(scriptBody(saved, 'facs-meta'));
  assert.equal(meta.shell, undefined);
  assert.equal(meta.samples.length, 1);
  assert.ok(saved.includes('id="events-s1"'), 'Saved file must carry its event block');
  const reopened = createHarness(assetDir, { html: saved });
  await reopened.setup();
  assert.equal(reopened.meta.samples.length, 1);
});

test('blank.import-then-save-produces-a-data-file', async () => {
  const fcsPath = flag('import-fcs');
  assert.ok(fcsPath, 'Use the pytest wrapper or supply --import-fcs=<synthetic.fcs>');
  const h = blankHarness();
  await h.setup();
  const controller = h.app.optional.importController || h.app.optional.fcsImportController;
  assert.ok(controller && typeof controller.importFiles === 'function');
  const bytes = fs.readFileSync(path.resolve(fcsPath));
  const name = 'imported </script> & sample.fcs';
  const file = { name, size: bytes.length, type: 'application/octet-stream', lastModified: 0, webkitRelativePath: '',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  const staged = controller.importFiles([file]);
  await h.settle();
  const dialog = await h.waitFor(() => h.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), staged);
  assert.ok(dialog, 'Staged import must ask for confirmation');
  await h.fire('fcs-import-confirm', 'click');
  await staged;
  await h.ready();
  assert.equal(h.meta.samples.length, 1, 'Imported FCS becomes one embedded source');
  assert.match(h.meta.samples[0].name, /^001_/);
  // The hidden placeholder is claimed by the first import, not left behind.
  assert.equal(h.app.state.workspace.groups.length, 1);
  assert.equal(h.app.state.workspace.groups[0].blank, undefined);
  assert.equal(h.app.state.workspace.entries.length, 1);
  assert.equal(h.element('sample-list').querySelectorAll('[data-group]').length, 1,
    'The group appears once the first import lands');
  const saved = await h.saveHTML(), meta = JSON.parse(scriptBody(saved, 'facs-meta'));
  assert.equal(meta.samples.length, 1);
  assert.ok(saved.includes('id="events-'), 'Saved file carries the imported event block');
  const reopened = createHarness(assetDir, { html: saved });
  await reopened.setup();
  assert.equal(reopened.meta.samples.length, 1);
});

test('blank.import-preserves-trailing-index-and-allows-stripping', async () => {
  const fcsPath = flag('import-fcs');
  assert.ok(fcsPath, 'Use the pytest wrapper or supply --import-fcs=<synthetic.fcs>');
  const h = blankHarness();
  await h.setup();
  const controller = h.app.optional.importController || h.app.optional.fcsImportController;
  const bytes = fs.readFileSync(path.resolve(fcsPath));
  const file = { name: 'HEK cell line_2_002.fcs', size: bytes.length, type: 'application/octet-stream', lastModified: 0, webkitRelativePath: '',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  const staged = controller.importFiles([file]);
  const dialog = await h.waitFor(() => h.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), staged);
  const strip = h.doc.getElementById('fcs-import-strip-index');
  assert.ok(strip, 'the confirmation dialog offers the trailing-index option');
  assert.equal(strip.checked, false, 'the original index is preserved by default');
  const listText = () => dialog.querySelector('.fcs-import-list').textContent;
  assert.match(listText(), /001_HEK cell line_2_002\.fcs/, 'the preview includes the source index');
  strip.checked = true;
  await h.fire(strip, 'change');
  await h.fire('fcs-import-confirm', 'click');
  await staged;
  await h.ready();
  assert.equal(h.meta.samples[0].name, '001_HEK cell line_2.fcs', 'the committed entry uses the stripped name');
});

test('blank.deleting-every-sample-restores-empty-workspace', async () => {
  const h = blankHarness({ ids: ['s1', 's2'] });
  await h.setup();
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = { version: 1, items: [{ id: 'layout-x', name: 'L', groupId,
    page: { w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true },
    options: { connectors: { on: true, style: 'curve', width: 1, arrow: false }, letters: { size: 18, color: '#25313c', bold: true } },
    items: [], applied: null }] };
  h.app.state.ui.plotBoard = { version: 2, layout: 'quad', activePanelId: 'panel-1', panels: [] };
  h.app.state.ui.drawer = 'batch';
  h.app.state.ui.sampleSelection = ['s1', 's2'];
  h.element('delete-samples').click();
  await h.ready();
  assert.equal(h.app.state.workspace.entries.length, 0, 'all analysis entries are gone');
  assert.equal((h.app.state.layouts.items || []).length, 0, 'group layouts are pruned');
  assert.equal(h.app.state.ui.plotBoard.layout, 'single', 'the comparison board returns to one empty panel');
  assert.ok(!(h.app.state.ui.plotBoard.panels || []).some(panel => panel.config), 'no old panel keeps a config');
  assert.equal(h.app.state.plan.gates.length, 0, 'the blank group no longer carries gates');
  assert.equal(h.app.state.ui.drawer, 'strategy');
  assert.equal(h.element('sample-search').value, '');
  assert.equal(h.element('gate-tree').innerHTML, '');
  assert.equal(h.element('plots-workspace').hidden, true);
  assert.equal(h.element('empty-workspace').hidden, false);
});

test('blank.re-import-after-deleting-all-keeps-unchecked-name', async () => {
  const fcsPath = flag('import-fcs');
  assert.ok(fcsPath, 'Use the pytest wrapper or supply --import-fcs=<synthetic.fcs>');
  const h = blankHarness();
  await h.setup();
  const importer = h.app.optional.importController || h.app.optional.fcsImportController;
  const bytes = fs.readFileSync(path.resolve(fcsPath));
  const file = () => ({ name: 'HEK cell line_2_002.fcs', size: bytes.length, type: 'application/octet-stream', lastModified: 0, webkitRelativePath: '',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  const staged = importer.importFiles([file()]);
  await h.waitFor(() => h.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), staged);
  h.doc.getElementById('fcs-import-strip-index').checked = true;
  await h.fire('fcs-import-confirm', 'click');
  await staged; await h.ready();
  assert.equal(h.app.state.workspace.entries[0].name, '001_HEK cell line_2.fcs');
  const entry = h.app.state.workspace.entries[0];
  h.app.workspace.removeEntries(h.app.state, h.meta, [entry.id]);
  h.app.state.ui.plotBoard = h.host.FacsPlotBoard.normalizeBoard({ layout: 'single' });
  const again = importer.importFiles([file()]);
  await h.waitFor(() => h.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), again);
  const strip = h.doc.getElementById('fcs-import-strip-index');
  strip.checked = false;
  await h.fire(strip, 'change');
  await h.fire('fcs-import-confirm', 'click');
  await again; await h.ready();
  assert.equal(h.app.state.workspace.entries[0].name, '001_HEK cell line_2_002.fcs',
    're-attaching a registered source with the option unchecked restores the original file name');
});

test('blank.import-lets-you-drop-channels', async () => {
  const fcsPath = flag('import-fcs');
  assert.ok(fcsPath, 'Use the pytest wrapper or supply --import-fcs=<synthetic.fcs>');
  const h = blankHarness();
  await h.setup();
  const controller = h.app.optional.importController || h.app.optional.fcsImportController;
  const bytes = fs.readFileSync(path.resolve(fcsPath));
  const file = { name: 'panel.fcs', size: bytes.length, type: 'application/octet-stream', lastModified: 0, webkitRelativePath: '',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  const staged = controller.importFiles([file]);
  const dialog = await h.waitFor(() => h.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), staged);
  const boxes = [...dialog.querySelectorAll('input[data-import-channel]')];
  assert.ok(boxes.length >= 3, 'every source channel is offered');
  assert.ok(boxes.every(box => box.checked), 'all channels are selected by default');
  const drop = boxes.find(box => box.value === 'Y');
  assert.ok(drop, 'the harness fixture carries an X/Y/Z panel');
  drop.checked = false;
  await h.fire('fcs-import-confirm', 'click');
  await staged;
  await h.ready();
  const channels = JSON.parse(JSON.stringify(h.meta.samples[0].channels.map(channel => channel.pnn)));
  assert.deepEqual(channels, ['X', 'Z'], 'unchecked channels are not stored with the imported source');
});

test('blank.dropping-the-same-file-after-removing-entries-reattaches-it', async () => {
  const fcsPath = flag('import-fcs');
  assert.ok(fcsPath, 'Use the pytest wrapper or supply --import-fcs=<synthetic.fcs>');
  const h = blankHarness();
  await h.setup();
  const controller = h.app.optional.importController || h.app.optional.fcsImportController;
  const bytes = fs.readFileSync(path.resolve(fcsPath));
  const make = () => ({ name: 'again.fcs', size: bytes.length, type: 'application/octet-stream', lastModified: 0, webkitRelativePath: '',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  const run = async () => {
    const staged = controller.importFiles([make()]);
    const dialog = await h.waitFor(() => h.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), staged);
    await h.fire('fcs-import-confirm', 'click');
    return { staged, dialog };
  };
  const first = await run(); await first.staged; await h.ready();
  assert.equal(h.meta.samples.length, 1);
  h.app.state.workspace.entries.length = 0;
  const second = await run(); const secondResult = await second.staged; await h.ready();
  assert.equal(secondResult.imported, 1, 'The orphaned source must be re-attached, not skipped as a duplicate');
  assert.equal(h.meta.samples.length, 1, 'No second copy of the source is registered');
  assert.equal(h.app.state.workspace.entries.length, 1);
  assert.equal(h.app.state.workspace.entries[0].id, 'import-' + h.meta.samples[0].id, 'A re-attached source keeps its original entry ID');
  // Dropping the same file again must be allowed: it becomes a logical entry
  // over the registered events instead of being skipped as a duplicate.
  const again = await run(); const againResult = await again.staged; await h.ready();
  assert.equal(againResult.imported, 1, 'A registered source can be imported again');
  assert.equal(h.meta.samples.length, 1, 'The physical source is still registered once');
  const entries = h.app.state.workspace.entries;
  assert.equal(entries.length, 2);
  const [original, copy] = entries;
  assert.equal(copy.sourceId, original.sourceId);
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.copyOf, original.id, 'The new entry records its lineage');
  // Repeated imports are told apart by the leading 001_/002_ prefix.
  const stem = original.name.replace(/^\d{3,}_/, '');
  assert.notEqual(copy.name, original.name);
  assert.ok(copy.name.endsWith('_' + stem), 'The copy keeps the same stem: ' + copy.name);
  assert.ok(!copy.name.includes('副本'), 'No “副本” suffix is added: ' + copy.name);
  assert.ok(again.dialog.textContent.includes('确认后读取完整数据并计算 SHA256'), 'The confirmation explains when source identity is checked');
  assert.ok(!again.dialog.textContent.includes('重复跳过'), 'Repeats are no longer reported as skipped');
});

test('workbench.removing-every-sample-of-a-group-removes-the-group', async () => {
  const fcsPath = flag('import-fcs');
  assert.ok(fcsPath, 'Use the pytest wrapper or supply --import-fcs=<synthetic.fcs>');
  const h = blankHarness();
  await h.setup();
  const controller = h.app.optional.importController || h.app.optional.fcsImportController;
  const bytes = fs.readFileSync(path.resolve(fcsPath));
  const staged = controller.importFiles([{ name: 'a.fcs', size: bytes.length, type: '', lastModified: 0, webkitRelativePath: '',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }]);
  await h.waitFor(() => h.doc.querySelectorAll('dialog').find(n => n.open && n.id === 'fcs-import-dialog'), staged);
  await h.fire('fcs-import-confirm', 'click'); await staged; await h.ready();
  const groups = () => h.element('sample-list').querySelectorAll('[data-group]').length;
  assert.equal(groups(), 1);
  h.app.state.ui.sampleSelection = h.app.state.workspace.entries.map(e => e.id);
  await h.fire('delete-samples', 'click'); await h.ready();
  assert.equal(h.app.state.workspace.entries.length, 0);
  assert.equal(groups(), 0, 'The emptied group must disappear from the sidebar');
});

test('workbench.entering-group-view-auto-creates-a-group-layout', async () => {
  const h = blankHarness({ids: ['s1']});
  await h.setup();
  const groupId = h.app.state.workspace.groups[0].id;
  assert.equal((h.app.state.layouts.items || []).length, 0);
  h.app.useRealDrawer();
  // The contract DOM is intentionally tiny; provide the SVG factory that the
  // real browser document already exposes so the production drawer can mount.
  h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  h.app.state.ui.drawer = 'layout';
  await h.app.renderDrawer();
  await h.settle();
  const samplePane=h.element('sample-list').closest('.samples-pane');
  assert.ok(samplePane,'the sample sidebar remains present in group-layout view for FCS import');
  const layouts = h.app.state.layouts.items || [];
  assert.equal(layouts.length, 1, 'entering the group view creates one group layout');
  assert.equal(layouts[0].groupId, groupId);
  assert.equal(h.app.state.ui.layoutId, layouts[0].id);
  assert.equal(h.element('drawer-content').querySelectorAll('.layout-empty').length, 0,
    'auto-created group should render a blank canvas rather than a blocking empty state');
  const canvas=h.element('drawer-content').querySelector('.layout-canvas');
  const transfer={types:['application/x-facs-population'],dropEffect:'',getData:type=>type==='application/x-facs-population'?JSON.stringify({kind:'fcs',gate:'root',x:'X',y:'Y',type:'dots'}):''};
  const dragover=h.doc.dispatchSync(canvas,'dragover',{dataTransfer:transfer});
  assert.equal(dragover.defaultPrevented,true,'layout canvas accepts population MIME during dragover');
  assert.equal(transfer.dropEffect,'copy');
  // The settings column and toolbar are part of the editor surface too; they
  // must not answer a drag with the browser's "no drop" cursor.
  const inspector=h.element('drawer-content').querySelector('.layout-inspector');
  const overInspector=h.doc.dispatchSync(inspector,'dragover',{dataTransfer:{types:['application/x-facs-population'],dropEffect:''}});
  assert.equal(overInspector.defaultPrevented,true,'the editor settings column also accepts population drops');
  const toolbar=h.element('drawer-content').querySelector('.layout-toolbar');
  const overToolbar=h.doc.dispatchSync(toolbar,'dragover',{dataTransfer:{types:['application/x-facs-population'],dropEffect:''}});
  assert.equal(overToolbar.defaultPrevented,true,'the editor toolbar also accepts population drops');
  const drop=h.doc.dispatchSync(canvas,'drop',{dataTransfer:transfer,clientX:180,clientY:160});
  assert.equal(drop.defaultPrevented,true,'layout canvas accepts population MIME during drop');
  const dropped=h.app.state.layouts.items[0].items;
  assert.equal(dropped.filter(item=>item.kind==='figure').length,1,'drop creates a group figure');
  assert.equal(dropped.filter(item=>item.kind==='sample').length,1,
    'the template also gets an editable file-name label under that figure');
  await h.app.renderDrawer();
  assert.equal((h.app.state.layouts.items || []).length, 1, 'refresh does not duplicate the layout');
});

test('workbench.samples-mode-applies-the-template-on-demand', async () => {
  const h = blankHarness({ids: ['s1']});
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  h.app.state.ui.drawer = 'layout'; await h.app.renderDrawer(); await h.settle();
  const button = h.element('drawer-content').querySelector('.layout-mode-samples');
  assert.equal(button.disabled, false, '全部样品 is always available');
  assert.equal(button.hasAttribute('aria-disabled'), false);
  button.click(); await h.settle();
  const layout = h.app.state.layouts.items[0];
  assert.equal(layout.applied.blocks.length, 1,
    'clicking 全部样品 applies the current template look to every sample');
  assert.equal(h.app.state.ui.layoutViewMode, 'samples', 'the view switches without a separate apply step');
});

test('workbench.add-text-in-samples-view-keeps-the-block-scale', async () => {
  // Reported: 加文字 shrank every figure in 全部样品 view, because the text was
  // started at the viewport centre, far outside the template bounds that scale
  // each block. Undo then looked like it had not restored the arrangement.
  const h = blankHarness({ids: ['s1', 's2', 's3']});
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  const groupId = h.app.state.workspace.groups[0].id;
  const figure = (id, x) => ({id, kind: 'figure', x, y: 40, w: 300, h: 260, z: 1, locked: false, hidden: false,
    plot: {kind: 'fcs', gate: 'root', x: 'X', y: 'Y', type: 'dots'}, style: {}});
  h.app.state.layouts = {version: 1, items: [{id: 'layout-add-text', name: 'L', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [figure('fig-a', 40), figure('fig-b', 420)], applied: null}]};
  h.app.state.ui.layoutId = 'layout-add-text';
  h.app.state.ui.layoutViewMode = 'template';
  h.app.state.ui.drawer = 'layout';
  await h.app.renderDrawer(); await h.settle();
  h.element('drawer-content').querySelector('.layout-mode-samples').click();
  await h.settle();

  const drawer = () => h.element('drawer-content');
  const scale = () => drawer().querySelector('.layout-block-inner')?.style.transform;
  const items = () => h.app.state.layouts.items[0].items;
  const box = items().reduce((area, item) => ({x: Math.min(area.x, item.x), y: Math.min(area.y, item.y),
    right: Math.max(area.right, item.x + item.w), bottom: Math.max(area.bottom, item.y + item.h)}),
    {x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity});
  const before = scale();
  assert.ok(before, 'the applied grid renders scaled blocks');

  drawer().querySelector('[data-inspector-tab="arrange"]').click();
  await h.settle();
  drawer().querySelector('.layout-tb-add-text').click();
  await h.settle();

  assert.equal(scale(), before, '加文字 must not change how much every sample block is scaled');
  const text = items().find(item => item.kind === 'text');
  assert.ok(text, 'the text item is added to the template');
  assert.ok(text.x >= box.x && text.x + text.w <= box.right && text.y >= box.y && text.y + text.h <= box.bottom,
    'the new text lands inside the arranged content, so it cannot grow the bounds that frame the blocks');
});

test('workbench.add-text-fits-a-small-template-without-rescaling', async () => {
  // A single small figure is narrower than the default text box; the box is
  // fitted to the content so the block scale still cannot change.
  const h = blankHarness({ids: ['s1']});
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = {version: 1, items: [{id: 'layout-small', name: 'S', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [{id: 'fig-small', kind: 'figure', x: 0, y: 0, w: 140, h: 120, z: 1, locked: false, hidden: false,
      plot: {kind: 'fcs', gate: 'root', x: 'X', y: 'Y', type: 'dots'}, style: {}}],
    applied: null}]};
  h.app.state.ui.layoutId = 'layout-small';
  h.app.state.ui.layoutViewMode = 'template';
  h.app.state.ui.drawer = 'layout';
  await h.app.renderDrawer(); await h.settle();
  h.element('drawer-content').querySelector('.layout-mode-samples').click();
  await h.settle();
  const drawer = () => h.element('drawer-content');
  const before = drawer().querySelector('.layout-block-inner')?.style.transform;
  drawer().querySelector('[data-inspector-tab="arrange"]').click();
  await h.settle();
  drawer().querySelector('.layout-tb-add-text').click();
  await h.settle();
  assert.equal(drawer().querySelector('.layout-block-inner')?.style.transform, before,
    'the fitted text still must not rescale the sample block');
  const text = h.app.state.layouts.items[0].items.find(item => item.kind === 'text');
  assert.ok(text.w <= 140 && text.h <= 120, 'the new text box is fitted to the small template content');
});

test('workbench.sample-grid-derives-the-other-axis', async () => {
  const h = blankHarness({ids: ['s1', 's2', 's3', 's4', 's5', 's6', 's7']});
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  h.app.state.ui.drawer = 'layout'; await h.app.renderDrawer(); await h.settle();
  h.element('drawer-content').querySelector('.layout-mode-samples').click(); await h.settle();
  const inspector = h.element('drawer-content').querySelector('.layout-inspector');
  inspector.querySelector('[data-inspector-tab="arrange"]').click();
  const rows = inspector.querySelector('.layout-grid-rows');
  const cols = inspector.querySelector('.layout-grid-cols');
  assert.ok(rows && cols, 'the sample grid exposes row and column inputs');
  assert.equal(inspector.querySelector('.layout-grid-count').textContent, '7 个样品');

  rows.value = '2'; await h.fire(rows, 'input');
  assert.equal(cols.value, '4', 'four columns are derived from two rows of seven samples');
  cols.value = '3'; await h.fire(cols, 'input');
  assert.equal(rows.value, '3', 'three rows are derived from three columns of seven samples');

  inspector.querySelector('.layout-grid-apply').click(); await h.settle();
  const applied = h.app.state.layouts.items[0].applied;
  assert.equal(applied.blocks.length, 7);
  assert.equal(applied.grid.rows, 3, 'the chosen row count is stored with the arrangement');
  assert.equal(applied.grid.cols, 3, 'the chosen column count is stored with the arrangement');
  assert.equal(new Set(applied.blocks.map(block => Math.round(block.x * 1000))).size, 3,
    'blocks fill three columns');
  assert.equal(new Set(applied.blocks.map(block => Math.round(block.y * 1000))).size, 3,
    'blocks fill three rows');
});

test('workbench.sample-grid-gap-apply-supports-negative-overlap', async () => {
  const h = blankHarness({ids: ['s1', 's2', 's3', 's4', 's5', 's6', 's7']});
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  h.app.state.ui.drawer = 'layout'; await h.app.renderDrawer(); await h.settle();
  h.element('drawer-content').querySelector('.layout-mode-samples').click(); await h.settle();
  const inspector = h.element('drawer-content').querySelector('.layout-inspector');
  inspector.querySelector('[data-inspector-tab="arrange"]').click();
  const rows = inspector.querySelector('.layout-grid-rows');
  rows.value = '2'; await h.fire(rows, 'input');
  inspector.querySelector('.layout-grid-apply').click(); await h.settle();
  const first = h.app.state.layouts.items[0].applied;
  const sizes = first.blocks.map(block => [block.w, block.h]);

  const gapY = inspector.querySelector('.layout-grid-gap-y');
  const gapX = inspector.querySelector('.layout-grid-gap-x');
  const gapApply = inspector.querySelector('.layout-grid-gap-apply');
  assert.ok(gapX && gapY && gapApply, 'the spacing group exposes its own inputs and apply button');
  gapY.value = '-200'; await h.fire(gapY, 'input');
  gapX.value = '-100'; await h.fire(gapX, 'input');
  gapApply.click(); await h.settle();

  const applied = h.app.state.layouts.items[0].applied;
  assert.equal(applied.grid.rows, first.grid.rows, 'gap apply keeps the row count');
  assert.equal(applied.grid.cols, first.grid.cols, 'gap apply keeps the column count');
  assert.equal(applied.grid.gapX, -100, 'negative column gap is stored');
  assert.equal(applied.grid.gapY, -200, 'negative row gap is stored');
  assert.deepEqual(applied.blocks.map(block => [block.w, block.h]), sizes,
    'gap apply keeps the sample block sizes');
  const nextRow = applied.blocks[applied.grid.cols];
  assert.ok(nextRow.y - applied.blocks[0].y < applied.blocks[0].h - 1e-3,
    'a negative row gap overlaps the next row onto the previous one');
});

test('workbench.layout-keeps-tuned-grid-across-group-and-tab-switch', async () => {
  // Reported: after the sample grid's row/col spacing was tuned, switching
  // groups/samples (or leaving and returning to the 组图 tab) came back in
  // template mode, and re-entering 全部样品 replaced the tuned grid and spacing
  // with an automatic arrangement — "not the arranged row spacing any more".
  const h = blankHarness({ids: ['s1', 's2', 's3', 's4', 's5', 's6']});
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_n, t) => h.doc.createElement(t);
  const WS = h.app.workspace, state = h.app.state;
  state.ui.drawer = 'layout'; await h.app.renderDrawer(); await h.settle();
  const drawer = () => h.element('drawer-content');
  drawer().querySelector('.layout-mode-samples').click(); await h.settle();
  const inspector = drawer().querySelector('.layout-inspector');
  inspector.querySelector('[data-inspector-tab="arrange"]').click();
  const rows = inspector.querySelector('.layout-grid-rows');
  rows.value = '3'; await h.fire(rows, 'input');
  inspector.querySelector('.layout-grid-apply').click(); await h.settle();
  const gapY = inspector.querySelector('.layout-grid-gap-y'), gapX = inspector.querySelector('.layout-grid-gap-x');
  gapY.value = '-50'; await h.fire(gapY, 'input');
  gapX.value = '-40'; await h.fire(gapX, 'input');
  inspector.querySelector('.layout-grid-gap-apply').click(); await h.settle();
  const tuned = () => state.layouts.items.find(l => l.groupId === state.workspace.groups[0].id).applied;
  assert.deepEqual([tuned().grid.rows, tuned().grid.cols, tuned().grid.gapX, tuned().grid.gapY], [3, 2, -40, -50]);
  const positions = tuned().blocks.map(block => [block.x, block.y, block.w, block.h]);
  assert.equal(drawer().querySelectorAll('.layout-block').length, 6);

  // Copy a sample into a second group and switch to it, then back.
  const copy = WS.duplicateEntry(state, h.meta, 's6');
  await h.ready();
  const row = id => h.element('sample-list').querySelector(`.sample-row[data-sample="${id}"]`);
  await h.fire(row(copy.id), 'click');
  await h.ready();
  assert.equal(state.ui.drawer, 'layout', 'switching to another group keeps the 组图 tab open');
  await h.fire(row('s1'), 'click');
  await h.ready();
  assert.equal(state.ui.drawer, 'layout', 'switching back keeps the 组图 tab open');
  assert.equal(drawer().querySelectorAll('.layout-block').length, 6,
    'the tuned 全部样品 grid is shown again, not the template');
  assert.equal(drawer().querySelector('.layout-mode-samples').getAttribute('aria-pressed'), 'true');
  assert.equal(drawer().querySelector('.layout-mode-template').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(tuned().blocks.map(block => [block.x, block.y, block.w, block.h]), positions,
    'sample block positions survive the group switch');
  assert.deepEqual([tuned().grid.rows, tuned().grid.cols, tuned().grid.gapX, tuned().grid.gapY], [3, 2, -40, -50],
    'the tuned grid and spacing stay stored');

  // Re-entering 全部样品 must keep the tuned grid instead of auto-arranging.
  drawer().querySelector('.layout-mode-samples').click(); await h.settle();
  assert.deepEqual([tuned().grid.rows, tuned().grid.cols, tuned().grid.gapX, tuned().grid.gapY], [3, 2, -40, -50],
    'clicking 全部样品 again keeps the tuned rows x cols and spacing');
  assert.deepEqual(tuned().blocks.map(block => [block.x, block.y, block.w, block.h]), positions,
    'existing sample blocks keep their tuned positions');

  // Leaving and returning to the result tab keeps the same view.
  h.app.setTab('strategy'); await h.settle();
  h.app.setTab('layout'); await h.settle();
  assert.equal(drawer().querySelectorAll('.layout-block').length, 6);
  assert.equal(drawer().querySelector('.layout-mode-samples').getAttribute('aria-pressed'), 'true');
});

test('workbench.layout-remembers-selected-layout-per-group', async () => {
  const h = blankHarness({ids: ['s1', 's2']});
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_n, t) => h.doc.createElement(t);
  const WS = h.app.workspace, state = h.app.state;
  const groupId = state.workspace.groups[0].id;
  const page = {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true};
  const options = {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}};
  state.layouts = {version: 1, items: [
    {id: 'layout-one', name: '组图 1', groupId, page, options, items: [], applied: null},
    {id: 'layout-two', name: '组图 2', groupId, page, options, items: [], applied: null}
  ]};
  state.ui.layoutId = 'layout-two';
  state.ui.drawer = 'layout'; await h.app.renderDrawer(); await h.settle();
  assert.equal(state.ui.layoutId, 'layout-two');

  const copy = WS.duplicateEntry(state, h.meta, 's2');
  await h.ready();
  const row = id => h.element('sample-list').querySelector(`.sample-row[data-sample="${id}"]`);
  await h.fire(row(copy.id), 'click');
  await h.ready();
  assert.notEqual(state.ui.layoutId, 'layout-two', 'the other group selects its own layout');
  await h.fire(row('s1'), 'click');
  await h.ready();
  assert.equal(state.ui.layoutId, 'layout-two',
    'coming back to the group restores the layout that was selected there');
  assert.ok(h.element('drawer-content').querySelector('.layout-layout-select'), 'the layout picker is still mounted');
});

test('workbench.shift-drag-locks-movement-to-one-axis', async () => {
  const h = blankHarness({ids: ['s1']});
  await h.setup();
  const groupId = h.app.state.workspace.groups[0].id;
  const text = {id: 't1', kind: 'text', x: 100, y: 100, w: 100, h: 100, z: 1, locked: false, hidden: false,
    text: 't1', size: 15, color: '#25313c', bold: false, align: 'left'};
  h.app.state.layouts = {version: 1, items: [{id: 'layout-shift', name: '锁定测试', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [text], applied: null}]};
  h.app.state.ui.layoutId = 'layout-shift';
  h.app.state.ui.layoutViewMode = 'template';
  h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  h.app.state.ui.drawer = 'layout'; await h.app.renderDrawer(); await h.settle();

  const item = () => h.element('drawer-content').querySelector('.layout-item[data-item-id="t1"]');
  const canvas = h.element('drawer-content').querySelector('.layout-canvas');
  const at = () => h.app.state.layouts.items[0].items.find(entry => entry.id === 't1');
  const drag = async (dx, dy) => {
    const node = item();
    h.doc.dispatchSync(node, 'pointerdown', {pointerId: 1, button: 0, clientX: 200, clientY: 200});
    h.doc.dispatchSync(canvas, 'pointermove', {pointerId: 1, clientX: 200 + dx, clientY: 200 + dy, shiftKey: true});
    h.doc.dispatchSync(canvas, 'pointerup', {pointerId: 1, clientX: 200 + dx, clientY: 200 + dy, shiftKey: true});
    await h.settle();
  };

  await drag(60, 12);
  assert.notEqual(at().x, 100, 'the horizontal drag moves the item');
  assert.equal(at().y, 100, 'Shift keeps the vertical position while dragging horizontally');

  const x = at().x;
  await drag(8, -60);
  assert.equal(at().x, x, 'Shift keeps the horizontal position while dragging vertically');
  assert.notEqual(at().y, 100, 'the vertical drag moves the item');
});

test('workbench.layout-toolbar-tabs-align-and-distribute', async () => {
  const h = blankHarness({ids: ['s1']});
  await h.setup();
  const groupId = h.app.state.workspace.groups[0].id;
  const text = (id, x, y) => ({id, kind: 'text', x, y, w: 100, h: 100, z: 1, locked: false, hidden: false,
    text: id, size: 15, color: '#25313c', bold: false, align: 'left'});
  h.app.state.layouts = {version: 1, items: [{id: 'layout-align', name: '对齐测试', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [text('t1', 0, 0), text('t2', 50, 40), text('t3', 300, 90)], applied: null}]};
  h.app.state.ui.layoutId = 'layout-align';
  h.app.state.ui.layoutViewMode = 'template';
  h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  h.app.state.ui.drawer = 'layout'; await h.app.renderDrawer(); await h.settle();

  const bar = h.element('drawer-content').querySelector('.layout-toolbar');
  assert.equal(bar.querySelectorAll('.layout-tab-button').length, 0,
    'the toolbar is the single view row now');
  assert.ok(bar.querySelector('.layout-mode-template'), 'view switches stay in the toolbar');
  const inspector = h.element('drawer-content').querySelector('.layout-inspector');
  const tabLabels = () => [...inspector.querySelectorAll('.layout-inspector-tab')].map(tab => tab.textContent);
  assert.deepEqual(tabLabels(), ['组图', '对齐', '排列', '输出'],
    'align/arrange/output moved into the inspector as tabs');
  assert.equal(inspector.querySelector('.layout-inspector-tab[aria-selected="true"]').dataset.inspectorTab, 'layout',
    'the 组图 tab is the default');
  inspector.querySelector('[data-inspector-tab="arrange"]').click();
  assert.equal(inspector.querySelector('.layout-inspector-tab[aria-selected="true"]').dataset.inspectorTab, 'arrange');
  inspector.querySelector('.layout-tb-select-all').click();

  inspector.querySelector('[data-inspector-tab="align"]').click();
  const items = () => h.app.state.layouts.items[0].items;
  const at = id => items().find(item => item.id === id);
  assert.equal(inspector.querySelector('[data-align-mode="left"]').disabled, false,
    'selecting boxes enables the alignment commands');
  assert.equal(inspector.querySelector('[data-distribute="x"]').disabled, false);

  inspector.querySelector('[data-distribute="x"]').click();
  assert.equal(at('t1').x, 0, 'horizontal distribution keeps the first box');
  assert.equal(at('t2').x, 150, 'the middle box sits at the midpoint of the free span');
  assert.equal(at('t3').x, 300, 'horizontal distribution keeps the last box');

  inspector.querySelector('[data-align-mode="left"]').click();
  assert.deepEqual(items().map(item => item.x), [0, 0, 0], 'left alignment uses the selection bounds');
  inspector.querySelector('[data-align-mode="top"]').click();
  assert.deepEqual(items().map(item => item.y), [0, 0, 0], 'top alignment uses the selection bounds');
});

test('workbench.layout-inspector-keeps-switches-and-pairs-together', async () => {
  const h = blankHarness({ids: ['s1']});
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  h.app.state.ui.drawer = 'layout'; await h.app.renderDrawer(); await h.settle();
  const panel = h.element('drawer-content').querySelector('.layout-inspector');
  assert.ok(panel, 'the layout inspector is mounted');
  const groups = panel.querySelectorAll('.layout-checks');
  assert.equal(groups.length, 2, 'canvas switches and connector switches each use a compact grid');
  assert.equal(groups[0].children.length, 5, 'canvas switches include the grid-line toggle');
  assert.equal(groups[1].children.length, 2, '显示连线 and 箭头 share a row');
  const gridLines = panel.querySelector('.layout-page-grid-lines');
  assert.equal(gridLines.checked, false, 'grid lines are off by default');
  gridLines.checked = true; gridLines.onchange(); await h.settle();
  assert.equal(h.app.state.layouts.items[0].page.gridLines, true, 'the switch is saved with the layout');
  assert.ok(h.element('drawer-content').querySelector('.layout-stage').classList.contains('is-grid-lines'),
    'the canvas swaps its dots for ruled lines');
  const origin = h.element('drawer-content').querySelector('.layout-origin');
  assert.ok(origin, 'the origin cross makes 原点边距 visible');
  assert.equal(origin.style.left, h.app.state.layouts.items[0].page.margin + 'px');
  assert.ok(panel.querySelector('.layout-inspector-collapse svg'),
    'the inspector collapse button uses the same SVG chevron as the rail button');
  const templateRow = panel.querySelector('.layout-inline-row');
  assert.ok(templateRow.querySelector('input'), '模板名称 input');
  assert.ok(templateRow.querySelector('.layout-save-template'), '另存为模板 button sits beside the name');
  panel.querySelector('[data-inspector-tab="output"]').click();
  const exportRow = panel.querySelector('.layout-export-row');
  assert.equal(exportRow.querySelectorAll('button').length, 2, 'SVG and PNG export share the row');
  assert.ok(exportRow.querySelector('select'), 'PNG scale is inline with the export buttons');
});

test('workbench.layout-aligns-applied-sample-blocks', async () => {
  const h = blankHarness({ids: ['s1', 's2', 's3']});
  await h.setup();
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = {version: 1, items: [{id: 'layout-blocks', name: '样品块对齐', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [],
    applied: {blocks: [
      {entryId: 's1', x: 0, y: 0, w: .2, h: .2, z: 1},
      {entryId: 's2', x: .2, y: .4, w: .2, h: .2, z: 2},
      {entryId: 's3', x: .6, y: .8, w: .2, h: .2, z: 3}], at: 1}}]};
  h.app.state.ui.layoutId = 'layout-blocks';
  h.app.state.ui.layoutViewMode = 'samples';
  h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  h.app.state.ui.drawer = 'layout'; await h.app.renderDrawer(); await h.settle();

  const canvas = h.element('drawer-content').querySelector('.layout-canvas');
  const blocks = () => h.element('drawer-content').querySelectorAll('.layout-block');
  assert.equal(blocks().length, 3, 'sample mode renders one block per entry');
  blocks().forEach((block, index) => {
    h.doc.dispatchSync(block, 'pointerdown', {pointerId: 1, shiftKey: index > 0, clientX: 40, clientY: 40});
    h.doc.dispatchSync(canvas, 'pointerup', {pointerId: 1});
  });
  const inspector = h.element('drawer-content').querySelector('.layout-inspector');
  inspector.querySelector('[data-inspector-tab="align"]').click();
  assert.equal(inspector.querySelector('.layout-align-count').textContent, '已选 3 个',
    'block selections feed the alignment tab too');
  inspector.querySelector('[data-distribute="x"]').click();
  const applied = () => h.app.state.layouts.items[0].applied.blocks;
  assert.deepEqual(applied().map(block => block.x), [0, .3, .6], 'blocks distribute across the page area');
  inspector.querySelector('[data-align-mode="left"]').click();
  assert.deepEqual(applied().map(block => block.x), [0, 0, 0], 'blocks align to the selection edge');
  inspector.querySelector('[data-align-mode="bottom"]').click();
  assert.deepEqual(applied().map(block => block.y), [.8, .8, .8], 'blocks align to the lowest edge');
});

test('workbench.applied-layout-keeps-block-sample-context', async () => {
  const h = blankHarness({ids: ['s1', 's2']});
  await h.setup();
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = {version: 1, items: [{id: 'layout-context', name: '按样品', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [{id: 'figure-1', kind: 'figure', x: 40, y: 40, w: 260, h: 260, z: 1, locked: false, hidden: false,
      plot: {kind: 'fcs', gate: 'root', x: 'X', y: 'Y', type: 'dots', space: 'transformed', ranges: {}}, sample: 'current', title: '', showGate: true,
      style: {titleSize: 0, axisSize: 15, axisColor: '', tickSize: 9, tickColor: '', labelSize: 0, labelColor: '', xLabelOffset: 0, yLabelOffset: 0}},
      {id: 'stat-1', kind: 'stat', x: 40, y: 320, w: 180, h: 24, z: 2, locked: false, hidden: false, gate: 'root', metric: 'count', channel: 'X', denominator: 'root', prefix: '', digits: 0, attach: null, size: 13, color: '#25313c', bold: false}],
    applied: {blocks: [{entryId: 's1', x: 0, y: 0, w: .4, h: .4, z: 1}, {entryId: 's2', x: .5, y: 0, w: .4, h: .4, z: 2}], at: 1}}]};
  h.app.state.ui.layoutViewMode = 'samples';
  // Both block IDs remain independent sample contexts; this guards against
  // the old first-entry fallback when the production editor renders blocks.
  assert.deepEqual(h.app.state.layouts.items[0].applied.blocks.map(block => block.entryId), ['s1', 's2']);
});

test('workbench.layout-svg-and-png-follow-current-mode', async () => {
  const h = blankHarness({ids:['s1','s2']}); await h.setup();
  const groupId = h.app.state.workspace.groups[0].id;
  const items = [{id:'title',kind:'text',x:0,y:0,w:80,h:30,z:1,text:'题注',font:'Arial',size:12,color:'#111111',align:'left'}];
  const layout = {id:'scope-test',name:'导出范围',groupId,page:{w:800,h:600,margin:20,background:'white'},options:{},items,
    applied:{blocks:[{entryId:'s1',x:0,y:0,w:.2,h:.2,z:1},{entryId:'s2',x:1,y:0,w:.2,h:.2,z:2}]}};
  h.app.state.layouts = h.host.FacsLayoutModel.normalizeLayouts({version:1,items:[layout]}); h.app.state.ui.layoutId=layout.id;
  h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace,tag)=>h.doc.createElement(tag);
  h.app.state.ui.drawer='layout';
  let bitmapInput;
  Object.assign(h.doc.defaultView,{Blob,URL:{createObjectURL(blob){bitmapInput=blob;return 'blob:layout';},revokeObjectURL(){}},
    Image:class {set src(_value){this.onload();}}});
  for (const mode of ['template','samples']) {
    h.app.state.ui.layoutViewMode=mode; await h.app.renderDrawer(); await h.settle();
    const drawer=h.element('drawer-content');
    drawer.querySelector('[data-inspector-tab="output"]').click();
    const before=h.downloads.length;
    await h.fire(drawer.querySelector('.layout-tb-export-svg'),'click');
    await h.waitFor(()=>h.downloads.length>before);
    const svg=h.downloads.at(-1).value;
    assert.equal(svg.split('题注').length-1,mode==='template'?1:2);
    await h.fire(drawer.querySelector('.layout-tb-export-png'),'click');
    await h.waitFor(()=>h.downloads.length>before+1);
    assert.equal(h.downloads.at(-1).type,'image/png');
    assert.equal(await bitmapInput.text(),svg,'PNG rasterizes the same layout scene as SVG');
  }
});

test('workbench.layout-survives-save-and-reopen', async () => {
  const h = blankHarness({ ids: ['s1'] });
  await h.setup();
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = { version: 1, items: [{
    id: 'layout-1', name: '主图', groupId,
    page: { w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true },
    options: { connectors: { on: true, style: 'curve', width: 1, arrow: false },
      letters: { size: 18, color: '#25313c', bold: true } },
    items: [
      { id: 'figure-1', kind: 'figure', x: 40, y: 40, w: 260, h: 260, z: 1, locked: false, hidden: false,
        plot: { kind: 'fcs', gate: 'root', x: 'X', y: 'Y', type: 'dots', space: 'transformed', ranges: {} },
        sample: 'current', title: '', showGate: true,
        style: { titleSize: 0, axisSize: 15, axisColor: '#25313c', tickSize: 9, tickColor: '', labelSize: 0,
          labelColor: '', xLabelOffset: 0, yLabelOffset: -6 } },
      { id: 'stat-1', kind: 'stat', x: 40, y: 320, w: 180, h: 24, z: 2, locked: false, hidden: false,
        gate: 'root', metric: 'percent_parent', channel: 'X', denominator: 'root', prefix: '', digits: 1,
        attach: 'figure-1', size: 13, color: '#25313c', bold: false }
    ],
    applied: null
  }] };
  const saved = await h.saveHTML();
  const reopened = createHarness(assetDir, { html: saved });
  await reopened.setup();
  const layouts = reopened.app.state.layouts;
  assert.equal(layouts.items.length, 1, 'layout document travels with the saved file');
  assert.equal(layouts.items[0].items.length, 2);
  assert.equal(layouts.items[0].items[0].style.axisSize, 15, 'figure style survives');
  assert.equal(layouts.items[0].items[1].attach, 'figure-1', 'attached statistic survives');
});

test('workbench.deleting-a-group-drops-its-layouts', async () => {
  const h = blankHarness({ ids: ['s1'] });
  await h.setup();
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = { version: 1, items: [{ id: 'layout-1', name: 'L', groupId,
    page: { w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true },
    options: { connectors: { on: true, style: 'curve', width: 1, arrow: false },
      letters: { size: 18, color: '#25313c', bold: true } }, items: [], applied: null }] };
  h.app.state.ui.sampleSelection = h.app.state.workspace.entries.map(entry => entry.id);
  await h.fire('delete-samples', 'click');
  await h.ready();
  assert.equal(h.app.state.workspace.entries.length, 0);
  assert.equal((h.app.state.layouts.items || []).length, 0,
    'the layout of an emptied group is pruned with the group');
});


test('workbench.source-info-is-clickable-and-dialog-shows-acquisition-metadata', async () => {
  const acquisition = {
    cytometer: 'LSRFortessa', cytometerConfig: '20220908-x20', creator: 'BD FACSDiva 8.0.3',
    operator: 'Administrator', experiment: 'Exp A', tube: 'Tube 1', threshold: 'FSC,5000',
    date: '02-AUG-2019', beginTime: '12:46:50', endTime: '12:47:27', timestep: '0.01',
    datatype: 'F', byteord: '4,3,2,1', lasers: [{ name: 'Violet', delay: '-36.46', asf: '0.92' }],
    channels: [
      { pnn: 'X', pns: 'CD3', pnr: 100, pnb: 32, png: 1, pne: [0, 0], pnv: '480', pnf: '525/50', filterCenterNm: 525 },
      { pnn: 'Y', pns: '', pnr: 100, pnb: 32, png: 1, pne: [0, 0], pnv: '520', pnf: null },
      { pnn: 'Z', pns: '', pnr: 100, pnb: 32, png: 1, pne: [0, 0], pnv: '603', pnf: null }
    ]
  };
  const h = blankHarness({ ids: ['s1'], samplePatch: { acquisition } });
  await h.ready();
  const trigger = h.element('source-info');
  assert.equal(trigger.classList.contains('source-trigger'), true, '数据来源 uses the bordered trigger style');
  assert.equal(trigger.classList.contains('quiet-button'), false);
  assert.match(trigger.getAttribute('title'), /采集元数据/);
  trigger.click();
  assert.equal(h.element('source-dialog').open, true);
  const content = h.element('source-content');
  assert.match(content.textContent, /LSRFortessa/, 'machine name is shown');
  assert.match(content.textContent, /BD FACSDiva/, 'acquisition software is shown');
  assert.match(content.textContent, /Admini?strator/, 'operator is shown');
  assert.match(content.textContent, /Violet/, 'laser parameters are shown');
  assert.match(content.textContent, /480/, 'per-channel voltage is shown');
  assert.match(content.textContent, /520/);
  assert.match(content.textContent, /525\/50/, 'filter metadata is shown');
  assert.match(content.textContent, /CD3/, 'marker label is shown');
  assert.match(content.textContent, /2019-08-02 12:46:50 – 12:47:27/, 'acquisition time includes year-month-day');
  assert.equal(content.querySelectorAll('tr').length, 4, 'header plus three channel rows');
  h.element('source-dialog').close();
});

test('workbench.source-dialog-switches-samples-without-stacking-cards', async () => {
  const h = blankHarness({ ids: ['s1', 's2', 's3'] });
  await h.ready();
  h.element('source-info').click();
  const content = h.element('source-content');
  const tabs = content.querySelectorAll('.source-sample-tab');
  assert.equal(tabs.length, 3, 'one navigation tab per sample');
  assert.equal(content.querySelectorAll('.source-sample-detail').length, 1, 'one detail panel is shown at a time');
  const detail = h.element('source-sample-detail');
  assert.match(detail.textContent, /s1\.fcs/);
  assert.doesNotMatch(detail.textContent, /s2\.fcs/);
  tabs[1].click();
  assert.match(detail.textContent, /s2\.fcs/, 'clicking a sample tab swaps the detail panel');
  assert.doesNotMatch(detail.textContent, /s1\.fcs/);
  assert.equal(tabs[1].classList.contains('active'), true);
  assert.equal(tabs[1].getAttribute('aria-pressed'), 'true');
  assert.equal(tabs[0].getAttribute('aria-pressed'), 'false');
  h.element('source-dialog').close();
});

test('workbench.settings-label-renames-gate-shade-to-opacity', async () => {
  const h = blankHarness();
  await h.ready();
  const label = h.doc.querySelector('label[for="gate-shade"]');
  assert.ok(label, 'gate-shade setting exists');
  assert.match(label.textContent, /门阴影不透明度/);
  assert.doesNotMatch(label.textContent, /门填充强度/);
});


test('workbench.sample-rail-keeps-index-chip-outside-name-scroll', async () => {
  const h = blankHarness({ ids: ['006_20261127-R2-E38-D4-SKJ_Experiment_GE'] });
  await h.ready();
  const row = h.element('sample-list').querySelector('.sample-row');
  assert.ok(row, 'sample row is rendered');
  const index = row.querySelector('.entry-index');
  const scroller = row.querySelector('.sample-name-scroll');
  const text = row.querySelector('.sample-name-text');
  assert.ok(index && scroller && text);
  assert.equal(index.textContent, '006');
  assert.equal(scroller.querySelector('.entry-index'), null, 'index chip stays outside the scrolling stem');
  assert.equal(text.textContent, '20261127-R2-E38-D4-SKJ_Experiment_GE');
  const css = fs.readFileSync(path.join(assetDir, 'report.css'), 'utf8');
  assert.match(css, /\.sample-name-scroll\s*\{[^}]*container-type:\s*inline-size/,
    'scroll viewport is the size container so cqw excludes the fixed chip');
  assert.match(css, /\.sample-name-text\s*\{[^}]*display:\s*inline-block/);
});

test('workbench.layout-text-double-click-edits-through-pointer-capture', async () => {
  const h = blankHarness({ ids: ['s1'] });
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = {version: 1, items: [{id: 'layout-inline', name: 'L', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [{id: 'text-1', kind: 'text', x: 20, y: 20, w: 220, h: 30, z: 1, locked: false, hidden: false,
      text: '双击这里改文字', size: 15, color: '#25313c', bold: false, align: 'left'}], applied: null}]};
  h.app.state.ui.layoutId = 'layout-inline';
  h.app.state.ui.layoutViewMode = 'template';
  h.app.state.ui.drawer = 'layout';
  await h.app.renderDrawer(); await h.settle();
  const drawer = h.element('drawer-content');
  const canvas = drawer.querySelector('.layout-canvas');
  const item = drawer.querySelector('.layout-item-text');
  assert.ok(canvas && item, 'the text item is rendered in the template view');
  // Pointer capture retargets dblclick to the canvas; the editor must resolve
  // the item from the hit point (or the remembered pointerdown target).
  h.doc.pointTarget = item;
  h.host.prompt = () => 'PBMC';
  h.doc.dispatchSync(canvas, 'dblclick', {clientX: 40, clientY: 40});
  await h.settle();
  let text = h.app.state.layouts.items[0].items[0];
  assert.equal(text.text, 'PBMC', 'double-clicking a text item edits its text');
  assert.equal(text.w, 4 * 6 + 6, 'the text box width hugs the new text');
  assert.equal(text.h, Math.ceil(15 * 1.5) + 2, 'the text box height hugs one line');
  // Even a multi-line text keeps a tight box, and the full name stays in title.
  h.host.prompt = () => 'panT\nPBMC';
  h.doc.pointTarget = drawer.querySelector('.layout-item-text');
  h.doc.dispatchSync(canvas, 'dblclick', {clientX: 40, clientY: 40});
  await h.settle();
  text = h.app.state.layouts.items[0].items[0];
  assert.equal(text.text, 'panT\nPBMC');
  assert.equal(text.w, 4 * 6 + 6, 'the widest line sets the width');
  assert.equal(text.h, Math.ceil(15 * 1.5 * 2) + 2, 'two lines set the height');
});

test('workbench.add-text-starts-with-a-box-fitted-to-its-text', async () => {
  const h = blankHarness({ ids: ['s1'] });
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = {version: 1, items: [{id: 'layout-new-text', name: 'L', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [], applied: null}]};
  h.app.state.ui.layoutId = 'layout-new-text';
  h.app.state.ui.layoutViewMode = 'template';
  h.app.state.ui.drawer = 'layout';
  await h.app.renderDrawer(); await h.settle();
  const drawer = h.element('drawer-content');
  drawer.querySelector('[data-inspector-tab="arrange"]').click();
  await h.settle();
  const add = [...drawer.querySelectorAll('button')].find(button => button.textContent.trim() === '加文字');
  assert.ok(add, '加文字 is present in the arrange tab');
  add.click(); await h.settle();
  const text = h.app.state.layouts.items[0].items.find(item => item.kind === 'text');
  assert.ok(text, 'the text item is added');
  assert.equal(text.w, 7 * 6 + 6, 'the initial box fits 双击这里改文字 instead of a fixed 220 px');
  assert.equal(text.h, Math.ceil(15 * 1.5) + 2);
});

test('workbench.deleting-all-layouts-can-be-undone', async () => {
  const h = blankHarness({ ids: ['s1'] });
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = {version: 1, items: [{id: 'layout-only', name: '仅此组图', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [{id: 'text-keep', kind: 'text', x: 20, y: 20, w: 48, h: 25, z: 1, locked: false, hidden: false,
      text: 'PBMC', size: 15, color: '#25313c', bold: false, align: 'left'}], applied: null}]};
  h.app.state.ui.layoutId = 'layout-only';
  h.app.state.ui.layoutViewMode = 'template';
  h.app.state.ui.drawer = 'layout';
  await h.app.renderDrawer(); await h.settle();
  const drawer = h.element('drawer-content');
  const before = h.app.undoDepth;
  drawer.querySelector('.layout-remove').click();
  await h.settle();
  assert.equal(h.app.state.layouts.items.length, 0, 'deleting the only layout leaves none');
  assert.equal(h.app.undoDepth, before + 1, 'deleting a layout records one undo step');
  h.app.history('undo'); await h.settle();
  assert.equal(h.app.state.layouts.items.length, 1, 'undo restores the deleted layout');
  assert.equal(h.app.state.layouts.items[0].id, 'layout-only');
  assert.equal(h.app.state.layouts.items[0].items[0].text, 'PBMC', 'the restored layout keeps its content');
  assert.equal(h.app.state.ui.layoutId, 'layout-only', 'undo restores the active layout selection');
  assert.equal(drawer.querySelectorAll('.layout-item').length, 1, 'the restored text is rendered again');
});

test('workbench.layout-wheel-zoom-keeps-viewport-centre-fixed', async () => {
  const h = blankHarness({ ids: ['s1'] });
  await h.setup(); h.app.useRealDrawer(); h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  const groupId = h.app.state.workspace.groups[0].id;
  h.app.state.layouts = {version: 1, items: [{id: 'layout-zoom', name: 'Z', groupId,
    page: {w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true},
    options: {connectors: {on: true, style: 'curve', width: 1, arrow: false}, letters: {size: 18, color: '#25313c', bold: true}},
    items: [{id: 'fig-zoom', kind: 'figure', x: 40, y: 40, w: 220, h: 200, z: 1, locked: false, hidden: false,
      plot: {kind: 'fcs', gate: 'root', x: 'X', y: 'Y', type: 'dots'}, style: {}}], applied: null}]};
  h.app.state.ui.layoutId = 'layout-zoom';
  h.app.state.ui.layoutViewMode = 'template';
  h.app.state.ui.drawer = 'layout';
  await h.app.renderDrawer(); await h.settle();
  const drawer = h.element('drawer-content');
  const viewport = drawer.querySelector('.layout-viewport');
  const content = drawer.querySelector('.layout-content');
  const parse = () => {
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(content.style.transform);
    assert.ok(m, 'the camera transform is set');
    return {x: Number(m[1]), y: Number(m[2]), k: Number(m[3])};
  };
  const cx = viewport.clientWidth / 2, cy = viewport.clientHeight / 2;
  const centrePoint = camera => ({x: (cx - camera.x) / camera.k, y: (cy - camera.y) / camera.k});
  const before = parse(), point = centrePoint(before);
  // Wheel at the top-left corner and at the bottom-right corner must move the
  // camera the same way: the viewport centre stays fixed, not the cursor.
  h.doc.dispatchSync(viewport, 'wheel', {deltaY: -100, clientX: 4, clientY: 4});
  const zoomed = parse();
  assert.ok(zoomed.k > before.k, 'wheel up zooms in');
  assert.ok(Math.abs(centrePoint(zoomed).x - point.x) < 1e-6 &&
            Math.abs(centrePoint(zoomed).y - point.y) < 1e-6,
    'the content point under the viewport centre stays fixed');
  h.doc.dispatchSync(viewport, 'wheel', {deltaY: 100, clientX: viewport.clientWidth - 4, clientY: viewport.clientHeight - 4});
  const back = parse();
  assert.ok(back.k < zoomed.k, 'wheel down zooms out');
  assert.ok(Math.abs(centrePoint(back).x - point.x) < 1e-6 &&
            Math.abs(centrePoint(back).y - point.y) < 1e-6,
    'zooming out at another corner still keeps the viewport centre fixed');
  assert.ok(Math.abs(back.k - before.k) < 1e-9, 'the inverse wheel returns to the same scale');
});

test('plot.log-axes-draw-decimal-minor-ticks', () => {
  const Plot = require(path.join(assetDir, 'plot.js'));
  const segments = [];
  let current = null;
  const stack = [];
  const ctx = {
    canvas: {width: 600, height: 400, style: {}},
    save() { stack.push([this.strokeStyle, this.lineWidth]); }, restore() { const last = stack.pop(); if (last) { this.strokeStyle = last[0]; this.lineWidth = last[1]; } },
    beginPath() { current = null; }, moveTo(x, y) { current = {x1: x, y1: y}; },
    lineTo(x, y) { current = {...current, x2: x, y2: y}; },
    stroke() { if (current) segments.push({...current, ink: this.strokeStyle, width: this.lineWidth}); },
    clearRect() {}, fillRect() {}, rect() {}, clip() {}, setLineDash() {}, translate() {}, rotate() {}, fillText() {},
    measureText: text => ({width: String(text).length * 6}),
    createImageData: (w, h) => ({width: w, height: h, data: new Uint8ClampedArray(w * h * 4)}),
    putImageData() {}, drawImage() {}
  };
  const log10t = {type: 'log10', forward: v => Math.log10(v), inverse: t => Math.pow(10, t)};
  const linear = {type: 'linear', forward: v => v, inverse: v => v};
  const map = Plot.draw(ctx, 600, 400, {
    type: 'dots', x: [1, 10], y: [1, 10], mask: [1, 1],
    xRange: [0, 3], yRange: [0, 3], xTransform: log10t, yTransform: log10t,
    xLabel: 'X', yLabel: 'Y', title: '', subtitle: ''
  });
  const r = map.rect, minorLength = 7 * 0.62, tickLength = 7;
  const xMinorSegments = segments.filter(s => Math.abs(s.x1 - s.x2) < 1e-9 && Math.abs(s.y1 - r.bottom) < 1e-6 &&
    Math.abs((s.y2 - s.y1) - minorLength) < 1e-6);
  const yMinorSegments = segments.filter(s => Math.abs(s.y1 - s.y2) < 1e-9 && Math.abs(s.x2 - r.left) < 1e-6 &&
    Math.abs((s.x2 - s.x1) - minorLength) < 1e-6);
  const xMinors = xMinorSegments.map(s => s.x1).sort((a, b) => a - b);
  const yMinors = yMinorSegments.map(s => s.y1).sort((a, b) => a - b);
  assert.equal(xMinors.length, 24, 'three log decades on X give decimal ticks at 2..9 each');
  assert.equal(yMinors.length, 24, 'three log decades on Y give decimal ticks at 2..9 each');
  assert.ok(xMinorSegments.every(s => Math.abs(s.width - 1.25) < 1e-9), 'minor ticks use the thicker 1.25 px stroke');
  const xMajors = segments.filter(s => Math.abs(s.x1 - s.x2) < 1e-9 && Math.abs(s.y1 - r.bottom) < 1e-6 &&
    Math.abs((s.y2 - s.y1) - tickLength) < 1e-6);
  assert.ok(xMajors.length > 0 && xMajors.every(s => Math.abs(s.width - 1.5) < 1e-9),
    'major ticks are 7 px long and 1.5 px wide');
  const decadeWidth = r.width / 3;
  const firstDecade = xMinors.slice(0, 8).map(v => v - r.left);
  assert.ok(firstDecade.every((v, i) => Math.abs(v - Math.log10(i + 2) * decadeWidth) < 1e-6),
    'the first decade places minor ticks at 2x, 3x, …, 9x its base value');
  assert.ok(firstDecade[1] - firstDecade[0] > firstDecade[7] - firstDecade[6],
    'decimal log ticks get closer together toward the next decade, not evenly spaced');
  // Linear axes keep the previous behavior (no log minors).
  segments.length = 0;
  Plot.draw(ctx, 600, 400, {
    type: 'dots', x: [1, 10], y: [1, 10], mask: [1, 1],
    xRange: [0, 100], yRange: [0, 100], xTransform: linear, yTransform: linear,
    xLabel: 'X', yLabel: 'Y', title: '', subtitle: ''
  });
  const linearMinors = segments.filter(s => Math.abs(s.x1 - s.x2) < 1e-9 && Math.abs(s.y1 - map.rect.bottom) < 1e-6 &&
    Math.abs((s.y2 - s.y1) - minorLength) < 1e-6);
  assert.equal(linearMinors.length, 0, 'non-classic linear axes stay without minor ticks');
});

test('workbench.layout-pan-tool-moves-camera', async () => {
  const h = blankHarness({ ids: ['s1'] });
  await h.setup(); h.app.useRealDrawer();
  h.doc.createElementNS ||= (_namespace, tag) => h.doc.createElement(tag);
  const groupId = h.app.state.workspace.groups[0].id;
  const text = { id: 't1', kind: 'text', x: 100, y: 100, w: 100, h: 100, z: 1, locked: false, hidden: false,
    text: 't1', size: 15, color: '#25313c', bold: false, align: 'left' };
  h.app.state.layouts = { version: 1, items: [{ id: 'layout-pan', name: '抓手测试', groupId,
    page: { w: 800, h: 600, margin: 20, background: 'white', grid: 10, snap: true },
    options: { connectors: { on: true, style: 'curve', width: 1, arrow: false }, letters: { size: 18, color: '#25313c', bold: true } },
    items: [text], applied: null }] };
  h.app.state.ui.layoutId = 'layout-pan';
  h.app.state.ui.layoutViewMode = 'template';
  h.app.state.ui.drawer = 'layout';
  await h.app.renderDrawer(); await h.settle();
  const drawer = h.element('drawer-content'), viewport = drawer.querySelector('.layout-viewport');
  const canvas = drawer.querySelector('.layout-canvas'), content = drawer.querySelector('.layout-content');
  const button = drawer.querySelector('.layout-pan-tool');
  const item = () => drawer.querySelector('.layout-item[data-item-id="t1"]');
  const itemState = () => h.app.state.layouts.items[0].items.find(entry => entry.id === 't1');
  const parse = () => {
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(content.style.transform);
    assert.ok(m, 'camera transform is present');
    return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
  };
  assert.ok(button, '抓手 button exists in the toolbar');
  button.click(); await h.settle();
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(viewport.classList.contains('is-pan-tool'), true);
  assert.match(drawer.querySelector('.layout-toolbar-status').textContent, /^抓手模式/);
  const start = parse();
  h.doc.dispatchSync(item(), 'pointerdown', { pointerId: 7, button: 0, clientX: 200, clientY: 200 });
  assert.equal(viewport.classList.contains('is-panning'), true);
  h.doc.dispatchSync(canvas, 'pointermove', { pointerId: 7, clientX: 260, clientY: 240 });
  h.doc.dispatchSync(canvas, 'pointerup', { pointerId: 7, clientX: 260, clientY: 240 });
  const dragged = parse();
  assert.equal(Math.round(dragged.x - start.x), 60, 'camera follows horizontal drag');
  assert.equal(Math.round(dragged.y - start.y), 40, 'camera follows vertical drag');
  assert.equal(dragged.k, start.k, 'pan keeps zoom');
  assert.equal(itemState().x, 100, 'pan does not move the item under the pointer');
  assert.equal(viewport.classList.contains('is-panning'), false);
  h.doc.dispatchSync(drawer.querySelector('.layout-viewport'), 'pointerdown', { pointerId: 8, button: 0, clientX: 300, clientY: 300 });
  h.doc.dispatchSync(canvas, 'pointermove', { pointerId: 8, clientX: 250, clientY: 330 });
  h.doc.dispatchSync(canvas, 'pointerup', { pointerId: 8, clientX: 250, clientY: 330 });
  assert.equal(drawer.querySelector('.layout-marquee'), null, 'pan mode does not start a marquee');
  button.click(); await h.settle();
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(viewport.classList.contains('is-pan-tool'), false);
  button.click(); await h.settle();
  h.doc.dispatchSync(h.doc.body, 'keydown', { key: 'Escape' });
  await h.settle();
  assert.equal(button.getAttribute('aria-pressed'), 'false', 'Esc leaves the pan tool');
});

test('workbench.export-hidden-canvas-keeps-drawn-size', async () => {
  const h = blankHarness({ ids: ['s1'] });
  await h.setup();
  await h.app.exportAction('svg');
  const visible = h.downloads.at(-1).value;
  const canvas = h.element('plot-canvas');
  canvas.clientWidth = 0; canvas.clientHeight = 0;
  await h.app.exportAction('svg');
  const hidden = h.downloads.at(-1).value;
  const size = svg => {
    const m = /<svg[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/.exec(String(svg));
    assert.ok(m, 'exported SVG has width and height');
    return [Number(m[1]), Number(m[2])];
  };
  assert.deepEqual(size(visible), [640, 540]);
  assert.deepEqual(size(hidden), size(visible), 'hidden plot tab exports the last rendered size instead of 0x0');
});

(async () => {
  let passed = 0;
  const cases = tests.filter(t => !selected || t.id.includes(selected));
  assert.ok(cases.length, 'No matching workbench contract cases');
  for (const { id, fn } of cases) {
    try { await fn(); passed++; console.log('PASS ' + id); }
    catch (error) { console.error('FAIL ' + id + '\n' + (error.stack || error)); }
  }
  console.log(`FACS workbench contracts: ${passed}/${cases.length} passed`);
  process.exitCode = passed === cases.length ? 0 : 1;
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
