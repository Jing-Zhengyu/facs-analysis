/* FACS workbench statistics: exact/asymptotic two-sample tests, Kruskal-Wallis,
 * Benjamini-Hochberg correction, descriptive summaries and a self-contained SVG
 * chart. No DOM or network access: app.js supplies rows and mounts the string.
 *
 * Statistical policy:
 * - Events are never treated as biological replicates; the caller passes one
 *   value per independent entry.
 * - Exact Mann-Whitney/Wilcoxon p-values are used only when no ties make the
 *   null distribution invalid; otherwise a tie-corrected normal approximation
 *   is used and reported as such.
 * - No test is run with fewer than three independent samples per condition.
 */
(function (root) {
  'use strict';

  var SQRT2 = Math.SQRT2;
  var PALETTE = ['#0e7cb5', '#2f8b6a', '#6b55a4', '#a46d13', '#af4265', '#b95336'];
  var METRICS = {
    count: { label: '事件数', kind: 'count' },
    percent_parent: { label: '% 父门', kind: 'percent' },
    percent_total: { label: '% 全部事件', kind: 'percent' },
    median: { label: 'Median', kind: 'intensity' },
    mean: { label: 'Mean', kind: 'intensity' },
    geometric_mean: { label: 'Geo. mean', kind: 'intensity' },
    q25: { label: 'P25', kind: 'intensity' },
    q75: { label: 'P75', kind: 'intensity' },
    std: { label: 'SD', kind: 'intensity' },
    cv: { label: 'CV (%)', kind: 'percent' },
    rcv: { label: 'Robust CV (%)', kind: 'percent' }
  };
  var TEST_LABELS = {
    mannwhitney: 'Mann-Whitney U（双侧）',
    wilcoxon: 'Wilcoxon 符号秩（双侧）',
    welch: 'Welch t（双侧）',
    'paired-t': '配对 t（双侧）',
    kruskal: 'Kruskal-Wallis'
  };

  function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }
  function finite(values) { return (values || []).filter(isNum); }
  function sum(values) { return values.reduce(function (a, b) { return a + b; }, 0); }
  function mean(values) { return values.length ? sum(values) / values.length : null; }
  function variance(values) {
    if (values.length < 2) return null;
    var m = mean(values), total = 0;
    for (var i = 0; i < values.length; i++) total += (values[i] - m) * (values[i] - m);
    return total / (values.length - 1);
  }
  function quantileSorted(sorted, p) {
    if (!sorted.length) return null;
    if (sorted.length === 1) return sorted[0];
    var pos = (sorted.length - 1) * p, base = Math.floor(pos), rest = pos - base;
    return sorted[base + 1] === undefined ? sorted[base] : sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  function describe(values) {
    var a = finite(values).slice().sort(function (x, y) { return x - y; });
    if (!a.length) return { n: 0, mean: null, median: null, sd: null, sem: null, q1: null, q3: null, iqr: null, min: null, max: null };
    var m = mean(a), v = variance(a);
    return {
      n: a.length, mean: m, median: quantileSorted(a, 0.5),
      sd: v === null ? null : Math.sqrt(v),
      sem: v === null ? null : Math.sqrt(v / a.length),
      q1: quantileSorted(a, 0.25), q3: quantileSorted(a, 0.75),
      iqr: quantileSorted(a, 0.75) - quantileSorted(a, 0.25),
      min: a[0], max: a[a.length - 1]
    };
  }

  function rank(values) {
    var order = values.map(function (v, i) { return [v, i]; }).sort(function (a, b) { return a[0] - b[0]; });
    var ranks = new Array(values.length), ties = [], i = 0;
    while (i < order.length) {
      var j = i + 1;
      while (j < order.length && order[j][0] === order[i][0]) j++;
      var r = (i + 1 + j) / 2;
      for (var k = i; k < j; k++) ranks[order[k][1]] = r;
      if (j - i > 1) ties.push({ value: order[i][0], count: j - i });
      i = j;
    }
    return { ranks: ranks, ties: ties, hasTies: ties.length > 0 };
  }

  function logGamma(x) {
    var c = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    var ser = 1.000000000190015;
    for (var j = 0; j < 6; j++) ser += c[j] / ++y;
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }

  function betacf(a, b, x) {
    var MAXIT = 300, EPS = 3e-14, FPMIN = 1e-300;
    var qab = a + b, qap = a + 1, qam = a - 1;
    var c = 1, d = 1 - qab * x / qap, h;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d; h = d;
    for (var m = 1; m <= MAXIT; m++) {
      var m2 = 2 * m;
      var aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c; h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }

  function betai(a, b, x) {
    if (!isNum(a) || !isNum(b) || a <= 0 || b <= 0) return null;
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    if (x < (a + 1) / (a + b + 2)) return bt * betacf(a, b, x) / a;
    return 1 - bt * betacf(b, a, 1 - x) / b;
  }

  function gammaSeries(a, x) {
    var ap = a, del = 1 / a, sum = del;
    for (var n = 1; n < 1000; n++) {
      ap += 1; del *= x / ap; sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-15) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }

  function gammaContinuedFraction(a, x) {
    var FPMIN = 1e-300, EPS = 1e-15;
    var b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (var i = 1; i < 1000; i++) {
      var an = -i * (i - a);
      b += 2;
      d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c; h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  }

  function gammaincc(a, x) {
    if (!isNum(a) || !isNum(x) || a <= 0) return null;
    if (x <= 0) return 1;
    if (x < a + 1) {
      var p = gammaSeries(a, x);
      return Math.max(0, Math.min(1, 1 - p));
    }
    return Math.max(0, Math.min(1, gammaContinuedFraction(a, x)));
  }

  // erfc(x) = Q(1/2, x^2); the regularized gamma implementation is accurate
  // enough for two-sided p-values down to the underflow range.
  function normalCdf(z) {
    if (!isNum(z)) return null;
    var x = Math.abs(z) / SQRT2;
    var q = gammaincc(0.5, x * x);
    if (q === null) return null;
    return z >= 0 ? 1 - 0.5 * q : 0.5 * q;
  }

  function tTwoSidedP(t, df) {
    if (!isNum(t) || !isNum(df) || df <= 0) return null;
    var p = betai(df / 2, 0.5, df / (df + t * t));
    return p === null ? null : Math.max(0, Math.min(1, p));
  }

  function chi2Sf(x, df) {
    if (!isNum(x) || !isNum(df) || df <= 0) return null;
    if (x <= 0) return 1;
    return gammaincc(df / 2, x / 2);
  }

  function exactUDistribution(n1, n2) {
    // Number of ways to choose n1 ranks from 1..N with each rank sum.
    var N = n1 + n2, maxSum = n1 * N;
    var dp = [];
    for (var k = 0; k <= n1; k++) dp.push(new Float64Array(maxSum + 1));
    dp[0][0] = 1;
    for (var r = 1; r <= N; r++) {
      for (var kk = Math.min(n1, r); kk >= 1; kk--) {
        var row = dp[kk], prev = dp[kk - 1];
        for (var s = maxSum; s >= r; s--) row[s] += prev[s - r];
      }
    }
    return { dp: dp, maxSum: maxSum };
  }

  function mannWhitneyExactP(n1, n2, U1) {
    var d = exactUDistribution(n1, n2), dp = d.dp[n1], total = 0;
    for (var s = 0; s <= d.maxSum; s++) total += dp[s];
    var r1 = U1 + n1 * (n1 + 1) / 2;
    var le = 0;
    for (s = 0; s <= r1; s++) le += dp[s];
    var ge = total - le + dp[r1];
    if (!(total > 0)) return 1;
    return Math.max(0, Math.min(1, 2 * Math.min(le / total, ge / total)));
  }

  function mannWhitneyU(x, y, options) {
    options = options || {};
    var a = finite(x), b = finite(y);
    if (a.length < 1 || b.length < 1) {
      return { U: null, U1: null, U2: null, p: null, method: 'insufficient', n1: a.length, n2: b.length, effect: null, effectName: 'rank-biserial r', note: '每组至少需要 1 个有限值' };
    }
    var n1 = a.length, n2 = b.length, all = a.concat(b), rk = rank(all);
    var R1 = 0;
    for (var i = 0; i < n1; i++) R1 += rk.ranks[i];
    var U1 = R1 - n1 * (n1 + 1) / 2, U2 = n1 * n2 - U1, U = Math.min(U1, U2);
    var exact = options.exact === 'always' || (options.exact !== 'never' && !rk.hasTies && n1 <= 20 && n2 <= 20);
    var p, method;
    if (exact) {
      p = mannWhitneyExactP(n1, n2, U1);
      method = 'exact';
    } else {
      var N = n1 + n2, tie = 0;
      for (var t = 0; t < rk.ties.length; t++) tie += Math.pow(rk.ties[t].count, 3) - rk.ties[t].count;
      var varU = n1 * n2 / 12 * ((N + 1) - tie / (N * (N - 1)));
      if (!(varU > 0)) {
        p = 1; method = 'asymptotic-tie-corrected';
      } else {
        var z = Math.max(0, Math.abs(U1 - n1 * n2 / 2) - 0.5) / Math.sqrt(varU);
        p = Math.max(0, Math.min(1, 2 * (1 - normalCdf(z))));
        method = rk.hasTies ? 'asymptotic-tie-corrected' : 'asymptotic';
      }
    }
    return {
      U: U, U1: U1, U2: U2, p: p, method: method, n1: n1, n2: n2,
      effect: 2 * U1 / (n1 * n2) - 1, effectName: 'rank-biserial r'
    };
  }

  function wilcoxonExactP(n, Wplus) {
    var maxSum = n * (n + 1) / 2;
    var dp = new Float64Array(maxSum + 1);
    dp[0] = 1;
    for (var r = 1; r <= n; r++) {
      for (var s = maxSum; s >= r; s--) dp[s] += dp[s - r];
    }
    var total = 0;
    for (s = 0; s <= maxSum; s++) total += dp[s];
    var le = 0;
    for (s = 0; s <= Wplus; s++) le += dp[s];
    var ge = total - le + dp[Wplus];
    if (!(total > 0)) return 1;
    return Math.max(0, Math.min(1, 2 * Math.min(le / total, ge / total)));
  }

  function wilcoxonSignedRank(x, y, options) {
    options = options || {};
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) {
      return { W: null, Wplus: null, Wminus: null, p: null, method: 'invalid', n: 0, zeros: 0, effect: null, effectName: 'matched-pairs rank-biserial r', note: '配对数组长度必须一致' };
    }
    var diff = [], zeros = 0;
    for (var i = 0; i < x.length; i++) {
      if (!isNum(x[i]) || !isNum(y[i])) continue;
      var d = x[i] - y[i];
      if (d === 0) { zeros++; continue; }
      diff.push(d);
    }
    var n = diff.length;
    if (!n) {
      return { W: null, Wplus: null, Wminus: null, p: null, method: 'insufficient', n: 0, zeros: zeros, effect: null, effectName: 'matched-pairs rank-biserial r', note: '全部差值为 0' };
    }
    var rk = rank(diff.map(Math.abs));
    var Wplus = 0, Wminus = 0;
    for (i = 0; i < n; i++) {
      if (diff[i] > 0) Wplus += rk.ranks[i]; else Wminus += rk.ranks[i];
    }
    var W = Math.min(Wplus, Wminus);
    var exact = options.exact === 'always' || (options.exact !== 'never' && !rk.hasTies && n <= 25);
    var p, method;
    if (exact) {
      p = wilcoxonExactP(n, Wplus);
      method = 'exact';
    } else {
      var tie = 0;
      for (var t = 0; t < rk.ties.length; t++) tie += Math.pow(rk.ties[t].count, 3) - rk.ties[t].count;
      var m = n * (n + 1) / 4;
      var varW = n * (n + 1) * (2 * n + 1) / 24 - tie / 48;
      if (!(varW > 0)) {
        p = 1; method = 'asymptotic-tie-corrected';
      } else {
        // scipy's wilcoxon asymptotic default is correction=False; keep the
        // same convention and report the approximation in `method`.
        var z = Math.abs(Wplus - m) / Math.sqrt(varW);
        p = Math.max(0, Math.min(1, 2 * (1 - normalCdf(z))));
        method = rk.hasTies ? 'asymptotic-tie-corrected' : 'asymptotic';
      }
    }
    return {
      W: W, Wplus: Wplus, Wminus: Wminus, p: p, method: method, n: n, zeros: zeros,
      effect: (Wplus - Wminus) / (Wplus + Wminus), effectName: 'matched-pairs rank-biserial r'
    };
  }

  function kruskalWallis(groups) {
    var gs = (groups || []).map(finite).filter(function (g) { return g.length > 0; });
    if (gs.length < 2) {
      return { H: null, df: null, p: null, method: 'insufficient', effect: null, effectName: 'epsilon-squared', n: 0, groups: gs.map(function (g) { return g.length; }), note: '至少需要两个非空组' };
    }
    var all = [];
    gs.forEach(function (g) { all = all.concat(g); });
    var N = all.length, rk = rank(all), offset = 0, sumSq = 0;
    gs.forEach(function (g) {
      var R = 0;
      for (var i = 0; i < g.length; i++) R += rk.ranks[offset + i];
      offset += g.length;
      sumSq += R * R / g.length;
    });
    var H = 12 / (N * (N + 1)) * sumSq - 3 * (N + 1);
    var tie = 0;
    for (var t = 0; t < rk.ties.length; t++) tie += Math.pow(rk.ties[t].count, 3) - rk.ties[t].count;
    var corr = 1 - tie / (N * N * N - N);
    if (corr > 0) H /= corr;
    if (!(H > 0)) H = 0;
    var df = gs.length - 1;
    var p = chi2Sf(H, df);
    var eps = N > 1 ? H * (N + 1) / (N * N - 1) : null;
    return { H: H, df: df, p: p, method: 'chi-square', effect: eps, effectName: 'epsilon-squared', n: N, groups: gs.map(function (g) { return g.length; }) };
  }

  function welchTTest(x, y) {
    var a = finite(x), b = finite(y);
    if (a.length < 2 || b.length < 2) {
      return { t: null, df: null, p: null, method: 'insufficient', effect: null, effectName: "Cohen's d", n1: a.length, n2: b.length, note: '每组至少需要 2 个有限值' };
    }
    var n1 = a.length, n2 = b.length, m1 = mean(a), m2 = mean(b), v1 = variance(a), v2 = variance(b);
    var se2 = v1 / n1 + v2 / n2;
    if (!(se2 > 0)) {
      return { t: null, df: null, p: null, method: 'zero-variance', effect: null, effectName: "Cohen's d", n1: n1, n2: n2, note: '方差为 0，无法检验' };
    }
    var t = (m1 - m2) / Math.sqrt(se2);
    var df = se2 * se2 / (Math.pow(v1 / n1, 2) / (n1 - 1) + Math.pow(v2 / n2, 2) / (n2 - 1));
    var p = tTwoSidedP(t, df);
    var sp = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
    var d = sp > 0 ? (m1 - m2) / sp : null;
    return { t: t, df: df, p: p, method: 't', effect: d, effectName: "Cohen's d", n1: n1, n2: n2, mean1: m1, mean2: m2 };
  }

  function pairedTTest(x, y) {
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) {
      return { t: null, df: null, p: null, method: 'invalid', effect: null, effectName: "Cohen's dz", n: 0, note: '配对数组长度必须一致' };
    }
    var d = [];
    for (var i = 0; i < x.length; i++) if (isNum(x[i]) && isNum(y[i])) d.push(x[i] - y[i]);
    var n = d.length;
    if (n < 2) {
      return { t: null, df: null, p: null, method: 'insufficient', effect: null, effectName: "Cohen's dz", n: n, note: '至少需要 2 对有限值' };
    }
    var m = mean(d), sd = Math.sqrt(variance(d));
    if (!(sd > 0)) {
      return { t: null, df: null, p: null, method: 'zero-variance', effect: null, effectName: "Cohen's dz", n: n, note: '差值方差为 0，无法检验' };
    }
    var t = m / (sd / Math.sqrt(n));
    return { t: t, df: n - 1, p: tTwoSidedP(t, n - 1), method: 't', effect: m / sd, effectName: "Cohen's dz", n: n };
  }

  function bh(pValues) {
    var values = pValues || [], idx = [];
    values.forEach(function (p, i) { if (isNum(p)) idx.push(i); });
    idx.sort(function (a, b) { return values[a] - values[b]; });
    var m = idx.length, out = values.map(function () { return null; }), prev = 1;
    for (var k = m - 1; k >= 0; k--) {
      var i = idx[k];
      var val = Math.min(prev, values[i] * m / (k + 1));
      out[i] = Math.max(0, Math.min(1, val));
      prev = out[i];
    }
    return out;
  }

  function formatP(p) {
    if (!isNum(p)) return '—';
    if (p < 0.001) return '<0.001';
    if (p > 0.999) return '1.00';
    return String(Number(p.toPrecision(3)));
  }

  function formatValue(value, metric) {
    if (!isNum(value)) return '—';
    var kind = (METRICS[metric] || {}).kind;
    // Events are integers, but descriptive statistics and tick positions
    // can be fractional. Preserve original counts, including large ones.
    if (kind === 'count') return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(7)));
    if (kind === 'percent') return value.toFixed(2) + '%';
    if (Math.abs(value) >= 1000) return value.toFixed(0);
    return String(Number(value.toPrecision(4)));
  }

  function testRow(kind, g1, g2, test, res, n1, n2, groups) {
    var stat = res.H !== undefined ? res.H : (res.U !== undefined ? res.U : (res.W !== undefined ? res.W : res.t));
    var statName = res.H !== undefined ? 'H' : (res.U !== undefined ? 'U' : (res.W !== undefined ? 'W' : 't'));
    return {
      kind: kind, group1: g1, group2: g2, test: test, testLabel: TEST_LABELS[test] || test,
      statistic: isNum(stat) ? stat : null, statisticName: statName,
      df: isNum(res.df) ? res.df : null, p: isNum(res.p) ? res.p : null,
      pAdj: null, effect: isNum(res.effect) ? res.effect : null,
      effectName: res.effectName || '', n1: isNum(res.n1) ? res.n1 : (n1 == null ? null : n1),
      n2: isNum(res.n2) ? res.n2 : (n2 == null ? null : n2),
      nPairs: test === 'wilcoxon' || test === 'paired-t' ? (res.n == null ? null : res.n) : null,
      method: res.method || '', note: res.note || '', groups: groups || null
    };
  }

  // Explicit choices must agree with the study design at the time of calculation.
  // Keep the original choice when a design is edited. Do not silently substitute.
  function testChoices(count, paired) {
    if (count === 2) return paired ? ['wilcoxon', 'paired-t'] : ['mannwhitney', 'welch'];
    return count > 2 && !paired ? ['kruskal'] : [];
  }

  function validColor(value, fallback) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  }

  function model(rows, options) {
    options = options || {};
    var o = {
      metric: 'percent_parent', gate: 'root', channel: null, channelLabel: null,
      gateLabel: null, paired: false, test: 'auto', minN: 3,
      center: 'median', error: 'iqr', scope: 'condition', scopeLabel: null
    };
    for (var key in options) if (Object.prototype.hasOwnProperty.call(options, key)) o[key] = options[key];
    var sampleScope = o.scope === 'sample';
    var warnings = [];
    var items = (rows || []).map(function (r, i) {
      var condition = String(r.condition || r.groupName || '').trim() || String(r.groupName || '') || '未命名';
      return Object.assign({}, r, {
        _index: i, condition: condition, pair: String(r.pair || '').trim(),
        groupLabel: String(r.groupLabel || '').trim(),
        exclude: !!r.exclude, value: isNum(r.value) ? r.value : null,
        deduped: !!r.deduped, conflict: !!r.conflict
      });
    });

    // One physical source is one biological unit. Copies inside the same
    // condition collapse to one row; a source placed in two conditions is a
    // design conflict, not two independent observations.
    var bySource = new Map();
    items.forEach(function (r) {
      var key = r.sourceKey || r.sourceId || r.entryId || ('row-' + r._index);
      if (!bySource.has(key)) bySource.set(key, []);
      bySource.get(key).push(r);
    });
    bySource.forEach(function (group) {
      if (group.length < 2) return;
      if (sampleScope) {
        var keepSample = group.find(function (r) { return !r.exclude; }) || group[0];
        group.forEach(function (r) {
          if (r !== keepSample) {
            r.deduped = true; r.excluded = true; r.exclude = true;
            r.note = '同源副本，已去重';
          }
        });
        warnings.push((keepSample.sampleName || keepSample.sourceId || '同源样本') + '：同源副本已去重（' + (group.length - 1) + ' 条）');
        return;
      }
      var conditions = Array.from(new Set(group.map(function (r) { return r.condition; })));
      if (conditions.length > 1) {
        group.forEach(function (r) {
          r.conflict = true; r.excluded = true; r.exclude = true;
          r.note = '同一来源出现在多个条件，已排除';
        });
        warnings.push((group[0].sampleName || group[0].sourceId || '同源样本') + '：同一来源出现在多个条件，已排除');
      } else {
        var keep = group.find(function (r) { return !r.exclude; }) || group[0];
        group.forEach(function (r) {
          if (r !== keep) {
            r.deduped = true; r.excluded = true; r.exclude = true;
            r.note = '同源副本，已去重';
          }
        });
        if (group.length > 1) warnings.push((keep.sampleName || keep.sourceId || '同源样本') + '：同源副本已去重（' + (group.length - 1) + ' 条）');
      }
    });

    // Establish categories BEFORE excluding non-finite values. Missing observations
    // are never zero, and missing values cannot change the axis order of a metric.
    var groupedSampleScope = false;
    var groups = new Map();
    items.forEach(function (r) {
      if (r.exclude || r.conflict) return;
      if (sampleScope && r.groupLabel) groupedSampleScope = true;
      var name = sampleScope ? (r.groupLabel || r.sampleName || r.entryId || ('样本 ' + (r._index + 1))) : r.condition;
      var key = sampleScope ? (r.groupLabel ? 'g:' + r.groupLabel : 's:' + (r.entryId || r.sourceId || r._index)) : 'c:' + name;
      if (!groups.has(key)) groups.set(key, { key: key, name: name, values: [] });
      if (isNum(r.value)) groups.get(key).values.push(r);
    });
    var styles = new Map();
    if (Array.isArray(o.categoryStyles)) o.categoryStyles.forEach(function (style, i) {
      if (style && typeof style.key === 'string') styles.set(style.key, { order: i, color: style.color });
    });
    var conditions = Array.from(groups.values());
    conditions.forEach(function (c, index) {
      var style = styles.get(c.key);
      c.order = style ? style.order : styles.size + index;
      c.color = validColor(style && style.color, PALETTE[index % PALETTE.length]);
      c.n = c.values.length;
      c.stats = describe(c.values.map(function (r) { return r.value; }));
    });
    conditions.sort(function (a, b) { return a.order - b.order; });

    var excluded = items.filter(function (r) { return r.exclude || r.conflict; });
    var missing = items.filter(function (r) { return !r.exclude && !r.conflict && !isNum(r.value); });
    if (excluded.length) warnings.push(excluded.length + ' 条记录被排除（同源副本/跨条件冲突/手动排除）');
    if (missing.length) warnings.push(missing.length + ' 条记录没有有限值（空群体或通道缺失）');

    var included = items.filter(function (r) { return !r.exclude && !r.conflict && isNum(r.value); });
    var signatures = Array.from(new Set(included.map(function (r) { return r.gateSignature; }).filter(Boolean)));
    if (signatures.length > 1) warnings.push('所选群体的门定义在不同样本/分组间不一致，比例不可直接比较');
    var spaces = Array.from(new Set(included.map(function (r) { return r.space; }).filter(Boolean)));
    if (spaces.length > 1) warnings.push('强度空间不一致（' + spaces.join(' / ') + '），请先统一补偿设置');
    var sampled = included.filter(function (r) { return r.sampled; });
    if (sampled.length) warnings.push(sampled.length + ' 个样本使用内嵌抽样事件；比例/强度为抽样估计');
    if (o.metric === 'count') warnings.push('事件数受采集总量影响，通常应比较比例而不是事件数');

    var tests = [], omnibus = null;
    var available = sampleScope ? [] : testChoices(conditions.length, !!o.paired);
    var incompatible = !sampleScope && o.test !== 'auto' && !available.includes(o.test);
    var selectedTest = sampleScope ? null : o.test === 'auto' ? available[0] : o.test;
    if (incompatible) {
      warnings.push('所选检验「' + (TEST_LABELS[o.test] || o.test) + '」与当前条件数或配对设置不匹配，未做检验。请重新选择。');
    } else if (!sampleScope) {
    var eligible = conditions.filter(function (c) { return c.n >= o.minN; });
    if (o.paired) {
      if (conditions.length !== 2) {
        warnings.push('配对比较目前只支持两个条件');
      } else if (eligible.length < 2) {
        warnings.push('至少一个条件的样本数不足 ' + o.minN + '，未做检验');
      } else {
        var pairMap = new Map();
        conditions.forEach(function (c) {
          c.values.forEach(function (r) {
            if (!r.pair) return;
            if (!pairMap.has(r.pair)) pairMap.set(r.pair, Object.create(null));
            var slot = pairMap.get(r.pair);
            if (slot[c.name] !== undefined) slot[c.name] = null; else slot[c.name] = r;
          });
        });
        var pairs = [], dropped = [];
        pairMap.forEach(function (slot, key) {
          var a = slot[conditions[0].name], b = slot[conditions[1].name];
          if (a && b) pairs.push([a.value, b.value]); else dropped.push(key);
        });
        if (dropped.length) warnings.push('配对不完整已剔除：' + dropped.join(', '));
        if (pairs.length < o.minN) {
          warnings.push('完整配对数 ' + pairs.length + ' < ' + o.minN + '，未做检验');
        } else {
          var x = pairs.map(function (p) { return p[0]; });
          var y = pairs.map(function (p) { return p[1]; });
          var pairedTest = selectedTest;
          var pairedRes = pairedTest === 'paired-t' ? pairedTTest(x, y) : wilcoxonSignedRank(x, y);
          tests.push(testRow('pairwise', conditions[0].name, conditions[1].name, pairedTest, pairedRes, null, null));
        }
      }
    } else if (conditions.length === 2) {
      if (eligible.length < 2) {
        warnings.push('至少一个条件的样本数不足 ' + o.minN + '，未做检验');
      } else {
        var twoTest = selectedTest;
        var aVals = conditions[0].values.map(function (r) { return r.value; });
        var bVals = conditions[1].values.map(function (r) { return r.value; });
        var twoRes = twoTest === 'welch' ? welchTTest(aVals, bVals) : mannWhitneyU(aVals, bVals);
        tests.push(testRow('pairwise', conditions[0].name, conditions[1].name, twoTest, twoRes, conditions[0].n, conditions[1].n));
      }
    } else if (conditions.length > 2) {
      if (eligible.length < conditions.length) warnings.push('部分条件样本数不足 ' + o.minN + '，未纳入总体检验');
      if (eligible.length >= 2) {
        var kw = kruskalWallis(eligible.map(function (c) { return c.values.map(function (r) { return r.value; }); }));
        omnibus = testRow('omnibus', null, null, 'kruskal', kw, null, null, eligible.map(function (c) { return c.name; }));
        var pairwise = [];
        for (var i = 0; i < eligible.length; i++) {
          for (var j = i + 1; j < eligible.length; j++) {
            var ca = eligible[i], cb = eligible[j];
            var res = mannWhitneyU(ca.values.map(function (r) { return r.value; }), cb.values.map(function (r) { return r.value; }));
            pairwise.push(testRow('pairwise', ca.name, cb.name, 'mannwhitney', res, ca.n, cb.n));
          }
        }
        var adj = bh(pairwise.map(function (t) { return t.p; }));
        pairwise.forEach(function (t, idx) { t.pAdj = adj[idx]; });
        tests = pairwise;
      }
    } else {
      warnings.push('至少需要两个条件才能比较');
    }
    }

    if (tests.length > 1 && tests.some(function (t) { return !isNum(t.pAdj); })) {
      var adjust = bh(tests.map(function (t) { return t.p; }));
      tests.forEach(function (t, idx) { if (!isNum(t.pAdj)) t.pAdj = adjust[idx]; });
    }
    tests.forEach(function (t) { if (tests.length === 1 && !isNum(t.pAdj)) t.pAdj = t.p; });

    return {
      metric: o.metric, metricLabel: (METRICS[o.metric] || {}).label || o.metric,
      metricKind: (METRICS[o.metric] || {}).kind || 'intensity',
      gate: o.gate, gateLabel: o.gateLabel || o.gate,
      channel: o.channel,
      channelLabel: o.channelLabel === undefined || o.channelLabel === null ? null : o.channelLabel,
      center: o.center, error: o.error, chart: o.chart || 'bar',
      scope: sampleScope ? 'sample' : 'condition',
      scopeLabel: o.scopeLabel || null,
      grouped: groupedSampleScope,
      paired: !!o.paired && !sampleScope, test: o.test, pairLines: o.pairLines !== false,
      testChoices: available, incompatible: incompatible, resolvedTest: incompatible ? null : selectedTest || null,
      minN: o.minN, conditions: conditions, tests: tests, omnibus: omnibus,
      warnings: warnings, rows: items, included: included.length,
      excluded: excluded.length, missing: missing.length,
      sampled: sampled.length, spaces: spaces, signatures: signatures
    };
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function niceStep(span, count) {
    var raw = span / Math.max(1, count);
    var pow = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    var n = raw / pow;
    var step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return step * pow;
  }

  function niceTicks(lo, hi, count) {
    if (!isNum(lo) || !isNum(hi)) return [0, 1];
    if (hi === lo) { hi = lo + 1; }
    var step = niceStep(hi - lo, count || 5);
    var start = Math.floor(lo / step) * step;
    var end = Math.ceil(hi / step) * step;
    var ticks = [];
    for (var v = start; v <= end + step * 0.5; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    return ticks;
  }

  function boxPlot(parts, c, x, band, y, panel) {
    var s = c.stats, vals = c.values.map(function (r) { return r.value; }).filter(isNum);
    if (!s || s.n < 1 || !vals.length || !isNum(s.median)) return;
    if (s.n < 2 || !isNum(s.q1) || !isNum(s.q3)) {
      parts.push('<line x1="' + (x - 12).toFixed(2) + '" y1="' + y(s.median).toFixed(2) + '" x2="' + (x + 12).toFixed(2) + '" y2="' + y(s.median).toFixed(2) + '" stroke="' + c.color + '" stroke-width="2"/>');
      return;
    }
    var iqr = isNum(s.iqr) ? s.iqr : s.q3 - s.q1;
    var lowFence = s.q1 - 1.5 * iqr, highFence = s.q3 + 1.5 * iqr;
    var inside = vals.filter(function (v) { return v >= lowFence && v <= highFence; });
    var low = inside.length ? Math.min.apply(null, inside) : s.q1;
    var high = inside.length ? Math.max.apply(null, inside) : s.q3;
    var w = Math.min(band * 0.44, 48), x1 = x - w / 2, x2 = x + w / 2;
    var q1y = y(s.q1), q3y = y(s.q3), top = Math.min(q1y, q3y), height = Math.abs(q1y - q3y);
    parts.push('<line x1="' + x + '" y1="' + y(low).toFixed(2) + '" x2="' + x + '" y2="' + y(s.q1).toFixed(2) + '" stroke="' + c.color + '" stroke-width="1.2"/>');
    parts.push('<line x1="' + (x - 7).toFixed(2) + '" y1="' + y(low).toFixed(2) + '" x2="' + (x + 7).toFixed(2) + '" y2="' + y(low).toFixed(2) + '" stroke="' + c.color + '" stroke-width="1.2"/>');
    parts.push('<line x1="' + x + '" y1="' + y(s.q3).toFixed(2) + '" x2="' + x + '" y2="' + y(high).toFixed(2) + '" stroke="' + c.color + '" stroke-width="1.2"/>');
    parts.push('<line x1="' + (x - 7).toFixed(2) + '" y1="' + y(high).toFixed(2) + '" x2="' + (x + 7).toFixed(2) + '" y2="' + y(high).toFixed(2) + '" stroke="' + c.color + '" stroke-width="1.2"/>');
    parts.push('<rect x="' + x1.toFixed(2) + '" y="' + top.toFixed(2) + '" width="' + w.toFixed(2) + '" height="' + height.toFixed(2) + '" rx="2" fill="' + c.color + '" fill-opacity=".2" stroke="' + c.color + '" stroke-width="1.4"/>');
    parts.push('<line x1="' + x1.toFixed(2) + '" y1="' + y(s.median).toFixed(2) + '" x2="' + x2.toFixed(2) + '" y2="' + y(s.median).toFixed(2) + '" stroke="' + c.color + '" stroke-width="2.2"/>');
  }

  function violinPlot(parts, c, x, band, y, panel, allValues) {
    var vals = c.values.map(function (r) { return r.value; }).filter(isNum).sort(function (a, b) { return a - b; });
    if (!vals.length || !c.stats || !isNum(c.stats.median)) return;
    var n = vals.length, lo = vals[0], hi = vals[vals.length - 1];
    var spread = hi - lo;
    var sd = isNum(c.stats.sd) ? c.stats.sd : 0, iqr = isNum(c.stats.iqr) ? c.stats.iqr : 0;
    var candidates = [sd > 0 ? sd : Infinity, iqr > 0 ? iqr / 1.34 : Infinity].filter(function (v) { return Number.isFinite(v) && v > 0; });
    var h = candidates.length ? Math.min.apply(null, candidates) * 0.9 * Math.pow(Math.max(1, n), -0.2) : 0;
    if (!(h > 0)) {
      var allSpread = Math.max.apply(null, allValues) - Math.min.apply(null, allValues);
      h = (spread || allSpread || 1) / 8;
    }
    var a = lo - 2 * h, b = hi + 2 * h, steps = 48, grid = [], maxD = 0;
    for (var i = 0; i <= steps; i++) {
      var v = a + (b - a) * i / steps, density = 0;
      for (var j = 0; j < n; j++) {
        var z = (v - vals[j]) / h;
        density += Math.exp(-0.5 * z * z);
      }
      density /= n * h * Math.sqrt(2 * Math.PI);
      if (density > maxD) maxD = density;
      grid.push([v, density]);
    }
    if (!(maxD > 0)) return;
    var width = Math.min(band * 0.34, 44), path = [];
    path.push('M' + x + ' ' + y(grid[0][0]).toFixed(2));
    for (i = 0; i < grid.length; i++) path.push('L' + (x + width * grid[i][1] / maxD).toFixed(2) + ' ' + y(grid[i][0]).toFixed(2));
    for (i = grid.length - 1; i >= 0; i--) path.push('L' + (x - width * grid[i][1] / maxD).toFixed(2) + ' ' + y(grid[i][0]).toFixed(2));
    path.push('Z');
    parts.push('<path d="' + path.join('') + '" fill="' + c.color + '" fill-opacity=".2" stroke="' + c.color + '" stroke-width="1.2"/>');
    parts.push('<line x1="' + (x - width * 0.35).toFixed(2) + '" y1="' + y(c.stats.median).toFixed(2) + '" x2="' + (x + width * 0.35).toFixed(2) + '" y2="' + y(c.stats.median).toFixed(2) + '" stroke="' + c.color + '" stroke-width="2"/>');
  }

  function errorRange(c, center, error) {
    var s = c.stats;
    if (!s || s.n < 2) return null;
    var mid = center === 'mean' ? s.mean : s.median;
    if (!isNum(mid)) return null;
    if (error === 'sd' && isNum(s.sd)) return { low: mid - s.sd, high: mid + s.sd };
    if (error === 'sem' && isNum(s.sem)) return { low: mid - s.sem, high: mid + s.sem };
    if (isNum(s.q1) && isNum(s.q3)) return { low: s.q1, high: s.q3 };
    return null;
  }

  // Distinct entries may have identical display names, and different long
  // names may shorten to the same prefix. Label only colliding sets with
  // their column number; the original names remain unchanged in the model.
  function categoryLabels(categories, band) {
    var limit = Math.max(3, Math.min(16, Math.floor((band - 5) / 10)));
    var names = categories.map(function (c) { return String(c.name); });
    var shortened = names.map(function (name) { return shorten(name, Math.min(limit, 11)); });
    var seen = new Set(), collisions = new Set();
    shortened.forEach(function (label) {
      if (seen.has(label)) collisions.add(label);
      seen.add(label);
    });
    function makeLabels(numberAll) {
      return names.map(function (name, i) {
        var prefix = numberAll || collisions.has(shortened[i]) ? (i + 1) + '·' : '';
        return { axis: shorten(prefix + name, limit), legend: shorten(prefix + name, 11), full: prefix + name };
      });
    }
    var labels = makeLabels(false);
    // A literal name could itself start with an ordinal.
    if (new Set(labels.map(function (c) { return c.axis; })).size !== labels.length ||
        new Set(labels.map(function (c) { return c.legend; })).size !== labels.length) labels = makeLabels(true);
    return labels;
  }

  function point(parts, r, x, y, color, panel, radius) {
    var row = Number.isSafeInteger(r._index) ? ' data-stat-row="' + r._index + '"' : '';
    parts.push('<circle cx="' + x.toFixed(2) + '" cy="' + y.toFixed(2) + '" r="' + radius +
      '" fill="' + color + '" fill-opacity=".9" stroke="' + panel + '" stroke-width="1"' + row + '/>');
  }

  // A pair must identify exactly one observation on each side. Use the same
  // x function (including jitter) for both the connectors and the markers.
  function pairLines(parts, model, pointX, y, color) {
    if (!model.paired || model.pairLines === false || model.conditions.length !== 2) return;
    var pairs = new Map();
    model.conditions.forEach(function(c, ci) {
      c.values.forEach(function (r, j) {
        if (!r.pair || !isNum(r.value)) return;
        if (!pairs.has(r.pair)) pairs.set(r.pair, [[], []]);
        pairs.get(r.pair)[ci].push([pointX(c, ci, j), y(r.value)]);
      });
    });
    pairs.forEach(function (pair) {
      if (pair[0].length !== 1 || pair[1].length !== 1) return;
      var a = pair[0][0], b = pair[1][0];
      parts.push('<line data-pair-line="true" x1="' + a[0].toFixed(2) + '" y1="' + a[1].toFixed(2) +
        '" x2="' + b[0].toFixed(2) + '" y2="' + b[1].toFixed(2) + '" stroke="' + color + '" stroke-width="1.2" stroke-opacity=".52"/>');
    });
  }

  function svg(model, options) {
    options = options || {};
    var width = options.width || 760, height = options.height || 380;
    var dark = !!options.dark;
    var ink = dark ? '#e8eff4' : '#20333f';
    var muted = dark ? '#a9bac6' : '#5b6f7d';
    var grid = dark ? '#354654' : '#d6dfe6';
    var panel = dark ? '#1e2933' : '#ffffff';
    var accent = dark ? '#63c6ed' : '#0074a6';
    var font = "'Segoe UI','Microsoft YaHei',Arial,sans-serif";
    var m = { left: 64, right: 24, top: 84, bottom: 64 };
    var plotW = width - m.left - m.right, plotH = height - m.top - m.bottom;
    if (plotW < 80 || plotH < 60) return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '"><text x="12" y="24" font-family="' + font + '" font-size="13" fill="' + ink + '">图表区域过小</text></svg>';

    var conditions = (model && model.conditions) || [];
    var labels = categoryLabels(conditions, plotW / Math.max(1, conditions.length));
    var allValues = [];
    conditions.forEach(function (c) { c.values.forEach(function (r) { if (isNum(r.value)) allValues.push(r.value); }); });
    var title = (model && model.metricLabel ? model.metricLabel : '统计') + ' · ' + (model && model.gateLabel ? model.gateLabel : '') + (model && model.channelLabel ? ' · ' + model.channelLabel : '');
    var chartKind = model && (model.chart === 'box' || model.chart === 'violin' || model.chart === 'dot') ? model.chart : 'bar';
    var chartLabel = chartKind === 'box' ? '箱线图' : chartKind === 'violin' ? '小提琴图' : chartKind === 'dot' ? '点图' : '柱+点';
    var desc = (model && model.scope === 'sample' ? '当前组样本的统计图。' : '按条件汇总的统计图。') + conditions.map(function (c, i) { return labels[i].full + ' n=' + c.n; }).join('；') + '。' + (chartKind === 'box' ? '箱体为 Q1–Q3，须为 1.5×IQR，点表示有效样本值。' : chartKind === 'violin' ? '小提琴为核密度估计，点表示有效样本值。' : '点表示有效样本值，误差条为 ' + (model && model.error === 'sd' ? 'SD' : model && model.error === 'sem' ? 'SEM' : 'IQR') + '。');
    if (!allValues.length) {
      return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="没有可绘制的数据"><title>' + esc(title) + '</title><desc>没有可绘制的数据</desc><rect width="' + width + '" height="' + height + '" fill="' + panel + '"/><text x="' + (width / 2) + '" y="' + (height / 2) + '" text-anchor="middle" font-family="' + font + '" font-size="14" fill="' + muted + '">没有可绘制的数据</text></svg>';
    }

    var lows = [Math.min.apply(null, allValues)], highs = [Math.max.apply(null, allValues)];
    conditions.forEach(function (c) {
      var er = errorRange(c, model.center, model.error);
      if (er) { lows.push(er.low); highs.push(er.high); }
    });
    var lo = Math.min.apply(null, lows), hi = Math.max.apply(null, highs);
    if (model.metricKind === 'percent') {
      // Percentages use a fixed 0-100 frame unless the data actually leaves it.
      lo = Math.min(0, lo); hi = Math.max(100, hi);
    } else if (model.metricKind === 'count') {
      lo = Math.min(0, lo);
      if (hi === lo) hi = lo + 1;
      hi += (hi - lo) * 0.08;
    } else {
      // Never show a negative axis for all-positive data, whatever the chart
      // type. If the data actually contains negatives, keep the observed range
      // and let a bar start at zero only when zero is inside the frame.
      if (hi === lo) hi = lo + 1;
      var pad = (hi - lo) * 0.08;
      lo = Math.min.apply(null, allValues) >= 0 ? 0 : lo - pad;
      hi += pad;
    }
    var ticks = niceTicks(lo, hi, 5);
    var yMin = Math.min(lo, ticks[0]), yMax = Math.max(hi, ticks[ticks.length - 1]);
    var y = function (v) { return m.top + plotH * (1 - (v - yMin) / (yMax - yMin || 1)); };
    var n = conditions.length;
    var band = plotW / Math.max(1, n);
    var cx = function (i) { return m.left + band * (i + 0.5); };
    var base = yMin <= 0 && yMax >= 0 ? 0 : yMin;
    var barW = Math.min(band * 0.54, 74);
    var parts = [];
    parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" role="img" data-stat-chart="' + chartKind + '" aria-label="' + esc(title) + '"><title>' + esc(title) + '</title><desc>' + esc(desc) + '</desc>');
    parts.push('<rect width="' + width + '" height="' + height + '" fill="' + panel + '"/>');
    parts.push('<text x="' + m.left + '" y="24" font-family="' + font + '" font-size="15" font-weight="600" fill="' + ink + '">' + esc(title) + '</text>');
    var detail = chartKind === 'box' || chartKind === 'violin' ? chartLabel : (model.center === 'mean' ? '均值' : '中位数') + ' · 误差条 ' + (model.error === 'sd' ? 'SD' : model.error === 'sem' ? 'SEM' : 'IQR');
    var scopeText = model.scope === 'sample' ? '当前组样本' + (model.scopeLabel ? ' · ' + model.scopeLabel : '') + (model.grouped ? ' · 按分组' : '') : (model.paired ? '配对' : '非配对');
    parts.push('<text x="' + m.left + '" y="44" font-family="' + font + '" font-size="11" fill="' + muted + '">' + esc(scopeText + ' · ' + detail + ' · n=' + conditions.reduce(function (a, c) { return a + c.n; }, 0)) + '</text>');

    // Category labels already appear on the axis. Keep a short secondary
    // legend only when every item fits on its own row of the legend grid.
    var columns = Math.max(1, Math.floor(plotW / 180));
    if (conditions.length <= columns) conditions.forEach(function (c, i) {
      var x = m.left + i * (plotW / columns), yy = 64;
      parts.push('<rect x="' + x + '" y="' + (yy - 9) + '" width="10" height="10" rx="2" fill="' + c.color + '"/>');
      parts.push('<text x="' + (x + 15) + '" y="' + yy + '" font-family="' + font + '" font-size="11" fill="' + muted + '">' + esc(labels[i].legend + ' (n=' + c.n + ')') + '</text>');
    });

    ticks.forEach(function (t) {
      var yy = y(t);
      parts.push('<line x1="' + m.left + '" y1="' + yy.toFixed(2) + '" x2="' + (width - m.right) + '" y2="' + yy.toFixed(2) + '" stroke="' + grid + '" stroke-width="1"/>');
      parts.push('<text x="' + (m.left - 8) + '" y="' + (yy + 3.5).toFixed(2) + '" text-anchor="end" font-family="' + font + '" font-size="10.5" fill="' + muted + '">' + esc(formatValue(t, model.metric)) + '</text>');
    });
    parts.push('<line x1="' + m.left + '" y1="' + m.top + '" x2="' + m.left + '" y2="' + (m.top + plotH) + '" stroke="' + grid + '" stroke-width="1"/>');
    parts.push('<line x1="' + m.left + '" y1="' + (m.top + plotH) + '" x2="' + (width - m.right) + '" y2="' + (m.top + plotH) + '" stroke="' + muted + '" stroke-width="1"/>');

    pairLines(parts, model, function (c, i, j) { return cx(i) + jitter(j, c.values.length, band); }, y, muted);

    conditions.forEach(function (c, i) {
      var x = cx(i), mid = model.center === 'mean' ? c.stats.mean : c.stats.median;
      var er = chartKind === 'bar' || chartKind === 'dot' ? errorRange(c, model.center, model.error) : null;
      if (chartKind === 'bar' && isNum(mid)) {
        var top = y(mid), bot = y(base);
        parts.push('<rect x="' + (x - barW / 2).toFixed(2) + '" y="' + Math.min(top, bot).toFixed(2) + '" width="' + barW.toFixed(2) + '" height="' + Math.abs(bot - top).toFixed(2) + '" rx="3" fill="' + c.color + '" fill-opacity=".18" stroke="' + c.color + '" stroke-width="1.2"/>');
      } else if (chartKind === 'box') {
        boxPlot(parts, c, x, band, y, panel);
      } else if (chartKind === 'violin') {
        violinPlot(parts, c, x, band, y, panel, allValues);
      }
      if (er) {
        var lowY = y(er.low), highY = y(er.high);
        parts.push('<line x1="' + x.toFixed(2) + '" y1="' + lowY.toFixed(2) + '" x2="' + x.toFixed(2) + '" y2="' + highY.toFixed(2) + '" stroke="' + c.color + '" stroke-width="1.4"/>');
        parts.push('<line x1="' + (x - 6).toFixed(2) + '" y1="' + lowY.toFixed(2) + '" x2="' + (x + 6).toFixed(2) + '" y2="' + lowY.toFixed(2) + '" stroke="' + c.color + '" stroke-width="1.4"/>');
        parts.push('<line x1="' + (x - 6).toFixed(2) + '" y1="' + highY.toFixed(2) + '" x2="' + (x + 6).toFixed(2) + '" y2="' + highY.toFixed(2) + '" stroke="' + c.color + '" stroke-width="1.4"/>');
      }
      c.values.forEach(function (r, j) {
        if (!isNum(r.value)) return;
        var jx = x + jitter(j, c.values.length, band);
        point(parts, r, jx, y(r.value), c.color, panel, 3.5);
      });
      parts.push('<text x="' + x.toFixed(2) + '" y="' + (m.top + plotH + 20) + '" text-anchor="middle" font-family="' + font + '" font-size="11" fill="' + ink + '">' + esc(labels[i].axis) + '</text>');
      parts.push('<text x="' + x.toFixed(2) + '" y="' + (m.top + plotH + 34) + '" text-anchor="middle" font-family="' + font + '" font-size="9.5" fill="' + muted + '">n=' + c.n + '</text>');
    });

    // one bracket for exactly two conditions
    if (conditions.length === 2 && model.tests && model.tests.length === 1 && isNum(model.tests[0].p)) {
      var t = model.tests[0];
      var hiVal = Math.max.apply(null, allValues);
      conditions.forEach(function (c) { var er = errorRange(c, model.center, model.error); if (er) hiVal = Math.max(hiVal, er.high); });
      var by = Math.max(m.top - 6, y(hiVal) - 18);
      var x1 = cx(0), x2 = cx(1), tick = 5;
      parts.push('<path d="M' + x1 + ' ' + (by + tick) + 'V' + by + 'H' + x2 + 'V' + (by + tick) + '" fill="none" stroke="' + (t.p < 0.05 ? accent : muted) + '" stroke-width="1.2"/>');
      var label = 'p=' + formatP(t.p) + (t.pAdj !== t.p && isNum(t.pAdj) ? ' · adj=' + formatP(t.pAdj) : '');
      parts.push('<text x="' + ((x1 + x2) / 2) + '" y="' + (by - 4) + '" text-anchor="middle" font-family="' + font + '" font-size="10.5" fill="' + (t.p < 0.05 ? accent : muted) + '">' + esc(label) + '</text>');
    }

    parts.push('<text x="' + (width / 2) + '" y="' + (height - 12) + '" text-anchor="middle" font-family="' + font + '" font-size="10.5" fill="' + muted + '">点表示有效样本值。独立重复需按实验设计确认。</text>');
    parts.push('</svg>');
    return parts.join('');
  }

  function multiSvg(models, options) {
    options = options || {};
    var width = options.width || 900, height = options.height || 440;
    var dark = !!options.dark;
    var ink = dark ? '#e8eff4' : '#20333f';
    var muted = dark ? '#a9bac6' : '#5b6f7d';
    var grid = dark ? '#354654' : '#d6dfe6';
    var panel = dark ? '#1e2933' : '#ffffff';
    var font = "'Segoe UI','Microsoft YaHei',Arial,sans-serif";
    var m = { left: 68, right: 24, top: 92, bottom: 64 };
    var plotW = width - m.left - m.right, plotH = height - m.top - m.bottom;
    var list = (models || []).filter(function (model) { return model && Array.isArray(model.conditions); });
    if (!list.some(function(m) { return m.conditions.length; })) return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" role="img" aria-label="没有可绘制的数据"><title>没有可绘制的数据</title></svg>';
    var kinds = Array.from(new Set(list.map(function (model) { return model.metricKind; })));
    var normalized = kinds.length > 1;
    var metricColors = ['#0e7cb5','#2f8b6a','#6b55a4','#a46d13','#af4265','#b95336','#008692','#9c559c','#6a7e1d','#41548a','#884920'];
    var axis = new Map(), sources = new Set();
    function axisKey(c) { return c.key || c.name; }
    list.forEach(function(model) {
      model.conditions.forEach(function(c) {
        var key = axisKey(c);
        if (!axis.has(key)) axis.set(key, {name: c.name, index: axis.size});
        c.values.forEach(function(r) {
          if (isNum(r.value)) sources.add(r.sourceKey || r.sourceId || r.entryId || r._index);
        });
      });
    });
    var legendColumns = Math.max(1, Math.floor(plotW / 180));
    m.top = 66 + Math.ceil(list.length / legendColumns) * 19;
    plotH = height - m.top - m.bottom;
    var series = list.map(function (model, index) {
      var values = [];
      model.conditions.forEach(function (c) { c.values.forEach(function (r) { if (isNum(r.value)) values.push(r.value); }); });
      var lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
      var conditions = model.conditions.map(function (c) {
        var vals = c.values.map(function (r) {
          if (!isNum(r.value)) return null;
          if (!normalized) return r.value;
          return hi === lo ? 50 : (r.value - lo) / (hi - lo) * 100;
        });
        return Object.assign({}, c, {
          color: metricColors[index % metricColors.length],
          values: c.values.map(function (r, i) { return Object.assign({}, r, { value: vals[i] }); }),
          stats: describe(vals)
        });
      });
      return Object.assign({}, model, { conditions: conditions, color: metricColors[index % metricColors.length] });
    });
    var conditions = axis.size;
    var metricCount = series.length;
    var band = plotW / Math.max(1, conditions);
    var sub = band / Math.max(1, metricCount);
    var labels = categoryLabels(Array.from(axis.values()), band);
    var cx = function (i) { return m.left + band * (i + 0.5); };
    var valuesAll = [];
    series.forEach(function (model) { model.conditions.forEach(function (c) { c.values.forEach(function (r) { if (isNum(r.value)) valuesAll.push(r.value); }); }); });
    var lo, hi;
    if (!valuesAll.length || normalized) { lo = 0; hi = 100; }
    else if (kinds[0] === 'percent') {
      // CV and robust CV are percentages without a hard upper bound.
      lo = Math.min(0, Math.min.apply(null, valuesAll));
      hi = Math.max(100, Math.max.apply(null, valuesAll));
    }
    else {
      lo = Math.min.apply(null, valuesAll); hi = Math.max.apply(null, valuesAll);
      if (hi === lo) hi = lo + 1;
      var pad = (hi - lo) * 0.08;
      lo = lo >= 0 ? 0 : lo - pad; hi += pad;
    }
    var ticks = niceTicks(lo, hi, 5);
    var yMin = Math.min(lo, ticks[0]), yMax = Math.max(hi, ticks[ticks.length - 1]);
    var y = function (v) { return m.top + plotH * (1 - (v - yMin) / (yMax - yMin || 1)); };
    var base = yMin <= 0 && yMax >= 0 ? 0 : yMin;
    var title = '多指标 · ' + (series[0].gateLabel || series[0].gate || '') + (series[0].channelLabel ? ' · ' + series[0].channelLabel : '');
    var desc = '同一坐标系比较 ' + metricCount + ' 个指标。' + (normalized ? '各指标按自身范围归一化到 0–100。' : '使用原始值。') +
      '横轴从左到右依次为 ' + labels.map(function (label) { return label.full; }).join('、') + '。';
    var parts = [];
    parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" role="img" data-stat-chart="multi" aria-label="' + esc(title) + '"><title>' + esc(title) + '</title><desc>' + esc(desc) + '</desc>');
    parts.push('<rect width="' + width + '" height="' + height + '" fill="' + panel + '"/>');
    parts.push('<text x="' + m.left + '" y="24" font-family="' + font + '" font-size="15" font-weight="600" fill="' + ink + '">' + esc(title) + '</text>');
    parts.push('<text x="' + m.left + '" y="44" font-family="' + font + '" font-size="11" fill="' + muted + '">' + esc((normalized ? '归一化值（各指标 0–100）' : kinds[0] === 'percent' ? '百分比' : '原始值') + ' · ' + metricCount + ' 个指标 · ' + sources.size + ' 个有效来源') + '</text>');
    series.forEach(function (model, index) {
      var x = m.left + (index % legendColumns) * (plotW / legendColumns), yy = 64 + Math.floor(index / legendColumns) * 19;
      var n = model.conditions.reduce(function (sum, c) { return sum + c.n; }, 0);
      parts.push('<rect x="' + x + '" y="' + (yy - 9) + '" width="10" height="10" rx="2" fill="' + model.color + '"/>');
      parts.push('<text x="' + (x + 15) + '" y="' + yy + '" font-family="' + font + '" font-size="11" fill="' + muted + '">' + esc(model.metricLabel + ' n=' + n) + '</text>');
    });
    ticks.forEach(function (t) {
      var yy = y(t);
      parts.push('<line x1="' + m.left + '" y1="' + yy.toFixed(2) + '" x2="' + (width - m.right) + '" y2="' + yy.toFixed(2) + '" stroke="' + grid + '"/>');
      var label = normalized ? String(Number(t.toPrecision(3))) : kinds[0] === 'percent' ? formatValue(t, 'percent_parent') : kinds[0] === 'count' ? formatValue(t, 'count') : String(Number(t.toPrecision(4)));
      parts.push('<text x="' + (m.left - 8) + '" y="' + (yy + 3.5).toFixed(2) + '" text-anchor="end" font-family="' + font + '" font-size="10.5" fill="' + muted + '">' + esc(label) + '</text>');
    });
    parts.push('<line x1="' + m.left + '" y1="' + m.top + '" x2="' + m.left + '" y2="' + (m.top + plotH) + '" stroke="' + grid + '"/>');
    parts.push('<line x1="' + m.left + '" y1="' + (m.top + plotH) + '" x2="' + (width - m.right) + '" y2="' + (m.top + plotH) + '" stroke="' + muted + '"/>');
    series.forEach(function (model, mi) {
      function centerX(c) { return cx(axis.get(axisKey(c)).index) + sub * (mi - (metricCount - 1) / 2); }
      function pointX(c, ci, j) { return centerX(c) + jitter(j, c.values.length, sub); }
      pairLines(parts, model, pointX, y, model.color);
      model.conditions.forEach(function (c, ci) {
        var x = centerX(c);
        var mid = options.center === 'mean' ? c.stats.mean : c.stats.median;
        var er = errorRange(c, options.center, options.error);
        if (options.chart !== 'dot' && isNum(mid)) {
          var top = y(mid), bot = y(base), w = Math.min(sub * 0.62, 48);
          parts.push('<rect x="' + (x - w / 2).toFixed(2) + '" y="' + Math.min(top, bot).toFixed(2) + '" width="' + w.toFixed(2) + '" height="' + Math.abs(bot - top).toFixed(2) + '" rx="3" fill="' + model.color + '" fill-opacity=".18" stroke="' + model.color + '" stroke-width="1.2"/>');
        }
        if (er) {
          var lowY = y(er.low), highY = y(er.high);
          parts.push('<line x1="' + x.toFixed(2) + '" y1="' + lowY.toFixed(2) + '" x2="' + x.toFixed(2) + '" y2="' + highY.toFixed(2) + '" stroke="' + model.color + '" stroke-width="1.2"/>');
          parts.push('<line x1="' + (x - 4).toFixed(2) + '" y1="' + lowY.toFixed(2) + '" x2="' + (x + 4).toFixed(2) + '" y2="' + lowY.toFixed(2) + '" stroke="' + model.color + '" stroke-width="1.2"/>');
          parts.push('<line x1="' + (x - 4).toFixed(2) + '" y1="' + highY.toFixed(2) + '" x2="' + (x + 4).toFixed(2) + '" y2="' + highY.toFixed(2) + '" stroke="' + model.color + '" stroke-width="1.2"/>');
        }
        c.values.forEach(function (r, j) {
          if (!isNum(r.value)) return;
          point(parts, r, pointX(c, ci, j), y(r.value), model.color, panel, 3.3);
        });
      });
      var indexed = new Map(model.conditions.map(function(c) { return [axisKey(c), c]; }));
      axis.forEach(function(category,key) {
        var c = indexed.get(key);
        if (c && c.n) return;
        var x = cx(category.index) + sub * (mi - (metricCount - 1) / 2);
        parts.push('<text data-missing="true" x="' + x.toFixed(2) + '" y="' + (m.top+plotH-12) + '" font-size="11" fill="' + muted + '" text-anchor="middle">' + (sub > 32 ? '缺失' : '—') + '</text>');
      });
    });
    axis.forEach(function (c) {
      var i = c.index;
      parts.push('<text x="' + cx(i).toFixed(2) + '" y="' + (m.top + plotH + 20) + '" text-anchor="middle" font-family="' + font + '" font-size="11" fill="' + ink + '">' + esc(labels[i].axis) + '</text>');
    });
    parts.push('<text x="' + (width / 2) + '" y="' + (height - 12) + '" text-anchor="middle" font-family="' + font + '" font-size="9.5" fill="' + muted + '">' + esc((normalized ? '各指标按自身范围归一化。' : '') + '点表示有效样本值。独立重复需按实验设计确认。') + '</text>');
    parts.push('</svg>');
    return parts.join('');
  }

  function jitter(index, count, band) {
    if (count <= 1) return 0;
    var span = Math.min(band * 0.46, 26);
    return (index - (count - 1) / 2) * (span / Math.max(1, count - 1));
  }

  function shorten(text, max) {
    var chars = Array.from(String(text || ''));
    return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('');
  }

  root.FacsStats = {
    version: '1.0.0',
    metrics: METRICS,
    testLabels: TEST_LABELS,
    palette: PALETTE,
    describe: describe,
    mannWhitneyU: mannWhitneyU,
    wilcoxonSignedRank: wilcoxonSignedRank,
    kruskalWallis: kruskalWallis,
    welchTTest: welchTTest,
    pairedTTest: pairedTTest,
    bh: bh,
    model: model,
    testChoices: testChoices,
    svg: svg,
    multiSvg: multiSvg,
    formatP: formatP,
    formatValue: formatValue
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
