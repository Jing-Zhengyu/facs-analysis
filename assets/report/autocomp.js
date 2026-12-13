/* Gated single-stain median-difference estimator, not AutoSpill or spectral unmixing.
 * Pure API: estimate({detectors,controls:[{primary,positive,negative,confirmations}],
 *   targets:[source metadata],settingsConfirmed,parameters?}) -> diagnostics and S.
 * Each population is {channels,rows,eventIndices,provenance}; values MUST be raw,
 * acquisition-preprocessed and uncompensated. No gating, sampling, clipping,
 * identity fill, application, state writes, network, or DOM access happens here.
 * S[source][detector]; compensated row = raw row @ inverse(S).
 * Browser: FacsAutoComp; CommonJS: require('./autocomp.js').
 */
(function (root) {
  'use strict';
  const METHOD = 'gated-median-difference-v1';
  // These are conservative engineering safeguards, not universal experimental QC.
  const DEFAULTS = Object.freeze({minEvents:100, minSeparation:3, maxCondition:1e6});
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value);
  const array = value => Array.isArray(value) || (ArrayBuffer.isView(value) && typeof value.length === 'number');
  const clone = value => Array.isArray(value) ? value.map(clone) : record(value)
    ? Object.fromEntries(Object.entries(value).filter(([,v]) => v !== undefined).map(([k,v]) => [k,clone(v)])) : value;
  function fail(message) { throw new Error(message); }
  function median(values) {
    if (!values.length) fail('中位数需要非空有限值');
    const sorted = Array.from(values).sort((a,b) => a-b), m = sorted.length >> 1;
    return sorted.length % 2 ? sorted[m] : sorted[m-1] / 2 + sorted[m] / 2;
  }
  function quantile(values, fraction) {
    const a = Array.from(values).sort((x,y) => x-y), p = (a.length-1)*fraction, i = Math.floor(p), t = p-i;
    return a[i]*(1-t) + a[Math.min(i+1,a.length-1)]*t;
  }
  function parameters(input = {}) {
    const out = {...DEFAULTS,...input};
    if (!Number.isSafeInteger(out.minEvents) || out.minEvents < 3) fail('minEvents 必须是至少 3 的整数');
    if (!Number.isFinite(out.minSeparation) || out.minSeparation <= 0) fail('minSeparation 必须是正有限数');
    if (!Number.isFinite(out.maxCondition) || out.maxCondition < 1) fail('maxCondition 必须是至少 1 的有限数');
    return {minEvents:out.minEvents,minSeparation:out.minSeparation,maxCondition:out.maxCondition};
  }
  function detectorsOf(detectors) {
    if (!Array.isArray(detectors) || !detectors.length || Array.from(detectors).some(d => typeof d !== 'string' || !d.trim()) ||
        new Set(detectors).size !== detectors.length) fail('需要非空、唯一、精确的实际 PnN detectors');
    return detectors.slice();
  }
  function population(pop, detectors, label) {
    if (!record(pop) || !Array.isArray(pop.channels) || !array(pop.rows) || !array(pop.eventIndices) || pop.rows.length !== pop.eventIndices.length) fail(label + '缺少 raw rows / channels / eventIndices');
    const p = pop.provenance;
    if (!record(p) || p.space !== 'raw' || p.preprocessed !== true || p.data_state !== 'uncompensated' ||
        typeof p.sampleId !== 'string' || !p.sampleId) fail(label + '必须明确为采集预处理后的未补偿 raw 线性数据');
    if (typeof p.gate !== 'string' || !p.gate) fail(label + '缺少所选门和来源 provenance');
    if (pop.channels.length !== detectors.length || detectors.some((d,i) => pop.channels[i] !== d)) fail(label + '通道必须与 detectors 精确同序');
    if (p.returnedEvents !== undefined && p.returnedEvents !== pop.rows.length) fail(label + 'returnedEvents 与 rows 不匹配');
    if (p.selectedEvents !== undefined && p.selectedEvents !== pop.rows.length) fail(label + '不接受未明确选择的截取群体；需要全部已选内嵌事件');
    const seen = new Set();
    for (let i=0;i<pop.rows.length;i++) {
      const row = pop.rows[i], id = pop.eventIndices[i];
      if (!array(row) || row.length !== detectors.length || !Array.from(row).every(v => typeof v === 'number' && Number.isFinite(v))) fail(label + '包含非有限值或列数不匹配；不静默丢弃事件');
      if (!Number.isSafeInteger(id) || id < 0 || seen.has(id)) fail(label + '事件索引无效或重复');
      seen.add(id);
    }
    return pop;
  }
  function inverse(matrix) {
    const n = matrix.length;
    if (!n || matrix.some(r => !Array.isArray(r) || r.length !== n || !r.every(Number.isFinite))) fail('矩阵必须是有限方阵');
    const norm = Math.max(...matrix.map(r => r.reduce((s,v) => s+Math.abs(v),0)));
    if (!Number.isFinite(norm) || norm === 0) fail('矩阵奇异或数值范围溢出');
    const a = matrix.map((r,i) => [...r,...r.map((_,j) => i===j?1:0)]);
    for (let i=0;i<n;i++) {
      let pivot=i;
      for (let j=i+1;j<n;j++) if (Math.abs(a[j][i]) > Math.abs(a[pivot][i])) pivot=j;
      if (Math.abs(a[pivot][i]) <= Number.EPSILON*norm*n) fail('矩阵奇异或数值不可逆（singular）');
      [a[i],a[pivot]]=[a[pivot],a[i]];
      const scale=a[i][i];
      for (let k=0;k<2*n;k++) a[i][k]/=scale;
      for (let j=0;j<n;j++) if (j!==i) {
        const factor=a[j][i];
        for (let k=0;k<2*n;k++) a[j][k]-=factor*a[i][k];
      }
    }
    const result=a.map(r => r.slice(n));
    if (!result.every(r => r.every(Number.isFinite))) fail('矩阵逆包含非有限值');
    return result;
  }
  function applyRows(rows, inv) {
    return rows.map(row => inv.map((_,j) => row.reduce((v,x,k) => v+x*inv[k][j],0)));
  }
  function metadata(value) {
    const p=value?.provenance || value || {}, source=p.source || {};
    return {sampleId:p.sampleId || p.sourceId || p.id, instrument:p.acquisition?.cytometer ?? p.acquisition?.instrument ?? p.instrument ?? p.machine ?? p.cytometer,
      channels:p.acquisition?.channels || p.channels || [], acquisition:p.acquisition || {}, sha256:p.sha256 ?? source.sha256,
      representation:p.representation ?? source.representation, source:clone(source)};
  }
  function compatibility(items, detectors) {
    const errors=[], unknown=[];
    const compare=(key,label) => {
      const observed=items.map(item => ({id:metadata(item).sampleId,value:key(metadata(item))}));
      const known=observed.filter(item => item.value !== undefined && item.value !== null && item.value !== '');
      if (new Set(known.map(item => JSON.stringify(item.value))).size > 1) errors.push('采集设置不兼容：'+label+' ['+known.map(v => v.id+': '+JSON.stringify(v.value)).join('；')+']');
      if (known.length !== observed.length) unknown.push(label);
    };
    compare(m=>m.instrument,'仪器标识');
    for (const d of detectors) for (const [field,alias,label] of [['pnv','voltage','电压'],['png','gain','增益'],['pne','pne','采集放大'],['pnr','range','采集量程']]) {
      compare(m=>{const c=m.channels.find(c => c.pnn===d);return c?.[field] ?? c?.[alias];},d+' '+label);
    }
    return {errors,unknown:Array.from(new Set(unknown))};
  }
  function estimate(input) {
    const detectors=detectorsOf(input?.detectors), params=parameters(input?.parameters), errors=[], warnings=[], rows=[];
    if (!Array.isArray(input.controls)) fail('需要逐主检测器指定 controls');
    const controls=input.controls;
    const positiveSources=new Map();
    for (const c of controls) {
      if (!detectors.includes(c?.primary)) errors.push('对照映射了未选择的主检测器：'+String(c?.primary));
      const id=c?.positive?.provenance?.sampleId;
      if(id && positiveSources.has(id) && positiveSources.get(id)!==c.primary)errors.push('同一单染物理来源不能映射多个主检测器：'+id);
      if(id)positiveSources.set(id,c.primary);
    }
    const populations=[];
    for (const primary of detectors) {
      const matches=controls.filter(c => c?.primary===primary), d={primary,status:'blocked',errors:[],warnings:[]};
      rows.push(d);
      if (matches.length !== 1) { d.errors.push(matches.length ? '主检测器重复映射；一个检测器只能对应一根单染对照' : '缺少单染对照行；不会填单位行'); continue; }
      const c=matches[0], index=detectors.indexOf(primary);
      try {
        const pos=population(c.positive,detectors,primary+' 阳性：'), neg=population(c.negative,detectors,primary+' 阴性：');
        populations.push(pos,neg);
        d.positive=clone(pos.provenance); d.negative=clone(neg.provenance);
        d.positiveCount=pos.rows.length; d.negativeCount=neg.rows.length;
        d.confirmations=clone(c.confirmations || {});
        if (c.confirmations?.credibleNegative !== true || c.confirmations?.matchedBackground !== true || c.confirmations?.linearRange !== true) d.errors.push('必须确认可信阴性、阳阴背景可比与未饱和线性范围');
        if (pos.rows.length < params.minEvents || neg.rows.length < params.minEvents) d.errors.push('阳性/阴性事件不足 '+params.minEvents+'（工程保护阈值）');
        if (pos.provenance.sampleId===neg.provenance.sampleId) {
          const ids=new Set(pos.eventIndices);
          if (Array.from(neg.eventIndices).some(id=>ids.has(id))) d.errors.push('同一来源的阳性与阴性门有重叠事件，需指定互斥群体');
        }
        if (!pos.rows.length || !neg.rows.length) continue;
        d.positiveMedians=detectors.map((_,j)=>median(pos.rows.map(r=>r[j])));
        d.negativeMedians=detectors.map((_,j)=>median(neg.rows.map(r=>r[j])));
        const p=pos.rows.map(r=>r[index]), n=neg.rows.map(r=>r[index]);
        const delta=d.positiveMedians[index]-d.negativeMedians[index];
        const spread=Math.max(quantile(p,.84)-quantile(p,.16),quantile(n,.84)-quantile(n,.16))/2;
        d.primaryDifference=delta; d.robustSpread=spread;
        d.separation=spread > 0 ? delta/spread : null;
        d.separationDefinition='(median_positive - median_negative) / max((q84-q16)/2 in either population)';
        if (!Number.isFinite(delta) || delta <= Number.EPSILON*Math.max(1,Math.abs(d.positiveMedians[index]),Math.abs(d.negativeMedians[index]))*32) d.errors.push('主通道阳阴中位数差必须为可分辨的正数');
        else if (spread>0 && d.separation < params.minSeparation) d.errors.push('主通道分离不足 '+params.minSeparation+'（工程保护阈值）');
        if (delta>0) {
          d.coefficients=detectors.map((_,j)=>(d.positiveMedians[j]-d.negativeMedians[j])/delta);
          if (!d.coefficients.every(Number.isFinite)) d.errors.push('估计系数包含非有限值');
          if (d.coefficients.some((v,j)=>j!==index && v<0)) d.warnings.push('存在负 spillover 估计，原值保留；请复核背景、门、污染与数据状态，不会截断为零');
        }
        if (!d.errors.length) d.status='review';
      } catch (e) { d.errors.push(e.message || String(e)); }
    }
    const compatible=compatibility([...populations,...(input.targets || [])],detectors);
    errors.push(...compatible.errors);
    if (input.settingsConfirmed !== true) errors.push('必须确认各单染对照与目标组仪器、采集设置及染料适用性一致');
    if (compatible.unknown.length) warnings.push('部分采集元数据缺失，无法自动核实：'+compatible.unknown.join('、')+'；需要采集记录确认');
    errors.push(...rows.flatMap(d=>d.errors.map(error=>d.primary+'：'+error)));
    warnings.push(...rows.flatMap(d=>d.warnings.map(warning=>d.primary+'：'+warning)));
    let matrix=null, condition=null;
    if (!errors.length) {
      matrix=rows.map(row=>row.coefficients.slice());
      try {
        const inv=inverse(matrix), norm=a=>Math.max(...a.map(r=>r.reduce((s,v)=>s+Math.abs(v),0)));
        condition=norm(matrix)*norm(inv);
        if (!Number.isFinite(condition) || condition>params.maxCondition) fail('矩阵条件数超过 '+params.maxCondition+'（工程数值保护阈值）');
        for (let i=0;i<rows.length;i++) {
          const c=controls.find(c=>c.primary===detectors[i]), p=applyRows(c.positive.rows,inv), n=applyRows(c.negative.rows,inv);
          rows[i].compensatedMedianDifference=detectors.map((_,j)=>median(p.map(r=>r[j]))-median(n.map(r=>r[j])));
          // The median of a linear combination is not the combination of medians.
          // These are observed in-sample diagnostics, NOT an independent accuracy test.
        }
      } catch (e) { errors.push(e.message || String(e)); matrix=null; }
    }
    const provenance={method:METHOD,orientation:'S[source][detector]; comp = raw @ inv(S)',space:'raw',preprocessed:true,
      data_state:'uncompensated',detectors:detectors.slice(),parameters:params,thresholdBasis:'engineering safeguards, not universal experimental QC',
      settingsConfirmed:input.settingsConfirmed===true,compatibility:compatible,controls:rows.map(d=>({primary:d.primary,
        positive:d.positive,negative:d.negative,positiveCount:d.positiveCount,negativeCount:d.negativeCount,confirmations:d.confirmations})),
      note:'Gated median differences; no automatic biological classification. Same-control diagnostics do not validate transfer to experimental samples. SSM not implemented.'};
    return {valid:!errors.length,requiresReview:true,detectors,matrix,condition,rows,errors,warnings,provenance};
  }
  const api={METHOD,DEFAULTS,estimate,median,inverse,applyRows,compatibility};
  if (typeof module!=='undefined' && module.exports) module.exports=api;
  root.FacsAutoComp=api;
})(typeof globalThis!=='undefined'?globalThis:this);
