/* Offline merged analysis. Browser: FacsMergeAnalysis; CommonJS: require('./merge-analysis.js').
 *
 * const merge = FacsMergeAnalysis.create({document, getState, getEntries, getGroups,
 *   request:(action,payload)=>call(action,payload), notify, download,
 *   commit:(before,message)=>commit(before,message)});
 * merge.mount(drawer); // owns only its own descendants; mount schedules refresh
 * merge.unmount();    // before the host replaces the drawer; invalidates requests
 *
 * getEntries returns physical-descriptor overlays with logical id/sourceId/groupId,
 * channels, event_count, total_count and source metadata (FacsWorkspace.entries).
 * getGroups returns workspace groups with their own plans. Optional synchronous
 * getInitialContext() => {groupId,populationId,view,viewId?,branchId?,runId?};
 * getInputContext(model,entry) => {plan,parent,subset?:{id,rootMask}}. The last hook
 * is REQUIRED for subset branches; it must verify run/source/local-gate identity.
 * request uses existing 'view': {sampleId:physicalSourceId,entryId,sourceId,groupId,
 * plan:privateSnapshot,parent:populationId,x,y,space:'comp',subset?}. All rows share
 * group/population/branch/plan; display transforms run AFTER unchanged plan gating.
 * setInputContext(...) changes shared input explicitly, preserving row selections
 * for review. Invalid/hidden rows block the entire result. V1 mixed inputs remain
 * in model.legacy with needsReview; unscoped legacy gates are never rebound.
 * No sample/group navigation, plan edits, event tracking, network or dependencies.
 *
 * Mutations replace ONLY state.ui.mergeAnalysis, then call commit(beforeWholeState,
 * message). commit is synchronous and owns undo/persistence; it may call refresh.
 * Initialization is persisted in UI state without an undo entry. refresh returns a
 * Promise of an immutable compact render snapshot, or null when invalid/stale.
 * Call refresh on workspace/plan changes, including undo/redo and source deletion.
 * PNG and SVG exports capture the exact completed snapshot before any async work.
 *
 * CSS: .merge-analysis{-toolbar,-rows,-row,-chart,-canvas,-overlay,-summary,
 * -gate-list,-export,-error,-warning,-legend,-controls,-gate-editor,-status}.
 * data-merge-field identifies controls, data-merge-row stable row identity,
 * data-merge-tool tools, data-merge-gate stable local gate identity.
 */
