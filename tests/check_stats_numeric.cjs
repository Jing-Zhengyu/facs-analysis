#!/usr/bin/env node
// Numeric bridge for tests/test_html_stats.py. Reads one JSON object from stdin:
// {cases:[{name,kind,x?,y?,groups?,p?}]} and prints {results:[...]}. No DOM.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const modulePath = path.join(__dirname, '..', 'assets', 'report', 'stats.js');
vm.runInThisContext(fs.readFileSync(modulePath, 'utf8'), { filename: 'stats.js' });
const S = globalThis.FacsStats;

function run(c) {
  switch (c.kind) {
    case 'mwu': return S.mannWhitneyU(c.x, c.y);
    case 'wilcoxon': return S.wilcoxonSignedRank(c.x, c.y);
    case 'kw': return S.kruskalWallis(c.groups);
    case 'welch': return S.welchTTest(c.x, c.y);
    case 'paired': return S.pairedTTest(c.x, c.y);
    case 'bh': return S.bh(c.p);
    default: throw new Error('unknown case kind: ' + c.kind);
  }
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const request = JSON.parse(input);
  const results = request.cases.map(c => {
    try {
      return { name: c.name, ok: true, value: run(c) };
    } catch (error) {
      return { name: c.name, ok: false, error: String(error && error.message || error) };
    }
  });
  process.stdout.write(JSON.stringify({ results }));
});
