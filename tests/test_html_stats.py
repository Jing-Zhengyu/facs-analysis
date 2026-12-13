"""Numeric and model parity for the workbench statistics module.

The browser implementation is the product surface: the offline workbench must
produce these p-values without Python. This test therefore runs the real
assets/report/stats.js in Node and compares it with scipy.stats.
"""
from __future__ import annotations

import json
import math
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from scipy import stats

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which('node')
pytestmark = pytest.mark.skipif(NODE is None, reason='Node is needed for the workbench statistics module')


def run_stats(cases):
    script = ROOT / 'tests' / 'check_stats_numeric.cjs'
    proc = subprocess.run(
        [NODE, str(script)],
        input=json.dumps({'cases': cases}),
        capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert proc.returncode == 0, proc.stderr
    payload = json.loads(proc.stdout)
    return {row['name']: row for row in payload['results']}


def close(actual, expected, rel=1e-6, abs_=1e-9):
    assert actual is not None, f'expected {expected}, got None'
    assert math.isclose(actual, expected, rel_tol=rel, abs_tol=abs_), (actual, expected)


def test_mann_whitney_exact_matches_scipy():
    cases = [
        ('mwu3', [1, 2, 3], [4, 5, 6]),
        ('mwu5', [1, 3, 5, 7, 9], [2, 4, 6, 8, 10]),
        ('mwu10', list(range(10)), list(range(10, 20))),
        ('mwu-unequal', [1, 2, 3, 4], [5, 6, 7]),
    ]
    results = run_stats([{'name': name, 'kind': 'mwu', 'x': x, 'y': y} for name, x, y in cases])
    for name, x, y in cases:
        expected = stats.mannwhitneyu(x, y, alternative='two-sided', method='exact')
        got = results[name]
        assert got['ok'], got
        value = got['value']
        assert value['method'] == 'exact'
        close(value['p'], expected.pvalue)
        close(value['U1'], expected.statistic)


def test_mann_whitney_ties_use_tie_corrected_asymptotic():
    cases = [
        ('mwu-ties', [1, 2, 2, 3], [2, 3, 3, 4]),
        ('mwu-ties2', [1, 1, 1, 2], [1, 2, 2, 2]),
    ]
    results = run_stats([{'name': name, 'kind': 'mwu', 'x': x, 'y': y} for name, x, y in cases])
    for name, x, y in cases:
        expected = stats.mannwhitneyu(x, y, alternative='two-sided', method='asymptotic')
        got = results[name]
        assert got['ok'], got
        value = got['value']
        assert value['method'] == 'asymptotic-tie-corrected'
        close(value['p'], expected.pvalue)


def test_wilcoxon_exact_and_ties_match_scipy():
    exact_cases = [
        ('wilcoxon5', [1, 2, 3, 4, 5], [0, 0, 0, 0, 0]),
        ('wilcoxon6', [2, 4, 6, 8, 10, 12], [1, 2, 3, 4, 5, 6]),
        ('wilcoxon10', [1, 3, 6, 10, 15, 21, 28, 36, 45, 55], list(range(10))),
    ]
    tie_cases = [
        ('wilcoxon-ties', [1, 2, 2, 3, 4], [0, 0, 0, 0, 0]),
        ('wilcoxon-zeros', [1, 2, 3, 4, 5], [1, 2, 2, 4, 4]),
    ]
    cases = ([{'name': n, 'kind': 'wilcoxon', 'x': x, 'y': y} for n, x, y in exact_cases]
             + [{'name': n, 'kind': 'wilcoxon', 'x': x, 'y': y} for n, x, y in tie_cases])
    results = run_stats(cases)
    for name, x, y in exact_cases:
        expected = stats.wilcoxon(x, y, alternative='two-sided', method='exact', zero_method='wilcox')
        got = results[name]['value']
        assert got['method'] == 'exact'
        close(got['p'], expected.pvalue)
    for name, x, y in tie_cases:
        expected = stats.wilcoxon(x, y, alternative='two-sided', method='asymptotic', zero_method='wilcox')
        got = results[name]['value']
        assert got['method'] == 'asymptotic-tie-corrected'
        close(got['p'], expected.pvalue, rel=1e-5)


def test_kruskal_wallis_matches_scipy():
    cases = [
        ('kw3', [[1, 2, 3], [4, 5, 6], [7, 8, 9]]),
        ('kw4', [[1, 2, 3, 4], [2, 3, 4, 5], [5, 6, 7, 8], [6, 7, 8, 9]]),
        ('kw-ties', [[1, 1, 2], [1, 2, 2], [2, 3, 3]]),
    ]
    results = run_stats([{'name': name, 'kind': 'kw', 'groups': groups} for name, groups in cases])
    for name, groups in cases:
        expected = stats.kruskal(*groups)
        got = results[name]['value']
        close(got['H'], expected.statistic)
        close(got['p'], expected.pvalue)
        assert got['df'] == len(groups) - 1


def test_t_tests_match_scipy():
    cases = [
        ('welch', [1, 2, 3, 4], [2, 4, 6, 8]),
        ('welch2', [1.2, 2.1, 2.8, 4.5, 5.1], [2.3, 2.9, 3.4, 4.1, 6.0]),
        ('paired', [1, 2, 3, 4, 5], [0, 1, 3, 3, 4]),
    ]
    results = run_stats([
        {'name': 'welch', 'kind': 'welch', 'x': cases[0][1], 'y': cases[0][2]},
        {'name': 'welch2', 'kind': 'welch', 'x': cases[1][1], 'y': cases[1][2]},
        {'name': 'paired', 'kind': 'paired', 'x': cases[2][1], 'y': cases[2][2]},
    ])
    for name, x, y in cases[:2]:
        expected = stats.ttest_ind(x, y, equal_var=False)
        got = results[name]['value']
        close(got['t'], expected.statistic)
        close(got['p'], expected.pvalue)
    expected = stats.ttest_rel(cases[2][1], cases[2][2])
    got = results['paired']['value']
    close(got['t'], expected.statistic)
    close(got['p'], expected.pvalue)


def test_benjamini_hochberg_matches_scipy():
    p = [0.01, 0.04, 0.03, 0.2, 0.005]
    results = run_stats([{'name': 'bh', 'kind': 'bh', 'p': p}])
    got = results['bh']['value']
    expected = stats.false_discovery_control(p)
    for a, b in zip(got, expected):
        close(a, b)


def test_model_dedupe_conflict_and_min_n():
    base = [
        {'entryId': 'a1', 'groupName': 'A', 'sampleName': 'a1', 'sourceKey': 's1', 'value': 1},
        {'entryId': 'a1copy', 'groupName': 'A', 'sampleName': 'a1 copy', 'sourceKey': 's1', 'value': 1},
        {'entryId': 'a2', 'groupName': 'A', 'sampleName': 'a2', 'sourceKey': 's2', 'value': 2},
        {'entryId': 'a3', 'groupName': 'A', 'sampleName': 'a3', 'sourceKey': 's3', 'value': 3},
        {'entryId': 'b1', 'groupName': 'B', 'sampleName': 'b1', 'sourceKey': 's4', 'value': 10},
        {'entryId': 'b2', 'groupName': 'B', 'sampleName': 'b2', 'sourceKey': 's5', 'value': 11},
        {'entryId': 'b3', 'groupName': 'B', 'sampleName': 'b3', 'sourceKey': 's6', 'value': 12},
    ]
    # Exercise the pure model through the same Node bridge by adding a tiny
    # helper request type would duplicate code; instead use a direct node call.
    script = ROOT / 'tests' / 'check_stats_numeric.cjs'
    proc = subprocess.run(
        [NODE, '-e', """
const fs=require('fs'),vm=require('vm');
vm.runInThisContext(fs.readFileSync(process.argv[1],'utf8'));
const S=globalThis.FacsStats;
const rows=JSON.parse(process.argv[2]);
const m=S.model(rows,{metric:'percent_parent'});
console.log(JSON.stringify({conditions:m.conditions.map(c=>({name:c.name,n:c.n})),tests:m.tests,warnings:m.warnings,rows:m.rows.map(r=>({id:r.entryId,exclude:r.exclude,deduped:r.deduped,conflict:r.conflict}))}));
""", str(ROOT / 'assets' / 'report' / 'stats.js'), json.dumps(base)],
        capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert proc.returncode == 0, proc.stderr
    model = json.loads(proc.stdout)
    assert [(c['name'], c['n']) for c in model['conditions']] == [('A', 3), ('B', 3)]
    assert len(model['tests']) == 1
    assert model['tests'][0]['p'] is not None
    assert any(r['deduped'] for r in model['rows'])

    # Same physical source in two conditions must be excluded, not counted twice.
    conflict = base[:1] + [dict(base[0], entryId='a1b', groupName='B', sampleName='a1 in B', sourceKey='s1')] + base[1:]
    proc = subprocess.run(
        [NODE, '-e', """
const fs=require('fs'),vm=require('vm');
vm.runInThisContext(fs.readFileSync(process.argv[1],'utf8'));
const S=globalThis.FacsStats;
const rows=JSON.parse(process.argv[2]);
const m=S.model(rows,{metric:'percent_parent'});
console.log(JSON.stringify({conditions:m.conditions.map(c=>({name:c.name,n:c.n})),warnings:m.warnings,conflicts:m.rows.filter(r=>r.conflict).length}));
""", str(ROOT / 'assets' / 'report' / 'stats.js'), json.dumps(conflict)],
        capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert proc.returncode == 0, proc.stderr
    cmodel = json.loads(proc.stdout)
    assert cmodel['conflicts'] >= 3
    counts = {c['name']: c['n'] for c in cmodel['conditions']}
    assert counts == {'A': 2, 'B': 3}


def test_randomized_exact_parity():
    import random
    rng = random.Random(20261203)
    mwu_cases, wilcoxon_cases = [], []
    for i in range(6):
        n1, n2 = rng.randint(3, 8), rng.randint(3, 8)
        values = rng.sample(range(1, 500), n1 + n2)
        mwu_cases.append(('rand-mwu-' + str(i), values[:n1], values[n1:]))
    for i in range(4):
        n = rng.randint(4, 12)
        deltas = rng.sample(range(1, 60), n)
        deltas = [d if rng.random() < .7 else -d for d in deltas]
        x = [rng.randint(20, 200) for _ in range(n)]
        y = [x[j] - deltas[j] for j in range(n)]
        wilcoxon_cases.append(('rand-wilcoxon-' + str(i), x, y))
    cases = ([{'name': n, 'kind': 'mwu', 'x': x, 'y': y} for n, x, y in mwu_cases]
             + [{'name': n, 'kind': 'wilcoxon', 'x': x, 'y': y} for n, x, y in wilcoxon_cases])
    results = run_stats(cases)
    for name, x, y in mwu_cases:
        expected = stats.mannwhitneyu(x, y, alternative='two-sided', method='exact')
        got = results[name]['value']
        assert got['method'] == 'exact'
        close(got['p'], expected.pvalue)
        close(got['U1'], expected.statistic)
    for name, x, y in wilcoxon_cases:
        expected = stats.wilcoxon(x, y, alternative='two-sided', method='exact', zero_method='wilcox')
        got = results[name]['value']
        assert got['method'] == 'exact'
        close(got['p'], expected.pvalue)


def test_workbench_stats_contract():
    proc = subprocess.run(
        [NODE, str(ROOT / 'tests' / 'check_html_stats.cjs'), str(ROOT / 'assets' / 'report')],
        capture_output=True, text=True, encoding='utf-8', timeout=180,
    )
    assert proc.returncode == 0, proc.stdout + '\n' + proc.stderr
    assert 'FACS stats contracts: 12/12 passed' in proc.stdout


def test_model_svg_is_accessible_and_escaped():
    rows = [
        {'entryId': 'a1', 'groupName': 'A & B', 'sampleName': '<a>', 'sourceKey': 's1', 'value': 1},
        {'entryId': 'a2', 'groupName': 'A & B', 'sampleName': 'a2', 'sourceKey': 's2', 'value': 2},
        {'entryId': 'a3', 'groupName': 'A & B', 'sampleName': 'a3', 'sourceKey': 's3', 'value': 3},
    ]
    proc = subprocess.run(
        [NODE, '-e', """
const fs=require('fs'),vm=require('vm');
vm.runInThisContext(fs.readFileSync(process.argv[1],'utf8'));
const S=globalThis.FacsStats;
const rows=JSON.parse(process.argv[2]);
const out={};
for(const chart of ['bar','dot','box','violin']){
  const m=S.model(rows,{metric:'median',gate:'live',chart});
  const svg=S.svg(m,{width:600,height:320});
  out[chart]={svg,hasTitle:svg.includes('<title>'),role:svg.includes('role=\"img\"'),desc:svg.includes('<desc>')};
}
const median=S.model(rows,{metric:'median',gate:'live',chart:'bar'});
const mean=S.model(rows,{metric:'mean',gate:'live',chart:'bar'});
out.multi=S.multiSvg([median,mean],{chart:'bar',width:600,height:320});
console.log(JSON.stringify(out));
""", str(ROOT / 'assets' / 'report' / 'stats.js'), json.dumps(rows)],
        capture_output=True, text=True, encoding='utf-8', timeout=120,
    )
    assert proc.returncode == 0, proc.stderr
    payload = json.loads(proc.stdout)
    for chart in ('bar', 'dot', 'box', 'violin'):
        result = payload[chart]
        assert result['hasTitle'] and result['desc'] and result['role']
        assert 'A &amp; B' in result['svg']
        assert '<a>' not in result['svg']
        assert f'data-stat-chart="{chart}"' in result['svg']
        assert not re.search(r'>-\d', result['svg']), 'all-positive data must not produce negative axis labels'
    assert '<path' in payload['violin']['svg']
    assert '<rect' in payload['box']['svg']
    assert 'data-stat-chart="multi"' in payload['multi']
    assert 'Median' in payload['multi'] and 'Mean' in payload['multi']
