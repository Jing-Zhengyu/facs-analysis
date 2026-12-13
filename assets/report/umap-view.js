/* UMAP PlotViews live outside ordinary FCS plans. Browser: FacsUmapView.
 * CommonJS: require('./umap-view.js'). No DOM is accessed until create/mount.
 * create({getRuns,getState,getGateModel,saveGateModel,getSources?,getGroups?,
 *   document?,notify?,download?,renderPlot?}) -> {render,mount,unmount,destroy,
 *   createConfig,resolveRun}. mount(container,config,{panelId,onViewChange,
 *   onNavigate,onSelectionChanged,mode:'panel'|'single'|'dialog',onEnterSubset,
 *   onOpenNumeric,onEnterClusterSubset}) owns an isolated UMAP editor.
 *   panel/single build only the canvas; detailed controls/statistics are lazy
 *   dialog-only. getEvaluation({full:false}) returns frozen run-row counts/masks;
 *   getSelection({details:false}) returns row/event identities and counts only.
 *   getGeneration? plus view.invalidate()/render() recheck owner revisions.
 *   onEnterClusterSubset({runId,parentGateId,clusterIds,entryId,sourceId,groupId})
 *   requests an atomic owner transaction and never creates a cluster gate here.
 *   The app supplies the common toolbar and the advanced owner supplies dialogs.
 * saveGateModel(runId,next,{reason,panelId}) and onViewChange(config,context)
 * are synchronous owner commits; this module never writes a group plan.
 */