(function (root) {
  'use strict';
  const own = (v, key) => Object.prototype.hasOwnProperty.call(v, key);
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  const palette = ['#187fb0','#bd526b','#568d45','#8b65b0','#b57d22','#3c9b91','#cc6d3f','#657ba8'];
  const linear = () => ({type:'linear', scale:1, offset:0});
  const core = () => root.FacsCore || (typeof require === 'function' ? require('./engine.js') : null);
  function figure() {
    const api = root.FacsMergeFigure || (typeof require === 'function' ? require('./merge-figure.js') : null);
    if (!api) fail('离线 FacsMergeFigure 模块不可用；请先加载 merge-figure.js');
    return api;
  }
  function quadrant() {
    const api = root.FacsQuadrant || (typeof require === 'function' ? require('./quadrant.js') : null);
    if (!api?.compile || !api?.normalize || !api?.move) fail('离线 FacsQuadrant 模块不可用；请先加载 quadrant.js');
    return api;
  }
  const quadrantFields = ['xTop','xBottom','yLeft','yRight'];
  function quadrantGroupKey(gate) {
    const group=gate.ui_group;
    return gate.type==='quadrant'&&group?.type==='quadrant'&&group.version===1
      ? signature({group,axes:gate.axes??null}) : null;
  }
  function linkedQuadrants(gates,gate) {
    const key=quadrantGroupKey(gate);
    return key===null?[gate]:gates.filter(g=>quadrantGroupKey(g)===key);
  }
  function displayLabels() {
    const api = root.FacsDisplayLabels || (typeof require === 'function' ? require('./display-labels.js') : null);
    if (!api) fail('离线 FacsDisplayLabels 模块不可用；请先加载 display-labels.js');
    return api;
  }
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v);
  const errorText = error => error?.message || String(error);
  function fail(message) { throw new Error(message); }
  function plain(value, stack = new Set()) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (!Array.isArray(value) && !record(value)) fail('合并绘图快照需要有限数值和 JSON 数据');
    const proto = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && proto !== null && Object.getPrototypeOf(proto) !== null) fail('合并绘图快照需要普通对象');
    if (stack.has(value)) fail('合并绘图快照不能循环引用');
    stack.add(value);
    const result = Array.isArray(value) ? [] : {};
    for (const key of Array.isArray(value) ? Array.from({length:value.length}, (_, i) => String(i)) : Object.keys(value)) {
      if (unsafe.has(key)) fail('不安全的快照字段');
      const d = Object.getOwnPropertyDescriptor(value, key);
      if (!d || !own(d, 'value')) fail('快照不能包含访问器或稀疏数组');
      if (d.value === undefined && !Array.isArray(value)) continue;
      result[key] = plain(d.value, stack);
    }
    stack.delete(value); return result;
  }
  function signature(value) {
    const canonical = v => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']' : record(v)
      ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}' : JSON.stringify(v);
    return canonical(plain(value));
  }
  function frozen(value) { if (value && typeof value === 'object') { Object.freeze(value); for (const v of Object.values(value)) frozen(v); } return value; }
  function id(value, label) { if (typeof value !== 'string' || !value.trim() || unsafe.has(value)) fail(label + '需要非空安全 ID'); return value; }
  function finite(value, label) { if (typeof value !== 'number' || !Number.isFinite(value)) fail(label + '需要有限数值'); return value; }
  function integer(value, label, min, max) { finite(value, label); if (!Number.isSafeInteger(value) || value < min || value > max) fail(label + '需要 ' + min + '–' + max + ' 的整数'); return value; }
  function color(value, fallback = palette[0]) { return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : fallback; }
  function nextId(prefix, values) { let i = 1; const used = new Set(values); while (used.has(prefix + i)) i++; return prefix + i; }
  function safeFilename(value) {
    let name = String(value || 'merged_analysis').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').replace(/[.\s]+$/g, '').slice(0, 100);
    if (!name || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = 'merged_' + (name || 'analysis');
    return name;
  }
  function viewFields(view = {}) {
    if (!record(view)) fail('共享 view 必须是对象');
    const out = {};
    for (const key of ['x','y','transforms','ranges','bins','histMode','maxPoints','seed']) if (own(view,key)) out[key]=plain(view[key]);
    if (view.type === 'histogram') out.y=null;
    return out;
  }
  function normalize(value, entries = [], initialContext = {}) {
    let input = value == null ? {} : plain(value);
    if (!record(input)) fail('mergeAnalysis 必须是对象');
    if (input.version !== undefined && ![1,2].includes(input.version)) fail('不支持的 mergeAnalysis version');
    const fresh = value == null, legacy = !fresh && input.version !== 2;
    const initial = fresh ? plain(initialContext || {}) : {};
    if (!record(initial)) fail('初始共享上下文必须是对象');
    let groupId = own(input,'groupId') ? input.groupId : own(initial,'groupId') ? initial.groupId : (fresh ? entries[0]?.groupId : null) ?? null;
    let populationId = input.populationId ?? initial.populationId ?? 'root', needsReview = input.needsReview === true;
    let legacySnapshot = input.legacy == null ? null : plain(input.legacy);
    if (legacy) {
      legacySnapshot=plain(input);
      const rows=input.rows;
      const same=Array.isArray(rows)&&rows.length&&rows.every(r=>record(r)&&r.groupId&&r.groupId===rows[0].groupId&&(r.populationId||'root')===(rows[0].populationId||'root'));
      if (same) { groupId=rows[0].groupId;populationId=rows[0].populationId||'root'; }
      else { groupId=null;populationId='root';needsReview=true; }
    }
    for (const [key,v] of Object.entries({groupId,populationId,viewId:input.viewId??initial.viewId,branchId:input.branchId??initial.branchId,runId:input.runId??initial.runId})) if(v!=null)id(v,key);
    const view=plain(input.view??initial.view??{}), defaults=fresh?viewFields(view):{};
    if (!record(view)) fail('共享 view 必须是对象');
    const candidates=entries.filter(e=>e.groupId===groupId), chosen=[];
    for(const e of candidates)if(!chosen.some(v=>v.id===e.id))chosen.push(e);
    const rows=input.rows===undefined ? [chosen[0],chosen[1]].map((e,i)=>({rowId:'merge-row-'+(i+1),entryId:e?.id||null,sourceId:e?.sourceId||null,color:palette[i],visible:true})) : input.rows;
    if (!Array.isArray(rows) || !rows.length || rows.length > 64) fail('合并绘图需要 1–64 行；运行至少需要两个不同分析条目');
    const used=new Set();
    const normalizedRows=rows.map((row,i)=>{
      if(!record(row))fail('合并绘图行无效');
      const rowId=id(row.rowId,'rowId');if(used.has(rowId))fail('重复 rowId');used.add(rowId);
      for(const key of ['entryId','sourceId'])if(row[key]!=null)id(row[key],key);
      if(!legacy)for(const key of Object.keys(row))if(!['rowId','entryId','sourceId','color','visible'].includes(key))fail('v2 行不能设置 '+key+'；请使用共享输入');
      if(row.visible!==undefined&&typeof row.visible!=='boolean')fail('visible 必须为勾选状态');
      return {rowId,entryId:row.entryId||null,sourceId:row.sourceId||null,color:color(row.color,palette[i%palette.length]),visible:row.visible!==false};
    });
    input={...defaults,...input};
    const transforms=input.transforms??{},ranges=input.ranges??{};
    if(!record(transforms)||!record(ranges))fail('显示变换/范围必须是对象');
    for(const spec of Object.values(transforms))transform(spec);
    for(const range of Object.values(ranges))validRange(range);
    const x=input.x==null||input.x===''?null:id(input.x,'X'),y=input.y==null||input.y===''||input.y==='none'?null:id(input.y,'Y');
    if(y&&!x)fail('请选择 X 通道');
    const histMode=input.histMode??'count';if(!['count','density'].includes(histMode))fail('直方图模式需要 count 或 density');
    const gates=input.gates??[];if(!Array.isArray(gates)||gates.length>128)fail('合并局部门最多 128 个');
    const gateIds=new Set();
    const quadrantGroups=new Map();
    for(const gate of gates){id(gate.id,'gate.id');if(gateIds.has(gate.id))fail('重复局部门 ID');gateIds.add(gate.id);compileGate(gate);
      const key=quadrantGroupKey(gate);if(key!==null){const geometry=signature(quadrantFields.map(field=>gate.quadrant[field])),previous=quadrantGroups.get(key);
        if(previous&&(previous.geometry!==geometry||previous.sectors.has(gate.quadrant.sector)))fail('关联象限门必须共享四个阈值且 sector 唯一');
        if(previous)previous.sectors.add(gate.quadrant.sector);else quadrantGroups.set(key,{geometry,sectors:new Set([gate.quadrant.sector])});}}
    const selectedGateId=input.selectedGateId&&gateIds.has(input.selectedGateId)?input.selectedGateId:null;
    const out={version:2,revision:integer(input.revision??0,'revision',0,Number.MAX_SAFE_INTEGER),groupId,populationId,
      viewId:input.viewId??initial.viewId??null,viewSignature:input.viewSignature??initial.viewSignature??signature(view),view,
      branchId:input.branchId??initial.branchId??null,runId:input.runId??initial.runId??null,needsReview,rows:normalizedRows,
      x,y,transforms:plain(transforms),ranges:plain(ranges),bins:integer(input.bins??64,'bins',2,256),histMode,
      maxPoints:integer(input.maxPoints??6000,'显示点数上限',1,20000),seed:integer(input.seed??42,'seed',Number.MIN_SAFE_INTEGER,Number.MAX_SAFE_INTEGER),
      gates:plain(gates),selectedGateId};
    if(typeof out.viewSignature!=='string')fail('viewSignature 必须为字符串');
    if(legacySnapshot!==null)out.legacy=legacySnapshot;
    if(input.figureOptions!==undefined){if(!record(input.figureOptions)||Object.keys(input.figureOptions).some(key=>key!=='includeProportionPanel')||(own(input.figureOptions,'includeProportionPanel')&&typeof input.figureOptions.includeProportionPanel!=='boolean'))fail('figureOptions 需要可选 includeProportionPanel 勾选状态');out.figureOptions=plain(input.figureOptions);}
    return out;
  }
  function transform(spec = linear()) {
    const engine = core(); if (!engine || typeof engine.makeTransform !== 'function') fail('合并绘图需要 FacsCore.makeTransform');
    return engine.makeTransform(plain(spec));
  }
  function validRange(range) {
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || !(range[0] < range[1]) || !Number.isFinite(range[1] - range[0])) fail('显示范围需要有限且递增的 [min,max]');
    return range.slice();
  }
  function channelNames(entry) {
    if (!Array.isArray(entry?.channels) || !entry.channels.length) fail('来源缺少实际 PnN 通道');
    const names = entry.channels.map(ch => id(ch?.pnn, '实际 PnN'));
    if (new Set(names).size !== names.length) fail('来源含重复实际 PnN，无法可靠合并');
    return names;
  }
  function subsetSnapshot(value, entry) {
    if(!record(value))fail('subset branch 缺少经过验证的 subset');
    const key=id(value.id,'subset.id'),mask=value.rootMask;
    if(!(Array.isArray(mask)||ArrayBuffer.isView(mask))||mask.length!==entry.event_count)fail('subset rootMask 必须覆盖全部内嵌事件');
    const rootMask=Array.from(mask);
    if(rootMask.some(v=>v!==0&&v!==1))fail('subset rootMask 必须为 0/1');
    return {id:key,rootMask};
  }
  function resolveRows(model, entries, groups, getInputContext) {
    const es=new Map(entries.map(e=>[e.id,e])),gs=new Map(groups.map(g=>[g.id,g]));
    return model.rows.map(row=>{
      const found={row,entry:null,group:null,plan:null,parent:model.populationId,subset:null,error:null};
      try {
        if(model.needsReview)fail('旧合并输入跨组或不同群体；needsReview，请明确重选共享输入后运行，legacy 快照已保留');
        if(!model.groupId)fail('请选择共享分组');
        const entry=es.get(row.entryId);if(!entry)fail(row.entryId?'所选分析样本已删除或不可用':'请选择分析样本');
        if(entry.sourceId!==row.sourceId||entry.groupId!==model.groupId)fail('样本来源或所属分组已改变，请重新选择共享分组内样本');
        const group=gs.get(model.groupId);if(!group)fail('所选分组已删除');
        if(!record(group.plan))fail('所选分组缺少独立分析方案');
        if(!!model.branchId!==!!model.runId)fail('subset branch/run 必须同时指定');
        if(model.branchId&&typeof getInputContext!=='function')fail('subset branch 需要 getInputContext hook，不能回退普通输入');
        const supplied=typeof getInputContext==='function'?getInputContext(frozen(plain(model)),frozen(plain(entry))):null;
        if(supplied!=null&&!record(supplied))fail('getInputContext 必须同步返回 {plan,parent,subset?}');
        if(model.branchId&&(!supplied||!record(supplied.plan)||typeof supplied.parent!=='string'))fail('subset branch 必须返回明确 plan,parent,subset');
        const plan=plain(supplied?.plan??group.plan),parent=supplied?.parent??model.populationId;
        if(parent!==model.populationId)fail('getInputContext parent 与共享群体不匹配');
        if(!model.branchId&&signature(plan)!==signature(group.plan))fail('普通合并必须使用所选组 plan');
        if(!model.branchId&&supplied?.subset!=null)fail('普通合并不能隐式进入 subset branch');
        const subset=model.branchId?subsetSnapshot(supplied?.subset,entry):null;
        const state=plan.data_state??'uncompensated',comp=plan.compensation??'none';
        if(!['uncompensated','already_compensated'].includes(state))fail('未知 data_state');
        if(state==='already_compensated'&&comp!=='none')fail('已补偿输入不能再次补偿（double compensation refused）');
        if(comp!=='none'&&comp!=='embedded'&&!record(comp))fail('补偿方案无效');
        channelNames(entry);
        integer(entry.event_count,'内嵌事件数',0,Number.MAX_SAFE_INTEGER);
        if(parent!=='root'&&!(plan.gates||[]).some(g=>g.id===parent&&!g.ui_internal))fail('所选群体已删除或不可用；请重新选择共享群体');
        // Validate panel/compensation numerics before dispatch, without reading events.
        const engine=core();if(engine?.compensate)engine.compensate({...entry,event_count:0},entry.channels.map(()=>new Float64Array(0)),plan);
        for(const [ch,spec]of Object.entries(plan.transforms||{})){engine.resolveChannel(entry,ch,plan);transform(spec);}
        found.entry=entry;found.group=group;found.plan=plan;found.parent=parent;found.subset=subset;
      }catch(error){found.error=errorText(error);}
      return found;
    });
  }
  function commonChannels(resolved) {
    if(!resolved.length||resolved.some(r=>r.error||!r.entry))return [];
    const names=resolved.map(r=>channelNames(r.entry));
    return names[0].filter(name=>names.every(list=>list.includes(name)));
  }
  function compatibilityReport(resolved) {
    const valid=resolved.filter(r=>!r.error&&r.entry),errors=[],unknown=[],warnings=[];
    const values=fn=>new Set(valid.map(fn));
    const known=v=>v!==undefined&&v!==null&&v!=='';
    const numeric=v=>{
      if(Array.isArray(v))return v.every(x=>typeof x==='number'&&Number.isFinite(x))?v:null;
      if(typeof v==='number')return Number.isFinite(v)?v:null;
      if(typeof v==='string'&&v.trim()!==''){
        if(Number.isFinite(Number(v)))return Number(v);
        const a=v.split(',').map(s=>s.trim());if(a.length===2&&a.every(s=>s!==''&&Number.isFinite(Number(s))))return a.map(Number);
      }
      return null;
    };
    const compare=(get,label,isNumeric=false)=>{
      const observed=valid.map(r=>{const value=get(r);return {id:r.row.sourceId,value:isNumeric?numeric(value):value};}),available=observed.filter(v=>known(v.value));
      if(new Set(available.map(v=>signature(v.value))).size>1)errors.push('已知输入不兼容：'+label+' ['+available.map(v=>v.id+': '+JSON.stringify(v.value)).join('；')+']');
      if(available.length!==observed.length)unknown.push(label);
    };
    if(values(r=>r.entry.groupId).size>1)errors.push('必须使用同一共享分组');
    if(values(r=>r.parent).size>1)errors.push('必须使用同一共享群体');
    if(values(r=>signature(r.plan)).size>1)errors.push('必须使用同一共享 plan/branch');
    compare(r=>{const comp=r.plan.compensation??'none',spec=comp==='embedded'?r.entry.spillover:comp;
      if(!record(spec))return {data_state:r.plan.data_state??'uncompensated',compensation:spec};
      const indices=spec.detectors.map((_,i)=>i).sort((a,b)=>spec.detectors[a].localeCompare(spec.detectors[b]));
      return {data_state:r.plan.data_state??'uncompensated',detectors:indices.map(i=>spec.detectors[i]),matrix:indices.map(i=>indices.map(j=>spec.matrix[i][j]))};
    },'补偿 / data_state');
    compare(r=>r.entry.acquisition?.cytometer??r.entry.acquisition?.instrument??r.entry.cytometer??r.entry.instrument??r.entry.machine,'采集仪器');
    for(const name of commonChannels(valid)){
      const channel=r=>r.entry.acquisition?.channels?.find(ch=>ch.pnn===name)||{};
      const physical=r=>r.entry.channels.find(ch=>ch.pnn===name)||{};
      for(const [key,alias,label]of [['pnr','range','量程'],['png','gain','增益'],['pne','pne','采集放大'],['pnv','voltage','电压'],['pns','pns','染色标签']])
        compare(r=>channel(r)[key]??channel(r)[alias]??physical(r)[key]??physical(r)[alias],name+' '+label,key!=='pns');
      if(/^time$/i.test(name))compare(r=>r.entry.acquisition?.timestep??r.entry.timestep,'Time timestep',true);
    }
    if(unknown.length)warnings.push('采集兼容性未知（缺少元数据）：'+unknown.join('、')+'；未验证兼容，请核对采集记录。');
    if(values(r=>r.row.sourceId).size<valid.length)warnings.push('多行复用相同物理来源；这些逻辑条目不是独立生物学重复。');
    warnings.push('计数基于全部内嵌输入事件，有限值用于图与局部门；事件不是独立生物学重复。');
    return {errors,unknown,warnings};
  }
  function compatibility(resolved) { const report=compatibilityReport(resolved);return [...report.errors,...report.warnings]; }
  function validateInputs(model,resolved,requireResults=false) {
    if(model.needsReview)fail('旧输入需要 needsReview；请明确重选共享输入，legacy 快照已保留');
    if(resolved.length!==model.rows.length)fail('合并输入行不完整，不能过滤不可用行');
    const bad=resolved.filter(r=>r.error||!r.entry||!r.plan||(requireResults&&!r.result));
    if(bad.length)fail(bad.map(r=>r.row.rowId+'：'+(r.error||'输入不可用')).join('；'));
    if(model.rows.length<2||new Set(model.rows.map(r=>r.entryId)).size!==model.rows.length)fail('合并运行至少需要 2 个不同有效 entries；不能重复选择同一 entry');
    const sourceContexts=new Map(),seenRows=new Set();
    for(const r of resolved){const row=model.rows.find(v=>v.rowId===r.row.rowId);if(!row||seenRows.has(row.rowId)||row.entryId!==r.entry.id||row.sourceId!==r.entry.sourceId||row.entryId!==r.row.entryId||row.sourceId!==r.row.sourceId||r.entry.groupId!==model.groupId||r.group?.id!==model.groupId||r.parent!==model.populationId)fail('合并输入与共享 group/population 不匹配');seenRows.add(row.rowId);
      if(!!r.subset!==!!model.branchId||!!model.branchId!==!!model.runId)fail('合并输入与共享 branch/run 不匹配');
      const sourceContext=signature({subset:r.subset,channels:r.entry.channels,source:r.entry.source??null,event_count:r.entry.event_count});
      if(sourceContexts.has(row.sourceId)&&sourceContexts.get(row.sourceId)!==sourceContext)fail('相同物理来源必须复用同一输入表示/subset');sourceContexts.set(row.sourceId,sourceContext);
    }
    const report=compatibilityReport(resolved);if(report.errors.length)fail(report.errors.join('；'));
    return report;
  }
  function subsetKey(subset) {
    if(!subset)return null;
    const mask=subset.rootMask,packed=[];for(let i=0;i<mask.length;i+=4){let bits=0;for(let j=0;j<4&&i+j<mask.length;j++)bits|=mask[i+j]<<j;packed.push(bits.toString(16));}
    return {id:subset.id,length:mask.length,mask:packed.join('')};
  }
  function scopedModel(model,resolved) {
    const plans=[...new Set(resolved.filter(r=>!r.error&&r.plan).map(r=>signature(r.plan)))];
    return {...model,planSignature:plans.length===1?plans[0]:null,
      subsetSignature:model.branchId?signature([...new Map(resolved.filter(r=>r.subset).map(r=>[r.row.sourceId,{sourceId:r.row.sourceId,subset:subsetKey(r.subset)}])).values()].sort((a,b)=>a.sourceId.localeCompare(b.sourceId))):null};
  }
  function gateScope(model) { return {version:2,groupId:model.groupId,populationId:model.populationId,branchId:model.branchId??null,runId:model.runId??null,
    planSignature:model.planSignature??null,subsetSignature:model.subsetSignature??null,x:model.x,y:model.y,
    transformSignature:signature([model.transforms[model.x]||linear(),model.y?model.transforms[model.y]||linear():null])}; }
  function matchesScope(gate,model) { return gate.axes?.version===2&&typeof gate.axes.planSignature==='string'&&signature(gate.axes)===signature(gateScope(model)); }
  function polygonContains(vertices, x, y) {
    let winding = 0;
    for (let i = 0; i < vertices.length; i++) {
      const a = vertices[i], b = vertices[(i + 1) % vertices.length], side = (b[0]-a[0])*(y-a[1])-(x-a[0])*(b[1]-a[1]);
      if (a[1] <= y) { if (b[1] > y && side > 0) winding++; } else if (b[1] <= y && side < 0) winding--;
    }
    return winding % 2 !== 0;
  }
  function compileGate(gate) {
    if (!record(gate)) fail('局部门必须是对象');
    if (gate.parent != null || gate.refs != null || gate.tracking != null) fail('合并局部门为平级；不支持父门、Boolean 引用或追踪');
    const axes = gate.axes;
    if (axes != null && (!record(axes) || typeof axes.x !== 'string' || (axes.y != null && typeof axes.y !== 'string') || typeof axes.transformSignature !== 'string')) fail('局部门需要固定显示轴与变换签名');
    // Missing legacy axes remain unbound; geometry can be retained, never rebound.
    const dim = axes ? (axes.y ? 2 : 1) : gate.bounds?.length || 2; let inside;
    if (gate.type === 'rectangle' || gate.type === 'range') {
      const bounds = gate.bounds;
      if (!Array.isArray(bounds) || bounds.length !== dim) fail('矩形/范围门维数与显示轴不匹配');
      for (const b of bounds) {
        if (!Array.isArray(b) || b.length !== 2 || b.some(v => v !== null && !Number.isFinite(v)) || (b[0] !== null && b[1] !== null && b[0] >= b[1])) fail('门边界需要递增 min/max；null 表示无界');
      }
      inside = (x,y) => bounds.every((b,i) => { const v = i ? y : x; return (b[0] === null || v >= b[0]) && (b[1] === null || v < b[1]); });
    } else if (gate.type === 'quadrant') {
      if (dim !== 2) fail('象限门需要二维显示轴');
      if (gate.ui_group != null) {
        const group=gate.ui_group;
        if (!record(group) || group.type!=='quadrant' || group.version!==1 || Object.keys(group).some(key=>!['id','type','version'].includes(key))) fail('象限关联需要 ui_group:{id,type:"quadrant",version:1}');
        id(group.id,'ui_group.id');
      }
      inside = quadrant().compile(gate.quadrant);
    } else if (gate.type === 'polygon' || gate.type === 'freehand') {
      const vertices = gate.vertices;
      if (dim !== 2 || !Array.isArray(vertices) || vertices.length < 3 || vertices.length > 2048 || vertices.some(v => !Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite))) fail('多边形需要 3–2048 个有限二维顶点');
      inside = (x,y) => polygonContains(vertices,x,y);
    } else if (gate.type === 'ellipse') {
      const c = gate.center, cov = gate.covariance, limit = gate.distance_square ?? 1;
      if (dim !== 2 || !Array.isArray(c) || c.length !== 2 || !c.every(Number.isFinite) || !Array.isArray(cov) || cov.length !== 2 || cov.some(r => !Array.isArray(r) || r.length !== 2 || !r.every(Number.isFinite))) fail('椭圆需要有限中心与 2×2 协方差');
      const [a,b] = cov[0], [d,e] = cov[1], det = a*e-b*d;
      if (!(a > 0 && e > 0 && det > 0 && Number.isFinite(det)) || Math.abs(b-d) > 1e-8+1e-5*Math.abs(d) || !Number.isFinite(limit) || limit <= 0) fail('椭圆协方差需要对称正定，distance_square > 0');
      inside = (x,y) => { const dx=x-c[0],dy=y-c[1]; return (e*dx*dx-(b+d)*dx*dy+a*dy*dy)/det <= limit; };
    } else fail('不支持的合并局部门类型：' + gate.type);
    if (gate.exclude !== undefined && typeof gate.exclude !== 'boolean') fail('exclude 必须为勾选状态');
    return (x,y) => Number.isFinite(x) && (dim === 1 || Number.isFinite(y)) && (gate.exclude ? !inside(x,y) : inside(x,y));
  }
  function evaluateGate(gate, x, y, mask) {
    const predicate=compileGate(gate), n=x.length, result=new Uint8Array(n);
    if (!gate.axes || mask.length !== n || (gate.axes.y && y?.length !== n)) fail('局部门事件列与输入 mask 不匹配');
    for (let i=0;i<n;i++) if (mask[i] && predicate(x[i],y?.[i])) result[i]=1;
    return result;
  }
  function sampleIndices(indices, cap, seed) {
    let state=seed>>>0; const random=()=>{state=(state+0x6D2B79F5)>>>0;let t=Math.imul(state^state>>>15,1|state);t^=t+Math.imul(t^t>>>7,61|t);return ((t^t>>>14)>>>0)/4294967296;};
    const result=[]; for(let i=0;i<indices.length;i++) { if(i<cap)result.push(indices[i]);else {const at=Math.floor(random()*(i+1));if(at<cap)result[at]=indices[i];} }
    return result.sort((a,b)=>a-b);
  }
  function padded(lo,hi) {
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0,1];
    const span=hi-lo; if (!Number.isFinite(span)) fail('数值范围超出有限显示范围，请明确设置范围');
    const d=span*.04 || Math.max(1,Math.abs(lo)*.04), a=lo-d, b=hi+d;
    if (Number.isFinite(a) && Number.isFinite(b) && a<b && Number.isFinite(b-a)) return [a,b];
    if (lo<hi) return [lo,hi]; fail('无法生成有限显示范围');
  }
  function binIndex(value,range,bins) { if(value<range[0]||value>range[1])return -1;return Math.min(bins-1,Math.floor((value-range[0])/(range[1]-range[0])*bins)); }
  function computeSnapshot(modelInput, inputs, context = {}) {
    const model=normalize(modelInput),report=validateInputs(model,inputs,true),common=commonChannels(inputs),valid=inputs,scope=scopedModel(model,inputs);
    if(!model.x || !common.includes(model.x) || (model.y && !common.includes(model.y))) fail('请选择全部行共有的精确实际 PnN X/Y 通道');
    const tx=transform(model.transforms[model.x]||linear()),ty=model.y?transform(model.transforms[model.y]||linear()):null;
    const gates=model.gates.filter(g=>matchesScope(g,scope)), predicates=gates.map(compileGate), prepared=[];
    let loX=Infinity,hiX=-Infinity,loY=Infinity,hiY=-Infinity;
    for(const input of valid) {
      const {result,row,entry}=input,n=entry.event_count;
      if(!Number.isSafeInteger(n)||n<0||!result.x||!result.mask||result.x.length!==n||result.mask.length!==n||(model.y&&(!result.y||result.y.length!==n))) fail('行 '+row.rowId+' 返回的事件列/mask 不是全部内嵌事件');
      const x=new Float64Array(n),y=model.y?new Float64Array(n):null,indices=[],gateCounts=gates.map(()=>0); let inputCount=0;
      for(let i=0;i<n;i++) {
        if(result.mask[i]!==0&&result.mask[i]!==1)fail('输入群体 mask 必须为 0/1');
        if(input.subset&&!input.subset.rootMask[i]&&result.mask[i])fail('subset 输入 mask 越出已验证 rootMask');
        if(!result.mask[i])continue; inputCount++;
        x[i]=tx.forward(result.x[i]); if(y)y[i]=ty.forward(result.y[i]);
        if(!Number.isFinite(x[i])||(y&&!Number.isFinite(y[i])))continue;
        indices.push(i); loX=Math.min(loX,x[i]);hiX=Math.max(hiX,x[i]);if(y){loY=Math.min(loY,y[i]);hiY=Math.max(hiY,y[i]);}
        for(let g=0;g<gates.length;g++)if(predicates[g](x[i],y?.[i]))gateCounts[g]++;
      }
      const reported=result.counts?.find(v=>(v.id??v.gate)===model.populationId);
      if(reported?.error || reported?.count===null)fail('输入群体计算失败：'+(reported.error||model.populationId));
      if(reported?.count!==undefined&&reported.count!==inputCount)fail('输入群体计数与完整 mask 不一致');
      prepared.push({input,x,y,indices,inputCount,gateCounts});
    }
    const xRange=validRange(model.ranges[model.x]||padded(loX,hiX)),yRange=model.y?validRange(model.ranges[model.y]||padded(loY,hiY)):null;
    const edges=Array.from({length:model.bins+1},(_,i)=>xRange[0]+(xRange[1]-xRange[0])*i/model.bins),binWidth=(xRange[1]-xRange[0])/model.bins;
    if(!(binWidth>0&&Number.isFinite(binWidth)))fail('直方图分箱宽度无效');
    const rows=prepared.map(p=>{
      const {input,x,y,indices,inputCount,gateCounts}=p,{row,entry,group,plan}=input,bins=Array(model.y?model.bins*model.bins:model.bins).fill(0);let underflow=0,overflow=0,outside=0;
      for(const i of indices){const ix=binIndex(x[i],xRange,model.bins),iy=y?binIndex(y[i],yRange,model.bins):0;if(ix<0||iy<0){outside++;if(x[i]<xRange[0])underflow++;if(x[i]>xRange[1])overflow++;}else bins[iy*model.bins+ix]++;}
      const points=sampleIndices(indices,model.maxPoints,model.seed).map(i=>[x[i],...(y?[y[i]]:[]),i]);
      const heights=model.y?null:bins.map(n=>model.histMode==='density'?(indices.length?n/indices.length/binWidth:0):n);
      return {rowId:row.rowId,entryId:row.entryId,groupId:model.groupId,sourceId:row.sourceId,populationId:model.populationId,color:row.color,visible:row.visible,
        label:String(group.name||model.groupId)+' / '+String(entry.name||row.entryId)+' / '+(model.populationId==='root'?'全部事件':model.populationId),
        inputCount,finiteCount:indices.length,nonfiniteCount:inputCount-indices.length,embeddedCount:entry.event_count,totalCount:entry.total_count??entry.event_count,
        outsideCount:outside,underflow,overflow,bins,heights,points,renderedCount:points.length,
        gates:gates.map((g,i)=>({id:g.id,label:g.name||g.id,count:gateCounts[i],inputCount,percent:inputCount?100*gateCounts[i]/inputCount:null,nonfiniteCount:inputCount-indices.length})),
        provenance:{space:'comp',data_state:plan.data_state??'uncompensated',compensation:plain(plan.compensation??'none'),planSignature:signature(plan),
          source:plain(entry.source||{}),representation:plain(entry.representation||entry.source?.representation||{}),
          branchId:model.branchId,runId:model.runId,subsetId:input.subset?.id??null,event_index_space:'embedded-zero-based',statistics_scope:'all-embedded-input-events'}};
    });
    let height=0;for(const r of rows)if(r.visible)for(const h of r.heights||[])height=Math.max(height,h);
    const snapshot={version:2,revision:model.revision,generation:context.generation??0,groupId:model.groupId,populationId:model.populationId,
      viewId:model.viewId,viewSignature:model.viewSignature,branchId:model.branchId,runId:model.runId,scope:gateScope(scope),mode:model.y?'2d':'histogram',x:model.x,y:model.y,
      xLabel:displayLabels().axisLabel(valid[0].entry,valid[0].plan,model.x,{space:'transformed'}),
      yLabel:model.y?displayLabels().axisLabel(valid[0].entry,valid[0].plan,model.y,{space:'transformed'}):(model.histMode==='density'?'密度（1 / 显示单位）':'事件数'),
      xRange,yRange:model.y?yRange:[0,height?height*1.08:1],transforms:{x:plain(model.transforms[model.x]||linear()),y:model.y?plain(model.transforms[model.y]||linear()):null},
      bins:model.bins,edges,binWidth,histMode:model.histMode,seed:model.seed,maxPoints:model.maxPoints,rows,gates:plain(gates),
      inactiveGates:model.gates.filter(g=>!matchesScope(g,scope)).map(g=>({id:g.id,needsReview:g.axes?.version!==2||!g.axes.planSignature})),
      errors:[],warnings:report.warnings,compatibility:{status:report.unknown.length?'unknown':'no-known-conflicts',unknown:report.unknown},
      statisticsScope:'all-embedded-input-events',sampling:'mulberry32-reservoir-sorted-rendering-only',denominator:'each-row-input-population',biologicalReplicates:false};
    return frozen(snapshot);
  }
  const fmt=value=>value==null?'—':Number.isInteger(value)?String(value):Number(value.toPrecision(5)).toString();
  // Public render APIs retain their legacy signatures; figure geometry has one owner.
  function geometry(snapshot,width=960,height=560,settings={}) { return figure().geometry(snapshot,width,height,settings); }
  function ellipseVertices(gate) { return figure().ellipseVertices(gate); }
  function gateVertices(gate,snapshot) { return figure().gateVertices(gate,snapshot); }
  function render(ctx,width,height,snapshot,settings={}) { return figure().render(ctx,width,height,snapshot,settings); }
  function svg(snapshot,width=1200,height,settings={}) { return figure().svg(snapshot,width,height,settings); }

  function create(opts) {
    if(!opts)fail('FacsMergeAnalysis.create 需要 callbacks');
    for(const key of ['getState','getEntries','getGroups','request'])if(typeof opts[key]!=='function')fail('FacsMergeAnalysis 缺少 '+key+' callback');
    const doc=opts.document||root.document;if(!doc||typeof doc.createElement!=='function')fail('合并绘图需要 DOM document');
    let host=null,ui=null,destroyed=false,generation=0,snapshot=null,pending=null,contextKey=null,contextState=null,tool='select',draft=[],drag=null,map=null,resizeObserver=null;
    const rowData=new Map(),listeners=[];let committing=false,controlListeners=[],buildingControls=false,selectionKey=null;
    function cacheResult(key,result){rowData.delete(key);rowData.set(key,result);let bytes=0;for(const data of rowData.values())for(const k of ['x','y','mask'])bytes+=data[k]?.byteLength??(data[k]?.length||0)*8;while(rowData.size>1&&(rowData.size>8||bytes>32*1024*1024)){const first=rowData.keys().next().value,data=rowData.get(first);for(const k of ['x','y','mask'])bytes-=data[k]?.byteLength??(data[k]?.length||0)*8;rowData.delete(first);}}
    const entries=()=>opts.getEntries()||[],groups=()=>opts.getGroups()||[];
    const displaySettings=()=>({dark:typeof opts.getDark==='function'?!!opts.getDark():false,gatePalette:opts.getGatePalette?.()});
    const notify=text=>{if(!destroyed&&typeof opts.notify==='function')opts.notify(String(text));};
    const state=()=>{const s=opts.getState();if(!record(s)||!record(s.ui))fail('合并绘图需要 state.ui');return s;};
    function displayContext(value){
      const selected=plain(value||{}),group=groups().find(g=>g.id===selected.groupId),entry=entries().find(e=>e.groupId===selected.groupId);
      const view=plain(selected.view||{});if(!record(view))fail('共享 view 必须是对象');
      if(view.kind==='umap'||/^UMAP[12]$/i.test(view.x||'')||/^UMAP[12]$/i.test(view.y||''))fail('合并绘图需要普通通道 view；请先进入通道 subset branch');
      if(!own(view,'transforms')&&entry&&group){
        const probe=normalize(null,entries(),{...selected,view}),supplied=selected.branchId&&typeof opts.getInputContext==='function'?opts.getInputContext(frozen(probe),frozen(plain(entry))):null;
        const plan=supplied?.plan||group.plan,transforms={};
        for(const [key,spec]of Object.entries(plan.transforms||{})){const index=core().resolveChannel(entry,key,plan);transforms[entry.channels[index].pnn]=plain(spec);}
        view.transforms=transforms;
      }
      return {...selected,view,viewId:selected.viewId??view.id??null,viewSignature:selected.viewSignature??signature(view)};
    }
    function initialContext(){
      if(typeof opts.getInitialContext==='function')return displayContext(opts.getInitialContext()||{});
      const group=groups().find(g=>g.id===entries()[0]?.groupId);return {groupId:group?.id??null,populationId:'root',view:{}};
    }
    function model(){const s=state();if(!s.ui.mergeAnalysis)s.ui.mergeAnalysis=normalize(null,entries(),initialContext());
      const m=normalize(s.ui.mergeAnalysis,entries());if(s.ui.mergeAnalysis.version!==2)s.ui.mergeAnalysis=m;return m;}
    function context(){const m=model(),rs=resolveRows(m,entries(),groups(),opts.getInputContext);return {model:scopedModel(m,rs),resolved:rs,state:state(),
      key:signature({model:m,rows:rs.map(r=>({row:r.row,error:r.error,plan:r.plan,parent:r.parent,subset:r.subset,entry:r.entry?plain(r.entry):null,groupName:r.group?.name||null}))})};}
    function invalidate(){generation++;snapshot=null;pending=null;contextKey=null;draft=[];drag=null;map=null;clearChart();}
    function clearChart(){if(!ui)return;for(const c of [ui.canvas,ui.overlay]){const ctx=c.getContext?.('2d');if(ctx?.clearRect)ctx.clearRect(0,0,c.width,c.height);}}
    function mutate(fn,message){if(destroyed)return false;const s=state(),before=plain(s),m=model();fn(m);m.revision++;const next=normalize(m,entries());s.ui.mergeAnalysis=next;invalidate();
      if(typeof opts.commit==='function'){committing=true;try{opts.commit(before,message);}finally{committing=false;}}
      if(host)void refresh();return true;}
    function listen(node,name,fn){node.addEventListener(name,fn);(buildingControls?controlListeners:listeners).push(()=>node.removeEventListener(name,fn));}
    function element(tag,cls,text){const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=String(text);return node;}
    function button(text,fn,cls){const b=element('button',cls,text);b.type='button';if(fn)listen(b,'click',event=>{event.preventDefault();try{fn(event);}catch(error){showError(errorText(error));}});return b;}
    function field(parent,label,node,name){const holder=element('label',null,label);if(name)node.setAttribute('data-merge-field',name);holder.append(node);parent.append(holder);return node;}
    function option(select,value,text){const o=element('option',null,text);o.value=value;select.append(o);return o;}
    function select(parent,label,name,options,value,change){const s=element('select');for(const v of options){const o=option(s,v.value,v.label);if(v.title)o.setAttribute('title',v.title);}s.value=value??'';field(parent,label,s,name);listen(s,'change',()=>{try{change(s.value);}catch(error){showError(errorText(error));}});return s;}
    function input(parent,label,name,type,value,change){const n=element('input');n.type=type;if(type==='checkbox')n.checked=!!value;else n.value=value??'';field(parent,label,n,name);listen(n,'change',()=>{try{change(type==='checkbox'?n.checked:n.value);}catch(error){showError(errorText(error));}});return n;}
    function showError(message){if(ui){ui.error.textContent=message||'';ui.error.hidden=!message;}if(message)notify(message);}
    function clearListeners(){for(const off of [...listeners.splice(0),...controlListeners.splice(0)])off();}
    function build(){if(ui)return;const rootEl=element('section','merge-analysis');rootEl.setAttribute('aria-label','合并绘图');
      const workspace=element('div','merge-workspace'),figurePane=element('div','merge-figure-pane'),sidebar=element('aside','merge-sidebar'),resultsPane=element('aside','merge-results');
      sidebar.setAttribute('aria-label','合并输入、显示与导出');resultsPane.setAttribute('aria-label','合并结果、比例与详细说明');
      const shared=element('div','merge-analysis-shared'),rows=element('div','merge-analysis-rows'),toolbar=element('div','merge-analysis-toolbar'),controls=element('div','merge-analysis-controls'),tools=element('div','merge-analysis-tools');shared.setAttribute('aria-label','合并共享输入');tools.setAttribute('role','toolbar');tools.setAttribute('aria-label','合并局部显示门工具');
      const add=button('+ 添加行',()=>addRow());add.setAttribute('data-merge-add-row','');toolbar.append(add);
      const section=(title,...nodes)=>{const n=element('section','merge-panel-section');n.append(element('h3',null,title),...nodes);return n;};
      const status=element('p','merge-analysis-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
      const error=element('p','merge-analysis-error');error.setAttribute('role','alert');error.hidden=true;
      const warning=element('div','merge-analysis-warning'),chart=element('div','merge-analysis-chart');chart.style.position='relative';
      const canvas=element('canvas','merge-analysis-canvas'),overlay=element('canvas','merge-analysis-overlay');canvas.setAttribute('aria-label','合并绘图图');overlay.setAttribute('aria-label','合并局部门交互；Enter 闭合多边形，Esc 取消，Delete 删除当前所选局部门');overlay.tabIndex=0;
      for(const c of [canvas,overlay]){c.style.position='absolute';c.style.inset='0';c.style.width='100%';c.style.height='100%';}overlay.style.touchAction='none';chart.append(canvas,overlay);
      const legend=element('div','merge-analysis-legend'),summary=element('div','merge-analysis-summary'),gateEditor=element('div','merge-analysis-gate-editor'),proportions=element('div','merge-analysis-proportions'),exports=element('div','merge-analysis-export'),exportControls=element('div','merge-analysis-export-options');
      proportions.tabIndex=0;proportions.setAttribute('role','region');proportions.setAttribute('aria-label','逐样本分群比例');
      const advanced=element('section','merge-analysis-advanced'),advancedControls=element('div','merge-analysis-advanced-controls'),gateDetails=element('div','merge-analysis-gate-details');advanced.append(element('h3',null,'高级与详细结果'),advancedControls,gateDetails,summary);
      const notes=element('section','merge-analysis-notes');notes.append(element('h3',null,'数据范围与兼容性说明'),warning);
      const png=button('PNG',()=>void exportFigure('png').catch(e=>showError(errorText(e)))),svgButton=button('SVG',()=>void exportFigure('svg').catch(e=>showError(errorText(e)))),csvButton=button('CSV',()=>void exportCSV().catch(e=>showError(errorText(e))));png.setAttribute('data-merge-export','png');svgButton.setAttribute('data-merge-export','svg');csvButton.setAttribute('data-merge-export','csv');exports.append(png,svgButton,csvButton);
      figurePane.append(tools,chart,legend);sidebar.append(section('输入',shared,rows,toolbar),section('显示',controls),section('所选局部门',gateEditor),section('导出',exportControls,exports));resultsPane.append(section('比例 · 输入群体',proportions),advanced,notes);workspace.append(figurePane,sidebar,resultsPane);rootEl.append(error,status,workspace);host.append(rootEl);
      ui={root:rootEl,shared,rows,controls,advancedControls,gateDetails,tools,status,error,warning,chart,canvas,overlay,legend,summary,gateEditor,proportions,exportControls,png,svg:svgButton,csv:csvButton,add,results:resultsPane};
      listen(overlay,'pointerdown',pointerDown);listen(overlay,'pointermove',pointerMove);listen(overlay,'pointerup',pointerUp);listen(overlay,'pointercancel',cancelDraft);listen(overlay,'dblclick',event=>{event.preventDefault();if(tool==='polygon')finishPolygon();});
      listen(overlay,'keydown',event=>{if(event.ctrlKey||event.metaKey||event.altKey)return;event.stopPropagation?.();const keys={v:'select',r:'rectangle',p:'polygon',f:'freehand',e:'ellipse',n:'exclude',q:'quadrant',h:'range',b:'bisect'},key=event.key.toLowerCase();if(keys[key]||key==='t'){event.preventDefault();if(keys[key]){try{setTool(keys[key]);}catch(error){showError(errorText(error));}}return;}if(event.key==='Escape'){event.preventDefault();cancelDraft();}else if(event.key==='Enter'&&tool==='polygon'){event.preventDefault();finishPolygon();}else if(event.key==='Backspace'&&draft.length){event.preventDefault();draft.pop();paintOverlay();}else if(event.key==='Delete'){event.preventDefault();const selected=model().selectedGateId;if(selected&&liveGate(selected))removeGate(selected);}});
      const win=doc.defaultView||root;if(typeof win.ResizeObserver==='function'){resizeObserver=new win.ResizeObserver(()=>paint());resizeObserver.observe(chart);}}
    function renderControls(m,resolved,common){
      for(const off of controlListeners.splice(0))off();buildingControls=true;
      try{
      for(const node of [ui.shared,ui.rows,ui.controls,ui.advancedControls,ui.tools,ui.gateEditor,ui.gateDetails,ui.exportControls])node.replaceChildren();
      const group=groups().find(g=>g.id===m.groupId),plan=resolved.find(r=>r.plan)?.plan||group?.plan;
      if(groups().length>1)select(ui.shared,'分组','groupId',[{value:'',label:'选择分组'},...groups().filter(g=>!g.recovery||entries().some(e=>e.groupId===g.id)).map(g=>({value:g.id,label:g.name||g.id}))],m.groupId,value=>setInputContext({groupId:value||null,populationId:'root',branchId:null,runId:null,view:{}}));
      select(ui.shared,'输入群体','populationId',[{value:'root',label:m.branchId?'UMAP圈选 / 全部事件':'全部事件'},...(plan?.gates||[]).filter(g=>!g.ui_internal).map(g=>({value:g.id,label:g.id}))],m.populationId,value=>setInputContext({populationId:value,view:{}}));
      if(m.branchId){const context=element('span','merge-analysis-context','UMAP圈选后的通道分析');context.setAttribute('title','subset '+m.branchId+' / run '+m.runId);context.setAttribute('data-merge-branch-id',m.branchId);context.setAttribute('data-merge-run-id',m.runId);ui.shared.append(context);}
      if(m.needsReview)ui.shared.append(element('p','merge-analysis-error','旧输入 needsReview；完整 legacy 快照保留。请选择共享分组/群体并逐行审阅，不能直接运行。'));
      resolved.forEach((r,index)=>{const row=r.row,node=element('div','merge-analysis-row');node.setAttribute('data-merge-row',row.rowId);const inGroup=entries().filter(e=>e.groupId===m.groupId);
        const entryOptions=[{value:'',label:r.error?'重新选择样本':'选择样本'},...inGroup.map(e=>({value:e.id,label:e.name||'未命名样本',title:'entry '+e.id+' / source '+e.sourceId}))];
        if(row.entryId&&!inGroup.some(e=>e.id===row.entryId))entryOptions.push({value:row.entryId,label:'不可用条目',title:'entry '+row.entryId});
        const entrySelect=select(node,'样本','entryId',entryOptions,row.entryId,value=>updateRow(row.rowId,{entryId:value||null}));
        const details='entry '+(row.entryId||'—')+' / source '+(row.sourceId||'—');entrySelect.setAttribute('title',details);
        const source=element('span','merge-analysis-source',row.sourceId?'来源详情':'未选择来源');source.setAttribute('title',details);source.setAttribute('data-merge-source-id',row.sourceId||'');node.append(source);
        input(node,'颜色','color','color',row.color,value=>updateRow(row.rowId,{color:value}));input(node,'显示','visible','checkbox',row.visible,value=>updateRow(row.rowId,{visible:value}));
        const remove=button('移除',()=>removeRow(row.rowId));remove.disabled=m.rows.length===1;remove.setAttribute('aria-label','移除合并行 '+(index+1));node.append(remove);if(r.error)node.append(element('span','merge-analysis-error',r.error));ui.rows.append(node);});
      const labelSource=resolved.find(r=>!r.error&&r.entry)?.entry;
      const axisOptions=common.map(ch=>({value:ch,label:displayLabels().axisLabel(labelSource,plan,ch,{space:'transformed'})}));
      select(ui.controls,'模式','mode',[{value:'2d',label:'二维叠加'},{value:'histogram',label:'直方图'}],m.y?'2d':'histogram',value=>{
        if(value==='histogram')setDisplay({y:null});else{const y=m.y||common.find(ch=>ch!==m.x)||common[0];if(!y)fail('没有全部行共有的 Y 通道');setDisplay({y});}});
      select(ui.controls,'X 通道','x',[{value:'',label:'选择 X'},...axisOptions],m.x,value=>setDisplay({x:value||null}));
      if(m.y)select(ui.controls,'Y 通道','y',axisOptions,m.y,value=>setDisplay({y:value||null}));
      for(const [axis,ch]of [['X',m.x],['Y',m.y]])if(ch){const spec=m.transforms[ch]||linear();select(ui.controls,axis+' 显示变换',axis.toLowerCase()+'Transform',['linear','logicle','asinh','log10'].map(v=>({value:v,label:v})),spec.type,value=>setDisplay({transforms:{...m.transforms,[ch]:value==='linear'?linear():value==='asinh'?{type:value,cofactor:150}:value==='log10'?{type:value,offset:1}:{type:value,T:262144,W:.5,M:4.5,A:0}}}));
        const paramDefaults=spec.type==='linear'?{scale:1,offset:0}:spec.type==='asinh'?{cofactor:150}:spec.type==='log10'?{offset:1}:{T:262144,W:.5,M:4.5,A:0};
        for(const [key,fallback]of Object.entries(paramDefaults))input(ui.advancedControls,axis+' '+key,axis.toLowerCase()+'.'+key,'number',spec[key]??fallback,value=>{if(!value.trim())fail('变换参数不能为空');setDisplay({transforms:{...m.transforms,[ch]:{...spec,[key]:Number(value)}}});});
        const range=m.ranges[ch];for(const [i,label]of ['min','max'].entries())input(ui.advancedControls,axis+' 显示 '+label,axis.toLowerCase()+'.'+label,'number',range?.[i]??'',value=>{const current=range||getSnapshot()?.[axis==='X'?'xRange':'yRange'];if(!value.trim()){const next={...m.ranges};delete next[ch];setDisplay({ranges:next});return;}if(!current)fail('先等待自动范围计算完成');const next=current.slice();next[i]=Number(value);setDisplay({ranges:{...m.ranges,[ch]:next}});});}
      if(!m.y){input(ui.controls,'共同 bins','bins','number',m.bins,value=>setDisplay({bins:Number(value)}));select(ui.controls,'纵轴','histMode',[{value:'count',label:'事件数'},{value:'density',label:'密度 · 单位面积归一化'}],m.histMode,value=>setDisplay({histMode:value}));}
      ui.advancedControls.append(button('自动范围',()=>setDisplay({ranges:{}})));
      const tools=m.y?[['select','选择'],['rectangle','矩形'],['polygon','多边形'],['freehand','手绘'],['ellipse','椭圆'],['exclude','排除'],['quadrant','象限']]:[['select','选择'],['range','范围'],['exclude','排除范围'],['bisect','二分']];
      if(!tools.some(([value])=>value===tool))tool='select';for(const [value,label]of tools){const b=button(label,()=>setTool(value));b.setAttribute('data-merge-tool',value);b.setAttribute('aria-pressed',String(value===tool));ui.tools.append(b);}
      const selected=m.gates.find(g=>g.id===m.selectedGateId&&matchesScope(g,m));
      if(selected){ui.gateEditor.setAttribute('data-merge-selected-gate',selected.id);input(ui.gateEditor,'名称','gateName','text',selected.name||selected.id,value=>updateGate(selected.id,{name:value.trim()||selected.id}));input(ui.gateEditor,'颜色','gateColor','color',color(selected.color,'#4f5260'),value=>updateGate(selected.id,{color:value}));
        if(selected.type==='quadrant'){
          const values={};
          for(const [key,label]of [['xTop','上臂 X'],['xBottom','下臂 X'],['yLeft','左臂 Y'],['yRight','右臂 Y']]){const node=element('input');node.type='number';node.step='any';node.value=String(selected.quadrant[key]);field(ui.gateEditor,label,node,'gate.quadrant.'+key);values[key]=node;}
          const apply=button('应用四个阈值',()=>{const next={...selected.quadrant};for(const key of quadrantFields){const text=String(values[key].value).trim();if(!text||!Number.isFinite(Number(text)))fail('四个象限阈值需要完整有限数值');next[key]=Number(text);}updateGate(selected.id,{quadrant:next});});
          apply.setAttribute('data-merge-apply-quadrant',selected.id);ui.gateEditor.append(apply);
        }
        input(ui.gateDetails,'排除圈内','gateExclude','checkbox',!!selected.exclude,value=>updateGate(selected.id,{exclude:value}));
        if(selected.bounds)selected.bounds.forEach((bounds,axis)=>bounds.forEach((value,edge)=>input(ui.gateDetails,(axis?'Y':'X')+' '+(edge?'max':'min'),'gate.'+axis+'.'+edge,'number',value??'',next=>{const updated=plain(selected.bounds);updated[axis][edge]=next.trim()===''?null:Number(next);updateGate(selected.id,{bounds:updated});})));
        const json=element('textarea');json.value=JSON.stringify(selected,null,2);json.rows=5;json.setAttribute('aria-label','局部门精确几何 JSON');json.setAttribute('data-merge-field','gateGeometry');ui.gateDetails.append(json,button('应用精确边界',()=>{let value;try{value=JSON.parse(json.value);}catch(_){fail('局部门 JSON 无效');}if(value.id!==selected.id)fail('请保留稳定局部门 ID');updateGate(selected.id,value);}));
      }else{ui.gateEditor.setAttribute('data-merge-selected-gate','');ui.gateEditor.append(element('span','merge-analysis-empty','点击图中局部门以选择'));}
      input(ui.exportControls,'包含比例面板','includeProportionPanel','checkbox',m.figureOptions?.includeProportionPanel!==false,value=>setExportOptions({includeProportionPanel:value}));
      ui.add.disabled=m.rows.length>=64;
      }finally{buildingControls=false;}
    }
    function renderSummary(){if(!ui)return;for(const n of [ui.summary,ui.legend,ui.proportions])n.replaceChildren();if(!snapshot)return;
      const selected=model().selectedGateId,table=element('table'),head=element('tr');for(const label of ['样本 / 输入 N',...snapshot.gates.map(g=>(g.name||g.id)+' · n / % 输入')])head.append(element('th',null,label));table.append(head);
      for(const row of snapshot.rows){const tr=element('tr');tr.setAttribute('data-merge-proportion-row',row.rowId);tr.setAttribute('data-merge-visible',String(row.visible));const name=element('th'),swatch=element('span','merge-analysis-swatch');swatch.style.backgroundColor=row.color;swatch.setAttribute('aria-hidden','true');name.append(swatch,element('span',null,row.label+' · N='+row.inputCount));tr.append(name);
        for(const g of row.gates){const td=element('td',g.id===selected?'merge-analysis-selected-proportion':'',g.count+' / '+(g.percent===null?'—':fmt(g.percent)+'%'));td.setAttribute('data-merge-proportion-gate',g.id);td.setAttribute('data-merge-input-n',String(g.inputCount));tr.append(td);}table.append(tr);
        if(row.visible){const item=element('span','merge-analysis-legend-row'),swatch=element('span','merge-analysis-swatch');swatch.style.backgroundColor=row.color;swatch.setAttribute('aria-hidden','true');item.append(swatch,element('span',null,row.label));ui.legend.append(item);}}
      ui.proportions.append(table);
      if(!snapshot.gates.length)ui.proportions.append(element('p','merge-analysis-empty','绘制局部门后显示 n / % 输入'));
      const detailed=element('table'),dh=element('tr');for(const label of ['行 / 输入群体','输入事件','有限','非有限','范围外',...snapshot.gates.map(g=>(g.name||g.id)+' · n / % 输入')])dh.append(element('th',null,label));detailed.append(dh);
      for(const row of snapshot.rows){const tr=element('tr');tr.setAttribute('data-merge-summary-row',row.rowId);for(const value of [row.label,row.inputCount,row.finiteCount,row.nonfiniteCount,row.outsideCount,...row.gates.map(g=>g.count+' / '+(g.percent===null?'—':fmt(g.percent)+'%'))])tr.append(element('td',null,value));detailed.append(tr);}
      ui.summary.append(detailed,element('p',null,'每行分母为该行输入群体全部事件；非有限单独列出且不进入局部门；范围外事件保留统计。'));
      for(const gate of snapshot.inactiveGates||[])ui.summary.append(element('p',null,'未应用局部门 '+gate.id+'：'+(gate.needsReview?'旧 scope 缺失，需重建':'输入/方案/轴/变换已改变')));
      for(const row of snapshot.rows)ui.summary.append(element('p',null,row.label+'：内嵌 '+row.embeddedCount+' / 原始 '+row.totalCount+'；图点 '+row.renderedCount+' / 有限 '+row.finiteCount+'；'+row.provenance.data_state+' / '+(typeof row.provenance.compensation==='string'?row.provenance.compensation:'custom compensation')));
      ui.png.disabled=ui.svg.disabled=ui.csv.disabled=!snapshot.rows.length;}
    function paint(){if(!ui||!snapshot)return;const box=ui.chart.getBoundingClientRect?.()||{},width=box.width>0?box.width:960,height=box.height>0?box.height:420,dpr=(doc.defaultView||root).devicePixelRatio||1;
      for(const c of [ui.canvas,ui.overlay]){c.width=Math.round(width*dpr);c.height=Math.round(height*dpr);const ctx=c.getContext?.('2d');if(ctx?.setTransform)ctx.setTransform(dpr,0,0,dpr,0,0);}
      const ctx=ui.canvas.getContext?.('2d'),settings={...displaySettings(),selectedGateId:model().selectedGateId,includeProportionPanel:false};if(ctx?.clearRect&&ctx?.fillText)map=render(ctx,width,height,snapshot,settings);else map=geometry(snapshot,width,height,settings);paintOverlay();}
    function paintOverlay(){if(!ui)return;const ctx=ui.overlay.getContext?.('2d');if(!ctx?.clearRect)return;const ratio=(doc.defaultView||root).devicePixelRatio||1,width=ui.overlay.width/ratio,height=ui.overlay.height/ratio;ctx.clearRect(0,0,width,height);
      if(drag?.mode==='quadrant'&&snapshot){const linked=new Set(linkedQuadrants(snapshot.gates,drag.gate).map(g=>g.id)),preview={...snapshot,gates:snapshot.gates.map(g=>linked.has(g.id)?{...g,quadrant:{...drag.preview,sector:g.quadrant.sector}}:g)},canvas=ui.canvas.getContext?.('2d'),settings={...displaySettings(),selectedGateId:drag.gate.id,includeProportionPanel:false};map=canvas?.fillText?render(canvas,width,height,preview,settings):geometry(preview,width,height,settings);return;}
      if(!map||!draft.length)return;const settings=displaySettings(),api=root.FacsPlot || (typeof require==='function'?require('./plot.js'):null),style=settings.gatePalette==null?null:api?.gateStyle?.(false,settings.gatePalette);ctx.strokeStyle=style?.stroke || '#405268';ctx.lineWidth=1.5;ctx.setLineDash([4,3]);ctx.beginPath();const points=draft.map(map.toPixel);points.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));if(style?.fill&&points.length>=3){ctx.closePath();ctx.fillStyle=style.fill;ctx.fill();}ctx.stroke();ctx.setLineDash([]);}
    async function refresh(){if(destroyed||committing)return null;let captured;try{
        captured=context();const available=commonChannels(captured.resolved);
        if(!captured.model.x&&available.length){state().ui.mergeAnalysis=normalize({...captured.model,x:available[0]});captured=context();}
        const inputKey=signature({scope:gateScope(captured.model),rows:captured.resolved.map(r=>({rowId:r.row.rowId,entryId:r.row.entryId,sourceId:r.row.sourceId,error:r.error,entry:r.entry?plain(r.entry):null}))});
        if(selectionKey!==inputKey){const selected=captured.model.gates.find(g=>g.id===captured.model.selectedGateId&&matchesScope(g,captured.model));if(captured.model.selectedGateId&&(selectionKey!==null||!selected)){state().ui.mergeAnalysis=normalize({...captured.model,selectedGateId:null});captured=context();}selectionKey=inputKey;draft=[];drag=null;}
      }catch(error){invalidate();if(state().ui.mergeAnalysis)state().ui.mergeAnalysis.selectedGateId=null;if(ui){ui.png.disabled=ui.svg.disabled=ui.csv.disabled=true;ui.summary.replaceChildren();ui.legend.replaceChildren();ui.proportions.replaceChildren();}showError(errorText(error));return null;}
      const {model:m,resolved,key}=captured,common=commonChannels(resolved);if(host)build();
      if(contextKey===key&&contextState===captured.state&&snapshot){if(ui&&!drag&&!draft.length)paint();return snapshot;}
      if(contextKey===key&&contextState===captured.state&&pending)return pending;
      const token=++generation;contextKey=key;contextState=captured.state;snapshot=null;map=null;draft=[];drag=null;clearChart();
      const current=()=>{if(destroyed||token!==generation)return false;try{return state()===captured.state&&context().key===key;}catch(_){return false;}};
      const task=(async()=>{try{
        if(ui){renderControls(m,resolved,common);ui.error.hidden=true;ui.error.textContent='';ui.status.textContent='正在读取全部行的内嵌输入事件…';ui.warning.replaceChildren(...compatibility(resolved).map(t=>element('p',null,t)));ui.png.disabled=ui.svg.disabled=ui.csv.disabled=true;ui.summary.replaceChildren();ui.legend.replaceChildren();ui.proportions.replaceChildren();}
        validateInputs(m,resolved);
        if(!m.x||!common.includes(m.x)||(m.y&&!common.includes(m.y)))fail('请选择全部行共有的精确实际 PnN X/Y；无共同通道时不能合并');
        const inputs=[];
        for(const resolvedRow of resolved){const {row,entry,plan,parent,subset}=resolvedRow;
          const cacheKey=signature({sourceId:row.sourceId,groupId:m.groupId,populationId:m.populationId,branchId:m.branchId,runId:m.runId,parent,subset,x:m.x,y:m.y,plan,entry:plain(entry)});let result;
          try{if(rowData.has(cacheKey))result=rowData.get(cacheKey);else {
              const payload={sampleId:row.sourceId,entryId:row.entryId,groupId:m.groupId,sourceId:row.sourceId,plan:plain(plan),parent,x:m.x,y:m.y||m.x,space:'comp'};
              if(subset)payload.subset={id:subset.id,rootMask:Uint8Array.from(subset.rootMask)};
              result=await opts.request('view',payload);
            }
            if(!current())return null;cacheResult(cacheKey,result);inputs.push({...resolvedRow,result});
          }catch(error){if(!current())return null;fail(row.rowId+'：'+errorText(error));}}
        if(!current())return null;const output=computeSnapshot(m,inputs,{generation:token});if(!current())return null;snapshot=output;
        if(ui){ui.status.textContent='已计算 '+output.rows.length+' 行；'+(m.y?'二维共同坐标':'直方图共同 bins')+'；全部内嵌输入事件计数';renderSummary();paint();}return output;
      }catch(error){if(current()){snapshot=null;showError(errorText(error));if(ui){ui.status.textContent='合并绘图暂不可用；全部行须有效';ui.png.disabled=ui.svg.disabled=ui.csv.disabled=true;}}return null;}finally{if(token===generation)pending=null;}})();
      pending=task;return task;
    }
    function mount(container){if(destroyed)return null;if(!container||typeof container.append!=='function')fail('mount 需要 DOM 容器');if(host!==container){unmount();host=container;build();}else if(ui&&!container.contains(ui.root)){unmount();host=container;build();}void refresh();return ui.root;}
    function unmount(){generation++;pending=null;contextKey=null;snapshot=null;rowData.clear();draft=[];drag=null;map=null;resizeObserver?.disconnect();resizeObserver=null;clearListeners();ui?.root.remove();ui=null;host=null;}
    function destroy(){if(destroyed)return;unmount();destroyed=true;}
    function setInputContext(patch){return mutate(m=>{
      const p=plain(patch);for(const key of Object.keys(p))if(!['groupId','populationId','viewId','viewSignature','view','branchId','runId'].includes(key))fail('不支持的共享输入字段 '+key);
      if(m.needsReview&&(!own(p,'groupId')||!own(p,'populationId')))fail('needsReview 需要明确选择共享分组和群体');
      const next={groupId:m.groupId,populationId:m.populationId,branchId:m.branchId,runId:m.runId,viewId:m.viewId,view:m.view,...p};
      if(next.groupId!==m.groupId&&!own(p,'branchId'))fail('更改分组时请明确指定 branchId/runId（普通输入设为 null）');
      if(!!next.branchId!==!!next.runId)fail('subset branch/run 必须同时指定');
      if(own(p,'view')||next.groupId!==m.groupId||next.populationId!==m.populationId||next.branchId!==m.branchId||next.runId!==m.runId){
        const display=displayContext({...next,view:p.view??{},viewId:own(p,'viewId')?p.viewId:null,viewSignature:p.viewSignature});
        Object.assign(next,display);Object.assign(m,viewFields(display.view));
      }else if(own(p,'viewSignature'))next.viewSignature=p.viewSignature;
      for(const key of ['groupId','populationId','branchId','runId','viewId','viewSignature','view'])if(own(next,key))m[key]=next[key];
      m.needsReview=false;m.selectedGateId=null;
    },'已更新合并共享输入；请审阅全部样本行');}
    function rowEntry(m,p,automatic=false){
      const entry=own(p,'entryId')?(p.entryId?entries().find(e=>e.id===p.entryId):null):automatic?entries().find(e=>e.groupId===m.groupId&&!m.rows.some(r=>r.entryId===e.id)):null;
      if(p.entryId&&!entry)fail('所选样本不存在');if(entry&&entry.groupId!==m.groupId)fail('样本不属于共享分组');
      if(own(p,'sourceId')&&p.sourceId!==(entry?.sourceId??null))fail('sourceId 必须匹配所选 entry');return entry;
    }
    function rowPatch(patch){const p=plain(patch);for(const key of Object.keys(p))if(!['entryId','sourceId','color','visible'].includes(key))fail('不能设置合并行字段 '+key+'；分组/群体由共享输入控制');return p;}
    function addRow(patch={}){let result;mutate(m=>{if(m.rows.length>=64)fail('最多 64 行');const p=rowPatch(patch),entry=rowEntry(m,p,true);
      m.selectedGateId=null;result=nextId('merge-row-',m.rows.map(r=>r.rowId));m.rows.push({rowId:result,entryId:entry?.id||null,sourceId:entry?.sourceId||null,color:p.color||palette[m.rows.length%palette.length],visible:p.visible!==false});},'已添加合并绘图行');return result;}
    function removeRow(rowId){return mutate(m=>{if(m.rows.length===1)fail('至少保留一行');if(!m.rows.some(r=>r.rowId===rowId))fail('合并行不存在');m.rows=m.rows.filter(r=>r.rowId!==rowId);m.selectedGateId=null;},'已移除合并绘图行');}
    function updateRow(rowId,patch){return mutate(m=>{const row=m.rows.find(r=>r.rowId===rowId);if(!row)fail('合并行不存在');const p=rowPatch(patch);
      if(own(p,'entryId')){const entry=rowEntry(m,p);row.entryId=entry?.id||null;row.sourceId=entry?.sourceId||null;m.selectedGateId=null;}
      else if(own(p,'sourceId')&&p.sourceId!==row.sourceId)fail('来源必须通过 entry 选择');
      for(const key of ['color','visible'])if(own(p,key))row[key]=p[key];},'已更新合并绘图行');}
    function setDisplay(patch){return mutate(m=>{const p=plain(patch);for(const key of Object.keys(p))if(!['x','y','transforms','ranges','bins','histMode','maxPoints','seed'].includes(key))fail('不支持的显示参数 '+key);if(['x','y','transforms'].some(key=>own(p,key)&&signature(p[key])!==signature(m[key])))m.selectedGateId=null;Object.assign(m,p);
      m.view={...m.view,...viewFields(m),type:m.y?'dots':'histogram'};m.viewId=null;m.viewSignature=signature(m.view);
    },'已更新合并绘图共同显示参数');}
    function setTool(value){const m=model(),allowed=m.y?['select','rectangle','polygon','freehand','ellipse','exclude','quadrant']:['select','range','exclude','bisect'];if(!allowed.includes(value))fail('当前维度不支持该局部工具；不支持追踪');tool=value;cancelDraft();if(ui)for(const b of ui.tools.children)b.setAttribute('aria-pressed',String(b.getAttribute('data-merge-tool')===tool));return tool;}
    function addGate(shape){const captured=context();validateInputs(captured.model,captured.resolved);if(!getSnapshot())fail('先等待有效共享输入计算完成');let result;
      mutate(m=>{if(!m.x)fail('先选择共同显示轴');result=nextId('merge-gate-',m.gates.map(g=>g.id));const gate={id:result,name:'局部门 '+(m.gates.length+1),color:'#4f5260',...plain(shape),id:result,axes:gateScope(captured.model)};compileGate(gate);m.gates.push(gate);m.selectedGateId=result;},'已添加合并局部显示门；组方案保持原样');return result;}
    function updateGate(gateId,patch){const previous=model().gates.find(g=>g.id===gateId);if(previous?.type==='quadrant'&&!liveGate(gateId))fail('象限输入正在更新或 scope 已过期，请刷新后重试');return mutate(m=>{const at=m.gates.findIndex(g=>g.id===gateId);if(at<0)fail('局部门不存在');const p=plain(patch),original=m.gates[at];if(own(p,'axes')&&signature(p.axes)!==signature(original.axes??null))fail('局部门 scope 不可重绑；请在有效共享输入重建');
      const gate={...original,...p};if(gate.id!==gateId)fail('局部门 ID 必须稳定');
      if(original.type==='quadrant'){
        if(gate.type!=='quadrant'||signature(gate.ui_group??null)!==signature(original.ui_group??null)||gate.quadrant?.sector!==original.quadrant.sector)fail('请保留象限类型、关联组和稳定 sector');
        gate.quadrant=plain(quadrant().normalize(gate.quadrant));compileGate(gate);
        const linked=new Set(linkedQuadrants(m.gates,original).map(g=>g.id));
        m.gates=m.gates.map(member=>{if(!linked.has(member.id))return member;const next=member.id===gateId?gate:{...member,quadrant:{...gate.quadrant,sector:member.quadrant.sector}};compileGate(next);return next;});
      }else{compileGate(gate);m.gates[at]=gate;}},'已更新合并局部门');}
    function liveGate(gateId){const current=getSnapshot();if(!current||!gateId)return null;const captured=context(),gate=current.gates.find(g=>g.id===gateId);return gate&&matchesScope(gate,captured.model)?gate:null;}
    function removeGate(gateId){return mutate(m=>{m.gates=m.gates.filter(g=>g.id!==gateId);if(m.selectedGateId===gateId)m.selectedGateId=null;},'已删除合并局部门');}
    function clearGates(){return mutate(m=>{m.gates=[];m.selectedGateId=null;},'已清除合并局部门');}
    function selectGate(gateId){if(gateId&&!liveGate(gateId))return false;if(model().selectedGateId===(gateId||null))return true;return mutate(m=>{m.selectedGateId=gateId||null;},gateId?'已选择合并局部门':'已清除合并局部门选择');}
    function coordinate(event){if(!map||!ui)return null;const rect=ui.overlay.getBoundingClientRect(),width=ui.overlay.width/((doc.defaultView||root).devicePixelRatio||1),height=ui.overlay.height/((doc.defaultView||root).devicePixelRatio||1),p=[(event.clientX-rect.left)*width/(rect.width||width),(event.clientY-rect.top)*height/(rect.height||height)],r=map.rect;if(p[0]<r.left||p[0]>r.right||p[1]<r.top||p[1]>r.bottom)return null;return {pixel:p,value:map.fromPixel(p)};}
    function segmentDistance(p,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy,t=length?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length)):0;return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);}
    function quadrantControl(p){const selected=model().selectedGateId,group=map?.quadrantGroups?.find(g=>g.gates.some(gate=>gate.id===selected));if(!group)return null;const gate=group.gates.find(g=>g.id===selected),controls=map.quadrantControls||[],center=controls.find(c=>c.arm==='all');
      if(center&&Math.hypot(p.pixel[0]-center.pixel[0],p.pixel[1]-center.pixel[1])<=9)return {gate,arm:'all'};
      for(const control of controls)if(control.arm!=='all'&&Math.hypot(p.pixel[0]-control.pixel[0],p.pixel[1]-control.pixel[1])<=9)return {gate,arm:control.arm};
      const arm=(group.arms||[]).find(a=>segmentDistance(p.pixel,map.toPixel(a.a),map.toPixel(a.b))<=6);return arm?{gate,arm:arm.id}:null;}
    function pointerDown(event){if(event.button!==undefined&&event.button!==0)return;const p=coordinate(event);if(!getSnapshot())return;event.preventDefault();ui.overlay.focus();if(!p){cancelDraft();selectGate(null);return;}
      const control=quadrantControl(p);if(control){drag={mode:'quadrant',gate:plain(control.gate),arm:control.arm,start:p.value,last:p.value,pixel:p.pixel,pointerId:event.pointerId,preview:plain(control.gate.quadrant)};draft=[];try{ui.overlay.setPointerCapture?.(event.pointerId);}catch(_){}paintOverlay();return;}
      if(tool==='select'){const gate=snapshot.gates.filter(g=>matchesScope(g,context().model)).slice().reverse().find(g=>compileGate({...g,exclude:false})(p.value[0],p.value[1]));if(gate){if(gate.type==='quadrant'){selectGate(gate.id);return;}drag={mode:'move',gate:plain(gate),start:p.value,last:p.value,pixel:p.pixel,pointerId:event.pointerId};draft=gateVertices(gate,snapshot).slice();try{ui.overlay.setPointerCapture?.(event.pointerId);}catch(_){}paintOverlay();}else{cancelDraft();selectGate(null);}return;}
      if(tool==='polygon'){if(draft.length>=3&&Math.hypot(...map.toPixel(draft[0]).map((v,i)=>v-p.pixel[i]))<8){finishPolygon();return;}if(draft.length<2048)draft.push(p.value);paintOverlay();return;}
      if(tool==='quadrant'||tool==='bisect'){threshold(tool,p.value);return;}
      drag={start:p.value,last:p.value,pixel:p.pixel,pointerId:event.pointerId};draft=[p.value];try{ui.overlay.setPointerCapture?.(event.pointerId);}catch(_){} }
    function translatedGate(gate,delta){const next=plain(gate);if(next.bounds)next.bounds=next.bounds.map((b,i)=>b.map(v=>v===null?null:v+delta[i]));if(next.vertices)next.vertices=next.vertices.map(p=>p.map((v,i)=>v+delta[i]));if(next.center)next.center=next.center.map((v,i)=>v+delta[i]);return next;}
    function pointerMove(event){if(!drag)return;if(!getSnapshot()){cancelDraft();return;}const p=coordinate(event);if(!p)return;event.preventDefault();drag.last=p.value;if(drag.mode==='quadrant'){try{drag.preview=plain(quadrant().move(drag.gate.quadrant,drag.arm,p.value[0]-drag.start[0],p.value[1]-drag.start[1]));paintOverlay();}catch(error){cancelDraft();showError(errorText(error));}return;}if(drag.mode==='move'){const moved=translatedGate(drag.gate,[p.value[0]-drag.start[0],p.value[1]-drag.start[1]]);draft=gateVertices(moved,snapshot).slice();paintOverlay();return;}if(tool==='freehand'||(tool==='exclude'&&model().y)){const last=map.toPixel(draft[draft.length-1]);if(Math.hypot(p.pixel[0]-last[0],p.pixel[1]-last[1])>=2&&draft.length<2048)draft.push(p.value);}else if(tool==='ellipse'){const dx=p.value[0]-drag.start[0],dy=p.value[1]-drag.start[1],rx=Math.hypot(dx,dy)/2,ry=rx*.45,theta=Math.atan2(dy,dx),c=Math.cos(theta),s=Math.sin(theta),a=rx*rx,b=ry*ry;if(rx>0)draft=ellipseVertices({center:[(drag.start[0]+p.value[0])/2,(drag.start[1]+p.value[1])/2],covariance:[[a*c*c+b*s*s,(a-b)*s*c],[(a-b)*s*c,a*s*s+b*c*c]]});}
      else{const a=drag.start,b=p.value;draft=model().y?[[a[0],a[1]],[b[0],a[1]],[b[0],b[1]],[a[0],b[1]],a]:[[a[0],snapshot.yRange[0]],[b[0],snapshot.yRange[0]],[b[0],snapshot.yRange[1]],[a[0],snapshot.yRange[1]],a];}paintOverlay();}
    function pointerUp(event){if(!drag)return;if(!getSnapshot()){cancelDraft();showError('合并输入已改变，本次未提交手势；请刷新后重试');return;}const p=coordinate(event),d=drag;drag=null;try{ui.overlay.releasePointerCapture?.(event.pointerId);}catch(_){}if(p)d.last=p.value;const a=d.start,b=d.last,m=model();try{
      if(d.mode==='quadrant'){const next=quadrant().move(d.gate.quadrant,d.arm,b[0]-a[0],b[1]-a[1]);if(signature(next)!==signature(d.gate.quadrant))updateGate(d.gate.id,{quadrant:next});else paint();}
      else if(d.mode==='move'){if(a[0]!==b[0]||a[1]!==b[1])updateGate(d.gate.id,translatedGate(d.gate,[b[0]-a[0],b[1]-a[1]]));else selectGate(d.gate.id);}
      else if(tool==='freehand'||(tool==='exclude'&&m.y)){if(draft.length>=3){const vertices=simplify(draft,map),pixels=vertices.map(map.toPixel),area=Math.abs(pixels.reduce((sum,p,i)=>{const q=pixels[(i+1)%pixels.length];return sum+p[0]*q[1]-q[0]*p[1];},0))/2;if(area>=4)addGate({type:'polygon',vertices,exclude:tool==='exclude'});}}
      else if(tool==='ellipse'){const dx=b[0]-a[0],dy=b[1]-a[1],rx=Math.hypot(dx,dy)/2,ry=rx*.45,t=Math.atan2(dy,dx),c=Math.cos(t),s=Math.sin(t),u=rx*rx,v=ry*ry;if(rx>0)addGate({type:'ellipse',center:[(a[0]+b[0])/2,(a[1]+b[1])/2],covariance:[[u*c*c+v*s*s,(u-v)*s*c],[(u-v)*s*c,u*s*s+v*c*c]],distance_square:1});}
      else if(a[0]!==b[0]&&(!m.y||a[1]!==b[1]))addGate({type:m.y?'rectangle':'range',bounds:[[Math.min(a[0],b[0]),Math.max(a[0],b[0])],...(m.y?[[Math.min(a[1],b[1]),Math.max(a[1],b[1])]]:[])],exclude:tool==='exclude'});
      }catch(error){showError(errorText(error));}draft=[];paintOverlay();}
    function simplify(points,mapping){const pixel=points.map(mapping.toPixel),kept=new Set([0,points.length-1]),work=[[0,points.length-1]];while(work.length){const [start,end]=work.pop(),a=pixel[start],b=pixel[end],dx=b[0]-a[0],dy=b[1]-a[1],len=dx*dx+dy*dy;let far=1.5*1.5,index=-1;for(let i=start+1;i<end;i++){const p=pixel[i],t=len?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/len)):0,d=(p[0]-a[0]-t*dx)**2+(p[1]-a[1]-t*dy)**2;if(d>far){far=d;index=i;}}if(index>=0){kept.add(index);work.push([start,index],[index,end]);}}const result=[...kept].sort((a,b)=>a-b).map(i=>points[i]);return result.length>=3?result:points.slice(0,3);}
    function finishPolygon(){if(draft.length<3){cancelDraft();return;}if(!getSnapshot()){cancelDraft();showError('合并输入已改变，本次未提交多边形；请刷新后重试');return;}const vertices=draft.slice();draft=[];try{addGate({type:'polygon',vertices});}catch(error){showError(errorText(error));}}
    function cancelDraft(){const quadrantDrag=drag?.mode==='quadrant';drag=null;draft=[];if(quadrantDrag){if(getSnapshot())paint();else clearChart();}else paintOverlay();}
    function threshold(kind,p){const captured=context();validateInputs(captured.model,captured.resolved);if(!getSnapshot())fail('先等待有效共享输入计算完成');mutate(m=>{
      if(kind==='quadrant'){
        const group={id:nextId('merge-quadrant-',m.gates.map(g=>g.ui_group?.id)),type:'quadrant',version:1};
        for(const sector of ['--','+-','-+','++']){const gate={id:nextId('merge-gate-',m.gates.map(g=>g.id)),name:'象限 '+sector[0]+' / '+sector[1],type:'quadrant',axes:gateScope(captured.model),ui_group:{...group},quadrant:plain(quadrant().normalize({version:1,xTop:p[0],xBottom:p[0],yLeft:p[1],yRight:p[1],sector})),color:'#4f5260'};compileGate(gate);m.gates.push(gate);}
      }else for(const xp of [false,true]){const gate={id:nextId('merge-gate-',m.gates.map(g=>g.id)),name:'二分 '+(xp?'+':'−'),type:'rectangle',axes:gateScope(captured.model),bounds:[[xp?p[0]:null,xp?null:p[0]],...(m.y?[[null,p[1]]]:[])],color:'#4f5260'};compileGate(gate);m.gates.push(gate);}
      m.selectedGateId=m.gates[m.gates.length-1].id;},'已创建平级阈值局部门；分母为各行输入');}
    function getSnapshot(){if(!snapshot)return null;try{if(state()!==contextState||context().key!==contextKey)return null;}catch(_){return null;}return snapshot;}
    function exportSettings(options={}){const p=plain(options);if(!record(p))fail('导出 options 必须为对象');for(const key of Object.keys(p))if(!['includeProportionPanel','selectedGateId','width','selectedGateEmphasis','dark','gatePalette'].includes(key))fail('不支持的导出参数 '+key);
      if(own(p,'includeProportionPanel')&&typeof p.includeProportionPanel!=='boolean')fail('includeProportionPanel 必须为勾选状态');if(own(p,'selectedGateEmphasis')&&typeof p.selectedGateEmphasis!=='boolean')fail('selectedGateEmphasis 必须为勾选状态');if(own(p,'width'))integer(p.width,'导出宽度',200,10000);
      const m=model(),selected=own(p,'selectedGateId')?p.selectedGateId:m.selectedGateId;if(selected!=null)id(selected,'selectedGateId');return frozen({width:1200,includeProportionPanel:m.figureOptions?.includeProportionPanel!==false,selectedGateEmphasis:false,...displaySettings(),...p,selectedGateId:selected||null});}
    function setExportOptions(options){const p=plain(options);if(!record(p)||Object.keys(p).some(key=>key!=='includeProportionPanel')||(own(p,'includeProportionPanel')&&typeof p.includeProportionPanel!=='boolean'))fail('figureOptions 需要可选 includeProportionPanel 勾选状态');return mutate(m=>{m.figureOptions={...m.figureOptions,...p};},'已更新合并图导出选项');}
    async function exportCSV(){const captured=getSnapshot();if(!captured)fail('合并绘图正在更新或结果已过期，请等待后导出');if(typeof opts.download!=='function')fail('缺少 download callback');const name=safeFilename('merged_'+captured.x+'_'+(captured.y||'histogram'))+'.csv',text=figure().csv(captured);opts.download(text,'text/csv;charset=utf-8',name);return {snapshot:captured,value:text,type:'text/csv;charset=utf-8',filename:name};}
    async function exportFigure(kind,options={}){if(!['png','svg'].includes(kind))fail('仅支持 PNG/SVG');const captured=getSnapshot();if(!captured)fail('合并绘图正在更新或结果已过期，请等待后导出');if(typeof opts.download!=='function')fail('缺少 download callback');
      const settings=exportSettings(options),size=frozen(plain(figure().exportSize(captured,settings))),name=safeFilename('merged_'+captured.x+'_'+(captured.y||'histogram'))+'.'+kind,text=svg(captured,size.width,size.height,settings);
      if(kind==='svg'){opts.download(text,'image/svg+xml',name);return {snapshot:captured,options:settings,value:text,type:'image/svg+xml',filename:name};}
      const win=doc.defaultView||root,ImageClass=win.Image||root.Image,URLApi=win.URL||root.URL,BlobClass=win.Blob||root.Blob;if(!ImageClass||!URLApi?.createObjectURL||!BlobClass)fail('当前浏览器缺少 PNG 图像编码能力');
      const image=new ImageClass(),url=URLApi.createObjectURL(new BlobClass([text],{type:'image/svg+xml'}));try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('合并图像生成失败'));image.src=url;});const canvas=doc.createElement('canvas');canvas.width=size.width*2;canvas.height=size.height*2;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,canvas.width,canvas.height);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob)fail('PNG 编码失败');if(destroyed)return null;opts.download(blob,'image/png',name);return {snapshot:captured,options:settings,value:blob,type:'image/png',filename:name};}finally{URLApi.revokeObjectURL(url);}}

    return {mount,unmount,destroy,refresh,open:mount,close:unmount,addRow,removeRow,updateRow,setInputContext,setDisplay,setTool,addGate,updateGate,removeGate,clearGates,getSnapshot,exportFigure,exportCSV,setExportOptions,getState:()=>plain(model())};
  }
  const api={create,normalize,resolveRows,commonChannels,compatibility,compatibilityReport,validateInputs,scopedModel,gateScope,matchesScope,compileGate,evaluateGate,computeSnapshot,sampleIndices,signature,safeFilename,svg,render,geometry};
  root.FacsMergeAnalysis=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
