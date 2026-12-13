'use strict';

// Direct export contract; no DOM, file writes, or external dependencies.
const assert = require('node:assert/strict');
const path = require('node:path');
const assetDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const figure = require(path.join(assetDir, 'merge-figure.js'));

const decodeXml = value => value.replace(/&(quot|apos|lt|gt|amp);/g,
  (_, entity) => ({quot: '"', apos: "'", lt: '<', gt: '>', amp: '&'})[entity]);

for (const mode of ['2d', 'histogram']) {
  const histogram = mode === 'histogram';
  const makeRow = (visible, points) => Object.freeze({
    rowId: visible ? 'visible-row' : 'hidden-row', entryId: visible ? 's1' : 's2',
    sourceId: visible ? 'source-1' : 'source-2', label: visible ? 'A & B' : 'Hidden <sample>',
    visible, inputCount: 6, finiteCount: 6, embeddedCount: 1000000, renderedCount: points.length,
    points, heights: histogram ? [2, 4] : null,
    provenance: {source: {name: visible ? 'shown.fcs' : 'hidden.fcs', sha256: (visible ? 'a' : 'b').repeat(64)},
      representation: {scope: 'all'}, event_index_space: 'embedded-zero-based',
      statistics_scope: 'all-embedded-input-events'}
  });
  const visible = makeRow(true, histogram ? [[1, 3]] : [[1, 2, 3]]);
  const hidden = makeRow(false, histogram ? [[1.23456789, 987654]] : [[1.23456789, 3.87654321, 987654]]);
  const snapshot = Object.freeze({mode, rows: Object.freeze([visible, hidden]), gates: [],
    x: 'X', y: histogram ? null : 'Y', xRange: [0, 10], yRange: [0, 10], edges: [0, 5, 10],
    denominator: 'each-row-input-population', statisticsScope: 'all-embedded-input-events'});
  const svg = figure.svg(snapshot, 320, undefined, {includeProportionPanel: true});
  const payload = svg.match(/<metadata>([\s\S]*?)<\/metadata>/);
  assert.ok(payload, `${mode}: SVG includes provenance metadata`);
  const metadata = JSON.parse(decodeXml(payload[1]));
  assert.equal(metadata.format, 'facs-merge-figure-1');
  assert.equal(metadata.snapshot.denominator, snapshot.denominator);
  for (const row of [visible, hidden]) {
    const saved = metadata.snapshot.rows.find(item => item.rowId === row.rowId);
    assert.equal(saved.label, row.label);
    assert.equal(saved.visible, row.visible);
    assert.equal(saved.inputCount, row.inputCount);
    assert.equal(saved.provenance.source.sha256, row.provenance.source.sha256);
    assert.equal(saved.scopes.analysis, 'all');
    assert.ok(!Object.hasOwn(saved, 'points'));
  }
  assert.match(svg, new RegExp(`data-kind="${histogram ? 'histogram' : 'points'}" data-id="visible-row"`));
  assert.doesNotMatch(svg, /data-id="hidden-row"|1\.23456789|3\.87654321|987654/,
    `${mode}: hidden points are absent from both the image and the metadata`);
  assert.ok(snapshot.rows[1].points.flat().includes(987654), 'export leaves the source snapshot untouched');
  const csv = figure.csv(snapshot);
  const hiddenCsv = csv.split('\r\n').find(line => line.startsWith('hidden-row,s2,source-2,'));
  assert.ok(hiddenCsv, 'CSV still includes hidden-row counts and provenance');
  assert.match(hiddenCsv, /each-row-input-population,all-embedded-input-events/);
  assert.match(hiddenCsv, /hidden\.fcs/);
  assert.doesNotMatch(hiddenCsv, /1\.23456789|3\.87654321|987654/);
  console.log(`PASS merge SVG privacy (${mode})`);
}