(function (root) {
  'use strict';
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const unsafe = new Set(['__proto__','prototype','constructor']);
  const colors = new Set(['cluster','marker','sample','group']);
  const tools = new Set(['select','pan','rectangle','polygon','freehand','ellipse','exclude','quadrant']);
  function fail(text) { throw new Error('UMAP PlotView: ' + text); }
  function record(v,label) {
    if (!v || typeof v !== 'object' || Array.isArray(v) || ArrayBuffer.isView(v)) fail(label + ' must be a plain object');
    const p = Object.getPrototypeOf(v);
    if (p !== null && Object.getPrototypeOf(p) !== null) fail(label + ' must be a plain object');
    return v;
  }
  function field(v,k) {
    const d = Object.getOwnPropertyDescriptor(v,k);
    if (!d) return undefined;
    if (!own(d,'value')) fail(k + ' must not be an accessor');
    return d.value;
  }
  function json(v,seen = new Set()) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (ArrayBuffer.isView(v) && typeof v.length === 'number') return Array.from(v,item=>json(item,seen));
    if (!v || typeof v !== 'object' || seen.has(v)) fail('finite JSON data required');
    if (!Array.isArray(v)) record(v,'snapshot');
    seen.add(v); const out = Array.isArray(v) ? [] : {};
    const keys = Array.isArray(v) ? Array.from({length:v.length},(_,i)=>String(i)) : Object.keys(v);
    for (const k of keys) {
      if (unsafe.has(k)) fail('unsafe field');
      const value = field(v,k);
      if (value === undefined && !Array.isArray(v)) continue;
      out[k] = json(value,seen);
    }
    seen.delete(v); return out;
  }
  function id(v,label) { if (typeof v !== 'string' || !v.trim() || unsafe.has(v)) fail(label + ' must be a nonempty safe string'); return v; }
  function range(v,label) {
    if (!Array.isArray(v) || v.length !== 2) fail(label + ' needs two ascending finite numbers');
    const a=field(v,'0'),b=field(v,'1');
    if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b) || a >= b) fail(label + ' needs two ascending finite numbers');
    return [a,b];
  }
  function viewport(v) {
    if (v == null) return {xRange:null,yRange:null};
    record(v,'viewport'); const x=field(v,'xRange'),y=field(v,'yRange');
    if ((x == null) !== (y == null)) fail('viewport ranges must be supplied together');
    return x == null ? {xRange:null,yRange:null} : {xRange:range(x,'xRange'),yRange:range(y,'yRange')};
  }
  function normalizeConfig(input) {
    record(input,'config'); if (field(input,'kind') !== 'umap') fail('kind must be umap');
    const gateId=field(input,'gateId'), colorBy=field(input,'colorBy') ?? 'cluster', marker=field(input,'marker');
    if (!colors.has(colorBy)) fail('unknown colorBy');
    const out={kind:'umap',runId:id(field(input,'runId'),'runId'),gateId:gateId == null || gateId === 'root' ? null : id(gateId,'gateId'),
      viewport:viewport(field(input,'viewport')),colorBy,marker:marker == null || marker === '' ? null : id(marker,'marker')};
    if (out.colorBy === 'marker' && !out.marker) fail('marker color requires a saved marker');
    for (const k of ['sourceId','entryId','groupId']) { const value=field(input,k); if(value!==undefined)out[k]=id(value,k); }
    const origin=field(input,'origin');
    if (origin !== undefined) {
      record(origin,'origin'); out.origin={};
      for (const k of ['runId','entryId','groupId','sourceId','sourceSha256','planSignature','sourceSignature']) {
        const value=field(origin,k); if (value !== undefined) out.origin[k]=value == null ? null : id(value,'origin.'+k);
      }
      for (const k of ['representation','eventCount']) { const value=field(origin,k); if (value !== undefined) out.origin[k]=json(value); }
    }
    return out;
  }
  function dependency(name,file) {
    if (root[name]) return root[name];
    if (typeof require === 'function') return require('./'+file);
    fail(name + ' is unavailable');
  }
  const advanced=()=>dependency('FacsAdvanced','advanced.js');
  const gateModel=()=>dependency('FacsEmbeddingGates','embedding-gates.js');
  const groupUmap=()=>dependency('FacsGroupUmap','group-umap.js');
  const geometryCore=()=>dependency('FacsWorkbenchCore','workbench-core.js');
  const quadrantCore=()=>dependency('FacsQuadrant','quadrant.js');
  const plotApi=()=>dependency('FacsPlot','plot.js');
  const isGroupRun=run=>run?.version===2 || run?.scope==='group';
  const stable=v=>advanced().planSignature(v);
  function projectionConfig(run,config) {
    if(!isGroupRun(run)) {
      for(const k of ['sourceId','groupId','entryId'])if(config[k]!==undefined&&config[k]!==run[k])fail('legacy run has fixed '+k);
      return config;
    }
    const entries=groupUmap().entriesOf(run),groupId=config.groupId ?? run.groupId;
    if(groupId!==run.groupId)fail('selected group does not belong to run');
    let entry=config.entryId===undefined?null:entries.find(e=>(e.entryId ?? e.id)===config.entryId);
    if(config.entryId!==undefined&&!entry)fail('selected entry is not a declared run member');
    if(!entry)entry=entries.find(e=>config.sourceId===undefined||e.sourceId===config.sourceId);
    if(!entry||config.sourceId!==undefined&&entry.sourceId!==config.sourceId)fail('selected source/entry is not a declared run member');
    return {...config,sourceId:entry.sourceId,entryId:entry.entryId ?? entry.id,groupId};
  }
  function plotSettings(run,cfg,options={}) {
    return advanced().plotOptions(run,cfg.colorBy,cfg.marker,{...(isGroupRun(run)?{sourceId:cfg.sourceId}:{}),...options});
  }
  function channelLabel(run,pnn) {
    return groupUmap().channelLabel(run,pnn);
  }
  function comparableRepresentation(value) {
    if (!value) return null;
    const result=json(value);
    if (result.scope === 'all' && result.event_count === result.total_count) {
      delete result.seed; delete result.sampling; if (Array.isArray(result.channels)) result.channels.sort();
    }
    return result;
  }
  function runOrigin(run) {
    const p=run.provenance || {}, source=p.source || {};
    if(isGroupRun(run)) {
      const signature=stable({sources:run.sources,entries:run.entries});
      for(const value of [run.sourceSignature,p.sourceSignature])if(value!==undefined&&value!==signature)fail('run source snapshot/signature mismatch');
      return {runId:run.id,groupId:run.groupId,planSignature:run.planSignature || p.planSignature || (p.plan?stable(p.plan):null),sourceSignature:signature};
    }
    return {entryId:run.entryId ?? p.entryId ?? null,groupId:run.groupId ?? p.groupId ?? null,sourceId:run.sourceId ?? p.sourceId ?? p.sampleId ?? null,
      sourceSha256:source.sha256 || p.sourceSha256 || null,representation:p.representation || source.representation || null,
      eventCount:p.report_embedded_count ?? p.available_count ?? p.representation?.event_count ?? source.representation?.event_count ?? null,
      planSignature:run.planSignature || p.planSignature || (p.plan ? stable(p.plan) : null),sourceSignature:run.sourceSignature || p.sourceSignature || null};
  }
  function validateRun(run) {
    record(run,'run'); id(run.id,'run.id'); id(run.groupId,'run.groupId');
    if(isGroupRun(run)) {
      groupUmap().validateRun(run);
      if(run.status && run.status!=='completed'||run.phase && run.phase!=='completed')fail('run is not completed');
      if(run.planSignature&&run.provenance?.planSignature&&run.planSignature!==run.provenance.planSignature)fail('run plan provenance mismatch');
      if(run.provenance?.plan&&run.planSignature&&stable(run.provenance.plan)!==run.planSignature)fail('run plan snapshot mismatch');
      return run;
    }
    id(run.sourceId,'run.sourceId');
    if (run.status && run.status !== 'completed' || run.phase && run.phase !== 'completed') fail('run is not completed');
    const coords=run.coordinates, indices=run.eventIndices;
    if (!Array.isArray(coords) || coords.length < 1 || coords.length > 20000 || coords.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))) fail('invalid saved coordinates');
    if (!Array.isArray(indices) || indices.length !== coords.length || indices.some(i=>!Number.isSafeInteger(i)||i<0) || new Set(indices).size !== indices.length) fail('invalid saved event indices');
    for (const k of ['sourceId','groupId','entryId']) if (run.provenance?.[k] != null && run[k] != null && run.provenance[k] !== run[k]) fail('run provenance mismatch: '+k);
    if (run.planSignature && run.provenance?.planSignature && run.planSignature !== run.provenance.planSignature) fail('run plan provenance mismatch');
    if (run.provenance?.plan && run.planSignature && stable(run.provenance.plan) !== run.planSignature) fail('run plan snapshot mismatch');
    return run;
  }
  function createConfig(run,overrides={}) {
    validateRun(run);
    const config=projectionConfig(run,normalizeConfig({kind:'umap',runId:run.id,gateId:null,colorBy:'cluster',marker:null,...json(overrides),origin:runOrigin(run)}));
    const options=plotSettings(run,config);
    if(overrides.viewport===undefined)config.viewport={xRange:options.xRange,yRange:options.yRange};
    return normalizeConfig(config);
  }
  function resolvePrepared(prepared,input,options={}) {
    const run=prepared.run,config=projectionConfig(run,normalizeConfig(input)),origin=runOrigin(run),requested=config.origin || {};
    for(const k of Object.keys(requested)){
      const a=requested[k],b=origin[k];
      if(a!=null&&(b==null||(typeof a==='object'?stable(comparableRepresentation(a))!==stable(comparableRepresentation(b)):a!==b)))fail('saved run/source origin mismatch: '+k);
    }
    const selectedSourceId=config.sourceId ?? run.sourceId;
    let source=options.source || null;
    if(!source&&Array.isArray(options.sources)){
      const found=options.sources.filter(s=>(s.id || s.sourceId)===selectedSourceId);
      if(found.length>1)fail('duplicate source identity');source=found[0] || null;
    }
    if(source&&(source.id || source.sourceId)!==selectedSourceId)fail('sourceId mismatch; current sample fallback is forbidden');
    const verified=gateModel().evaluateRows(prepared,{sourceId:selectedSourceId}),sourceStatus=verified.sourceStatusBySource?.[selectedSourceId] ?? verified.sourceStatus;
    if(sourceStatus==='mismatch')fail('source representation mismatch');
    let stale=false;
    if(Array.isArray(options.groups)){
      const group=options.groups.find(g=>g.id===run.groupId);
      stale=!group||!group.plan||!origin.planSignature||stable(group.plan)!==origin.planSignature;
    }
    if(options.planSignature!==undefined)stale=options.planSignature!==origin.planSignature;
    const editable=sourceStatus==='available'&&!stale;
    const message=stale?'方案已变化 · 历史结果仅查看':sourceStatus==='unverified'?'此历史结果未保存来源表示 · 保留坐标和 marker，仅查看':sourceStatus!=='available'?'原嵌入来源不可用 · 保留坐标和 marker，仅查看':'本次运行局部门控；百分比以 run 或局部父门为分母';
    return {valid:true,editable,run,source,sourceStatus,stale,message,config,origin};
  }
  function prepareView(runs,input,options={}) {
    const config=normalizeConfig(input),candidates=(Array.isArray(runs)?runs:[]).filter(run=>run?.id===config.runId);
    if(candidates.length!==1)fail(candidates.length?'UMAP runId 重复':'UMAP 运行已不存在；不会套用当前样本');
    const original=candidates[0],savedModel=options.gateModel!==undefined?options.gateModel:options.gateStore?.version?options.gateStore:options.gateStore?.[original.id];
    // Only this module creates contexts. No public "validated" option can bypass
    // the numerical owner's source/run/model validation.
    const prepared=gateModel().prepare(original,savedModel,{...(options.sources!==undefined?{sources:options.sources}:{}),...(options.source?{source:options.source}:{}),runId:config.runId});
    const resolution=resolvePrepared(prepared,config,options),run=prepared.run;
    const projection=isGroupRun(run)?gateModel().projectRows(prepared,resolution.config.sourceId):run;
    const rows=projection.projection?.runRowIndices ?? run.coordinates.map((_,i)=>i);
    const ranges=isGroupRun(run)?projection.plotOptions:null;
    const padded=values=>{let lo=Infinity,hi=-Infinity;for(const v of values){lo=Math.min(lo,v);hi=Math.max(hi,v);}const pad=(hi/2-lo/2)*.12||Math.max(1,Math.abs(lo)*.06);return [Number.isFinite(lo-pad)?lo-pad:lo,Number.isFinite(hi+pad)?hi+pad:hi];};
    const x=projection.coordinates.map(p=>p[0]),y=projection.coordinates.map(p=>p[1]);
    return {prepared,resolution,original,run,model:prepared.model,projection,rowIndices:rows,evaluation:gateModel().evaluateRows(prepared,{sourceId:resolution.config.sourceId ?? run.sourceId}),
      x,y,xRange:ranges?.xRange?.slice() ?? padded(x),yRange:ranges?.yRange?.slice() ?? padded(y),colorCache:new Map(),displayMasks:new Map()};
  }
  function resolveRun(runs,input,options={}) {
    try{return prepareView(runs,input,options).resolution;}
    catch(error){return {valid:false,editable:false,run:null,source:null,stale:true,message:error.message};}
  }
  function canUseAttachment(attachment) { return !!attachment && attachment.status === 'completed' && attachment.stale !== true && attachment.valid !== false && attachment.editable !== false; }
  function attachmentConfig(attachment,runs,options={}) {
    if (!canUseAttachment(attachment)) fail('运行中或历史失效附件不能成为可编辑面板');
    const run=(runs||[]).find(r=>r.id===(attachment.runId||attachment.id)); if (!run) fail('attachment run is missing');
    const overrides={gateId:attachment.gateId ?? null};
    if(isGroupRun(run))for(const key of ['entryId','sourceId','groupId'])if(attachment[key]!=null)overrides[key]=attachment[key];
    const cfg=createConfig(run,overrides), resolved=resolveRun(runs,cfg,options);
    if (!resolved.valid || (own(options,'sources') || own(options,'source') || own(options,'groups')) && !resolved.editable) fail(resolved.message);
    return cfg;
  }
  function rowMask(evaluation,id,n) { const value=evaluation?.masks?.[id || 'root']; return value ? Array.from(value,Boolean).map(Number) : id && id !== 'root' ? null : Array(n).fill(1); }
  function countMask(mask) { return mask.reduce((n,v)=>n+(v?1:0),0); }
  function gateLabel(g) { return g.label || g.name || g.id; }
  function ellipseParts(g) {return {center:g.center.slice(),...geometryCore().ellipseParts(g.covariance,g.distance_square ?? 1)};}
  function ellipseGeometry(e) {return {center:e.center.slice(),covariance:geometryCore().ellipseCovariance(e.rx,e.ry,e.theta),distance_square:1};}
  function gatePoints(g,limits={xRange:[-1,1],yRange:[-1,1]}) {
    if (g.type==='quadrant') return quadrantCore().polygon(g.quadrant,limits.xRange || [-1,1],limits.yRange || [-1,1]);
    if (g.type==='polygon' || g.type==='freehand') return g.vertices || [];
    if (g.type==='ellipse') {
      const {rx,ry,theta:t}=geometryCore().ellipseParts(g.covariance,g.distance_square ?? 1);
      return Array.from({length:96},(_,i)=>{const q=i*Math.PI/48,x=rx*Math.cos(q),y=ry*Math.sin(q);return [g.center[0]+Math.cos(t)*x-Math.sin(t)*y,g.center[1]+Math.sin(t)*x+Math.cos(t)*y];});
    }
    const ds=g.dimensions || [],x=ds[0],y=ds[1];
    if (!x || !y) return [];
    const a=x.min ?? limits.xRange?.[0] ?? -1,b=x.max ?? limits.xRange?.[1] ?? 1,c=y.min ?? limits.yRange?.[0] ?? -1,d=y.max ?? limits.yRange?.[1] ?? 1;
    return [[a,c],[b,c],[b,d],[a,d]];
  }
  function sameQuadrantGroup(a,b) {
    return a?.type==='quadrant' && b?.type==='quadrant' && (a.id===b.id || !!a.ui_group && !!b.ui_group && a.ui_group.id===b.ui_group.id && a.parent===b.parent);
  }
  function quadrantSegments(g,limits,mapping) {
    const segments=quadrantCore().segments(g.quadrant,limits.xRange || [-1,1],limits.yRange || [-1,1]);
    return {arms:segments.arms.map(arm=>({...arm,a:mapping.toPixel(arm.a),b:mapping.toPixel(arm.b)})),
      connector:segments.connector?{a:mapping.toPixel(segments.connector.a),b:mapping.toPixel(segments.connector.b)}:null,center:mapping.toPixel(segments.center)};
  }
  function quadrantHandles(g,limits,mapping) {
    const shape=quadrantSegments(g,limits,mapping);
    return [{id:'all',point:shape.center},...shape.arms.map(arm=>({id:arm.id,point:[(arm.a[0]+arm.b[0])/2,(arm.a[1]+arm.b[1])/2]}))];
  }
  function drawGates(canvas,mapping,model,cfg,evaluation,selected=null,draft=null,size={dpr:1},preview=null) {
    if (!mapping?.toPixel || !mapping.rect) return;
    const ctx=canvas.getContext('2d'),r=mapping.rect,style=plotApi().gateStyle?.(!!cfg.dark,cfg.gatePalette);
    ctx.save(); ctx.setTransform?.(size.dpr,0,0,size.dpr,0,0); ctx.beginPath();ctx.rect(r.left,r.top,r.width,r.height);ctx.clip();
    const visible=(model.gates || []).filter(g=>(g.parent || 'root')===(cfg.gateId || 'root')).map(g=>preview&&sameQuadrantGroup(g,preview)?{...g,quadrant:{...preview.quadrant,sector:g.quadrant.sector}}:g);
    const drawn=new Set(),selectedGate=visible.find(g=>g.id===selected);
    for (const g of visible) {
      const points=gatePoints(g,cfg.viewport).map(p=>mapping.toPixel(p));
      ctx.strokeStyle=style?.stroke || g.color || (cfg.dark?'#a4d8f5':'#0e7cb5');ctx.lineWidth=g.id===selected?2.5:1.5;
      if(g.type==='quadrant'){
        const representative=sameQuadrantGroup(g,selectedGate)?selectedGate:g,key=representative.ui_group?'group:'+representative.ui_group.id:'gate:'+g.id;
        if(!drawn.has(key)){
          drawn.add(key);const shape=quadrantSegments(representative,cfg.viewport,mapping);
          ctx.strokeStyle=style?.stroke || representative.color || (cfg.dark?'#a4d8f5':'#0e7cb5');ctx.lineWidth=sameQuadrantGroup(g,selectedGate)?2.5:1.5;
          ctx.setLineDash?.(representative.exclude?[6,4]:[]);ctx.beginPath();
          for(const line of [...shape.arms,...(shape.connector?[shape.connector]:[])]){ctx.moveTo(...line.a);ctx.lineTo(...line.b);}ctx.stroke();ctx.setLineDash?.([]);
          if(sameQuadrantGroup(g,selectedGate))for(const handle of quadrantHandles(representative,cfg.viewport,mapping)){const p=handle.point;ctx.fillStyle='#fff';ctx.fillRect(p[0]-4,p[1]-4,8,8);ctx.strokeRect?.(p[0]-4,p[1]-4,8,8);}
        }
      }else{
        if(!points.length)continue;
        ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath();
        ctx.setLineDash?.(g.exclude?[6,4]:[]);ctx.stroke();ctx.setLineDash?.([]);
        if(g.id===selected)for(const p of points.filter((_,i)=>g.type!=='ellipse'||i%24===0)){ctx.fillStyle='#fff';ctx.fillRect(p[0]-3,p[1]-3,6,6);ctx.strokeRect?.(p[0]-3,p[1]-3,6,6);}
      }
      if(!points.length)continue;
      const row=evaluation.counts?.find(row=>row.id===g.id),n=row?.count ?? 0,den=row?.parent_count ?? 0;
      const labelPoint=g.type==='quadrant'?[points.reduce((n,p)=>n+p[0],0)/points.length,points.reduce((n,p)=>n+p[1],0)/points.length]:points[0];
      ctx.fillStyle=style?.label || g.color || (cfg.dark?'#a4d8f5':'#0e7cb5');ctx.font='700 16px system-ui';ctx.fillText?.(den?(n/den*100).toFixed(1)+'%':'—',labelPoint[0]+5,labelPoint[1]-5);
    }
    if (draft?.length) {ctx.strokeStyle=style?.stroke || '#0e7cb5';ctx.lineWidth=1.5;ctx.setLineDash?.([4,3]);ctx.beginPath();draft.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));if(draft.length>=3){ctx.closePath();ctx.fillStyle=style?.fill || '#0e7cb518';ctx.fill();}ctx.stroke();}
    ctx.restore();
  }
  function displayMask(context,gateId){
    const key=gateId || 'root';if(context.displayMasks.has(key))return context.displayMasks.get(key);
    const mask=context.evaluation.masks[key];if(!mask)fail('局部 UMAP 门已不存在');
    const projected=context.rowIndices.map(i=>mask[i]);if(context.displayMasks.size>=4)context.displayMasks.delete(context.displayMasks.keys().next().value);context.displayMasks.set(key,projected);return projected;
  }
  function preparedSettings(context,cfg,options){
    const key=cfg.colorBy+'\u0000'+(cfg.marker || '');
    if(!context.colorCache.has(key)){
      // colorOptions consumes the already projected snapshot; plotOptions would
      // project and revalidate the entire run again. Keep a bounded per-view LRU.
      if(context.colorCache.size>=4)context.colorCache.delete(context.colorCache.keys().next().value);
      context.colorCache.set(key,advanced().colorOptions(context.projection,cfg.colorBy,cfg.marker));
    }
    const mask=displayMask(context,cfg.gateId),selected=new Set(options.selection || []),run=context.run;
    return {type:'dots',x:context.x,y:context.y,mask,xLabel:'UMAP1',yLabel:'UMAP2',color:'#397d88',highlight:null,
      xRange:(cfg.viewport.xRange || context.xRange).slice(),yRange:(cfg.viewport.yRange || context.yRange).slice(),
      ...context.colorCache.get(key),selectedClusters:[...selected],pointAlphas:context.rowIndices.map(i=>(!selected.size||selected.has(run.clustering?.assignments?.[i])) ? .9 : .12),
      compact:!!options.compact,preview:options.preview ?? false,title:options.title ?? '',subtitle:options.subtitle ?? '',dark:!!options.dark,gatePalette:options.gatePalette ?? 'auto'};
  }
  function drawPrepared(canvas,settings,size){
    const ctx=canvas.getContext('2d');
    ctx.setTransform?.(size.dpr,0,0,size.dpr,0,0);
    return plotApi().drawSavedScatter(ctx,size.width,size.height,settings);
  }
  function paintPrepared(canvas,input,options,context){
    const bounds=canvas.getBoundingClientRect?.(),doc=canvas.ownerDocument || options.document || root.document,clock=doc?.defaultView || root;
    const width=options.width || (bounds?.width>0?bounds.width:720),height=options.height || (bounds?.height>0?bounds.height:540),ratio=options.dpr || clock.devicePixelRatio || 1,dpr=Number.isFinite(ratio)&&ratio>0?ratio:1;
    options={compact:plotApi().isCompact(width,height),preview:false,title:'',subtitle:'',...options};
    const cfg=normalizeConfig(input),identity=context.resolution.config;
    for(const key of ['sourceId','entryId','groupId'])if(cfg[key]===undefined&&identity[key]!==undefined)cfg[key]=identity[key];
    const settings=preparedSettings(context,cfg,options),size={width,height,dpr};
    const evaluation=context.evaluation,displayEvaluation={counts:evaluation.countsBySource?.[cfg.sourceId] || evaluation.counts};
    const current=()=>!options.signal?.aborted&&(!options.isCurrent||options.isCurrent());
    const target=options.renderPlot&&doc?.createElement?doc.createElement('canvas'):canvas;
    target.width=Math.max(1,Math.round(width*dpr));target.height=Math.max(1,Math.round(height*dpr));
    const draw=options.renderPlot || drawPrepared;
    let result;
    try{result=draw(target,settings,{...size,run:context.run,isCurrent:current});}catch(error){return Promise.reject(error);}
    const finish=mapping=>{
      if(!current())return null;
      if(target!==canvas){canvas.width=target.width;canvas.height=target.height;const ctx=canvas.getContext('2d');ctx.setTransform?.(1,0,0,1,0,0);ctx.clearRect?.(0,0,canvas.width,canvas.height);ctx.drawImage?.(target,0,0);}
      options.onBasePaint?.(canvas);
      drawGates(canvas,mapping,context.model,{...cfg,dark:settings.dark,gatePalette:settings.gatePalette,n:context.rowIndices.length},displayEvaluation,options.selectedGate,options.draft,size,options.gatePreview);
      const output={config:{...cfg,viewport:{xRange:settings.xRange.slice(),yRange:settings.yRange.slice()}},run:context.run,projection:context.projection,rowIndices:context.rowIndices,
        mapping,options:settings,evaluation,displayEvaluation,model:context.model,resolution:context.resolution,size,selectedGate:options.selectedGate ?? null,prepared:context.prepared};
      options.onRendered?.(output);return output;
    };
    // A synchronous renderer installs its mapping before mount returns. Async
    // renderers recheck exact owner content only at completion, never per point.
    try{return result&&typeof result.then==='function'?Promise.resolve(result).then(mapping=>{if(options.exactCurrent&&!options.exactCurrent())return null;return finish(mapping);}):Promise.resolve(finish(result));}catch(error){return Promise.reject(error);}
  }
  function render(canvas,input,options={}){
    try{
      const context=prepareView(options.runs,input,options),signature=stable(context.original),current=options.isCurrent;
      const boundary=()=>stable({model:options.gateModel ?? options.gateStore ?? null,source:options.source ?? null,sources:options.sources ?? null,groups:options.groups ?? null,planSignature:options.planSignature ?? null});
      const environment=boundary();
      return paintPrepared(canvas,input,{...options,isCurrent:()=>!options.signal?.aborted&&(!current||current()),exactCurrent:()=>{
        const candidates=options.runs?.filter(run=>run?.id===context.run.id);
        return candidates?.length===1&&candidates[0]===context.original&&stable(context.original)===signature&&boundary()===environment;
      }},context);
    }catch(error){return Promise.reject(error);}
  }
  const pointDistance=(p,a,b)=>geometryCore().segmentDistance(p,a,b);
  const simplify=points=>geometryCore().simplify(points,{tolerance:1.5,closed:false});
  function rectangle(a,b) {return {type:'rectangle',dimensions:[{channel:'UMAP1',min:Math.min(a[0],b[0]),max:Math.max(a[0],b[0])},{channel:'UMAP2',min:Math.min(a[1],b[1]),max:Math.max(a[1],b[1])}]};}
  function create(opts={}) {
    for(const key of ['getRuns','getState','getGateModel','saveGateModel'])if(typeof opts[key]!=='function')fail(key+' callback is required');
    const doc=opts.document || root.document;
    let mounted=null,destroyed=false;
    const sources=()=>typeof opts.getSources==='function'?opts.getSources():opts.getState()?.sources;
    const groups=()=>typeof opts.getGroups==='function'?opts.getGroups():opts.getState()?.workspace?.groups;
    const settings=()=>({runs:opts.getRuns(),sources:sources(),groups:groups(),dark:typeof opts.getDark==='function'?!!opts.getDark():false,gatePalette:opts.getGatePalette?.() ?? 'auto',renderPlot:opts.renderPlot,document:doc});
    const notify=text=>opts.notify?.(String(text));
    const passive=(canvas,cfg,context={})=>render(canvas,cfg,{...settings(),gateModel:opts.getGateModel(cfg.runId),...context});
    function mount(container,input,callbacks={}) {
      if(destroyed)fail('controller destroyed');if(!doc?.createElement||!container)fail('mount needs document and container');
      mounted?.destroy();
      let cfg=normalizeConfig(input),selected=null,selection=[],tool='select',paint=0,live=true,result=null,gesture=null,draft=[],observer=null,mode=callbacks.mode || 'panel',numericEpoch=0;
      if(!['panel','single','dialog'].includes(mode))fail('unknown mount mode');
      const listeners=[],transientListeners=[],clock=doc.defaultView || root,panelId=callbacks.panelId;
      const el=(tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
      const listen=(node,type,fn,options,bucket=listeners)=>{node.addEventListener(type,fn,options);bucket.push(()=>node.removeEventListener(type,fn,options));};
      const button=(label,fn,action,transient=false)=>{const node=el('button','',label);node.type='button';if(action)node.setAttribute('data-umap-action',action);listen(node,'click',fn,undefined,transient?transientListeners:listeners);return node;};
      const host=el('section','umap-panel-view'),status=el('p','analysis-note');
      const plotHost=el('div','umap-panel-canvas-host'),canvas=el('canvas','umap-canvas');canvas.width=720;canvas.height=540;canvas.tabIndex=0;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','UMAP1 × UMAP2 局部门控');
      if(host.style){host.style.display='flex';host.style.flexDirection='column';host.style.height='100%';host.style.minHeight='0';host.style.minWidth='0';host.style.overflow='hidden';}
      if(canvas.style){canvas.style.display='block';canvas.style.width='100%';canvas.style.height='100%';canvas.style.minHeight='0';canvas.style.minWidth='0';}
      if(plotHost.style){plotHost.style.position='relative';plotHost.style.flex='1 1 0';plotHost.style.height='100%';plotHost.style.minHeight='0';plotHost.style.minWidth='0';plotHost.style.overflow='hidden';}
      plotHost.append(canvas);host.append(plotHost);container.replaceChildren(host);
      let navigation,toolbar,back,breadcrumb,colorBy,marker,numeric,remove,enter,summary,legend,local,actions,clear,csv,editor,name,geometry,error,numericApply=null;
      const toolButtons=new Map(),complex=[];
      // Compact mounts never build the modal editor or marker/cluster controls.
      function ensureDialog(){
        if(editor)return;
        toolbar=el('div','umap-plot-toolbar');navigation=el('div','umap-panel-navigation');
        back=button('返回上级',()=>enterGate(gates().gates.find(g=>g.id===cfg.gateId)?.parent || 'root'),'back');
        const all=button('本次运行',()=>enterGate(null),'root');breadcrumb=el('strong','umap-panel-breadcrumb');navigation.append(back,all,breadcrumb);
        colorBy=el('select');marker=el('select');colorBy.setAttribute('aria-label','UMAP 上色');marker.setAttribute('aria-label','保存的 marker');
        for(const [value,label] of [['cluster','Cluster'],['marker','Marker'],['sample','样本'],['group','分组']]){const o=el('option','',label);o.value=value;colorBy.append(o);}
        for(const [key,label] of [['select','选择'],['pan','平移'],['rectangle','矩形'],['polygon','多边形'],['freehand','手绘'],['ellipse','椭圆'],['exclude','排除'],['quadrant','四象限']]){const b=button(label,()=>setTool(key),'tool-'+key);b.setAttribute('data-umap-tool',key);toolButtons.set(key,b);toolbar.append(b);}
        numeric=button('精确边界',()=>openNumeric(),'numeric');remove=button('删除门',()=>deleteSelected(),'delete');enter=button('进入门',()=>enterSelected(),'enter');
        toolbar.append(numeric,enter,remove,button('复位视图',()=>resetView(),'reset'),colorBy,marker);
        summary=el('p','umap-selection-summary');legend=el('div','umap-cluster-legend');local=el('div','umap-local-gates');actions=el('div','dialog-actions');
        clear=button('清除簇选择',()=>clearSelection(),'clear-selection');csv=button('所选事件 CSV',()=>exportCsv(),'selection-csv');actions.append(clear,csv);
        editor=el('form','umap-gate-numeric');name=el('input');geometry=el('textarea');error=el('p','form-error');
        const save=button('应用边界',()=>{},'apply-geometry'),cancel=button('取消',()=>{editor.hidden=true;numericApply=null;numericEpoch++;},'cancel-geometry');
        save.type='submit';name.setAttribute('aria-label','局部门名称');geometry.setAttribute('aria-label','UMAP 数值几何 JSON');geometry.rows=6;error.setAttribute('role','alert');editor.hidden=true;editor.append(name,geometry,error,save,cancel);
        host.replaceChildren(navigation,status,toolbar,plotHost,summary,legend,local,actions,editor);complex.push(navigation,status,toolbar,summary,legend,local,actions,editor);
        listen(editor,'submit',event=>{event.preventDefault();try{const value=JSON.parse(geometry.value),label=name.value.trim();if(!label)fail('门名称不能为空');if(!numericApply)fail('UMAP 数值编辑上下文已变化；未保存');if(numericApply(value,label))editor.hidden=true;else error.textContent=status.textContent;}catch(e){error.textContent=e.message;}});
        listen(colorBy,'change',()=>safe(()=>{const value=colorBy.value,ch=value==='marker'?marker.value:null;viewChange({...cfg,colorBy:value,marker:ch},'color-umap');redraw();}));
        listen(marker,'change',()=>safe(()=>{viewChange({...cfg,marker:marker.value},'marker-umap');redraw();}));
      }
      function applyMode(){
        if(mode==='dialog')ensureDialog();
        host.setAttribute('data-umap-mode',mode);for(const node of complex)node.hidden=mode!=='dialog'||node===editor;
        if(host.style)host.style.overflow=mode==='dialog'?'auto':'hidden';
        if(canvas.style)canvas.style.touchAction=mode==='dialog'?'none':'pan-y';
      }
      applyMode();
      let owned=null,generation=0,basePaint=null,pendingFrame=null,polygonIdentity=null,lastSelectionKey=null,lastGateKey,lastToolKey;
      const sameRefs=(a,b)=>a.length===b.length&&a.every((value,i)=>value===b[i]);
      function ownerState(){
        const runs=opts.getRuns(),matches=(Array.isArray(runs)?runs:[]).filter(r=>r?.id===cfg.runId);
        if(matches.length!==1)fail(matches.length?'UMAP runId 重复':'UMAP 运行已不存在；不会套用当前样本');
        const run=matches[0],model=opts.getGateModel(cfg.runId),physical=sources(),groupList=groups();
        const compactSource=s=>{
          record(s,'source');const value={};
          for(const k of ['id','sourceId','event_count','total_count','sha256','channels','representation']){const v=field(s,k);if(v!==undefined)value[k]=json(v);}
          const source=field(s,'source');if(source!==undefined){record(source,'source metadata');value.source={};for(const k of ['sha256','representation']){const v=field(source,k);if(v!==undefined)value.source[k]=json(v);}}
          return value;
        };
        const group=Array.isArray(groupList)?groupList.filter(g=>g?.id===run.groupId).map(g=>({id:g.id,plan:g.plan ?? null})):null;
        const env=stable({sources:Array.isArray(physical)?physical.map(compactSource):physical ?? null,groups:group});
        const token=typeof opts.getGeneration==='function'?opts.getGeneration():null;
        const refs=[run,run.revision,run.generation,run.status,run.phase,run.coordinates,run.coordinates?.length,run.eventIndices,run.eventSources,run.markerValues,run.clustering,run.provenance,
          model,model?.revision,model?.gates,token,cfg.runId,cfg.sourceId,cfg.entryId,cfg.groupId,stable(cfg.origin ?? null)];
        return {run,model,physical,groupList,env,refs};
      }
      function ensureOwned(exact=false){
        const state=ownerState();
        const unchanged=owned&&sameRefs(state.refs,owned.refs)&&state.env===owned.env;
        if(unchanged&&(!exact||stable(state.run)===owned.runSignature&&stable(state.model ?? null)===owned.modelSignature))return owned;
        const prepared=prepareView([state.run],cfg,{gateModel:state.model,sources:state.physical,groups:state.groupList});
        owned={...prepared,...state,run:prepared.run,runSignature:stable(state.run),modelSignature:stable(state.model ?? null),generation:++generation};
        // owner metadata and its prepared snapshots have separate identities.
        owned.model=prepared.model;basePaint=null;return owned;
      }
      function resolution(exact=false){try{return ensureOwned(exact).resolution;}catch(error){return {valid:false,editable:false,stale:true,message:error.message};}}
      function gates(){return ensureOwned().model;}
      function invalidate(){owned=null;basePaint=null;generation++;paint++;cancelGesture(false);return redraw(true);}
      function context(reason){return {reason,panelId};}
      function viewChange(next,reason,navigate=false){const clean=normalizeConfig(next);cfg=clean;callbacks.onViewChange?.(json(clean),context(reason));if(navigate)callbacks.onNavigate?.(json(clean),context(reason));}
      function safe(fn){try{return fn();}catch(e){notify(e.message);status.textContent=e.message;return false;}}
      function commit(next,reason){const resolved=resolution();if(!resolved.valid||!resolved.editable)fail(resolved.message);opts.saveGateModel(cfg.runId,next,context(reason));return redraw();}
      function createGate(geometryInput,{label,parent}={}) {
        return safe(()=>{const resolved=resolution();if(!resolved.valid||!resolved.editable)fail(resolved.message);
          const value={...json(geometryInput),parent:parent ?? geometryInput.parent ?? cfg.gateId ?? 'root',...(label?{label}: {})},created=gateModel().add(gates(),value,cfg.runId);selected=created.id;commit(created.model,'create-umap-gate');return created.id;});
      }
      function geometryCandidate(gateId,patch){return gateModel().updateGroup(gates(),gateId,json(patch),cfg.runId);}
      function updateGeometry(gateId,patch){return safe(()=>{const next=geometryCandidate(gateId,patch);selected=gateId;commit(next,'edit-umap-gate');return true;});}
      function renameGate(gateId,label){return safe(()=>{const next=gateModel().rename(gates(),gateId,label,cfg.runId);commit(next,'rename-umap-gate');return true;});}
      function deleteSelected(){return safe(()=>{if(!selected)return false;const next=gateModel().remove(gates(),selected,cfg.runId);if(cfg.gateId && !next.gates.some(g=>g.id===cfg.gateId))viewChange({...cfg,gateId:null},'delete-umap-gate',true);selected=null;commit(next,'delete-umap-gate');return true;});}
      function selectGate(gateId){return safe(()=>{if(gateId!==null&&!gates().gates.some(g=>g.id===gateId))fail('局部门不存在');selected=gateId;redraw();return true;});}
      function enterGate(gateId){return safe(()=>{const target=gateId==='root'?null:gateId;if(target!==null&&!gates().gates.some(g=>g.id===target))fail('局部门不存在');cancelGesture(false);selected=null;numericEpoch++;viewChange({...cfg,gateId:target},'navigate-umap-gate',true);redraw();return true;});}
      function enterSelected(){return safe(()=>{
        if(!selected)return selection.length?enterClusters():false;
        const resolved=resolution(true);if(!resolved.valid)fail(resolved.message);
        if(!gates().gates.some(g=>g.id===selected))fail('局部门不存在');
        const callback=callbacks.onEnterSubset || opts.onEnterSubset;
        if(mode==='dialog'&&!callback)return enterGate(selected);
        if(!resolved.editable)fail(resolved.message);
        if(typeof callback!=='function')fail('请通过应用接入 onEnterSubset 打开通道子集');
        const config=resolved.config;callback({runId:config.runId,gateId:selected,entryId:config.entryId ?? resolved.run.entryId,
          sourceId:config.sourceId ?? resolved.run.sourceId,groupId:config.groupId ?? resolved.run.groupId});return true;
      });}
      function getEvaluation({full=false}={}){
        if(!result)return null;
        if(!full)return result.evaluation;
        return gateModel().evaluate(result.run,result.model,{sources:sources(),sourceId:result.config.sourceId ?? result.run.sourceId});
      }
      function getSelection({details=mode==='dialog'}={}){
        if(!result)return null;
        const run=result.run,config=result.config,mask=result.evaluation.masks[config.gateId || 'root'],wanted=new Set(selection);
        if(!mask)return null;
        const rows=result.rowIndices.filter(i=>mask[i]&&wanted.has(run.clustering?.assignments?.[i]));
        const total=result.rowIndices.reduce((n,i)=>n+(mask[i]?1:0),0),sourceId=config.sourceId ?? run.sourceId;
        const snapshot={runId:run.id,sourceId,entryId:config.entryId ?? run.entryId,groupId:config.groupId ?? run.groupId,gateId:config.gateId,clusterIds:selection.slice(),rowIndices:rows,
          eventIndices:rows.map(i=>run.eventIndices[i]),identities:rows.map(i=>[run.eventSources?.[i] ?? run.sourceId,run.eventIndices[i]]),count:rows.length,total,percent:total?rows.length/total*100:null};
        if(details){
          snapshot.channels=(run.provenance?.channels || []).slice();
          snapshot.medians=snapshot.channels.map((_,j)=>{if(!rows.length||!run.markerValues)return null;const values=rows.map(i=>run.markerValues[i]?.[j]);if(values.some(v=>!Number.isFinite(v)))return null;values.sort((a,b)=>a-b);const m=Math.floor(values.length/2);return values.length%2?values[m]:values[m-1]/2+values[m]/2;});
        }
        return snapshot;
      }
      function selectClusters(ids,{additive=false}={}){return safe(()=>{
        const run=resolution().run;if(!run)return false;const k=run.clustering?.params?.k ?? 0;
        if(!Array.isArray(ids)||ids.some(value=>!Number.isSafeInteger(value)||value<0||value>=k))fail('所选 cluster 编号无效');
        const set=new Set(additive?selection:[]);for(const id of new Set(ids)){if(additive&&set.has(id))set.delete(id);else set.add(id);}
        selection=[...set].sort((a,b)=>a-b);selected=null;redraw();return true;
      });}
      function clearSelection(){selection=[];redraw();return true;}
      function enterClusters(ids=selection){return safe(()=>{
        const resolved=resolution(true);if(!resolved.valid||!resolved.editable)fail(resolved.message);
        const k=resolved.run.clustering?.params?.k ?? 0;
        if(!Array.isArray(ids)||!ids.length||ids.some(value=>!Number.isSafeInteger(value)||value<0||value>=k))return false;
        const callback=callbacks.onEnterClusterSubset || opts.onEnterClusterSubset;if(typeof callback!=='function')fail('请通过应用接入 onEnterClusterSubset 打开通道子集');
        const config=resolved.config;
        return callback({runId:config.runId,parentGateId:cfg.gateId || 'root',clusterIds:[...new Set(ids)].sort((a,b)=>a-b),entryId:config.entryId ?? resolved.run.entryId,
          sourceId:config.sourceId ?? resolved.run.sourceId,groupId:config.groupId ?? resolved.run.groupId})!==false;
      });}
      function controls(){
        if(!result)return;const resolved=result.resolution,run=result.run,model=result.model;
        status.textContent=resolved.message;
        host.setAttribute('data-umap-editable',String(resolved.editable));host.setAttribute('data-umap-stale',String(resolved.stale));
        canvas.setAttribute('aria-description',resolved.message);
        const selectionKey=stable({runId:run.id,sourceId:result.config.sourceId ?? run.sourceId,entryId:result.config.entryId,groupId:run.groupId,gateId:cfg.gateId,revision:result.evaluation.revision,selection,generation:owned?.generation});
        if(selectionKey!==lastSelectionKey){lastSelectionKey=selectionKey;callbacks.onSelectionChanged?.(getSelection({details:mode==='dialog'}));}
        if(selected!==lastGateKey){lastGateKey=selected;callbacks.onGateSelection?.(selected,context('select-umap-gate'));}
        if(tool!==lastToolKey){lastToolKey=tool;callbacks.onToolChange?.(tool,context('umap-tool'));}
        if(mode!=='dialog')return;
        breadcrumb.textContent=(run.label||run.id)+(cfg.gateId?' / '+gateLabel(model.gates.find(g=>g.id===cfg.gateId)||{id:cfg.gateId}):' / 本次运行');
        back.disabled=!cfg.gateId;colorBy.value=cfg.colorBy;
        marker.replaceChildren();for(const ch of run.provenance?.channels||[]){const o=el('option','',channelLabel(run,ch));o.value=ch;marker.append(o);}marker.value=cfg.marker || run.provenance?.channels?.[0] || '';marker.disabled=cfg.colorBy!=='marker'||!run.markerValues;
        for(const [key,b] of toolButtons){b.disabled=!resolved.editable&&!['select','pan'].includes(key);b.setAttribute('aria-pressed',String(key===tool));}
        numeric.disabled=!resolved.editable;remove.disabled=!resolved.editable||!selected;enter.disabled=!selected&&!selection.length;
        const snap=getSelection();summary.textContent=(snap?.count? snap.count+' / '+snap.total+' events · '+snap.percent.toFixed(2)+'% local population':'点击点或图例选簇；拖动平移，滚轮缩放。')+(snap?.count&&snap.channels.length?' · 保存 transformed 中位数 '+snap.channels.map((ch,i)=>channelLabel(run,ch)+'='+ (snap.medians[i]===null?'未知':Number(snap.medians[i].toPrecision(6)))).join('，'):'');
        clear.disabled=csv.disabled=!snap?.count;csv.disabled ||= typeof opts.download!=='function';
        for(const off of transientListeners.splice(0))off();
        legend.replaceChildren();for(const [i,n] of (run.clustering?.counts || []).entries()){const b=button('Cluster '+(i+1)+' · '+n,event=>selectClusters([i],{additive:!!(event.ctrlKey||event.metaKey)}),null,true);b.setAttribute('aria-pressed',String(selection.includes(i)));legend.append(b);}
        local.replaceChildren();for(const g of model.gates.filter(g=>(g.parent||'root')===(cfg.gateId||'root'))){
          const mask=rowMask(result.evaluation,g.id,run.coordinates.length),parentMask=rowMask(result.evaluation,g.parent,run.coordinates.length),n=mask?countMask(mask):0,den=parentMask?countMask(parentMask):0;
          const row=el('div','umap-local-gate-row'),denominator=g.parent==='root'?'% run':'% local UMAP parent',b=button((g.exclude?'− ':'')+gateLabel(g)+' · '+n+' · '+(den?(n/den*100).toFixed(2)+denominator:'—'),()=>selectGate(g.id),null,true);b.setAttribute('aria-pressed',String(selected===g.id));row.append(b,button('进入',()=>enterGate(g.id),null,true));local.append(row);
        }
      }
      function redraw(exact=false){
        if(!live)return Promise.resolve(null);
        let prepared;try{prepared=ensureOwned(exact);}catch(error){paint++;result=null;basePaint=null;status.textContent=error.message;notify(error.message);return Promise.resolve(null);}
        const epoch=++paint,config=json(cfg),mountedMode=mode,signature=stable(config);
        const current=()=>{
          if(!live||destroyed||paint!==epoch||mode!==mountedMode||stable(cfg)!==signature||owned!==prepared)return false;
          try{const state=ownerState();return sameRefs(state.refs,prepared.refs)&&state.env===prepared.env;}catch(_){return false;}
        };
        const exactCurrent=()=>{if(!current())return false;try{const state=ownerState();return stable(state.run)===prepared.runSignature&&stable(state.model ?? null)===prepared.modelSignature;}catch(_){return false;}};
        const box=plotHost.getBoundingClientRect?.() || container.getBoundingClientRect?.(),ratio=clock.devicePixelRatio || 1;
        const width=box?.width>0?box.width:720,height=box?.height>0?box.height:540,dpr=Number.isFinite(ratio)&&ratio>0?ratio:1;
        const compact=callbacks.compact ?? plotApi().isCompact(width,height),preview=callbacks.preview ?? false,dark=typeof opts.getDark==='function'?!!opts.getDark():false;
        const gatePalette=opts.getGatePalette?.() ?? 'auto';
        const baseKey=stable({config,selection,width,height,dpr,compact,preview,dark,gatePalette,mode});
        // Restore only the cached scatter/axes for pointer drafts or gate handles.
        // Selection repaints saved per-point alphas once; no full-run preparation.
        if(basePaint?.context===prepared&&basePaint.key===baseKey&&result&&canvas.getContext('2d').drawImage){
          const ctx=canvas.getContext('2d');ctx.setTransform?.(1,0,0,1,0,0);ctx.clearRect?.(0,0,canvas.width,canvas.height);ctx.drawImage(basePaint.canvas,0,0);
          drawGates(canvas,result.mapping,prepared.model,{...result.config,dark,gatePalette,n:prepared.rowIndices.length},result.displayEvaluation,selected,draft,result.size,gesture?.preview);
          result={...result,selectedGate:selected};controls();return Promise.resolve(result);
        }
        return paintPrepared(canvas,config,{selection:selection.slice(),selectedGate:selected,draft:draft.slice(),gatePreview:gesture?.preview,isCurrent:current,exactCurrent,
          document:doc,renderPlot:opts.renderPlot,width,height,dpr,dark,gatePalette,compact,preview,...(mode==='dialog'?{title:prepared.run.label || 'UMAP',subtitle:undefined}:{title:'',subtitle:''}),
          onBasePaint:target=>{
            if(!current()||!doc?.createElement)return;
            const copy=doc.createElement('canvas'),ctx=copy.getContext('2d');if(!ctx.drawImage)return;
            copy.width=target.width;copy.height=target.height;ctx.drawImage(target,0,0);basePaint={context:prepared,key:baseKey,canvas:copy};
          },
          onRendered:value=>{
            if(!current()||!value)return;result=value;
            const normalized=value.config;
            if(!cfg.viewport.xRange||stable(cfg)!==stable(normalized))viewChange({...normalized,viewport:{xRange:value.options.xRange,yRange:value.options.yRange}},'initialize-umap-viewport');
            controls();
          }} ,prepared).catch(e=>{if(current()){result=null;basePaint=null;status.textContent=e.message;notify(e.message);}return null;});
      }
      function scheduleRedraw(){
        if(pendingFrame)return;
        const ticket={};pendingFrame=ticket;
        const flush=()=>{if(pendingFrame!==ticket)return;pendingFrame=null;if(ticket.frame!==undefined)clock.cancelAnimationFrame?.(ticket.frame);redraw();};
        if(typeof clock.requestAnimationFrame==='function'){
          ticket.frame=clock.requestAnimationFrame(flush);
          // Hidden documents and test clocks may never deliver RAF. A microtask
          // fallback always delivers the newest draft without a timer stall.
          Promise.resolve().then(flush);
        }else Promise.resolve().then(flush);
      }
      function setTool(value){return safe(()=>{if(!tools.has(value)||value==='pan'&&mode!=='dialog')fail('当前模式不支持此 UMAP 工具');if(!['select','pan'].includes(value)&&!resolution().editable)fail(resolution().message);cancelGesture(false);tool=value;callbacks.onToolChange?.(tool,context('umap-tool'));redraw();return true;});}
      function setColor(colorBy,marker=null){return safe(()=>{const prepared=ensureOwned(),next=normalizeConfig({...cfg,colorBy,marker:colorBy==='marker'?marker:null});preparedSettings(prepared,next,{});viewChange(next,'color-umap');redraw();return true;});}
      function eventPoint(event){const bounds=canvas.getBoundingClientRect?.();return bounds?.width>0&&bounds?.height>0&&result?[(event.clientX-bounds.left)*result.size.width/bounds.width,(event.clientY-bounds.top)*result.size.height/bounds.height]:null;}
      function inPlot(p){const r=result?.mapping?.rect;return !!(p&&r&&p[0]>=r.left&&p[0]<=r.left+r.width&&p[1]>=r.top&&p[1]<=r.top+r.height);}
      function fromPixel(p){if(result.mapping.fromPixel)return result.mapping.fromPixel(p);const r=result.mapping.rect,x=result.options.xRange,y=result.options.yRange;return [x[0]+(p[0]-r.left)/r.width*(x[1]-x[0]),y[1]-(p[1]-r.top)/r.height*(y[1]-y[0])];}
      function cancelGesture(repaint=true){cancelBodyClick();const previous=gesture;gesture=null;polygonIdentity=null;draft=[];if(previous?.id!=null)try{canvas.releasePointerCapture?.(previous.id);}catch(_){}if(repaint)redraw();return !!previous;}
      function gestureIdentity(exact=false){const prepared=ensureOwned(exact);return stable({generation:prepared.generation,sourceId:cfg.sourceId ?? prepared.run.sourceId,entryId:cfg.entryId ?? prepared.run.entryId,groupId:cfg.groupId ?? prepared.run.groupId});}
      function currentGesture(g){return live&&g.runId===cfg.runId&&g.gateId===cfg.gateId&&g.identity===gestureIdentity(true)&&g.revision===gates().revision&&resolution().editable;}
      function finishPolygon(){return safe(()=>{if(draft.length<3)return false;if(polygonIdentity!==gestureIdentity(true)||!resolution().editable){cancelGesture();fail('UMAP 门控上下文已变化；本笔未保存');}const points=simplify(draft).map(fromPixel);draft=[];polygonIdentity=null;if(points.length<3)return false;return createGate({type:'polygon',dimensions:[{channel:'UMAP1'},{channel:'UMAP2'}],vertices:points});});}
      function quadrant(p){return safe(()=>{const resolved=resolution();if(!resolved.editable)fail(resolved.message);const xy=fromPixel(p),before=gates();
        let groupId='quadrant-'+before.nextId;const used=new Set(before.gates.map(g=>g.ui_group?.id));while(used.has(groupId))groupId+='-q';
        let next=before;for(const [label,sector] of [['Q1','-+'],['Q2','++'],['Q3','--'],['Q4','+-']]){
          const created=gateModel().add(next,{type:'quadrant',space:'umap',dimensions:[{channel:'UMAP1'},{channel:'UMAP2'}],
            quadrant:{version:1,xTop:xy[0],xBottom:xy[0],yLeft:xy[1],yRight:xy[1],sector},ui_group:{id:groupId,type:'quadrant',version:1},parent:cfg.gateId || 'root',label},cfg.runId);next=created.model;selected=created.id;
        }
        next.revision=before.revision+1;commit(next,'create-umap-quadrants');return true;});}
      function hitQuadrantArm(p,g){
        const shape=quadrantSegments(g,result.options,result.mapping);
        if(Math.hypot(p[0]-shape.center[0],p[1]-shape.center[1])<9)return {g,handle:'all'};
        for(const arm of shape.arms)if(pointDistance(p,arm.a,arm.b)<7)return {g,handle:arm.id};
        if(shape.connector&&pointDistance(p,shape.connector.a,shape.connector.b)<7)return {g,handle:'all'};
        return null;
      }
      function hitGate(p){if(!result||!p)return null;const xy=fromPixel(p);for(const g of [...result.model.gates].reverse()){
        if((g.parent||'root')!==(cfg.gateId||'root'))continue;
        if(g.type==='quadrant'){if(quadrantCore().classify(g.quadrant,...xy)===g.quadrant.sector)return g;continue;}
        const points=gatePoints(g,result.options).map(q=>result.mapping.toPixel(q));let inside=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const a=points[i],b=points[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;}if(inside||points.some((a,i)=>pointDistance(p,a,points[(i+1)%points.length])<7))return g;
      }return null;}
      function hitSelectArm(p){
        const visible=result?.model.gates.filter(g=>g.type==='quadrant'&&(g.parent||'root')===(cfg.gateId||'root')) || [],chosen=visible.find(g=>g.id===selected);
        for(const g of [...(chosen?[chosen]:[]),...visible.filter(g=>g!==chosen).reverse()]){const hit=hitQuadrantArm(p,g);if(hit)return hit;}return null;
      }
      function hitHandle(p){
        const g=result?.model.gates.find(g=>g.id===selected&&(g.parent||'root')===(cfg.gateId||'root'));if(!g)return null;
        if(g.type==='quadrant')return quadrantHandles(g,result.options,result.mapping).reduce((hit,handle)=>hit || (Math.hypot(p[0]-handle.point[0],p[1]-handle.point[1])<9?{g,handle:handle.id}:null),null);
        const points=gatePoints(g,result.options).filter((_,i)=>g.type!=='ellipse'||i%24===0).map(q=>result.mapping.toPixel(q));
        for(let i=0;i<points.length;i++)if(Math.hypot(p[0]-points[i][0],p[1]-points[i][1])<9)return {g,handle:i};
        return null;
      }
      function editedGeometry(g,p){
        const a=fromPixel(g.start),b=fromPixel(p),delta=[b[0]-a[0],b[1]-a[1]],original=g.original;
        if(original.type==='quadrant')return {...original,quadrant:quadrantCore().move(original.quadrant,g.handle==='move'?'all':g.handle,...delta)};
        if(g.handle==='move'){
          if(original.type==='polygon')return {...original,vertices:original.vertices.map(v=>v.map((n,i)=>n+delta[i]))};
          if(original.type==='ellipse')return {...original,center:original.center.map((n,i)=>n+delta[i])};
          return {...original,dimensions:original.dimensions.map((d,i)=>({...d,...(d.min!=null?{min:d.min+delta[i]}:{}),...(d.max!=null?{max:d.max+delta[i]}:{})}))};
        }
        if(original.type==='polygon'){const vertices=original.vertices.map(v=>v.slice());vertices[g.handle]=b;return {...original,vertices};}
        if(original.type==='ellipse'){
          const e=ellipseParts(original),v=[b[0]-e.center[0],b[1]-e.center[1]],c=Math.cos(e.theta),s=Math.sin(e.theta);
          if(g.handle%2===0)e.rx=Math.max(1e-10,Math.abs(v[0]*c+v[1]*s));else e.ry=Math.max(1e-10,Math.abs(-v[0]*s+v[1]*c));
          return {...original,...ellipseGeometry(e)};
        }
        const sides=[['min','min'],['max','min'],['max','max'],['min','max']][g.handle];
        return {...original,dimensions:original.dimensions.map((d,i)=>{const k=sides[i],other=k==='min'?'max':'min';return d[other]!=null&&(k==='min'?b[i]>=d[other]:b[i]<=d[other])?{...d}:{...d,[k]:b[i]};})};
      }
      function hitCluster(p){if(!inPlot(p)||!result.run.clustering)return null;let distance=36,hit=null;const mask=result.evaluation.masks[cfg.gateId || 'root'];if(!mask)return null;result.rowIndices.forEach(i=>{if(!mask[i])return;const q=result.mapping.toPixel(result.run.coordinates[i]),d=(q[0]-p[0])**2+(q[1]-p[1])**2;if(d<=distance){distance=d;hit=result.run.clustering.assignments[i];}});return hit;}
      function zoom(factor,p){if(!result)return false;if(p&&!inPlot(p))return false;const r=result.mapping.rect,fx=p?(p[0]-r.left)/r.width:.5,fy=p?1-(p[1]-r.top)/r.height:.5,next={};for(const [key,f] of [['xRange',fx],['yRange',fy]]){const v=result.options[key],a=v[0]*(1-f)+v[1]*f;next[key]=v.map(x=>a+(x-a)*factor);if(!next[key].every(Number.isFinite)||next[key][0]>=next[key][1])return false;}viewChange({...cfg,viewport:next},'zoom-umap');redraw();return true;}
      function resetView(){return safe(()=>{const prepared=ensureOwned();viewChange({...cfg,viewport:{xRange:prepared.xRange,yRange:prepared.yRange}},'reset-umap-view');redraw();return true;});}
      function openNumeric(createNew=false){return safe(()=>{
        const resolved=resolution();if(!resolved.editable)fail(resolved.message);
        const g=createNew?null:gates().gates.find(g=>g.id===selected),v=g?json(g):{...rectangle([0,0],[1,1]),parent:cfg.gateId || 'root'};
        delete v.id;delete v.label;delete v.name;
        const callback=callbacks.onOpenNumeric || opts.onOpenNumeric;
        const epoch=++numericEpoch,identity=gestureIdentity(true),signature=stable(cfg),revision=gates().revision,target=g?.id ?? null;
        const apply=(value,label)=>safe(()=>{
          if(!live||destroyed||epoch!==numericEpoch||signature!==stable(cfg)||identity!==gestureIdentity(true)||revision!==gates().revision||!resolution().editable)fail('UMAP 数值编辑上下文已变化；未保存');
          if(value&&typeof value==='object'&&own(value,'geometry')){label=value.label;value=value.geometry;}
          const text=String(label ?? (g?gateLabel(g):'UMAP gate')).trim();if(!text)fail('门名称不能为空');
          if(target){const next=geometryCandidate(target,{...json(value),label:text});selected=target;commit(next,'edit-umap-gate');return true;}
          return !!createGate(value,{label:text});
        });
        if(typeof callback==='function') {
          callback({runId:cfg.runId,gateId:cfg.gateId,entryId:resolved.config.entryId ?? resolved.run.entryId,
            sourceId:resolved.config.sourceId ?? resolved.run.sourceId,groupId:resolved.config.groupId ?? resolved.run.groupId,
            selectedGate:target,geometry:json(v),label:g?gateLabel(g):'UMAP gate',apply,
            ...(g?.type==='quadrant'?{thresholdNames:['xTop','xBottom','yLeft','yRight']}: {})});return true;
        }
        if(mode!=='dialog')fail('请通过应用接入 onOpenNumeric 打开数值编辑');
        numericApply=apply;if(createNew)selected=null;geometry.value=JSON.stringify(v,null,2);name.value=g?gateLabel(g):'UMAP gate';editor.hidden=false;error.textContent='';geometry.focus?.();return true;
      });}
      // Explicit export/debug snapshots retain the legacy detailed result. The
      // panel/app hot path uses getEvaluation/getSelection instead.
      function getSnapshot(){return result?{config:json(result.config),run:json(result.run),gateModel:json(result.model),selection:(result.options.selectedClusters || []).slice(),selectedGate:result.selectedGate,dark:!!result.options.dark,gatePalette:result.options.gatePalette ?? 'auto',evaluation:json(getEvaluation({full:true})),rowIndices:result.rowIndices.slice(),mode,compact:!!result.options.compact,preview:result.options.preview ?? false,title:result.options.title ?? '',subtitle:result.options.subtitle ?? '',size:{...result.size}}:null;}
      async function exportFigure(kind='png') {
        if(!['png','svg'].includes(kind))fail('unknown figure format');
        const snap=getSnapshot();if(!snap || typeof opts.download!=='function')return false;
        const frozen=doc.createElement('canvas'),current=()=>live&&!destroyed;
        const output=await render(frozen,snap.config,{runs:[snap.run],gateModel:snap.gateModel,selection:snap.selection,selectedGate:snap.selectedGate,
          width:snap.size.width,height:snap.size.height,dpr:snap.size.dpr,dark:snap.dark,gatePalette:snap.gatePalette,compact:snap.compact,preview:snap.preview,title:snap.title,subtitle:snap.subtitle,isCurrent:current,renderPlot:opts.renderPlot,document:doc});
        if(!output||!current())return false;
        const filename=((snap.run.label||snap.run.id)+'_'+(snap.config.gateId||'run')).replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,140);
        if(kind==='png') {
          if(typeof frozen.toBlob!=='function')fail('PNG export unavailable');
          const blob=await new Promise(resolve=>frozen.toBlob(resolve,'image/png'));if(!current())return false;if(!blob)fail('PNG encoding failed');
          opts.download(blob,'image/png',filename+'.png');
        } else {
          if(typeof frozen.toDataURL!=='function')fail('SVG image export unavailable');
          const data=frozen.toDataURL('image/png');
          const text='<svg xmlns="http://www.w3.org/2000/svg" width="'+snap.size.width+'" height="'+snap.size.height+'" viewBox="0 0 '+snap.size.width+' '+snap.size.height+'"><title>UMAP saved view</title><desc>Snapshot containing saved event colors and run-local gates; embedded PNG image.</desc><image width="100%" height="100%" href="'+data+'"/></svg>';
          opts.download(text,'image/svg+xml;charset=utf-8',filename+'.svg');
        }
        return true;
      }
      function exportCsv(){safe(()=>{const snap=getSelection();if(!snap?.count||!opts.download)return;const run=result.run,wanted=new Set(snap.rowIndices),quote=v=>{const t=String(v??'');return /[",\r\n]/.test(t)?'"'+t.replace(/"/g,'""')+'"':t;},rows=[['source_id','event_index','UMAP1','UMAP2','cluster',...snap.channels.map(c=>channelLabel(run,c)+' [transformed]')]];run.coordinates.forEach((xy,i)=>{if(wanted.has(i))rows.push([run.eventSources?.[i] ?? run.sourceId,run.eventIndices[i],...xy,(run.clustering?.assignments[i]??-1)+1,...(run.markerValues?.[i]||[])]);});const text='\ufeff'+rows.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n';opts.download(text,'text/csv;charset=utf-8',(run.id+'_selected').replace(/[^a-zA-Z0-9_.-]/g,'_')+'.csv');});}
      let bodyClick=null,bodyClickBlocked=false;
      function cancelBodyClick(){if(bodyClick){clearTimeout(bodyClick.timer);clearTimeout(bodyClick.previous?.timer);}bodyClick=null;bodyClickBlocked=true;}
      function bodyContext(){return stable({cfg,tool,mode,identity:gestureIdentity(true),revision:gates().revision});}
      function validBodyClick(t){return live&&t&&t.context===bodyContext();}
      function replayBodyClick(t){if(!validBodyClick(t)||!t.up||!t.clicked)return;if(t.tool==='polygon'){polygonIdentity=gestureIdentity();draft.push(t.p);redraw();}else if(t.tool==='quadrant')quadrant(t.p);}
      function flushBodyClick(){const t=bodyClick;cancelBodyClick();replayBodyClick(t);}
      // Pointer events do not reliably carry the native click count. Hold the
      // previous action until click can veto it, including across its deadline.
      function beginBodyClick(event,p,target){if(bodyClick&&!validBodyClick(bodyClick))cancelBodyClick();const previous=bodyClick;if(previous)clearTimeout(previous.timer);if(draft.length)return;bodyClick={id:event.pointerId,p:p.slice(),target,tool,context:bodyContext(),up:false,clicked:false,previous};bodyClickBlocked=false;}
      listen(canvas,'pointerdown',event=>safe(()=>{
        if(event.button!==undefined&&event.button!==0||event.isPrimary===false||gesture)return;
        const prepared=ensureOwned(true);if(result&&result.prepared!==prepared.prepared){redraw();return;}
        const p=eventPoint(event);if(!inPlot(p))return;canvas.focus?.();
        const selectedHandle=resolution().editable?hitHandle(p):null;
        const handle=selectedHandle&&(tool==='select'||selectedHandle.g.type==='quadrant')?selectedHandle:tool==='select'&&resolution().editable?hitSelectArm(p):null;
        const body=!draft.length&&!handle?hitGate(p):null,cluster=!draft.length&&!handle&&!body?hitCluster(p):null;
        if(handle)cancelBodyClick();else if(body||cluster!==null||bodyClick){beginBodyClick(event,p,body?.id??(cluster!==null?'cluster:'+cluster:null));if(bodyClick&&['polygon','quadrant'].includes(tool))return;}else {bodyClickBlocked=false;}
        if(!handle&&tool==='polygon'){if(!draft.length)polygonIdentity=gestureIdentity();else if(polygonIdentity!==gestureIdentity()){cancelGesture();fail('UMAP 门控上下文已变化；本笔未保存');}if(draft.length>=3&&Math.hypot(p[0]-draft[0][0],p[1]-draft[0][1])<8)finishPolygon();else{draft.push(p);redraw();}return;}
        if(!handle&&tool==='quadrant'){quadrant(p);return;}
        const hit=tool==='select'?hitGate(p):null;
        if(handle||hit){
          const g=handle?.g||hit;selected=g.id;
          if(!resolution().editable){redraw();return;}
          gesture={id:event.pointerId,start:p,last:p,moved:false,tool:'edit',original:json(g),handle:handle?.handle ?? 'move',view:json(cfg.viewport),runId:cfg.runId,gateId:cfg.gateId,revision:gates().revision,identity:gestureIdentity(true)};
          canvas.setPointerCapture?.(event.pointerId);redraw();return;
        }
        gesture={id:event.pointerId,start:p,last:p,points:[p],moved:false,tool,view:json(cfg.viewport),runId:cfg.runId,gateId:cfg.gateId,revision:gates().revision,identity:gestureIdentity(true)};canvas.setPointerCapture?.(event.pointerId);
      }));
      listen(canvas,'pointermove',event=>safe(()=>{
        const point=eventPoint(event);if(bodyClick?.id===event.pointerId&&(!validBodyClick(bodyClick)||point&&Math.hypot(point[0]-bodyClick.p[0],point[1]-bodyClick.p[1])>=4))cancelBodyClick();
        const active=gesture;
        if(!active||active.id!==event.pointerId){
          const p=point;if(!result||!p||!inPlot(p)){canvas.style.cursor='';return;}
          if(tool==='select'&&resolution().editable){
            const handle=hitHandle(p)||hitSelectArm(p);
            canvas.style.cursor=handle?'move':hitGate(p)?'move':hitCluster(p)!==null?'pointer':'';
          } else canvas.style.cursor=['polygon','freehand','exclude','rectangle','ellipse','quadrant'].includes(tool)?'crosshair':'';
          return;
        }
        const g=active;const p=point;if(!p)return;g.last=p;if(Math.hypot(p[0]-g.start[0],p[1]-g.start[1])>=4)g.moved=true;
        if(['pan','select'].includes(g.tool)){if(mode!=='dialog'||!g.moved)return;const r=result.mapping.rect,next={};for(const [key,shift] of [['xRange',-(p[0]-g.start[0])/r.width],['yRange',(p[1]-g.start[1])/r.height]]){const v=g.view[key];if(!v)return;const amount=(v[1]-v[0])*shift;next[key]=v.map(x=>x+amount);}viewChange({...cfg,viewport:next},'pan-umap');redraw();}
        else if(g.tool==='edit'){const edited=editedGeometry(g,p);if(edited.type==='quadrant'){g.preview=edited;draft=[];}else draft=gatePoints(edited,result.options).map(q=>result.mapping.toPixel(q));scheduleRedraw();}
        else if(['freehand','exclude'].includes(g.tool)){const sampled=geometryCore().samplePoint(g.points,p,{spacing:2,maxPoints:2048});if(sampled===null){cancelGesture();fail('手绘轨迹超过 2048 点，请重画');}g.points=sampled;draft=g.points.slice();scheduleRedraw();}
        else {draft=g.tool==='rectangle'?[g.start,[p[0],g.start[1]],p,[g.start[0],p[1]]]:[g.start,p];scheduleRedraw();}event.preventDefault();
      }));
      listen(canvas,'pointerleave',()=>{canvas.style.cursor='';});
      listen(canvas,'pointerup',event=>safe(()=>{
        if(bodyClick?.id===event.pointerId){const t=bodyClick,p=eventPoint(event);if(!validBodyClick(t)||!p||Math.hypot(p[0]-t.p[0],p[1]-t.p[1])>=4)cancelBodyClick();else {t.up=true;t.timer=setTimeout(()=>safe(()=>{if(bodyClick===t)flushBodyClick();}),500);}}
        const g=gesture;if(!g||g.id!==event.pointerId)return;const p=eventPoint(event)||g.last;gesture=null;draft=[];canvas.releasePointerCapture?.(event.pointerId);
        if(['pan','select'].includes(g.tool)){if(!g.moved&&g.tool==='select'){const id=hitCluster(p);if(id===null)clearSelection();else selectClusters([id],{additive:!!(event.ctrlKey||event.metaKey)});}return;}
        if(!currentGesture(g)){redraw();fail('UMAP 门控上下文已变化；本笔未保存');}if(!g.moved){redraw();return;}
        if(g.tool==='edit'){updateGeometry(g.original.id,editedGeometry(g,p));return;}
        const a=fromPixel(g.start),b=fromPixel(p);
        if(g.tool==='rectangle')createGate(rectangle(a,b));
        else if(g.tool==='ellipse'){const dx=p[0]-g.start[0],dy=p[1]-g.start[1],rx=Math.hypot(dx,dy)/2,ry=rx*.45,t=Math.atan2(dy,dx),r=result.mapping.rect,xs=(result.options.xRange[1]-result.options.xRange[0])/r.width,ys=-(result.options.yRange[1]-result.options.yRange[0])/r.height,cov=geometryCore().ellipseCovariance(rx,ry,t);createGate({type:'ellipse',dimensions:[{channel:'UMAP1'},{channel:'UMAP2'}],center:[(a[0]+b[0])/2,(a[1]+b[1])/2],covariance:[[cov[0][0]*xs*xs,cov[0][1]*xs*ys],[cov[1][0]*xs*ys,cov[1][1]*ys*ys]],distance_square:1});}
        else {g.points=geometryCore().samplePoint(g.points,p,{spacing:2,maxPoints:g.points.length+1});const vertices=simplify(g.points).map(fromPixel);if(vertices.length>=3)createGate({type:'polygon',dimensions:[{channel:'UMAP1'},{channel:'UMAP2'}],vertices,...(g.tool==='exclude'?{exclude:true}: {})});else redraw();}
      }));
      listen(canvas,'dblclick',event=>safe(()=>{event.preventDefault();if(tool==='polygon'&&draft.length){cancelBodyClick();finishPolygon();return;}const t=bodyClick;if(gesture||bodyClickBlocked&&event.detail===2||t&&(!validBodyClick(t)||!t.up))return;const p=eventPoint(event);if(!inPlot(p))return;const g=hitGate(p);if(g&&(!t||t.target===g.id)){cancelBodyClick();selected=g.id;enterSelected();}else if(!g){const id=hitCluster(p);if(id!==null&&(!t||t.target==='cluster:'+id)){cancelBodyClick();enterClusters([id]);}}}));
      listen(canvas,'click',event=>safe(()=>{const t=bodyClick;if(!t||event.pointerId!=null&&event.pointerId!==t.id)return;if(event.detail===2){clearTimeout(t.timer);t.previous=null;t.second=true;t.clicked=false;return;}if(!validBodyClick(t)||!t.up){cancelBodyClick();return;}const previous=t.previous;t.previous=null;t.clicked=true;replayBodyClick(previous);}));
      for(const type of ['pointercancel','lostpointercapture'])listen(canvas,type,event=>{if(gesture?.id===event.pointerId||type==='pointercancel'&&bodyClick?.id===event.pointerId)cancelGesture();});
      const wheel=event=>{const p=eventPoint(event);if(inPlot(p)&&Number.isFinite(event.deltaY)&&event.deltaY){event.preventDefault();zoom(Math.exp(Math.max(-1,Math.min(1,event.deltaY*.001))),p);}};
      let wheelAttached=false;
      function bindWheel(){if(wheelAttached){canvas.removeEventListener('wheel',wheel,{passive:false});wheelAttached=false;}if(mode==='dialog'){canvas.addEventListener('wheel',wheel,{passive:false});wheelAttached=true;}}
      bindWheel();
      listen(canvas,'keydown',event=>{if(event.key==='Escape'){event.preventDefault();cancelGesture();}else if(event.key==='Enter'&&draft.length){event.preventDefault();finishPolygon();}else if(event.key==='Backspace'&&draft.length){event.preventDefault();draft.pop();redraw();}else if(event.key==='Delete'){event.preventDefault();deleteSelected();}else if(mode==='dialog'&&['+','=','-','0','Home'].includes(event.key)){event.preventDefault();if(event.key==='-')zoom(1.25);else if(event.key==='+'||event.key==='=')zoom(.8);else resetView();}});
      if(typeof clock.ResizeObserver==='function'){observer=new clock.ResizeObserver(()=>{if(live)redraw();});observer.observe(plotHost);}
      function setMode(value){return safe(()=>{if(!['panel','single','dialog'].includes(value))fail('unknown mount mode');if(value===mode)return false;cancelGesture(false);numericEpoch++;mode=value;if(mode!=='dialog'&&tool==='pan')tool='select';applyMode();bindWheel();redraw();return true;});}
      const view={render:()=>redraw(true),invalidate,setConfig(next){cancelGesture(false);numericEpoch++;if(editor)editor.hidden=true;const clean=normalizeConfig(next);if(['runId','sourceId','entryId','groupId','gateId'].some(k=>clean[k]!==cfg[k])){selection=[];selected=null;result=null;}cfg=clean;return redraw(true);},getConfig:()=>json(cfg),getSnapshot,getEvaluation,exportFigure,setTool,getTool:()=>tool,getSelectedGate:()=>selected,setColor,setMode,getMode:()=>mode,openNumeric,enterSelected,enterClusters,selectClusters,clearSelection,getSelection,resetView,cancelGesture,selectGate,enterGate,deleteSelected,updateGeometry,renameGate,createGate,
        destroy(){if(!live)return;live=false;paint++;numericEpoch++;pendingFrame=null;owned=null;basePaint=null;cancelGesture(false);if(wheelAttached)canvas.removeEventListener('wheel',wheel,{passive:false});observer?.disconnect();for(const off of listeners)off();for(const off of transientListeners)off();host.remove();if(mounted===view)mounted=null;}};
      mounted=view;redraw();return view;
    }
    return {render:passive,mount,unmount(){mounted?.destroy();},destroy(){if(destroyed)return;mounted?.destroy();destroyed=true;},createConfig,resolveRun:cfg=>resolveRun(opts.getRuns(),cfg,{sources:sources(),groups:groups()})};
  }
  const api={create,createConfig,normalizeConfig,resolveRun,render,canUseAttachment,attachmentConfig,validateRun,runOrigin};
  if(typeof module==='object'&&module&&module.exports)module.exports=api;
  root.FacsUmapView=api;
})(typeof globalThis!=='undefined'?globalThis:this);
