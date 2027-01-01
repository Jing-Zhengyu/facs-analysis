/* Standalone report controller. Event values stay in the dedicated worker. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const railPreferences=[['samples','showSampleRail'],['populations','showPopulationRail']];
const meta = JSON.parse($('facs-meta').textContent);
// A source saved before the channel selector restricted SPILL can still list a
// detector that was excluded at import. Keep the submatrix for the channels that
// were actually stored so embedded compensation stays available; the excluded
// channel's spill cannot be measured and is never zero filled.
(() => {
  const restrict = globalThis.FacsFcsImport?.restrictSpillover;
  if (typeof restrict !== 'function') return;
  for (const source of meta.samples || []) {
    const {spillover, dropped} = restrict(source.spillover, source.channels);
    if (!dropped.length) continue;
    source.spillover = spillover;
    source.spilloverRestricted = {dropped: dropped.slice()};
    const notice = '内嵌 SPILL 含未导入通道 ' + dropped.join('、') + '；已按保留检测器取子矩阵，未导入通道的串色无法扣除。';
    meta.warnings = Array.isArray(meta.warnings) ? meta.warnings : [];
    if (!meta.warnings.includes(notice)) meta.warnings.push(notice);
  }
})();
// Bumped whenever every panel must repaint (data, gates, theme); ordinary
// selection/sample changes keep untouched panels on their existing bitmap.
let boardPaintVersion = 0;
// Delete acts on the most recently pressed target, not on whatever holds focus.
let lastPointerTarget = null;
document.addEventListener('pointerdown', event => { lastPointerTarget = event.target; }, true);
const embedded = JSON.parse($('facs-state').textContent);
const clone = v => JSON.parse(JSON.stringify(v));
const densityStyle = () => 'native';
// Snapshot the pristine document now; serialize it only when saving HTML.
const initialDocumentClone = typeof document.documentElement.cloneNode === 'function' ? document.documentElement.cloneNode(true) : null;
// A saved file may have different sources. Keep both views hidden in the
// serialized markup until its own startup script has read the new metadata.
if(initialDocumentClone){
 for(const id of ['plots-workspace','plot-loading','empty-workspace']){
   initialDocumentClone.querySelector('#'+id).hidden=true;
 }
}
const initialDocumentText = initialDocumentClone ? null : '<!doctype html>\n' + document.documentElement.outerHTML;
const initialDocument = () => initialDocumentText ?? '<!doctype html>\n' + initialDocumentClone.outerHTML;
const Core = globalThis.FacsCore;
const Plot = globalThis.FacsPlot;
const Stats = globalThis.FacsStats;
const WS = globalThis.FacsWorkspace;
const Tree = globalThis.FacsTree;
const PV = globalThis.FacsPopulationViews;
const Workbench = globalThis.FacsWorkbenchCore;
const Quadrant = globalThis.FacsQuadrant;
let state = clone(embedded);
state.ui = Object.assign({sampleId:meta.samples[0]?.id ?? null,parent:'root',selected:'root',type:'density',densityStyle:'native',ranges:{},theme:'light',uiDensity:'comfortable',uiPalette:'indigo',gatePalette:'theme',colormap:'classic',dotPalette:'blue',linePalette:'auto',histMode:'count',autoFillSubplots:true,syncSampleSwitch:false,showPopulationBadge:true,gatesApplyToAll:true,noSample:false,views:{},tableColumns:[]}, state.ui || {});
state.ui.ranges ||= {}; state.ui.views ||= {}; state.ui.tableColumns ||= [];
state.ui.statsDesign = state.ui.statsDesign && typeof state.ui.statsDesign === 'object' && !Array.isArray(state.ui.statsDesign) ? state.ui.statsDesign : {};
state.ui.statsOptions = Object.assign({scope:'sample',gate:'root',channel:null,metric:'percent_parent',metrics:['percent_parent'],multiChart:'separate',chart:'bar',center:'median',error:'iqr',paired:false,test:'auto'}, state.ui.statsOptions || {});
if(!Array.isArray(state.ui.statsOptions.metrics)||!state.ui.statsOptions.metrics.length)state.ui.statsOptions.metrics=[state.ui.statsOptions.metric||'percent_parent'];
state.ui.autoFillSubplots=state.ui.autoFillSubplots!==false;state.ui.noSample=state.ui.noSample===true;state.ui.syncSampleSwitch=state.ui.syncSampleSwitch===true;state.ui.showPopulationBadge=state.ui.showPopulationBadge!==false;state.ui.gatesApplyToAll=state.ui.gatesApplyToAll!==false;applyPopulationBadgeVisibility();
state.ui.showSampleRail=state.ui.showSampleRail!==false;state.ui.showPopulationRail=state.ui.showPopulationRail!==false;applyRailVisibility();
WS.init(state,meta); WS.bind(state,meta);
syncEmptyWorkspaceHints();
let worker, requestSeq = 0, viewSeq = 0, drawerSeq = 0, reply = null, mapping = null, lastOpts = null;
let boardController=null, compensationController=null, advancedController=null, importController=null, layoutController=null, mergeController=null, umapController=null, umapMount=null,activeUmapView=null;
let commandController=null;
const panelReplyCache=new Map();
let ordinaryCounts=null,statCounts=null;
let pendingBoardUndo=null,boardFocus=null;
const stagedBranches=new Map();
const stagedGateModels=new Map();
let boardLayoutController=null;
let statsReply=null,statsSeq=0,statsPending=null,loadingPanel=false,drawnSize='';
let statsView=null;
const statsCache=new Map();
let tool = 'select', draft = [], drag = null, hover = null, draftSaved = null, saveTimer, refreshTimer;
// Group switches keep the plot board but re-focus its first subplot, so the
// active panel always belongs to the group that was just entered.
let lastActiveGroupId=null;
function focusFirstSubplot(){
 const board=state.ui.plotBoard,first=(board?.panels||[])[0];
 if(!first||board.activePanelId===first.id)return false;
 board.activePanelId=first.id;
 return true;
}
// Drafts are written only after the user changes something, and never while the
// restore banner still offers an older draft; draftBaseline is this session's
// file state, so a later visit can tell a real edit from regenerated group ids.
let booting = true, draftBaseline = null, legacyDraftBaseline = null, appearanceBaseline = null, draftDirty = false;
let editGroupDraft = null, rebuildingSampleRows = false, sampleListDrag = null, suppressSampleClick = false;
const waiting = new Map(), histories = {undo:[],redo:[]};
const canvas = $('plot-canvas'), overlay = $('gate-canvas'), ctx = canvas.getContext('2d'), gx = overlay.getContext('2d');
const nf = new Intl.NumberFormat('en-US');
const numberFormats = new Map();
const numberFormat = d => numberFormats.get(d) || numberFormats.set(d, new Intl.NumberFormat('en-US',{maximumFractionDigits:d})).get(d);
const number = (v, d=2) => v == null || !Number.isFinite(v) ? '—' : Math.abs(v) >= 1000000 || (Math.abs(v)>0 && Math.abs(v)<.001) ? v.toExponential(2) : numberFormat(d).format(v);
const percent = v => v == null ? '—' : number(v,2) + '%';
const html = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// The leading 001_/002_ number is added by the importer, not part of the file
// name: render it as its own chip so it reads as a stable id.
const ENTRY_INDEX = /^(\d{3,})_(.+)$/;
const entryNameMarkup = name => { const m = ENTRY_INDEX.exec(String(name ?? ''));
  return m ? `<span class="entry-index">${html(m[1])}</span><span class="entry-stem">${html(m[2])}</span>` : html(name); };
// The sample rail scrolls only the name text; the 001_/002_ chip stays fixed.
const sampleRailNameMarkup = name => { const text=String(name ?? ''), m=ENTRY_INDEX.exec(text);
  const chip = m ? `<span class="entry-index">${html(m[1])}</span>` : '';
  const stem = m ? m[2] : text;
  return `${chip}<span class="sample-name-scroll"><span class="sample-name-text">${html(stem)}</span></span>`; };
const allSamples = () => WS.entries(state,meta);
const groupSamples = () => WS.entries(state,meta,WS.activeGroup(state).id);
const physicalSources = new Map(meta.samples.map(s=>[s.id,s]));
// New FCS sources are appended to meta.samples by the importer. Background batch
// imports commit with activate=false and do not run refresh(), so resolve from
// meta on demand as well; otherwise sample() would omit channels for later files.
function syncPhysicalSources(){for(const src of meta.samples)physicalSources.set(src.id,src);}
function physicalSource(id){
 let src=physicalSources.get(id);
 if(!src&&id){src=meta.samples.find(s=>s.id===id);if(src)physicalSources.set(id,src);}
 return src;
}
// Sources this file shipped with. FCS imported into the page afterwards live only
// in this session (and in a "save as HTML" copy), so a browser draft can never
// bring them back; drafts that mention them are reported instead of restored.
const fileSourceIds = new Set(meta.samples.map(s=>s.id));
const sample = () => {const e=state.workspace.entries.find(e=>e.id===state.ui.sampleId)||state.workspace.entries[0];if(!e)return {...meta.samples[0],id:null,sourceId:null,name:'未选择样本',groupId:WS.activeGroup(state).id,groupName:WS.activeGroup(state).name,isCopy:false};const src=physicalSource(e.sourceId),group=state.workspace.groups.find(g=>g.id===e.groupId);return {...src,id:e.id,sourceId:e.sourceId,name:e.name,groupId:e.groupId,groupName:group.name,isCopy:e.copyOf!==undefined||e.analysisCopy===true};};
const sourceId = id => state.workspace.entries.find(e=>e.id===id)?.sourceId || id;
function selectedSampleIds(){if(state.ui.noSample)return [];const valid=new Set(allSamples().map(s=>s.id));return (state.ui.sampleSelection||[state.ui.sampleId]).filter(id=>valid.has(id));}
function visibleSampleIds(){const filter=$('sample-search').value.toLowerCase();return state.workspace.groups.flatMap(g=>{if(g.collapsed&&!filter)return [];return WS.entries(state,meta,g.id).filter(s=>!filter||s.name.toLowerCase().includes(filter)||g.name.toLowerCase().includes(filter)).map(s=>s.id);});}
function syncSampleFilterControls(){
 const shown=visibleSampleIds(),total=allSamples().length,filter=$('sample-search').value;
 const count=$('sample-filter-count');if(count)count.textContent=filter?'匹配 '+shown.length+' / '+total+' 个样本':'可见 '+shown.length+' / '+total+' 个样本';
 const clear=$('clear-sample-search');if(clear)clear.hidden=!filter;
 const select=$('select-filtered-samples');if(select){select.disabled=!shown.length;select.textContent=filter?'选择筛选结果':'选择可见';}
 for(const [id,collapsed] of [['expand-all-groups',false],['collapse-all-groups',true]]){
  const button=$(id);if(button)button.disabled=!!filter||!state.workspace.groups.some(g=>!!g.collapsed!==collapsed&&WS.entries(state,meta,g.id).length);
 }
}
function selectVisibleSamples(){
 const ids=visibleSampleIds();if(!ids.length)return;
 const hadNoSample=state.ui.noSample;
 state.ui.sampleSelection=ids;
 if(hadNoSample){state.ui.noSample=false;const pane=populationsPane();if(pane)pane.hidden=false;}
 state.ui.sampleAnchor=ids.includes(state.ui.sampleId)?state.ui.sampleId:ids[0];
 persist();if(hadNoSample)refresh();else sampleRows();message('已选择 '+ids.length+' 个可见样本；活动图保持不变');
}
function setAllGroupsCollapsed(collapsed){
 if($('sample-search').value)return;
 for(const group of state.workspace.groups)WS.setCollapsed(state,group.id,collapsed);
 sampleRows();persist();message(collapsed?'已收起全部分组':'已展开全部分组');
}
function clearSampleFilter(){const input=$('sample-search');input.value='';sampleRows();input.focus({preventScroll:true});}
function selectSample(id,event={}){
 const active=boardController?.activePanel?.();
 const blocked=boardController?.isMulti?.()&&isReference(active)&&
   id!==active.config.entryId&&state.workspace.entries.some(e=>e.id===id&&e.groupId===active.config.groupId);
 // Never let a rejected plain click silently retarget Copy/Delete in the rail.
 // Explicit multi-selection can change independently of the pinned plot.
 if(blocked&&state.ui.noSample){
   // Bring the pinned board back even if this click cannot replace its sample.
   state.ui.sampleSelection=[active.config.entryId];state.ui.sampleAnchor=active.config.entryId;
   switchSample(active.config.entryId,true);
 }
 if(blocked&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey){
   const board=state.ui.plotBoard, count=globalThis.FacsPlotBoard.layoutSpec(board.layout).count;
   const existing=board.panels.slice(0,count).find(p=>p.config?.entryId===id&&boardValid(p.config)===true);
   if(existing){
     const select=ok=>{
       if(!ok||state.ui.sampleId!==id)return;
       state.ui.sampleSelection=[id];state.ui.sampleAnchor=id;sampleRows();persist();
     };
     const activated=boardController.activatePanel(existing.id);
     if(activated?.then)activated.then(select);else select(activated);
     return;
   }
   message('参考样本已固定。请先取消固定或切换其他图位。');return;
 }
 const list=visibleSampleIds(),current=new Set(selectedSampleIds()),toggle=event.ctrlKey||event.metaKey;let next;if(event.shiftKey){const anchor=state.ui.sampleAnchor||state.ui.sampleId,a=list.indexOf(anchor),b=list.indexOf(id),range=a>=0&&b>=0?list.slice(Math.min(a,b),Math.max(a,b)+1):[id];next=toggle?new Set([...current,...range]):new Set(range);}else if(toggle){next=current;next.has(id)?next.delete(id):next.add(id);state.ui.sampleAnchor=id;}else{next=new Set([id]);state.ui.sampleAnchor=id;}state.ui.sampleSelection=[...next];if(blocked){sampleRows();persist();}else switchSample(id,true);message(state.ui.sampleSelection.length+' 个样本已选中');}
function activeBranch(){return state.ui.subsetBranchId ? state.subsetAnalyses?.items?.find(b=>b.id===state.ui.subsetBranchId&&b.groupId===WS.activeGroup(state)?.id)||null : null;}
function analysisPlan(){return activeBranch()?.plan||state.plan;}
function setAnalysisPlan(plan){const branch=activeBranch();if(branch){branch.plan=plan;branch.revision=(branch.revision||0)+1;}else state.plan=plan;}
function branchContext(branch,entry=sample()){
 if(!branch)throw new Error('UMAP 通道分支不存在');
 const run=(state.embeddings||[]).find(r=>r.id===branch.runId);if(!run)throw new Error('UMAP 运行已不存在');
 const group=state.workspace.groups.find(g=>g.id===branch.groupId);if(!group||entry.groupId!==group.id)throw new Error('样本与 UMAP 通道分支不属于同一分组');
 const cfg=globalThis.FacsUmapView.createConfig(run,{sourceId:entry.sourceId,entryId:entry.id,groupId:entry.groupId});
 const resolved=globalThis.FacsUmapView.resolveRun(state.embeddings||[],cfg,{sources:meta.samples,groups:state.workspace.groups});
 if(!resolved.valid||!resolved.editable)throw new Error(resolved.message||'UMAP 来源或启动方案已变化');
 return globalThis.FacsSubsetAnalysis.evaluateContext(branch,run,stagedGateModels.get(run.id)||state.embeddingGates?.[run.id],{sources:meta.samples,sourceId:entry.sourceId,groups:state.workspace.groups});
}
function subsetPayload(branch=activeBranch(),entry=sample()){if(!branch)return {};const context=branchContext(branch,entry);return {subset:{id:context.identity,rootMask:context.rootMask,revision:branch.revision||0}};}
function analysisRequest(action,payload={}){if(payload.subset)return call(action,payload);const entry=payload.sampleId?allSamples().find(e=>e.id===payload.sampleId||e.sourceId===payload.sampleId):sample();return call(action,{...payload,...subsetPayload(activeBranch(),entry||sample())});}
function leaveSubsetMode(){if(!activeBranch()){delete state.ui.subsetBranchId;return;}WS.saveActive(state);delete state.ui.subsetBranchId;WS.bind(state,meta);statsReply=null;reply=null;mapping=null;}
function restoreBranchView(branch){const keys=['parent','selected','x','y','type','ranges','views','gateViews','populationViews','tableColumns','denominator','treeCollapsed','trackingGate','trackingEnabled','panelHistory','activeViewId','colormap','dotPalette','linePalette','densityStyle','histMode'];for(const key of keys)delete state.ui[key];Object.assign(state.ui,clone(branch.view||{}),{subsetBranchId:branch.id});state.ui.parent||='root';state.ui.selected||=state.ui.parent;state.ui.ranges||={};state.ui.views||={};state.ui.tableColumns||=[];state.ui.panelHistory||=[];state.ui.colormap||='classic';state.ui.dotPalette||='blue';state.ui.linePalette||='auto';state.ui.densityStyle=densityStyle(state.ui.densityStyle);state.ui.histMode||='count';}
function subsetConfig(branch,entry,gateId='root',view=branch.view){return {kind:'subset',branchId:branch.id,runId:branch.runId,entryId:entry.id,sourceId:entry.sourceId,groupId:branch.groupId,gate:gateId,x:view.x,y:view.y,type:view.type||'density',space:'transformed',ranges:clone(view.ranges||{}),colormap:view.colormap||'classic',dotPalette:view.dotPalette||'blue',linePalette:view.linePalette||'auto',densityStyle:densityStyle(view.densityStyle),histMode:view.histMode||'count'};}
function enterClusterSubset({runId,parentGateId='root',clusterIds,entryId,sourceId,groupId}={}){
 if(autoFillEnabled()&&!boardController.emptySubpanelIds().length)return false;
 try{const run=(state.embeddings||[]).find(r=>r.id===runId);if(!run)throw new Error('UMAP 结果不存在');const created=globalThis.FacsEmbeddingGates.ensureCluster(state.embeddingGates?.[runId],{parent:parentGateId||'root',clusterIds},run);return enterSubset({runId,gateId:created.id,entryId,sourceId,groupId},{gateModel:created.model});}catch(error){message(error.message,true);return false;}
}
function enterSubset({runId,gateId,entryId,sourceId:physicalId,groupId}={},candidate={}){
 let staged=null,installed=null,installedGates=null,originalStore=state.subsetAnalyses,before=null,previousStagedModel=null,stagedRunId=null;
 const removeStaged=()=>{if(staged&&stagedBranches.get(staged.id)===staged.branch)stagedBranches.delete(staged.id);if(stagedRunId&&stagedGateModels.get(stagedRunId)===candidate.gateModel){if(previousStagedModel)stagedGateModels.set(stagedRunId,previousStagedModel);else stagedGateModels.delete(stagedRunId);}};
 try{
  if(!gateId)throw new Error('请先选择一个 UMAP 圈选群体');
  const automatic=autoFillEnabled();if(automatic&&!boardController.emptySubpanelIds().length)return false;
  const run=(state.embeddings||[]).find(r=>r.id===runId);if(!run)throw new Error('UMAP 结果不存在');
  const entry=allSamples().find(e=>e.id===(entryId||state.ui.sampleId)&&e.groupId===(groupId||run.groupId)&&e.sourceId===(physicalId||sample().sourceId));if(!entry)throw new Error('该样本不属于此 UMAP 结果');
  before=snapshot();const ownerState=state,ownerStore=state.subsetAnalyses,ownerGateStore=state.embeddingGates,ownerModel=state.embeddingGates?.[runId],ownerModelSignature=JSON.stringify(ownerModel),ownerRunSignature=JSON.stringify(run),ownerPlan=JSON.stringify(state.workspace.groups.find(g=>g.id===run.groupId)?.plan),sourcePanel=boardController.activePanel().id;
  const gateModel=candidate.gateModel||ownerModel;
  if(candidate.gateModel){stagedRunId=runId;previousStagedModel=stagedGateModels.get(runId);stagedGateModels.set(runId,candidate.gateModel);}
  const plan=clone(run.provenance.plan),view=clone(run.provenance.launchView||state.workspace.groups.find(g=>g.id===run.groupId)?.view||{});plan.gates=[];plan.statistics=[];plan.plots=[];for(const key of ['html_ui','html_group','html_provenance'])delete plan[key];
  const channels=entry.channels.map(c=>c.pnn);view.x=channels.includes(view.x)?view.x:channels.find(c=>c==='FSC-A')||channels[0];view.y=channels.includes(view.y)?view.y:channels.find(c=>c==='SSC-A')||channels[1]||channels[0];Object.assign(view,{parent:'root',selected:'root',views:{},gateViews:{},populationViews:{version:1,items:[],gateParentView:{}},tableColumns:[],panelHistory:[],treeCollapsed:{},backgate:false,trackingGate:null,trackingEnabled:false});
  const local=gateModel?.gates.find(g=>g.id===gateId),result=globalThis.FacsSubsetAnalysis.ensure(ownerStore,{runId,gateId,groupId:run.groupId,label:local?.label||gateId,plan,view}),cfg=subsetConfig(result.branch,entry);
  branchContext(result.branch,entry);staged={id:result.branch.id,branch:result.branch};stagedBranches.set(staged.id,staged.branch);
  const install=()=>{if(state!==ownerState||state.subsetAnalyses!==ownerStore||state.embeddingGates!==ownerGateStore||state.embeddingGates?.[runId]!==ownerModel||JSON.stringify(state.embeddingGates?.[runId])!==ownerModelSignature||(state.embeddings||[]).find(r=>r.id===runId)!==run||JSON.stringify(run)!==ownerRunSignature||JSON.stringify(state.workspace.groups.find(g=>g.id===run.groupId)?.plan)!==ownerPlan||boardController.activePanel().id!==sourcePanel)throw new Error('分析上下文已变化，未进入圈选群体');branchContext(result.branch,entry);if(candidate.gateModel){installedGates={...(ownerGateStore||{}),[runId]:candidate.gateModel};state.embeddingGates=installedGates;}installed=result.store;state.subsetAnalyses=installed;pendingBoardUndo=before;};
  const cleanup=success=>{removeStaged();if(!success&&installed&&state.subsetAnalyses===installed)state.subsetAnalyses=originalStore;if(!success&&installedGates&&state.embeddingGates===installedGates)state.embeddingGates=ownerGateStore;if(!success&&pendingBoardUndo===before)pendingBoardUndo=null;return success?result.branch.id:false;};
  const panelUI={selected:'root',tool:'select',views:{},history:[],activeViewId:null,backgate:false,trackingEnabled:false,trackingGate:null};
  const operation=automatic?boardController.enterIntoEmpty(cfg,panelUI,{onCommit:install}):boardController.dropPanel(sourcePanel,cfg,panelUI,{onCommit:install});
  return operation&&typeof operation.then==='function'?operation.then(cleanup,error=>{cleanup(false);message(error.message,true);return false;}):cleanup(operation!==false);
 }catch(error){removeStaged();if(installed&&state.subsetAnalyses===installed)state.subsetAnalyses=originalStore;if(installedGates&&state.embeddingGates===installedGates){if(before?.embeddingGates)state.embeddingGates=before.embeddingGates;else delete state.embeddingGates;}if(pendingBoardUndo===before)pendingBoardUndo=null;message(error.message,true);return false;}
}
function analysisRootName(){const branch=activeBranch();return branch?branch.label||'UMAP 圈选事件':'全部事件';}
const gate = id => analysisPlan().gates.find(g=>g.id===id);
const logicalGates = () => analysisPlan().gates.filter(g=>!g.ui_internal);
const displayGateId = g => g.ui_exclusionFor || g.id;
const geometryGate = g => g?.ui_exclusion ? gate(g.ui_exclusion.boundaryId) : g;
const statId = () => state.ui.statSelected || state.ui.selected;
function populationViewLocked(popId){
  const gates=analysisPlan().gates||[];
  return gates.some(g=>!g.ui_internal&&(g.parent||'root')===popId)||parentDisplayHasAttachment(popId,null);
}
function currentDisplayIds(model){
  const ids=[];if(!PV||!Array.isArray(model?.items))return ids;
  let signature=null;try{signature=PV.viewKey(currentView(),populationViewOptions());}catch{return ids;}
  for(const item of model.items){
    if(item.populationId!==(state.ui.parent||'root'))continue;
    try{if(PV.viewKey(item.view,populationViewOptions())===signature)ids.push(item.id);}catch{}
  }
  return ids;
}
function pruneTransientDisplays(model,keep=[]){
  if(!model?.items)return model;
  const used=new Set(keep);
  for(const panel of state.ui.plotBoard?.panels||[])if(panel.ui?.activeViewId)used.add(panel.ui.activeViewId);
  // The main view only counts while it actually shows the display: a blank
  // panel keeps the old axes in state.ui but no longer shows anything.
  if(!emptyPanelActive())for(const id of currentDisplayIds(model))used.add(id);
  const parents=new Set(model.items.map(item=>item.parentDisplayId).filter(Boolean));
  const linked=new Set(Object.values(model.gateParentView||{}));
  const primaryByPopulation=new Map();
  for(const item of model.items)if(!primaryByPopulation.has(item.populationId))primaryByPopulation.set(item.populationId,item.id);
  model.items=model.items.filter(item=>{
    if(item.id===primaryByPopulation.get(item.populationId))return true;
    if(used.has(item.id)||parents.has(item.id)||linked.has(item.id))return true;
    return item.view?.viewOrigin!=='derived';
  });
  return model;
}
// Plot type, palette, histogram mode and range never move a population's axes,
// so they can restyle the display already on screen instead of spawning a
// derived row. Only a different axis pair creates an extra display.
function sameViewAxes(a,b){
  if(!a||!b||a.x!==b.x)return false;
  const ha=a.type==='histogram',hb=b.type==='histogram';
  return ha===hb&&(ha||a.y===b.y);
}
function rememberPopulationView(popId=state.ui.parent){
  if(!popId||activeUmapView||activeBranch())return;
  const v=currentView();
  state.ui.views||={};state.ui.views[popId]=clone(v);
  let model=populationModel();
  if(populationViewLocked(popId)){
    // A display whose axes/ranges already match only needs the new style; the
    // axes change still gets its own derived display below.
    const shown=(state.ui.activeViewId&&populationDisplay(state.ui.activeViewId))||primaryPopulationView(popId);
    const restyle=shown&&shown.populationId===popId&&sameViewAxes(shown.view,v)?(model?.items||[]).find(entry=>entry.id===shown.id):null;
    if(restyle){
      Object.assign(restyle.view,{x:v.x,y:v.y,type:v.type,ranges:clone(v.ranges||{}),colormap:v.colormap,dotPalette:v.dotPalette,linePalette:v.linePalette,densityStyle:v.densityStyle,histMode:v.histMode,transformSignature:v.transformSignature});
      state.ui.populationViews=model;state.ui.activeViewId=shown.id;state.ui.statViewId=shown.id;persist();
    }else{
    // This population already owns a deeper level: the axes change needs its
    // own display instead of moving the locked one.
    try{
      const ensured=PV.ensure(model,popId,clone({...v,viewOrigin:'derived'}),analysisPlan().gates,state.ui.gateViews||{},populationViewOptions());
      // A derived display is its own row, so it gets its own name instead of
      // repeating the population name; keep a stored name across later edits.
      if(ensured.created&&ensured.item&&!ensured.item.name){
        const shown=ensured.model.items.filter(entry=>entry.populationId===popId);
        ensured.item.name=autoDisplayName(popId,shown.findIndex(entry=>entry.id===ensured.id)+1,ensured.model);
      }
      // Claim the new display before pruning: it is not referenced by any panel
      // yet, and pruning would otherwise drop it in the same tick.
      state.ui.activeViewId=ensured.id;
      // The population list highlights a display through statViewId; without
      // this the new row appears but the old one stays selected.
      state.ui.statViewId=ensured.id;
      model=pruneTransientDisplays(ensured.model,[ensured.id]);
      state.ui.populationViews=model;persist();
    }catch{}
    }
  }else{
    state.ui.gateViews[popId]=clone(v);
    const item=(model?.items||[]).find(entry=>entry.populationId===popId);
    if(item)item.view=clone({...v,viewOrigin:'derived'});
  }
  treeRows();
  if((state.ui.drawer||'strategy')==='strategy')renderFullGateTree(++drawerSeq);
}
function prunePopulationDisplays(keep=[]){
  if(activeUmapView||activeBranch()||!state.ui.populationViews?.items?.length)return false;
  const before=state.ui.populationViews,next=pruneTransientDisplays(clone(before),keep);
  if(next.items.length===before.items.length)return false;
  state.ui.populationViews=next;
  const alive=new Set(next.items.map(item=>item.id));
  if(state.ui.activeViewId&&!alive.has(state.ui.activeViewId))state.ui.activeViewId=null;
  if(state.ui.statViewId&&!alive.has(state.ui.statViewId))state.ui.statViewId=null;
  for(const panel of state.ui.plotBoard?.panels||[])if(panel.ui?.activeViewId&&!alive.has(panel.ui.activeViewId))panel.ui.activeViewId=null;
  return true;
}
function currentView(){return {x:state.ui.x,y:state.ui.y,type:state.ui.type,ranges:clone(state.ui.ranges||{}),colormap:state.ui.colormap,dotPalette:state.ui.dotPalette||'blue',linePalette:state.ui.linePalette||'auto',densityStyle:densityStyle(state.ui.densityStyle),histMode:state.ui.histMode,transformSignature:JSON.stringify(analysisPlan().transforms||{})};}
let creationViewBatch=null;
function creationViewSnapshot(){const v=currentView();for(const ch of [v.x,...(v.type==='histogram'?[]:[v.y])])if(ch){const physical=resolveDim({channel:ch});v.ranges[physical]=rangeFor(physical).slice();}return {...v,viewOrigin:'created'};}
function rememberGateView(g,createdIds=[g.id],snapshotView){
 const plan=analysisPlan(),batchKey=JSON.stringify(createdIds),reusable=createdIds.length>1&&creationViewBatch?.plan===plan&&creationViewBatch.ui===state.ui&&creationViewBatch.key===batchKey&&!creationViewBatch.seen.has(g.id);
 const v=snapshotView?clone(snapshotView):reusable?clone(creationViewBatch.view):creationViewSnapshot();
 if(createdIds.length>1){if(!reusable)creationViewBatch={plan,ui:state.ui,key:batchKey,view:clone(v),seen:new Set()};creationViewBatch.seen.add(g.id);}else creationViewBatch=null;
 // Seed parent identities before new child snapshots can recover a duplicate.
 recordParentView(g,createdIds,v);state.ui.gateViews||={};state.ui.gateViews[g.id]=clone(v);
}
function definitionView(g){const shape=geometryGate(g)||g,ds=dimensions(shape);const saved=state.ui.gateViews?.[g.id];if(saved)return clone(saved);return {x:ds[0]||state.ui.x,y:ds[1]||state.ui.y,type:ds.length===1?'histogram':'density',ranges:{},colormap:state.ui.colormap,dotPalette:state.ui.dotPalette||'blue',linePalette:state.ui.linePalette||'auto',densityStyle:densityStyle(state.ui.densityStyle),histMode:state.ui.histMode,transformSignature:JSON.stringify(analysisPlan().transforms||{}),viewOrigin:'derived'};}
function populationViewOptions(){const rootView=clone(state.ui.views?.root||currentView());for(const ch of [rootView.x,...(rootView.type==='histogram'?[]:[rootView.y])])if(ch&&!rootView.ranges?.[ch]){rootView.ranges||={};rootView.ranges[ch]=contextualRange(sample(),analysisPlan(),ch,rootView.ranges).slice();}return {definitionView,rootView,fallbackView:currentView(),resolveChannel:ch=>resolveDim({channel:ch}),rangeFor:(ch,v)=>contextualRange(sample(),analysisPlan(),ch,v?.ranges)};}
function populationModel(){if(!PV)return null;const model=PV.normalize(state.ui.populationViews,analysisPlan().gates,state.ui.gateViews||{},populationViewOptions());state.ui.populationViews=compactUnusedRoot(model);return state.ui.populationViews;}
function inheritedPrimaryView(primary,options){
 if(primary.populationId==='root')return true;
 const saved=state.ui.gateViews?.[primary.populationId];
 if(saved&&saved.viewOrigin!=='derived')return PV.viewKey(primary.view,options)===PV.viewKey(saved,options);
 return primary.view.viewOrigin==='derived';
}
function compactUnusedRoot(model){
 const options=populationViewOptions();
 for(const populationId of new Set(model.items.map(item=>item.populationId))){
  const items=model.items.filter(item=>item.populationId===populationId),primary=items[0];if(items.length<2||!primary||!inheritedPrimaryView(primary,options))continue;
  const direct=logicalGates().filter(g=>(g.parent||'root')===populationId),used=id=>direct.some(g=>(model.gateParentView[g.id]||primary.id)===id);
  if(used(primary.id)||parentDisplayHasAttachment(populationId,primary.id))continue;
  const replacement=items.slice(1).find(item=>used(item.id)&&!parentDisplayHasAttachment(populationId,item.id));if(!replacement)continue;
  primary.view=clone(replacement.view);model.items=model.items.filter(item=>item.id!==replacement.id);
  for(const key of Object.keys(model.gateParentView))if(model.gateParentView[key]===replacement.id)model.gateParentView[key]=primary.id;
  const remap=ui=>{if(!ui)return;for(const key of ['activeViewId','statViewId','viewId'])if(ui[key]===replacement.id)ui[key]=primary.id;for(const list of [ui.history,ui.panelHistory])for(const item of list||[])for(const key of ['viewId','activeViewId','statViewId'])if(item[key]===replacement.id)item[key]=primary.id;};
  remap(state.ui);for(const panel of state.ui.plotBoard?.panels||[])if(panel.config?.groupId===WS.activeGroup(state).id&&(panel.config?.branchId||null)===(activeBranch()?.id||null))remap(panel.ui);
 }
 return model;
}
function autoDisplayName(popId,ordinal=2,model=state.ui.populationViews){
 const base=name(popId),used=new Set((analysisPlan().gates||[]).map(g=>String(g.id).toLowerCase()));
 for(const item of model?.items||[])if(item.name)used.add(String(item.name).toLowerCase());
 let n=Math.max(2,Number.isInteger(ordinal)?ordinal:2);
 while(used.has((base+'-'+n).toLowerCase()))n++;
 return base+'-'+n;
}
function populationProjection(){if(!PV)return null;const result=PV.project(populationModel(),analysisPlan().gates,state.ui.gateViews||{},populationViewOptions());
 // Alternative displays are named once and keep that name; displays saved before
 // names existed get a stable ordinal suffix instead of repeating the gate name.
 const ordinals=new Map();
 for(const n of result.nodes){
  const ordinal=(ordinals.get(n.populationId)||0)+1;ordinals.set(n.populationId,ordinal);
  if(!['view','root-view'].includes(n.kind))continue;
  if(!n.name)n.name=autoDisplayName(n.populationId,ordinal,result.model);
  const item=result.model.items.find(entry=>entry.id===n.id);
  if(item&&!item.name)item.name=n.name;
 }
 state.ui.populationViews=result.model;return result;}
function populationDisplay(id){return populationProjection()?.nodes.find(n=>n.id===id)||null;}
function parentDisplayHasAttachment(parentId,displayId){
 if(activeBranch())return false;
 const groupId=WS.activeGroup(state).id,mounts=state.embeddingAttachments?.items||[];
 if(mounts.some(a=>!a.detached&&a.groupId===groupId&&a.parentGate===parentId&&(a.parentDisplayId==null||a.parentDisplayId===displayId)))return true;
 return (state.embeddings||[]).some(run=>!mounts.some(a=>a.runId===run.id)&&(run.groupId||run.provenance?.groupId)===groupId&&(run.provenance?.gate||'root')===parentId&&(run.provenance?.parentDisplayId==null||run.provenance.parentDisplayId===displayId));
}
function recordParentView(g,createdIds=[g.id],snapshotView){
 if(!PV||g.ui_internal)return;
 const v=snapshotView||creationViewSnapshot(),parentId=g.parent||'root',options=populationViewOptions(),created=new Set(createdIds),gates=analysisPlan().gates;
 // Initialize/recover only preexisting populations and snapshots. New batch
 // children must not make the inherited primary appear to have been used.
 const previousGates=gates.filter(child=>!created.has(child.id)),previousViews=Object.fromEntries(Object.entries(state.ui.gateViews||{}).filter(([id])=>!created.has(id)));
 let model=PV.normalize(state.ui.populationViews,previousGates,previousViews,options);
 const items=model.items.filter(item=>item.populationId===parentId),primary=items[0];
 if(items.length===1&&primary&&PV.viewKey(primary.view,options)!==PV.viewKey(v,options)){
  const used=previousGates.some(child=>!child.ui_internal&&(child.parent||'root')===parentId&&(!model.gateParentView?.[child.id]||model.gateParentView[child.id]===primary.id));
  if(!used&&inheritedPrimaryView(primary,options)&&!parentDisplayHasAttachment(parentId,primary.id))primary.view=clone(v);
 }
 const ensured=PV.ensure(model,parentId,v,previousGates,previousViews,options);
 // Reintroduce all batch members with the exact same complete display snapshot.
 const snapshots={...state.ui.gateViews};for(const id of created)snapshots[id]=clone(v);
 model=PV.normalize(ensured.model,gates,snapshots,options);for(const child of gates)if(created.has(child.id)&&!child.ui_internal&&(child.parent||'root')===parentId)model=PV.link(model,child.id,ensured.id,gates);
 state.ui.populationViews=model;state.ui.activeViewId=ensured.id;
}
function primaryPopulationView(id){return populationProjection()?.nodes.find(n=>n.populationId===id&&(n.kind==='gate'||n.kind==='root'))||null;}
function matchingPopulationView(populationId,view=currentView()){const options=populationViewOptions(),signature=PV.viewKey(view,options);return populationProjection()?.nodes.find(n=>n.populationId===populationId&&PV.viewKey(n.view,options)===signature)||null;}
function activePopulationView(){const n=state.ui.activeViewId&&populationDisplay(state.ui.activeViewId);if(n?.populationId===state.ui.parent&&PV.viewKey(n.view,populationViewOptions())===PV.viewKey(currentView(),populationViewOptions()))return n;return matchingPopulationView(state.ui.parent);}
function restoredDisplayId(populationId,view,preferred){const n=preferred&&populationDisplay(preferred);return n?.populationId===populationId&&PV.viewKey(n.view,populationViewOptions())===PV.viewKey(view,populationViewOptions())?n.id:matchingPopulationView(populationId,view)?.id||null;}
function captureDisplayNode(n){if(!n)throw new Error('坐标视图不存在');return {kind:activeBranch()?'subset':'fcs',...(activeBranch()?{branchId:activeBranch().id,runId:activeBranch().runId,sourceId:sample().sourceId}:{}),entryId:state.ui.sampleId,groupId:WS.activeGroup(state).id,gate:n.populationId,x:n.view.x,y:n.view.y,type:n.view.type,space:'transformed',ranges:clone(n.view.ranges||{}),colormap:n.view.colormap||state.ui.colormap,dotPalette:n.view.dotPalette||'blue',linePalette:n.view.linePalette||'auto',densityStyle:densityStyle(n.view.densityStyle),histMode:n.view.histMode||state.ui.histMode};}
function captureDisplay(id){return captureDisplayNode(populationDisplay(id));}
function enterDisplay(id){const n=populationDisplay(id);if(!n)return;return enterPopulation(n.populationId,false,n,{intent:n.populationId===state.ui.parent?'view':'enter'});}
function applyView(v){state.ui.densityStyle=densityStyle(v.densityStyle);state.ui.dotPalette=v.dotPalette||'blue';state.ui.linePalette=v.linePalette||'auto';for(const key of ['x','y','type','colormap','dotPalette','linePalette','histMode'])if(v[key]!=null)state.ui[key]=v[key];state.ui.ranges=clone(v.ranges||{});}
function syncPanel(force=false){if(state.ui.noSample)return;if(activeUmapView&&boardController&&!loadingPanel){if(!boardController.activePanel?.()?.config&&!force)return;boardController.syncActive?.(clone(activeUmapView),capturePanelUI());return;}if(!boardController||loadingPanel||!state.ui.sampleId)return;const panel=boardController.activePanel?.();if(!force&&(!panel?.config||boardValid(panel.config)!==true))return;boardController.syncActive?.(capturePlot(),capturePanelUI());}
function emptyPanelActive(){const panel=boardController?.activePanel?.();return !!panel&&panel.config===null;}
function rememberPlotSource(config,ui){if(!config||!state.ui.sampleId)return;try{state.ui.recentPlotSource={config:globalThis.FacsPlotBoard.validateConfig(config),ui:clone(ui)};}catch{}}
function copySource(){
 const saved=state.ui.recentPlotSource;
 if(saved?.config&&boardValid(saved.config)===true)return clone(saved);
 const entry=allSamples().find(e=>e.id===state.ui.sampleId);if(!entry)return null;
 const group=state.workspace.groups.find(g=>g.id===entry.groupId),v=group?.view||{},channels=entry.channels.map(c=>c.pnn);
 const config={kind:'fcs',entryId:entry.id,groupId:entry.groupId,gate:'root',x:channels.includes(v.x)?v.x:channels.find(c=>c==='FSC-A')||channels[0],y:channels.includes(v.y)?v.y:channels.find(c=>c==='SSC-A')||channels[1]||channels[0],type:v.type||'density',space:'transformed',ranges:clone(v.ranges||{}),colormap:v.colormap||'classic',dotPalette:v.dotPalette||'blue',linePalette:v.linePalette||'auto',densityStyle:densityStyle(v.densityStyle),histMode:v.histMode||'count'};
 return boardValid(config)===true?{config,ui:{selected:'root',tool:'select',views:{},history:[],activeViewId:null,backgate:false,trackingEnabled:false,trackingGate:null}}:null;
}
function capturePanelUI(){
 if(!activeUmapView)normalizeHighlight();
 const local=activeUmapView?{selected:activeUmapView.gateId||'root',tool:umapMount?.getTool?.()||'select',activeViewId:null,views:{},history:[],trackingGate:null,trackingEnabled:false,backgate:false}:{selected:state.ui.selected,tool,activeViewId:state.ui.activeViewId||null,views:clone(state.ui.views||{}),history:clone(state.ui.panelHistory||[]),trackingGate:state.ui.trackingGate||null,trackingEnabled:!!state.ui.trackingEnabled,backgate:!!state.ui.backgate};
 if(!emptyPanelActive())rememberPlotSource(capturePlot(),local);
 local.actionGate=state.ui.actionGate||null;return local;
}
function setPlotControlsDisabled(disabled){
 for(const id of ['precise-new','up-population','edit-gate','delete-gate','enter-population','selected-gate-name','rename-selected-gate','plot-type','colormap','hist-mode','backgate','tracking-enabled','tracking-select','stat-channel','stat-denominator','add-table-column','reset-view','clear-gates','x-axis','y-axis'])if($(id))$(id).disabled=disabled;
 for(const button of $('gate-tools').querySelectorAll('button')){button.disabled=disabled;button.setAttribute('aria-disabled',String(disabled));}
}
function fillBlankActivePanel(){const panel=boardController?.activePanel?.();if(!emptyPanelActive()||!panel)return false;try{if(boardController.syncActive(capturePlot(),capturePanelUI())===false)return false;boardController.render();refresh();return true;}catch{return false;}}
// Drawer gate tree and the right-hand population list share one activation path.
// Multi-plot boards treat a population-list click as an inspection: it selects
// the statistics target for the active panel's sample and never swaps the gate a
// panel shows. Dragging the row, double-clicking it, or "进入群体" loads a plot.
// Strategy-tree cards keep their documented single-click activation.
function treeActivate(gateId,displayId=null,statsOnly=false){const multi=!!boardController?.isMulti();if(multi){state.ui.statSelected=gateId;state.ui.statViewId=displayId||null;delete state.ui.denominator;treeRows();}if(multi&&statsOnly){updateSelectedStats();return;}enterPopulation(gateId,false,displayId?populationDisplay(displayId):null,{intent:'view'});if(multi)updateSelectedStats();}
function renderBlankPanel(){
 if(!state.workspace.entries.length){paintEmptyWorkspace();return;}
 // A blank panel keeps the statistics target chosen from the population list:
 // the plot stays empty, while the stats pane describes the active sample.
 const statGate=state.ui.statSelected||null;
 if(statGate){const old=$('stat-channel').value;$('stat-channel').innerHTML=channelOptions(sample().channels.some(c=>c.pnn===old)?old:state.ui.x);}
 $('x-axis').hidden=true;$('y-axis').hidden=true;
 for(const host of [$('plot-container'),$('umap-panel-host')])for(const badge of Array.from(host.children||[]).filter(n=>n.classList?.contains('population-badge')))badge.remove();reply=null;mapping=null;lastOpts=null;hitShapes=[];if(!statGate)statsReply=null;
 $('plots-workspace').hidden=false;$('empty-workspace').hidden=true;$('plot-loading').hidden=true;$('plot-error').hidden=true;$('gate-tooltip').hidden=true;
 ctx.clearRect(0,0,canvas.width,canvas.height);gx.clearRect(0,0,overlay.width,overlay.height);
 $('x-axis').hidden=true;$('y-axis').hidden=true;$('breadcrumbs').textContent='空白图位';$('view-count').textContent='';$('render-time').textContent='';$('sampling-note').textContent='当前空白图位已选中';$('cursor-readout').textContent='';
 if(!statGate){$('stats-title').textContent='空白图位';$('stat-count').textContent='—';$('stat-percent').textContent='—';$('intensity-stats').innerHTML='';$('stat-space-note').textContent='选择添加图，或拖入一个视图。';$('denominator-caption').textContent='';$('selected-gate-name').value='';}
 try{treeRows()}catch{}
 if(statGate){try{selectedStat()}catch{}const signature=JSON.stringify(analysisPlan()),waiting=statsPending&&statsPending.entryId===state.ui.sampleId&&statsPending.signature===signature;if(!waiting&&(!statCounts||statCounts.entryId!==state.ui.sampleId||statCounts.signature!==signature))updateSelectedStats();}
 setPlotControlsDisabled(true);for(const b of $('gate-tools').querySelectorAll('button')){b.disabled=false;b.removeAttribute('aria-disabled');}sampleRows();applyBoardLayout();compensationController?.refreshStatus();renderDrawer();
}
function ensureGateTree(){
 if((state.ui.drawer||'strategy')!=='strategy'||state.ui.noSample||!state.workspace.entries.length)return;
 if(!$('drawer-content').querySelector('[data-node]'))renderFullGateTree(++drawerSeq);
}
function loadBlankPanel(panel){
 cancelPointerDrag();clearTimeout(refreshTimer);draft=[];hover=null;++viewSeq;++statsSeq;++drawerSeq;++gateSubmitSeq;
 umapController?.unmount();umapMount=null;activeUmapView=null;setUmapMode(false);
 if(activeBranch())leaveSubsetMode();
 delete state.ui.actionGate;delete state.ui.statSelected;delete state.ui.statViewId;
 renderBlankPanel();ensureGateTree();
}


const countRow = id => {const rows=reply?.counts||(ordinaryCounts?.entryId===state.ui.sampleId&&ordinaryCounts.signature===JSON.stringify(state.plan)?ordinaryCounts.counts:null)||(statCounts?.entryId===state.ui.sampleId&&statCounts.signature===JSON.stringify(analysisPlan())?statCounts.counts:null);return rows?.find(g=>(g.id??g.gate)===id);};
// Quadrant sectors follow the flow-cytometry convention: Q1 upper-left,
// Q2 upper-right, Q3 lower-right, Q4 lower-left. Only the auto-created
// "Q − / −" style names gain the number; a renamed gate keeps its own name.
const quadrantSectorNumbers={'-+':1,'++':2,'+-':3,'--':4};
const quadrantAutoName=/^Q\s+[−+-]\s*\/\s*[−+-]/;
function quadrantNumberedName(g){
 if(!g||g.type!=='quadrant'||g.ui_group?.type!=='quadrant'||!quadrantAutoName.test(g.id))return null;
 let sector;try{sector=Quadrant.normalize(g.quadrant).sector;}catch{return null;}
 const n=quadrantSectorNumbers[sector];
 return n?g.id.replace(/^Q/,'Q'+n):null;
}
const name = id => id === 'root' ? analysisRootName() : (quadrantNumberedName(gate(id))||id);
const colors = ['#0e7cb5','#af4265','#6b55a4','#2f8b6a','#a46d13','#b95336'];
const metricNames = {count:'事件数',percent_parent:'% 父门',percent_total:'% 总事件',percent_reference:'% 分母',median:'Median',mean:'Mean',geometric_mean:'Geo. mean',std:'SD',cv:'CV (%)',rcv:'Robust CV (%)',q01:'P01',q05:'P05',q25:'P25',q75:'P75',q95:'P95',q99:'P99'};
function channel(ch){return sample().channels.find(c=>c.pnn===ch) || {pnn:ch,pns:'',range:262144};}
function channelLabelFor(entry,plan,ch,space='transformed'){return globalThis.FacsDisplayLabels.axisLabel(entry,plan,ch,{space});}
function label(ch){return channelLabelFor(sample(),analysisPlan(),ch);}
const COMP_CHIP_COLORS=[
 '--comp-bg:light-dark(#d2efeb,#123b38);--comp-ink:light-dark(#0a5a54,#7fe3d6);--comp-border:light-dark(#6fbfb5,#2c7d76)',
 '--comp-bg:light-dark(#e4d9f8,#2a2140);--comp-ink:light-dark(#4f2f80,#d8c7ff);--comp-border:light-dark(#a98fce,#6f5a95)',
 '--comp-bg:light-dark(#ffe9b8,#3a2c12);--comp-ink:light-dark(#714600,#f5d28c);--comp-border:light-dark(#d2a64f,#8a6b2c)',
 '--comp-bg:light-dark(#fbd9e3,#3a1f2a);--comp-ink:light-dark(#7d2845,#f4b8ca);--comp-border:light-dark(#d990aa,#8a4a60)',
 '--comp-bg:light-dark(#d9f0e1,#173326);--comp-ink:light-dark(#1a5f34,#a9e2bf);--comp-border:light-dark(#8bc4a1,#4f8a65)'
];
function compensationChipStyle(plan,kind){
 if(kind==='already_compensated')return '';
 if(kind==='embedded')return COMP_CHIP_COLORS[0];
 const compensation=plan?.compensation||{};
 const signature=JSON.stringify([compensation.detectors||[],compensation.matrix||[]]);
 let hash=2166136261;
 for(let i=0;i<signature.length;i++){hash^=signature.charCodeAt(i);hash=Math.imul(hash,16777619);}
 return COMP_CHIP_COLORS[1+((hash>>>0)%(COMP_CHIP_COLORS.length-1))];
}
function groupCompensationBadge(plan,groupId){const status=globalThis.FacsDisplayLabels.compensationState(plan);const style=status.compensated?compensationChipStyle(plan,status.kind):'';return status.compensated?`<span class="group-compensated" data-compensation-kind="${html(status.kind)}" data-plan-chip="compensation" data-group-id="${html(groupId)}" tabindex="0" role="button" draggable="false"${style?` style="${style}"`:''} aria-label="拖动已补偿设置到其他分组应用" title="${html(status.label)} · 拖动到其他分组应用补偿；通道必须一致">${status.kind==='already_compensated'?'数据已补偿':'已补偿'}</span>`:'';}
function fluorColor(ch){const s=String(ch).toLowerCase();if(/fsc|ssc|time/.test(s))return '#617587';if(/gfp|fitc/.test(s))return '#22865a';if(/texas|mcherry|mch|dsred/.test(s))return '#c34b49';if(/bv|pacific|qdot|violet/.test(s))return '#7956a5';if(/cy7|700/.test(s))return '#854165';if(/apc/.test(s))return '#b04170';if(/pe/.test(s))return '#b87810';if(/percp/.test(s))return '#a15b6b';return '#0e7cb5';}
function statSpace(plan=analysisPlan()){return plan.compensation==='none' && plan.data_state!=='already_compensated'?'raw':'comp';}
function trSpec(ch){return contextualTransform(sample(),analysisPlan(),ch).spec;}
function transform(ch){return contextualTransform(sample(),analysisPlan(),ch);}
function resolveDim(d){try{return sample().channels[Core.resolveChannel(sample(),d.channel,analysisPlan())].pnn;}catch{return d.channel;}}
function dimensions(g){return (g.dimensions||[]).map(resolveDim);}
function ancestors(id){const a=[],seen=new Set();while(id&&id!=='root'&&!seen.has(id)){seen.add(id);const g=gate(id);if(!g)break;a.unshift(g);id=g.parent||'root';}return a;}
let darkDuringDraw=null,gateStyleDuringDraw=null;
function isMainGateMode(){return !activeUmapView&&!activeBranch()&&(state.ui.plotBoard?.layout||'single')==='single';}
function gateTheme(){return gateStyleDuringDraw||Plot.gateStyle?.(dark(),resolvedGatePalette())||{stroke:dark()?'#63c6ed':'#0074a6',fill:dark()?'#63c6ed24':'#0074a618',label:dark()?'#63c6ed':'#0074a6',background:dark()?'#142330f2':'#fffffff2'};}
function gateShadeStrength(value=state.ui.gateShade){return value==null||!Number.isFinite(Number(value)) ? .06 : Math.max(0,Math.min(.2,Number(value)));}
function gateStrokeWidth(selected=false){return isMainGateMode()?(selected?2.6:2):(selected?1.8:1.25);}
function syncGateShade(){const input=$('gate-shade'),output=$('gate-shade-value');if(input)input.value=String(Math.round(gateShadeStrength()*100));if(output)output.textContent=Math.round(gateShadeStrength()*100)+'%';}
// Settings rails: only toggle the normal workbench grid. The fullscreen layout
// overlay lives outside .workbench and keeps its own rail untouched.
function applyRailVisibility(){
 const wb=document.querySelector('.workbench');if(!wb)return;
 for(const [rail,key] of railPreferences){
  const expanded=state.ui[key]!==false;
  wb.classList.toggle('rails-'+rail+'-off',!expanded);
  $('toggle-'+rail+'-rail')?.setAttribute('aria-expanded',String(expanded));
 }
}
for(const [rail,key] of railPreferences){
 const toggle=$('toggle-'+rail+'-rail');
 if(toggle)toggle.onclick=()=>{const before=snapshot();const expanded=state.ui[key]===false;state.ui[key]=expanded;pushUndo(before,expanded?'展开侧栏':'收起侧栏');applyRailVisibility();persist();};
}
function fillVisibleGates(){
 const strength=gateShadeStrength();if(!strength)return;
 const r=mapping.rect;
 gx.save();gx.beginPath();gx.rect(r.left,r.top,r.width,r.height);gx.clip();
 gx.globalAlpha=strength;gx.fillStyle=gateTheme().stroke;
 for(const g of visibleGates()){
  if(g.ui_exclusionFor)continue;
  if(g.type==='quadrant'||g.ui_group?.type==='quadrant')continue;
  if(g.ui_group?.type==='bisect')continue;
  const points=shapePoints(g);if(!points.length)continue;
  gx.beginPath();
  if(g.dimensions.length===1){const a=Math.min(points[0][0],points[1][0]),b=Math.max(points[0][0],points[1][0]);gx.rect(a,r.top,Math.max(0,b-a),r.height);}
  else{points.forEach((p,i)=>i?gx.lineTo(...p):gx.moveTo(...p));gx.closePath();}
  gx.fill('evenodd');
 }
 gx.restore();
}
function appearanceKey(value=state){return JSON.stringify({theme:value.ui?.theme||'light',uiPalette:value.ui?.uiPalette||'indigo',gatePalette:value.ui?.gatePalette||'theme',gateShade:gateShadeStrength(value.ui?.gateShade??.06),uiDensity:value.ui?.uiDensity||'comfortable'});}
function dark(){if(darkDuringDraw!==null)return darkDuringDraw;return getComputedStyle(document.documentElement).colorScheme==='dark' || state.ui.theme==='dark' || (state.ui.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);}
function applyUiDensity(){
 state.ui.uiDensity=state.ui.uiDensity==='compact'?'compact':'comfortable';
 document.body.dataset.uiDensity=state.ui.uiDensity;
 if($('ui-density'))$('ui-density').value=state.ui.uiDensity;
}
const uiPalettes = ['indigo','pine','iris','clay','slate'];
function resolvedGatePalette(){
 const choice=state.ui.gatePalette;
 return !choice||choice==='theme' ? state.ui.uiPalette||'indigo' : choice;
}
function applyTheme(theme){
 applyUiDensity();
 state.ui.theme=theme;
 const scheme=document.querySelector('meta[name="color-scheme"]');
 if(scheme)scheme.content=theme==='system'?'light dark':theme;
 if($('theme-select'))$('theme-select').value=theme;
 const palette=uiPalettes.includes(state.ui.uiPalette)?state.ui.uiPalette:'indigo';
 state.ui.uiPalette=palette;
 document.body.dataset.palette=palette;
 for(const key of uiPalettes){
  const radio=$('palette-'+key);
  if(radio)radio.checked=key===palette;
 }
 // Keep fixed gate colours in existing reports independent of the UI.
 if($('gate-palette'))$('gate-palette').value=state.ui.gatePalette||'theme';
 if($('gate-swatch'))$('gate-swatch').style.backgroundColor=gateTheme().stroke;
 syncGateShade();
}
function setTheme(theme){boardPaintVersion++;applyTheme(theme);if(activeUmapView)umapMount?.render?.();else drawBase();boardController?.render();renderDrawer();}
function message(text,error=false){$('status').textContent=text;$('status').classList.toggle('error',error);}
function draftKey(value=state){
 return JSON.stringify(value,(key,item)=>{
  if(!item||typeof item!=='object'||Array.isArray(item))return item;
  return Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]]));
 });
}
function draftPayload(){
 const ids=savedSourceIds(state);
 const sources=meta.samples.filter(source=>ids.has(source.id)&&source.source?.sha256).map(source=>({id:source.id,sha256:source.source.sha256,representation:globalThis.FacsFcsImport.representation(source)}));
 return JSON.stringify({at:Date.now(),changed:draftKey()!==draftBaseline,draftVersion:2,state,sources});
}
function shouldOfferDraft(saved){
 if(!saved?.state)return false;
 if(saved.draftVersion===2)return saved.changed!==false&&draftKey(saved.state)!==draftBaseline;
 const workspace=JSON.stringify(saved.state.workspace||saved.state.plan),appearance=appearanceKey(saved.state);
 return (workspace!==legacyDraftBaseline&&workspace!==saved.baseline)||(appearance!==appearanceBaseline&&appearance!==saved.appearanceBaseline);
}
// Compare the stored revision even when this tab opened before the first draft.
const draftKeyFor=()=> 'facs-draft-'+meta.report_id;
let draftStored=null;
function offerDraft(value,conflict=false){
 let pending;
 try{pending=JSON.parse(value||'null');}catch{}
 draftStored=value;
 if(!pending?.state)return false;
 draftSaved=pending;
 const missing=draftMissingSamples(pending.state);
 const label=$('restore-banner-text');
 if(label)label.textContent=(conflict?'另一标签页保存了草稿。本页修改仍保留。':'发现这个报告的本地草稿。')+(missing?` ${missing} 个样本缺少数据。请先重新导入相同 FCS，并保留原来的通道，再恢复。`:'');
 $('restore-banner').hidden=false;
 return true;
}
function setSaveStatus(kind,text,at=null){
 const stamp=at?new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(at)):'';
 const labels={file:'文件版本',pending:'草稿待存',saved:'草稿已记录',error:'草稿未保存',download:'已发起下载'};
 const full=text+(stamp?' · '+stamp:'');
 $('save-status').textContent=full;
 const badge=$('draft-status');if(badge){badge.textContent=labels[kind]||labels.file;badge.dataset.state=kind;badge.title=full;}
 syncEventCoverage();
}
function saveDraft(){

 if(!$('restore-banner').hidden){setSaveStatus('pending','本页修改待保存，请先处理草稿提示');return false;}
 try{
  const key=draftKeyFor(),current=localStorage.getItem(key);
  if(current!==draftStored){
   if(current!==null)offerDraft(current,true);else draftStored=null;
   setSaveStatus('pending','此报告的草稿已在另一标签页更改。本页修改仍保留，可另存为 HTML。');return false;
  }
  const payload=draftPayload();localStorage.setItem(key,payload);draftStored=payload;
  const imported=[...savedSourceIds(state)].filter(id=>!fileSourceIds.has(id)).length;
  setSaveStatus('saved','草稿已保存在此浏览器'+(imported?`（不含页面导入的 ${imported} 个样本数据；关闭后需重新导入或另存为 HTML）`:'；只保存方案与视图'),Date.now());return true;
 }catch{
  const text='草稿未能保存：浏览器存储不可用或空间不足，请另存为 HTML 保留结果';setSaveStatus('error',text);message(text,true);return false;
 }
}
function queueDraft(){if(booting)return;draftDirty=true;setSaveStatus('pending','正在记录本机草稿；事件请通过另存 HTML 保留');clearTimeout(saveTimer);saveTimer=setTimeout(flushDraft,350);}
function flushDraft(){if(draftDirty){clearTimeout(saveTimer);if(saveDraft())draftDirty=false;}}
function persist(options={}){if(!emptyPanelActive()){if(!activeUmapView)normalizeHighlight();syncPanel();WS.saveActive(state);}queueDraft();}
window.addEventListener?.('pagehide',flushDraft);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flushDraft();});
function snapshot(){if(!emptyPanelActive()){if(!activeUmapView)normalizeHighlight();syncPanel();WS.saveActive(state);}return clone(state);}
// Snapshots contain the whole workbench, so their history must be chronological.
function historyStacks(){return histories;}
function syncHistoryButtons(){
 for(const [direction,label] of [['undo','撤销'],['redo','重做']]){
  const record=histories[direction].at(-1),button=$(direction);
  button.disabled=!record;button.title=record?label+' · '+record.label:label;
 }
}
function pushUndo(before,label='上次编辑',batchId=null){
 const {undo,redo}=historyStacks();
 // Coalesce consecutive files only. An edit made while a batch is running
 // keeps its own place in history and must never disappear with the import.
 if(batchId===null||undo.at(-1)?.batchId!==batchId||redo.length){
  undo.push({state:before,label,batchId});if(undo.length>80)undo.shift();
 }
 redo.length=0;syncHistoryButtons();
}
function pruneInvalidBoardPanels(){
 try{
  const board=state.ui.plotBoard;if(!board||!Array.isArray(board.panels)||!boardController)return;
  const stale=[];
  for(const panel of [...board.panels]){
   const cfg=panel.config;if(!cfg||cfg.kind==='umap'||cfg.kind==='subset')continue;
   const group=(state.workspace?.groups||[]).find(g=>g.id===cfg.groupId);
   const plan=group?planForEntry({id:cfg.entryId,groupId:group.id}):state.plan;
   if(cfg.gate!=='root'&&!(plan?.gates||[]).some(g=>g.id===cfg.gate))stale.push(panel.id);
  }
  if(!stale.length)return;
  // Drop the dead views silently: going through clearPanels would push a second
  // undo snapshot after the gate deletion, hiding the real "before" state and
  // making Ctrl+Z look like a no-op. The deletion's own snapshot still carries
  // the panel configs, so undo restores both gates and plots.
  const ids=new Set(stale);
  for(const panel of board.panels)if(ids.has(panel.id))panel.config=null;
  boardController.render();
  persist();
 }catch{}
}
// The plot board validates every panel before drawing it, so a restored draft
// must not keep panels bound to entries that were just dropped: they would report
// "来源样本已删除" instead of drawing, and overwrite the restore message.
function pruneUnavailablePanels(){
 const board=state.ui.plotBoard;if(!board||!Array.isArray(board.panels))return 0;
 let blanked=0;
 for(const panel of board.panels)if(panel.config&&boardValid(panel.config)!==true){panel.config=null;blanked++;}
 if(blanked)state.ui.plotBoard=globalThis.FacsPlotBoard.normalizeBoard(board);
 return blanked;}
function commit(before,text=activeBranch()||activeUmapView?'已更新局部门':WS.scopes(state).gates?'已更新门；本组共享圈门':'已更新门；仅当前样本'){boardPaintVersion++;pushUndo(before,text.replace(/^已/,'').split('；')[0]);persist();refresh();setTimeout(pruneInvalidBoardPanels,120);message(text);}
// Undo/redo can restore a panel after its canvas was cleared. Repaint once the
// board has settled, so a restored figure never stays blank until a layout switch.
function scheduleActiveRepaint(){
 if(typeof requestAnimationFrame!=='function')return;
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
  if(activeUmapView||emptyPanelActive()||state.ui.noSample)return;
  boardPaintVersion++;try{drawBase();}catch{}boardController?.render();
 }));
}
function history(direction){const cancelled=cancelPointerDrag();draft=[];const stacks=historyStacks(),from=direction==='undo'?stacks.undo:stacks.redo,to=direction==='undo'?stacks.redo:stacks.undo;if(!from.length){if(cancelled)refresh();return;}boardPaintVersion++;const record=from.pop();to.push({...record,state:snapshot()});state=record.state;closeBoardFocus();WS.init(state,meta);WS.bind(state,meta);repairState();restorePanelContext();pruneInvalidBoardPanels();applyTheme(state.ui.theme||'light');applyPopulationBadgeVisibility();persist();refresh();layoutController?.resyncView?.();syncHistoryButtons();message(direction==='undo'?'已撤销':'已重做');scheduleActiveRepaint();}
function normalizeTreeOrientation(value){return value==='top-down'?'top-down':'left-right';}
function pruneForeignPanels(){
 const board=state.ui.plotBoard;if(!board||!Array.isArray(board.panels)||!boardController)return;
 const active=WS.activeGroup(state).id;
 let changed=false;
 for(const panel of board.panels){const cfg=panel.config;if(cfg&&cfg.groupId&&cfg.groupId!==active){panel.config=null;changed=true;}}
 if(changed)state.ui.plotBoard=globalThis.FacsPlotBoard.normalizeBoard(board);
}
function repairState(){applyRailVisibility();state.ui.treeOrientation=normalizeTreeOrientation(state.ui.treeOrientation);state.ui.densityStyle=densityStyle(state.ui.densityStyle);syncPhysicalSources();WS.init(state,meta);if(!state.layoutTemplates||typeof state.layoutTemplates!=='object'||!Array.isArray(state.layoutTemplates.items))state.layoutTemplates={version:1,items:[]};state.layouts=globalThis.FacsLayoutModel.normalizeLayouts(state.layouts,{groupIds:new Set(state.workspace.groups.map(g=>g.id)),entryIds:new Set(state.workspace.entries.map(e=>e.id))});for(const key of ['layoutByGroup','layoutViewByGroup']){const map=state.ui[key];if(!map||typeof map!=='object'||Array.isArray(map)){if(map!==undefined)delete state.ui[key];continue;}const valid=new Set((state.layouts.items||[]).map(layout=>layout.groupId+'|'+layout.id)),groupIds=new Set(state.workspace.groups.map(g=>g.id)),next={};for(const [gid,value]of Object.entries(map)){if(!groupIds.has(gid)||typeof value!=='string')continue;if(key==='layoutByGroup'&&!valid.has(gid+'|'+value))continue;if(key==='layoutViewByGroup'&&value!=='samples'&&value!=='template')continue;next[gid]=value;}state.ui[key]=next;}if(!state.workspace.entries.length){state.ui.sampleId=null;state.ui.parent='root';state.ui.selected='root';return;}if(!allSamples().some(s=>s.id===state.ui.sampleId))state.ui.sampleId=allSamples()[0].id;if(state.ui.parent!=='root'&&!gate(state.ui.parent))state.ui.parent='root';if(state.ui.selected!=='root'&&!gate(state.ui.selected))state.ui.selected=state.ui.parent;const cs=sample().channels.map(c=>c.pnn);if(!cs.includes(state.ui.x))state.ui.x=cs.find(c=>c==='FSC-A')||cs[0];if(!cs.includes(state.ui.y))state.ui.y=cs.find(c=>c==='SSC-A')||cs[1]||cs[0];state.ui.ranges ||= {};state.ui.views ||= {};state.ui.gateViews ||= {};state.ui.panelHistory ||= [];state.ui.tableColumns ||= [];populationModel();if(state.ui.activeViewId&&!state.ui.populationViews?.items.some(v=>v.id===state.ui.activeViewId&&v.populationId===state.ui.parent))state.ui.activeViewId=null;if(state.ui.statSelected!=='root'&&!gate(state.ui.statSelected))delete state.ui.statSelected;normalizeHighlight();pruneForeignPanels();}
function call(action,payload={}){return new Promise((resolve,reject)=>{const requestId=++requestSeq;waiting.set(requestId,{resolve,reject});worker.postMessage({requestId,action,...payload,...(payload.sampleId?{sampleId:sourceId(payload.sampleId)}:{})});});}
async function startWorker(){if(!globalThis.Worker||!globalThis.DecompressionStream)throw new Error('此浏览器缺少离线解压或后台计算能力。请用较新的 Chrome、Edge、Firefox 或 Safari 打开。');const blob=new Blob([$('facs-quadrant').textContent,'\n',$('facs-engine').textContent,'\n',$('facs-plot').textContent,'\n',$('facs-comp-overview')?.textContent||'','\n',$('facs-worker').textContent],{type:'text/javascript'});const url=URL.createObjectURL(blob);worker=new Worker(url);URL.revokeObjectURL(url);worker.onmessage=e=>{const p=waiting.get(e.data.requestId);if(!p)return;waiting.delete(e.data.requestId);if(e.data.error)p.reject(new Error(typeof e.data.error==='string'?e.data.error:JSON.stringify(e.data.error)));else p.resolve(e.data.result);};worker.onerror=e=>{message('计算线程出错：'+e.message,true);for(const p of waiting.values())p.reject(new Error(e.message));waiting.clear();};const blocks={};for(const s of meta.samples)blocks[s.id]=$('events-'+s.id).textContent.trim();await call('init',{meta,blocks});}
let boardSampleKey='';
function sampleRows(){
 syncEventCoverage();
 syncBrowseControls();
 // Imports, group moves and clearing a filter programmatically need the same
 // refresh as typing. Update menus only, without aborting pending plot work.
 if(boardController){
   const key=JSON.stringify([$('sample-search').value,state.workspace.groups.map(g=>[g.id,g.name]),
     state.workspace.entries.map(e=>[e.id,e.groupId,e.name,e.sourceId])]);
   if(key!==boardSampleKey){boardSampleKey=key;boardController.refreshSampleMenus?.();}
 }
  const list=$('sample-list'),focused=document.activeElement,focusKey=['sample','sampleDrag','groupDrag','inlineGroupName'].find(k=>focused?.dataset?.[k]),focusId=focusKey&&focused.dataset[focusKey];
  const input=editGroupDraft&&Array.from(list.querySelectorAll('[data-inline-group-input]')).find(el=>el.dataset.inlineGroupInput===editGroupDraft.id),inputFocused=input===focused;
  if(input){editGroupDraft.value=input.value;editGroupDraft.start=input.selectionStart;editGroupDraft.end=input.selectionEnd;editGroupDraft.direction=input.selectionDirection;}
  // Leave the composing node connected until compositionend, including worker refreshes.
  if(input&&editGroupDraft.composing)return;
  const filter=$('sample-search').value.toLowerCase(),current=WS.activeGroup(state),chosen=new Set(state.ui.noSample?[]:selectedSampleIds()),grip='<svg viewBox="0 0 12 16" aria-hidden="true"><path d="M4 3h.01M8 3h.01M4 8h.01M8 8h.01M4 13h.01M8 13h.01"/></svg>';
  rebuildingSampleRows=true;
  try{list.innerHTML=state.workspace.groups.map(g=>{
    const entries=WS.entries(state,meta,g.id),shown=entries.filter(s=>s.name.toLowerCase().includes(filter)||g.name.toLowerCase().includes(filter));
    if((g.recovery||g.blank)&&!entries.length)return '';if(filter&&!shown.length&&editGroupDraft?.id!==g.id)return '';
    const editing=editGroupDraft?.id===g.id,gateCount=g.plan.gates.filter(q=>!q.ui_internal).length,editScope=WS.scopes(state,g);
    return `<details class="sample-group ${g.id===current.id?'current-group':''}" data-group="${html(g.id)}" ${filter||!g.collapsed?'open':''}><summary><button type="button" class="list-drag-grip group-drag-grip" data-group-drag="${html(g.id)}" aria-label="排序分组 ${html(g.name)}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="拖动排序；Alt+↑/↓">${grip}</button>${editing?`<input class="group-name-input" data-inline-group-input="${html(g.id)}" aria-label="分组名称" value="${html(editGroupDraft.value)}" autocomplete="off">`:`<button type="button" class="group-name" data-inline-group-name="${html(g.id)}" title="${html(g.name)} · 点击改名">${html(g.name)}</button>`}<small title="${entries.length} 个样本">${entries.length}</small><button type="button" class="group-delete-button" data-delete-group="${html(g.id)}" aria-label="删除分组 ${html(g.name)}" title="删除分组"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4h10M6 4V2h4v2M5 6v7h6V6M7 7v4M9 7v4"/></svg></button><span class="group-meta">${editScope.compensation?groupCompensationBadge(g.plan,g.id):'<span class="group-gate-count" title="补偿逐样本独立">独立补偿</span>'}${!editScope.gates?'<span class="group-gate-count" title="圈门逐样本独立">独立门</span>':gateCount?`<span class="group-gate-count" data-plan-chip="gates" data-group-id="${html(g.id)}" tabindex="0" role="button" draggable="false" aria-label="拖动 ${gateCount} 个门到其他分组应用" title="${gateCount} 个门 · 拖动到其他分组应用；通道必须一致">${gateCount} 个门</span>`:`<span class="group-gate-count">0 个门</span>`}</span></summary>${shown.map(s=>`<div class="sample-item ${!state.ui.noSample&&s.id===state.ui.sampleId?'active':''} ${chosen.has(s.id)?'multi-selected':''}" data-entry="${html(s.id)}"><button type="button" class="list-drag-grip sample-drag-grip" data-sample-drag="${html(s.id)}" aria-label="移动 ${html(s.name)} 到分组" title="拖到其他分组">${grip}</button><button class="sample-row ${!state.ui.noSample&&s.id===state.ui.sampleId?'active':''}" data-sample="${html(s.id)}" aria-pressed="${chosen.has(s.id)}" ${!state.ui.noSample&&s.id===state.ui.sampleId?'aria-current="true"':''} aria-describedby="sample-selection-hint" title="${html(s.name)}"><span class="sample-name">${sampleRailNameMarkup(s.name.replace(/\.fcs$/i,''))}</span><small><span>${nf.format(s.event_count)} 事件${s.isCopy?' · 副本':''}</span><span class="${s.event_count<s.total_count?'sampled':''}">${s.event_count<s.total_count?'抽样':'全量'}</span></small></button><div class="sample-item-actions"><button type="button" data-copy-sample="${html(s.id)}" aria-label="复制 ${html(s.name)}">复制</button><button type="button" data-edit-sample="${html(s.id)}" aria-label="设置 ${html(s.name)}">设置</button></div></div>`).join('')}${!entries.length?'<p class="empty-group">空分组，可在样本设置中移入样本。</p>':''}<div class="sample-group-tail" data-group-tail="${html(g.id)}" aria-hidden="true"></div></details>`;
  }).join('');
  // Reuse the live editor node so a worker refresh does not interrupt an IME session.
  if(input){const replacement=Array.from(list.querySelectorAll('[data-inline-group-input]')).find(el=>el.dataset.inlineGroupInput===editGroupDraft.id);replacement?.replaceWith(input);if(inputFocused){input.focus({preventScroll:true});input.setSelectionRange(editGroupDraft.start,editGroupDraft.end,editGroupDraft.direction);}}
  else if(focusKey)Array.from(list.querySelectorAll('[data-sample],[data-sample-drag],[data-group-drag],[data-inline-group-name]')).find(el=>el.dataset[focusKey]===focusId)?.focus({preventScroll:true});
  }finally{rebuildingSampleRows=false;}
  $('sample-count').textContent=allSamples().length;$('copy-sample').textContent=chosen.size>1?'复制所选 ('+chosen.size+')':'复制所选';$('copy-sample').disabled=!chosen.size;$('delete-samples').disabled=!chosen.size;$('selection-count').textContent='已选 '+chosen.size+' 个';$('active-group-label').innerHTML=current.blank?'':'<span class="group-label">'+html(current.name)+'</span> / '+html(state.ui.noSample?'未选择样本':sample().name.replace(/\.fcs$/i,''));$('sample-total').textContent=meta.samples.length+' 份原数据 · '+allSamples().length+' 个分析条目';
  syncSampleFilterControls();refreshEditScopes();
  if(filter&&!list.querySelector('[data-sample]')){const empty=document.createElement('p');empty.className='sample-filter-empty';empty.textContent='没有匹配的样本，试试其他名称或清除筛选。';list.appendChild(empty);}
  if(sampleListDrag?.started)paintSampleListDrag();
}
let pendingGroupDeletion=null;
function groupDeleteSignature(groupId){const group=state.workspace.groups.find(g=>g.id===groupId);return group?JSON.stringify({id:group.id,name:group.name,entries:state.workspace.entries.filter(e=>e.groupId===groupId).map(e=>({id:e.id,sourceId:e.sourceId,name:e.name})),plan:group.plan}):null;}
function requestGroupDeletion(groupId){const group=state.workspace.groups.find(g=>g.id===groupId);if(!group)return;const entries=state.workspace.entries.filter(e=>e.groupId===groupId);if(!entries.length){performGroupDeletion(groupId);return;}pendingGroupDeletion={stateIdentity:state,groupId,signature:groupDeleteSignature(groupId)};$('delete-group-message').textContent='“'+group.name+'”中有 '+entries.length+' 个分析样本。确定删除该分组及这些分析条目吗？';$('delete-group-error').textContent='';$('delete-group-dialog').showModal();}
function performGroupDeletion(groupId){try{cancelPointerDrag();if(sampleListDrag)cancelSampleListDrag();if(editGroupDraft?.id===groupId)finishGroupRename(true);const before=snapshot(),activeId=state.ui.sampleId,fromGroup=WS.activeGroup(state).id,result=WS.removeGroup(state,meta,groupId);delete plotBoards()[groupId];pruneLayouts();reply=null;mapping=null;statsReply=null;++viewSeq;++drawerSeq;panelReplyCache.clear();const toGroup=WS.activeGroup(state).id;if(toGroup!==fromGroup)applyGroupBoard(toGroup,capturePlot());if(state.ui.sampleId&&activeId!==state.ui.sampleId)syncPanel(true);commit(before,'已删除分组及 '+result.removedEntries.length+' 个分析条目；原 FCS 和内嵌事件保留，可撤销');return true;}catch(error){message(error.message,true);return false;}}
$('delete-group-form').addEventListener('submit',event=>{event.preventDefault();const pending=pendingGroupDeletion;if(!pending||!$('delete-group-dialog').open)return;if(state!==pending.stateIdentity||groupDeleteSignature(pending.groupId)!==pending.signature){pendingGroupDeletion=null;$('delete-group-error').textContent='分组或其中样本已改变，请关闭窗口后重新选择删除。';return;}if(performGroupDeletion(pending.groupId)){$('delete-group-dialog').close();pendingGroupDeletion=null;}});
$('delete-group-dialog').addEventListener('close',()=>{pendingGroupDeletion=null;});
function focusGroupControl(id,key='inlineGroupName'){Array.from($('sample-list').querySelectorAll('[data-inline-group-name],[data-group-drag],[data-sample-drag]')).find(el=>el.dataset[key]===id)?.focus({preventScroll:true});}
function beginGroupRename(id){
  if(sampleListDrag)return;
  if(editGroupDraft&&editGroupDraft.id!==id)finishGroupRename();
  const group=state.workspace.groups.find(g=>g.id===id);if(!group)return;
  editGroupDraft={id,value:group.name,composing:false};sampleRows();
  const input=Array.from($('sample-list').querySelectorAll('[data-inline-group-input]')).find(el=>el.dataset.inlineGroupInput===id);input?.focus({preventScroll:true});input?.select();
}
function finishGroupRename(cancel=false,restoreFocus=false){
  const pending=editGroupDraft;if(!pending)return;
  const input=Array.from($('sample-list').querySelectorAll('[data-inline-group-input]')).find(el=>el.dataset.inlineGroupInput===pending.id);if(input)pending.value=input.value;
  const group=state.workspace.groups.find(g=>g.id===pending.id),value=pending.value.trim();editGroupDraft=null;
  if(!cancel&&group&&value&&value!==group.name){try{const before=snapshot();WS.renameGroup(state,pending.id,value);commit(before,'分组名称已更新');}catch(e){sampleRows();message(e.message,true);}}
  else{sampleRows();if(!cancel&&!value)message('分组名称不能为空；已保留原名称',true);}
  if(restoreFocus)focusGroupControl(pending.id);
}
function umapAttachments(parentId,displayId=null){if(activeBranch()||!advancedController||!state.ui.sampleId)return '';return advancedController.attachments(WS.activeGroup(state).id,sample().sourceId,parentId).filter(a=>!a.detached&&(!displayId||(a.parentDisplayId?a.parentDisplayId===displayId:primaryPopulationView(parentId)?.id===displayId))).map(a=>{let drag='';if(a.status==='completed'&&!a.stale&&a.editable!==false&&a.valid!==false&&!a.detached){try{const cfg=umapConfig(a.id),resolved=globalThis.FacsUmapView.resolveRun(state.embeddings||[],cfg,{sources:meta.samples,groups:state.workspace.groups});if(resolved.valid&&resolved.editable)drag='draggable="true" data-plot-source="'+html(JSON.stringify(cfg))+'"';}catch{}}return `<button type="button" ${drag} class="umap-attachment" data-umap-run="${html(a.id)}" title="${html(a.label)}${a.stale?' · 历史结果':''}" aria-label="打开 ${html(a.label)}"><svg viewBox="0 0 28 20" aria-hidden="true"><g fill="currentColor"><circle cx="5" cy="12" r="1.4"/><circle cx="7" cy="8" r="1.6"/><circle cx="10" cy="11" r="1.2"/><circle cx="6" cy="15" r="1"/><circle cx="20" cy="6" r="1.5"/><circle cx="23" cy="8" r="1.2"/><circle cx="19" cy="10" r="1.3"/><circle cx="17" cy="7" r="1"/><circle cx="16" cy="16" r="1.2"/><circle cx="19" cy="15" r="1"/></g></svg><span>UMAP${a.status==='running'?' 运行中':a.stale?' 历史':''}</span></button>`;}).join('');}
// Quadrant sectors read Q1→Q4 in the population list even though the plan
// keeps creation order; only members of the same quadrant group are compared,
// so other siblings and renamed sectors keep their relative order.
function quadrantListOrder(a,b){
 const ga=gate(a.populationId),gb=gate(b.populationId);
 if(!ga||!gb||ga.ui_group?.type!=='quadrant'||gb.ui_group?.type!=='quadrant'||ga.ui_group.id!==gb.ui_group.id)return 0;
 const qa=quadrantNumberedName(ga),qb=quadrantNumberedName(gb);
 if(!qa||!qb)return 0;
 return Number(qa[1])-Number(qb[1]);
}
function listProjection(nodes){const byParent=new Map(),byId=new Map(nodes.map(n=>[n.id,n]));for(const n of nodes){const parent=n.parentDisplayId??n.parent??null;if(!byParent.has(parent))byParent.set(parent,[]);byParent.get(parent).push(n);}for(const list of byParent.values())list.sort(quadrantListOrder);const rows=[],seen=new Set();function add(n,depth=0){if(seen.has(n.id))return;seen.add(n.id);rows.push({...n,listDepth:depth});for(const child of byParent.get(n.id)||[])add(child,depth+1);}for(const n of nodes)if(!(n.parentDisplayId??n.parent)||!byId.has(n.parentDisplayId??n.parent))add(n);for(const n of nodes)add(n);return rows;}
function listGuides(depth){return depth?'<span class="population-guides" aria-hidden="true">'+Array.from({length:depth},(_,i)=>'<i style="--guide-level:'+i+'"></i>').join('')+'</span>':'';}
const denominatorContainment=new Map();
function applyDenominatorOptions(stat,allowed){
 const populations=[{id:'root'},...logicalGates().filter(g=>allowed.has(g.id))],options=populations.map(g=>`<option value="${html(g.id)}">${html(name(g.id))}</option>`).join(''),old=state.ui.denominator;
 $('stat-denominator').innerHTML=options;
 $('stat-denominator').value=allowed.has(old)?old:(allowed.has(gate(stat)?.parent)?gate(stat).parent:'root');
}
// Ancestors are immediately valid. Ask the worker which non-ancestor branches
// also contain every event of the selected gate; those are valid denominators.
function loadDenominatorCandidates(stat){
 if(stat==='root')return;
 const entryId=state.ui.sampleId,signature=JSON.stringify(analysisPlan()),key=entryId+'|'+stat+'|'+signature;
 const apply=ids=>{if(statId()!==stat||state.ui.sampleId!==entryId||JSON.stringify(analysisPlan())!==signature)return;
  const allowed=new Set(['root',...ancestors(stat).map(g=>g.id)]);if(gate(stat))allowed.add(stat);for(const id of ids)allowed.add(id);applyDenominatorOptions(stat,allowed);};
 const cached=denominatorContainment.get(key);if(cached){apply(cached);return;}
 try{analysisRequest('containment',{sampleId:entryId,plan:analysisPlan(),gate:stat,denominators:logicalGates().filter(g=>!g.ui_internal).map(g=>g.id)})
  .then(result=>{const ids=(result.denominators||[]).filter(item=>item.contains).map(item=>item.id);denominatorContainment.set(key,ids);apply(ids);}).catch(()=>{});}catch{}
}
function treeRows(){
 if(!state.workspace.entries.length){$('gate-tree').innerHTML='';return;}
 const focused=document.activeElement,focusGate=focused?.closest?.('#gate-tree [data-gate]')?.dataset?.gate||null,focusFold=focused?.closest?.('#gate-tree [data-collapse-display]')?.dataset?.collapseDisplay||null;
 const projection=populationProjection(),nodes=projection?.nodes||[{id:'root',populationId:'root',kind:'root',view:currentView()},...logicalGates().map(g=>({id:g.id,populationId:g.id,kind:'gate',view:definitionView(g)}))],all=listProjection(nodes);
 // Collapse is stored per group and display id. listProjection is a depth-first
 // walk, so hiding every following row deeper than the collapsed one is enough.
 const groupId=WS.activeGroup(state).id,collapsed=state.ui.populationCollapsed||{},collapseKey=id=>groupId+':'+id;
 const parents=new Set(all.map(n=>n.parentDisplayId).filter(Boolean));
 const rows=[];let hideDepth=null;
 for(const n of all){
  if(hideDepth!==null&&n.listDepth>hideDepth)continue;
  hideDepth=null;rows.push(n);
  if(parents.has(n.id)&&collapsed[collapseKey(n.id)])hideDepth=n.listDepth;
 }
 $('gate-tree').innerHTML=rows.map(n=>{const g=gate(n.populationId),row=countRow(n.populationId),level=n.listDepth,axis=nodes.filter(q=>q.populationId===n.populationId).length>1?displayAxis(n.view):'',viewName=['view','root-view'].includes(n.kind)?(n.name||name(n.populationId)):name(n.populationId),viewSelected=state.ui.statViewId?state.ui.statViewId===n.id:n.populationId===statId()&&(n.kind==='gate'||n.kind==='root'),branch=parents.has(n.id),folded=!!collapsed[collapseKey(n.id)];
 // The hover tip names the gate's own axes (x × y, or just x for a 1D range),
 // not only the axes of a derived display view. A gate whose channels cannot be
 // resolved for the current sample simply gets no axis text instead of breaking
 // the whole list.
 let axisHint='';try{axisHint=displayAxis(n.view||(g?definitionView(g):currentView()));}catch{axisHint='';}
 return `<div class="population-row-wrap" data-population="${html(n.populationId)}" data-display-parent="${html(n.parentDisplayId||'')}" style="--level:${level}">${listGuides(level)}${branch?`<button type="button" class="population-toggle" data-collapse-display="${html(n.id)}" aria-expanded="${!folded}" aria-label="${folded?'展开':'折叠'} ${html(viewName)}" title="${folded?'展开':'折叠'}">${folded?'▸':'▾'}</button>`:''}<button class="gate-row ${axis?'has-view-label':''} ${viewSelected?'active':''} ${row?.error?'error':''}" data-gate="${html(n.populationId)}" data-population-view="${html(n.id)}" draggable="false" data-plot-source="${html(JSON.stringify(captureDisplayNode(n)))}" style="--level:${level}" title="${html(row?.error||viewName+(axisHint?' · '+axisHint:''))}"><span class="gate-swatch ${g?.ui_exclusion?'exclusion-swatch':''}" style="background:${g?.color||'#728593'}"></span><span class="gate-name">${html(viewName)}${g?.ui_exclusion?' ⊖':''}${axis?`<span class="population-view-axis"> · ${html(axis)}</span>`:''}</span><span class="gate-freq">${percent(row?.percent_parent)}<small>${number(row?.count,0)}</small></span></button><div class="population-attachments">${umapAttachments(n.populationId,n.id)}</div></div>`;}).join('');
 if(focusGate){const next=Array.from($('gate-tree').querySelectorAll('[data-gate]')).find(node=>node.dataset.gate===focusGate);if(next)next.focus();}
 if(focusFold){const next=$('gate-tree').querySelector('[data-collapse-display="'+focusFold+'"]');if(next)next.focus();}
 const selected=gate(statId());$('delete-gate').disabled=!gate(statId());$('selected-gate-name').disabled=!selected;$('rename-selected-gate').disabled=!selected;$('selected-gate-name').value=selected?.id||'';$('rename-gate-error').textContent='';$('enter-population').disabled=!emptyPanelActive()&&statId()===state.ui.parent&&(!state.ui.statViewId||state.ui.statViewId===state.ui.activeViewId);$('up-population').disabled=state.ui.parent==='root'&&!activeBranch();const stat=statId(),baseAllowed=new Set(['root',...ancestors(stat).map(g=>g.id)]);if(stat!=='root'&&gate(stat))baseAllowed.add(stat);applyDenominatorOptions(stat,baseAllowed);loadDenominatorCandidates(stat);
}

// Non-fluorescence channels (Time, FSC/SSC) come before the fluorescence block,
// with one hairline between the two. Acquisition order is NOT assumed: a
// Thermo/Attune export lists FSC-H/SSC-H/FSC-W/SSC-W after the fluorescence
// block, so the picker groups the channels instead of splitting at the first
// non-scatter entry (which used to leave those scatter channels below the line).
// `marker` names the channel used by the other axis and the letter shown in
// the checkmark gutter, so an axis picker always shows where the counterpart is.
function channelOptions(selected,marker=null){
 const scatter=channel=>/^(?:FSC|SSC|Time)(?:$|[-_\s])/i.test(channel.pnn);
 const channels=sample().channels,ordered=[...channels.filter(scatter),...channels.filter(c=>!scatter(c))];
 return ordered.map((c,index)=>{
  const divider=index>0&&!scatter(c)&&scatter(ordered[index-1]);
  const other=marker&&marker.channel&&c.pnn===marker.channel&&c.pnn!==selected;
  const classes=[divider?'channel-divider':'',other?'channel-other-axis':''].filter(Boolean).join(' ');
  return `<option value="${html(c.pnn)}" ${c.pnn===selected?'selected':''}${classes?` class="${classes}"`:''}${other?` data-axis-mark="${html(marker.axis)}"`:''}>${html(label(c.pnn))}</option>`;
 }).join('');
}
function breadcrumbs(){const branch=activeBranch(),prefix=branch?`<button data-subset-umap="${html(branch.runId)}">UMAP</button><span class="crumb-divider" aria-hidden="true">/</span>`:'';$('breadcrumbs').innerHTML=prefix+[{id:'root'},...ancestors(state.ui.parent)].map((g,i)=>`${i?'<span class="crumb-divider" aria-hidden="true">/</span>':''}<button data-parent="${html(g.id)}">${html(name(g.id))}</button>`).join('');}
function selectedStat(){if(emptyPanelActive()&&!state.ui.statSelected){renderBlankPanel();return;}const r=countRow(statId()),den=$('stat-denominator').value||'root',dr=countRow(den);$('stats-title').textContent=name(statId());$('stat-count').textContent=number(r?.count,0);$('denominator-caption').textContent='占 '+name(den);const isAncestor=den==='root'||den===statId()||ancestors(statId()).some(g=>g.id===den);$('stat-percent').textContent=isAncestor?percent(dr?.count&&r?.count!=null?100*r.count/dr.count:null):'需检查包含';if(!isAncestor){const statGate=statId();analysisRequest('summary',{sampleId:state.ui.sampleId,plan:analysisPlan(),stats:[{gate:statGate,channel:$('stat-channel').value,denominator:den,space:statSpace()}]}).then(result=>{if((emptyPanelActive()&&!state.ui.statSelected)||statId()!==statGate||$('stat-denominator').value!==den)return;const s=result.statistics[0];$('stat-percent').textContent=s.error?'不包含':percent(s.percent_reference);}).catch(()=>{$('stat-percent').textContent='—';});}let stats=statsReply&&statsReply.gate===statId()?statsReply:(!emptyPanelActive()&&reply?.stats?reply.stats:{});if(stats.statistics)stats=stats.statistics;const rows=[['Median',stats.median],['Mean',stats.mean],['Geo. mean',stats.geometric_mean],['CV (%)',stats.cv]];const extra=[['SD',stats.std],['Robust CV (%)',stats.rcv],['P01',stats.q01],['P05',stats.q05],['P25',stats.q25],['P75',stats.q75],['P95',stats.q95],['P99',stats.q99],['非有限事件',stats.n_nonfinite]];const metricKeys={'Median':'median','Mean':'mean','Geo. mean':'geometric_mean','CV (%)':'cv','SD':'std','Robust CV (%)':'rcv','P01':'q01','P05':'q05','P25':'q25','P75':'q75','P95':'q95','P99':'q99'};const rr=arr=>arr.map(([k,v])=>`<div class="metric-row" draggable="true" data-stat-payload='${html(JSON.stringify({gate:statId(),metric:metricKeys[k],channel:$('stat-channel').value||state.ui.x,denominator:den}))}' title="拖到组图画布可加入统计量"><dt>${k}</dt><dd>${number(v)}</dd></div>`).join('');$('intensity-stats').innerHTML=rr(rows)+`<details class="metric-extra"><summary>更多统计与分位数</summary>${rr(extra)}</details>`+(r?.count<100?'<p class="metric-warning">该群体少于 100 个事件，请谨慎解释。</p>':'');$('stat-space-note').textContent=`${state.workspace.entries.length?sample().name+'；':''}${statSpace()} 空间；${activeBranch()?'仅当前样本的 UMAP 圈选子集':`统计基于全部 ${sample().event_count<sample().total_count?'内嵌抽样':'内嵌'}事件`}。几何均值遇非正值留空。`;}
async function updateSelectedStats(){if(state.ui.noSample||!state.workspace.entries.length)return;const token=++statsSeq,id=statId(),entryId=state.ui.sampleId,groupId=WS.activeGroup(state).id,plan=clone(analysisPlan()),signature=JSON.stringify(plan),ch=$('stat-channel').value||state.ui.x,pending={entryId,signature};statsPending=pending;try{const result=await analysisRequest('summary',{sampleId:entryId,plan,stats:[{gate:id,channel:ch,denominator:gate(id)?.parent||'root',space:statSpace()}]});if(token!==statsSeq||entryId!==state.ui.sampleId||groupId!==WS.activeGroup(state).id||signature!==JSON.stringify(analysisPlan())||id!==statId())return;statsReply=result.statistics?.[0]||{};statCounts={entryId,signature,counts:result.counts||[]};treeRows();selectedStat();}catch(e){if(token===statsSeq)message(e.message,true);}finally{if(statsPending===pending)statsPending=null;}}

function rangeFor(ch,s=sample()){return contextualRange(s,analysisPlan(),ch,state.ui.ranges);}
function ordinaryPlotOptions(entry,plan,view,data={},overrides={}){
 // Measure the main plot only when the caller did not give the size (avoids a forced layout).
 const x=view.x,y=view.y||x,box=overrides.width&&overrides.height?null:$('plot-container').getBoundingClientRect(),w=overrides.width||box?.width||720,h=overrides.height||box?.height||540;
 // The dense boards (twelve/twenty/twenty-five/thirty-six) keep the plot's default compact axis title.
 const axisFontSize=['twelve','twenty','twenty-five','thirty-six'].includes(state.ui.plotBoard?.layout||'single')?undefined:(Plot.isCompact(w,h)?13:15);
 return {axisFontSize,x:data?.x||[],y:data?.y||[],mask:data?.mask||[],plotProduct:data?.plotProduct,highlight:data?.highlight||null,highlightColor:'#d849a2',type:view.type,xRange:contextualRange(entry,plan,x,view.ranges),yRange:contextualRange(entry,plan,y,view.ranges),xTransform:contextualTransform(entry,plan,x),yTransform:contextualTransform(entry,plan,y),xLabel:channelLabelFor(entry,plan,x),yLabel:view.type==='histogram'?'':channelLabelFor(entry,plan,y),title:'',subtitle:'',compact:Plot.isCompact(w,h),color:fluorColor(x),colormap:view.colormap||'classic',dotPalette:view.dotPalette||'blue',linePalette:view.linePalette||'auto',densityStyle:densityStyle(view.densityStyle),histMode:view.histMode||'count',dark:dark(),...overrides};
}
function plotOptions(data=reply,overrides={}){return ordinaryPlotOptions(sample(),analysisPlan(),currentView(),data,{highlight:highlightTarget()?data?.highlight:null,highlightColor:gate(currentTrackingGate())?.color||'#d849a2',...overrides});}
function resizeCanvas(c,w,h,dpr=devicePixelRatio||1){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);c.getContext('2d').setTransform(dpr,0,0,dpr,0,0);}
function positionAxisLabels(w,h){if(!mapping)return;for(const key of ['x','y']){const node=$(key+'-axis'),axis=mapping.axisLabels?.[key];if(!axis){node.hidden=true;continue;}node.hidden=key==='y'&&state.ui.type==='histogram';node.textContent=axis.text;node.title=axis.fullText+' · 单击调整坐标轴';node.setAttribute('aria-label','调整 '+key.toUpperCase()+' 轴 '+axis.fullText);node.style.font=axis.font;node.style.fontSize=axis.fontSize+'px';node.style.fontFamily=axis.fontFamily;node.style.left=axis.center[0]+'px';node.style.top=axis.center[1]+'px';node.style.width=Math.min(axis.availableWidth,Math.max(axis.width,24))+'px';node.style.transform='translate(-50%,-50%)'+(axis.rotate?' rotate('+axis.rotate+'deg)':'');}}
function populationMetrics(cfg,rows,plan,runModel=null){
 const umap=cfg.kind==='umap',id=umap?cfg.gateId||'root':cfg.gate||'root',row=(rows||[]).find(r=>(r.id??r.gate)===id),local=umap?runModel?.gates.find(g=>g.id===id):plan?.gates?.find(g=>g.id===id),parentId=local?.parent||'root';
 const rootLabel=umap?'UMAP 输入':cfg.kind==='subset'?'圈选子集':'全部事件',label=id==='root'?rootLabel:local?.label||local?.name||name(id),parent=parentId==='root'?rootLabel:(umap?runModel?.gates.find(g=>g.id===parentId)?.label:null)||name(parentId);
 return {id,label,count:row?.error?null:row?.count??null,percent:row?.error?null:row?.percent_parent??null,parent,scope:umap?'source-run-input':cfg.kind==='subset'?'source-subset-input':'source-embedded-input'};
}
// The ordinary root is its own parent, so "100% 父群体 全部事件" adds nothing there.
const ownRootMetric=metric=>metric.id==='root'&&metric.scope==='source-embedded-input';
// The header already ends with the population breadcrumb, so its count line
// drops the repeated name; batch captions keep the full label.
function metricsNumbers(metric){return 'N='+number(metric.count,0)+(ownRootMetric(metric)?'':' · '+percent(metric.percent)+' 父群体 '+metric.parent);}
function metricsText(metric){return metric.label+' · '+metricsNumbers(metric);}
function overviewBoard(){
 return !!state.ui.overview && !boardFocus && !!boardController?.isMulti();
}
function overviewName(name){
 const parts=ENTRY_INDEX.exec(name),stem=parts?.[2]||name;
 if(stem.length<=13)return name;
 return (parts?parts[1]+'_':'')+stem.slice(0,4)+'…'+stem.slice(-7);
}
function paintPopulationBadge(host,cfg,rows,plan,runModel=null){
 if(!host)return;let node=Array.from(host.children||[]).find(n=>n.classList?.contains('population-badge'));if(!node){node=document.createElement('div');node.className='population-badge';host.append(node);}
 const metric=populationMetrics(cfg,rows,plan,runModel);node.setAttribute('data-population-id',metric.id);node.setAttribute('data-population-scope',metric.scope);node.setAttribute('data-entry-id',cfg.entryId||'');node.setAttribute('data-source-id',cfg.sourceId||sourceId(cfg.entryId)||'');
 node.innerHTML=`<span>${html(metric.label)}</span><strong>N=${html(number(metric.count,0))}</strong>`+(ownRootMetric(metric)?'':`<span>${html(percent(metric.percent))} <small>父群体 ${html(metric.parent)}</small></span>`);node.title=metricsText(metric);
 // Label the denominator explicitly. A root plot may show the first direct child,
 // but never a nested population or an arbitrary row from a different sample.
 const child=metric.id==='root'&&cfg.kind!=='umap'&&plan?.gates?.find(g=>(g.parent||'root')==='root'&&!g.ui_exclusionFor&&!g.hidden);
 const key=child?populationMetrics({...cfg,gate:child.id},rows,plan):metric;
 node.setAttribute('data-summary-name',key.label);
 node.setAttribute('data-summary-value',key.id==='root'?'N='+number(key.count,0):percent(key.percent));
 if(child)node.title+=' · '+metricsText(key);
 return metric;
}
function batchPopulationCaption(button,caption,cfg,rows,plan,runModel=null){
 const metric=populationMetrics(cfg,rows,plan,runModel);if(!caption)return null;caption.classList.add('batch-population-count');caption.textContent=metricsText(metric);caption.setAttribute('data-population-id',metric.id);caption.setAttribute('data-population-scope',metric.scope);
 const list=document.createElement('ul');list.className='batch-gate-counts';const umap=cfg.kind==='umap',candidates=(umap?runModel?.gates:plan?.gates)||[];
 for(const g of candidates){if(g.ui_internal||(g.parent||'root')!==metric.id)continue;
  if(!umap){const shape=g.ui_exclusion?plan.gates.find(q=>q.id===g.ui_exclusion.boundaryId)||g:g;let ds;try{ds=(shape.dimensions||[]).map(d=>sampleChannel(cfg.entryId,plan,d.channel));}catch{continue;}if(cfg.type==='histogram'?ds.length!==1||ds[0]!==cfg.x:ds.length!==2||!ds.includes(cfg.x)||!ds.includes(cfg.y))continue;}
  const row=(rows||[]).find(r=>(r.id??r.gate)===g.id),item=document.createElement('li');item.setAttribute('data-gate-count',g.id);item.innerHTML=`<i style="background:${html(g.color||'#617587')}"></i><span>${html(g.label||g.id)}</span><strong>N=${html(number(row?.error?null:row?.count,0))}</strong><span>${html(percent(row?.error?null:row?.percent_parent))}</span>`;list.append(item);
 }
 button.append(list);
}
function sampleChannel(entryId,plan,ch){const entry=allSamples().find(e=>e.id===entryId);return entry.channels[Core.resolveChannel(entry,ch,plan)].pnn;}
function drawBase(forExport=false){if(axisSession?.painted&&axisContextCurrent(axisSession)){axisPaint(axisSession,axisSession.painted.candidate,axisSession.painted.data);return;}if(activeUmapView)return;if(!reply||!Plot)return;let box=$('plot-container').getBoundingClientRect();
 // A hidden panel can receive a new reply without changing its eventual size.
 // Invalidate its paint, then use the last dimensions only if an export needs them.
 const visible=box.width>0&&box.height>0;
 if(!visible){
   if(!forExport){drawnSize='';mapping=null;return;}
   const [width,height]=exportFigureSize();
   box={width,height};
 }
 drawnSize=visible?box.width+'x'+box.height+'@'+(devicePixelRatio||1):'';
 resizeCanvas(canvas,box.width,box.height);resizeCanvas(overlay,box.width,box.height);lastOpts=plotOptions(reply,box.height?{width:box.width,height:box.height}:{});if(overviewBoard())lastOpts.overview=true;mapping=Plot.draw(ctx,box.width,box.height,lastOpts);positionAxisLabels(box.width,box.height);drawGates();paintPopulationBadge($('plot-container'),capturePlot(),reply.counts,analysisPlan());}
async function refresh(){const activeGroupId=state.workspace.entries.length&&!state.ui.noSample?WS.activeGroup(state).id:null;if(activeGroupId&&lastActiveGroupId&&activeGroupId!==lastActiveGroupId&&!state.ui.plotBoards?.[activeGroupId])focusFirstSubplot();lastActiveGroupId=activeGroupId;if(state.ui.noSample){++viewSeq;++statsSeq;++drawerSeq;renderNoSampleSelection();return;}if(emptyPanelActive()){++viewSeq;++statsSeq;++drawerSeq;renderBlankPanel();await renderDrawer();boardController?.render();return;}setPlotControlsDisabled(false);if(activeUmapView){syncPanel();sampleRows();applyBoardLayout();umapMount?.setMode?.(boardController?.isMulti()?'panel':'single');await umapMount?.render?.();updateUmapStats();await renderDrawer();return;}repairState();syncPanel();WS.saveActive(state);const seq=++viewSeq;if(!state.workspace.entries.length){renderEmptyWorkspace();return;}$('plots-workspace').hidden=false;$('empty-workspace').hidden=true;for(const id of ['sample-actions','precise-new','open-umap'])$(id).disabled=false;sampleRows();breadcrumbs();$('plot-type').value=state.ui.type;syncPaletteControls();$('hist-mode').value=state.ui.histMode;$('hist-mode-label').hidden=state.ui.type!=='histogram';$('palette-label').hidden=false;$('y-axis').hidden=state.ui.type==='histogram';$('comp-status').textContent='补偿设置';for(const c of ['x','y']){const ch=state.ui[c];$(c+'-axis').textContent=label(ch);$(c+'-axis').setAttribute('aria-label','调整 '+c.toUpperCase()+' 轴 '+label(ch));}
const old=$('stat-channel').value;$('stat-channel').innerHTML=channelOptions(sample().channels.some(c=>c.pnn===old)?old:state.ui.x);$('plot-error').hidden=true;if(!reply)$('plot-loading').hidden=false;try{const result=await analysisRequest('view',{sampleId:state.ui.sampleId,plan:analysisPlan(),parent:state.ui.parent,x:state.ui.x,y:state.ui.type==='histogram'?state.ui.x:state.ui.y,backgate:highlightTarget(),statGate:statId(),statChannel:$('stat-channel').value,space:'transformed'});if(seq!==viewSeq)return;reply=result;if(!activeBranch())ordinaryCounts={entryId:state.ui.sampleId,signature:JSON.stringify(state.plan),counts:clone(result.counts)};statsReply=result.stats;panelReplyCache.set(boardController?.activePanel?.()?.id||'initial',{config:capturePlot(),signature:JSON.stringify(analysisPlan()),highlightTarget:highlightTarget(),data:result});$('plot-loading').hidden=true;treeRows();selectedStat();drawBase();$('view-count').textContent=metricsNumbers(populationMetrics(capturePlot(),result.counts,analysisPlan()));const s=sample();$('sampling-note').textContent=s.event_count<s.total_count?`抽样：内嵌 ${nf.format(s.event_count)} / 原始 ${nf.format(s.total_count)} 事件；数字为抽样估计`:`全量内嵌 ${nf.format(s.event_count)} 事件；圈门与直方图使用全部事件`;if(activeBranch())$('sampling-note').textContent='UMAP 圈选子集：仅本次运行内被圈中的本样本事件；原通道门与统计按该子集计算。';const clipped=mapping?.offscale_count||0;if(clipped)$('sampling-note').textContent+=`；${nf.format(clipped)} 个事件显示在边缘（仍参与判门）`;if(analysisPlan().gates.some(g=>g.parent===state.ui.parent&&effectiveSpace(g)==='raw'&&analysisPlan().compensation!=='none'&&dimensions(g).some(c=>compensatedChannels().includes(c))))$('sampling-note').textContent+='；原始荧光门无法叠加在补偿坐标上，计数仍按 raw 计算';$('sampling-note').classList.toggle('is-sampled',s.event_count<s.total_count);$('render-time').textContent=number(result.elapsed_ms,0)+' ms';syncTrackingControls();compensationController?.refreshStatus();applyBoardLayout();if(!drag)boardController?.render();renderDrawer();}catch(e){if(seq!==viewSeq)return;$('plot-loading').hidden=true;$('plot-error').hidden=false;$('plot-error').textContent=e.message;message(e.message,true);}}
function scheduleRefresh(){clearTimeout(refreshTimer);refreshTimer=setTimeout(refresh,90);}
function selectGate(id,adjust=true){if(activeUmapView)leaveUmapMode();if(id!=='root'&&!gate(id))return;setExplicitGate(id==='root'?null:id);delete state.ui.denominator;const g=gate(id);if(adjust&&g){state.ui.parent=g.parent||'root';applyView(definitionView(g));state.ui.activeViewId=restoredDisplayId(state.ui.parent,currentView(),state.ui.populationViews?.gateParentView?.[id]);}statsReply=null;syncPanel();prunePopulationDisplays();persist({history:false});refresh();}
function autoFillEnabled(){return !!state.ui.autoFillSubplots&&!!boardController?.isMulti();}
function multiViewOptions(){const multi=!!boardController?.isMulti();$('multi-view-options').hidden=!multi;refreshEditScopes();$('auto-fill-subplots').checked=!!state.ui.autoFillSubplots;$('sync-sample-switch').checked=!!state.ui.syncSampleSwitch;$('show-population-badge').checked=state.ui.showPopulationBadge!==false;applyPopulationBadgeVisibility();}
// Resolve the logical entry before accessing a plan (hydrated samples only
// carry the entry ID). Always resolve both dimensions independently.
function planForEntry(sample){
 const g=state.workspace?.groups?.find(x=>x.id===sample?.groupId);if(!g)return state.plan;
 return WS.effectivePlan(state,g,state.workspace.entries.find(e=>e.id===sample.id));
}
let editScopePending=false;
function refreshEditScopes(){
 const g=WS.activeGroup(state), mode=WS.scopes(state,g);
 const ready=!!g&&!!state.ui.sampleId&&!state.ui.noSample;
 const local=!!activeUmapView||!!activeBranch();
 const blocked=!ready||local||editScopePending||!!emptyPanelActive();
 $('apply-gates-all').checked=mode.gates;
 const entries=state.workspace.entries.filter(e=>e.groupId===g?.id),entry=entries.find(e=>e.id===state.ui.sampleId);
 for(const [kind,label] of [['gates','圈门、变换和相关统计'],['compensation','补偿和输入数据状态']]){
  const select=$('scope-'+kind);if(!select)continue;
  select.value=mode[kind]?'group':'entry';select.disabled=blocked;
  select.title=local?'仅对普通 FCS 有效，当前为局部分支':!ready?'请选择分析样本':label+' · '+(mode[kind]?'全组 '+entries.length+' 个条目':'仅 '+entry?.name);
  select.dataset.mode=select.value;
 }
 const button=$('sync-compensation');
 if(button){button.hidden=mode.compensation||entries.length<2||local||!ready;button.disabled=blocked;}
 if($('clear-gates'))$('clear-gates').title='删除'+(local?'局部分支':mode.gates?'当前分组':'当前样本')+'的全部门，可用撤销恢复';
}
function scopeContext(){
 const group=WS.activeGroup(state);
 return JSON.stringify([group.id,group.name,WS.scopes(state,group),state.ui.sampleId,state.ui.noSample,state.plan,group.plan,
  state.workspace.entries.filter(e=>e.groupId===group.id).map(e=>[e.id,e.name,e.sourceId,e.plan])]);
}
function confirmScopeChange(title,detail){
 return new Promise(resolve=>{
  const dlg=document.createElement('dialog');
  dlg.className='scope-confirm';dlg.setAttribute('aria-labelledby','scope-change-title');dlg.setAttribute('aria-describedby','scope-change-detail');
  dlg.innerHTML='<form method="dialog"><h2 id="scope-change-title"></h2><p id="scope-change-detail"></p><div class="dialog-actions"><button type="submit" value="cancel" autofocus>取消</button><button type="submit" class="primary" value="apply">确认应用</button></div></form>';
  dlg.querySelector('h2').textContent=title;dlg.querySelector('p').textContent=detail;
  document.body.append(dlg);
  dlg.addEventListener('close',()=>{dlg.remove();resolve(dlg.returnValue==='apply');},{once:true});
  dlg.showModal();
 });
}
// Physical IDs may overlap logical IDs, so do not map them again.
function validateScopeSource(sourceId,plan){
 return new Promise((resolve,reject)=>{
  const requestId=++requestSeq;waiting.set(requestId,{resolve,reject});
  try{worker.postMessage({requestId,action:'validate',sampleId:sourceId,plan});}
  catch(error){waiting.delete(requestId);reject(error);}
 });
}
async function changeEditScope(kind,shared,once=false){
 const group=WS.activeGroup(state),mode=WS.scopes(state,group);
 if(editScopePending||!group||!state.ui.sampleId||state.ui.noSample||activeBranch()||activeUmapView||emptyPanelActive()||(!once&&shared===mode[kind])){refreshEditScopes();return;}
 const title=kind==='gates'?'圈门':'补偿',label=once?'仅同步补偿到本组':title+'切换为'+(shared?'全组共享':'逐样本独立');
 const owner=state, signature=scopeContext();
 const current=()=>state===owner&&scopeContext()===signature&&!activeBranch()&&!activeUmapView&&!emptyPanelActive();
 try{
  const proposal=WS.scopeProposal(state,kind,shared,once),changed=proposal.items.filter(i=>i.changed);
  if(once&&!changed.length){message('本组的补偿设置已经一致。');return;}
  editScopePending=true;refreshEditScopes();
  if(changed.length){
   const counts=[['gates','门'],['transforms','变换'],['compensation','补偿'],['other','其他方案设置']]
    .map(([k,t])=>[t,changed.filter(item=>item[k]).length]).filter(([,n])=>n).map(([t,n])=>t+'差异 '+n+' 份');
   const detail='来源为「'+sample().name+'」。分组「'+group.name+'」中 '+changed.length+' / '+proposal.items.length+' 份方案将改变。\n'+counts.join(' · ')+'\n'+
    (kind==='compensation'?'保留各样本的门与变换。'+(once?'同步后仍可逐样本修改补偿。':'今后本组共享补偿。'):'采用当前样本的圈门、变换及相关设置，保留补偿范围。')+'\n\n'+changed.slice(0,5).map(i=>i.name).join('、')+(changed.length>5?' 等':'')+'\n可通过撤销恢复。';
   if(!await confirmScopeChange(label,detail)){message('已取消，方案未改动。');return;}
   if(!current())throw new Error('当前样本或方案已变化，请重新操作。');
   const seen=new Set();
   for(const item of changed){
    const key=JSON.stringify([item.sourceId,item.plan]);if(seen.has(key))continue;seen.add(key);
    const valid=await validateScopeSource(item.sourceId,item.plan);
    if(!current())throw new Error('当前样本或方案已变化，请重新操作。');
    if(!valid?.valid)throw new Error('「'+item.name+'」无法应用，已保留原方案。'+Object.values(valid?.errors||{}).join('；'));
   }
  }
  const before=snapshot();
  WS.applyScope(state,proposal);
  panelReplyCache.clear();statsCache.clear();reply=null;mapping=null;statsReply=null;
  commit(before,label+(changed.length?' · 已更新 '+changed.length+' 份方案':''));
 }catch(e){message('范围未更改。'+e.message,true);}
 finally{editScopePending=false;refreshEditScopes();}
}
function setGatesApplyToAll(on){return changeEditScope('gates',on);}
function applyPopulationBadgeVisibility(){document.body.classList.toggle('hide-population-badge',state.ui.showPopulationBadge===false);}
function autoEnterPopulation(id,display){
 const g=gate(id);if(!g)return false;
 cancelPointerDrag();draft=[];const nextDisplay=display||primaryPopulationView(id),base=nextDisplay?.view||definitionView(g),v=!nextDisplay||base.viewOrigin==='created'||base.viewOrigin==='derived'?nextLevelGateView(base,state.ui.parent):base,cfg={...capturePlot(),gate:id,x:v.x,y:v.y,type:v.type,ranges:clone(v.ranges||{}),colormap:v.colormap||state.ui.colormap,dotPalette:v.dotPalette||'blue',linePalette:v.linePalette||'auto',densityStyle:densityStyle(v.densityStyle),histMode:v.histMode||state.ui.histMode};
 const ui=capturePanelUI();ui.views[state.ui.parent]=currentView();ui.history.push({populationId:state.ui.parent,viewId:activePopulationView()?.id||null,...currentView()});if(ui.history.length>100)ui.history.shift();ui.selected=id;ui.activeViewId=nextDisplay?.id||null;
 if(!boardController.emptySubpanelIds().length){const panel=boardController.activePanel();if(!panel?.config)return false;return boardController.dropPanel(panel.id,cfg,ui);}
 return boardController.enterIntoEmpty(cfg,ui);
}
function syncPaletteControls(){
 const select=$('colormap'),kind=state.ui.type==='dots'?'dots':state.ui.type==='density'?'density':'line';
 if(select.dataset.paletteKind!==kind){const ink=[['blue','蓝色'],['teal','青绿'],['purple','紫色'],['orange','橙色'],['gray','灰色']],entries=kind==='dots'?ink:kind==='line'?[['auto','自动（通道色）'],...ink]:[['classic','经典流式'],['viridis','Viridis'],['gray','灰阶']];select.innerHTML=entries.map(([value,label])=>`<option value="${value}">${label}</option>`).join('');select.dataset.paletteKind=kind;}
 select.value=kind==='dots'?state.ui.dotPalette||'blue':kind==='line'?state.ui.linePalette||'auto':state.ui.colormap||'classic';$('palette-label').hidden=!!activeUmapView;
}
function saveCurrentStyle(){
 if(!PV?.setStyle||activeUmapView||emptyPanelActive())return;
 const node=activePopulationView();if(!node)return;
 const style=state.ui.type==='density'?{colormap:state.ui.colormap,densityStyle:densityStyle(state.ui.densityStyle)}:state.ui.type==='dots'?{dotPalette:state.ui.dotPalette||'blue'}:{linePalette:state.ui.linePalette||'auto'};
 state.ui.populationViews=PV.setStyle(state.ui.populationViews,node.id,style);
}
function groupRootView(channels=sample()?.channels?.map(c=>c.pnn)||[],group=WS.activeGroup(state)){
 const saved=group?.view?.populationViews?.items?.find(item=>item.populationId==='root')?.view||{},x0=channels.includes('FSC-A')?'FSC-A':channels[0],y0=channels.includes('SSC-A')?'SSC-A':channels[1]||x0;
 return {...clone(saved),x:channels.includes(saved.x)?saved.x:x0,y:channels.includes(saved.y)?saved.y:y0,type:saved.type||'density',ranges:clone(saved.ranges||{}),colormap:saved.colormap||'classic',dotPalette:saved.dotPalette||'blue',linePalette:saved.linePalette||'auto',densityStyle:densityStyle(saved.densityStyle),histMode:saved.histMode||'count'};
}
function viewMatchesPopulation(id,v){
 const channels=sample()?.channels?.map(c=>c.pnn)||[];
 if(!v||!channels.includes(v.x)||(v.type!=='histogram'&&!channels.includes(v.y)))return false;
 if(v.viewId){const display=populationDisplay(v.viewId);if(!display||display.populationId!==id||PV.viewKey(display.view,populationViewOptions())!==PV.viewKey(v,populationViewOptions()))return false;}
 return true;
}
function nextLevelGateView(v,parentId){
 if(parentId!=='root'||!v||v.type==='histogram')return v;
 const axes=new Set([v.x,v.y]);
 if(v.x===v.y||!axes.has('FSC-A')||!axes.has('SSC-A'))return v;
 const channel=name=>sample().channels.map(c=>c.pnn).find(pnn=>String(pnn).toUpperCase()===name);
 const a=channel('FSC-A'),w=channel('FSC-W'),h=channel('FSC-H');
 // Without any pulse-width/height channel the next level stays on the parent axes.
 if(!w&&!h)return v;
 return {...v,x:w||a||v.x,y:h||a||v.y,type:'density',ranges:{},viewOrigin:'derived'};
}
function enterPopulation(id,restore=false,display=null,{intent=restore?'back':'enter'}={}){if(intent==='enter'&&id!=='root'&&id!==state.ui.parent&&autoFillEnabled()&&!activeUmapView&&!emptyPanelActive())return autoEnterPopulation(id,display);if(activeUmapView)leaveUmapMode();if(id!=='root'&&!gate(id))return;cancelPointerDrag();draft=[];state.ui.views||={};state.ui.panelHistory||=[];if(restore){const i=state.ui.panelHistory.findLastIndex(v=>v.populationId===id&&viewMatchesPopulation(id,v));if(i>=0){const v=state.ui.panelHistory[i];state.ui.panelHistory=state.ui.panelHistory.slice(0,i);state.ui.parent=id;state.ui.selected=id;state.ui.statSelected=id;applyView(v);state.ui.activeViewId=restoredDisplayId(id,v,v.viewId);state.ui.statViewId=state.ui.activeViewId;syncPanel();prunePopulationDisplays();persist({history:false});refresh();return;}}const parentId=state.ui.parent,nextDisplay=display||primaryPopulationView(id),different=id!==parentId||(nextDisplay&&nextDisplay.id!==state.ui.activeViewId);if(different){state.ui.views[parentId]=currentView();state.ui.panelHistory.push({populationId:parentId,viewId:state.ui.activeViewId||null,...currentView()});if(state.ui.panelHistory.length>100)state.ui.panelHistory.shift();}const g=gate(id),base=nextDisplay?.view||(g?definitionView(g):state.ui.views.root||groupRootView()),v=g&&(!nextDisplay||base.viewOrigin==='created'||base.viewOrigin==='derived')?nextLevelGateView(base,state.ui.parent):base;state.ui.parent=id;state.ui.selected=id;state.ui.statSelected=id;applyView(v);state.ui.activeViewId=restoredDisplayId(id,v,nextDisplay?.id);state.ui.statViewId=state.ui.activeViewId;statsReply=null;syncPanel();prunePopulationDisplays();persist({history:false});fillBlankActivePanel()||refresh();}

function upPopulation(){if(activeUmapView){const run=(state.embeddings||[]).find(r=>r.id===activeUmapView.runId),parent=run?.provenance?.gate||'root';leaveUmapMode();enterPopulation(parent,false,null,{intent:'back'});return;}if(state.ui.parent==='root'&&activeBranch()){const b=activeBranch();enterEmbedding(b.runId,b.gateId);return;}if(state.ui.parent==='root')return;const childId=state.ui.parent,parentId=gate(childId)?.parent||'root',origin=state.ui.populationViews?.gateParentView?.[childId],display=origin?populationDisplay(origin):null;enterPopulation(parentId,true,display?.populationId===parentId?display:null);}

// Parent level for one board panel's "↑" button. Same levels as upPopulation:
// an FCS gate goes to its parent gate, a subset branch root returns to its UMAP
// run, and a UMAP panel returns to the population that launched it. Null means
// there is no parent (the button stays disabled); no global state is touched.
function parentPanelConfig(cfg,panel){
 if(!cfg)return null;
 const entry=allSamples().find(s=>s.id===cfg.entryId),group=state.workspace.groups.find(g=>g.id===cfg.groupId);
 if(!entry||!group)return null;
 const channels=entry.channels.map(c=>c.pnn),x0=channels.find(c=>c==='FSC-A')||channels[0],y0=channels.find(c=>c==='SSC-A')||channels[1]||x0;
 const fromView=(gateId,plan)=>{const local=gateId==='root'?null:(plan||group.plan).gates?.find(value=>value.id===gateId),view=local?definitionView(local):(group.view||{});
  const histogram=view.type==='histogram';
  return {kind:'fcs',entryId:entry.id,groupId:group.id,gate:gateId,x:channels.includes(view.x)?view.x:x0,y:channels.includes(view.y)?view.y:(histogram?x0:y0),type:histogram?'histogram':(view.type||'density'),space:'transformed',ranges:clone(view.ranges||cfg.ranges||{}),colormap:view.colormap||cfg.colormap||'classic',dotPalette:view.dotPalette||cfg.dotPalette||'blue',linePalette:view.linePalette||cfg.linePalette||'auto',densityStyle:densityStyle(view.densityStyle),histMode:view.histMode||cfg.histMode||'count'};};
 if(cfg.kind==='umap'){
  const run=(state.embeddings||[]).find(r=>r.id===cfg.runId);if(!run)return null;
  const gateId=run.provenance?.gate||'root';
  if(gateId!=='root'&&!group.plan.gates.some(g=>g.id===gateId))return null;
  return fromView(gateId,group.plan);
 }
 if(cfg.kind==='subset'){
  const branch=state.subsetAnalyses?.items?.find(b=>b.id===cfg.branchId&&b.runId===cfg.runId&&b.groupId===cfg.groupId)||stagedBranches.get(cfg.branchId);
  if(!branch)return null;
  if(cfg.gate!=='root'){
   const g=branch.plan?.gates?.find(value=>value.id===cfg.gate);if(!g)return null;
   return {...clone(cfg),gate:g.parent||'root'};
  }
  const run=(state.embeddings||[]).find(r=>r.id===cfg.runId);if(!run)return null;
  return globalThis.FacsUmapView.createConfig(run,{gateId:branch.gateId||null,entryId:cfg.entryId,sourceId:cfg.sourceId,groupId:cfg.groupId});
 }
 if(cfg.gate==='root')return null;
 const entryPlan=planForEntry(entry),g=(entryPlan.gates||[]).find(value=>value.id===cfg.gate);if(!g)return null;
 const parentId=g.parent||'root',history=Array.isArray(panel?.ui?.history)?panel.ui.history:[],usable=v=>v&&channels.includes(v.x)&&(v.type==='histogram'||channels.includes(v.y));
 const saved=[...history].reverse().find(v=>v.populationId===parentId&&usable(v));
 const populationViews=group.view?.populationViews,associatedId=populationViews?.gateParentView?.[g.id],associated=associatedId&&populationViews.items?.find(item=>item.id===associatedId),primary=populationViews?.items?.find(item=>item.populationId===parentId);
 const fallback=associated?.populationId===parentId?associated.view:primary?.view|| (parentId==='root'?groupRootView(channels,group):definitionView((entryPlan.gates||[]).find(value=>value.id===parentId)));
 const view=saved||fallback||groupRootView(channels,group);
 return {...clone(cfg),kind:'fcs',gate:parentId,x:channels.includes(view.x)?view.x:x0,y:view.type==='histogram'?x0:(channels.includes(view.y)?view.y:y0),type:view.type||'density',ranges:clone(view.ranges||{}),colormap:view.colormap||cfg.colormap||'classic',dotPalette:view.dotPalette||cfg.dotPalette||'blue',linePalette:view.linePalette||cfg.linePalette||'auto',densityStyle:densityStyle(view.densityStyle),histMode:view.histMode||cfg.histMode||'count'};
}

function setTool(next){if(emptyPanelActive()){tool=next;overlay.dataset.tool=next;for(const b of $('gate-tools').querySelectorAll('[data-tool]'))b.setAttribute('aria-pressed',String(b.dataset.tool===next));return;}if(activeUmapView){if(['tracking','range','bisect'].includes(next))return;tool=next;umapMount?.setTool(next);syncUmapControls();return;}const cancelled=cancelPointerDrag();tool=next;draft=[];overlay.dataset.tool=next;for(const b of $('gate-tools').querySelectorAll('[data-tool]'))b.setAttribute('aria-pressed',String(b.dataset.tool===next));if(['range','bisect'].includes(next)&&state.ui.type!=='histogram'){state.ui.type='histogram';refresh();}else if(['polygon','freehand','exclude','tracking','rectangle','ellipse','quadrant'].includes(next)&&state.ui.type==='histogram'){state.ui.type='density';refresh();}drawGates();if(cancelled?.before)refresh();message(({select:'拖动门或顶点进行调整；双击进入群体',polygon:'逐点单击；双击、Enter 或点击起点闭合',freehand:'按住拖动一笔圈门；松开自动闭合，Esc 取消',exclude:'一笔圈出要排除的区域；门内为当前父群体减去圈内事件',tracking:'按住手绘追踪群体；松开创建追踪门，返回上层仍高亮相同事件',rectangle:'拖动绘制矩形门',ellipse:'从长轴一端拖至另一端；四个方柄缩放、圆柄旋转',quadrant:'点击创建四个象限；上下臂横向、左右臂纵向调整，中心平移全部阈值',range:'在直方图上拖动选择范围',bisect:'在直方图上点击设定正负阈值'})[next]);}
function defaultName(){return 'Gate '+(logicalGates().length+1);}
function uniqueId(base){let id=base,i=2;while(id==='root'||gate(id))id=base+' '+i++;return id;}
function newGate(shape,options={}){const before=snapshot();const g={id:uniqueId(defaultName()),parent:state.ui.parent,space:'transformed',color:colors[analysisPlan().gates.length%colors.length],...shape};analysisPlan().gates.push(g);rememberGateView(g);setExplicitGate(g.id);draft=[];hover=null;if(options.highlightTracking)setHighlightMode({mode:'tracking',enabled:true,trackingGate:g.id},{persistChange:false,redraw:false});commit(before,'已创建 '+g.id+'；右侧可改名，当前工具保持不变');}
// Tracking gates are ordinary plan geometry, evaluated against every embedded event.
function createTrackingGate(vertices){const id=uniqueId('追踪 '+(analysisPlan().gates.filter(g=>g.tracking).length+1));newGate({id,parent:state.ui.parent,type:'polygon',space:'transformed',dimensions:[{channel:state.ui.x},{channel:state.ui.y}],vertices,tracking:true,color:'#e84bc8'},{highlightTracking:true});return gate(id);}
function linkedGates(kind,p){const before=snapshot(),base=uniqueId(kind==='quadrant'?'Q':'Threshold'),group=Date.now().toString(36);const [x,y]=p;const combos=kind==='quadrant'?[[false,false,'− / −'],[true,false,'+ / −'],[false,true,'− / +'],[true,true,'+ / +']]:[[false,false,'−'],[true,false,'+']];for(const [xp,yp,n] of combos){const shape=kind==='quadrant'?{type:'quadrant',dimensions:[{channel:state.ui.x},{channel:state.ui.y}],quadrant:{version:1,xTop:x,xBottom:x,yLeft:y,yRight:y,sector:(xp?'+':'-')+(yp?'+':'-')}}:{type:'rectangle',dimensions:[{channel:state.ui.x,[xp?'min':'max']:x}]};analysisPlan().gates.push({id:uniqueId(base+' '+n),parent:state.ui.parent,space:'transformed',...shape,color:colors[analysisPlan().gates.length%colors.length],ui_group:{id:group,type:kind,...(kind==='quadrant'?{version:1}:{}),x:state.ui.x,y:state.ui.y,x_threshold:x,y_threshold:y}});}const created=analysisPlan().gates.filter(g=>g.ui_group?.id===group);for(const g of created)rememberGateView(g,created.map(child=>child.id));setExplicitGate(analysisPlan().gates.at(-1).id);draft=[];hover=null;commit(before,'已创建'+(kind==='quadrant'?'四个不重叠象限':'正负两个群体')+'；拖动分界线可调整');}
function renameViewReferences(oldId,newId){
 if(PV)state.ui.populationViews=PV.rename(state.ui.populationViews,oldId,newId);
 if(!activeBranch()&&globalThis.FacsEmbeddingGates)state.embeddingAttachments=globalThis.FacsEmbeddingGates.renameParent(state.embeddingAttachments,WS.activeGroup(state).id,oldId,newId);
 for(const key of ['parent','selected','statSelected','denominator','trackingGate','actionGate'])if(state.ui[key]===oldId)state.ui[key]=newId;
 for(const key of ['views','gateViews'])if(state.ui[key]?.[oldId]){state.ui[key][newId]=state.ui[key][oldId];delete state.ui[key][oldId];}
 for(const column of state.ui.tableColumns||[])for(const key of ['gate','denominator'])if(column[key]===oldId)column[key]=newId;
 renamePanelReferences(oldId,newId);
}
function renameGate(id,newId){const g=gate(id),nameValue=newId.trim();if(!g)throw new Error('请选择已有门');if(!nameValue||nameValue==='root'||(nameValue!==id&&gate(nameValue)))throw new Error('名称不能为空、root 或与已有门重名');if(nameValue===id)return;const before=snapshot();setAnalysisPlan(Workbench.renamePlanReferences(analysisPlan(),id,nameValue));renameViewReferences(id,nameValue);commit(before,'门已改名为 '+nameValue);}
function createExclusionGate(vertices){const before=snapshot(),id=uniqueId('排除 '+(logicalGates().filter(g=>g.ui_exclusion).length+1)),boundaryId=uniqueId('__exclude_'+Date.now().toString(36)),color='#b45d50',boundary={id:boundaryId,parent:state.ui.parent,type:'polygon',space:'transformed',dimensions:[{channel:state.ui.x},{channel:state.ui.y}],vertices,color,ui_internal:true,ui_exclusionFor:id},g={id,parent:state.ui.parent,type:'boolean',operator:'not',refs:[boundaryId],color,ui_exclusion:{boundaryId}};analysisPlan().gates.push(boundary,g);rememberGateView(g);setExplicitGate(id);draft=[];commit(before,'已创建 '+id+'；保留父群体中圈外事件');return g;}

function pruneLayoutItems(removed){
 const group=WS.activeGroup(state),branch=activeBranch();
 // Layout items are ordinary FCS bindings. Local UMAP channel branches do
 // not own them. A sample-only removal must preserve shared template items.
 if(!group||branch)return;
 const perEntry=!WS.scopes(state,group).gates;
 for(const layout of state.layouts?.items||[]){
  if(layout.groupId!==group.id)continue;
  const items=layout.items||[],drop=new Set();
  for(const item of items){
   const boundSample=item.kind==='figure'?item.sample:items.find(figure=>figure.kind==='figure'&&figure.id===item.attach)?.sample;
   if(perEntry&&boundSample!==state.ui.sampleId)continue;
   const ref=item.kind==='figure'?item.plot?.gate:item.kind==='stat'?item.gate:null;
   if(ref&&ref!=='root'&&removed.has(ref))drop.add(item.id);
  }
  for(const item of items)if(item.attach&&drop.has(item.attach))drop.add(item.id);
  if(drop.size)layout.items=items.filter(item=>!drop.has(item.id));
 }
}
function clearGroupGates(){
 if(emptyPanelActive()||!state.workspace.entries.length)return;
 const plan=analysisPlan(),removed=new Set((plan.gates||[]).map(g=>g.id));
 if(!removed.size)return;
 const before=snapshot();
 plan.gates=[];
 for(const id of removed)delete state.ui.gateViews?.[id];
 if(PV)state.ui.populationViews=PV.prune(state.ui.populationViews,plan.gates);
 if(!activeBranch()&&globalThis.FacsEmbeddingGates)state.embeddingAttachments=globalThis.FacsEmbeddingGates.pruneAttachments(state.embeddingAttachments,{removedParentIds:{[WS.activeGroup(state).id]:[...removed]}});
 state.ui.panelHistory=(state.ui.panelHistory||[]).filter(v=>!removed.has(v.populationId));
 for(const key of ['statistics','plots'])plan[key]=(plan[key]||[]).filter(x=>!removed.has(x.gate)&&!removed.has(x.denominator));
 state.ui.tableColumns=(state.ui.tableColumns||[]).filter(x=>!removed.has(x.gate)&&!removed.has(x.denominator));
 pruneLayoutItems(removed);
 delete state.ui.trackingGate;state.ui.trackingEnabled=false;delete state.ui.activeViewId;
 state.ui.parent='root';state.ui.selected='root';state.ui.statSelected='root';
 commit(before,`已清空 ${removed.size} 个门；Ctrl+Z 可恢复`);
}
// Alternate displays (an extra axis combination for one population) are rows of
// their own. Deleting such a row removes the display, never the population or
// its gates; the primary display takes over its child links.
function alternateDisplay(id){
 const node=id?populationDisplay(id):null;
 return node&&(node.kind==='view'||node.kind==='root-view')?node:null;
}
function deletePopulationDisplay(id=state.ui.statViewId){
 const node=alternateDisplay(id);if(!node)return false;
 const model=clone(state.ui.populationViews),primary=(model.items||[]).find(item=>item.populationId===node.populationId&&item.id!==id);
 if(!primary)return false;
 const before=snapshot();
 model.items=model.items.filter(item=>item.id!==id);
 for(const [child,parent] of Object.entries(model.gateParentView||{}))if(parent===id)model.gateParentView[child]=primary.id;
 state.ui.populationViews=PV.normalize(model,analysisPlan().gates,state.ui.gateViews||{},populationViewOptions());
 const fallback=primaryPopulationView(node.populationId)?.id||primary.id;
 if(state.ui.activeViewId===id)state.ui.activeViewId=fallback;
 if(state.ui.statViewId===id)state.ui.statViewId=fallback;
 for(const panel of state.ui.plotBoard?.panels||[])if(panel.ui?.activeViewId===id)panel.ui.activeViewId=fallback;
 commit(before,'已删除派生展示；原群体、门与其他视图保留');
 return true;
}
function deleteGate(id=state.ui.selected){const g=gate(id);if(!g)return;const before=snapshot(),members=quadrantMembers(g),removed=new Set();for(const member of members)for(const target of Workbench.deletionIds(analysisPlan(),member.id))removed.add(target);state.ui.actionGate=null;analysisPlan().gates=analysisPlan().gates.filter(x=>!removed.has(x.id));for(const id of removed)delete state.ui.gateViews?.[id];if(PV)state.ui.populationViews=PV.prune(state.ui.populationViews,analysisPlan().gates);if(!activeBranch()&&globalThis.FacsEmbeddingGates)state.embeddingAttachments=globalThis.FacsEmbeddingGates.pruneAttachments(state.embeddingAttachments,{removedParentIds:{[WS.activeGroup(state).id]:[...removed]}});state.ui.panelHistory=state.ui.panelHistory.filter(v=>!removed.has(v.populationId));for(const key of ['statistics','plots'])analysisPlan()[key]=(analysisPlan()[key]||[]).filter(x=>!removed.has(x.gate)&&!removed.has(x.denominator));state.ui.tableColumns=state.ui.tableColumns.filter(x=>!removed.has(x.gate)&&!removed.has(x.denominator));pruneLayoutItems(removed);if(removed.has(state.ui.trackingGate)){delete state.ui.trackingGate;state.ui.trackingEnabled=false;}state.ui.selected=g.parent||'root';state.ui.statSelected=state.ui.selected;if(removed.has(state.ui.parent))state.ui.parent=g.parent||'root';commit(before,members.length>1?`已删除象限组 ${members.length} 个扇区及其子门；Ctrl+Z 可恢复`:`已删除 ${removed.size} 个门；Ctrl+Z 可恢复`);}
// Gate geometry remains in its declared analysis space; rendering maps to display space.
function nativeToDisplay(g,p){if(g.space==='transformed')return p;return p.map((v,i)=>transform(dimensions(g)[i]).forward(v));}
function displayToNative(g,p){if(g.space==='transformed')return p;return p.map((v,i)=>transform(dimensions(g)[i]).inverse(v));}
function xyFor(g,p){const ds=dimensions(g);return ds[0]===state.ui.x?p:[p[1],p[0]];}
function pointPixel(g,p){return mapping.toPixel(xyFor(g,nativeToDisplay(g,p)));}
function pixelPoint(g,p){const v=mapping.fromPixel(p),ds=dimensions(g);return displayToNative(g,ds.length===1?[v[0]]:ds[0]===state.ui.x?v:[v[1],v[0]]);}
function effectiveSpace(g){return g.space||'raw';}
function compensatedChannels(){const detectors=typeof analysisPlan().compensation==='object'?analysisPlan().compensation.detectors||[]:sample().spillover?.detectors||[];return detectors.map(d=>{try{return sample().channels[Core.resolveChannel(sample(),d,{})].pnn;}catch{return resolveDim({channel:d});}});}
function visibleGates(){return analysisPlan().gates.filter(g=>{if((g.parent||'root')!==state.ui.parent||!['rectangle','polygon','ellipse','quadrant'].includes(g.type))return false;const ds=dimensions(g);if(effectiveSpace(g)==='raw'&&analysisPlan().compensation!=='none'&&ds.some(c=>compensatedChannels().includes(c)))return false;if(state.ui.type==='histogram')return ds.length===1&&ds[0]===state.ui.x;return ds.length===2&&ds.includes(state.ui.x)&&ds.includes(state.ui.y);});}
function eigen(g){return Workbench.ellipseParts(g.covariance,g.distance_square??1);}
function ellipseAxisPoint(e,t){const c=Math.cos(e.theta),s=Math.sin(e.theta),x=e.rx*Math.cos(t),y=e.ry*Math.sin(t);return [e.center[0]+c*x-s*y,e.center[1]+s*x+c*y];}
function ellipsePoint(g,t){return ellipseAxisPoint({center:g.center,...eigen(g)},t);}
function ellipseCov(rx,ry,theta){return Workbench.ellipseCovariance(rx,ry,theta);}
function mapCovariance(cov,j){const a=cov[0][0],b=cov[0][1],c=cov[1][1],[u,v]=j[0],[w,z]=j[1],cross=u*w*a+(u*z+v*w)*b+v*z*c;return [[u*u*a+2*u*v*b+v*v*c,cross],[cross,w*w*a+2*w*z*b+z*z*c]];}
function ellipseJacobian(g,center=g.center){const r=mapping.rect,lo=mapping.fromPixel([r.left,r.bottom]),hi=mapping.fromPixel([r.right,r.top]),slopes=[(hi[0]-lo[0])/r.width,-(hi[1]-lo[1])/r.height],display=nativeToDisplay(g,center);return dimensions(g).map((ch,i)=>{const axis=ch===state.ui.x?0:1;let slope=slopes[axis];if(effectiveSpace(g)!=='transformed'){const tr=transform(ch),v=display[i],h=Math.max(1,Math.abs(v))*1e-5;slope*=tr.type==='linear'?1/(tr.spec.scale??1):(tr.inverse(v+h)-tr.inverse(v-h))/(2*h);}return axis===0?[slope,0]:[0,slope];});}
// Affine in transformed space. Native raw/comp edits use the inverse-transform
// Jacobian at the center; the original space and distance_square stay unchanged.
function screenEllipse(g){const j=ellipseJacobian(g),det=j[0][0]*j[1][1]-j[0][1]*j[1][0],inv=[[j[1][1]/det,-j[0][1]/det],[-j[1][0]/det,j[0][0]/det]];return {center:pointPixel(g,g.center),...eigen({covariance:mapCovariance(g.covariance,inv),distance_square:g.distance_square})};}
function nativeEllipse(g,e){const center=pixelPoint(g,e.center),j=ellipseJacobian(g,center),ds=g.distance_square??1;return {center,covariance:mapCovariance(ellipseCov(e.rx,e.ry,e.theta),j).map(row=>row.map(v=>v/ds))};}
function ellipseDraft(a,b){const dx=b[0]-a[0],dy=b[1]-a[1],rx=Math.hypot(dx,dy)/2,e={center:[(a[0]+b[0])/2,(a[1]+b[1])/2],rx,ry:rx*.45,theta:Math.atan2(dy,dx)},g={type:'ellipse',space:'transformed',dimensions:[{channel:state.ui.x},{channel:state.ui.y}],distance_square:1};return {...g,...nativeEllipse(g,e)};}
function ellipseHandles(e){return [0,Math.PI/2,Math.PI,Math.PI*1.5].map(t=>ellipseAxisPoint(e,t));}
function ellipseRotationHandle(e){return [e.center[0]+(e.rx+24)*Math.cos(e.theta),e.center[1]+(e.rx+24)*Math.sin(e.theta)];}
function ellipseEditNote(g){return effectiveSpace(g)!=='transformed'&&dimensions(g).some(ch=>transform(ch).type!=='linear')?'；raw/comp 非线性轴按中心局部仿射编辑，保留原参数空间':'';}
// Sample/simplify in CSS pixels; commit only geometric vertices, never event IDs.
function freehandSample(points,p){return Workbench.samplePoint(points,p);}
function simplifyFreehand(points){return Workbench.simplify(points,{closed:true});}
function releaseDragPointer(d){if(d?.pointerId!=null&&overlay.hasPointerCapture?.(d.pointerId))overlay.releasePointerCapture(d.pointerId);}
function cancelPointerDrag(){cancelGateClick();const d=drag;drag=null;hover=null;clearTimeout(refreshTimer);if(d?.before)state=d.before;releaseDragPointer(d);return d;}
// Quadrant geometry is shared with the evaluators; UI linkage never creates missing members.
function quadrantMembers(g,plan=analysisPlan()){return g.ui_group?.type==='quadrant'?plan.gates.filter(a=>a.ui_group?.id===g.ui_group.id):[g];}
function legacyQuadrant(g){const group=g.ui_group,ds=g.dimensions||[];if(g.type!=='rectangle'||group?.type!=='quadrant'||typeof group.id!=='string'||!group.id||!Number.isFinite(group.x_threshold)||!Number.isFinite(group.y_threshold)||ds.length!==2||dimensions(g)[0]!==resolveDim({channel:group.x})||dimensions(g)[1]!==resolveDim({channel:group.y})||dimensions(g)[0]===dimensions(g)[1])throw new Error('旧象限元数据与边界不一致，未转换');let sector='';for(let i=0;i<2;i++){const dim=ds[i],lo=Object.hasOwn(dim,'min'),hi=Object.hasOwn(dim,'max'),value=i?group.y_threshold:group.x_threshold;if(lo===hi||(lo?dim.min:dim.max)!==value)throw new Error('旧象限元数据与边界不一致，未转换');sector+=lo?'+':'-';}return Quadrant.normalize({version:1,xTop:group.x_threshold,xBottom:group.x_threshold,yLeft:group.y_threshold,yRight:group.y_threshold,sector});}
function quadrantSnapshot(g,plan=analysisPlan()){const members=quadrantMembers(g,plan),first=members[0],legacy=g.type==='rectangle',group=g.ui_group,seen=new Set(),result=[];for(const member of members){if(member.type!==(legacy?'rectangle':'quadrant')||(member.parent||'root')!==(first.parent||'root')||effectiveSpace(member)!==effectiveSpace(first)||JSON.stringify(dimensions(member))!==JSON.stringify(dimensions(first)))throw new Error('关联象限参数不一致，未修改');if(group){if(group.type!=='quadrant'||member.ui_group?.type!=='quadrant'||['id','type','version','x','y','x_threshold','y_threshold'].some(k=>member.ui_group[k]!==group[k]))throw new Error('关联象限元数据不一致，未修改');if(!legacy&&(group.version!==1||dimensions(member)[0]!==resolveDim({channel:group.x})||dimensions(member)[1]!==resolveDim({channel:group.y})))throw new Error('关联象限元数据不一致，未修改');}const q=legacy?legacyQuadrant(member):Quadrant.normalize(member.quadrant);if(seen.has(q.sector))throw new Error('关联象限扇区重复，未修改');seen.add(q.sector);if(result.length&&['xTop','xBottom','yLeft','yRight'].some(k=>q[k]!==result[0].quadrant[k]))throw new Error('关联象限阈值不一致，未修改');result.push({id:member.id,quadrant:q});}return result;}
function quadrantRanges(g){return dimensions(g).map(ch=>{const range=rangeFor(ch);return effectiveSpace(g)==='transformed'?range:range.map(v=>transform(ch).inverse(v));});}
function sampledPath(points,convert,closed=false,native=false){if(!points.length)return [];if(!native)return points.map(convert);const out=[],edges=closed?points.length:points.length-1;for(let i=0;i<edges;i++){const a=points[i],b=points[(i+1)%points.length];for(let j=0;j<32;j++)out.push(convert([a[0]+(b[0]-a[0])*j/32,a[1]+(b[1]-a[1])*j/32]));}if(!closed||points.length===1)out.push(convert(points.at(-1)));return out;}
function quadrantControlShape(g){const q=g.type==='quadrant'?Quadrant.normalize(g.quadrant):legacyQuadrant(g),ranges=quadrantRanges(g),parts=Quadrant.segments(q,...ranges),native=effectiveSpace(g)!=='transformed',convert=p=>pointPixel(g,p);const arms=parts.arms.map(a=>({...a,points:sampledPath([a.a,a.b],convert,false,native),handle:convert([(a.a[0]+a.b[0])/2,(a.a[1]+a.b[1])/2])}));return {q,arms,connector:parts.connector?sampledPath([parts.connector.a,parts.connector.b],convert,false,native):[],anchor:convert(parts.center)};}
function quadrantLabel(g){let sector;try{sector=(g.type==='quadrant'?Quadrant.normalize(g.quadrant):legacyQuadrant(g)).sector;}catch{return null;}const swapped=dimensions(g)[0]!==state.ui.x,xpos=sector[swapped?1:0]==='+',ypos=sector[swapped?0:1]==='+',r=mapping.rect;return {x:xpos?r.right-9:r.left+9,y:ypos?r.top+17:r.bottom-10,align:xpos?'right':'left'};}
function segmentDistance(p,points){let nearest=Infinity;for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy,t=length?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length)):0;nearest=Math.min(nearest,Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy));}return nearest;}
function rangeRail(g){const rails=state.ui.rangeRails||(state.ui.rangeRails={});const f=rails[g?.id];const r=mapping.rect;return r.top+Math.max(.02,Math.min(.98,Number.isFinite(f)?f:.045))*r.height;}
function setRangeRail(id,f){if(!id)return;const rails=state.ui.rangeRails||(state.ui.rangeRails={});rails[id]=Math.max(.02,Math.min(.98,f));}
// Hover tooltip coordinates: a gate's own thresholds in the channel's native
// units, so precise gates (rectangle/range/bisect/quadrant) can be read without
// opening the numeric dialog. Transformed gates are converted back to raw values.
function gateCoordinateText(g,arm=null){
 try{
  const dims=g.dimensions||[];
  if(g.type==='ellipse')return '';
  const fmt=(ch,v)=>{
   if(v==null||!Number.isFinite(v))return '…';
   return number(g.space==='transformed'?transform(ch).inverse(v):v,0);
  };
  if(g.type==='quadrant'){
   // The four arms can be dragged apart, so a single averaged value would be
   // wrong: show the threshold of the arm under the pointer.
   const q=Quadrant.normalize(g.quadrant),ds=dimensions(g);
   if(ds.length<2)return '';
   if(arm==='top')return `X 阈值 ${fmt(ds[0],q.xTop)}`;
   if(arm==='bottom')return `X 阈值 ${fmt(ds[0],q.xBottom)}`;
   if(arm==='left')return `Y 阈值 ${fmt(ds[1],q.yLeft)}`;
   if(arm==='right')return `Y 阈值 ${fmt(ds[1],q.yRight)}`;
   const xs=q.xTop===q.xBottom?`X ${fmt(ds[0],q.xTop)}`:`X ${fmt(ds[0],q.xTop)} / ${fmt(ds[0],q.xBottom)}`;
   const ys=q.yLeft===q.yRight?`Y ${fmt(ds[1],q.yLeft)}`:`Y ${fmt(ds[1],q.yLeft)} / ${fmt(ds[1],q.yRight)}`;
   return `${xs} · ${ys}`;
  }
  if(dims.length===1){
   const d=dims[0];
   if(d.min!=null&&d.max!=null)return `${d.channel} ${fmt(d.channel,d.min)} – ${fmt(d.channel,d.max)}`;
   const v=d.min!=null?d.min:d.max;
   return v==null?'':`${d.channel} 阈值 ${fmt(d.channel,v)}`;
  }
  if(dims.length===2){
   return dims.map(d=>{
    const lo=d.min!=null?fmt(d.channel,d.min):null,hi=d.max!=null?fmt(d.channel,d.max):null;
    if(lo!=null&&hi!=null)return `${d.channel} ${lo}–${hi}`;
    if(lo!=null)return `${d.channel} ≥ ${lo}`;
    if(hi!=null)return `${d.channel} ≤ ${hi}`;
    return `${d.channel} …`;
   }).join(' · ');
  }
 }catch{}
 return '';
}
function shapePoints(g){if(g.type==='quadrant'){const ranges=quadrantRanges(g);return sampledPath(Quadrant.polygon(g.quadrant,...ranges),p=>pointPixel(g,p),true,effectiveSpace(g)!=='transformed');}if(g.type==='polygon'){if(g.space==='transformed')return g.vertices.map(p=>pointPixel(g,p));const result=[];g.vertices.forEach((a,i)=>{const b=g.vertices[(i+1)%g.vertices.length];for(let j=0;j<32;j++)result.push(pointPixel(g,[a[0]+(b[0]-a[0])*j/32,a[1]+(b[1]-a[1])*j/32]));});return result;}if(g.type==='ellipse')return Array.from({length:96},(_,i)=>pointPixel(g,ellipsePoint(g,i*Math.PI/48)));const ds=g.dimensions,r=mapping.rect;const limits=ds.map((d,i)=>{const ch=dimensions(g)[i],a=rangeFor(ch);return [d.min??(g.space==='transformed'?a[0]:transform(ch).inverse(a[0])),d.max??(g.space==='transformed'?a[1]:transform(ch).inverse(a[1]))];});if(ds.length===1){const y=rangeRail(g);return limits[0].map(x=>[mapping.toPixel([nativeToDisplay(g,[x])[0],0])[0],y]);}return [[limits[0][0],limits[1][0]],[limits[0][1],limits[1][0]],[limits[0][1],limits[1][1]],[limits[0][0],limits[1][1]]].map(p=>pointPixel(g,p));}
let hitShapes=[];
function gateInk(selected=false){return gateTheme().stroke;}
function strokeGatePath(selected=false){const ink=gateInk(selected),width=gateStrokeWidth(selected);gx.strokeStyle=dark()?'#07131fe6':'#ffffffe0';gx.lineWidth=width+2;gx.stroke();gx.strokeStyle=ink;gx.lineWidth=width;gx.stroke();}
// One theme lookup per gate repaint (it runs on every pointermove), not one per stroke and label.
function drawGates(){if(!mapping)return;darkDuringDraw=null;darkDuringDraw=dark();gateStyleDuringDraw=gateTheme();try{paintGates();}finally{darkDuringDraw=null;gateStyleDuringDraw=null;}}
// Gate percentage labels are drawn through contextualGates — the same path the
// tree thumbnails, batch tiles and layout figures use — so a label dragged in the
// view sits in the same place everywhere. Boxes are kept for hit testing.
let labelBoxes=[];
function drawGateLabels(){
 if(!mapping||!reply||activeUmapView)return;
 labelBoxes=[];
 if(overviewBoard())return;
 try{contextualGates(gx,mapping,{gate:state.ui.parent,x:state.ui.x,y:state.ui.y,type:state.ui.type,ranges:state.ui.ranges},sample(),analysisPlan(),reply,{labels:true,labelsOnly:true,labelFont:15,labelBoxes});}catch{}
}
function labelHit(p){for(const b of labelBoxes)if(p[0]>=b.x&&p[0]<=b.x+b.w&&p[1]>=b.y&&p[1]<=b.y+b.h)return b;return null;}
function beginLabelDrag(box,p,e){
 const r=mapping.rect,saved=state.ui.gateLabelPos?.[box.id];
 drag={kind:'label',id:box.id,start:p,pointerId:e.pointerId,moved:false,before:snapshot(),origin:saved?{x:saved.x,y:saved.y}:{x:(box.x-r.left)/r.width,y:(box.y-r.top)/r.height}};
 try{overlay.setPointerCapture(e.pointerId);}catch{}
}
function paintGates(){const w=overlay.clientWidth,h=overlay.clientHeight;gx.clearRect(0,0,w,h);hitShapes=[];labelBoxes=[];fillVisibleGates();const r=mapping.rect;gx.save();gx.beginPath();gx.rect(r.left-2,r.top-2,r.width+4,r.height+4);gx.clip();const groups=new Set();for(const g of visibleGates()){const selected=displayGateId(g)===state.ui.selected;if(g.type==='quadrant'||g.ui_group?.type==='quadrant'){const key=g.ui_group?.id??g.id;if(groups.has(key))continue;let controls;try{controls=quadrantControlShape(g);}catch{controls=null;}if(controls){groups.add(key);const siblings=g.ui_group?visibleGates().filter(a=>a.ui_group?.id===key):[g],groupSelected=siblings.some(a=>a.id===state.ui.selected);gx.beginPath();for(const path of [...controls.arms.map(a=>a.points),controls.connector])path.forEach((p,i)=>i?gx.lineTo(...p):gx.moveTo(...p));strokeGatePath(groupSelected);if(groupSelected){if(inPlot(controls.anchor))handle(controls.anchor);for(const arm of controls.arms)if(inPlot(arm.handle))handle(arm.handle);}hitShapes.push({g,points:[],group:true,quadrant:true,...controls});continue;}}let points=shapePoints(g);if(g.ui_group){const group=g.ui_group;if(groups.has(group.id))continue;groups.add(group.id);const siblings=visibleGates().filter(x=>x.ui_group?.id===group.id);const p=mapping.toPixel(xyFor(g,[group.x_threshold,group.y_threshold]));if(group.type==='bisect')p[1]=(r.top+r.bottom)/2;const groupSelected=siblings.some(q=>q.id===state.ui.selected);gx.beginPath();gx.moveTo(p[0],r.top);gx.lineTo(p[0],r.bottom);if(group.type==='quadrant'){gx.moveTo(r.left,p[1]);gx.lineTo(r.right,p[1]);}strokeGatePath(groupSelected);if(groupSelected)handle(p);hitShapes.push({g,points,group:true,anchor:p});continue;}
if(!points.length)continue;gx.beginPath();if(g.dimensions.length===1){gx.moveTo(points[0][0],points[0][1]+7);gx.lineTo(points[0][0],points[0][1]);gx.lineTo(points[1][0],points[1][1]);gx.lineTo(points[1][0],points[1][1]+7);}else{points.forEach((p,i)=>i?gx.lineTo(...p):gx.moveTo(...p));gx.closePath();}if(g.ui_exclusionFor){gx.setLineDash([6,4]);gx.save();gx.clip('evenodd');gx.strokeStyle=dark()?'#eeaa8055':'#a8503438';gx.lineWidth=1;for(let x=r.left-r.height;x<r.right;x+=11){gx.beginPath();gx.moveTo(x,r.bottom);gx.lineTo(x+r.height,r.top);gx.stroke();}gx.restore();gx.beginPath();points.forEach((p,i)=>i?gx.lineTo(...p):gx.moveTo(...p));gx.closePath();}strokeGatePath(selected);gx.setLineDash([]);if(g.dimensions.length===1&&selected){gx.save();gx.globalAlpha=.65;gx.setLineDash([4,4]);gx.lineWidth=1;gx.strokeStyle=gateInk(true);for(const x of [points[0][0],points[1][0]]){gx.beginPath();gx.moveTo(x,r.top);gx.lineTo(x,r.bottom);gx.stroke();}gx.restore();}if(selected){const e=g.type==='ellipse'?screenEllipse(g):null,handles=e?ellipseHandles(e):g.type==='polygon'?g.vertices.map(p=>pointPixel(g,p)):points;handles.forEach(p=>handle(p));if(e){const rot=ellipseRotationHandle(e);gx.beginPath();gx.moveTo(...handles[0]);gx.lineTo(...rot);strokeGatePath(true);handle(rot,true);}}
hitShapes.push({g,points});}
if(draft.length){gx.strokeStyle=gateInk(true);gx.lineWidth=isMainGateMode()?2:1.5;gx.setLineDash([4,3]);gx.beginPath();draft.forEach((p,i)=>i?gx.lineTo(...p):gx.moveTo(...p));if(hover)gx.lineTo(...hover);if(draft.length>=3){gx.fillStyle=gateTheme().fill;gx.fill('evenodd');}gx.stroke();gx.setLineDash([]);draft.forEach(handle);}
if(!drag&&hover&&inPlot(hover)&&(tool==='quadrant'||tool==='bisect'||tool==='range')){gx.strokeStyle=gateInk(true);gx.lineWidth=isMainGateMode()?2:1.2;gx.setLineDash([4,3]);gx.beginPath();gx.moveTo(hover[0],r.top);gx.lineTo(hover[0],r.bottom);if(tool==='quadrant'){gx.moveTo(r.left,hover[1]);gx.lineTo(r.right,hover[1]);}gx.stroke();gx.setLineDash([]);}
if(drag?.kind==='new'&&drag.start&&drag.current){gx.strokeStyle=gateInk(true);gx.lineWidth=isMainGateMode()?2:1.5;const [x,y]=drag.start,[xx,yy]=drag.current;gx.setLineDash([4,3]);if(tool==='ellipse'){const points=shapePoints(ellipseDraft(drag.start,drag.current));gx.beginPath();points.forEach((p,i)=>i?gx.lineTo(...p):gx.moveTo(...p));gx.closePath();gx.fillStyle=gateTheme().fill;gx.fill('evenodd');gx.stroke();}else{if(tool==='range'){gx.beginPath();for(const edge of [x,xx]){gx.moveTo(edge,r.top);gx.lineTo(edge,r.bottom);}gx.stroke();}if(tool!=='range'){gx.fillStyle=gateTheme().fill;gx.fillRect(Math.min(x,xx),Math.min(y,yy),Math.abs(xx-x),Math.abs(yy-y));}gx.strokeRect(Math.min(x,xx),Math.min(y,yy),Math.abs(xx-x),tool==='range'?1:Math.abs(yy-y));}gx.setLineDash([]);}
if(drag?.kind==='freehand'){gx.strokeStyle=gateInk(true);gx.fillStyle=gateTheme().fill;gx.lineWidth=isMainGateMode()?2:1.5;gx.setLineDash([4,3]);gx.beginPath();drag.points.forEach((p,i)=>i?gx.lineTo(...p):gx.moveTo(...p));if(drag.points.length>=3){gx.closePath();gx.fill('evenodd');}gx.stroke();gx.setLineDash([]);}gx.restore();drawGateLabels();}
function handle(p,round=false){gx.fillStyle='#fff';gx.beginPath();if(round)gx.arc(p[0],p[1],4,0,Math.PI*2);else gx.rect(p[0]-3.5,p[1]-3.5,7,7);gx.strokeStyle=dark()?'#07131f':'#fff';gx.lineWidth=3.3;gx.stroke();gx.fill();gx.strokeStyle=gateInk(true);gx.lineWidth=1.3;gx.stroke();}
function drawText(text,x,y,align='center',color=null){const font=16,r=mapping.rect;gx.font='600 '+font+'px "Segoe UI", "Noto Sans SC", sans-serif';gx.textAlign='left';const tw=gx.measureText(text).width,left=Math.max(r.left+2,Math.min(r.right-tw-10,align==='left'?x-4:align==='right'?x-tw-4:x-tw/2-4)),top=Math.max(r.top+2,Math.min(r.bottom-font-10,y-font));gx.fillStyle=gateTheme().background;gx.fillRect(left,top,tw+8,font+8);gx.fillStyle=color||gateTheme().label;gx.fillText(text,left+4,top+font+1);}
// Only visible selected control points override a drawing tool; interiors/lines do not.
function selectedHandleHit(p){const selected=geometryGate(gate(state.ui.selected));if(!selected||!visibleGates().includes(selected))return null;for(const s of [...hitShapes].reverse()){if(s.quadrant){if(selected.id!==s.g.id&&(!selected.ui_group||selected.ui_group.id!==s.g.ui_group?.id))continue;if(inPlot(s.anchor)&&Math.hypot(p[0]-s.anchor[0],p[1]-s.anchor[1])<9)return {...s,g:selected,handle:'quadrant',arm:'all'};for(const arm of s.arms)if(inPlot(arm.handle)&&Math.hypot(p[0]-arm.handle[0],p[1]-arm.handle[1])<9)return {...s,g:selected,handle:'quadrant',arm:arm.id};continue;}if(s.group){if(selected.ui_group?.id===s.g.ui_group.id&&Math.hypot(p[0]-s.anchor[0],p[1]-s.anchor[1])<9)return {...s,g:selected,handle:'group',groupAxes:s.g.ui_group.type==='quadrant'?'both':'x'};continue;}const g=s.g;if(displayGateId(g)!==state.ui.selected)continue;if(g.type==='ellipse'){const e=screenEllipse(g),rot=ellipseRotationHandle(e);if(Math.hypot(p[0]-rot[0],p[1]-rot[1])<9)return {...s,handle:'rotate'};const hs=ellipseHandles(e);for(let i=0;i<hs.length;i++)if(Math.hypot(p[0]-hs[i][0],p[1]-hs[i][1])<9)return {...s,handle:i};}else{const hs=g.type==='polygon'?g.vertices.map(v=>pointPixel(g,v)):s.points;for(let i=0;i<hs.length;i++)if(Math.hypot(p[0]-hs[i][0],p[1]-hs[i][1])<9)return {...s,handle:i};}}return null;}
function hit(p){const control=selectedHandleHit(p);if(control)return control;for(const s of [...hitShapes].reverse()){if(s.quadrant){for(const arm of s.arms)if(segmentDistance(p,arm.points)<7)return {...s,handle:'quadrant',arm:arm.id};if(segmentDistance(p,s.connector)<7)return {...s,handle:'quadrant',arm:'all'};continue;}if(s.group){const a=s.anchor,vx=Math.abs(p[0]-a[0])<7,hy=s.g.ui_group.type==='quadrant'&&Math.abs(p[1]-a[1])<7;if(vx||hy)return {...s,handle:'group',groupAxes:vx&&hy?'both':vx?'x':'y'};continue;}const g=s.g;if(g.dimensions.length===1){if(p[0]>=s.points[0][0]-5&&p[0]<=s.points[1][0]+5&&p[1]<s.points[0][1]+20)return {...s,handle:'move'};}else if(insidePolygon(p,s.points))return {...s,handle:'move'};}return null;}
function populationHit(p){
 if(!mapping||!inPlot(p))return null;
 for(const shape of [...hitShapes].reverse()){
  const candidates=shape.group&&shape.g.ui_group?visibleGates().filter(g=>g.ui_group?.id===shape.g.ui_group.id):[shape.g];
  for(const g of candidates){
   if(g.type==='quadrant'){const values=pixelPoint(g,p);if(Quadrant.classify(g.quadrant,values[0],values[1])===g.quadrant.sector)return {g};}
   else if(g.type==='rectangle'){const values=pixelPoint(g,p),native={};for(const [i,dim]of g.dimensions.entries())native[dim.channel]=values[i];if(Workbench.gateContainsPoint(g,native))return {g};}
   else if(!shape.group&&insidePolygon(p,shape.points))return {g};
  }
 }
 return null;
}
function clearGateSelection(){state.ui.selected=null;state.ui.statSelected=null;state.ui.actionGate=null;state.ui.statViewId=null;}
function setExplicitGate(id){state.ui.selected=id||state.ui.parent;state.ui.statSelected=state.ui.selected;state.ui.actionGate=id||null;state.ui.statViewId=null;}
function visibleActionGate(){const id=state.ui.actionGate;return id&&id===state.ui.selected&&visibleGates().some(g=>displayGateId(g)===id)?id:null;}
function deleteTargetFor(event){
 const target=event.target;
 if(target===document.body||target===document.documentElement)return lastPointerTarget||target;
 return target;
}
function dispatchDelete(target){
 if(target?.isContentEditable)return false;
 if($('sample-list').contains(target)){deleteSamples();return true;}
 if(target==overlay||overlay.contains(target)){const id=visibleActionGate();if(id){deleteGate(id);return true;}}
 if($('umap-panel-host').contains(target)){umapMount?.deleteSelected?.();return true;}
 const treeCard=target?.closest?.('[data-node]');
 if(treeCard){const node=populationDisplay(treeCard.dataset.node);if(alternateDisplay(node?.id)){deletePopulationDisplay(node.id);return true;}if(node?.populationId!=='root'&&gate(node?.populationId)){deleteGate(node.populationId);return true;}return false;}
 if($('gate-tree').contains(target)){const row=target.closest?.('[data-gate]'),id=row?.dataset?.gate||statId(),viewId=row?.dataset?.populationView;if(viewId&&alternateDisplay(viewId)){deletePopulationDisplay(viewId);return true;}if(id&&id!=='root'&&gate(id)){deleteGate(id);return true;}return false;}
 const panel=target?.closest?.('[data-panel-id]');
 if(panel){boardController?.clearPanel(panel.dataset.panelId);return true;}
 return false;
}
function gateHandleCursor(s){if(s.handle==='quadrant'){if(s.arm==='all')return 'move';const nativeX=s.arm==='top'||s.arm==='bottom',swapped=dimensions(s.g)[0]!==state.ui.x;return nativeX!==swapped?'ew-resize':'ns-resize';}if(s.handle==='rotate')return 'grab';if(typeof s.handle!=='number')return 'move';if(s.g.dimensions.length===1)return 'ew-resize';if(s.g.type==='polygon')return 'move';const e=s.g.type==='ellipse'?screenEllipse(s.g):null,hs=e?ellipseHandles(e):s.points,center=e?.center||s.points.reduce((a,p)=>[a[0]+p[0]/s.points.length,a[1]+p[1]/s.points.length],[0,0]),p=hs[s.handle],octant=Math.round(Math.atan2(p[1]-center[1],p[0]-center[0])/(Math.PI/4));return ['ew-resize','nwse-resize','ns-resize','nesw-resize'][(octant%4+4)%4];}
function gateMoveHit(p){
 const interior=hit(p);
 if(interior&&interior.g&&displayGateId(interior.g)===state.ui.selected)return interior;
 for(const s of [...hitShapes].reverse()){
  if(s.quadrant){
   for(const arm of s.arms)if(segmentDistance(p,arm.points)<7)return {...s,handle:'quadrant',arm:arm.id};
   if(segmentDistance(p,s.connector)<7)return {...s,handle:'quadrant',arm:'all'};
   continue;
  }
  if(s.group){const a=s.anchor,vx=Math.abs(p[0]-a[0])<7,hy=s.g.ui_group.type==='quadrant'&&Math.abs(p[1]-a[1])<7;if(vx||hy)return {...s,handle:'group',groupAxes:vx&&hy?'both':vx?'x':'y'};continue;}
  const g=s.g;
  if(g.dimensions.length===1){if(segmentDistance(p,s.points)<7)return {...s,handle:'move'};continue;}
  if(s.points.length>2)for(let i=0;i<s.points.length;i++)if(segmentDistance(p,[s.points[i],s.points[(i+1)%s.points.length]])<7)return {...s,handle:'move'};
 }
 return null;
}
function beginGateDrag(s,p,e){if(e.altKey&&typeof s.handle==='number'&&s.g.type==='polygon'){if(s.g.vertices.length<=3)return;const before=snapshot();s.g.vertices.splice(s.handle,1);commit(before,'已删除顶点');return;}let quadrantOriginals;try{if(s.handle==='quadrant'||s.g.ui_group?.type==='quadrant')quadrantOriginals=quadrantSnapshot(s.g);}catch(error){message(error.message,true);return;}setExplicitGate(displayGateId(s.g));treeRows();drag={kind:'edit',target:s,before:snapshot(),original:clone(s.g),originalPlan:JSON.stringify(analysisPlan()),quadrantOriginals,start:p,pointerId:e.pointerId};overlay.setPointerCapture(e.pointerId);drawGates();}
function insidePolygon(p,points){let inside=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const a=points[i],b=points[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;}
function pointer(e){const r=overlay.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];}
function inPlot(p){const r=mapping?.rect;return r&&p[0]>=r.left&&p[0]<=r.right&&p[1]>=r.top&&p[1]<=r.bottom;}
function finishPolygon(){if(draft.length<3)return;const vertices=draft.map(p=>mapping.fromPixel(p));newGate({type:'polygon',dimensions:[{channel:state.ui.x},{channel:state.ui.y}],vertices});draft=[];}
// A body click may be navigation; defer only click-based creation, never a drawing drag.
let gateClick=null,gateClickBlocked=false;
function cancelGateClick(){if(gateClick){clearTimeout(gateClick.timer);clearTimeout(gateClick.previous?.timer);}gateClick=null;gateClickBlocked=true;}
function gateClickContext(){return JSON.stringify([state.ui.sampleId,WS.activeGroup(state)?.id,state.ui.subsetBranchId,activeBranch()?.id,boardController?.activePanel?.()?.id,state.ui.parent,state.ui.x,state.ui.y,state.ui.type,state.ui.ranges,tool,analysisPlan()]);}
function validGateClick(t){return t&&t.context===gateClickContext()&&t.plan===analysisPlan()&&t.tool===tool;}
function replayGateClick(t){if(!validGateClick(t)||!t.up||!t.clicked)return;if(t.tool==='polygon'){draft.push(t.p);drawGates();}else if(t.tool==='quadrant'||t.tool==='bisect')linkedGates(t.tool,mapping.fromPixel(t.p));}
function flushGateClick(){const t=gateClick;cancelGateClick();replayGateClick(t);}
// Native click carries the double-click count; pointerdown must not flush a
// mismatched prior action or let its timer expire during this pointer sequence.
function beginGateClick(e,p,body){if(gateClick&&!validGateClick(gateClick))cancelGateClick();const previous=gateClick;if(previous)clearTimeout(previous.timer);if(draft.length)return;gateClick={id:e.pointerId,p:p.slice(),target:body?displayGateId(body.g):null,plan:analysisPlan(),context:gateClickContext(),tool,up:false,clicked:false,previous};gateClickBlocked=false;}
overlay.addEventListener('pointerdown',e=>{if(e.button!==0||e.isPrimary===false||drag||!mapping)return;const p=pointer(e);if(!inPlot(p)){clearGateSelection();treeRows();drawGates();return;}overlay.focus();$('gate-tooltip').hidden=true;if(!draft.length){const label=labelHit(p);if(label){beginLabelDrag(label,p,e);return;}}const control=draft.length?null:selectedHandleHit(p);if(control){cancelGateClick();beginGateDrag(control,p,e);return;}const body=!draft.length?populationHit(p):null;const move=!draft.length&&tool!=='select'?gateMoveHit(p):null;if(move){beginGateClick(e,p,body);beginGateDrag(move,p,e);return;}if(body||gateClick){beginGateClick(e,p,body);if(gateClick&&['polygon','quadrant','bisect'].includes(tool))return;}else {gateClickBlocked=false;}if(tool==='polygon'){if(draft.length>=3&&Math.hypot(p[0]-draft[0][0],p[1]-draft[0][1])<9){finishPolygon();return;}draft.push(p);drawGates();return;}if(tool==='quadrant'||tool==='bisect'){linkedGates(tool,mapping.fromPixel(p));return;}if(tool!=='select'){if(state.ui.type==='histogram'&&!['range'].includes(tool)){message('当前工具用于二维图；请切换伪彩、等高线或点图',true);return;}if(tool==='freehand'||tool==='tracking'||tool==='exclude'){drag={kind:'freehand',exclusion:tool==='exclude',tracking:tool==='tracking',start:p,points:[p],pointerId:e.pointerId};overlay.setPointerCapture(e.pointerId);drawGates();return;}drag={kind:'new',start:p,current:p,pointerId:e.pointerId};overlay.setPointerCapture(e.pointerId);return;}const s=hit(p);if(s)beginGateDrag(s,p,e);else{const body=populationHit(p);setExplicitGate(body?displayGateId(body.g):null);treeRows();drawGates();scheduleRefresh();}});
overlay.addEventListener('pointermove',e=>{if(!mapping||e.isPrimary===false||(drag?.pointerId!=null&&drag.pointerId!==e.pointerId))return;const p=pointer(e);if(gateClick?.id===e.pointerId&&(!validGateClick(gateClick)||Math.hypot(p[0]-gateClick.p[0],p[1]-gateClick.p[1])>=4))cancelGateClick();hover=inPlot(p)?p:null;if(hover){const v=mapping.fromPixel(p);$('cursor-readout').textContent=`X ${number(transform(state.ui.x).inverse(v[0]))}${state.ui.type==='histogram'?'':'   Y '+number(transform(state.ui.y).inverse(v[1]))}`;}else $('cursor-readout').textContent='';if(drag?.kind==='freehand'){const points=freehandSample(drag.points,p);if(points)drag.points=points;else{cancelPointerDrag();message('手绘轨迹超过 2048 点，请分段重画',true);}drawGates();return;}if(drag){drag.pointerId??=e.pointerId;if(!drag.moved&&Math.hypot(p[0]-drag.start[0],p[1]-drag.start[1])<4)return;drag.moved=true;}if(drag?.kind==='label'){const r=mapping.rect;state.ui.gateLabelPos||={};state.ui.gateLabelPos[drag.id]={x:Math.max(0,Math.min(1,(drag.origin.x*r.width+p[0]-drag.start[0])/r.width)),y:Math.max(0,Math.min(1,(drag.origin.y*r.height+p[1]-drag.start[1])/r.height))};drawGates();return;}if(drag?.kind==='new'){drag.current=p;drawGates();return;}if(drag?.kind==='edit'){updateDrag(p);drawGates();scheduleRefresh();return;}if(draft.length||tool==='quadrant'||tool==='bisect'||tool==='range')drawGates();if(draft.length)return;const s=hover?(tool==='select'?hit(p):(selectedHandleHit(p)||gateMoveHit(p))):null;overlay.style.cursor=s?gateHandleCursor(s):(hover&&labelHit(hover)?'move':tool==='select'?'default':'crosshair');if(s){const row=countRow(displayGateId(s.g)),tip=$('gate-tooltip');tip.textContent=`${s.g.ui_exclusionFor?'⊖ ':''}${displayGateId(s.g)}\n${(()=>{const c=gateCoordinateText(s.g,s.arm);return c?c+'\n':'';})()}${s.handle==='rotate'?'拖动旋转 · ':typeof s.handle==='number'?'拖动调整边界 · ':s.handle==='quadrant'?(s.arm==='all'?'平移全部四个阈值 · ':({top:'上臂 X',bottom:'下臂 X',left:'左臂 Y',right:'右臂 Y'}[s.arm]+' 阈值 · ')):s.handle==='group'?'拖动阈值交点 · ':''}${number(row?.count,0)} events   ${percent(row?.percent_parent)} of parent`;tip.style.left=Math.min(overlay.clientWidth-180,p[0]+13)+'px';tip.style.top=Math.min(overlay.clientHeight-55,p[1]+16)+'px';tip.hidden=false;}else $('gate-tooltip').hidden=true;});
overlay.addEventListener('pointerup',e=>{if(gateClick?.id===e.pointerId){const t=gateClick,p=pointer(e);if(!validGateClick(t)||Math.hypot(p[0]-t.p[0],p[1]-t.p[1])>=4)cancelGateClick();else{t.up=true;t.timer=setTimeout(()=>{if(gateClick===t)flushGateClick();},500);}}if(!drag||(drag.pointerId!=null&&drag.pointerId!==e.pointerId))return;const p=pointer(e),d=drag;clearTimeout(refreshTimer);if(d.kind==='edit'&&(d.moved||Math.hypot(p[0]-d.start[0],p[1]-d.start[1])>=4))updateDrag(p);if(d.kind==='label'){drag=null;hover=null;releaseDragPointer(d);if(d.moved){pushUndo(d.before,'移动门百分比标签');persist();message('已移动门百分比标签');}else drawGates();return;}drag=null;hover=null;releaseDragPointer(d);if(d.kind==='freehand'){const points=freehandSample(d.points,p),vertices=points?simplifyFreehand(points).map(q=>mapping.fromPixel(q)):[];if(vertices.length>=3){if(d.exclusion)createExclusionGate(vertices);else if(d.tracking)createTrackingGate(vertices);else newGate({type:'polygon',dimensions:[{channel:state.ui.x},{channel:state.ui.y}],vertices});}else if(!points)message('手绘轨迹超过 2048 点，请分段重画',true);drawGates();return;}if(d.kind==='new'){const a=mapping.fromPixel(d.start),b=mapping.fromPixel(p);if(Math.hypot(p[0]-d.start[0],p[1]-d.start[1])<4){drawGates();return;}const xr=[Math.min(a[0],b[0]),Math.max(a[0],b[0])],yr=[Math.min(a[1],b[1]),Math.max(a[1],b[1])];if(tool==='ellipse')newGate(ellipseDraft(d.start,p));else if(tool==='range'&&xr[1]>xr[0]){newGate({type:'rectangle',dimensions:[{channel:state.ui.x,min:xr[0],max:xr[1]}]});setRangeRail(state.ui.selected,(p[1]-mapping.rect.top)/mapping.rect.height);}else if(xr[1]>xr[0]&&yr[1]>yr[0])newGate({type:'rectangle',dimensions:[{channel:state.ui.x,min:xr[0],max:xr[1]},{channel:state.ui.y,min:yr[0],max:yr[1]}]});drawGates();}else if((d.originalPlan??JSON.stringify(d.before.plan))!==JSON.stringify(analysisPlan()))commit(d.before,'已调整门边界'+(d.original.type==='ellipse'?ellipseEditNote(d.original):''));else refresh();});
overlay.addEventListener('click',e=>{const t=gateClick;if(!t||e.pointerId!=null&&e.pointerId!==t.id)return;if(e.detail===2){clearTimeout(t.timer);t.previous=null;t.second=true;t.clicked=false;return;}if(!validGateClick(t)||!t.up){cancelGateClick();return;}const previous=t.previous;t.previous=null;t.clicked=true;replayGateClick(previous);});
overlay.addEventListener('gotpointercapture',e=>{if(drag&&drag.pointerId==null)drag.pointerId=e.pointerId;});
overlay.addEventListener('pointercancel',e=>{if((drag?.pointerId??gateClick?.id)!=null&&(drag?.pointerId??gateClick?.id)!==e.pointerId)return;cancelPointerDrag();draft=[];drawGates();refresh();});
overlay.addEventListener('lostpointercapture',e=>{if(!drag||(drag.pointerId!=null&&drag.pointerId!==e.pointerId))return;cancelPointerDrag();draft=[];drawGates();refresh();});
overlay.addEventListener('pointerleave',()=>{hover=null;$('gate-tooltip').hidden=true;$('cursor-readout').textContent='';drawGates();});
overlay.addEventListener('dblclick',e=>{if(tool==='polygon'&&draft.length){cancelGateClick();if(draft.length>3&&Math.hypot(draft.at(-1)[0]-draft.at(-2)[0],draft.at(-1)[1]-draft.at(-2)[1])<3)draft.pop();finishPolygon();return;}const t=gateClick;if(drag||gateClickBlocked&&e.detail===2||t&&(!validGateClick(t)||!t.up))return;const p=pointer(e);if(!inPlot(p))return;if(tool==='select')for(const s of hitShapes){if(s.g.type!=='polygon'||s.g.id!==state.ui.selected)continue;for(let i=0;i<s.points.length;i++){const a=s.points[i],b=s.points[(i+1)%s.points.length],dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy)));if(Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy)<6){const before=snapshot();s.g.vertices.splice((s.g.space==='transformed'?i:Math.floor(i/32))+1,0,pixelPoint(s.g,p));commit(before,'已添加顶点');return;}}}const s=populationHit(p);if(s&&(!t||t.target===displayGateId(s.g))){cancelGateClick();enterPopulation(displayGateId(s.g));}});
function updateDrag(p){const d=drag,s=d.target,g=s.g,orig=d.original,now=pixelPoint(orig,p),start=pixelPoint(orig,d.start),delta=now.map((v,i)=>v-start[i]);if(s.handle==='quadrant'){const originals=d.quadrantOriginals||quadrantSnapshot(orig);const updates=originals.map(member=>({gate:analysisPlan().gates.find(a=>a.id===member.id),quadrant:Quadrant.move(member.quadrant,s.arm,delta[0],delta[1])}));for(const update of updates){const member=update.gate;if(!member)continue;member.type='quadrant';member.dimensions=member.dimensions.map(dim=>({channel:dim.channel}));member.quadrant=update.quadrant;if(member.ui_group){member.ui_group.version=1;member.ui_group.x_threshold=update.quadrant.xTop/2+update.quadrant.xBottom/2;member.ui_group.y_threshold=update.quadrant.yLeft/2+update.quadrant.yRight/2;}}return;}if(s.group){const screen=mapping.fromPixel(p),startScreen=mapping.fromPixel(d.start),group=orig.ui_group;if(s.groupAxes==='x')screen[1]=startScreen[1];if(s.groupAxes==='y')screen[0]=startScreen[0];const v=dimensions(orig)[0]===state.ui.x?screen:[screen[1],screen[0]];if(s.groupAxes==='x'||s.groupAxes==='y'){const horizontalNative=dimensions(orig)[0]===state.ui.x?0:1,unchanged=s.groupAxes==='x'?1-horizontalNative:horizontalNative;v[unchanged]=unchanged===0?group.x_threshold:group.y_threshold;}for(const a of analysisPlan().gates.filter(x=>x.ui_group?.id===group.id)){for(let i=0;i<a.dimensions.length;i++){const dim=a.dimensions[i],key=dim.min!=null?'min':'max';dim[key]=v[i];}a.ui_group.x_threshold=v[0];a.ui_group.y_threshold=v[1];}return;}if(g.type==='ellipse'){const ee=d.ellipse??=screenEllipse(orig),v=[p[0]-ee.center[0],p[1]-ee.center[1]],e={...ee};if(s.handle==='move'){e.center=ee.center.map((v,i)=>v+p[i]-d.start[i]);Object.assign(g,nativeEllipse(orig,e));}else{if(s.handle==='rotate')e.theta=Math.atan2(v[1],v[0]);else{const cc=Math.cos(ee.theta),ss=Math.sin(ee.theta);if(s.handle%2===0)e.rx=Math.max(1,Math.abs(v[0]*cc+v[1]*ss));else e.ry=Math.max(1,Math.abs(-v[0]*ss+v[1]*cc));}g.covariance=nativeEllipse(orig,e).covariance;g.center=orig.center.slice();}return;}if(s.handle==='move'){if(g.type==='polygon')g.vertices=orig.vertices.map(q=>q.map((v,i)=>v+delta[i]));else{g.dimensions=orig.dimensions.map((q,i)=>({...q,...(q.min!=null?{min:q.min+delta[i]}:{}),...(q.max!=null?{max:q.max+delta[i]}:{})}));if(g.dimensions.length===1)setRangeRail(g.id,(p[1]-mapping.rect.top)/mapping.rect.height);}return;}if(g.type==='polygon')g.vertices[s.handle]=now;else if(g.dimensions.length===1){const i=s.handle===0?'min':'max',other=i==='min'?'max':'min';if(orig.dimensions[0][other]==null||(i==='min'?now[0]<orig.dimensions[0][other]:now[0]>orig.dimensions[0][other]))g.dimensions[0][i]=now[0];}else{const sides=[['min','min'],['max','min'],['max','max'],['min','max']][s.handle];g.dimensions=orig.dimensions.map((q,i)=>{const key=sides[i],other=key==='min'?'max':'min';return q[other]!=null&&(key==='min'?now[i]>=q[other]:now[i]<=q[other])?q:{...q,[key]:now[i]};});}}

function planContext(){return {state,plan:analysisPlan(),branchId:activeBranch()?.id||null,groupId:WS.activeGroup(state).id,signature:JSON.stringify(analysisPlan())};}
function currentPlan(context){return state===context.state&&WS.activeGroup(state)?.id===context.groupId&&(activeBranch()?.id||null)===(context.branchId||null)&&analysisPlan()===context.plan&&JSON.stringify(analysisPlan())===context.signature;}
let editingId=null, editingContext=null, axisEditing='x',gateSubmitSeq=0,importSeq=0;
$('gate-dialog').addEventListener('close',()=>{if($('gate-dialog').open!==true)++gateSubmitSeq;});
$('gate-dialog').addEventListener('cancel',()=>{++gateSubmitSeq;});
function openGateEditor(isNew=false){if(emptyPanelActive())return;const g=isNew?{id:uniqueId(defaultName()),parent:state.ui.parent,type:'rectangle',space:'transformed',color:colors[analysisPlan().gates.length%colors.length],dimensions:[{channel:state.ui.x,min:rangeFor(state.ui.x)[0]+(rangeFor(state.ui.x)[1]-rangeFor(state.ui.x)[0])*.2,max:rangeFor(state.ui.x)[0]+(rangeFor(state.ui.x)[1]-rangeFor(state.ui.x)[0])*.8},...(state.ui.type==='histogram'?[]:[{channel:state.ui.y,min:rangeFor(state.ui.y)[0]+(rangeFor(state.ui.y)[1]-rangeFor(state.ui.y)[0])*.2,max:rangeFor(state.ui.y)[0]+(rangeFor(state.ui.y)[1]-rangeFor(state.ui.y)[0])*.8}])]}:geometryGate(gate(state.ui.statViewId?statId():state.ui.selected));if(!g)return;++gateSubmitSeq;editingContext=planContext();editingId=isNew?null:g.id;$('gate-dialog').dataset.newGate=JSON.stringify(g);$('gate-title').textContent=isNew?'精确边界建门':'编辑 '+g.id;$('gate-name').value=g.id;$('gate-name').disabled=!!g.ui_internal;if(g.ui_exclusionFor)$('gate-title').textContent='排除区域边界 · '+g.ui_exclusionFor;$('gate-color').value=g.color||'#0e7cb5';$('gate-color').closest('label').hidden=!!isNew;$('gate-kind').value=g.type;$('gate-kind').disabled=!isNew;const geom=clone(g);for(const k of ['id','color','ui_group'])delete geom[k];$('gate-geometry').value=JSON.stringify(geom,null,2);renderBoundFields(g);$('gate-coordinate-hint').textContent=`当前参数空间：${g.space}。transformed 为显示变换后的坐标，comp / raw 为对应强度。`+(g.type==='quadrant'?'四个阈值更新当前仍关联的象限；名称和颜色仅修改此门。':'改动仅此门；旧关联象限若单独编辑将解除联动。');$('gate-form-error').textContent='';$('gate-dialog').showModal();}
function renderBoundFields(g){const target=$('gate-bound-fields');if(g.type==='quadrant'){const q=Quadrant.normalize(g.quadrant),ds=dimensions(g),fields=[['xTop',0,'上臂 X 阈值'],['xBottom',0,'下臂 X 阈值'],['yLeft',1,'左臂 Y 阈值'],['yRight',1,'右臂 Y 阈值']];target.innerHTML=fields.map(([key,i,title])=>{const value=effectiveSpace(g)==='transformed'?transform(ds[i]).inverse(q[key]):q[key];return `<label>${title} · ${html(label(ds[i]))} 原强度<input data-quadrant-bound="${key}" type="number" step="any" value="${Number(value.toPrecision(12))}"></label>`;}).join('');$('gate-advanced').open=false;for(const input of target.querySelectorAll('[data-quadrant-bound]'))input.oninput=()=>{try{const geom=JSON.parse($('gate-geometry').value),key=input.dataset.quadrantBound,i=key.startsWith('x')?0:1,tr=transform(dimensions(geom)[i]);if(input.value==='')return;const value=Number(input.value);if(!Number.isFinite(value))return;geom.quadrant[key]=effectiveSpace(geom)==='transformed'?tr.forward(value):value;$('gate-geometry').value=JSON.stringify(geom,null,2);}catch{}};return;}if(g.type!=='rectangle'){target.innerHTML='<p class="form-hint">'+(g.type==='polygon'?'拖动顶点编辑形状；精确顶点坐标可在下方 JSON 中修改。':'拖动长短轴手柄调整大小，拖动圆形手柄旋转；也可在下方 JSON 中修改。')+'</p>';$('gate-advanced').open=true;return;}target.innerHTML=g.dimensions.map((d,i)=>{const ch=dimensions(g)[i],t=transform(ch),convert=v=>v==null?'':Number((g.space==='transformed'?t.inverse(v):v).toPrecision(10));return `<fieldset class="bound-fieldset"><legend>${html(label(ch))} · 原强度</legend><div class="field-pair"><label>下限（包含）<input data-bound="${i}:min" type="number" step="any" value="${convert(d.min)}" placeholder="无下限"></label><label>上限（不包含）<input data-bound="${i}:max" type="number" step="any" value="${convert(d.max)}" placeholder="无上限"></label></div></fieldset>`;}).join('');$('gate-advanced').open=false;for(const input of target.querySelectorAll('[data-bound]'))input.oninput=()=>{try{const geom=JSON.parse($('gate-geometry').value),[i,key]=input.dataset.bound.split(':'),d=geom.dimensions[Number(i)],tr=transform(dimensions(geom)[Number(i)]);if(input.value==='')delete d[key];else d[key]=geom.space==='transformed'?tr.forward(Number(input.value)):Number(input.value);$('gate-geometry').value=JSON.stringify(geom,null,2);}catch{}};}
$('gate-geometry').addEventListener('change',()=>{try{renderBoundFields(JSON.parse($('gate-geometry').value));}catch{}});
// Switching the shape of a gate being created rebuilds the geometry JSON in the
// gate's own parameter space, so the bound fields and the submit path stay valid.
function convertGateShape(geom,kind){
 const current=geom.type||'rectangle';
 if(kind===current)return geom;
 const ds=dimensions(geom);
 const chX=ds[0]||state.ui.x,chY=ds[1]||state.ui.y;
 const fallback=i=>{const r=rangeFor(i?chY:chX);return [r[0],r[1]];};
 let x0,x1,y0,y1;
 if(current==='rectangle'){
  const rx=geom.dimensions?.[0]||{},ry=geom.dimensions?.[1]||{};
  const fx=fallback(0),fy=fallback(1);
  x0=rx.min??fx[0];x1=rx.max??fx[1];y0=ry.min??fy[0];y1=ry.max??fy[1];
 }else if(current==='polygon'&&geom.vertices?.length){
  const xs=geom.vertices.map(v=>v[0]),ys=geom.vertices.map(v=>v[1]);
  x0=Math.min(...xs);x1=Math.max(...xs);y0=Math.min(...ys);y1=Math.max(...ys);
 }else if(current==='ellipse'&&geom.center&&geom.covariance){
  const rx=Math.sqrt(Math.max(geom.covariance[0]?.[0]||0,0)),ry=Math.sqrt(Math.max(geom.covariance[1]?.[1]||0,0));
  x0=geom.center[0]-rx;x1=geom.center[0]+rx;y0=geom.center[1]-ry;y1=geom.center[1]+ry;
 }else if(current==='quadrant'&&geom.quadrant){
  const q=Quadrant.normalize(geom.quadrant);
  x0=x1=(q.xTop+q.xBottom)/2;y0=y1=(q.yLeft+q.yRight)/2;
  const fx=fallback(0),fy=fallback(1),dx=(fx[1]-fx[0])*.15,dy=(fy[1]-fy[0])*.15;
  x0-=dx;x1+=dx;y0-=dy;y1+=dy;
 }else{
  const fx=fallback(0),fy=fallback(1);x0=fx[0];x1=fx[1];y0=fy[0];y1=fy[1];
 }
 if(!(x1>x0))x1=x0+1;if(!(y1>y0))y1=y0+1;
 const base={...geom,type:kind,space:geom.space||'transformed',dimensions:[{channel:chX},{channel:chY}]};
 delete base.vertices;delete base.center;delete base.covariance;delete base.quadrant;
 if(kind==='rectangle')return {...base,dimensions:[{channel:chX,min:x0,max:x1},{channel:chY,min:y0,max:y1}]};
 if(kind==='polygon')return {...base,vertices:[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]};
 if(kind==='ellipse'){const cx=(x0+x1)/2,cy=(y0+y1)/2,rx=Math.max((x1-x0)/2,1),ry=Math.max((y1-y0)/2,1);return {...base,center:[cx,cy],covariance:[[rx*rx,0],[0,ry*ry]]};}
 if(kind==='quadrant'){const cx=(x0+x1)/2,cy=(y0+y1)/2;return {...base,quadrant:{version:1,xTop:cx,xBottom:cx,yLeft:cy,yRight:cy,sector:'--'}};}
 return geom;
}
$('gate-kind').addEventListener('change',()=>{
 if($('gate-kind').disabled)return;
 try{
  const kind=$('gate-kind').value,geom=JSON.parse($('gate-geometry').value),next=convertGateShape(geom,kind);
  $('gate-geometry').value=JSON.stringify(next,null,2);
  renderBoundFields(next);
 }catch(error){$('gate-form-error').textContent=error.message;}
});

$('gate-form').addEventListener('submit',async e=>{e.preventDefault();const context=planContext(),token=++gateSubmitSeq,originalId=editingId;const isCurrent=()=>token===gateSubmitSeq&&$('gate-dialog').open!==false&&currentPlan(context);try{const id=$('gate-name').value.trim();if(!id||id==='root'||(id!==editingId&&gate(id)))throw new Error('门名称不能为空、root 或与已有门重名');const geom=JSON.parse($('gate-geometry').value);if(!['rectangle','polygon','ellipse','boolean','quadrant'].includes(geom.type))throw new Error('不支持的门类型');if(geom.type==='quadrant'||gate(editingId)?.type==='quadrant'){if(!editingContext||!currentPlan(editingContext))throw new Error('象限所属分析上下文已变化，请重新打开编辑');if(geom.type!=='quadrant')throw new Error('关联象限必须保留象限类型');Quadrant.normalize(geom.quadrant);}const before=snapshot();let candidate=clone(analysisPlan());const old=candidate.gates.find(g=>g.id===editingId);const g={...geom,id,color:$('gate-color').value,...(old?.ui_internal?{ui_internal:true,ui_exclusionFor:old.ui_exclusionFor}:{})};if(old?.type==='quadrant'){const originals=quadrantSnapshot(old,candidate),q=Quadrant.normalize(geom.quadrant);if(effectiveSpace(g)!==effectiveSpace(old)||(g.parent||'root')!==(old.parent||'root')||JSON.stringify(g.dimensions)!==JSON.stringify(old.dimensions)||q.sector!==old.quadrant.sector)throw new Error('请保留象限通道、参数空间、父群体和扇区，仅调整四个阈值');if(old.ui_group)g.ui_group=clone(old.ui_group);for(const member of originals){const sibling=member.id===old.id?g:candidate.gates.find(a=>a.id===member.id);sibling.quadrant={...q,sector:member.quadrant.sector};if(sibling.ui_group){sibling.ui_group.version=1;sibling.ui_group.x_threshold=q.xTop/2+q.xBottom/2;sibling.ui_group.y_threshold=q.yLeft/2+q.yRight/2;}}}else if(old?.ui_group){const originalGeometry=clone(old);for(const key of ['id','color','ui_group'])delete originalGeometry[key];if(JSON.stringify(originalGeometry)===JSON.stringify(geom))g.ui_group=clone(old.ui_group);}if(old)candidate.gates[candidate.gates.indexOf(old)]=g;else candidate.gates.push(g);if(editingId&&id!==editingId){candidate.gates[candidate.gates.indexOf(g)].id=editingId;candidate=Workbench.renamePlanReferences(candidate,editingId,id);}
const valid=await analysisRequest('validate',{sampleId:state.ui.sampleId,plan:candidate});if(!isCurrent())return;if(!valid.valid)throw new Error(Object.values(valid.errors).join('; '));setAnalysisPlan(candidate);if(originalId&&id!==originalId)renameViewReferences(originalId,id);setExplicitGate(gate(id)?.ui_exclusionFor||id);if(!originalId)rememberGateView(g);$('gate-dialog').close();commit(before,'已保存 '+id);}catch(err){if(isCurrent())$('gate-form-error').textContent=err.message;}});
const axisFieldValues=new WeakMap();
function axisDisplayNumber(value,digits=4){const n=Number(value);if(!Number.isFinite(n))return '';if(digits!==2&&n!==0&&(Math.abs(n)<Math.pow(10,-digits)||Math.abs(n)>=1e9))return String(Number(n.toPrecision(5)));return String(Number(n.toFixed(digits)));}
function axisSetField(id,value,digits=4){const node=$(id);if(!node)return;node.value=axisDisplayNumber(value,digits);axisFieldValues.set(node,{text:node.value,value:Number(value)});}
function axisFitContent(center = false){
 const dialog=$('axis-dialog');
 if(!dialog?.open||typeof dialog.querySelector!=='function'||!globalThis.FacsDialogs)return;
 const before=dialog.getBoundingClientRect();
 globalThis.FacsDialogs.enhance(dialog).fitContent?.({force:true,minWidth:$('axis-scale').value==='logicle'?560:440});
 // Until the shared helper takes over positioning, the browser's own margin
 // centring is already correct; writing left/top would fight its auto margins.
 if(!dialog.classList.contains('is-dialog-positioned'))return;
 const after=dialog.getBoundingClientRect();
 if(!(after.width>0&&after.height>0))return;
 const view=(typeof window!=='undefined'?window.visualViewport:null),left=view?.offsetLeft||0,top=view?.offsetTop||0;
 const width=view?.width||globalThis.innerWidth||document.documentElement?.clientWidth||1024,height=view?.height||globalThis.innerHeight||document.documentElement?.clientHeight||768,pad=8;
 // A fresh open is centred in the page area; later content changes keep the
 // dialog's own centre so a user-positioned dialog stays where it was put.
 const cx=center?left+width/2:before.left+before.width/2,cy=center?top+height/2:before.top+before.height/2;
 const maxX=Math.max(left+pad,left+width-after.width-pad),maxY=Math.max(top+pad,top+height-after.height-pad);
 dialog.style.left=Math.min(maxX,Math.max(left+pad,cx-after.width/2))+'px';
 dialog.style.top=Math.min(maxY,Math.max(top+pad,cy-after.height/2))+'px';
}
function scaleParams(spec){
 const type=$('axis-scale').value;let text='';
 if(type==='logicle')text=`<label>线性区宽度 W <input id="param-W" type="range" min="0" max="${Math.max(2,Number(spec.W)||0)}" step="any" value="${spec.W??.5}" aria-describedby="axis-logicle-help"><output id="width-value">${spec.W??.5}</output></label><div class="field-pair"><label>T · 顶端参考强度<input id="param-T" type="number" step="any" value="${spec.T??262144}" aria-describedby="axis-logicle-help"></label><label>M · 高正值区对数十进位数<input id="param-M" type="number" step="0.1" value="${spec.M??4.5}" aria-describedby="axis-logicle-help"></label></div>`;
 else if(type==='asinh')text=`<label>Cofactor<input id="param-cofactor" type="number" min="0.0001" step="any" value="${spec.cofactor??150}"></label>`;
 $('scale-parameters').innerHTML=text;$('axis-logicle-help').hidden=type!=='logicle';
 if(type==='logicle'){axisSetField('param-T',spec.T??262144);axisSetField('param-M',spec.M??4.5,2);const w=spec.W??.5;axisFieldValues.set($('param-W'),{text:$('param-W').value,value:Number(w)});$('width-value').textContent=axisDisplayNumber(w,2);}else if(type==='asinh')axisSetField('param-cofactor',spec.cofactor??150);axisFitContent();
}
let axisSession=null,axisSessionSeq=0,axisPreviewBusy=false,axisPreviewQueued=null;
function axisPhysical(entry,plan,ch){return entry.channels[Core.resolveChannel(entry,ch,plan)].pnn;}
function axisExplicitSpec(entry,plan,ch){const index=Core.resolveChannel(entry,ch,plan);let spec=null;for(const [key,value] of Object.entries(plan.transforms||{}))if(Core.resolveChannel(entry,key,plan)===index)spec=value;return spec;}
function axisSuggestedSpec(entry,plan,ch){const explicit=axisExplicitSpec(entry,plan,ch);if(explicit)return clone(explicit);const physical=axisPhysical(entry,plan,ch);return /^(FSC|SSC)(?:[-_\s]|$)/i.test(physical)?{type:'linear',scale:1,offset:0}:{type:'logicle',T:Number(entry.channels[Core.resolveChannel(entry,ch,plan)].range)||262144,W:.5,M:4.5,A:0};}
function axisEquivalent(a,b){if(a.type!==b.type)return false;const defaults={logicle:{T:262144,W:.5,M:4.5,A:0},asinh:{cofactor:150},linear:{scale:1,offset:0},log10:{offset:1}}[a.type];return !!defaults&&Object.entries(defaults).every(([key,value])=>(a[key]??value)===(b[key]??value));}
function axisGuard(entry,plan,ch,spec){
 const old=contextualTransform(entry,plan,ch).spec,equivalent=axisEquivalent(old,spec);
 // A transform edit is a plan edit. Existing gates retain their declared
 // transformed coordinates; the user explicitly asked to adjust W/T/M even
 // when gates exist, so do not block the edit based on gate presence.
 return equivalent;
}
function axisViewIdentity(){return JSON.stringify([state.ui.sampleId,sample().sourceId,boardController?.activePanel?.()?.id||null,capturePlot(),state.ui.activeViewId||null,state.ui.selected,state.ui.statSelected,activeBranch()?.revision||0,state.ui.theme,resolvedGatePalette(),highlightTarget()]);}
function axisContextCurrent(s){
 if(!s||axisSession!==s||$('axis-dialog').open!==true||!currentPlan(s.context)||s.viewSeq!==viewSeq||s.identity!==axisViewIdentity())return false;
 try{return JSON.stringify(subsetPayload(activeBranch(),sample()))===s.subsetIdentity;}catch{return false;}
}
function axisRequireCurrent(s){if(!axisContextCurrent(s))throw new Error('样本、分组、面板或分析视图已变化，请关闭后重新打开坐标轴设置。');}
function axisNumber(id,title){const node=$(id),text=node.value.trim();if(!text||node.validity?.badInput||!Number.isFinite(Number(text)))throw new Error(title+'需要完整的有限数字');const original=axisFieldValues.get(node);return original&&text===original.text?original.value:Number(text);}
function axisParse(s){
 axisRequireCurrent(s);const ch=axisPhysical(s.entry,s.plan,$('axis-channel').value),type=$('axis-scale').value,old=contextualTransform(s.entry,s.plan,ch).spec;
 if(!['linear','logicle','log10','asinh'].includes(type))throw new Error('不支持的显示刻度');
 const spec=old.type===type?clone(old):{type};
 if(type==='logicle')Object.assign(spec,{T:axisNumber('param-T','T'),M:axisNumber('param-M','M'),W:axisNumber('param-W','W'),A:spec.A??0});
 else if(type==='asinh')spec.cofactor=axisNumber('param-cofactor','Cofactor');
 else if(type==='linear')Object.assign(spec,{scale:spec.scale??1,offset:spec.offset??0});
 else spec.offset??=1;
 // Guard the physical channel before any preview or Apply, including aliases.
 const equivalent=axisGuard(s.entry,s.plan,ch,spec),tr=Core.makeTransform(spec),min=axisNumber('axis-min','显示下限'),max=axisNumber('axis-max','显示上限'),lo=tr.forward(min),hi=tr.forward(max);
 if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo>=hi)throw new Error('上下限必须有效且递增；对数轴不能显示 x + offset ≤ 0 的值');
 const plan=clone(s.plan),cfg=clone(s.cfg);plan.transforms||={};
 if(!equivalent){for(const key of Object.keys(plan.transforms))if(axisPhysical(s.entry,plan,key)===ch)delete plan.transforms[key];plan.transforms[ch]=spec;}
 cfg[s.which]=ch;cfg.ranges||={};const unchangedBounds=['axis-min','axis-max'].every(id=>axisFieldValues.get($(id))?.text===$(id).value);cfg.ranges[ch]=equivalent&&unchangedBounds&&s.cfg.ranges?.[ch]?s.cfg.ranges[ch].slice():[lo,hi];
 const key=JSON.stringify([plan.transforms,cfg.x,cfg.type==='histogram'?cfg.x:cfg.y,cfg.gate,s.backgate]);
 return {ch,spec,equivalent,plan,cfg,key};
}
function axisRestoreTransform(s){const ch=$('axis-channel').value,old=contextualTransform(s.entry,s.plan,ch).spec;$('axis-scale').value=old.type;scaleParams(old);}
function axisLoadChannel(s){
 const ch=$('axis-channel').value,spec=axisSuggestedSpec(s.entry,s.plan,ch),committed=contextualTransform(s.entry,s.plan,ch),range=contextualRange(s.entry,s.plan,ch,s.cfg.ranges);
 $('axis-scale').value=spec.type;scaleParams(spec);
 // Native intensity bounds survive a blocked transform and remain independent of T.
 const display=axisExplicitSpec(s.entry,s.plan,ch)||s.cfg.ranges?.[ch]?committed:Core.makeTransform(spec),bounds=display===committed?range:(spec.type==='logicle'?[0,1]:range);
 axisSetField('axis-min',display.inverse(bounds[0]));axisSetField('axis-max',display!==committed&&spec.type==='logicle'?spec.T:display.inverse(bounds[1]));
}
function axisResizeCanvas(target,width,height){const dpr=devicePixelRatio||1;if(target.width!==Math.round(width*dpr)||target.height!==Math.round(height*dpr))resizeCanvas(target,width,height);else target.getContext('2d').setTransform(dpr,0,0,dpr,0,0);}
function axisPaint(s,candidate,data){
 if(!axisContextCurrent(s))return;
 const draw=(target,width,height)=>{if(!(width>0&&height>0))return;axisResizeCanvas(target,width,height);const c=target.getContext('2d'),opts=ordinaryPlotOptions(s.entry,candidate.plan,candidate.cfg,data,{width,height,highlight:s.backgate?data.highlight:null,highlightColor:s.highlightColor}),map=Plot.draw(c,width,height,opts);contextualGates(c,map,candidate.cfg,s.entry,candidate.plan,data,{labels:true,labelFont:16,selectedId:s.selectedId,selectionFill:true});};
 const box=$('plot-container').getBoundingClientRect();draw(canvas,box.width,box.height);$('x-axis').hidden=true;$('y-axis').hidden=true;
 // The modal makes the actual target read-only. Its interaction mapping stays committed.
 axisResizeCanvas(overlay,box.width,box.height);overlay.getContext('2d').clearRect(0,0,box.width,box.height);
 const small=$('axis-preview-canvas'),smallBox=small.getBoundingClientRect();if(smallBox.width&&smallBox.height)draw(small,smallBox.width,smallBox.height);
 s.painted={candidate,data};$('axis-preview-status').textContent='只读预览 · 尚未应用';
}
async function axisDrainPreview(){
 if(axisPreviewBusy||!axisPreviewQueued)return;
 const job=axisPreviewQueued;axisPreviewQueued=null;const {session:s,candidate,gen}=job;
 if(!axisContextCurrent(s))return;
 if(s.coords?.key===candidate.key){if(gen===s.gen)axisPaint(s,candidate,s.coords.data);return;}
 axisPreviewBusy=true;
 try{
  // Use the captured source and subset, never the active branch at reply time.
  const data=await call('view',{sampleId:s.entry.sourceId,plan:candidate.plan,parent:candidate.cfg.gate,x:candidate.cfg.x,y:candidate.cfg.type==='histogram'?candidate.cfg.x:candidate.cfg.y,backgate:s.backgate,space:'transformed',...s.subset});
  if(axisContextCurrent(s)){s.coords={key:candidate.key,data};if(gen===s.gen)axisPaint(s,candidate,data);}
 }catch(error){if(axisContextCurrent(s)&&gen===s.gen){$('axis-error').textContent=error.message;$('axis-preview-status').textContent='只读预览 · 保留上次有效图';}}
 finally{axisPreviewBusy=false;if(axisPreviewQueued)void axisDrainPreview();}
}
function axisQueuePreview(report=false){
 const s=axisSession;if(!s)return;++s.gen;if(axisPreviewQueued?.session===s)axisPreviewQueued=null;
 try{const candidate=axisParse(s);$('axis-error').textContent='';$('axis-preview-status').textContent='只读预览 · 正在更新';axisPreviewQueued={session:s,candidate,gen:s.gen};void axisDrainPreview();}
 catch(error){if(error.axisBlocked){axisRestoreTransform(s);$('axis-error').textContent=error.message;
   // Keep valid draft bounds while returning the locked controls to the committed transform.
   try{const candidate=axisParse(s);axisPreviewQueued={session:s,candidate,gen:s.gen};void axisDrainPreview();}catch{}
  }else if(report)$('axis-error').textContent=error.message;
  $('axis-preview-status').textContent='只读预览 · 保留上次有效图';axisFitContent();
 }
}
function axisRedrawAfterClose(s){
 let done=false,frames=0;
 const redraw=()=>{
  if(done)return;
  if(axisSession||s.id!==axisSessionSeq||!currentPlan(s.context)||s.identity!==axisViewIdentity()){done=true;return;}
  const box=$('plot-container').getBoundingClientRect();
  if($('axis-dialog').open||!(box.width>0&&box.height>0)){if(++frames<3)requestAnimationFrame(redraw);return;}
  done=true;try{drawBase();}catch(error){message('恢复坐标轴失败：'+error.message,true);}
 };
 requestAnimationFrame(redraw);
 // Also recover when the host throttles animation frames while its modal/layout changes.
 setTimeout(redraw,80);
}
function axisEndSession(){
 const s=axisSession;if(!s)return;axisSession=null;++s.gen;if(axisPreviewQueued?.session===s)axisPreviewQueued=null;
 if(s.applied)return;
 // Restore controls immediately; redraw from committed data rather than a saved bitmap/state.
 $('x-axis').hidden=!!activeUmapView;$('y-axis').hidden=!!activeUmapView||state.ui.type==='histogram';
 const recover=()=>{try{Promise.resolve(refresh()).catch(error=>message('恢复坐标轴失败：'+error.message,true));}catch(error){message('恢复坐标轴失败：'+error.message,true);}};
 try{const box=$('plot-container').getBoundingClientRect();if(reply&&currentPlan(s.context)&&s.identity===axisViewIdentity()){if(box.width>0&&box.height>0)drawBase();}else recover();}catch(error){message('恢复坐标轴失败：'+error.message,true);recover();}
 axisRedrawAfterClose(s);
}
function closeAxisDialog(){try{axisEndSession();}finally{if($('axis-dialog').open)$('axis-dialog').close();}}
function openAxis(which){
 if(emptyPanelActive()||activeUmapView)return;
 if(axisSession)axisEndSession();axisEditing=which;
 const entry=sample(),branch=activeBranch(),subset=subsetPayload(branch,entry),s={id:++axisSessionSeq,gen:0,which,context:planContext(),entry:clone(entry),plan:clone(analysisPlan()),cfg:clone(capturePlot()),identity:axisViewIdentity(),viewSeq,subset,subsetIdentity:JSON.stringify(subset),backgate:highlightTarget(),selectedId:state.ui.selected,highlightColor:gate(currentTrackingGate())?.color||'#d849a2',coords:null,painted:null};
 axisSession=s;$('axis-title').textContent=which.toUpperCase()+' 坐标轴';const otherAxis=which==='x'?'y':'x';$('axis-channel').innerHTML=channelOptions(state.ui[which],{channel:state.ui[otherAxis],axis:otherAxis});$('axis-channel').value=state.ui[which];axisLoadChannel(s);$('axis-error').textContent='';$('axis-dialog').showModal();axisFitContent(true);axisQueuePreview();
}
$('axis-form').addEventListener('input',event=>{if(!axisSession)return;if(event.target.id==='param-W'){$('param-W').value=axisDisplayNumber($('param-W').value,2);$('width-value').textContent=axisDisplayNumber($('param-W').value,2);}if(!['axis-channel','axis-scale'].includes(event.target.id))axisQueuePreview();});
$('axis-form').addEventListener('change',event=>{
 const s=axisSession;if(!s)return;
 try{axisRequireCurrent(s);if(event.target.id==='axis-channel')axisLoadChannel(s);else if(event.target.id==='axis-scale'){const ch=$('axis-channel').value,old=axisSuggestedSpec(s.entry,s.plan,ch);scaleParams(old.type===$('axis-scale').value?old:{type:$('axis-scale').value,T:Number(s.entry.channels[Core.resolveChannel(s.entry,ch,s.plan)].range)||262144});}axisQueuePreview(true);}catch(error){$('axis-error').textContent=error.message;}axisFitContent();
});
$('axis-form').addEventListener('focusout',event=>{if(event.target.tagName==='INPUT'&&axisSession){try{axisParse(axisSession);}catch(error){$('axis-error').textContent=error.message;}}});
// End the owner transaction before native close; some browsers omit its queued close notification.
$('axis-form').addEventListener('click',event=>{if(event.target.closest?.('[data-close="axis-dialog"]'))closeAxisDialog();},true);
$('axis-dialog').addEventListener('cancel',()=>axisEndSession());
$('axis-dialog').addEventListener('close',()=>{if($('axis-dialog').open!==true)axisEndSession();});
if(typeof MutationObserver==='function'){const axisCloseObserver=new MutationObserver(()=>{if($('axis-dialog').open!==true)axisEndSession();});axisCloseObserver.observe($('axis-dialog'),{attributes:true,attributeFilter:['open']});}
// One observer for the controller lifetime, including dialog drag/resize and narrow layout.
if(typeof ResizeObserver==='function'){const axisResizeObserver=new ResizeObserver(()=>{const s=axisSession;if(s?.painted&&axisContextCurrent(s))axisPaint(s,s.painted.candidate,s.painted.data);});axisResizeObserver.observe($('plot-container'));axisResizeObserver.observe($('axis-preview-canvas'));}
$('axis-form').onsubmit=e=>{
 e.preventDefault();const s=axisSession;
 try{
  if(!s)throw new Error('请先打开坐标轴设置');const candidate=axisParse(s),before=snapshot();axisRequireCurrent(s);
  if(!candidate.equivalent)setAnalysisPlan(candidate.plan);
  state.ui[s.which]=candidate.ch;state.ui.ranges[candidate.ch]=candidate.cfg.ranges[candidate.ch];state.ui.activeViewId=matchingPopulationView(state.ui.parent)?.id||null;
  s.applied=true;axisEndSession();$('axis-dialog').close();commit(before,'已更新坐标轴；显示范围外的事件仍参与计数');rememberPopulationView();
 }catch(error){if(error.axisBlocked&&s){axisRestoreTransform(s);axisQueuePreview();}$('axis-error').textContent=error.message;}
};
function defaultColumns(){return [{gate:'root',metric:'count',channel:state.ui.x,denominator:'root'},...logicalGates().map(g=>({gate:g.id,metric:'percent_parent',channel:state.ui.x,denominator:g.parent}))];}
function columns(){return state.ui.tableColumns.length?state.ui.tableColumns:defaultColumns();}
function columnTitle(c){return `${name(c.gate)} / ${metricNames[c.metric]||c.metric}${['count','percent_parent','percent_total'].includes(c.metric)?'':' / '+c.channel}${c.metric==='percent_reference'?' / '+name(c.denominator):''}`;}
function columnDenominator(c){return c.metric==='percent_reference'?(c.denominator||'root'):'root';}
function syncColumnFields(){const metric=$('column-metric').value,field=$('column-denominator-field')||$('column-denominator').closest('label');if(field)field.hidden=metric!=='percent_reference';$('column-denominator').disabled=metric!=='percent_reference';const channelField=$('column-channel').closest('label');if(channelField)channelField.hidden=['count','percent_parent','percent_total'].includes(metric);}
function openColumn(){if(emptyPanelActive()&&!state.ui.statSelected)return;const id=statId(),opts=[{id:'root'},...logicalGates()].map(g=>`<option value="${html(g.id)}">${html(name(g.id))}</option>`).join('');$('column-gate').innerHTML=opts;$('column-gate').value=id;$('column-channel').innerHTML=channelOptions($('stat-channel').value);$('column-denominator').innerHTML=opts;$('column-denominator').value=gate(id)?.parent||'root';syncColumnFields();$('column-dialog').showModal();}
$('column-metric').addEventListener('change',syncColumnFields);
$('column-form').onsubmit=e=>{e.preventDefault();const before=snapshot();if(!state.ui.tableColumns.length)state.ui.tableColumns=defaultColumns();state.ui.tableColumns.push({gate:$('column-gate').value,metric:$('column-metric').value,channel:$('column-channel').value,denominator:$('column-metric').value==='percent_reference'?$('column-denominator').value:'root'});$('column-dialog').close();pushUndo(before);persist();setTab('table');};
function tableContext(){
 const group=WS.activeGroup(state),branch=activeBranch(),branchId=state.ui.subsetBranchId||null;
 const entries=group&&!state.ui.noSample?groupSamples():[];
 const plans=Object.fromEntries(entries.map(entry=>[entry.id,branchId?branch?.plan:planForEntry(entry)]));
 const spaces=new Set(Object.values(plans).filter(Boolean).map(statSpace));
 // Resolve branch membership at click time. A row outside the run is an error,
 // not an invitation to calculate that row using its ordinary FCS plan.
 const subsets=Object.create(null),subsetErrors=Object.create(null);
 if(branch)for(const entry of entries){
  try{const subset=subsetPayload(branch,entry).subset;
   subsets[entry.id]={...subset,rootMask:Uint8Array.from(subset.rootMask)};
  }catch(error){subsetErrors[entry.id]=error?.message||String(error);}
 }
 const cs=columns();
 const context=clone({columns:cs,titles:cs.map(columnTitle),entries,plans,
  branchId,runId:branch?.runId??null,runGateId:branch?.gateId??null,
  reportId:meta.report_id??null,space:spaces.size>1?'按样本使用 raw / comp':spaces.values().next().value||statSpace()});
 return {...context,subsets,subsetErrors};
}
function tableEventCount(value){return Number.isSafeInteger(value)&&value>=0?value:null;}
function tableSourceScope(sample){
 const n=tableEventCount(sample.event_count),total=tableEventCount(sample.total_count);
 const scope=(sample.representation||sample.source?.representation)?.scope;
 if(n!==null&&total!==null&&n>total)return 'unknown';
 if((n!==null&&total!==null&&n<total)||scope==='subset'||scope==='sampled')return 'sampled';
 return (n!==null&&n===total)||scope==='all'?'all':'unknown';
}
function csvGateColumns(plan){
 const gates=(plan?.gates||[]).filter(g=>!g.ui_internal);
 const markerGate=(marker,fallback)=>gates.find(g=>g.id.toUpperCase()===marker)?.id||fallback;
 return ['root','Gate 1','Gate 2',markerGate('BFP','Gate 3'),markerGate('GFP','Gate 4')]
  .map((gate,i)=>({gate,metric:i===0?'count':'percent_parent'}));
}
async function tableData(context=tableContext(),isCurrent=()=>true,columnsForPlan=()=>context.columns){
 const data=[],countMetrics=['count','percent_parent','percent_total'];
 for(const s of context.entries){
  if(!isCurrent())return data;
  const plan=context.plans[s.id],space=plan?statSpace(plan):null,sourceScope=tableSourceScope(s);
  const cs=columnsForPlan(plan);
  const base={sample:s,space,sourceScope,analysisScope:context.branchId?'subset':sourceScope,analyzedCount:null,
   branchId:context.branchId,runId:context.runId,runGateId:context.runGateId,dataState:plan?.data_state};
  try{
   const subset=context.subsets?.[s.id];
   if(context.branchId&&!subset)throw new Error(context.subsetErrors?.[s.id]||'该样本的 UMAP 圈选输入缺失或已失效');
   if(!plan||!Array.isArray(plan.gates))throw new Error('缺少该样本的分析方案');
   const gates=new Set(['root',...plan.gates.map(g=>g.id)]);
   const missing=cs.map(c=>!gates.has(c.gate)?c.gate:(!gates.has(columnDenominator(c))?columnDenominator(c):null));
   const specs=cs.filter((c,index)=>!missing[index]&&!countMetrics.includes(c.metric)).map(c=>({gate:c.gate,channel:c.channel,denominator:columnDenominator(c),space}));
   const r=await call('summary',{sampleId:s.sourceId,plan,stats:specs,scan:true,...(subset?{subset}:{})});
   if(!isCurrent())return data;
   const counts=r.counts||[],statistics=r.statistics||[];
   const root=counts.find(g=>(g.id??g.gate)==='root'),analyzedCount=root?.error?null:tableEventCount(root?.count);
   if(analyzedCount===null)throw new Error(root?.error||'统计结果缺少分析输入事件数');
   const values=cs.map((c,index)=>{
    if(missing[index])return null;
    const row=countMetrics.includes(c.metric)?counts.find(g=>(g.id??g.gate)===c.gate):statistics.find(t=>t.gate===c.gate&&t.channel===c.channel&&t.denominator===columnDenominator(c));
    return !row?.error&&Number.isFinite(row?.[c.metric])?row[c.metric]:null;
   });
   const errors=[...new Set([...missing.filter(Boolean).map(g=>'本样本缺少群体 '+g),...[...counts,...statistics].flatMap(row=>row.error?[row.error]:[])])];
   data.push({...base,analyzedCount,values,error:errors.join('; ')});
  }catch(error){if(!isCurrent())return data;data.push({...base,values:cs.map(()=>null),error:error?.message||String(error)});}
  await yieldUI();
 }
 return data;
}
async function yieldUI(){if(globalThis.scheduler?.yield)await scheduler.yield();else await new Promise(resolve=>setTimeout(resolve,0));}

/* 统计绘图：跨分组的描述统计与组间检验。
 * 数值由 FacsStats 以纯函数提供；这里只负责取数、设计表、表格和导出。
 * 事件不是生物学重复：每个 entry 是一个独立样本，同源副本按来源去重。 */
const STATS_COUNT_METRICS=['count','percent_parent','percent_total'];
const STATS_METRIC_ORDER=['percent_parent','percent_total','count','median','mean','geometric_mean','q25','q75','std','cv','rcv'];
function statsIsCount(metric){return STATS_COUNT_METRICS.includes(metric);}
function statsSelectedMetrics(opts=state.ui.statsOptions){
 const list=Array.isArray(opts.metrics)?opts.metrics.filter(m=>Stats?.metrics?.[m]):[];
 return list.length?list:[Stats?.metrics?.[opts.metric]?opts.metric:'percent_parent'];
}
function statsNeedsChannel(metrics){return (metrics||[]).some(metric=>!statsIsCount(metric));}
function statsMetricLabel(metric){return Stats?.metrics?.[metric]?.label||metricNames[metric]||metric;}
function statsGateCatalog(groupId){
 const map=new Map([['root',{id:'root',label:'全部事件'}]]);
 const groups=groupId?(state.workspace?.groups||[]).filter(g=>g.id===groupId):(state.workspace?.groups||[]);
 for(const group of groups){
  let entries=[];try{entries=WS.entries(state,meta,group.id);}catch{continue;}
  for(const entry of entries){const plan=planForEntry(entry);for(const g of plan?.gates||[]){if(g.ui_internal)continue;if(!map.has(g.id))map.set(g.id,{id:g.id,label:g.label||g.id});}}
 }
 return [...map.values()];
}
function statsChannelCatalog(groupId){
 const map=new Map();
 const groups=groupId?(state.workspace?.groups||[]).filter(g=>g.id===groupId):(state.workspace?.groups||[]);
 for(const group of groups){
  let entries=[];try{entries=WS.entries(state,meta,group.id);}catch{continue;}
  for(const entry of entries)for(const c of entry.channels||[]){if(c?.pnn&&!map.has(c.pnn))map.set(c.pnn,{pnn:c.pnn,label:c.pns?c.pns+' ('+c.pnn+')':c.pnn});}
 }
 return [...map.values()];
}
function statsCacheKey(entry,plan,gate,channel,space){
 return [meta.report_id,entry.id,entry.sourceId,entry.event_count,entry.total_count,gate,channel||'',space,
  JSON.stringify([plan?.compensation,plan?.data_state,plan?.panel,plan?.transforms,plan?.gates])].join('|');
}
async function statsRows(seq){
 const opts=state.ui.statsOptions,gate=opts.gate||'root',channel=opts.channel||null;
 const metrics=statsSelectedMetrics(opts),intensity=statsNeedsChannel(metrics),rows=[];
 const active=WS.activeGroup(state);
 const groups=opts.scope==='sample'?(active?[active]:[]):(state.workspace?.groups||[]);
 for(const group of groups){
  let entries=[];try{entries=WS.entries(state,meta,group.id);}catch{continue;}
  for(const entry of entries){
   if(seq!==drawerSeq)return null;
   const plan=planForEntry(entry),space=plan?statSpace(plan):null;
   const design=state.ui.statsDesign[entry.id]||{};
   const condition=(design.condition||group.name||'').trim()||group.name||'未命名';
   const pair=design.pair||'',exclude=!!design.exclude;
   const sourceKey=entry.source?.sha256||entry.sha256||entry.sourceId||entry.id;
   const sampled=Number.isFinite(entry.event_count)&&Number.isFinite(entry.total_count)&&entry.event_count<entry.total_count;
   const scope=tableSourceScope(entry);
   const channelPresent=!channel||(entry.channels||[]).some(c=>c.pnn===channel);
   const gateMap=new Map((plan?.gates||[]).map(g=>[g.id,g]));
   const gateChain=[];let chainId=gate,seenChain=new Set();
   while(chainId&&chainId!=='root'&&!seenChain.has(chainId)){seenChain.add(chainId);const g=gateMap.get(chainId);if(!g)break;gateChain.push(g);chainId=g.parent||'root';}
   const gateSignature=gate==='root'?'root':gateChain.length?JSON.stringify(gateChain):null;
   let value=null,count=null,parentCount=null,error=null,values={};
   if(!plan)error='缺少分析方案';
   else{
    // Counts remain valid when only the selected intensity channel is absent.
    const requestedChannel=intensity&&channelPresent?channel:null;
    if(intensity&&!channelPresent)error='该样本缺少通道 '+(channel||'');
    const key=statsCacheKey(entry,plan,gate,requestedChannel,space);
    let result=statsCache.get(key);
    if(!result){
     try{
      const specs=requestedChannel?[{gate,channel,space,denominator:'root'}]:[];
      result=await call('summary',{sampleId:entry.sourceId,plan,stats:specs,scan:true});
      statsCache.set(key,result);
     }catch(e){result={error:e?.message||String(e)};}
    }
    if(result?.error)error=String(result.error);
    else{
     const counts=result.counts||[],statistics=result.statistics||[];
     const cr=counts.find(r=>(r.id??r.gate)===gate);
     const sr=statistics.find(t=>t.gate===gate&&t.channel===channel);
     if(cr?.error)error=cr.error;
     if(sr?.error&&!error)error=sr.error;
     if(!cr&&!error)error='该样本缺少群体 '+gate;
     if(cr){count=cr.count;parentCount=cr.parent_count;}
     for(const metric of STATS_METRIC_ORDER){
      const next=statsIsCount(metric)?cr?.[metric]:sr?.[metric];
      values[metric]=Number.isFinite(next)?next:null;
     }
     value=values[metrics[0]];
    }
   }
   rows.push({entryId:entry.id,sourceId:entry.sourceId,sha256:entry.source?.sha256||entry.sha256||'',sourceKey,
    sampleName:entry.name,groupName:group.name,condition,pair,groupLabel:design.group||'',exclude,value,values,count,parentCount,
    events:entry.event_count,totalEvents:entry.total_count,scope,sampled,space,gateSignature,error});
   await yieldUI();
  }
 }
 return rows;
}
function statsScopeLabel(scope){return scope==='all'?'全部内嵌':scope==='sampled'?'内嵌抽样':scope==='unknown'?'未知':'—';}
function statsMethodLabel(method){
 return method==='exact'?'精确':method==='asymptotic-tie-corrected'?'渐近（并列校正）':
  method==='asymptotic'?'渐近':method==='chi-square'?'卡方近似':method==='t'?'t 近似':method||'—';
}
function statsWarnings(models){
 const list=[...new Set(models.flatMap(model=>(model.warnings||[]).map(w=>
  models.length>1 && /没有有限值|样本数不足|配对不完整|未做检验/.test(w)?model.metricLabel+' · '+w:w)))];
 if(!list.length)return '';
 return '<ul class="stats-warnings" aria-label="统计提示">'+list.map(w=>'<li>'+html(w)+'</li>').join('')+'</ul>';
}
function statsSummaryTable(model){
 const label=model.scope==='sample'?'样本':'条件';
 const rows=model.conditions.map(c=>'<tr><th scope="row">'+html(c.name)+'</th><td class="tabular">'+c.n+'</td><td class="tabular">'+html(Stats.formatValue(c.stats.median,model.metric))+'</td><td class="tabular">'+html(Stats.formatValue(c.stats.mean,model.metric))+'</td><td class="tabular">'+html(c.stats.sd==null?'—':Stats.formatValue(c.stats.sd,model.metric))+'</td><td class="tabular">'+html(c.stats.iqr==null?'—':Stats.formatValue(c.stats.iqr,model.metric))+'</td><td class="tabular">'+html(Stats.formatValue(c.stats.min,model.metric))+' – '+html(Stats.formatValue(c.stats.max,model.metric))+'</td></tr>').join('');
 return '<div class="stats-table-wrap" tabindex="0" role="region" aria-label="'+label+'汇总表"><table class="stats-summary-table"><caption>按'+label+'汇总的描述统计</caption><thead><tr><th scope="col">'+label+'</th><th scope="col">n</th><th scope="col">Median</th><th scope="col">Mean</th><th scope="col">SD</th><th scope="col">IQR</th><th scope="col">范围</th></tr></thead><tbody>'+(rows||'<tr><td colspan="7">没有可汇总的数据；检查群体和通道是否存在于各分组方案。</td></tr>')+'</tbody></table></div>';
}
function statsTestsTable(model){
 if(model.scope==='sample')return '<p class="small muted">当前组样本视图不做组间检验。</p>';
 const all=model.omnibus?[model.omnibus,...model.tests]:model.tests;
 if(!all.length){
  const reason=(model.warnings||[]).find(w=>/样本数不足|至少需要|配对|不匹配/.test(w))||'样本数不足，当前只显示描述统计。';
  return '<p class="small muted">'+html(reason)+'</p>';
 }
 const rows=all.map(t=>{
  const comparison=t.kind==='omnibus'?'总体（'+(t.groups||[]).join(' / ')+'）':((t.group1||'')+' vs '+(t.group2||''));
  const p=Stats.formatP(t.p),adj=Number.isFinite(t.pAdj)?Stats.formatP(t.pAdj):'—';
  const effect=Number.isFinite(t.effect)?number(t.effect,4)+' '+(t.effectName||''):'—';
  const n=t.nPairs!=null?('配对 '+t.nPairs):(t.n1!=null&&t.n2!=null?t.n1+' / '+t.n2:'—');
  const pValue=Number.isFinite(t.pAdj)?t.pAdj:t.p;
  const mark=Number.isFinite(pValue)&&pValue<.05?' class="stats-significant"':'';
  return '<tr'+mark+'><th scope="row">'+html(comparison)+'</th><td>'+html(t.testLabel)+'</td><td class="tabular">'+(Number.isFinite(t.statistic)?number(t.statistic,4):'—')+'</td><td class="tabular">'+p+'</td><td class="tabular">'+adj+'</td><td class="tabular">'+html(effect)+'</td><td class="tabular">'+html(n)+'</td><td class="small muted">'+html([statsMethodLabel(t.method),t.note].filter(Boolean).join(' · '))+'</td></tr>';
 }).join('');
 return '<div class="stats-table-wrap" tabindex="0" role="region" aria-label="组间检验结果"><table class="stats-tests"><caption>组间检验结果</caption><thead><tr><th scope="col">比较</th><th scope="col">检验</th><th scope="col">统计量</th><th scope="col">p</th><th scope="col">p 校正</th><th scope="col">效应量</th><th scope="col">n</th><th scope="col">方法 / 说明</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
}
function statsSamplesTable(model,opts){
 const sampleScope=model.scope==='sample';
 const rows=model.rows.map(r=>{
  const disabled=r.conflict||r.deduped?' disabled':'';
  const check='<input type="checkbox" data-entry="'+html(r.entryId)+'" data-stats-field="exclude" aria-label="排除该样本" '+(r.exclude?'checked':'')+disabled+'>';
  if(sampleScope){
   return '<tr class="'+(r.exclude?'is-excluded':'')+'" data-entry="'+html(r.entryId)+'"><th scope="row">'+html(r.sampleName||r.entryId)+'</th><td><input class="stats-input" data-entry="'+html(r.entryId)+'" data-stats-field="group" value="'+html(r.groupLabel||'')+'" aria-label="分组" placeholder="可选"></td><td class="tabular">'+html(Stats.formatValue(r.value,opts.metric))+'</td><td class="tabular">'+html(number(r.events,0))+(r.sampled?' *':'')+'</td><td>'+html(statsScopeLabel(r.scope))+'</td><td>'+check+'</td><td class="small muted">'+html(r.note||r.error||'')+'</td></tr>';
  }
  return '<tr class="'+(r.exclude?'is-excluded':'')+'" data-entry="'+html(r.entryId)+'"><th scope="row">'+html(r.sampleName||r.entryId)+'</th><td>'+html(r.groupName||'')+'</td><td><input class="stats-input" data-entry="'+html(r.entryId)+'" data-stats-field="condition" value="'+html(r.condition)+'" aria-label="条件"></td><td><input class="stats-input" data-entry="'+html(r.entryId)+'" data-stats-field="pair" value="'+html(r.pair)+'" aria-label="配对键" placeholder="可选"></td><td class="tabular">'+html(Stats.formatValue(r.value,opts.metric))+'</td><td class="tabular">'+html(number(r.events,0))+(r.sampled?' *':'')+'</td><td>'+html(statsScopeLabel(r.scope))+'</td><td>'+check+'</td><td class="small muted">'+html(r.note||r.error||'')+'</td></tr>';
 }).join('');
 if(sampleScope){
  return '<div class="stats-table-wrap" tabindex="0" role="region" aria-label="当前组样本值"><table class="stats-samples"><caption>当前组样本值（填写相同分组名可把重复画在一起）</caption><thead><tr><th scope="col">样本</th><th scope="col">分组</th><th scope="col">值</th><th scope="col">事件</th><th scope="col">范围</th><th scope="col">排除</th><th scope="col">说明</th></tr></thead><tbody>'+(rows||'<tr><td colspan="7">没有样本。</td></tr>')+'</tbody></table></div>';
 }
 return '<div class="stats-table-wrap" tabindex="0" role="region" aria-label="逐样本统计"><table class="stats-samples"><caption>逐样本值与条件（条件、配对可编辑）</caption><thead><tr><th scope="col">样本</th><th scope="col">分组</th><th scope="col">条件</th><th scope="col">配对</th><th scope="col">值</th><th scope="col">事件</th><th scope="col">范围</th><th scope="col">排除</th><th scope="col">说明</th></tr></thead><tbody>'+(rows||'<tr><td colspan="9">没有样本。</td></tr>')+'</tbody></table></div>';
}
function statsSummaryTableMulti(models){
 const label=models[0]?.scope==='sample'?'样本/分组':'条件';
 const rows=models.flatMap(model=>model.conditions.map(c=>'<tr><th scope="row">'+html(c.name)+'</th><td>'+html(model.metricLabel)+'</td><td class="tabular">'+c.n+'</td><td class="tabular">'+html(Stats.formatValue(c.stats.median,model.metric))+'</td><td class="tabular">'+html(Stats.formatValue(c.stats.mean,model.metric))+'</td><td class="tabular">'+html(c.stats.sd==null?'—':Stats.formatValue(c.stats.sd,model.metric))+'</td><td class="tabular">'+html(c.stats.iqr==null?'—':Stats.formatValue(c.stats.iqr,model.metric))+'</td><td class="tabular">'+html(Stats.formatValue(c.stats.min,model.metric))+' – '+html(Stats.formatValue(c.stats.max,model.metric))+'</td></tr>')).join('');
 return '<div class="stats-table-wrap" tabindex="0" role="region" aria-label="'+label+'汇总表"><table class="stats-summary-table"><caption>按'+label+'与指标汇总</caption><thead><tr><th scope="col">'+label+'</th><th scope="col">指标</th><th scope="col">n</th><th scope="col">Median</th><th scope="col">Mean</th><th scope="col">SD</th><th scope="col">IQR</th><th scope="col">范围</th></tr></thead><tbody>'+(rows||'<tr><td colspan="8">没有可汇总的数据。</td></tr>')+'</tbody></table></div>';
}
function statsTestsTableMulti(models){
 if(models.every(model=>model.scope==='sample'))return '<p class="small muted">当前组样本视图不做组间检验。</p>';
 const all=[];
 for(const model of models){
  const tests=model.omnibus?[model.omnibus,...model.tests]:model.tests;
  for(const t of tests)all.push({...t,metric:model.metric,metricLabel:model.metricLabel});
 }
 if(!all.length){
  const reason=models.map(model=>(model.warnings||[]).find(w=>/样本数不足|至少需要|配对|不匹配/.test(w))).find(Boolean)||'样本数不足，当前只显示描述统计。';
  return '<p class="small muted">'+html(reason)+'</p>';
 }
 const rows=all.map(t=>{
  const comparison=t.kind==='omnibus'?'总体（'+(t.groups||[]).join(' / ')+'）':((t.group1||'')+' vs '+(t.group2||''));
  const p=Stats.formatP(t.p),adj=Number.isFinite(t.pAdj)?Stats.formatP(t.pAdj):'—';
  const effect=Number.isFinite(t.effect)?number(t.effect,4)+' '+(t.effectName||''):'—';
  const n=t.nPairs!=null?('配对 '+t.nPairs):(t.n1!=null&&t.n2!=null?t.n1+' / '+t.n2:'—');
  const pValue=Number.isFinite(t.pAdj)?t.pAdj:t.p;
  const mark=Number.isFinite(pValue)&&pValue<.05?' class="stats-significant"':'';
  return '<tr'+mark+'><th scope="row">'+html(t.metricLabel)+'</th><td>'+html(comparison)+'</td><td>'+html(t.testLabel)+'</td><td class="tabular">'+(Number.isFinite(t.statistic)?number(t.statistic,4):'—')+'</td><td class="tabular">'+p+'</td><td class="tabular">'+adj+'</td><td class="tabular">'+html(effect)+'</td><td class="tabular">'+html(n)+'</td><td class="small muted">'+html([statsMethodLabel(t.method),t.note].filter(Boolean).join(' · '))+'</td></tr>';
 }).join('');
 return '<div class="stats-table-wrap" tabindex="0" role="region" aria-label="组间检验结果"><table class="stats-tests"><caption>组间检验结果（按指标）</caption><thead><tr><th scope="col">指标</th><th scope="col">比较</th><th scope="col">检验</th><th scope="col">统计量</th><th scope="col">p</th><th scope="col">p 校正</th><th scope="col">效应量</th><th scope="col">n</th><th scope="col">方法 / 说明</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
}
function statsSamplesTableMulti(model,models,opts){
 const sampleScope=model.scope==='sample',metrics=models.map(m=>m.metric);
 const valueCells=r=>metrics.map(m=>'<td class="tabular">'+html(Stats.formatValue(r.values?.[m]??(m===opts.metric?r.value:null),m))+'</td>').join('');
 const rows=model.rows.map(r=>{
  const disabled=r.conflict||r.deduped?' disabled':'';
  const check='<input type="checkbox" data-entry="'+html(r.entryId)+'" data-stats-field="exclude" aria-label="排除该样本" '+(r.exclude?'checked':'')+disabled+'>';
  if(sampleScope){
   return '<tr class="'+(r.exclude?'is-excluded':'')+'" data-entry="'+html(r.entryId)+'"><th scope="row">'+html(r.sampleName||r.entryId)+'</th><td><input class="stats-input" data-entry="'+html(r.entryId)+'" data-stats-field="group" value="'+html(r.groupLabel||'')+'" aria-label="分组" placeholder="可选"></td>'+valueCells(r)+'<td class="tabular">'+html(number(r.events,0))+(r.sampled?' *':'')+'</td><td>'+html(statsScopeLabel(r.scope))+'</td><td>'+check+'</td><td class="small muted">'+html(r.note||r.error||'')+'</td></tr>';
  }
  return '<tr class="'+(r.exclude?'is-excluded':'')+'" data-entry="'+html(r.entryId)+'"><th scope="row">'+html(r.sampleName||r.entryId)+'</th><td>'+html(r.groupName||'')+'</td><td><input class="stats-input" data-entry="'+html(r.entryId)+'" data-stats-field="condition" value="'+html(r.condition)+'" aria-label="条件"></td><td><input class="stats-input" data-entry="'+html(r.entryId)+'" data-stats-field="pair" value="'+html(r.pair)+'" aria-label="配对键" placeholder="可选"></td>'+valueCells(r)+'<td class="tabular">'+html(number(r.events,0))+(r.sampled?' *':'')+'</td><td>'+html(statsScopeLabel(r.scope))+'</td><td>'+check+'</td><td class="small muted">'+html(r.note||r.error||'')+'</td></tr>';
 }).join('');
 const metricHeads=metrics.map(m=>'<th scope="col">'+html(statsMetricLabel(m))+'</th>').join('');
 if(sampleScope){
  return '<div class="stats-table-wrap" tabindex="0" role="region" aria-label="当前组样本值"><table class="stats-samples"><caption>当前组样本值（填写相同分组名可把重复画在一起）</caption><thead><tr><th scope="col">样本</th><th scope="col">分组</th>'+metricHeads+'<th scope="col">事件</th><th scope="col">范围</th><th scope="col">排除</th><th scope="col">说明</th></tr></thead><tbody>'+(rows||'<tr><td colspan="'+(7+metrics.length)+'">没有样本。</td></tr>')+'</tbody></table></div>';
 }
 return '<div class="stats-table-wrap" tabindex="0" role="region" aria-label="逐样本统计"><table class="stats-samples"><caption>逐样本值与条件（条件、配对可编辑）</caption><thead><tr><th scope="col">样本</th><th scope="col">分组</th><th scope="col">条件</th><th scope="col">配对</th>'+metricHeads+'<th scope="col">事件</th><th scope="col">范围</th><th scope="col">排除</th><th scope="col">说明</th></tr></thead><tbody>'+(rows||'<tr><td colspan="'+(9+metrics.length)+'">没有样本。</td></tr>')+'</tbody></table></div>';
}
function combineChartSvgs(svgs,width=620,height=340,gap=12){
 const parts=[];let y=0;
 for(const svg of svgs){const inner=String(svg||'').replace(/^<svg[^>]*>/,'').replace(/<\/svg>\s*$/,'');parts.push('<g transform="translate(0,'+y+')">'+inner+'</g>');y+=height+gap;}
 const total=Math.max(0,y-gap);
 return '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+total+'" viewBox="0 0 '+width+' '+total+'">'+parts.join('')+'</svg>';
}
function statsChartMarkup(models,opts){
 const n=Math.max(...models.map(m=>m.conditions.length),1);
 const overlay=opts.multiChart==='overlay'&&['bar','dot'].includes(opts.chart)&&models.length>1;
 const separate=models.length>1&&!overlay;
 const width=Math.max(separate?660:900,Math.min(3600,100+n*Math.max(70,overlay?models.length*22:0)));
 const height=separate?390:480;
 const flags={dark:dark(),width,height,chart:opts.chart,center:opts.center,error:opts.error};
 const figures=overlay?[Stats.multiSvg(models,flags)]:models.map(model=>Stats.svg(model,flags));
 const markup=figures.length===1?figures[0]:'<div class="stats-chart-grid">'+figures.map((svg,i)=>
  '<div class="stats-chart-card"><h4>'+html(models[i].metricLabel)+'</h4>'+svg+'</div>').join('')+'</div>';
 return {html:markup,svg:figures.length===1?figures[0]:combineChartSvgs(figures,width,height)};
}
function statsCategoryEditor(model,overlay){
 if(!model.conditions.length)return '';
 return '<details class="stats-category-editor"><summary>顺序与颜色 · '+model.conditions.length+' 项</summary>'+
  (overlay?'<p class="small muted">同图颜色表示指标，分图显示自定义的组别颜色。</p>':'')+
  '<div class="stats-categories">'+model.conditions.map((c,i)=>{
    const name=html(c.name);
    return '<div class="stats-category"><input type="color" aria-label="'+name+' 颜色" value="'+c.color+'" data-stat-color="'+i+'">'+
     '<span title="'+name+'">'+name+'</span>'+
     '<button type="button" aria-label="前移 '+name+'" data-stat-move="'+i+'" data-step="-1" '+(!i?'disabled':'')+'>↑</button>'+
     '<button type="button" aria-label="后移 '+name+'" data-stat-move="'+i+'" data-step="1" '+(i===model.conditions.length-1?'disabled':'')+'>↓</button></div>';
  }).join('')+'</div><button type="button" class="quiet-button" id="stats-reset-style">恢复默认顺序与颜色</button></details>';
}
function statsBatchControls(sampleScope,rows){
 const label=sampleScope?'分组':'条件';
 return '<div class="stats-batch-controls">'+
  '<label for="stats-bulk-text">批量设置'+label+'</label>'+
  '<input id="stats-bulk-text" type="text" autocomplete="off" placeholder="留空恢复默认">'+
  '<label for="stats-bulk-target" class="sr-only">应用范围</label><select id="stats-bulk-target">'+
  '<option value="selection">左侧已选（本表范围）</option>'+
  '<option value="all">本表全部 · '+rows.length+'</option></select>'+
  '<button type="button" id="stats-bulk-apply">应用'+label+'</button></div>'+
  '<p class="stats-note" id="stats-paste-hint">可从 Excel 复制'+(sampleScope?'一列分组名，选中首个分组单元格':'条件和配对键两列，选中首个条件单元格')+'后粘贴。按表格顺序写入，不含表头，空单元格会清除原值。</p>'+
  '<p class="stats-paste-result" id="stats-paste-result" role="status"></p>';
}
function statsTestControl(model){
 const labels=Stats.testLabels,choices=model.testChoices;
 const stale=model.incompatible?'<option value="'+html(model.test)+'" selected disabled>需重选 · '+html(labels[model.test]||model.test)+'</option>':'';
 const method=choices.length?labels[choices[0]]:'无适用方法';
 const options=stale+'<option value="auto" '+(model.test==='auto'?'selected':'')+'>自动 · '+html(method)+'</option>'+
  choices.map(id=>'<option value="'+id+'" '+(model.test===id?'selected':'')+'>'+html(labels[id])+'</option>').join('');
 return '<label '+(model.scope==='sample'?'hidden':'')+'>检验<select id="stats-test" '+(model.incompatible?'aria-invalid="true" aria-describedby="stats-test-warning"':'')+'>'+options+'</select></label>'+
  (model.incompatible?'<span class="stats-test-warning" id="stats-test-warning" role="alert">所选方法与当前设计不匹配。请重新选择检验，或调整配对与条件。</span>':'');
}
function statsPointNavigation(container,rows){
 const chart=container.querySelector('.stats-chart'),table=container.querySelector('.stats-samples');
 if(!chart||!table)return;
 const jump=index=>{
  const row=rows[index];if(!row)return;
  const target=[...table.querySelectorAll('tr[data-entry]')].find(t=>t.dataset.entry===row.entryId);
  if(!target)return;
  for(const tr of table.querySelectorAll('.stats-located'))tr.classList.remove('stats-located');
  target.classList.add('stats-located');
  target.tabIndex=-1;target.focus?.({preventScroll:true});target.scrollIntoView?.({block:'center',inline:'nearest'});
  message('已定位到 '+row.sampleName);
 };
 const selector=$('stats-locate');
 if(selector)selector.onchange=()=>{if(selector.value!=='')jump(+selector.value);selector.value='';};
 // The select above offers the same action for keyboard users without turning a
 // dense figure into hundreds of tab stops. Keep row names out of image exports.
 chart.onclick=e=>{const hit=e.target.closest?.('[data-stat-row]');if(hit)jump(+hit.dataset.statRow);};
 chart.onpointerover=e=>{
  const hit=e.target.closest?.('[data-stat-row]');
  if(hit&&rows[+hit.dataset.statRow])$('stats-point-label').textContent=rows[+hit.dataset.statRow].sampleName;
 };
 chart.onpointerleave=()=>{$('stats-point-label').textContent='点击图中数据点定位样本';};
}
function statsExportPage(container){
 // Snapshot the displayed results as plain read-only HTML: no event data,
 // handlers, application state or controls from the interactive workbench.
 const root=container.querySelector('.stats-view');
 if(!root||!statsView)return;
 const copy=root.cloneNode(true);
 for(const input of copy.querySelectorAll('table input')){
  const cell=document.createElement('span');
  cell.textContent=input.type==='checkbox'?(input.checked?'是':'否'):input.value||'—';
  input.replaceWith(cell);
 }
 for(const node of copy.querySelectorAll('.stats-sidebar,.stats-batch-controls,.stats-point-tools,.stats-paste-result,#stats-paste-hint'))node.remove();
 for(const node of copy.querySelectorAll('[tabindex]'))node.removeAttribute('tabindex');
 for(const node of copy.querySelectorAll('[data-entry]'))node.removeAttribute('data-entry');
 const style='body{font:14px/1.6 system-ui,sans-serif;padding:24px;max-width:1240px;margin:auto;color:#17313e}svg{max-width:100%;height:auto}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;white-space:nowrap;text-align:left;padding:5px}caption{text-align:left}section,.stats-chart-card,tr{break-inside:avoid}.stats-warnings{padding:10px 30px;background:#fff2d9}.stats-table-wrap{overflow:auto}@media print{body{font-size:10px;padding:0}.stats-table-wrap{overflow:visible}td,th{white-space:normal;padding:2px}}';
 const content='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>统计绘图结果</title><style>'+style+'</style></head>'+
  '<body><main><h1>统计绘图结果</h1>'+copy.outerHTML+'</main></body></html>';
 download(content,'text/html;charset=utf-8',safeFilename()+'_stats_report.html');
}
function statsMessage(text){return '<div class="stats-view stats-message"><p class="small muted" role="status">'+html(text)+'</p></div>';}
async function renderStats(seq,container){
 statsView=null;
 if(!Stats){container.innerHTML=statsMessage('统计模块未加载。');return;}
 if(!state.workspace?.entries?.length){container.innerHTML=statsMessage('先导入 FCS 并建立分组，再做统计绘图。');return;}
 const opts=state.ui.statsOptions;
 if(opts.scope!=='sample'&&opts.scope!=='condition')opts.scope='sample';
 opts.metrics=statsSelectedMetrics(opts);opts.metric=opts.metrics[0];
 const active=WS.activeGroup(state);
 if(opts.scope==='sample'){
  let activeEntries=[];try{activeEntries=active?WS.entries(state,meta,active.id):[];}catch{}
  if(!active||!activeEntries.length){container.innerHTML=statsMessage('当前分组没有样本；请切换到有样本的分组，或改用跨分组条件。');return;}
  if(!['bar','dot'].includes(opts.chart))opts.chart='bar';
 }
 const groupId=opts.scope==='sample'?active?.id:undefined;
 const gates=statsGateCatalog(groupId),channels=statsChannelCatalog(groupId);
 if(!gates.some(g=>g.id===opts.gate)){
  container.innerHTML='<div class="stats-view"><label>当前组缺少所选群体，请重新选择 <select id="stats-missing-gate"><option value="">选择群体</option>'+gates.map(g=>'<option value="'+html(g.id)+'">'+html(g.label)+'</option>').join('')+'</select></label></div>';
  $('stats-missing-gate').onchange=()=>{const id=$('stats-missing-gate').value;if(!id)return;opts.gate=id;persist();renderDrawer();};return;
 }
 if(!opts.metrics.length)opts.metrics=['percent_parent'];opts.metric=opts.metrics[0];
 if(statsNeedsChannel(opts.metrics)&&opts.channel&&!channels.some(c=>c.pnn===opts.channel)){
  container.innerHTML='<div class="stats-view"><label>当前组缺少所选通道，请重新选择 <select id="stats-missing-channel"><option value="">选择通道</option>'+channels.map(c=>'<option value="'+html(c.pnn)+'">'+html(c.label)+'</option>').join('')+'</select></label>'+
   '<button type="button" id="stats-only-count">仅查看事件数</button></div>';
  $('stats-missing-channel').onchange=()=>{const id=$('stats-missing-channel').value;if(!id)return;opts.channel=id;persist();renderDrawer();};
  $('stats-only-count').onclick=()=>{opts.metrics=['count'];opts.metric='count';opts.channel=null;persist();renderDrawer();};
  return;
 }
 if(statsNeedsChannel(opts.metrics)&&!opts.channel){
  const preferred=channels.find(c=>c.pnn===state.ui.x)||channels.find(c=>!/^(fsc|ssc|time)/i.test(c.pnn))||channels[0];
  opts.channel=preferred?.pnn||null;
 }
 if(statsNeedsChannel(opts.metrics)&&!opts.channel){container.innerHTML=statsMessage('该报告没有可用的强度通道，无法比较强度指标。');return;}
 container.innerHTML=statsMessage('正在计算各分组统计…');
 const rows=await statsRows(seq);
 if(seq!==drawerSeq||!rows)return;
 paintStats(container,rows,{gates,channels});
}
function paintStats(container,rows,catalogs){
 const opts=state.ui.statsOptions;
 const gate=catalogs.gates.find(g=>g.id===opts.gate)||{label:opts.gate};
 const channel=catalogs.channels.find(c=>c.pnn===opts.channel)||{label:opts.channel||''};
 const metrics=statsSelectedMetrics(opts);opts.metrics=metrics;opts.metric=metrics[0];
 const channelLabel=statsNeedsChannel(metrics)?(opts.channel?channel.label:null):null;
 const sampleScope=opts.scope==='sample';
 const scopeLabel=sampleScope?(WS.activeGroup(state)?.name||''):null;
 // Re-apply the editable design to freshly fetched rows: a condition/pair/
 // exclude change only re-models, it does not refetch every sample.
 const hydrated=rows.map(r=>{const d=state.ui.statsDesign[r.entryId]||{};return {...r,
  condition:(d.condition||r.groupName||'').trim()||r.groupName||'未命名',
  pair:d.pair||'',groupLabel:d.group||'',exclude:!!d.exclude};});
 const styleKey=sampleScope?'sample:'+WS.activeGroup(state)?.id:'condition';
 const categoryStyles=opts.styles?.[styleKey]||[];
 const models=metrics.map(metric=>{
  const metricRows=hydrated.map(r=>({...r,value:r.values?.[metric]??(metric===opts.metric?r.value:null)}));
  return Stats.model(metricRows,{...opts,metric,gateLabel:gate.label,channelLabel,scope:opts.scope,scopeLabel,categoryStyles});
 });
 const model=models[0],chart=statsChartMarkup(models,opts);
 statsView={rows:model.rows,model,models,figureSvg:chart.svg,catalogs,opts:{...opts,metrics}};
 const channelHidden=!statsNeedsChannel(metrics);
 const distributionChart=!sampleScope&&(opts.chart==='box'||opts.chart==='violin');
 const hideCenterError=sampleScope||distributionChart;
 const metricChecks=STATS_METRIC_ORDER.filter(m=>Stats.metrics?.[m]).map(m=>'<label class="stats-metric-check"><input type="checkbox" data-stats-metric="'+html(m)+'" '+(metrics.includes(m)?'checked':'')+'> '+html(statsMetricLabel(m))+'</label>').join('');
 const multiLayout=metrics.length>1&&!distributionChart?'<label>多指标<select id="stats-multi-chart"><option value="separate" '+(opts.multiChart!=='overlay'?'selected':'')+'>分图</option><option value="overlay" '+(opts.multiChart==='overlay'?'selected':'')+'>同图</option></select></label>':'';
 const gateOptions=catalogs.gates.map(g=>'<option value="'+html(g.id)+'" '+(g.id===opts.gate?'selected':'')+'>'+html(g.label)+'</option>').join('');
 const channelOptions=(catalogs.channels.map(c=>'<option value="'+html(c.pnn)+'" '+(c.pnn===opts.channel?'selected':'')+'>'+html(c.label)+'</option>').join(''))||'<option value="">—</option>';
 const styleOpen=container.querySelector('.stats-category-editor')?.open;
 const scroll=container.querySelector('.stats-categories')?.scrollTop||0;
 const previous=container.querySelector('.stats-samples-section .stats-table-wrap');
 const top=previous?.scrollTop||0,left=previous?.scrollLeft||0;
 container.innerHTML='<div class="stats-view"><div class="stats-workspace">'
  +'<section class="stats-figure-pane" aria-label="统计图">'
  +'<div class="stats-chart">'+chart.html+'</div>'
  +'<div class="stats-point-tools"><span id="stats-point-label">点击图中数据点定位样本</span><label class="sr-only" for="stats-locate">定位样本</label><select id="stats-locate"><option value="">定位样本…</option>'+rows.map((r,i)=>'<option value="'+i+'">'+html(r.sampleName)+'</option>').join('')+'</select></div>'
  +statsWarnings(models)
  +'<p class="stats-note">'+(sampleScope?'当前组样本视图：填写相同分组名可把重复画在一起；未填分组的样本各自成柱；不做组间检验。':'条件默认取分组名；同源副本自动去重；n&lt;3 不做检验；p 值为探索性。')+'事件不是生物学重复。当前使用内嵌事件'+(model.sampled?'（含抽样样本，标 *）':'')+'。</p>'
  +'</section>'
  +'<aside class="stats-sidebar" aria-label="统计参数"><h3>参数</h3>'
  +'<div class="stats-toolbar" role="group" aria-label="统计绘图选项">'
  +'<label>范围<select id="stats-scope"><option value="sample" '+(sampleScope?'selected':'')+'>当前组样本</option><option value="condition" '+(!sampleScope?'selected':'')+'>跨分组条件</option></select></label>'
  +'<label>群体<select id="stats-gate">'+gateOptions+'</select></label>'
  +'<fieldset class="stats-metrics"><legend>指标（可多选）</legend><div class="stats-metric-list">'+metricChecks+'</div></fieldset>'
  +'<label '+(channelHidden?'hidden':'')+'>通道<select id="stats-channel">'+channelOptions+'</select></label>'
  +multiLayout
  +'<label>图型<select id="stats-chart"><option value="bar" '+(opts.chart==='bar'||!['dot','box','violin'].includes(opts.chart)?'selected':'')+'>柱+点</option><option value="dot" '+(opts.chart==='dot'?'selected':'')+'>点图</option>'+(sampleScope?'':'<option value="box" '+(opts.chart==='box'?'selected':'')+'>箱线图</option><option value="violin" '+(opts.chart==='violin'?'selected':'')+'>小提琴图</option>')+'</select></label>'
  +'<label '+(hideCenterError?'hidden':'')+'>中心<select id="stats-center"><option value="median" '+(opts.center!=='mean'?'selected':'')+'>中位数</option><option value="mean" '+(opts.center==='mean'?'selected':'')+'>均值</option></select></label>'
  +'<label '+(hideCenterError?'hidden':'')+'>误差<select id="stats-error"><option value="iqr" '+(opts.error!=='sd'&&opts.error!=='sem'?'selected':'')+'>IQR</option><option value="sd" '+(opts.error==='sd'?'selected':'')+'>SD</option><option value="sem" '+(opts.error==='sem'?'selected':'')+'>SEM</option></select></label>'
  +'<label class="stats-check" '+(sampleScope?'hidden':'')+'><input id="stats-paired" type="checkbox" '+(opts.paired?'checked':'')+'> 配对</label>'
  +'<label class="stats-check" '+(!model.paired||model.conditions.length!==2?'hidden':'')+'><input id="stats-pair-lines" type="checkbox" '+(model.pairLines?'checked':'')+'> 配对连线</label>'
  +statsTestControl(model)
  +statsCategoryEditor(model,metrics.length>1&&opts.multiChart==='overlay'&&!distributionChart)
  +'<div class="stats-actions">'
  +'<button id="stats-recalc" type="button">重新计算</button>'
  +'<button id="stats-values-csv" type="button">数据 CSV</button>'
  +'<button id="stats-tests-csv" type="button" '+(sampleScope||model.incompatible?'disabled':'')+'>检验 CSV</button>'
  +'<button id="stats-svg" type="button">图 SVG</button>'
  +'<button id="stats-png" type="button">图 PNG</button>'
  +'<button id="stats-export-page" type="button">导出整页结果 HTML</button>'
  +'</div>'
  +'</div>'
  +'</aside>'
  +'<div class="stats-results">'
  +(sampleScope
   ?''
   :'<section class="stats-section" aria-label="条件汇总"><h3>条件汇总</h3>'+(metrics.length>1?statsSummaryTableMulti(models):statsSummaryTable(model))+'</section><section class="stats-section" aria-label="组间检验"><h3>组间检验</h3>'+(metrics.length>1?statsTestsTableMulti(models):statsTestsTable(model))+'</section>')
  +'</div>'
  +'</div>'
  +'<section class="stats-section stats-samples-section" aria-label="逐样本统计"><h3>'+(sampleScope?'样本值':'逐样本')+'</h3>'+statsBatchControls(sampleScope,rows)+(metrics.length>1?statsSamplesTableMulti(model,models,opts):statsSamplesTable(model,opts))+'</section>'
  +'</div>';
 statsPointNavigation(container,rows);
 const wrap=container.querySelector('.stats-samples-section .stats-table-wrap');
 if(wrap){wrap.scrollTop=top;wrap.scrollLeft=left;}
 const editor=container.querySelector('.stats-category-editor');
 if(editor&&styleOpen){editor.open=true;const list=editor.querySelector('.stats-categories');if(list)list.scrollTop=scroll;}
 $('stats-export-page').onclick=()=>statsExportPage(container);
 $('stats-pair-lines').onchange=()=>{opts.pairLines=$('stats-pair-lines').checked;persist();paintStats(container,rows,catalogs);};
 $('stats-scope').onchange=()=>{const scope=$('stats-scope').value;state.ui.statsOptions.scope=scope;if(scope==='sample'&&!['bar','dot'].includes(state.ui.statsOptions.chart))state.ui.statsOptions.chart='bar';persist();renderDrawer();};
 $('stats-gate').onchange=()=>{state.ui.statsOptions.gate=$('stats-gate').value;persist();renderDrawer();};
 $('stats-channel').onchange=()=>{state.ui.statsOptions.channel=$('stats-channel').value||null;persist();renderDrawer();};
 if($('stats-multi-chart'))$('stats-multi-chart').onchange=()=>{state.ui.statsOptions.multiChart=$('stats-multi-chart').value;persist();renderDrawer();};
 $('stats-chart').onchange=()=>{state.ui.statsOptions.chart=$('stats-chart').value;persist();renderDrawer();};
 $('stats-center').onchange=()=>{state.ui.statsOptions.center=$('stats-center').value;persist();renderDrawer();};
 $('stats-error').onchange=()=>{state.ui.statsOptions.error=$('stats-error').value;persist();renderDrawer();};
 $('stats-paired').onchange=()=>{state.ui.statsOptions.paired=$('stats-paired').checked;persist();renderDrawer();};
 $('stats-test').onchange=()=>{state.ui.statsOptions.test=$('stats-test').value;persist();renderDrawer();};
 $('stats-recalc').onclick=()=>{statsCache.clear();renderDrawer();};
 $('stats-values-csv').onclick=exportStatsValuesCsv;
 $('stats-tests-csv').onclick=exportStatsTestsCsv;
 $('stats-svg').onclick=()=>exportStatsFigure('svg').catch(e=>message(e.message,true));
 $('stats-png').onclick=()=>exportStatsFigure('png').catch(e=>message(e.message,true));
 function editStyles(styles,focusIndex=null){
  const before=snapshot(),next={...(opts.styles||{})};
  if(styles)next[styleKey]=styles;else delete next[styleKey];
  opts.styles=next;pushUndo(before,'修改统计顺序与颜色');persist();
  paintStats(container,rows,catalogs);
  if(focusIndex!==null)container.querySelector('[data-stat-color="'+focusIndex+'"]')?.focus();
 }
 const styles=()=>model.conditions.map(c=>({key:c.key,color:c.color}));
 const reset=$('stats-reset-style');
 if(reset)reset.onclick=()=>editStyles(null);
 for(const input of container.querySelectorAll('[data-stat-color]'))input.onchange=()=>{
  const next=styles(),index=+input.dataset.statColor;
  next[index].color=input.value;editStyles(next,index);
 };
 for(const button of container.querySelectorAll('[data-stat-move]'))button.onclick=()=>{
  const next=styles(),index=+button.dataset.statMove,target=index+Number(button.dataset.step);
  if(target<0||target>=next.length)return;
  [next[target],next[index]]=[next[index],next[target]];editStyles(next,target);
 };
 function updateDesign(changes,title,focus){
  if(!changes.length)return;
  const before=snapshot();
  for(const {row,field,value} of changes){
   const next={...(state.ui.statsDesign[row.entryId]||{})};
   if(!value||(field==='condition'&&value===row.groupName))delete next[field];else next[field]=value;
   if(Object.keys(next).length)state.ui.statsDesign[row.entryId]=next;else delete state.ui.statsDesign[row.entryId];
  }
  pushUndo(before,title);persist();paintStats(container,rows,catalogs);
  $('stats-paste-result').textContent=title;
  if(focus){
   const again=[...container.querySelectorAll('[data-stats-field]')].find(x=>x.dataset.entry===focus.row.entryId&&x.dataset.statsField===focus.field);
   again?.focus?.({preventScroll:true});
  }
 }
 $('stats-bulk-apply').onclick=()=>{
  const value=$('stats-bulk-text').value.trim(),field=sampleScope?'group':'condition';
  const selectedIds=new Set(selectedSampleIds());
  const chosen=$('stats-bulk-target').value==='all'?rows:rows.filter(r=>selectedIds.has(r.entryId));
  if(!chosen.length){$('stats-paste-result').textContent='请先在左侧选择本表中的样本。';return;}
  updateDesign(chosen.map(row=>({row,field,value})),'已更新 '+chosen.length+' 行'+(sampleScope?'分组':'条件'));
 };
 const table=container.querySelector('.stats-samples');
 table.onpaste=event=>{
  const input=event.target.closest?.('[data-stats-field]'),text=event.clipboardData?.getData('text/plain');
  if(!input||!text||!/[\r\n\t]/.test(text))return;
  event.preventDefault();
  const fields=sampleScope?['group']:['condition','pair'];
  const x=fields.indexOf(input.dataset.statsField),y=rows.findIndex(r=>r.entryId===input.dataset.entry);
  const result=$('stats-paste-result');if(x<0||y<0)return;
  const lines=text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(v=>v.split('\t'));
  if(y+lines.length>rows.length||lines.some(cells=>cells.length!==lines[0].length||cells.length+x>fields.length)){
   result.textContent='未粘贴。请检查行数、列数和起始单元格，整块数据需落在可编辑区域。';return;
  }
  const changes=lines.flatMap((cells,i)=>cells.map((cell,j)=>({row:rows[y+i],field:fields[x+j],value:cell.trim()})));
  updateDesign(changes,'已粘贴 '+lines.length+' 行 × '+lines[0].length+' 列',changes[0]);
 };
 container.onchange=event=>{
  const metricBox=event.target.closest?.('[data-stats-metric]');
  if(metricBox){
   const selected=[...container.querySelectorAll('[data-stats-metric]')].filter(box=>box.checked).map(box=>box.dataset.statsMetric);
   if(!selected.length){metricBox.checked=true;message('至少保留一个指标',true);return;}
   state.ui.statsOptions.metrics=selected;state.ui.statsOptions.metric=selected[0];persist();renderDrawer();return;
  }
  const input=event.target.closest?.('[data-stats-field]');if(!input)return;
  const entryId=input.dataset.entry,field=input.dataset.statsField,row=rows.find(r=>r.entryId===entryId);if(!row)return;
  if(!['condition','pair','group','exclude'].includes(field))return;
  const change={row,field,value:field==='exclude'?input.checked:input.value.trim()};
  updateDesign([change],'修改统计条件',change);
 };
}
function exportStatsValuesCsv(){
 if(!statsView){message('统计绘图尚未计算',true);return;}
 const opts=statsView.opts,metrics=statsSelectedMetrics(opts);
 const header=['condition','pair','exclude','deduped','conflict','sample','group','entry_id','source_id','sha256','gate','channel',...metrics.map(m=>'value_'+m),'count','parent_count','events','total_events','scope','space','error','note','sample_group'];
 const rows=statsView.rows.map(r=>[r.condition,r.pair,r.exclude,r.deduped,r.conflict,r.sampleName,r.groupName,r.entryId,r.sourceId,r.sha256,opts.gate,opts.channel,...metrics.map(m=>r.values?.[m]??(m===opts.metric?r.value:null)),r.count,r.parentCount,r.events,r.totalEvents,r.scope,r.space,r.error,r.note,r.groupLabel]);
 const text=[header,...rows].map(row=>row.map(value=>csvValue(value,',')).join(',')).join('\r\n');
 download('\ufeff'+text,'text/csv;charset=utf-8',safeFilename()+'_stats_values.csv');
}
function exportStatsTestsCsv(){
 if(!statsView){message('统计绘图尚未计算',true);return;}
 const tests=[];
 for(const model of statsView.models||[statsView.model]){
  const rows=model.omnibus?[model.omnibus,...model.tests]:model.tests;
  for(const t of rows)tests.push({...t,metric:model.metric});
 }
 const header=['metric','kind','group1','group2','groups','test','statistic','statistic_name','df','p','p_adj','effect','effect_name','n1','n2','n_pairs','method','note'];
 const rows=(tests||[]).map(t=>[t.metric,t.kind,t.group1,t.group2,(t.groups||[]).join(' / '),t.test,t.statistic,t.statisticName,t.df,t.p,t.pAdj,t.effect,t.effectName,t.n1,t.n2,t.nPairs,t.method,t.note]);
 const text=[header,...rows].map(row=>row.map(value=>csvValue(value,',')).join(',')).join('\r\n');
 download('\ufeff'+text,'text/csv;charset=utf-8',safeFilename()+'_stats_tests.csv');
}
async function exportStatsFigure(kind){
 if(!statsView){message('统计绘图尚未计算',true);return;}
 const svg=statsView.figureSvg||Stats.svg(statsView.model,{dark:dark(),width:760,height:380});
 if(kind==='svg'){download(svg,'image/svg+xml',safeFilename()+'_stats.svg');return;}
 const image=new Image(),url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
 try{
  await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('图像生成失败'));image.src=url;});
  const box=svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/),w=box?Number(box[1]):760,h=box?Number(box[2]):380;
  const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*2));c.height=Math.max(1,Math.round(h*2));c.getContext('2d').drawImage(image,0,0,c.width,c.height);
  const blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));
  if(!blob)throw new Error('无法编码 PNG');
  download(blob,'image/png',safeFilename()+'_stats.png');
 }finally{URL.revokeObjectURL(url);}
}
function setTab(tab){state.ui.drawer=tab;if(tab!=='strategy')closeBoardFocus();for(const b of document.querySelectorAll('[data-tab]')){const selected=b.dataset.tab===tab;b.setAttribute('aria-selected',String(selected));b.tabIndex=selected?0:-1;if(selected)b.scrollIntoView?.({block:'nearest',inline:'nearest'});}$('drawer-content').setAttribute('aria-labelledby','tab-'+tab);syncHistoryButtons();persist();renderDrawer();}
async function renderDrawer(){const seq=++drawerSeq,tab=state.ui.drawer||'strategy',container=$('drawer-content'),analysis=document.querySelector('.analysis-pane');analysis?.classList.toggle('is-layout-view',tab==='layout');analysis?.classList.toggle('is-data-view',tab==='merged'||tab==='stats');for(const b of document.querySelectorAll('[data-tab]')){b.setAttribute('aria-selected',String(b.dataset.tab===tab));b.tabIndex=b.dataset.tab===tab?0:-1;}container.setAttribute('aria-labelledby','tab-'+tab);setTaskAppearance(tab);if(tab!=='strategy')disposeFullGateTree();if(tab==='layout'){if(!layoutController)return;layoutController.mount(container);setupLayoutRails(container);return;}layoutController?.unmount();if(tab==='merged'){if(!container.querySelector('.merge-analysis'))container.replaceChildren();mergeController?.mount(container);return;}mergeController?.unmount();if(tab==='stats'){await renderStats(seq,container);return;}if(drag||state.ui.noSample||(!reply&&!activeUmapView&&!state.ui.sampleId))return;for(const b of document.querySelectorAll('[data-tab]'))b.setAttribute('aria-selected',String(b.dataset.tab===tab));if(tab==='strategy'){if(!state.ui.foldTree)await renderFullGateTree(seq);return;}if(tab==='table'){container.innerHTML='<p class="small muted">正在计算各样本统计…</p>';const context=tableContext(),rows=await tableData(context,()=>seq===drawerSeq);if(seq!==drawerSeq)return;const cs=context.columns;container.innerHTML=`<div class="drawer-actions"><button id="table-add">添加统计列</button><button id="table-csv">下载 CSV</button><button id="table-copy" type="button" command="--copy-tsv" commandfor="drawer-content">复制为 Excel / Prism 表格</button><span>${html(context.space)} 强度空间</span></div><div class="table-wrap" tabindex="0" role="region" aria-label="样本统计表"><table><caption class="sr-only">样本统计表</caption><thead><tr><th scope="col">样本</th>${cs.map((c,i)=>`<th scope="col">${html(columnTitle(c))}<button data-remove-column="${i}" aria-label="删除 ${html(columnTitle(c))} 列">×</button></th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr title="${html(r.error)}"><th scope="row">${html(r.sample.name)}${r.sample.event_count<r.sample.total_count?' *':''}</th>${r.values.map(v=>`<td>${number(v,4)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="table-note">* 表示抽样估计。空值是未定义或计算失败，不代表 0；详细原因在导出的 error 列。强度统计不使用 Logicle 等显示变换值。事件不是生物学重复。</p>`;$('table-add').onclick=openColumn;$('table-csv').onclick=()=>exportTable('csv');if(!('CommandEvent' in window))$('table-copy').onclick=()=>exportTable('copy');container.querySelectorAll('[data-remove-column]').forEach(b=>b.onclick=()=>{if(!state.ui.tableColumns.length)state.ui.tableColumns=defaultColumns();state.ui.tableColumns.splice(Number(b.dataset.removeColumn),1);persist();renderDrawer();});return;}
if(tab==='batch'){await renderBatch(seq,container);return;}}
async function exportBatchGrid(holder, scopeLabel){
 const tiles=[...holder.children];
 if(!tiles.length)throw new Error('当前批量检查没有图可导出');
 const captions=tiles.map(tile=>[
  tile.dataset.sampleName,
  tile.querySelector('.batch-population-count').textContent,
  ...[...tile.querySelectorAll('.batch-gate-counts li')].map(item=>[...item.children].map(part=>part.textContent).filter(Boolean).join(' · '))
 ].filter(Boolean));
 const cols=Math.min(tiles.length, tiles.filter(tile=>tile.offsetTop===tiles[0].offsetTop).length||1);
 const rows=Math.ceil(tiles.length/cols), cellWidth=420, plotHeight=300, gap=18, lineHeight=23, header=54;
 const rowHeights=Array.from({length:rows},(_,r)=>plotHeight+32+lineHeight*Math.max(...captions.slice(r*cols,(r+1)*cols).map(lines=>lines.length)));
 const width=cols*(cellWidth+gap)+gap, height=header+gap+rowHeights.reduce((sum,value)=>sum+value+gap,0);
 const scale=Math.min(1,8192/Math.max(width,height),Math.sqrt(20_000_000/(width*height)));
 const output=document.createElement('canvas');output.width=Math.floor(width*scale);output.height=Math.floor(height*scale);
 const ctx=output.getContext('2d');ctx.scale(scale,scale);
 const isDark=dark();ctx.fillStyle=isDark?'#10151b':'#fff';ctx.fillRect(0,0,width,height);
 ctx.fillStyle=isDark?'#edf2f7':'#15202b';ctx.font='bold 22px system-ui';ctx.textBaseline='top';ctx.fillText(scopeLabel,gap,gap,width-2*gap);
 let top=header;
 for(let row=0;row<rows;row++){
  for(let col=0;col<cols;col++){
   const index=row*cols+col,tile=tiles[index];if(!tile)break;
   const x=gap+col*(cellWidth+gap),source=tile.querySelector('canvas');
   ctx.strokeStyle=isDark?'#536171':'#ccd5dd';ctx.strokeRect(x,top,cellWidth,rowHeights[row]);
   if(tile.dataset.plotReady==='true'){
    const ratio=Math.min((cellWidth-16)/source.width,plotHeight/source.height);
    const w=source.width*ratio,h=source.height*ratio;
    ctx.drawImage(source,x+(cellWidth-w)/2,top+8+(plotHeight-h)/2,w,h);
   }
   captions[index].forEach((caption,line)=>{ctx.font=line?'15px system-ui':'bold 17px system-ui';ctx.fillText(caption,x+12,top+plotHeight+16+line*lineHeight,cellWidth-24);});
  }
  top+=rowHeights[row]+gap;
 }
 const blob=await new Promise(resolve=>output.toBlob(resolve,'image/png'));
 if(!blob)throw new Error('无法生成批量检查 PNG');
 download(blob,'image/png','批量检查-'+scopeLabel.replace(/[\\/:*?"<>|]/g,'_')+'.png');
}
async function renderBatch(seq,container){
 const cfg=clone(capturePlot()),plan=clone(analysisPlan()),branch=activeBranch(),groupId=WS.activeGroup(state).id,run=cfg.kind==='umap'?(state.embeddings||[]).find(r=>r.id===cfg.runId):null;
 const groupName=WS.activeGroup(state).name,gateLabel=cfg.kind==='umap'?(run?.name||'降维运行'):(cfg.gate&&cfg.gate!=='root'?cfg.gate:'全部事件'),scopeLabel=[groupName,gateLabel].filter(Boolean).join(' · ');
 container.innerHTML='<div class="batch-scope-row"><span class="batch-scope"></span> <button type="button" class="batch-export-png" disabled>导出整组 PNG</button></div><div class="batch-grid"></div>';container.querySelector('.batch-scope').textContent=scopeLabel;const holder=container.querySelector('.batch-grid'),exportButton=container.querySelector('.batch-export-png');
 let batchDrag=null;
 const actions=container.querySelector('.batch-scope-row'),summary=document.createElement('span'),filter=document.createElement('button'),retry=document.createElement('button');
 summary.className='batch-summary';summary.setAttribute('role','status');filter.type=retry.type='button';
 filter.textContent='只看异常';filter.setAttribute('aria-pressed','false');retry.textContent='重试失败项';retry.hidden=filter.hidden=true;
 actions.append(summary,filter,retry);const jobs=[],entries=groupSamples();
 const update=()=>{
   const cards=[...holder.children],n=s=>cards.filter(c=>c.dataset.result===s).length,ok=n('ok'),failed=n('failed'),skip=n('skip');
   summary.textContent='成功 '+ok+' / '+entries.length+' · 未计算 '+skip+' · 失败 '+failed;
   const done=ok+failed+skip===entries.length;
   retry.hidden=!done||!failed;filter.hidden=!done||!(failed+skip);exportButton.disabled=!done||!ok;
   if(!failed&&!skip){holder.classList.remove('show-errors');filter.setAttribute('aria-pressed','false');filter.textContent='只看异常';}
 };
 filter.onclick=()=>{const show=filter.getAttribute('aria-pressed')!=='true';holder.classList.toggle('show-errors',show);filter.setAttribute('aria-pressed',String(show));filter.textContent=show?'查看全部':'只看异常';};
 retry.onclick=async()=>{const failed=jobs.filter(job=>job.button.dataset.result==='failed');retry.disabled=true;
   for(const j of failed){if(seq!==drawerSeq)break;await j.paint();}retry.disabled=false;};
 const settleOrder=(id,beforeId)=>{for(const tile of Array.from(holder.children))tile.classList.remove('drop-before','drop-after','is-dragging');const tile=[...holder.children].find(n=>n.dataset.entry===id);if(!tile)return;holder.insertBefore(tile,beforeId?[...holder.children].find(n=>n.dataset.entry===beforeId)||null:null);};
 const moveTile=(id,beforeId)=>{if(beforeId===id)return false;if(!moveEntryBefore(id,beforeId))return false;settleOrder(id,beforeId);return true;};
 for(const entry of entries){
  if(seq!==drawerSeq)return;const button=document.createElement('button');button.type='button';button.className='strategy-tile';button.innerHTML='<span class="tile-plot"><canvas aria-hidden="true"></canvas></span><span class="tile-caption"><strong></strong></span>';
  const sampleName=entry.name.replace(/\.fcs$/i,'');button.dataset.sampleName=sampleName;button.querySelector('strong').innerHTML=entryNameMarkup(sampleName);button.title=sampleName+' — '+scopeLabel;
  const caption=document.createElement('span');caption.className='batch-population-count';button.querySelector('.tile-caption').append(caption);holder.append(button);
  button.dataset.entry=entry.id;button.draggable=true;button.setAttribute('aria-roledescription','可拖动排序，Alt+左右方向键调整顺序');
  const tileHalf=event=>{const box=button.getBoundingClientRect();return event.clientX>=box.left+box.width/2;};
  button.addEventListener('dragstart',event=>{batchDrag=entry.id;button.classList.add('is-dragging');if(event.dataTransfer){event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-facs-batch',entry.id);}});
  button.addEventListener('dragend',()=>{batchDrag=null;button.classList.remove('is-dragging');for(const tile of [...holder.children])tile.classList.remove('drop-before','drop-after');});
  button.addEventListener('dragover',event=>{if(!batchDrag||batchDrag===entry.id)return;event.preventDefault();button.classList.toggle('drop-after',tileHalf(event));button.classList.toggle('drop-before',!tileHalf(event));});
  button.addEventListener('dragleave',()=>button.classList.remove('drop-before','drop-after'));
  button.addEventListener('drop',event=>{if(!batchDrag||batchDrag===entry.id)return;event.preventDefault();const after=tileHalf(event),moved=batchDrag,beforeId=after?(button.nextElementSibling?.dataset.entry??null):entry.id;batchDrag=null;moveTile(moved,beforeId);});
  button.addEventListener('keydown',event=>{if(!event.altKey||!['ArrowLeft','ArrowRight'].includes(event.key))return;const tiles=[...holder.children],index=tiles.indexOf(button),beforeId=event.key==='ArrowLeft'?(tiles[index-1]?.dataset.entry??undefined):(tiles[index+2]?.dataset.entry??null);if(beforeId===undefined)return;event.preventDefault();if(moveTile(entry.id,beforeId))button.focus();});
  const c=button.querySelector('canvas'),w=Math.max(200,button.clientWidth-2),h=Math.max(190,Math.min(260,w-2));c.style.height=h+'px';
  const paint=async()=>{
   button.disabled=false;button.dataset.result='loading';caption.textContent='';update();
   try{
   let next={...cfg,entryId:entry.id,sourceId:entry.sourceId,groupId};
   if(run){const members=globalThis.FacsGroupUmap.entriesOf(run);if(!members.some(m=>m.entryId===entry.id&&m.sourceId===entry.sourceId)){caption.textContent='本次未计算';button.disabled=true;button.dataset.result='skip';return;}
    next=globalThis.FacsUmapView.createConfig(run,{...cfg,entryId:entry.id,sourceId:entry.sourceId,groupId});
    const rendered=await umapController.render(c,next,{width:w,height:h,dpr:devicePixelRatio||1,compact:true,preview:true,title:'',subtitle:'',isCurrent:()=>seq===drawerSeq});if(seq!==drawerSeq)return;
    const rows=globalThis.FacsGroupUmap.isGroupRun(run)?rendered?.evaluation?.countsBySource?.[entry.sourceId]||[]:rendered?.evaluation?.counts||[];batchPopulationCaption(button,caption,next,rows,undefined,state.embeddingGates?.[run.id]);
   }else{
    const entryPlan=planForEntry(entry),payload=branch?subsetPayload(branch,entry):{},data=await call('view',{sampleId:entry.sourceId,plan:entryPlan,...payload,parent:cfg.gate,x:cfg.x,y:cfg.type==='histogram'?cfg.x:cfg.y,scan:true});if(seq!==drawerSeq)return;
    resizeCanvas(c,w,h);const opts=ordinaryPlotOptions(entry,entryPlan,cfg,data,{width:w,height:h,title:'',subtitle:'',compact:true,preview:true,highlight:null}),map=Plot.draw(c.getContext('2d'),w,h,opts);
    contextualGates(c.getContext('2d'),map,cfg,entry,entryPlan,data,{labels:true,labelFont:11});batchPopulationCaption(button,caption,next,data.counts,entryPlan);
   }
   button.dataset.plotReady='true';button.dataset.result='ok';button.title=sampleName+' — '+scopeLabel;
   button.onclick=()=>{if(seq!==drawerSeq)return;loadPanel(next,boardController?.activePanel());};
  }catch(error){caption.textContent='不可用 · '+error.message;button.title=error.message;button.disabled=true;button.dataset.result='failed';}
   finally{update();}
  };jobs.push({button,paint});await paint();
  await yieldUI();
 }
 if(seq!==drawerSeq)return;
 exportButton.disabled=!holder.querySelector('[data-plot-ready="true"]');
 exportButton.onclick=async()=>{
  exportButton.disabled=true;
  const filtered=holder.classList.contains('show-errors');holder.classList.remove('show-errors');
  try{await exportBatchGrid(holder,scopeLabel+' · '+summary.textContent);}catch(error){message(error.message,true);}
  finally{if(filtered)holder.classList.add('show-errors');if(seq===drawerSeq)exportButton.disabled=false;}
 };
}
// A quadrant group is visible in the tree only when it is actually used: the
// active population, or a sector that already has child gates. Unused sectors
// stay available in the population list and the plot, but do not add four
// leaf cards to the next tree level.
function treeQuadrantVisible(id,gates=analysisPlan().gates){
 const all=gates.filter(g=>!g.ui_internal),g=all.find(value=>value.id===id);
 if(!g||g.type!=='quadrant'||g.ui_group?.type!=='quadrant')return true;
 if(id===state.ui.parent)return true;
 const group=g.ui_group.id,members=all.filter(value=>value.ui_group?.type==='quadrant'&&value.ui_group.id===group);
 if(!members.some(member=>all.some(value=>(value.parent||'root')===member.id)))return false;
 return all.some(value=>(value.parent||'root')===id);
}
function treeGateVisible(g,gates=analysisPlan().gates){return !g.ui_internal&&treeQuadrantVisible(g.id,gates);}
function hiddenDescendants(id){const gates=analysisPlan().gates,pending=[id],seen=new Set();while(pending.length){const parent=pending.pop();for(const g of logicalGates().filter(g=>g.parent===parent&&treeQuadrantVisible(g.id,gates)))if(!seen.has(g.id)){seen.add(g.id);pending.push(g.id);}}return seen.size;}
function gateTreeLayout(gates,options={}){const orientation=normalizeTreeOrientation(options.orientation??state.ui.treeOrientation),vertical=orientation==='top-down',full=Tree.layout(gates.filter(g=>treeGateVisible(g,gates)).map(g=>({...g,refs:[]})),{...options,orientation,collapsed:{...(options.collapsed||{}),root:false}}),root=full.nodes.find(n=>n.id==='root'),shift=(vertical?root.height:root.width)+(vertical?(options.gapY??30):(options.gapX??72)),nodes=full.nodes.filter(n=>n.id!=='root').map(n=>({...n,x:n.x-(vertical?0:shift),y:n.y-(vertical?shift:0),depth:n.depth-1}));if(!nodes.length){const padding=options.padding??28,cw=options.nodeWidth??244,ch=options.nodeHeight??320;return Tree.orientLayout({nodes:[{id:'root',parent:null,depth:0,x:padding,y:padding,width:cw,height:ch,collapsed:false,childCount:0}],edges:[]},orientation,{padding});}return Tree.orientLayout({nodes},orientation,{padding:options.padding??28});}
function embeddingProjection(){const EG=globalThis.FacsEmbeddingGates;if(activeBranch()||!EG)return {nodes:[],edges:[]};const parentNodes=populationProjection()?.nodes||[];const result=EG.project(state.embeddingAttachments,state.embeddings||[],state.embeddingGates||{},{groupId:WS.activeGroup(state).id,sourceId:sample().sourceId,entryId:state.ui.sampleId,parentNodes,groups:state.workspace.groups,sources:meta.samples});state.embeddingAttachments=result.model;return result;}
function displayTreeLayout(options={}){const projection=populationProjection();if(!projection)return gateTreeLayout(analysisPlan().gates,options);const orientation=normalizeTreeOrientation(options.orientation??state.ui.treeOrientation),vertical=orientation==='top-down',embedding=embeddingProjection(),items=[...projection.nodes,...embedding.nodes].filter(n=>!n.populationId||treeQuadrantVisible(n.populationId));if(!items.some(n=>n.id==='root'||n.populationId==='root'))items.unshift({id:'root',populationId:'root',kind:'root',parentDisplayId:null,view:currentView()});const internal=id=>id==='root'?'__facs_real_root__':id,defs=items.map(n=>({id:internal(n.id),parent:n.parentDisplayId?internal(n.parentDisplayId):'root',refs:[]})),collapsed={};for(const [id,value]of Object.entries(options.collapsed||{}))collapsed[internal(id)]=value;collapsed.root=false;const full=Tree.layout(defs,{...options,orientation,collapsed}),dummy=full.nodes.find(n=>n.id==='root'),shift=(vertical?dummy.height:dummy.width)+(vertical?(options.gapY??30):(options.gapX??72)),byId=new Map(items.map(n=>[internal(n.id),n])),nodes=full.nodes.filter(n=>n.id!=='root').map(n=>{const item=byId.get(n.id);return {...n,...item,parent:item.parentDisplayId||null,x:n.x-(vertical?0:shift),y:n.y-(vertical?shift:0),width:n.width,height:n.height,collapsed:n.collapsed,childCount:n.childCount};});return Tree.orientLayout({nodes,rootViews:[]},orientation,{padding:options.padding??28});}

function displayAxis(view,entry=sample(),plan=analysisPlan()){return channelLabelFor(entry,plan,view.x)+(view.type==='histogram'?'':' × '+channelLabelFor(entry,plan,view.y));}
let toolInitialized=false;
let treeObserver=null,treePanCleanup=null,treeCleanup=null;
const treeViewCache=new Map();
function disposeFullGateTree(){treeCleanup?.();treeCleanup=null;treeObserver?.disconnect();treeObserver=null;treePanCleanup?.();treePanCleanup=null;}
function treeCardMarkup(n,currentDisplayId){const embedding=n.kind==='embedding'||n.kind==='embedding-gate',pop=n.populationId||n.id,g=embedding?null:gate(pop),row=embedding?n.counts:countRow(pop),variant=n.kind==='view'||n.kind==='root-view',current=embedding?activeUmapView?.runId===n.runId&&(activeUmapView.gateId||null)===(n.gateId||null):n.id===currentDisplayId,selected=!embedding&&pop===state.ui.selected,title=embedding?n.label||'UMAP':variant?(n.name||name(pop)+' · 坐标视图'):name(pop),attrs=embedding?`data-embedding-run="${html(n.runId)}" data-embedding-gate="${html(n.gateId||'')}" data-embedding-editable="${n.editable?'true':'false'}"`:`data-tree-enter="${html(pop)}" data-display-view="${html(n.id)}"`;let cfg=null;try{cfg=embedding?(n.editable?umapConfig(n.runId,n.gateId||null):null):captureDisplayNode(n);}catch{}const drag=cfg?`draggable="true" data-plot-source="${html(JSON.stringify(cfg))}"`:'';return `<article class="strategy-node tree-card ${embedding?'embedding-tree-card':''} ${variant?'population-view-card':''} ${current?'current-population':''} ${selected?'selected-node':''}" data-node="${html(n.id)}" data-population="${html(embedding?n.runId:pop)}" style="left:${n.x}px;top:${n.y}px;width:${n.width}px;height:${n.height}px;--gate-color:${embedding?'#7c62a0':g?.color||'#71879b'}"><div class="tree-card-heading"><button type="button" ${attrs} class="tree-card-title" ${drag} ${current?'aria-current="location"':''}><span class="gate-swatch" style="background:${embedding?'#7c62a0':g?.color||'#71879b'}"></span><strong>${html(title)}</strong></button>${n.childCount?`<button type="button" class="branch-toggle" data-collapse-node="${html(n.id)}" aria-expanded="${!n.collapsed}" aria-label="${n.collapsed?'展开':'折叠'} ${html(title)}">${n.collapsed?'+'+(embedding?n.childCount:hiddenDescendants(pop)):'−'}</button>`:''}${g&&!variant?`<button type="button" class="tree-card-edit" data-tree-edit="${html(pop)}" aria-label="编辑 ${html(pop)}">✎</button>`:''}</div><button type="button" class="tree-preview-button" ${attrs} ${drag} aria-label="进入 ${html(title)}" title="单击激活；拖到图位可放入"><canvas data-tree-canvas="${html(n.id)}" aria-label="${html(title)} 图"></canvas></button><div class="tree-definition-label">${embedding?'UMAP1 × UMAP2'+(n.stale?' · 历史结果':''):html(displayAxis(n.view||definitionView(g)))}${g?.ui_exclusion?' · ⊖ 保留圈外':''}</div><div class="tree-card-footer"><strong>${number(row?.count??n.count,0)}</strong><span>${percent(row?.percent_parent)} <small>${embedding?(n.gateId?'UMAP父门':'run'):'父门'}</small></span>${current?'<i class="tree-current-dot" title="当前所在"></i>':''}</div></article>`;}
async function renderFullGateTree(seq){
  if(!state.workspace.entries.length)return;
  const container=$('drawer-content'),groupId=WS.activeGroup(state).id,collapsed=state.ui.treeCollapsed||{},orientation=normalizeTreeOrientation(state.ui.treeOrientation),cacheKey=JSON.stringify([groupId,orientation]);
  disposeFullGateTree();
  const layout=displayTreeLayout({orientation,collapsed,nodeWidth:244,nodeHeight:320,gapX:64,gapY:26,padding:24});
  const currentDisplayId=activePopulationView()?.id;const route=new Set(['root']);let routeId=currentDisplayId;const visitedRoute=new Set();while(routeId&&!visitedRoute.has(routeId)){visitedRoute.add(routeId);route.add(routeId);routeId=layout.nodes.find(n=>n.id===routeId)?.parentDisplayId;}
  container.innerHTML=`<div class="tree-toolbar"><div class="tree-root-navigation">${umapAttachments('root')}</div><div class="tree-zoom-controls"><label class="tree-orientation-label" for="tree-orientation">排列 <select id="tree-orientation" aria-label="门树排列"><option value="top-down" ${orientation==='top-down'?'selected':''}>从上到下</option><option value="left-right" ${orientation==='left-right'?'selected':''}>从左到右</option></select></label><button type="button" id="tree-zoom-out" aria-label="缩小门树">−</button><input id="tree-zoom" type="range" min="10" max="250" step="5" aria-label="门树缩放"><output id="tree-zoom-value"></output><button type="button" id="tree-zoom-in" aria-label="放大门树">+</button><button type="button" id="tree-fit">适应全部</button><button type="button" id="tree-focus">聚焦当前</button><button type="button" id="tree-canvas" aria-controls="tree-viewport" aria-pressed="${orientation==='top-down'&&state.ui.treeCanvasExpanded===true?'true':'false'}" ${orientation==='top-down'?'':'hidden'}>${orientation==='top-down'&&state.ui.treeCanvasExpanded===true?'收起画布':'拓展画布'}</button></div></div><div id="tree-viewport" class="tree-viewport" data-group="${html(groupId)}" tabindex="0" aria-label="${orientation==='top-down'?'从上到下':'从左到右'}的完整圈门树"><div id="tree-scroll-content" class="tree-scroll-content"><div id="tree-stage" class="tree-stage"><svg class="tree-connectors" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" aria-hidden="true">${layout.edges.map(e=>`<path d="${e.path}" class="${route.has(e.to)?'on-current-path':''}"/>`).join('')}</svg>${layout.nodes.map(n=>treeCardMarkup(n,currentDisplayId)).join('')}</div></div></div>`;
  const viewport=$('tree-viewport'),stage=$('tree-stage'),content=$('tree-scroll-content');
  const saved=treeViewCache.get(cacheKey),first=!saved,current=activeUmapView?`umap:${activeUmapView.runId}:${activeUmapView.gateId||''}`:currentDisplayId||state.ui.parent;
  const zoom=$('tree-zoom'),zoomValue=$('tree-zoom-value');
  let queue=Promise.resolve(),previewZoomTimer=null,disposed=false;
  let scale=saved?.scale??Tree.fitScale(layout,viewport.clientWidth||700,viewport.clientHeight||350);
  const isCurrent=()=>!disposed&&seq===drawerSeq;
  function enqueuePreview(c){queue=queue.then(()=>isCurrent()?preview(c):undefined);}
  // "拓展画布" only exists for a top-down tree: the viewport grows to the
  // current zoom's full vertical layout so every card is visible without
  // in-panel scrolling. Layout, gates, counts and camera scale stay untouched.
  const canvasButton=$('tree-canvas'),naturalHeight=viewport.clientHeight||350;
  let camera=null,canvasResizing=false;
  const canvasExpanded=()=>orientation==='top-down'&&state.ui.treeCanvasExpanded===true;
  const canvasNeeded=()=>Math.ceil(layout.height*scale+2);
  function syncCanvasButton(){if(!canvasButton)return;const needed=canvasNeeded(),covers=needed<=viewport.clientHeight+1,on=canvasExpanded();
    canvasButton.hidden=orientation!=='top-down';canvasButton.textContent=on?'收起画布':'拓展画布';
    canvasButton.setAttribute('aria-pressed',String(on));canvasButton.disabled=!on&&covers;
    canvasButton.title=orientation!=='top-down'?'仅上下走向的门树可拓展画布':on?'恢复原画布高度，保持当前缩放':covers?'当前画布已覆盖全部纵向范围':'拓展画布至 '+needed+'px，覆盖全部门树的上下范围';}
  function applyCanvasHeight(keepView=false){if(canvasResizing)return;canvasResizing=true;try{
    const on=canvasExpanded();
    viewport.dataset.canvasExpanded=String(on);
    viewport.ownerDocument?.body?.classList.toggle('tree-canvas-expanded',on);
    if(!on){viewport.style.removeProperty('height');syncCanvasButton();return;}
    const before=keepView&&camera?camera.snapshot():null,height=Math.max(naturalHeight,canvasNeeded());
    viewport.style.height=height+'px';
    if(before&&camera){camera.resize();camera.scrollTo(before.left,before.top);}
    syncCanvasButton();
  }finally{canvasResizing=false;}}
  function changed(next){if(!isCurrent())return;const zoomChanged=scale!==next.scale;scale=next.scale;zoom.value=Math.round(scale*100);zoomValue.textContent=Math.round(scale*100)+'%';treeViewCache.set(cacheKey,{...next,current});if(!zoomChanged)return;if(camera)applyCanvasHeight(true);clearTimeout(previewZoomTimer);previewZoomTimer=setTimeout(()=>{previewZoomTimer=null;if(!isCurrent())return;for(const c of container.querySelectorAll('[data-tree-canvas]'))if(c.dataset.previewReady==='true')enqueuePreview(c);},120);}
  camera=globalThis.FacsTreeCamera.mount({viewport,stage,content,layout,initial:{scale,left:saved?.left||0,top:saved?.top||0},centerX:orientation==='top-down',centerY:orientation==='left-right',wheelZoom:false,onChange:changed,isCurrent});
  applyCanvasHeight();
  function focusCurrent(options){let id=activeUmapView?layout.nodes.find(n=>n.runId===activeUmapView.runId&&(n.gateId||null)===(activeUmapView.gateId||null))?.id:activePopulationView()?.id||state.ui.parent;const seen=new Set();while(!layout.nodes.some(n=>n.id===id)&&id!=='root'&&!seen.has(id)){seen.add(id);id=gate(id)?.parent||'root';}if(!layout.nodes.some(n=>n.id===id))id=layout.nodes[0]?.id;if(id)camera.focus(id,options);else camera.scrollTo(0,0);}
  if(first||saved?.current!==current)focusCurrent();
  const orientationControl=$('tree-orientation');orientationControl.value=orientation;
  orientationControl.onchange=()=>{if(!isCurrent())return;const next=normalizeTreeOrientation(orientationControl.value);if(next===orientation)return;const before=snapshot();pushUndo(before);state.ui.treeOrientation=next;persist();renderDrawer();};
  zoom.oninput=()=>camera.setScale(Number(zoom.value)/100);
  $('tree-zoom-out').onclick=()=>camera.setScale(scale-.1);$('tree-zoom-in').onclick=()=>camera.setScale(scale+.1);
  $('tree-fit').onclick=()=>camera.fit();
  $('tree-focus').onclick=()=>focusCurrent({minScale:.85});
  canvasButton.onclick=()=>{if(!isCurrent()||orientation!=='top-down')return;state.ui.treeCanvasExpanded=!canvasExpanded();persist();applyCanvasHeight(true);};
  treePanCleanup=bindTreePan(viewport,camera);
  const dragCleanup=bindTreeSourceDrag(container);
  treeCleanup=()=>{if(disposed)return;treeViewCache.set(cacheKey,{...camera.snapshot(),current});disposed=true;viewport.ownerDocument?.body?.classList.remove('tree-canvas-expanded');clearTimeout(previewZoomTimer);previewZoomTimer=null;camera.destroy();dragCleanup();zoom.oninput=null;orientationControl.onchange=null;for(const id of ['tree-zoom-out','tree-zoom-in','tree-fit','tree-focus','tree-canvas']){const b=$(id);if(b)b.onclick=null;}};
  container.querySelectorAll('[data-embedding-run]').forEach(b=>b.onclick=()=>{if(b.dataset.embeddingEditable==='true'){if(b.dataset.embeddingGate)enterSubset({runId:b.dataset.embeddingRun,gateId:b.dataset.embeddingGate,entryId:state.ui.sampleId,sourceId:sample().sourceId,groupId:WS.activeGroup(state).id});else enterEmbedding(b.dataset.embeddingRun);}else advancedController?.openRun(b.dataset.embeddingRun);});
  container.querySelectorAll('[data-umap-run]').forEach(b=>b.onclick=()=>advancedController?.openRun(b.dataset.umapRun));
  container.querySelectorAll('[data-tree-enter]').forEach(b=>b.onclick=()=>treeActivate(b.dataset.treeEnter,b.dataset.displayView||null));
  container.querySelectorAll('[data-tree-edit]').forEach(b=>b.onclick=()=>{selectGate(b.dataset.treeEdit);openGateEditor();});
  container.querySelectorAll('[data-collapse-node]').forEach(b=>b.onclick=()=>{state.ui.treeCollapsed||={};state.ui.treeCollapsed[b.dataset.collapseNode]=!state.ui.treeCollapsed[b.dataset.collapseNode];persist();renderDrawer();});
  async function preview(c){if(!isCurrent())return;const node=layout.nodes.find(n=>n.id===c.dataset.treeCanvas);if(!node)return;if(node.kind==='embedding'||node.kind==='embedding-gate'){try{const cfg=umapConfig(node.runId,node.gateId||null);await umapController.render(c,cfg,{isCurrent,runs:state.embeddings||[],gateModel:state.embeddingGates?.[cfg.runId]||null,sources:meta.samples,groups:state.workspace.groups,dark:dark(),width:242,height:232,compact:true,preview:{fillSpace:true,fontScale:1/scale},title:'',subtitle:''});if(!isCurrent())return;c.dataset.previewReady='true';}catch(error){if(isCurrent())c.parentElement.title=error.message;}return;}const pop=node.populationId||node.id,g=gate(pop),v=node.view||definitionView(g),preview=node.preview||{parent:pop,gateId:null,overlayGateIds:null},entry={sample:sample(),parent:preview.parent,x:v.x,y:v.y,type:v.type,ranges:v.ranges,gate:preview.gateId?gate(preview.gateId):null};try{const data=await analysisRequest('view',{sampleId:entry.sample.id,plan:analysisPlan(),parent:entry.parent,x:entry.x,y:entry.type==='histogram'?entry.x:entry.y,statGate:pop,statChannel:entry.x});if(!isCurrent())return;const {width:w,height:h}=Plot.previewSize();resizeCanvas(c,w,h);const opts=plotOptions(data,{xRange:contextualRange(entry.sample,analysisPlan(),entry.x,entry.ranges),yRange:contextualRange(entry.sample,analysisPlan(),entry.y||entry.x,entry.ranges),xTransform:transform(entry.x),yTransform:transform(entry.y||entry.x),xLabel:channelLabelFor(entry.sample,analysisPlan(),entry.x),yLabel:entry.type==='histogram'?'':channelLabelFor(entry.sample,analysisPlan(),entry.y),type:entry.type,colormap:v.colormap||state.ui.colormap,dotPalette:v.dotPalette||'blue',linePalette:v.linePalette||'auto',densityStyle:densityStyle(v.densityStyle),histMode:v.histMode||state.ui.histMode,title:'',subtitle:'',compact:true,preview:{fillSpace:true,fontScale:1/scale},highlight:null});const m=Plot.draw(c.getContext('2d'),w,h,opts);c.dataset.previewReady='true';contextualGates(c.getContext('2d'),m,{gate:entry.parent,x:entry.x,y:entry.y,type:entry.type,ranges:entry.ranges},entry.sample,analysisPlan(),data,{onlyGate:preview.gateId,gateIds:preview.overlayGateIds,ownGateId:preview.ownGateId||null,labels:scale>=.6,labelFont:15/Math.max(scale,.6)});}catch(e){if(isCurrent())c.parentElement.title='门图不可用：'+e.message;}if(isCurrent())await yieldUI();}

  const canvases=Array.from(container.querySelectorAll('[data-tree-canvas]'));
  if(typeof IntersectionObserver==='function'){const observer=new IntersectionObserver(entries=>{if(!isCurrent())return;for(const e of entries)if(e.isIntersecting){observer.unobserve(e.target);enqueuePreview(e.target);}},{root:viewport,rootMargin:'180px'});treeObserver=observer;canvases.forEach(c=>observer.observe(c));}
  else for(const c of canvases){if(!isCurrent())break;await preview(c);}
}
function bindTreeSourceDrag(container){
  let gesture=null,suppressed=null,timer=null,dragged=false,dropped=false;const doc=container.ownerDocument||document;
  const source=e=>{const n=e.target.closest?.('[data-plot-source]');return n?.closest?.('.tree-card')?n:null;};
  const clear=()=>{clearTimeout(timer);timer=null;suppressed=null;};
  const suppress=node=>{clear();suppressed={node,until:Date.now()+650};timer=setTimeout(clear,650);};
  const down=e=>{if(e.button!==0||e.isPrimary===false)return;clear();const node=source(e);gesture=node?{node,id:e.pointerId,x:e.clientX,y:e.clientY,moved:false}:null;};
  const move=e=>{if(gesture&&e.pointerId===gesture.id&&Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)>=16)gesture.moved=true;};
  const finish=e=>{if(!gesture||(e.pointerId!==undefined&&e.pointerId!==gesture.id))return;if(gesture.moved)suppress(gesture.node);gesture=null;};
  const start=e=>{if(!source(e))return;dragged=true;dropped=false;};
  const end=e=>{
    const node=source(e)||gesture?.node;
    // A native drag suppresses click; without a drop the gesture was really a
    // click, so keep the thumbnail acting like one.
    if(dragged&&!dropped&&node)node.click?.();
    dragged=false;dropped=false;gesture=null;
  };
  const markDrop=()=>{dropped=true;};
  const cancel=e=>{if(gesture&&e.pointerId===gesture.id){if(gesture.moved)suppress(gesture.node);gesture=null;}};
  const key=e=>{if(e.key==='Escape'&&gesture){if(gesture.moved)suppress(gesture.node);gesture=null;}};
  const click=e=>{const node=source(e);if(suppressed&&suppressed.until>=Date.now()&&node===suppressed.node){e.preventDefault();e.stopImmediatePropagation();}};
  container.addEventListener('pointerdown',down,true);doc.addEventListener('pointermove',move,true);doc.addEventListener('pointerup',finish,true);doc.addEventListener('pointercancel',cancel,true);doc.addEventListener('keydown',key,true);
  doc.addEventListener('drop',markDrop,true);container.addEventListener('dragstart',start,true);container.addEventListener('dragend',end,true);container.addEventListener('click',click,true);container.addEventListener('dblclick',click,true);
  return()=>{gesture=null;clear();container.removeEventListener('pointerdown',down,true);doc.removeEventListener('pointermove',move,true);doc.removeEventListener('pointerup',finish,true);doc.removeEventListener('pointercancel',cancel,true);doc.removeEventListener('keydown',key,true);doc.removeEventListener('drop',markDrop,true);container.removeEventListener('dragstart',start,true);container.removeEventListener('dragend',end,true);container.removeEventListener('click',click,true);container.removeEventListener('dblclick',click,true);};
}
function bindTreePan(viewport,camera){
  let gesture=null,spaceDown=false,inside=false;const doc=viewport.ownerDocument||document,view=viewport.ownerDocument?.defaultView||window;
  const finish=()=>{const g=gesture;gesture=null;viewport.classList.remove('is-panning');if(g&&viewport.hasPointerCapture?.(g.id))try{viewport.releasePointerCapture(g.id);}catch{}};
  // An expanded canvas already shows the whole tree, so the viewport has no
  // vertical scroll range. Dragging then moves the page instead of doing
  // nothing; the grab cursor keeps its meaning.
  const pagePan=()=>viewport.dataset.canvasExpanded==='true'&&(viewport.scrollHeight||0)<=(viewport.clientHeight||0)+1;
  const interactive=e=>e.target?.closest?.('button,input,select,textarea,summary,a,[contenteditable="true"]');
  const down=e=>{if(!spaceDown||e.button!==0||e.isPrimary===false||(e.pointerType&&e.pointerType!=='mouse')||interactive(e))return;finish();gesture={id:e.pointerId,x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop,pageLeft:view.scrollX||0,pageTop:view.scrollY||0,moved:false};viewport.focus({preventScroll:true});try{viewport.setPointerCapture(e.pointerId);}catch{}};
  const move=e=>{const g=gesture;if(!g||e.pointerId!==g.id)return;const dx=e.clientX-g.x,dy=e.clientY-g.y;if(!g.moved&&Math.hypot(dx,dy)<4)return;g.moved=true;e.preventDefault();viewport.classList.add('is-panning');if(pagePan()){if((viewport.scrollWidth||0)>(viewport.clientWidth||0)+1)camera.scrollTo(g.left-dx,viewport.scrollTop);view.scrollTo?.(view.scrollX||0,g.pageTop-dy);}else camera.scrollTo(g.left-dx,g.top-dy);};
  const end=e=>{if(gesture&&e.pointerId===gesture.id)finish();};
  const key=e=>{if(!inside)return;if(e.key==='Escape'&&gesture){e.preventDefault();finish();return;}if(e.key===' '||e.code==='Space'){spaceDown=true;viewport.classList.add('is-space-down');e.preventDefault();return;}if(e.ctrlKey||e.metaKey||e.altKey||e.target.closest('button,input,select,textarea,summary,a,[contenteditable="true"]'))return;const step=e.shiftKey?120:40,offset={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[e.key];if(offset){e.preventDefault();finish();if(pagePan())view.scrollBy?.(offset[0],offset[1]);else camera.panBy(...offset);}};
  const keyup=e=>{if(e.key===' '||e.code==='Space'){spaceDown=false;viewport.classList.remove('is-space-down');}};
  const enter=()=>{inside=true;};
  const leave=()=>{if(!gesture){inside=false;spaceDown=false;viewport.classList.remove('is-space-down');}};
  viewport.addEventListener('pointerenter',enter);viewport.addEventListener('pointerleave',leave);viewport.addEventListener('pointerdown',down);viewport.addEventListener('pointermove',move);viewport.addEventListener('pointerup',end);viewport.addEventListener('pointercancel',end);viewport.addEventListener('lostpointercapture',end);doc.addEventListener('keydown',key,true);doc.addEventListener('keyup',keyup,true);view.addEventListener?.('blur',finish);
  return()=>{finish();inside=false;spaceDown=false;viewport.classList.remove('is-space-down');viewport.removeEventListener('pointerenter',enter);viewport.removeEventListener('pointerleave',leave);viewport.removeEventListener('pointerdown',down);viewport.removeEventListener('pointermove',move);viewport.removeEventListener('pointerup',end);viewport.removeEventListener('pointercancel',end);viewport.removeEventListener('lostpointercapture',end);doc.removeEventListener('keydown',key,true);doc.removeEventListener('keyup',keyup,true);view.removeEventListener?.('blur',finish);};
}
function setupDialogs(){if(!globalThis.FacsDialogs)return;for(const dialog of document.querySelectorAll('dialog'))globalThis.FacsDialogs.enhance(dialog,{onDismiss:()=>{if(dialog.id==='axis-dialog')axisEndSession();dialog.close();}});}
// Preview boundaries use explicit logical ownership; event masks remain the caller's data.
function contextualBoundaryId(g,plan){if(!g.ui_exclusionFor)return g.id;const logical=plan.gates.find(a=>a.id===g.ui_exclusionFor);return logical?.ui_exclusion?.boundaryId===g.id?logical.id:g.id;}
function contextualGates(c,m,cfg,entry,plan,data,{onlyGate=null,gateIds=null,ownGateId=null,labels=false,labelFont=15,labelColor=null,themeDark=dark(),selectedId=null,selectionFill=false,labelsOnly=false,labelBoxes=null}={}){
  const previewPalette=resolvedGatePalette();
  const style=Plot.gateStyle?.(themeDark,previewPalette)||gateTheme(),r=m.rect,resolve=ch=>entry.channels[Core.resolveChannel(entry,ch,plan)].pnn,groups=new Set(),rows=data?.counts||[],labelItems=[];
  let axes,detectors=[];try{axes=[resolve(cfg.x),...(cfg.type==='histogram'?[]:[resolve(cfg.y)])];}catch{return;}
  if(plan.compensation!=='none')detectors=(typeof plan.compensation==='object'?plan.compensation?.detectors||[]:entry.spillover?.detectors||[]).map(ch=>{try{return resolve(ch);}catch{return null;}});
  for(const g of plan.gates){
    if(!['rectangle','polygon','ellipse','quadrant'].includes(g.type))continue;
    const id=contextualBoundaryId(g,plan),self=ownGateId!==null&&id===ownGateId;
    if(!self&&((g.parent||'root')!==cfg.gate||(onlyGate&&id!==onlyGate)||(gateIds&&!gateIds.includes(id)&&!gateIds.includes(g.id))))continue;
    let ds;try{ds=(g.dimensions||[]).map(d=>resolve(d.channel));}catch{continue;}
    if(ds.length!==axes.length||new Set(ds).size!==ds.length||!axes.every(ch=>ds.includes(ch)))continue;
    if(effectiveSpace(g)==='raw'&&plan.compensation!=='none'&&ds.some(ch=>detectors.includes(ch)))continue;
    try{
      const quadrant=g.type==='quadrant'?Quadrant.normalize(g.quadrant):null;
      if(labels&&quadrant)labelItems.push({g,ds,quadrant});
      const native=effectiveSpace(g)!=='transformed',trs=ds.map(ch=>contextualTransform(entry,plan,ch)),convert=p=>{const v=p.map((v,i)=>native?trs[i].forward(v):v);return m.toPixel(ds[0]===axes[0]?v:[v[1],v[0]]);},ranges=ds.map((ch,i)=>{const range=contextualRange(entry,plan,ch,cfg.ranges);return native?range.map(v=>trs[i].inverse(v)):range;});
      let paths=[],closed=true;
      if(g.type==='quadrant'){
        const q=Quadrant.normalize(g.quadrant);
        if(self)paths=[sampledPath(Quadrant.polygon(q,...ranges),convert,true,native)];
        else{
          // Only compatible, existing members share a stroke. Never synthesize sectors.
          const key=g.ui_group?.type==='quadrant'&&g.ui_group.id?JSON.stringify([g.ui_group.id,g.ui_group.version,g.parent||'root',effectiveSpace(g),ds,q.xTop,q.xBottom,q.yLeft,q.yRight]):null;
          if(key&&groups.has(key))continue;if(key)groups.add(key);
          const parts=Quadrant.segments(q,...ranges);closed=false;
          paths=[...parts.arms,...(parts.connector?[parts.connector]:[])].map(a=>sampledPath([a.a,a.b],convert,false,native));
        }
      }else if(g.type==='polygon')paths=[sampledPath(g.vertices,convert,true,native)];
      else if(g.type==='ellipse')paths=[sampledPath(Array.from({length:96},(_,i)=>ellipsePoint(g,i*Math.PI/48)),convert,true,native)];
      else{
        const bounds=g.dimensions.map((d,i)=>[d.min??ranges[i][0],d.max??ranges[i][1]]);
        if(ds.length===1){closed=false;paths=[bounds[0].map(v=>[m.toPixel([native?trs[0].forward(v):v,0])[0],r.top+16])];}
        else paths=[sampledPath([[bounds[0][0],bounds[1][0]],[bounds[0][1],bounds[1][0]],[bounds[0][1],bounds[1][1]],[bounds[0][0],bounds[1][1]]],convert,true,native)];
      }
      paths=paths.filter(p=>p.length>1&&p.every(a=>a.every(Number.isFinite)));
      if(!paths.length)continue;
      if(labels&&!quadrant)labelItems.push({g,ds,paths});
      if(labelsOnly)continue;
      const trace=()=>{c.beginPath();for(const points of paths){points.forEach((p,i)=>i?c.lineTo(...p):c.moveTo(...p));if(closed&&points.length>2)c.closePath();}};
      c.save();c.beginPath();c.rect(r.left,r.top,r.width,r.height);c.clip();trace();
      if(g.ui_exclusionFor){c.save();c.clip('evenodd');c.strokeStyle=dark()?'#eeaa8055':'#a8503438';c.lineWidth=1;for(let x=r.left-r.height;x<r.right;x+=11){c.beginPath();c.moveTo(x,r.bottom);c.lineTo(x+r.height,r.top);c.stroke();}c.restore();trace();c.setLineDash([5,3]);}
      if(selectionFill&&!g.ui_exclusionFor&&!quadrant&&gateShadeStrength()){c.save();c.globalAlpha=gateShadeStrength();c.fillStyle=style.stroke;if(ds.length===1){const p=paths[0];c.fillRect(Math.min(p[0][0],p[1][0]),r.top,Math.abs(p[1][0]-p[0][0]),r.height);}else{if(quadrant&&!self){c.beginPath();const p=sampledPath(Quadrant.polygon(quadrant,...ranges),convert,true,native);p.forEach((v,i)=>i?c.lineTo(...v):c.moveTo(...v));c.closePath();}c.fill('evenodd');}c.restore();trace();}
      c.strokeStyle=style.stroke;c.lineWidth=selectionFill?gateStrokeWidth(id===selectedId):1.5;c.stroke();
      if(self&&g.ui_exclusionFor&&id!==g.id){const p=paths[0][0];c.fillStyle=g.color||'#0e7cb5';c.font='11px "Segoe UI", sans-serif';c.fillText('⊖',Math.max(r.left+4,Math.min(r.right-12,p[0]+4)),Math.max(r.top+13,Math.min(r.bottom-4,p[1]-5)));}
      c.restore();
    }catch{continue;} // Empty/offscale geometry is a display omission, not a failed card.
  }
  if(labels)for(const item of labelItems){
    const labelId=contextualBoundaryId(item.g,plan)||item.g.id;
    const row=rows.find(value=>(value.id??value.gate)===labelId);
    if(!row||row.percent_parent==null||row.error)continue;
    c.font='600 '+labelFont+'px "Segoe UI", sans-serif';
    const text=percent(row.percent_parent),width=typeof c.measureText==='function'?c.measureText(text).width:0;
    const padX=3,padY=2,boxW=width+padX*2,boxH=labelFont+padY*2;
    let x,y,align='left',baseline='top';
    if(item.quadrant){
      const swapped=item.ds[0]!==axes[0],q=item.quadrant,xpos=q.sector[swapped?1:0]==='+',ypos=q.sector[swapped?0:1]==='+';
      align=xpos?'right':'left';baseline=ypos?'top':'bottom';
      x=xpos?r.right-4:r.left+4;y=ypos?r.top+4:r.bottom-4;
    }else{
      let minX=Infinity,minY=Infinity;
      for(const path of item.paths)for(const p of path){minX=Math.min(minX,p[0]);minY=Math.min(minY,p[1]);}
      if(!Number.isFinite(minX))continue;
      x=Math.max(r.left+3,Math.min(r.right-boxW-3,minX+3));y=Math.max(r.top+3,Math.min(r.bottom-boxH-2,minY));
    }
    c.save();c.beginPath();c.rect(r.left,r.top,r.width,r.height);c.clip();
    c.font='600 '+labelFont+'px "Segoe UI", sans-serif';
    let x0=align==='right'?x-boxW:x,y0=baseline==='bottom'?y-boxH:y;
    // A dragged label keeps its own position, stored as a fraction of the plot
    // rect so the tree thumbnail and layout figures place it the same way.
    const saved=state.ui.gateLabelPos?.[labelId];
    if(saved){
      x0=r.left+saved.x*r.width;y0=r.top+saved.y*r.height;
      x0=Math.max(r.left+1,Math.min(r.right-boxW-1,x0));y0=Math.max(r.top+1,Math.min(r.bottom-boxH-1,y0));
    }
    if(labelBoxes)labelBoxes.push({id:labelId,x:x0,y:y0,w:boxW,h:boxH});
    c.fillStyle=style.background;
    c.beginPath();
    if(typeof c.roundRect==='function')c.roundRect(x0,y0,boxW,boxH,3);else c.rect(x0,y0,boxW,boxH);
    c.fill();c.strokeStyle=dark()?'rgba(255,255,255,.22)':'rgba(21,43,58,.18)';c.lineWidth=1;c.stroke();
    c.fillStyle=labelColor||style.label;c.textAlign='left';c.textBaseline='top';
    c.fillText(text,x0+padX,y0+padY);
    c.restore();
  }
}

function buildPlan(){
 const p=clone(state.plan),group=WS.activeGroup(state),entryMode=WS.usesEntryPlans(state,group);
 const local=activeUmapView||activeBranch();
 for(const key of ['html_ui','html_group','html_scope','html_provenance','html_note'])delete p[key];
 const entries=groupSamples().filter(s=>!entryMode||s.id===state.ui.sampleId);
 if(entryMode&&(state.ui.noSample||!entries.length))throw new Error('请先选择要导出方案的样本');
 p.html_scope={version:1,mode:entryMode?'entry':'group',reportId:meta.report_id,group:{id:group.id,name:group.name},
   entries:entries.map(s=>{
    const {sha256,representation}=WS.fingerprint(s,true);
    return {id:s.id,sourceId:s.sourceId,name:s.name,sha256,representation};
   }),view:WS.scopedView(local?group.view:state.ui,[p])};
 if(local)p.html_note='仅导出普通 FCS 方案；UMAP 与其通道分支仅保存在完整 HTML 中。';
 return p;
}
let feedbackTimer;
function ioFeedback(text,failed=false){
 const box=$('io-feedback');if(!box)return;
 clearTimeout(feedbackTimer);
 box.textContent=text;box.hidden=false;box.classList.toggle('io-error',failed);
 feedbackTimer=setTimeout(()=>{box.hidden=true;},failed?6500:4200);
}
function download(value,type,filename){const blob=value instanceof Blob?value:new Blob([value],{type});const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);message('已生成下载：'+filename);ioFeedback('已发起下载 · '+filename+' · '+sourceBytes(blob.size));}
function safeFilename(){return (meta.title||'FACS').replace(/[\\/:*?"<>|]/g,'_').slice(0,90);}
function csvValue(v,separator){let s=v==null?'':String(v);if(typeof v==='string'&&/^(?:[\t\r\n]|[\s\u0000-\u001f]*[=+@-])/.test(s))s="'"+s;return s.includes(separator)||/["\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
let tableExportPending=false;
async function exportTable(mode){
 if(tableExportPending){message('统计表正在计算，请稍候');return;}
 tableExportPending=true;
 try{
  const owner=state;
  const quickKey=()=>JSON.stringify([state.ui.sampleId,state.ui.noSample,WS.activeGroup(state)?.id,state.ui.subsetBranchId,activeBranch()?.revision,activeUmapView?.runId]);
  const key=quickKey(),current=()=>state===owner&&quickKey()===key;
  // Capture the scientific and column context without depending on drawer paint order.
  const signature=()=>{
   const group=WS.activeGroup(state),branch=activeBranch(),run=branch&&(state.embeddings||[]).find(item=>item.id===branch.runId);
   return JSON.stringify([columns(),group?.name,group?.plan,WS.usesEntryPlans(state,group),branch,
    state.workspace?.entries?.filter(entry=>entry.groupId===group?.id),run,
    branch?(stagedGateModels.get(branch.runId)||state.embeddingGates?.[branch.runId]):null,meta.samples]);
  };
  const context=tableContext(),stamp=signature(),filename=safeFilename()+(mode==='csv-full'?'_statistics_full.csv':'_statistics.csv');
  if(!context.entries.length)throw new Error('当前分组没有可导出的统计样本');
  const rows=await tableData(context,current,mode==='csv'?csvGateColumns:undefined);
  if(!current()||signature()!==stamp||rows.length!==context.entries.length)throw new Error('导出期间样本或统计方案已改变，请重新导出');
  if(!rows.some(row=>row.analyzedCount!==null))throw new Error('没有可导出的统计结果'+(rows[0]?.error?'：'+rows[0].error:''));
  const sep=mode==='copy'?'\t':',';
  const header=['group','entry_id','sample','source_id','analysis_copy','embedded_events','total_events','sampled','space',
   'source_scope','analysis_input_scope','analyzed_events','branch_id','run_id','run_gate_id','group_id','source_sha256','data_state','report_id',...context.titles,'error'];
  const matrix=mode==='csv'?[['group','sample','全部事件 / 事件数','Gate 1 / % 父门','Gate 2 / % 父门','BFP','GFP'],
   ...rows.map(r=>[r.sample.groupName,r.sample.name,...r.values])]:[header,...rows.map(r=>{
   const s=r.sample;
   return [s.groupName,s.id,s.name,s.sourceId,s.isCopy,tableEventCount(s.event_count),tableEventCount(s.total_count),
    r.sourceScope==='unknown'?null:r.sourceScope==='sampled',r.space,r.sourceScope,r.analysisScope,r.analyzedCount,r.branchId,r.runId,r.runGateId,
    s.groupId,s.source?.sha256??s.sha256,r.dataState,context.reportId,...r.values,r.error];
  })];
  const text=matrix.map(row=>row.map(value=>csvValue(value,sep)).join(sep)).join('\r\n');
  if(mode!=='copy'){download('\ufeff'+text,'text/csv;charset=utf-8',filename);return;}
  try{if(!navigator.clipboard)throw new Error('clipboard unavailable');await navigator.clipboard.writeText(text);message('统计表已复制，可粘贴到 Excel 或 Prism');}
  catch{const area=document.createElement('textarea');area.value=text;area.style.cssText='position:fixed;top:0;opacity:0';document.body.append(area);area.select();let ok=false;
   try{ok=document.execCommand('copy');}finally{area.remove();}message(ok?'统计表已复制':'复制失败，请下载 CSV 后导入',!ok);}
 }catch(error){message('统计表导出失败：'+(error?.message||String(error)),true);}
 finally{tableExportPending=false;}
}
function gateSvg(){if(!mapping)return '';const elements=[];for(const s of hitShapes){const g=s.g,color=gateTheme().stroke;if(s.quadrant){const siblings=g.ui_group?visibleGates().filter(a=>a.ui_group?.id===g.ui_group.id):[g];for(const member of siblings){if(member.type==='quadrant'){const points=shapePoints(member);if(points.length)elements.push(`<polygon points="${points.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${gateStrokeWidth(false)}"/>`);}const pos=quadrantLabel(member);if(pos){const sv=state.ui.gateLabelPos?.[member.id],mr=mapping.rect,lx=sv?mr.left+sv.x*mr.width+3:pos.x,ly=sv?mr.top+sv.y*mr.height+16:pos.y,anchor=sv?'start':(pos.align==='right'?'end':'start');elements.push(`<text x="${lx}" y="${ly}" text-anchor="${anchor}" font-size="16" font-weight="600" font-family="Segoe UI, sans-serif" fill="${color}">${html(percent(countRow(member.id)?.percent_parent))}</text>`);}}if(g.type!=='quadrant'){const paths=[...s.arms.map(a=>a.points),s.connector].filter(p=>p.length);elements.push(`<path d="${paths.map(points=>points.map((p,i)=>(i?'L':'M')+p.join(' ')).join('')).join('')}" fill="none" stroke="${color}" stroke-width="${gateStrokeWidth(false)}"/>`);}continue;}if(s.group){const p=s.anchor,r=mapping.rect;elements.push(`<path d="M${p[0]} ${r.top}V${r.bottom}${g.ui_group.type==='quadrant'?`M${r.left} ${p[1]}H${r.right}`:''}" fill="none" stroke="${color}" stroke-width="${gateStrokeWidth(false)}"/>`);}else elements.push(`<${s.points.length>2?'polygon':'polyline'} points="${s.points.map(p=>p.join(',')).join(' ')}" fill="${g.ui_exclusionFor?'url(#exclusion-hatch)':'none'}" stroke="${color}" ${g.ui_exclusionFor?'stroke-dasharray="6 4"':''} stroke-width="${gateStrokeWidth(displayGateId(g)===state.ui.selected)}"/>`);if(!s.group){const p=s.points[0],row=countRow(displayGateId(g)),sv=state.ui.gateLabelPos?.[displayGateId(g)],mr=mapping.rect,lx=sv?mr.left+sv.x*mr.width+3:p[0]+4,ly=sv?mr.top+sv.y*mr.height+16:Math.max(mr.top+13,p[1]-5);elements.push(`<text x="${lx}" y="${ly}" font-size="16" font-weight="600" font-family="Segoe UI, sans-serif" fill="${color}">${html(percent(row?.percent_parent))}</text>`);}}for(const s of hitShapes.filter(x=>x.group&&!x.quadrant)){const group=s.g.ui_group,r=mapping.rect,p=s.anchor;for(const q of visibleGates().filter(g=>g.ui_group?.id===group.id)){const ds=q.dimensions,reverse=dimensions(q)[0]!==state.ui.x,xpos=ds[reverse?1:0]?.min!=null,ypos=ds[reverse?0:1]?.min!=null,sv=state.ui.gateLabelPos?.[q.id],x=sv?r.left+sv.x*r.width+3:(xpos?r.right-8:r.left+8),y=sv?r.top+sv.y*r.height+16:(group.type==='quadrant'?(ypos?r.top+17:r.bottom-10):r.top+18);elements.push(`<text x="${x}" y="${y}" text-anchor="${sv?'start':(xpos?'end':'start')}" font-size="16" font-weight="600" font-family="Segoe UI, sans-serif" fill="${gateTheme().stroke}">${html(percent(countRow(q.id)?.percent_parent))}</text>`);}}const r=mapping.rect;return `<defs><pattern id="exclusion-hatch" patternUnits="userSpaceOnUse" width="10" height="10"><path d="M0 10L10 0" stroke="#b45d5050" stroke-width="1"/></pattern><clipPath id="gate-clip"><rect x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}"/></clipPath></defs><g clip-path="url(#gate-clip)">${elements.join('')}</g>`;}
function exportFigureSize(){const cw=canvas.clientWidth,ch=canvas.clientHeight;if(cw>0&&ch>0)return [cw,ch];const m=/^([\d.]+)x([\d.]+)/.exec(drawnSize||'');if(m){const w=Number(m[1]),h=Number(m[2]);if(Number.isFinite(w)&&w>0&&Number.isFinite(h)&&h>0)return [w,h];}const lw=Number(lastOpts?.width),lh=Number(lastOpts?.height);if(Number.isFinite(lw)&&lw>0&&Number.isFinite(lh)&&lh>0)return [lw,lh];return [900,600];}
async function exportFigure(kind){if(activeUmapView){if(umapMount?.exportFigure)return umapMount.exportFigure(kind);throw new Error('当前 UMAP 图片导出尚不可用，请在 UMAP 分析窗口导出');}if(reply&&(!mapping||!drawnSize))drawBase(true);
 if(!reply||!mapping)throw new Error('当前没有可导出的图，请先加载样本并等待图形绘制完成');const [w,h]=lastOpts.overview?[900,600]:exportFigureSize();
 const options=lastOpts.overview?plotOptions(reply,{width:w,height:h}):lastOpts;
 let svg=Plot.svg(w,h,options);
 if(lastOpts.overview){
   const scratch=document.createElement('canvas');resizeCanvas(scratch,w,h,1);
   const map=Plot.draw(scratch.getContext('2d'),w,h,options);
   svg=withGateOverlay(svg,map,capturePlot(),sample(),analysisPlan(),reply,w,h,{labels:true,labelFont:15});
 }else svg=svg.replace('</svg>',gateSvg()+'</svg>');if(kind==='svg'){download(svg,'image/svg+xml',safeFilename()+'_plot.svg');return;}const image=new Image(),url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('图像生成失败'));image.src=url;});const c=document.createElement('canvas');c.width=Math.round(w*3);c.height=Math.round(h*3);c.getContext('2d').drawImage(image,0,0,c.width,c.height);const b=await new Promise(resolve=>c.toBlob(resolve,'image/png'));if(!b)throw new Error('无法编码 PNG');download(b,'image/png',safeFilename()+'_plot.png');}finally{URL.revokeObjectURL(url);}}
async function exportStrategy(){
  populationModel();embeddingProjection();
  const originalState=state,plan=clone(analysisPlan()),signature=JSON.stringify(plan),source=sample(),groupId=WS.activeGroup(state).id,activeId=activePopulationView()?.id,model=clone(state.ui.populationViews||{}),viewSignature=JSON.stringify(model),orientation=normalizeTreeOrientation(state.ui.treeOrientation);
  const appearanceSignature=appearanceKey();
  const embeddingSignature=JSON.stringify({runs:state.embeddings||[],gates:state.embeddingGates||{},mounts:state.embeddingAttachments||{}});const consistent=()=>state===originalState&&appearanceKey()===appearanceSignature&&normalizeTreeOrientation(state.ui.treeOrientation)===orientation&&state.ui.sampleId===source.id&&WS.activeGroup(state).id===groupId&&JSON.stringify(analysisPlan())===signature&&JSON.stringify(state.ui.populationViews||{})===viewSignature&&JSON.stringify({runs:state.embeddings||[],gates:state.embeddingGates||{},mounts:state.embeddingAttachments||{}})===embeddingSignature;
  // Vector output: cards, text and connectors are SVG; the density/point thumbnails
  // stay embedded PNG images, the same split the layout editor already uses.
  const layout=displayTreeLayout({orientation,nodeWidth:244,nodeHeight:320,gapX:68,gapY:26,padding:32}),width=layout.width,height=layout.height+74,esc=html;
  const parts=[`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Segoe UI, Microsoft YaHei, sans-serif">`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
    `<text x="32" y="29" font-size="18" fill="#20333f">${esc(meta.title+' / '+WS.activeGroup(state).name)}</text>`,
    `<text x="32" y="49" font-size="11" fill="#20333f">${esc(source.name+' · '+(source.event_count<source.total_count?'subset ':'embedded ')+number(source.event_count,0)+' / '+number(source.total_count,0)+' events')}</text>`,
    '<g transform="translate(0 74)">'];
  const result=await analysisRequest('summary',{sampleId:source.id,plan,stats:[]});if(!consistent())throw new Error('导出期间分组、门或坐标视图已改变，请重新导出');
  for(const edge of layout.edges)parts.push(`<path d="${esc(String(edge.path))}" fill="none" stroke="#a4b5c2" stroke-width="1.5"/>`);
  for(const n of layout.nodes){if(!consistent())throw new Error('导出期间分组、门或坐标视图已改变，请重新导出');
    if(n.kind==='embedding'||n.kind==='embedding-gate'){
      const image=document.createElement('canvas');image.width=242;image.height=232;
      await umapController.render(image,umapConfig(n.runId,n.gateId||null),{isCurrent:consistent,runs:state.embeddings||[],gateModel:state.embeddingGates?.[n.runId]||null,sources:meta.samples,groups:state.workspace.groups,dark:false,width:242,height:232,compact:true,preview:{fillSpace:true},title:'',subtitle:''});
      if(!consistent())throw new Error('导出期间 UMAP 门或视图已改变，请重新导出');
      parts.push(`<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" fill="#ffffff" stroke="#bdcad5" stroke-width="1"/>`,
        `<text x="${n.x+12}" y="${n.y+22}" font-size="13" fill="#20333f">${esc((n.label||'UMAP').slice(0,34))}</text>`,
        `<text x="${n.x+12}" y="${n.y+37}" font-size="10" fill="#20333f">${esc('UMAP1 × UMAP2'+(n.stale?' · 历史结果':''))}</text>`,
        `<image x="${n.x+1}" y="${n.y+43}" width="242" height="232" xlink:href="${image.toDataURL('image/png')}"/>`,
        `<text x="${n.x+12}" y="${n.y+n.height-13}" font-size="10" fill="#475d6c">${esc(number(n.count,0)+' UMAP events')}</text>`);
      await yieldUI();continue;
    }
    const pop=n.populationId||n.id,g=plan.gates.find(g=>g.id===pop),row=result.counts.find(r=>r.id===pop),v=n.view||definitionView(g),preview=n.preview||{parent:pop,gateId:null,overlayGateIds:null},active=n.id===activeId;
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" fill="#ffffff" stroke="${active?'#0074a6':'#bdcad5'}" stroke-width="${active?2:1}"/>`,
      `<text x="${n.x+12}" y="${n.y+22}" font-size="13" fill="#20333f">${esc(((['view','root-view'].includes(n.kind)?(n.name||name(pop)):name(pop))).slice(0,32))}</text>`,
      `<text x="${n.x+12}" y="${n.y+37}" font-size="10" fill="#475d6c">${esc(displayAxis(v))}</text>`,
      `<text x="${n.x+12}" y="${n.y+n.height-13}" font-size="10" fill="#475d6c">${esc(number(row?.count,0)+' events')}</text>`,
      `<text x="${n.x+n.width-12}" y="${n.y+n.height-13}" font-size="10" fill="#475d6c" text-anchor="end">${esc(percent(row?.percent_parent)+' parent')}</text>`);
    if(n.kind==='root'||n.kind==='root-view'||g){
      const data=await analysisRequest('view',{sampleId:source.id,plan,parent:preview.parent,x:v.x,y:v.type==='histogram'?v.x:v.y,statGate:pop,statChannel:v.x});
      if(!consistent())throw new Error('导出期间分组、门或坐标视图已改变，请重新导出');
      const image=document.createElement('canvas');image.width=242;image.height=232;
      const pc=image.getContext('2d'),opts=plotOptions(data,{xRange:contextualRange(source,plan,v.x,v.ranges),yRange:contextualRange(source,plan,v.y||v.x,v.ranges),xTransform:contextualTransform(source,plan,v.x),yTransform:contextualTransform(source,plan,v.y||v.x),xLabel:channelLabelFor(source,plan,v.x),yLabel:v.type==='histogram'?'':channelLabelFor(source,plan,v.y),type:v.type,colormap:v.colormap||state.ui.colormap,dotPalette:v.dotPalette||'blue',linePalette:v.linePalette||'auto',densityStyle:densityStyle(v.densityStyle),histMode:v.histMode||state.ui.histMode,title:'',subtitle:'',compact:true,preview:{fillSpace:true},dark:false,highlight:null});
      const map=Plot.draw(pc,242,232,opts);
      contextualGates(pc,map,{gate:preview.parent,x:v.x,y:v.y,type:v.type,ranges:v.ranges},source,plan,data,{onlyGate:preview.gateId,gateIds:preview.overlayGateIds,ownGateId:preview.ownGateId||null,labels:true,labelFont:15,themeDark:false});
      parts.push(`<image x="${n.x+1}" y="${n.y+43}" width="242" height="232" xlink:href="${image.toDataURL('image/png')}"/>`);
    }else{
      parts.push(`<text x="${n.x+30}" y="${n.y+110}" font-size="19" fill="#475d6c">NOT</text>`,
        `<text x="${n.x+30}" y="${n.y+134}" font-size="11" fill="#475d6c">${esc((g?.refs||[]).join(', ').slice(0,32))}</text>`);
    }
    await yieldUI();
  }
  parts.push('</g></svg>');
  if(!consistent())throw new Error('导出期间分组、门或坐标视图已改变，请重新导出');
  download(parts.join('\n'),'image/svg+xml;charset=utf-8',safeFilename()+'_gating_tree.svg');
}

let savedReportSerial=0;
function newSavedReportId(){
 try{if(globalThis.crypto?.randomUUID)return 'saved-'+globalThis.crypto.randomUUID();}catch{}
 return 'saved-'+Date.now().toString(36)+'-'+(++savedReportSerial).toString(36)+'-'+Math.random().toString(36).slice(2);
}
function savedSourceIds(saved){
 const sources=new Set((saved.workspace?.entries||[]).map(entry=>entry.sourceId));
 // Panels, layout figures and merge rows use logical entries. UMAP runs
 // additionally reference physical sources and their exact event order.
 for(const run of saved.embeddings||[]){
  if(run.sourceId)sources.add(run.sourceId);
  for(const source of run.sources||[])if(source.id)sources.add(source.id);
  for(const row of run.entries||[])if(row.sourceId)sources.add(row.sourceId);
 }
 return sources;
}
function safeScriptJson(value){return JSON.stringify(value).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');}
function savedHtml(saved,samples,archive){
 const sources=new Map(samples.map(src=>[html(src.id),src])),blocks=importController?.getBlocks()||{},present=new Set();
 // Match only the inert event script blocks generated by the builder; source
 // names and the saved JSON are not interpolated into a regular expression.
 let output=initialDocument().replace(/<script id="events-([^"]+)" type="application\/octet-stream">[\s\S]*?<\/script>/g,(match,id)=>{
  const src=sources.get(id);
  if(!src)return '';
  if(present.has(src.id))throw new Error('重复的内嵌事件块：'+src.name);
  present.add(src.id);return match;
 });
 const added=[];
 for(const src of samples){
  if(present.has(src.id))continue;
  const id='events-'+src.id,value=blocks[src.id]||$(id)?.textContent;
  if(!value||!/^[A-Za-z0-9+/=\s]+$/.test(value))throw new Error('内嵌事件块缺失或无效：'+src.name);
  added.push('<script id="'+html(id)+'" type="application/octet-stream">'+value+'<'+ '/script>');
 }
 if(added.length){const marker='<script id="facs-engine">';if(!output.includes(marker))throw new Error('工作台模板缺失事件插入位置');output=output.replace(marker,()=>added.join('\n')+'\n'+marker);}
 const safeSamples=archive?samples:samples.map(src=>({
  ...src,
  source:{...(src.source||{}),path:'',relativePath:''}
 }));
 const savedMeta={...meta,samples:safeSamples,report_id:newSavedReportId()};
 if(!archive){
  // Failed builder inputs, and unstructured warnings for omitted sources, may
  // contain original filenames/paths. Retained sample metadata keeps its own warnings.
  savedMeta.failures=[];
  if(sources.size!==meta.samples.length)savedMeta.warnings=(meta.warnings||[]).filter(note=>samples.some(src=>String(note).startsWith(src.id+':')));
 }
 for(const [pattern,value] of [[/(<script id="facs-state" type="application\/json">)[\s\S]*?(<\/script>)/,saved],[/(<script id="facs-meta" type="application\/json">)[\s\S]*?(<\/script>)/,savedMeta]]){
  if(!pattern.test(output))throw new Error('工作台模板缺失保存区块');
  output=output.replace(pattern,(_,start,end)=>start+safeScriptJson(value)+end);
 }
 return output;
}
function defaultSaveName(){
 const date=new Date();
 const day=[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
 return (meta.title==='FlowLens · 流镜'?'FlowLens':safeFilename())+'_'+day;
}
function workbenchFilename(archive){
 const value=($('save-name')?.value||'').trim().replace(/\.html?$/i,'')
   .replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').replace(/[. ]+$/,'');
 const name=value||defaultSaveName();
 return name+(archive?'_archive':'')+'.html';
}
function saveWorkbench(archive=false){
 const saved=snapshot(),ids=savedSourceIds(saved),samples=archive?meta.samples.slice():meta.samples.filter(src=>ids.has(src.id));
 const omitted=meta.samples.length-samples.length,batch=importController?.getProgress?.(),notes=[];
 if(omitted)notes.push(`精简副本将省略 ${omitted} 份未被当前样本、图板或降维分析引用的来源及事件。若要保留全部来源，请选“完整归档 HTML”。`);
 if(batch&&batch.imported<batch.total)notes.push(`该批已导入 ${batch.imported}/${batch.total} 个文件。未完成或失败的文件不会写入 HTML，重新打开后不能接续这次导入。`);
 if((notes.length||archive)&&typeof window.confirm==='function'&&!window.confirm((notes.length?notes.join('\n\n'):'将完整报告和所有事件来源打包，包括样本栏已移除、但仍留在报告来源库中的文件。')+'\n\n继续保存？')){message('已取消保存');return;}
 const output=savedHtml(saved,samples,archive);
 // Let the pending draft finish first so it cannot immediately replace the download status.
 flushDraft();
 download(output,'text/html;charset=utf-8',workbenchFilename(archive));
 setSaveStatus('download',`已生成 HTML 下载 · ${samples.length} 份事件来源`+(omitted?` · 已省略 ${omitted} 份未引用来源`:'')+'；请确认下载已保留',Date.now());
}
function closeExports(){
 const panel=$('export-panel');
 if(panel.hidePopover)panel.hidePopover();else panel.classList.remove('fallback-open');
}
async function exportAction(kind){try{
 closeExports();
 if(kind==='plan')download(JSON.stringify(buildPlan(),null,2),'application/json',safeFilename()+'_plan.json');
 else if(kind==='workspace')download(JSON.stringify(WS.bundle(snapshot(),meta,{version:2}),null,2),'application/json',safeFilename()+'_workspace.json');
 else if(kind==='html'||kind==='html-archive')saveWorkbench(kind==='html-archive');
 else if(kind==='csv'||kind==='csv-full')await exportTable(kind);else if(kind==='strategy')await exportStrategy();else await exportFigure(kind);
}catch(e){const reason='导出失败：'+e.message;message(reason,true);ioFeedback(reason,true);}}
function sourceText(value,fallback='—'){if(value===null||value===undefined)return fallback;const text=String(value).trim();return text||fallback;}
function sourceNumber(value,fallback='—'){if(value===null||value===undefined||value==='')return fallback;const n=Number(value);return Number.isFinite(n)?n.toLocaleString('zh-CN',{maximumFractionDigits:4}):sourceText(value);}
function sourceBytes(value){const n=Number(value);if(!Number.isFinite(n)||n<0)return '—';if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';return (n/1048576).toFixed(2)+' MB';}
function sourceTimeText(value){const text=sourceText(value,'');if(!text)return '—';const d=new Date(text);return Number.isNaN(d.getTime())?text:d.toLocaleString('zh-CN',{hour12:false});}
function sourceDateText(value){
 const text=sourceText(value,'');if(!text)return '';
 const months={jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12'};
 let m=/^(\d{1,2})[-\/ ]([A-Za-z]{3,})[-\/ ](\d{4})$/.exec(text);
 if(m){const mon=months[m[2].slice(0,3).toLowerCase()];if(mon)return m[3]+'-'+mon+'-'+m[1].padStart(2,'0');}
 m=/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/.exec(text);
 if(m)return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
 const d=new Date(text);
 if(!Number.isNaN(d.getTime()))return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 return text;
}
function sourceCompensationText(){const c=state.plan.compensation;if(c==='none')return '未启用';if(c==='embedded')return '内嵌矩阵';if(c&&typeof c==='object'&&Array.isArray(c.detectors))return '自定义矩阵 · '+c.detectors.length+' 通道';return sourceText(c);}
function sourceStateText(){const value=state.plan.data_state||'uncompensated';return value==='uncompensated'?'未补偿':value==='already_compensated'?'数据已补偿':sourceText(value);}
function sourceFactCard(label,value){return `<div class="source-fact"><span class="source-fact-label">${html(label)}</span><span class="source-fact-value">${html(sourceText(value))}</span></div>`;}
function sourceFactRow(label,value){return `<div class="source-fact-row"><dt>${html(label)}</dt><dd>${html(sourceText(value))}</dd></div>`;}
function sourceScaleText(pne){if(!Array.isArray(pne)||pne.length<2)return '—';const a=Number(pne[0]),b=Number(pne[1]);if(!a&&!b)return '线性';return sourceText(pne.join(', '));}
function sourceFilterText(channel,acqChannel){const raw=sourceText(acqChannel?.pnf??channel?.pnf,'');if(raw)return raw;const center=channel?.filterCenterNm??acqChannel?.filterCenterNm;return center!==null&&center!==undefined&&center!==''?center+' nm':'—';}
function sourceSampleHtml(s){
 const acq=s.acquisition&&typeof s.acquisition==='object'?s.acquisition:null;
 const acqChannels=Array.isArray(acq?.channels)?acq.channels:[];
 const acqByPnn=new Map(acqChannels.filter(c=>c&&c.pnn).map(c=>[c.pnn,c]));
 const columns=(s.channels||[]).map(channel=>{const acqChannel=acqByPnn.get(channel.pnn)||{};return {channel,acqChannel};});
 const facts=[];
 if(acq){
  const machine=[sourceText(acq.cytometer,''),sourceText(acq.cytometerConfig,'')].filter(Boolean).join(' · ');
  if(machine)facts.push(['仪器',machine]);
  const dateText=sourceDateText(acq.date);
  const begin=sourceText(acq.beginTime,''),end=sourceText(acq.endTime,'');
  const timeRange=begin||end?(begin||'—')+(end?' – '+end:''):'';
  const captured=[dateText,timeRange].filter(Boolean).join(' ');
  if(captured)facts.push(['采集时间',captured]);
  if(sourceText(acq.timestep,''))facts.push(['时间步长',acq.timestep]);
  if(sourceText(acq.creator,''))facts.push(['采集软件',acq.creator]);
  if(sourceText(acq.operator,''))facts.push(['操作者',acq.operator]);
  if(sourceText(acq.experiment,''))facts.push(['实验名称',acq.experiment]);
  if(sourceText(acq.tube,''))facts.push(['样本 / 管',acq.tube]);
  if(sourceText(acq.threshold,''))facts.push(['阈值',acq.threshold]);
  if(sourceText(acq.settings,''))facts.push(['设置',acq.settings]);
  const format=[sourceText(acq.datatype,''),sourceText(acq.byteord,'')].filter(Boolean).join(' · ');
  if(format)facts.push(['数据格式',format]);
 }
 if(s.source&&Number.isFinite(Number(s.source.size)))facts.push(['文件大小',sourceBytes(s.source.size)]);
 const spill=s.spillover&&Array.isArray(s.spillover.detectors)?s.spillover.detectors.length:0;
 facts.push(['内嵌补偿矩阵',spill?spill+' 通道':'无']);
 if(s.event_count<s.total_count)facts.push(['抽样','固定种子抽样 · '+nf.format(s.event_count)+' / '+nf.format(s.total_count)]);
 const path=sourceText(s.source?.path,'')||sourceText(s.source?.relativePath,'');
 if(path)facts.push(['文件路径',path]);
 if(sourceText(s.source?.sha256,''))facts.push(['SHA-256',sourceText(s.source.sha256).slice(0,16)+'…']);
 const factsHtml=facts.length?`<dl class="source-facts">${facts.map(([label,value])=>sourceFactRow(label,value)).join('')}</dl>`:'';
 const lasers=Array.isArray(acq?.lasers)?acq.lasers.filter(l=>l&&(sourceText(l.name,'')||sourceText(l.delay,'')||sourceText(l.asf,''))):[];
 const lasersHtml=lasers.length?`<div class="source-lasers" aria-label="激光器参数">${lasers.map((laser,i)=>{const parts=[sourceText(laser.name,'激光 '+(i+1))];if(sourceText(laser.delay,''))parts.push('延迟 '+laser.delay);if(sourceText(laser.asf,''))parts.push('ASF '+laser.asf);return `<span class="source-laser">${html(parts.join(' · '))}</span>`;}).join('')}</div>`:'';
 const rows=columns.map(({channel,acqChannel})=>{
  const bits=acqChannel.pnb??acqChannel.bits;
  const dtype=channel.dtype?String(channel.dtype):'';
  const sub=[dtype,bits?bits+'-bit':''].filter(Boolean).join(' · ');
  const pns=sourceText(channel.pns??acqChannel.pns,'');
  return `<tr><td><span class="source-channel-name">${html(sourceText(channel.pnn))}</span>${sub?`<span class="source-channel-sub">${html(sub)}</span>`:''}</td><td>${html(pns)}</td><td class="num">${html(sourceText(acqChannel.pnv))}</td><td class="num">${html(sourceNumber(acqChannel.png))}</td><td class="num">${html(sourceNumber(channel.range??acqChannel.pnr))}</td><td class="num">${html(sourceScaleText(acqChannel.pne))}</td><td>${html(sourceFilterText(channel,acqChannel))}</td></tr>`;
 }).join('');
 const channelHtml=rows?`<div class="source-table-wrap"><table class="source-channels"><thead><tr><th>通道</th><th>标记</th><th class="num">电压</th><th class="num">增益</th><th class="num">量程</th><th class="num">刻度 (PnE)</th><th>滤光片</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<p class="source-empty">此样本没有通道信息。</p>';
 const rawPayload={acquisition:s.acquisition||null,spillover:s.spillover||null,labels:s.labels||null,channels:(s.channels||[]).map(c=>c)};
 const rawHtml=`<details class="source-raw"><summary>原始元数据 JSON</summary><pre>SHA256 ${html(sourceText(s.source?.sha256))}\n${html(JSON.stringify(rawPayload,null,2))}</pre></details>`;
 const warnings=(s.warnings||[]).map(w=>`<p class="form-error">${html(w)}</p>`).join('');
 const note=acq?'':'<p class="source-empty">此样本未保存采集元数据（仪器、电压等）。</p>';
 const machine=acq?sourceText(acq.cytometer,''):'';
 const detail=`<div class="source-detail-head"><span class="source-sample-name">${html(s.name)}</span><span class="source-sample-meta">${nf.format(s.event_count)} / ${nf.format(s.total_count)} 事件${machine?' · '+html(machine):''}</span></div><div class="source-sample-body">${note}${factsHtml}${lasersHtml}${channelHtml}${rawHtml}${warnings}</div>`;
 const meta=`${nf.format(s.event_count)} 事件${machine?' · '+html(machine):''}`;
 return {detail,meta};
}
function sourceDialog(){
 const sampled=meta.samples.filter(s=>s.event_count<s.total_count);
 const embedded=meta.samples.reduce((a,s)=>a+s.event_count,0),total=meta.samples.reduce((a,s)=>a+s.total_count,0);
 const summary=[sourceFactCard('样本',meta.samples.length+' 个'),sourceFactCard('内嵌 / 原始事件',nf.format(embedded)+' / '+nf.format(total)),sourceFactCard('抽样',sampled.length?sampled.length+' 个样本经过固定种子抽样':'全部样本全量内嵌'),sourceFactCard('当前补偿',sourceCompensationText()),sourceFactCard('数据状态',sourceStateText()),sourceFactCard('强度空间',statSpace()),sourceFactCard('生成时间',sourceTimeText(meta.created_utc))].join('');
 const warnings=(meta.warnings||[]).map(w=>`<p>${html(w)}</p>`).join('');
 const failures=(meta.failures||[]).length?`<p class="form-error">部分输入失败：${html(JSON.stringify(meta.failures))}</p>`:'';
 const details=meta.samples.map(sourceSampleHtml);
 const nav=meta.samples.map((s,index)=>`<button type="button" class="source-sample-tab${index===0?' active':''}" data-source-sample="${index}" aria-pressed="${index===0?'true':'false'}" title="${html(s.name)}"><span class="source-tab-index">${String(index+1).padStart(3,'0')}</span><span class="source-tab-name">${html(s.name)}</span><span class="source-tab-meta">${details[index].meta}</span></button>`).join('');
 const browser=meta.samples.length?`<div class="source-browser"><div class="source-sample-nav" role="group" aria-label="样本列表">${nav}</div><div class="source-sample-detail" id="source-sample-detail" role="region" aria-label="样本采集元数据"></div></div>`:'<p class="source-empty">此报告没有样本。</p>';
 $('source-content').innerHTML=`<div class="source-summary">${summary}</div><div class="source-conventions"><p>每个门和统计使用全部内嵌事件；抽样样本的数字是估计。需要正式全量结果时，导出全部分组方案，再运行 <code>facs.py workspace-analyze</code>，按每个条目的来源和所属组分别复算。当前组 plan.json 仅适用于该组列出的原 FCS，原始文件不会被修改。</p><p>raw 是 FlowKit 采集预处理后的值；强度使用 ${html(statSpace())} 空间，不在 Logicle 显示坐标上算 MFI。</p><p>所有脚本和事件内嵌，不上传、不依赖 CDN。HTML 包含事件数据，分享该文件即分享数据。</p></div>${warnings}${failures}<div class="source-section-head"><strong>样本与采集元数据</strong><span>${meta.samples.length} 个样本 · 左侧点选切换</span></div>${browser}`;
 if(meta.samples.length){
  const detail=$('source-sample-detail');
  const buttons=[...$('source-content').querySelectorAll('.source-sample-tab')];
  const select=index=>{
   const item=meta.samples[index];if(!item)return;
   detail.innerHTML=details[index].detail;
   for(const button of buttons){const active=Number(button.getAttribute('data-source-sample'))===index;button.classList.toggle('active',active);button.setAttribute('aria-pressed',active?'true':'false');}
  };
  buttons.forEach(button=>button.addEventListener('click',()=>select(Number(button.getAttribute('data-source-sample')))));
  select(0);
 }
 $('source-dialog').showModal();
}
document.addEventListener('command',e=>{if(e.command==='--copy-tsv')exportTable('copy');},true);
let editingGroupId=null,editingEntryId=null;
// A plain single selection follows the active sample when the pager or a
// panel selects another entry. A deliberate multi-selection is left intact.
function followActiveSample(previousId,nextId){const selection=state.ui.sampleSelection||[];if(selection.length<=1&&(!selection.length||selection[0]===previousId)){state.ui.sampleSelection=[nextId];state.ui.sampleAnchor=nextId;}}
// Every group keeps its own plot board (layout + panels + active panel). Before
// this, switching to another group's sample collapsed a 9-panel board into a
// single plot and coming back never restored it. The snapshot is stored on the
// way out and re-applied on the way in; a group without one starts as today's
// single panel. Boards live in state.ui, so drafts and saves carry them.
function plotBoards(){return state.ui.plotBoards||=( {});}
function boardSnapshot(){const b=state.ui.plotBoard;return b?{layout:b.layout,panels:clone(b.panels||[]),activePanelId:b.activePanelId||null}:null;}
function rememberGroupBoard(groupId){if(!groupId)return;const snap=boardSnapshot();if(snap)plotBoards()[groupId]=snap;}
function applyGroupBoard(groupId,fallbackCfg){
 const saved=groupId?plotBoards()[groupId]:null;
 if(saved&&Array.isArray(saved.panels)&&saved.panels.length){state.ui.plotBoard=globalThis.FacsPlotBoard.normalizeBoard(clone(saved));return true;}
 state.ui.plotBoard=globalThis.FacsPlotBoard.normalizeBoard({layout:'single',panels:[{id:'panel-1',config:fallbackCfg}],activePanelId:'panel-1'});
 return false;
}
// A restored group board may already show the sample that was just clicked.
// Activating that panel keeps its own axes/gate and leaves the other stored
// panels untouched; syncPanel(true) would overwrite the active panel.
function focusPanelShowingSample(entryId){
 const board=state.ui.plotBoard;if(!board||!entryId)return false;
 const panel=(board.panels||[]).find(p=>p.config?.entryId===entryId);if(!panel)return false;
 board.activePanelId=panel.id;
 try{boardController?.activatePanel?.(panel.id);}catch{}
 return true;
}
function isolateGroupUi(fromGroup){
 const cfg=emptyPanelActive()?null:capturePlot();
 closeBoardFocus();panelReplyCache.clear();state.ui.panelHistory=[];
 // The 组图 editor is per-group and renders the active group's own layout; keep
 // it open (and keep each group's tuned view mode) when the sample switches
 // groups, instead of dropping back to 圈门树 and the template-only view.
 // Stay in the selected task. Group-specific panels are rebound below.
 if(!['strategy','batch','table','stats','merged','layout'].includes(state.ui.drawer))state.ui.drawer='strategy';
 delete state.ui.activeViewId;
 state.ui.sampleSelection=[state.ui.sampleId].filter(Boolean);
 state.ui.sampleAnchor=state.ui.sampleId||null;
 const search=$('sample-search');if(search)search.value='';
 const target=WS.activeGroup(state).id;
 if(fromGroup&&fromGroup!==target)rememberGroupBoard(fromGroup);
 applyGroupBoard(target,cfg);
 syncHistoryButtons();
}
function switchSample(id,preserveSelection=false){if(state.ui.noSample){state.ui.noSample=false;const pane=populationsPane();if(pane)pane.hidden=false;if(emptyWorkspaceMarkup)$('empty-workspace').innerHTML=emptyWorkspaceMarkup;}if(state.ui.noSample===false&&id===state.ui.sampleId&&!emptyPanelActive()){if(!preserveSelection){state.ui.sampleSelection=[id];state.ui.sampleAnchor=id;}persist();refresh();return;}if(emptyPanelActive()){if(!preserveSelection){state.ui.sampleSelection=[id];state.ui.sampleAnchor=id;}const fromGroup=WS.activeGroup(state).id;WS.activate(state,meta,id);if(WS.activeGroup(state).id!==fromGroup)isolateGroupUi(fromGroup);delete state.ui.recentPlotSource;renderBlankPanel();persist();return;}const current=capturePlot();if(boardController?.activePanel()?.config&&allSamples().find(e=>e.id===id)?.groupId===current.groupId){if(!preserveSelection){state.ui.sampleSelection=[id];state.ui.sampleAnchor=id;}return boardController.selectSample(boardController.activePanel().id,id);}if(['umap','subset'].includes(current.kind)&&sampleChoices(current).some(c=>c.entryId===id)){if(!preserveSelection){state.ui.sampleSelection=[id];state.ui.sampleAnchor=id;}loadPanel(changePanelSample(current,id),boardController?.activePanel());return;}if(activeUmapView)leaveUmapMode();if(!preserveSelection){state.ui.sampleSelection=[id];state.ui.sampleAnchor=id;}const fromGroup=WS.activeGroup(state).id;WS.activate(state,meta,id);if(WS.activeGroup(state).id!==fromGroup)isolateGroupUi(fromGroup);draft=[];hover=null;drag=null;reply=null;mapping=null;++drawerSeq;if(!focusPanelShowingSample(state.ui.sampleId))syncPanel(true);persist();refresh();}
function groupDialog(id=null){editingGroupId=id;$('group-title').textContent=id?'重命名分组':'新增分组';$('group-name').value=id?state.workspace.groups.find(g=>g.id===id).name:'分组 '+(state.workspace.groups.length+1);$('group-error').textContent='';$('group-dialog').showModal();}
function sampleDialog(id=state.ui.sampleId){editingEntryId=id;const entry=allSamples().find(s=>s.id===id);if(!entry)return;$('sample-name').value=entry.name;$('sample-group').innerHTML=state.workspace.groups.map(g=>`<option value="${html(g.id)}">${html(g.name)}</option>`).join('');$('sample-group').value=entry.groupId;$('sample-source-note').textContent='原始来源：'+(entry.source?.path||entry.sourceId);$('sample-error').textContent='';$('sample-dialog').showModal();}
function copySample(id=state.ui.sampleId){try{const before=snapshot(),copy=WS.duplicateEntry(state,meta,id);state.ui.sampleSelection=[copy.id];state.ui.sampleAnchor=copy.id;WS.activate(state,meta,copy.id);reply=null;mapping=null;draft=[];hover=null;commit(before,'已复制为 '+copy.name+'；新分组可独立圈门，事件数据未复制');}catch(e){message(e.message,true);}}
function copySelectedSamples(){const selected=selectedSampleIds();if(!selected.length){message('请先选择要复制的样本',true);return;}if(selected.length===1){copySample(selected[0]);return;}const before=snapshot();try{WS.saveActive(state);const entries=selected.map(id=>allSamples().find(s=>s.id===id)),byGroup=new Map(),copies=[];for(const entry of entries){let target=byGroup.get(entry.groupId);if(!target){const first=WS.duplicateEntry(state,meta,entry.id);copies.push(first);target=first.groupId;byGroup.set(entry.groupId,target);const sourceName=entry.groupName;WS.renameGroup(state,target,sourceName+' 副本');}else copies.push(WS.duplicateEntry(state,meta,entry.id,{groupId:target}));}state.ui.sampleSelection=copies.map(e=>e.id);state.ui.sampleAnchor=copies[0].id;WS.activate(state,meta,copies[0].id);reply=null;mapping=null;draft=[];hover=null;commit(before,'已复制 '+copies.length+' 个分析样本到 '+byGroup.size+' 个独立分组；原门与原事件不变');}catch(e){state=before;WS.bind(state,meta);message(e.message,true);refresh();}}
// Sample/group gestures are independent of plot drags and mutate only on release.
function batchMoveSamples(ids,targetId,primaryId){
  const entries=allSamples(),target=state.workspace.groups.find(g=>g.id===targetId),moving=[...new Set(ids)].map(id=>entries.find(e=>e.id===id));
  if(!target||!moving.length||moving.some(e=>!e)||moving.every(e=>e.groupId===targetId))return false;
  const before=snapshot(),active=moving.some(e=>e.id===state.ui.sampleId)?state.ui.sampleId:moving.find(e=>e.id===primaryId)?.id||moving[0].id;
  try{
    for(const entry of moving)WS.moveEntry(state,meta,entry.id,targetId);
    const fromGroup=WS.activeGroup(state).id;
    WS.activate(state,meta,active);WS.setCollapsed(state,targetId,false);
    if(WS.activeGroup(state).id!==fromGroup)isolateGroupUi(fromGroup);
    reply=null;mapping=null;draft=[];hover=null;drag=null;++drawerSeq;
    commit(before,'已将 '+moving.length+' 个样本移入 '+target.name+'；使用目标组方案');
    focusGroupControl(active,'sampleDrag');return true;
  }catch(e){state=before;WS.bind(state,meta);refresh();message(e.message,true);return false;}
}
// Samples can be reordered inside one group and moved across groups in the
// same drag. Group changes go through the workspace (plan/view context), then
// the shared entries array is rewritten so every list and batch follows.
function moveSamplesOrdered(ids,targetId,beforeId=null){
 const entries=state.workspace.entries,target=state.workspace.groups.find(g=>g.id===targetId);
 const movingIds=[...new Set(ids)].filter(id=>entries.some(entry=>entry.id===id));
 if(!target||!movingIds.length||(beforeId&&movingIds.includes(beforeId)))return false;
 const moving=entries.filter(entry=>movingIds.includes(entry.id));
 const before=snapshot(),active=moving.some(entry=>entry.id===state.ui.sampleId)?state.ui.sampleId:moving[0].id;
 try{
  const changedGroup=moving.some(entry=>entry.groupId!==targetId);
  const rest=entries.filter(entry=>!movingIds.includes(entry.id));
  let index=beforeId?rest.findIndex(entry=>entry.id===beforeId):-1;
  if(beforeId&&(index<0||rest[index].groupId!==targetId))return false;
  if(index<0){let last=-1;for(let i=0;i<rest.length;i++)if(rest[i].groupId===targetId)last=i;index=last>=0?last+1:rest.length;}
  rest.splice(index,0,...moving);
  if(!changedGroup&&rest.every((entry,i)=>entry===entries[i]))return false;
  const fromGroup=WS.activeGroup(state).id;
  for(const entry of moving)WS.moveEntry(state,meta,entry.id,targetId);
  entries.splice(0,entries.length,...rest);
  WS.activate(state,meta,active);WS.setCollapsed(state,targetId,false);
  if(WS.activeGroup(state).id!==fromGroup)isolateGroupUi(fromGroup);
  reply=null;mapping=null;draft=[];hover=null;drag=null;++drawerSeq;
  commit(before,changedGroup?'已移动 '+moving.length+' 个样本到 '+target.name:'已调整 '+moving.length+' 个样品的顺序');
  focusGroupControl(active,'sampleDrag');return true;
 }catch(e){state=before;WS.bind(state,meta);refresh();message(e.message,true);return false;}
}
function moveEntryBefore(id,beforeId=null){
  const entries=state.workspace.entries,from=entries.findIndex(e=>e.id===id);
  if(from<0||id===beforeId)return false;
  const moving=entries[from],rest=entries.filter(e=>e.id!==id),index=beforeId===null?rest.length:rest.findIndex(e=>e.id===beforeId);
  if(index<0)return false;
  rest.splice(index,0,moving);
  if(rest.every((entry,i)=>entry===entries[i]))return false;
  const before=snapshot();
  entries.splice(0,entries.length,...rest);
  commit(before,'样本顺序已更新');sampleRows();return true;
}
function reorderSampleGroup(id,beforeId=null){
  const groups=state.workspace.groups,group=groups.find(g=>g.id===id);if(!group||id===beforeId)return false;
  const ordered=groups.filter(g=>g.id!==id),index=beforeId===null?ordered.length:ordered.findIndex(g=>g.id===beforeId);if(index<0)return false;
  ordered.splice(index,0,group);if(ordered.every((g,i)=>g===groups[i]))return false;
  const before=snapshot();groups.splice(0,groups.length,...ordered);
  commit(before,'分组顺序已更新');focusGroupControl(id,'groupDrag');return true;
}
function sampleListDropTarget(gesture){
  const list=$('sample-list'),box=list.getBoundingClientRect(),x=gesture.x,y=gesture.y;
  if(x<box.left||x>box.right||y<box.top||y>box.bottom)return null;
  if(gesture.kind==='sample'){
    // A row under the pointer defines both the target group and the insertion
    // point, so samples can be reordered inside their current group as well as
    // moved into another one. Dropping above/below a row inserts there.
    const hit=document.elementFromPoint(x,y);
    const item=hit?.closest?.('.sample-item[data-entry]');
    if(item&&list.contains(item)&&gesture.ids.includes(item.dataset.entry))return null;
    if(item&&list.contains(item)){
      const group=item.closest('.sample-group')?.dataset.group;
      if(!group)return null;
      const rect=item.getBoundingClientRect();
      let beforeId=item.dataset.entry;
      if(y>=(rect.top+rect.bottom)/2){
        const rows=[...item.parentElement.querySelectorAll('[data-entry]')];
        const next=rows[rows.indexOf(item)+1];
        beforeId=next?next.dataset.entry:null;
      }
      return {id:group,beforeId};
    }
    const group=hit?.closest?.('[data-group-tail]');
    if(group&&list.contains(group))return {id:group.dataset.groupTail,beforeId:null};
    const groupBox=hit?.closest?.('.sample-group');
    if(groupBox&&list.contains(groupBox))return {id:groupBox.dataset.group,beforeId:null};
    return null;
  }
  const groups=Array.from(list.querySelectorAll('.sample-group'));
  let node=document.elementFromPoint(x,y)?.closest('.sample-group');
  if(!node||!list.contains(node)){
    const last=groups.at(-1);if(gesture.kind!=='group'||!last||y<last.getBoundingClientRect().bottom)return null;node=last;
  }
  const id=node.dataset.group;
  if(id===gesture.id)return null;
  const rect=node.getBoundingClientRect(),after=y>=(rect.top+rect.bottom)/2;
  return {id,after};
}
function paintSampleListDrag(){
  const d=sampleListDrag;if(!d?.started)return;
  const list=$('sample-list');
  for(const node of list.querySelectorAll('.sample-group')){
    node.classList.toggle('sample-drop-target',d.kind==='sample'&&d.target?.id===node.dataset.group);
    node.classList.toggle('group-drag-source',d.kind==='group'&&d.id===node.dataset.group);
  }
  for(const node of list.querySelectorAll('[data-entry]'))node.classList.toggle('sample-drag-source',d.kind==='sample'&&d.ids.includes(node.dataset.entry));
  d.preview.style.left=(d.x+13)+'px';d.preview.style.top=(d.y+13)+'px';
  if(d.kind==='group'&&d.target){
    const node=Array.from(list.querySelectorAll('.sample-group')).find(el=>el.dataset.group===d.target.id);
    if(node){const r=node.getBoundingClientRect(),box=list.getBoundingClientRect();d.marker.style.top=((d.target.after?r.bottom:r.top)-box.top+list.scrollTop)+'px';if(d.marker.parentElement!==list)list.append(d.marker);d.marker.hidden=false;return;}
  }
  if(d.kind==='sample'&&d.target&&d.target.id){
    const box=list.getBoundingClientRect(),rows=[...list.querySelectorAll('[data-entry]')];
    const anchor=d.target.beforeId?rows.find(row=>row.dataset.entry===d.target.beforeId):null;
    if(anchor){
      d.marker.style.top=(anchor.getBoundingClientRect().top-box.top+list.scrollTop-1)+'px';
      if(d.marker.parentElement!==list)list.append(d.marker);d.marker.hidden=false;return;
    }
    // Appending: draw the line after the last row of the target group.
    const group=Array.from(list.querySelectorAll('.sample-group')).find(el=>el.dataset.group===d.target.id);
    const last=[...group?.querySelectorAll('[data-entry]')||[]].at(-1);
    if(last){
      d.marker.style.top=(last.getBoundingClientRect().bottom-box.top+list.scrollTop-1)+'px';
      if(d.marker.parentElement!==list)list.append(d.marker);d.marker.hidden=false;return;
    }
  }
  d.marker.hidden=true;
}
function sampleListDragFrame(time){
  const d=sampleListDrag;if(!d?.started)return;
  const list=$('sample-list'),box=list.getBoundingClientRect(),edge=36,dt=d.lastTime===null?0:Math.min(40,Math.max(0,time-d.lastTime));d.lastTime=time;
  let speed=0;
  if(d.x>=box.left&&d.x<=box.right&&d.y>=box.top-12&&d.y<=box.bottom+12){
    if(d.y<box.top+edge)speed=-600*Math.min(1,(box.top+edge-d.y)/edge);
    else if(d.y>box.bottom-edge)speed=600*Math.min(1,(d.y-box.bottom+edge)/edge);
  }
  if(speed){list.scrollTop+=speed*dt/1000;d.target=sampleListDropTarget(d);paintSampleListDrag();}
  d.frame=requestAnimationFrame(sampleListDragFrame);
}
// Group chips: drag the compensation state or the gate set onto another group.
// A chip is a plan-level action, not a sample move: channels used by the gates
// (or the compensation detectors) must exist in every target entry.
let planChipDrag=null;
function groupPlanEntries(groupId){try{return WS.entries(state,meta,groupId);}catch{return [];}}
function groupPlanChannels(groupId){
 const channels=new Set();
 for(const entry of groupPlanEntries(groupId))for(const c of entry.channels||[])if(c?.pnn)channels.add(c.pnn);
 return channels;
}
function resolvedPlanChannel(plan,label){
 const target=plan?.panel?.[label];
 if(typeof target==='string')return target;
 if(target&&typeof target.channel==='string')return target.channel;
 return label;
}
function planGateChannels(plan){
 const channels=new Set();
 for(const g of plan?.gates||[]){if(g.ui_internal)continue;for(const d of g.dimensions||[])if(d&&typeof d.channel==='string')channels.add(resolvedPlanChannel(plan,d.channel));}
 return channels;
}
function groupPlanCompatibility(sourceId,targetId,kind){
 if(sourceId===targetId)return {ok:false,reason:'请拖到另一个分组上。'};
 const source=state.workspace.groups.find(g=>g.id===sourceId),target=state.workspace.groups.find(g=>g.id===targetId);
 if(!source||!target)return {ok:false,reason:'分组不存在。'};
 if(WS.usesEntryPlans(state,source)||WS.usesEntryPlans(state,target))return {ok:false,reason:'源或目标分组启用了逐样本方案，不能整组应用；请先核对圈门和补偿的共享范围。'};
 const targetEntries=groupPlanEntries(targetId),targetChannels=groupPlanChannels(targetId);
 if(kind==='gates'){
  const required=planGateChannels(source.plan);
  if(!required.size)return {ok:false,reason:'源分组没有可应用的门。'};
  const missing=[...required].filter(ch=>!targetChannels.has(ch));
  if(missing.length)return {ok:false,reason:'通道不一致：目标分组缺少 '+missing.join('、')+'，不能应用门。'};
  for(const entry of targetEntries){
   const channels=new Set((entry.channels||[]).map(c=>c.pnn));
   const absent=[...required].filter(ch=>!channels.has(ch));
   if(absent.length)return {ok:false,reason:'目标样本「'+entry.name+'」缺少通道：'+absent.join('、')+'，不能应用门。'};
  }
  return {ok:true,required:[...required]};
 }
 if(kind==='compensation'){
  const compensation=source.plan.compensation;
  if(compensation==='none'&&source.plan.data_state!=='already_compensated')return {ok:false,reason:'源分组没有已应用的补偿。'};
  if(target.plan.data_state==='already_compensated')return {ok:false,reason:'目标分组已标记为数据已补偿，不能再次应用补偿。'};
  if(compensation&&typeof compensation==='object'&&Array.isArray(compensation.detectors)){
   const missing=compensation.detectors.filter(ch=>!targetChannels.has(ch));
   if(missing.length)return {ok:false,reason:'通道不一致：目标分组缺少补偿检测器 '+missing.join('、')+'。'};
   for(const entry of targetEntries){
    const channels=new Set((entry.channels||[]).map(c=>c.pnn));
    const absent=compensation.detectors.filter(ch=>!channels.has(ch));
    if(absent.length)return {ok:false,reason:'目标样本「'+entry.name+'」缺少补偿检测器：'+absent.join('、')+'。'};
   }
  }
  if(compensation==='embedded'){
   const missing=targetEntries.filter(entry=>!entry.spillover);
   if(missing.length)return {ok:false,reason:'目标样本没有内嵌补偿矩阵：'+missing.map(entry=>entry.name).join('、')+'。'};
  }
  if(source.plan.data_state==='already_compensated'){
   const a=[...groupPlanChannels(sourceId)].sort(),b=[...targetChannels].sort();
   if(a.join('|')!==b.join('|'))return {ok:false,reason:'通道集合不一致：源 '+a.join('、')+'；目标 '+b.join('、')+'。'};
  }
  return {ok:true};
 }
 return {ok:false,reason:'未知操作。'};
}
function applyGroupPlanPart(sourceId,targetId,kind){
 const check=groupPlanCompatibility(sourceId,targetId,kind);
 if(!check.ok){message(check.reason,true);return false;}
 const source=state.workspace.groups.find(g=>g.id===sourceId),target=state.workspace.groups.find(g=>g.id===targetId);
 const before=snapshot(),previous=clone(target.plan);
 try{
  if(kind==='gates'){
   const gates=clone(source.plan.gates||[]);
   for(const g of gates)for(const d of g.dimensions||[])if(d&&typeof d.channel==='string')d.channel=resolvedPlanChannel(source.plan,d.channel);
   target.plan.gates=gates;
   target.plan.transforms={...(target.plan.transforms||{})};
   for(const channel of check.required||[])if(source.plan.transforms?.[channel])target.plan.transforms[channel]=clone(source.plan.transforms[channel]);
   const ids=new Set(['root',...gates.map(g=>g.id)]);
   target.plan.statistics=(target.plan.statistics||[]).filter(spec=>ids.has(spec.gate||'root')&&ids.has(spec.denominator||'root'));
   target.plan.plots=(target.plan.plots||[]).filter(spec=>ids.has(spec.gate||'root'));
   if(WS.activeGroup(state)?.id===target.id)state.ui.tableColumns=(state.ui.tableColumns||[]).filter(column=>ids.has(column.gate||'root')&&ids.has(column.denominator||'root'));
   WS.checkPlan(target.plan);
   if(WS.activeGroup(state)?.id===target.id)state.plan=target.plan;
   commit(before,'已把 '+gates.filter(g=>!g.ui_internal).length+' 个门应用到「'+target.name+'」');
  }else if(kind==='compensation'){
   target.plan.compensation=clone(source.plan.compensation);
   target.plan.data_state=source.plan.data_state;
   WS.checkPlan(target.plan);
   if(WS.activeGroup(state)?.id===target.id)state.plan=target.plan;
   commit(before,'已把补偿设置应用到「'+target.name+'」'+(source.plan.data_state==='already_compensated'?'；请确认目标原始数据确实已补偿':''));
  }else return false;
  return true;
 }catch(error){
  target.plan=previous;
  if(WS.activeGroup(state)?.id===target.id)state.plan=target.plan;
  message('应用失败：'+error.message,true);
  return false;
 }
}
function planChipDropGroup(x,y){
 const node=document.elementFromPoint?.(x,y)?.closest?.('.sample-group');
 return node&&$('sample-list').contains(node)?node.dataset.group||null:null;
}
function clearPlanChipDrag(){
 for(const node of document.querySelectorAll('.sample-group'))node.classList.remove('plan-chip-drop-target','plan-chip-drop-reject');
 $('sample-list').classList.remove('list-is-dragging');
}
function beginPlanChipDrag(e){
 const chip=e.target.closest?.('[data-plan-chip]');
 if(!chip||e.button!==0||e.isPrimary===false||planChipDrag)return;
 const groupId=chip.dataset.groupId,kind=chip.dataset.planChip;
 if(!groupId||!kind)return;
 e.preventDefault();e.stopPropagation();
 planChipDrag={chip,groupId,kind,pointerId:e.pointerId,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,started:false,target:null,ghost:null};
 document.addEventListener('pointermove',movePlanChipDrag,true);
 document.addEventListener('pointerup',releasePlanChipDrag,true);
 document.addEventListener('pointercancel',cancelPlanChipDrag,true);
}
function movePlanChipDrag(e){
 const d=planChipDrag;if(!d||e.pointerId!==d.pointerId)return;
 d.x=e.clientX;d.y=e.clientY;
 if(!d.started){
  if(Math.hypot(d.x-d.startX,d.y-d.startY)<4)return;
  d.started=true;d.chip.classList.add('is-dragging');d.ghost=document.createElement('div');
  d.ghost.className='sample-list-drag-preview';d.ghost.setAttribute('aria-hidden','true');
  d.ghost.textContent=d.chip.textContent.trim();document.body.append(d.ghost);$('sample-list').classList.add('list-is-dragging');
 }
 e.preventDefault();
 d.ghost.style.left=(d.x+13)+'px';d.ghost.style.top=(d.y+13)+'px';
 const targetId=planChipDropGroup(d.x,d.y);
 d.target=targetId&&targetId!==d.groupId?targetId:null;
 for(const node of document.querySelectorAll('.sample-group'))node.classList.remove('plan-chip-drop-target','plan-chip-drop-reject');
 if(d.target){
  const node=Array.from(document.querySelectorAll('.sample-group')).find(el=>el.dataset.group===d.target);
  if(node){const check=groupPlanCompatibility(d.groupId,d.target,d.kind);node.classList.add(check.ok?'plan-chip-drop-target':'plan-chip-drop-reject');}
 }
}
function finishPlanChipDrag(e,apply){
 const d=planChipDrag;if(!d||(e?.pointerId!==undefined&&e.pointerId!==d.pointerId))return false;
 planChipDrag=null;
 document.removeEventListener('pointermove',movePlanChipDrag,true);
 document.removeEventListener('pointerup',releasePlanChipDrag,true);
 document.removeEventListener('pointercancel',cancelPlanChipDrag,true);
 d.ghost?.remove();d.chip.classList.remove('is-dragging');clearPlanChipDrag();
 if(!apply||!d.started)return true;
 if(!d.target){message('请把「'+d.chip.textContent.trim()+'」拖到另一个分组；通道必须一致。',true);return true;}
 applyGroupPlanPart(d.groupId,d.target,d.kind);
 return true;
}
function releasePlanChipDrag(e){finishPlanChipDrag(e,true);}
function cancelPlanChipDrag(){finishPlanChipDrag(null,false);}
function beginSampleListDrag(e){
  if(e.button!==0||e.isPrimary===false||sampleListDrag)return;
  const grip=e.target.closest('[data-sample-drag],[data-group-drag]');
  // A sample row is a drag source in its own right: pressing anywhere on the
  // row and moving starts the same drag the left grip starts. Grip drags begin
  // at once; row drags wait for the movement threshold so a plain click still
  // selects the sample, and only claim pointer capture once the drag is real.
  const row=grip?null:e.target.closest('.sample-item[data-entry] .sample-row');
  if(!grip&&!row)return;
  const entryId=grip?(grip.dataset.sampleDrag||null):row.closest('.sample-item').dataset.entry;
  const kind=grip?.dataset.groupDrag?'group':'sample',id=grip?.dataset.groupDrag||entryId;
  const entry=kind==='sample'?allSamples().find(s=>s.id===id):null,group=state.workspace.groups.find(g=>g.id===(entry?.groupId||id));if(!group)return;
  if(grip){e.preventDefault();e.stopPropagation();}
  if(editGroupDraft)finishGroupRename();
  const chosen=new Set(selectedSampleIds()),ids=entry?(chosen.has(id)?allSamples().filter(s=>chosen.has(s.id)).map(s=>s.id):[id]):[];
  sampleListDrag={kind,id,ids,sourceGroup:group.id,pointerId:e.pointerId,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,started:false,deferred:!grip,target:null,lastTime:null,frame:null,preview:null,marker:null};
  if(grip)focusGroupControl(id,kind==='group'?'groupDrag':'sampleDrag');
  const list=$('sample-list');
  document.addEventListener('pointermove',moveSampleListDrag,true);document.addEventListener('pointerup',releaseSampleListDrag,true);document.addEventListener('pointercancel',cancelSampleListDrag,true);document.addEventListener('keydown',sampleListDragKey,true);list.addEventListener('lostpointercapture',cancelSampleListDrag);
  if(!grip)return;
  try{list.setPointerCapture(e.pointerId);}catch{ /* Document listeners retain the same cancellation path. */ }
}
function moveSampleListDrag(e){
  const d=sampleListDrag;if(!d||e.pointerId!==d.pointerId)return;
  d.x=e.clientX;d.y=e.clientY;
  if(!d.started){
    if(Math.hypot(d.x-d.startX,d.y-d.startY)<4)return;
    d.started=true;
    if(d.deferred){try{$('sample-list').setPointerCapture(d.pointerId);}catch{ /* Document listeners still track the gesture. */ }suppressSampleClick=true;}
    d.preview=document.createElement('div');d.preview.className='sample-list-drag-preview';d.preview.setAttribute('aria-hidden','true');
    d.preview.textContent=d.kind==='group'?state.workspace.groups.find(g=>g.id===d.id)?.name:d.ids.length>1?d.ids.length+' 个样本':allSamples().find(s=>s.id===d.id)?.name;
    document.body.append(d.preview);d.marker=document.createElement('div');d.marker.className='sample-group-drop-marker';d.marker.setAttribute('aria-hidden','true');d.marker.hidden=true;
    $('sample-list').classList.add('list-is-dragging');d.frame=requestAnimationFrame(sampleListDragFrame);
  }
  e.preventDefault();d.target=sampleListDropTarget(d);
  d.panel=document.elementFromPoint(d.x,d.y)?.closest?.('.board-panel')?.dataset.panelId||null;
  // A panel only accepts samples of the board's own group; an incompatible card
  // gets no drop frame, so the refusal is visible before the pointer is released.
  const dropEntry=d.panel&&d.ids?.length?allSamples().find(s=>s.id===d.ids[0]):null;
  const compatible=!d.panel||!dropEntry||panelAcceptsSample(d.panel,dropEntry);
  for(const card of document.querySelectorAll('.board-panel.sample-panel-drop'))if(card.dataset.panelId!==d.panel||!compatible)card.classList.remove('sample-panel-drop');
  if(d.panel&&compatible)document.querySelectorAll('.board-panel').forEach(card=>{if(card.dataset.panelId===d.panel)card.classList.add('sample-panel-drop');});
  paintSampleListDrag();
}
function finishSampleListDrag(e,apply=false){
  const d=sampleListDrag;if(!d||(e?.pointerId!==undefined&&e.pointerId!==d.pointerId))return false;
  if(apply&&d.started&&e){d.x=e.clientX;d.y=e.clientY;d.target=sampleListDropTarget(d);}
  sampleListDrag=null;if(d.frame!==null)cancelAnimationFrame(d.frame);
  if(d.started)setTimeout(()=>{suppressSampleClick=false;},400);else suppressSampleClick=false;
  const list=$('sample-list');document.removeEventListener('pointermove',moveSampleListDrag,true);document.removeEventListener('pointerup',releaseSampleListDrag,true);document.removeEventListener('pointercancel',cancelSampleListDrag,true);document.removeEventListener('keydown',sampleListDragKey,true);list.removeEventListener('lostpointercapture',cancelSampleListDrag);
  try{if(list.hasPointerCapture(d.pointerId))list.releasePointerCapture(d.pointerId);}catch{}
  d.preview?.remove();d.marker?.remove();list.classList.remove('list-is-dragging');
  for(const card of document.querySelectorAll('.board-panel.sample-panel-drop'))card.classList.remove('sample-panel-drop');
  for(const node of list.querySelectorAll('.sample-group,[data-entry]'))node.classList.remove('sample-drop-target','group-drag-source','sample-drag-source');
  if(apply&&d.started&&d.panel&&d.kind==='sample'&&d.ids.length){
    try{applySampleToPanel(d.panel,d.ids[0]);message('已把 '+(allSamples().find(s=>s.id===d.ids[0])?.name||'').replace(/\.fcs$/i,'')+' 放入图位');}catch(error){message(error.message,true);}
    return true;
  }
  let changed=false;
  if(apply&&d.started&&d.target){
    if(d.kind==='sample')changed=moveSamplesOrdered(d.ids,d.target.id,d.target.beforeId??null);
    else{const groups=state.workspace.groups,index=groups.findIndex(g=>g.id===d.target.id);changed=reorderSampleGroup(d.id,d.target.after?(groups[index+1]?.id??null):d.target.id);}
  }
  if(!changed)focusGroupControl(d.id,d.kind==='group'?'groupDrag':'sampleDrag');
  return true;
}
function releaseSampleListDrag(e){finishSampleListDrag(e,true);}
function cancelSampleListDrag(e){finishSampleListDrag(e,false);}
function sampleListDragKey(e){if(e.key==='Escape'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();e.stopImmediatePropagation();cancelSampleListDrag();}}
$('sample-list').onclick=e=>{if(suppressSampleClick){suppressSampleClick=false;e.preventDefault();e.stopPropagation();return;}const removeGroup=e.target.closest('[data-delete-group]');if(removeGroup){e.preventDefault();e.stopPropagation();requestGroupDeletion(removeGroup.dataset.deleteGroup);return;}const copy=e.target.closest('[data-copy-sample]'),edit=e.target.closest('[data-edit-sample]'),rename=e.target.closest('[data-inline-group-name]');if(e.target.closest('[data-sample-drag],[data-group-drag]')){e.preventDefault();e.stopPropagation();return;}if(e.target.closest('[data-inline-group-input]')){e.stopPropagation();return;}if(copy){copySample(copy.dataset.copySample);return;}if(edit){sampleDialog(edit.dataset.editSample);return;}if(rename){e.preventDefault();e.stopPropagation();beginGroupRename(rename.dataset.inlineGroupName);return;}const b=e.target.closest('[data-sample]');if(b)selectSample(b.dataset.sample,e);};
$('sample-list').addEventListener('pointerdown',beginSampleListDrag);
$('sample-list').addEventListener('pointerdown',beginPlanChipDrag);
$('sample-list').addEventListener('click',e=>{if(e.target.closest('[data-plan-chip]')){e.preventDefault();e.stopPropagation();}},true);
$('sample-list').addEventListener('dragstart',e=>{if(e.target.closest('[data-sample-drag],[data-group-drag]'))e.preventDefault();});
// Population rows use a pointer drag: native HTML5 drag on the row button is
// unreliable in Chromium once the list is re-rendered, and the tree already
// uses the same pointer pattern. Dropping on the layout canvas re-emits the
// drag payload the editor already understands.
function setupPopulationRowDrag(){
 const tree=$('gate-tree');let press=null,suppressClick=false;
 // A population row is not natively draggable (a plain click must still select
 // it), so the same highlight the native drag shows is driven from this pointer
 // gesture: every plot panel gets the dashed drop frame, the panel under the
 // pointer darkens, and the layout canvas lights up the same way.
 const plotHost=()=>document.getElementById('comparison-board');
 function clearDropHighlights(){
  plotHost()?.classList.remove('plot-drop-active');
  for(const node of document.querySelectorAll('.plot-drop-hover'))node.classList.remove('plot-drop-hover');
  const editor=document.querySelector('.layout-editor');
  editor?.classList.remove('is-drop-active');
  editor?.querySelector('.layout-canvas')?.classList.remove('is-drop-active');
 }
 function markDropTarget(over){
  const host=plotHost(),body=over?.closest?.('.board-panel-body'),editor=document.querySelector('.layout-editor');
  if(host){
   host.classList.toggle('plot-drop-active',!!body);
   for(const node of host.querySelectorAll('.plot-drop-hover'))if(node!==body)node.classList.remove('plot-drop-hover');
   if(body)body.classList.add('plot-drop-hover');
  }
  if(editor){
   const on=!!over?.closest?.('.layout-editor');
   editor.classList.toggle('is-drop-active',on);
   editor.querySelector('.layout-canvas')?.classList.toggle('is-drop-active',on);
  }
 }
 function fire(target,mime,value,point){
  const transfer=new DataTransfer();
  transfer.setData(mime,value);transfer.effectAllowed='copy';
  const init={bubbles:true,cancelable:true,dataTransfer:transfer,clientX:point.clientX,clientY:point.clientY};
  target.dispatchEvent(new DragEvent('dragover',init));
  target.dispatchEvent(new DragEvent('drop',init));
 }
 tree.addEventListener('pointerdown',e=>{
  if(e.button!==0||e.isPrimary===false)return;
  const row=e.target.closest?.('.gate-row[data-plot-source]');if(!row)return;
  press={row,id:e.pointerId,x:e.clientX,y:e.clientY,moved:false,ghost:null};
 });
 document.addEventListener('pointermove',e=>{
  if(!press||e.pointerId!==press.id)return;
  if(!press.moved&&Math.hypot(e.clientX-press.x,e.clientY-press.y)<8)return;
  if(!press.moved){
   press.moved=true;suppressClick=true;
   press.ghost=document.createElement('div');press.ghost.className='sample-list-drag-preview';
   press.ghost.textContent=press.row.querySelector('.gate-name')?.textContent?.trim()||'群体';
   document.body.append(press.ghost);
   try{tree.setPointerCapture(press.id);}catch{}
  }
  press.ghost.style.left=(e.clientX+12)+'px';press.ghost.style.top=(e.clientY+12)+'px';
  markDropTarget(document.elementFromPoint(e.clientX,e.clientY));
  e.preventDefault();
 });
 document.addEventListener('pointerup',e=>{
  const p=press;if(!p||e.pointerId!==p.id)return;press=null;try{tree.releasePointerCapture?.(e.pointerId);}catch{}
  p.ghost?.remove();clearDropHighlights();
  if(!p.moved)return;
  const over=document.elementFromPoint(e.clientX,e.clientY),value=p.row.isConnected?p.row.dataset.plotSource:null;
  const canvas=over?.closest?.('.layout-canvas'),body=over?.closest?.('.board-panel-body');
  if(value&&canvas)fire(canvas,'application/x-facs-population',value,e);
  // Dropping a population onto a plot panel replaces that panel's view, exactly
  // like dragging the same row out of the gating tree.
  else if(value&&body)fire(body,'application/x-facs-plot+json',value,e);
  setTimeout(()=>{suppressClick=false;},350);
 });
 document.addEventListener('pointercancel',()=>{press?.ghost?.remove();press=null;suppressClick=false;clearDropHighlights();});
 tree.addEventListener('click',e=>{if(suppressClick){e.preventDefault();e.stopImmediatePropagation();suppressClick=false;}},true);
}
setupPopulationRowDrag();
// Layout canvas drag sources: a population row becomes a figure, a statistic
// row becomes a stat item. The tree's own pointer gesture is untouched.
document.addEventListener('dragstart',e=>{
 const stat=e.target.closest?.('[data-stat-payload]'),row=e.target.closest?.('.gate-row[data-plot-source]');
 if(!e.dataTransfer)return;
 if(stat){e.dataTransfer.setData('application/x-facs-stat',stat.dataset.statPayload);e.dataTransfer.effectAllowed='copy';return;}
 if(row){e.dataTransfer.setData('application/x-facs-population',row.dataset.plotSource);e.dataTransfer.effectAllowed='copy';}
});
$('sample-list').addEventListener('input',e=>{if(editGroupDraft&&e.target.dataset.inlineGroupInput===editGroupDraft.id)editGroupDraft.value=e.target.value;});
$('sample-list').addEventListener('compositionstart',e=>{if(editGroupDraft&&e.target.dataset.inlineGroupInput===editGroupDraft.id)editGroupDraft.composing=true;});
$('sample-list').addEventListener('compositionend',e=>{if(editGroupDraft&&e.target.dataset.inlineGroupInput===editGroupDraft.id){editGroupDraft.composing=false;editGroupDraft.value=e.target.value;if(editGroupDraft.pendingBlur&&document.activeElement!==e.target)finishGroupRename();}});
$('sample-list').addEventListener('focusout',e=>{if(rebuildingSampleRows||!editGroupDraft||e.target.dataset.inlineGroupInput!==editGroupDraft.id)return;if(editGroupDraft.composing){editGroupDraft.pendingBlur=true;return;}finishGroupRename();});
$('sample-list').addEventListener('keydown',e=>{
  if(e.isComposing||e.keyCode===229)return;
  if(e.target.dataset.inlineGroupInput){if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.stopPropagation();finishGroupRename(e.key==='Escape',true);}return;}
  const id=e.target.closest('[data-group-drag]')?.dataset.groupDrag;
  if(id&&e.altKey&&!e.ctrlKey&&!e.metaKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')){
    e.preventDefault();e.stopPropagation();if(sampleListDrag)return;
    const groups=state.workspace.groups,index=groups.findIndex(g=>g.id===id),up=e.key==='ArrowUp';
    if(up&&index>0)reorderSampleGroup(id,groups[index-1].id);else if(!up&&index>=0&&index<groups.length-1)reorderSampleGroup(id,groups[index+2]?.id??null);
  }
});
$('sample-list').addEventListener('toggle',e=>{const el=e.target;if(el.tagName!=='DETAILS'||!el.dataset.group||!el.isConnected)return;if($('sample-search').value)return;const group=state.workspace?.groups?.find(g=>g.id===el.dataset.group);if(group&&!!group.collapsed===!el.open)return;WS.setCollapsed(state,el.dataset.group,!el.open);syncSampleFilterControls();persist();},true);
$('clear-sample-selection').onclick=()=>{state.ui.sampleSelection=[];state.ui.sampleAnchor=null;state.ui.noSample=true;reply=null;mapping=null;statsReply=null;persist();renderNoSampleSelection();};$('sample-search').oninput=sampleRows;
if($('clear-sample-search'))$('clear-sample-search').onclick=clearSampleFilter;
if($('select-filtered-samples'))$('select-filtered-samples').onclick=selectVisibleSamples;
if($('expand-all-groups'))$('expand-all-groups').onclick=()=>setAllGroupsCollapsed(false);
if($('collapse-all-groups'))$('collapse-all-groups').onclick=()=>setAllGroupsCollapsed(true);
if($('ui-density'))$('ui-density').onchange=()=>{const before=snapshot();state.ui.uiDensity=$('ui-density').value;applyUiDensity();pushUndo(before,'界面密度');persist();};
$('empty-workspace').addEventListener('click',event=>{if(event.target?.id==='empty-import-fcs')$('import-fcs').click();
 if(event.target?.closest?.('#empty-folder'))$('import-folder').click();});
$('new-group').onclick=()=>groupDialog();$('copy-sample').onclick=copySelectedSamples;$('sample-actions').onclick=()=>sampleDialog();
$('group-form').onsubmit=e=>{e.preventDefault();try{const before=snapshot(),n=$('group-name').value.trim();if(!n)throw new Error('请输入分组名称');if(editingGroupId)WS.renameGroup(state,editingGroupId,n);else WS.addGroup(state,n);$('group-dialog').close();commit(before,'分组已保存；可在样本设置中更改所属组');}catch(err){$('group-error').textContent=err.message;}};
$('sample-form').onsubmit=e=>{e.preventDefault();try{const before=snapshot(),id=editingEntryId,n=$('sample-name').value.trim(),target=$('sample-group').value;if(!n)throw new Error('请输入样本名称');WS.renameEntry(state,id,n);WS.moveEntry(state,meta,id,target);$('sample-dialog').close();reply=null;mapping=null;commit(before,'样本设置已保存；当前组的门已加载');}catch(err){$('sample-error').textContent=err.message;}};
$('quick-gate-name').onsubmit=e=>{e.preventDefault();if(activeUmapView){const id=umapMount?.getSelectedGate?.();if(id)umapMount?.renameGate(typeof id==='string'?id:id.id,$('selected-gate-name').value.trim());return;}try{renameGate(statId(),$('selected-gate-name').value);}catch(err){$('rename-gate-error').textContent=err.message;}};
$('up-population').onclick=upPopulation;
$('gate-tree').onclick=e=>{const fold=e.target.closest('[data-collapse-display]');if(fold){e.preventDefault();e.stopPropagation();state.ui.populationCollapsed||={};const key=WS.activeGroup(state).id+':'+fold.dataset.collapseDisplay;state.ui.populationCollapsed[key]=!state.ui.populationCollapsed[key];persist({history:false});treeRows();return;}const local=e.target.closest('[data-umap-local]');if(local&&activeUmapView){umapMount?.selectGate(local.dataset.umapLocal==='root'?null:local.dataset.umapLocal);syncUmapControls();return;}const attachment=e.target.closest('[data-umap-run]');if(attachment){advancedController?.openRun(attachment.dataset.umapRun);return;}const b=e.target.closest('[data-gate]');if(!b)return;treeActivate(b.dataset.gate,b.dataset.populationView||null,true);};$('gate-tree').ondblclick=e=>{const local=e.target.closest('[data-umap-local]');if(local&&activeUmapView){if(local.dataset.umapLocal!=='root'){umapMount?.selectGate(local.dataset.umapLocal);umapMount?.enterSelected();}return;}const b=e.target.closest('[data-gate]');if(!b||boardController?.isMulti())return;if(b.dataset.populationView)enterDisplay(b.dataset.populationView);else enterPopulation(b.dataset.gate);};$('breadcrumbs').onclick=e=>{const back=e.target.closest('[data-subset-umap]');if(back&&activeBranch()){enterEmbedding(back.dataset.subsetUmap,activeBranch().gateId);return;}const b=e.target.closest('[data-parent]');if(b)enterPopulation(b.dataset.parent,true);};
$('gate-tools').onclick=e=>{const b=e.target.closest('[data-tool]');if(b&&b.getAttribute('aria-disabled')!=='true')setTool(b.dataset.tool);};
$('precise-new').onclick=()=>activeUmapView?umapMount?.openNumeric(true):openGateEditor(true);$('delete-gate').onclick=()=>activeUmapView?umapMount?.deleteSelected():(state.ui.statViewId&&deletePopulationDisplay(state.ui.statViewId))||deleteGate(statId());$('enter-population').onclick=()=>activeUmapView?umapMount?.enterSelected():state.ui.statViewId?enterDisplay(state.ui.statViewId):enterPopulation(statId());$('x-axis').onclick=()=>openAxis('x');$('y-axis').onclick=()=>openAxis('y');
$('plot-type').onchange=()=>{const value=$('plot-type').value;state.ui.type=value;if(state.ui.type==='density')saveCurrentStyle();syncPaletteControls();draft=[];if(state.ui.type==='histogram'&&!['range','bisect','select'].includes(tool))setTool('select');rememberPopulationView();persist();refresh();};$('colormap').onchange=()=>{if(state.ui.type==='dots')state.ui.dotPalette=$('colormap').value;else if(state.ui.type==='density')state.ui.colormap=$('colormap').value;else state.ui.linePalette=$('colormap').value;saveCurrentStyle();persist();drawBase();boardPaintVersion++;boardController?.render();};$('hist-mode').onchange=()=>{state.ui.histMode=$('hist-mode').value;persist();drawBase();};$('backgate').onchange=()=>setHighlightMode({mode:'selected',enabled:$('backgate').checked});$('stat-channel').onchange=()=>activeUmapView?updateUmapStats():updateSelectedStats();$('stat-denominator').onchange=()=>{state.ui.denominator=$('stat-denominator').value;selectedStat();persist();};
$('clear-gates').onclick=()=>clearGroupGates();$('reset-view').onclick=()=>{if(activeUmapView){umapMount?.resetView();return;}delete state.ui.ranges[state.ui.x];delete state.ui.ranges[state.ui.y];persist();drawBase();message('已复位显示范围；门与统计不变');};$('undo').onclick=()=>history('undo');$('redo').onclick=()=>history('redo');$('settings').onclick=()=>{applyTheme(state.ui.theme||'light');const ss=$('show-samples-rail'),sp=$('show-populations-rail');if(ss)ss.checked=state.ui.showSampleRail!==false;if(sp)sp.checked=state.ui.showPopulationRail!==false;applyRailVisibility();$('settings-dialog').showModal();};if($('gate-palette'))$('gate-palette').onchange=()=>{const before=snapshot();state.ui.gatePalette=$('gate-palette').value;pushUndo(before);persist();setTheme(state.ui.theme||'light');};if($('show-samples-rail'))$('show-samples-rail').onchange=()=>{const before=snapshot();state.ui.showSampleRail=$('show-samples-rail').checked;pushUndo(before);persist();applyRailVisibility();};if($('show-populations-rail'))$('show-populations-rail').onchange=()=>{const before=snapshot();state.ui.showPopulationRail=$('show-populations-rail').checked;pushUndo(before);persist();applyRailVisibility();};let shadeBefore=null;if($('gate-shade')){$('gate-shade').oninput=()=>{shadeBefore??=snapshot();state.ui.gateShade=gateShadeStrength(Number($('gate-shade').value)/100);syncGateShade();drawGates();};$('gate-shade').onchange=()=>{if(shadeBefore){pushUndo(shadeBefore);shadeBefore=null;}persist();};}
for(const key of uiPalettes){
 const radio=$('palette-'+key);
 if(radio)radio.onchange=()=>{
  if(!radio.checked||key===state.ui.uiPalette)return;
  const before=snapshot();
  state.ui.uiPalette=key;
  pushUndo(before,'主题色');
  if(state.ui.gatePalette==='theme'||!state.ui.gatePalette)setTheme(state.ui.theme);
  else applyTheme(state.ui.theme);
  persist();
 };
}
$('theme-select').onchange=()=>{setTheme($('theme-select').value);persist();};$('source-info').onclick=sourceDialog;$('add-table-column').onclick=openColumn;
for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>$(b.dataset.close).close();for(const b of document.querySelectorAll('[data-export]'))b.onclick=()=>exportAction(b.dataset.export);for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>setTab(b.dataset.tab);
$('import-plan').onclick=()=>{
 if(!state.workspace.entries.length){
  ioFeedback('JSON 方案不含数据，请先导入对应的 FCS 文件。',true);return;
 }
 $('plan-file').click();
};
$('import-folder').onclick=()=>importController?.open({folder:true});
$('plan-file').onchange=async e=>{
 const f=e.target.files[0];if(!f)return;
 const owner=state, token=++importSeq, signature=JSON.stringify(owner), sourcesSignature=JSON.stringify(meta.samples), umap=activeUmapView;
 const isCurrent=()=>token===importSeq&&state===owner&&activeUmapView===umap&&JSON.stringify(state)===signature&&JSON.stringify(meta.samples)===sourcesSignature;
 try{
  const text=await f.text();if(!isCurrent())return;
  const loaded=JSON.parse(text.replace(/^\uFEFF/,''),(key,value)=>{
   if(['__proto__','constructor','prototype'].includes(key))throw new Error('JSON 含不安全的字段');
   return value;
  });
  const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  if(!record(loaded))throw new Error('方案必须是 JSON 对象');
  if(activeUmapView||activeBranch())throw new Error('请先返回普通 FCS 图，再导入方案');
  const before=clone(owner);WS.saveActive(before);
  const candidate=clone(before), jobs=[];
  let notice;
  if(loaded.format==='facs-workspace-1'){
   WS.loadBundle(candidate,meta,loaded);
   for(const entry of candidate.workspace.entries){
    const g=candidate.workspace.groups.find(g=>g.id===entry.groupId);
    jobs.push([entry,WS.effectivePlan(candidate,g,entry)]);
   }
   notice='全部分组方案已导入';
  }else{
   if(['format','groups','entries','workspace','version'].some(key=>Object.hasOwn(loaded,key)))throw new Error('不支持的 workspace 格式或版本');
   const {html_scope:scope,html_group:legacy,html_ui:legacyView,html_note,html_provenance,...plan}=loaded;
   const defaults={schema_version:1,compensation:'none',transforms:{},panel:{},gates:[],statistics:[],plots:[],seed:42,data_state:'uncompensated',samples:{}};
   if(!Object.keys(defaults).some(key=>Object.hasOwn(plan,key)))throw new Error('未找到 schema-1 分析方案字段');
   const p={...defaults,...plan};WS.checkPlan(p);
   const group=WS.activeGroup(candidate), entryMode=WS.usesEntryPlans(candidate,group), mode=entryMode?'entry':'group';
   const targets=candidate.workspace.entries.filter(entry=>entry.groupId===group.id&&(!entryMode||entry.id===candidate.ui.sampleId));
   if(!targets.length||(entryMode&&candidate.ui.noSample))throw new Error('请先选择目标样本');
   if(scope!==undefined&&(!record(scope)||scope.version!==1||scope.mode!==mode||!record(scope.group)||!record(scope.view)))throw new Error('方案范围或模式与当前目标不匹配');
   if(legacy!==undefined&&(!record(legacy)||entryMode||scope!==undefined))throw new Error('旧版分组方案与当前目标不匹配');
   if(scope!==undefined||legacy!==undefined){
    const declared=scope?.entries??legacy?.entries;
    const initialGroup=!embedded.workspace&&group.name==='全部样本'&&targets.length===meta.samples.length&&targets.every(t=>t.id===t.sourceId);
    const reopenedGroup=!entryMode&&initialGroup&&scope?.group.name==='全部样本'&&typeof scope.reportId==='string'&&scope.reportId===meta.report_id;
    if(((scope?.group.id??legacy?.id)!==group.id&&!reopenedGroup)||!Array.isArray(declared)||declared.length!==targets.length)throw new Error('方案的分组或样本范围与当前目标不匹配');
    for(const target of targets){
     const saved=declared.find(item=>record(item)&&item.id===target.id&&item.sourceId===target.sourceId);
     const actual=meta.samples.find(src=>src.id===target.sourceId);
     if(!saved||!actual||(saved.sha256!==undefined&&(typeof saved.sha256!=='string'||saved.sha256.toLowerCase()!==(actual.source?.sha256||'').toLowerCase()))||!WS.matchesRepresentation(saved.representation,actual))throw new Error('方案的物理来源与当前目标不匹配：'+target.name);
    }
   }
   if(entryMode){
    const shared=WS.scopes(candidate,group);
    if(shared.compensation||shared.gates){
     const resolved=WS.effectivePlan(candidate,group,{plan:p});
     if(!WS.samePlan({...defaults,...resolved},p))throw new Error('本方案会改动共享的'+(shared.gates?'圈门或变换':'补偿')+'。请先将该项设为逐样本独立，再导入单样本方案。');
    }
    targets[0].plan=p;
   }else group.plan=p;
   group.view=WS.scopedView(scope?.view??legacyView??group.view,[p]);
   WS.bind(candidate,meta);
   for(const entry of targets)jobs.push([entry,p]);
   notice=entryMode?'方案已导入当前样本；其他样本不变':'方案已导入当前组；其他分组不变';
  }
  const validated=new Set();
  for(const [entry,plan] of jobs){
   const key=JSON.stringify([entry.sourceId,plan]);if(validated.has(key))continue;
   const physical=meta.samples.find(src=>src.id===entry.sourceId);
   if(!physical)throw new Error('缺少物理来源：'+entry.sourceId);
   const ids=new Set(['root',...(plan.gates||[]).map(g=>g.id)]);
   for(const spec of [...(plan.statistics||[]),...(plan.plots||[])]){
    if(!ids.has(spec.gate??'root')||(spec.denominator!==undefined&&!ids.has(spec.denominator)))throw new Error('统计或图引用了不存在的群体');
    if(spec.space!==undefined&&!['raw','comp','transformed'].includes(spec.space))throw new Error('统计或图的数据空间无效');
   }
   for(const plot of plan.plots||[])if(!['scatter','histogram'].includes(plot.type??'scatter'))throw new Error('方案的图形类型无效');
   for(const label of [...Object.keys(plan.panel||{}),...Object.keys(plan.transforms||{}),...(plan.statistics||[]).map(s=>s.channel),...(plan.plots||[]).flatMap(p=>p.type==='histogram'?[p.x]:[p.x,p.y])])Core.resolveChannel(physical,label,plan);
   // call() accepts a logical ID and may remap an overlapping physical ID.
   const valid=await new Promise((resolve,reject)=>{
    const requestId=++requestSeq;waiting.set(requestId,{resolve,reject});
    try{worker.postMessage({requestId,action:'validate',sampleId:entry.sourceId,plan});}
    catch(error){waiting.delete(requestId);reject(error);}
   });
   if(!isCurrent())return;
   if(!valid.valid)throw new Error(entry.name+': '+Object.values(valid.errors||{}).join('; '));
   validated.add(key);
  }
  if(!isCurrent())return;
  const history=historyStacks(), undo=history.undo.slice(), redo=history.redo.slice();
  const oldReply=reply, oldMapping=mapping;
  state=candidate;reply=null;mapping=null;panelReplyCache.clear();
  try{commit(before,notice);}
  catch(error){
   state=owner;reply=oldReply;mapping=oldMapping;
   history.undo.splice(0,history.undo.length,...undo);history.redo.splice(0,history.redo.length,...redo);
   syncHistoryButtons();throw error;
  }
  closeExports();ioFeedback(notice);
 }catch(err){if(isCurrent()){const text='导入失败：'+err.message;message(text,true);ioFeedback(text,true);}}
 finally{if(token===importSeq)e.target.value='';}
};
function draftMissingSamples(saved){
 return (saved.workspace?.entries||[]).filter(entry=>!meta.samples.some(source=>source.id===entry.sourceId)).length;
}
function draftWithReboundSources(saved){
 const restored=clone(saved.state),sources=new Map(meta.samples.map(source=>[source.id,source]));
 const manifest=new Map((Array.isArray(saved.sources)?saved.sources:[]).map(source=>[source.id,source]));
 const key=source=>globalThis.FacsFcsImport.identity(source);
 const remapped=new Map();let missing=0;
 for(const id of savedSourceIds(restored)){
  const previous=manifest.get(id),exact=sources.get(id);
  if(!previous?.sha256||!previous.representation){if(!exact)missing++;continue;}
  const expected=key({source:{sha256:previous.sha256},representation:previous.representation});
  if(exact&&key(exact)===expected)continue;
  const matches=meta.samples.filter(source=>key(source)===expected);
  if(matches.length===1)remapped.set(id,matches[0].id);else missing++;
 }
 // Rewrite physical source links only. Logical entry IDs, names and gate IDs
 // may coincidentally equal an old source ID and must retain their identity.
 const rewrite=ref=>{if(ref?.sourceId&&remapped.has(ref.sourceId))ref.sourceId=remapped.get(ref.sourceId);};
 for(const entry of restored.workspace.entries)rewrite(entry);
 for(const board of [restored.ui.plotBoard,...Object.values(restored.ui.plotBoards||{})])for(const panel of board?.panels||[])rewrite(panel.config);
 for(const row of restored.ui.mergeAnalysis?.rows||[])rewrite(row);
 for(const run of restored.embeddings||[]){
  rewrite(run);rewrite(run.provenance);rewrite(run.projection);
  if(remapped.has(run.provenance?.sampleId))run.provenance.sampleId=remapped.get(run.provenance.sampleId);
  for(const source of run.sources||[])if(remapped.has(source.id))source.id=remapped.get(source.id);
  for(const item of [...(run.entries||[]),...(run.allocations||[])])rewrite(item);
  if(run.eventSources)run.eventSources=run.eventSources.map(id=>remapped.get(id)||id);
 }
 return {restored,missing};
}
$('restore-draft').onclick=()=>{
 if(!draftSaved)return;
 const before=snapshot();
 try{
  const {restored,missing}=draftWithReboundSources(draftSaved);
  if(missing){$('restore-banner-text').textContent=`草稿还有 ${missing} 份来源缺失。请先导入相同 FCS 并选择原来的通道，再恢复逐样本方案与图位。`;return;}
  WS.init(restored,meta);WS.bind(restored,meta);state=restored;reply=null;mapping=null;panelReplyCache.clear();++viewSeq;++drawerSeq;
  repairState();const blanked=pruneUnavailablePanels();restorePanelContext();setTheme(state.ui.theme||'light');applyPopulationBadgeVisibility();
  pushUndo(before,'恢复草稿');$('restore-banner').hidden=true;draftSaved=null;applyRailVisibility();persist();refresh();
  message(blanked?`已恢复此浏览器中的草稿。已清空 ${blanked} 个失效图位。`:'已恢复此浏览器中的草稿');
 }catch(e){state=before;WS.bind(state,meta);repairState();restorePanelContext();refresh();message('恢复草稿失败：'+e.message,true);}
};
$('discard-draft').onclick=()=>{
 try{
  const key=draftKeyFor(),current=localStorage.getItem(key);
  if(current!==draftStored&&current!==null){offerDraft(current,true);return;}
  localStorage.removeItem(key);draftStored=null;
 }catch(e){message('无法删除本地草稿：'+e.message,true);return;}
 $('restore-banner').hidden=true;draftSaved=null;
 message('已放弃旧草稿，保留本页当前修改');flushDraft();
};
// 1.40.0 — workspace shell. Never infer a sample from its display name.
function syncEventCoverage(){
 const b=$('event-coverage');if(!b)return;
 const count=[...savedSourceIds(state)].filter(id=>!fileSourceIds.has(id)).length;
 b.hidden=!count;
 const sent=$('draft-status')?.dataset.state==='download';
 b.textContent=count?(sent?'请保留下载副本':count+' 份新数据 · 另存'):'';
 b.title='原文件不含这 '+count+' 份新来源。草稿只记录方案和视图，点击另存 HTML 副本。';
}
function setTaskAppearance(tab){
 const wb=document.querySelector('.workbench'),pane=document.querySelector('.analysis-pane');
 if(!wb||!pane)return;
 const ready=!!state.workspace?.entries?.length&&!state.ui.noSample;
 if(!ready)tab='strategy';
 wb.dataset.task=tab;
 pane.classList.toggle('is-data-view',!['strategy','layout'].includes(tab));
 pane.classList.toggle('is-layout-view',tab==='layout');
 const folded=tab==='strategy'&&!!state.ui.foldTree,fold=$('tree-fold');
 if(fold){fold.hidden=tab!=='strategy'||!ready;fold.textContent=folded?'展开圈门树':'收起圈门树';fold.setAttribute('aria-expanded',String(!folded));}
 $('drawer-content').hidden=folded;
 if(tab!=='layout')delete wb.dataset.layoutRails;
 if(tab!=='strategy'){$('view-options')?.setAttribute('hidden','');$('show-view-options')?.setAttribute('aria-expanded','false');}
 for(const b of document.querySelectorAll('[data-tab]')){
   b.disabled=!ready&&b.dataset.tab!=='strategy';
   b.setAttribute('aria-selected',String(b.dataset.tab===tab));b.tabIndex=b.dataset.tab===tab?0:-1;
 }
 boardLayoutController?.schedule();
}
function setupLayoutRails(container){
 const wb=document.querySelector('.workbench'),bar=container.querySelector('.layout-toolbar');
 if(!wb||!bar)return;
 const set=mode=>{
   wb.dataset.layoutRails=mode;
   const el=bar.querySelector('.layout-rail-choice');if(el)el.value=mode;
 };
 if(!bar.querySelector('.layout-rail-choice')){
   const label=document.createElement('label'); label.className='layout-rail-label';
   label.innerHTML='<span>侧栏</span><select aria-label="组图侧栏" class="layout-rail-choice"><option value="both">并列</option><option value="properties">仅属性</option><option value="population">仅群体</option></select>';
   bar.append(label);
   label.querySelector('select').onchange=e=>{
     if(e.target.value==='population'&&state.ui.showPopulationRail===false)$('toggle-populations-rail').click();
     set(e.target.value);state.ui.layoutRails=e.target.value;persist();
   };
 }
 set(['properties','population'].includes(state.ui.layoutRails)?state.ui.layoutRails:'both');
}
function isReference(panel){
 const cfg=panel?.config,ref=cfg&&state.ui.boardReferences?.[cfg.groupId];
 return !!ref&&ref.panelId===panel.id&&ref.entryId===cfg.entryId;
}
function browseState(){
 const board=state.ui.plotBoard;if(!board?.panels)return null;
 const {count,cols}=globalThis.FacsPlotBoard.layoutSpec(board.layout);
 const panels=board.panels.slice(0,count),ref=panels.find(isReference),active=panels.find(p=>p.id===board.activePanelId);
 const source=active?.config?active:panels.find(p=>p.config);
 const choices=source?sampleChoices(source.config).filter(c=>c.entryId!==ref?.config.entryId):[];
 const slots=count-(ref?1:0),first=panels.find(p=>p!==ref&&p.config);
 const start=Math.max(0,choices.findIndex(c=>c.entryId===first?.config.entryId));
 return {count,cols,panels,active,ref,source,choices,slots,page:Math.floor(start/Math.max(1,slots)),pages:Math.ceil(choices.length/Math.max(1,slots))};
}
function syncBrowseControls(){
 const host=$('comparison-board'),bar=$('board-browse'),button=$('overview-toggle');
 if(!bar||!host||!button)return;
 const multi=!!state.workspace.entries.length&&!state.ui.noSample&&state.ui.plotBoard?.layout!=='single';
 bar.hidden=button.hidden=!multi;
 const overview=multi&&!!state.ui.overview;
 host.classList.toggle('overview-mode',overview);
 button.setAttribute('aria-pressed',String(overview));button.title=overview?'关闭概览，恢复详细模式':'适应窗口。方向键选图，双击或 Enter 放大，Esc 返回';
 if(!multi)return;
 const d=browseState();if(!d)return;
 const {active,ref,choices,cols,count,page,pages}=d;
 host.style.setProperty('--board-cols',cols);host.style.setProperty('--board-rows',Math.ceil(count/cols));
 const pin=$('board-pin');
 pin.disabled=!ref&&!active?.config;pin.setAttribute('aria-pressed',String(!!ref));
 pin.textContent=ref?'取消固定 P'+(d.panels.indexOf(ref)+1):'固定参考';
 $('board-fill').disabled=!choices.length;
 $('board-prev').disabled=!choices.length||page===0;$('board-next').disabled=page+1>=pages;
 $('board-page').textContent=pages?(page+1)+' / '+pages:'无匹配';
}
function pageSamples(delta){
 try{
   const d=browseState();if(!d?.source||!d.choices.length)return;
   const page=delta===0?0:Math.min(d.pages-1,Math.max(0,d.page+delta));
   const slice=d.choices.slice(page*d.slots,(page+1)*d.slots);
   const configs=slice.map(c=>changePanelSample(d.source.config,c.entryId));
   for(const cfg of configs)boardContext(cfg);
   const sourceUI=clone(d.source.ui||{});sourceUI.history=[];
   // Clear source-local draft selections when paging. Never copy event data.
   sourceUI.actionGate=null;
   const result=boardController.fillPage(configs,d.ref?.id,sourceUI);
   Promise.resolve(result).then(ok=>{
     if(ok)message('已按列表顺序填入 '+configs.length+' 个样本'+(d.ref?'，保留参考图':'')+' · 可撤销');
     syncBrowseControls();
   }).catch(e=>message(e.message,true));
 }catch(e){message('未替换图位 · '+e.message,true);}
}
function toggleReference(){
 const d=browseState();if(!d)return;
 const panel=d.ref||d.active;if(!panel?.config)return;
 const before=snapshot(),refs=state.ui.boardReferences||={};
 if(d.ref)delete refs[panel.config.groupId];
 else refs[panel.config.groupId]={panelId:panel.id,entryId:panel.config.entryId};
 pushUndo(before,d.ref?'取消固定参考':'固定参考样本');persist();syncBrowseControls();boardController.render();
}
function updateExports(){
 const box=$('export-context'),panel=$('export-panel');if(!box||!panel)return;
 const tab=state.ui.drawer,board=state.ui.plotBoard,active=boardController?.activePanel?.();
 const entry=state.workspace.entries.find(e=>e.id===active?.config?.entryId);
 const index=board?.panels?.findIndex(p=>p.id===active?.id)??-1;
 box.replaceChildren();
 const add=(label,fn,disabled=false)=>{
   const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=!!disabled;
   b.onclick=()=>{panel.hidePopover?.();panel.classList.remove('fallback-open');Promise.resolve().then(fn).catch(e=>message(e.message,true));};box.append(b);
 };
 const local=(text,selector)=>{const b=document.querySelector(selector);add(text,()=>b.click(),!b||b.disabled);};
 if(tab==='layout'){
   const all=!!document.querySelector('.layout-mode-samples[aria-pressed="true"]');
   const label=all?'全部样品':'当前模板';
   for(const kind of ['svg','png'])add('预览并导出组图 · '+label+' · '+kind.toUpperCase(),()=>layoutController.previewExport(kind));
   if(all)add('预览并导出当前模板',()=>layoutController.previewExport('svg','template'));
 }else if(tab==='stats'){
   local('统计图 SVG','#stats-svg');local('统计图 PNG','#stats-png');local('逐样本数据 CSV','#stats-values-csv');local('检验 CSV','#stats-tests-csv');local('统计图和结果整页 HTML','#stats-export-page');
 }else if(tab==='merged'){
   for(const kind of ['svg','png'])add('合并图 '+kind.toUpperCase(),()=>mergeController.exportFigure(kind));
 }else if(tab==='batch')local('批量检查 · 整组 PNG','.batch-export-png');
 else if(tab==='table')local('统计表 · 当前列 CSV','#table-csv');
 const count=state.workspace.entries.length;
 const used=savedSourceIds(state).size,total=meta.samples.length;
 const batch=importController?.getProgress?.();
 $('save-name').placeholder=defaultSaveName();
 $('save-current').textContent=used?'包含 '+used+' 份引用来源':'保存空白工作台';
 $('save-archive').textContent='保留全部 '+total+' 份来源';
 $('save-hint').textContent=total>used
  ?'当前副本会略去 '+(total-used)+' 份未引用来源。完整归档包含已移除来源和原路径。'
  :'浏览器草稿只保留方案和视图。打开 HTML 副本可继续分析。';
 $('save-batch').hidden=!batch||batch.imported===batch.total;
 if(batch)$('save-batch').textContent='本批已导入 '+batch.imported+'/'+batch.total+'，未完成和失败的文件不会写入副本。';
 $('export-results').hidden=!count;
 $('export-empty').hidden=!!count;
 $('export-view').hidden=!box.children.length;
 $('export-view-title').textContent=({stats:'统计绘图',layout:'组图',merged:'合并绘图',table:'统计表',batch:'批量检查'})[tab]||'当前视图';
 const group=WS.activeGroup(state);
 const single=group&&WS.usesEntryPlans(state,group);
 $('plan-scope').textContent=single?'当前样本':'当前分组';
 const label=entry?('P'+(index+1)+' · '+entry.name):'未选择主图';
 $('export-sample').textContent=label;$('export-sample').title=label;
 for(const kind of ['plan','strategy','csv','csv-full','html-archive']){
   const target=panel.querySelector('[data-export="'+kind+'"]');if(!target)continue;
   target.disabled=kind==='html-archive'?!total:kind==='plan'?(!group||!groupSamples().length||(single&&state.ui.noSample)):kind==='strategy'?(!count||state.ui.noSample):!group||!groupSamples().length;
 }

 for(const kind of ['png','svg']){
   const target=panel.querySelector('[data-export="'+kind+'"]');if(!target)continue;
   target.title=label+' · '+(kind==='png'?'高分辨率 PNG':'SVG 可包含位图');
   target.disabled=!active?.config;
 }
}
function setupReviewControls(){
 const host=$('comparison-board'),toggle=$('show-view-options'),menu=$('view-options');if(!toggle||!host||!menu)return;
 syncEventCoverage();syncBrowseControls();
 $('event-coverage').onclick=()=>exportAction('html');
 $('save-now').onclick=()=>exportAction('html');
 $('export-close').onclick=()=>{closeExports();$('export-trigger').focus();};
 $('save-name').onkeydown=e=>{
   if(!e.isComposing&&(e.key==='Enter'||((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'))){e.preventDefault();exportAction('html');}
 };
 $('export-trigger').addEventListener('click',updateExports,true);
 const expand=open=>{menu.hidden=!open;toggle.setAttribute('aria-expanded',String(open));};
 toggle.onclick=()=>expand(menu.hidden);
 document.addEventListener('pointerdown',e=>{if(!menu.hidden&&!menu.contains(e.target)&&!toggle.contains(e.target))expand(false);},true);
 document.addEventListener('focusin',e=>{if(!menu.hidden&&!menu.contains(e.target)&&!toggle.contains(e.target))expand(false);});
 document.addEventListener('keydown',e=>{if(!menu.hidden&&e.key==='Escape'){e.preventDefault();e.stopPropagation();expand(false);toggle.focus();}},true);
 $('tree-fold').onclick=()=>{state.ui.foldTree=!state.ui.foldTree;persist();renderDrawer();};
 $('overview-toggle').onclick=()=>{
   closeBoardFocus();state.ui.overview=!state.ui.overview;persist();syncBrowseControls();
   boardLayoutController?.refresh();boardPaintVersion++;boardController.render();drawBase();
 };
 $('board-fill').onclick=()=>pageSamples(0);$('board-prev').onclick=()=>pageSamples(-1);$('board-next').onclick=()=>pageSamples(1);
 $('board-pin').onclick=toggleReference;
 const focusPanel=id=>{
   const node=[...host.children].find(n=>n.dataset.panelId===id);
   if(node){node.focus({preventScroll:true});node.scrollIntoView({block:'nearest',inline:'nearest'});}
 };
 host.addEventListener('keydown',e=>{
   if(e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||boardFocus||!boardController?.isMulti()||!e.target.matches('.board-slot'))return;
   if(e.key==='Enter'&&state.ui.overview&&e.target.dataset.panelActive==='true'&&boardController.activePanel()?.config){
     e.preventDefault();e.stopImmediatePropagation();openBoardFocus(e.target);return;
   }
   const dir={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
   if(!dir)return;
   const box=e.target.getBoundingClientRect(), [dx,dy]=dir;
   const dist=r=>dx>0?r.left-box.right:dx<0?box.left-r.right:dy>0?r.top-box.bottom:box.top-r.bottom;
   const align=r=>Math.abs(dx?r.top+r.bottom-box.top-box.bottom:r.left+r.right-box.left-box.right);
   const target=[...host.children].filter(n=>n!==e.target&&n.matches('.board-slot')&&n.offsetWidth)
     .map(n=>({n,r:n.getBoundingClientRect()})).filter(({r})=>dist(r)>=-1)
     .sort((a,b)=>(dist(a.r)+align(a.r))-(dist(b.r)+align(b.r)))[0]?.n;
   if(!target)return;
   e.preventDefault();const id=target.dataset.panelId;boardController.activatePanel(id);requestAnimationFrame(()=>focusPanel(id));
 },true);
 host.addEventListener('dblclick',e=>{
   if(boardFocus||!boardController?.isMulti()||e.target.closest('button,select,input,summary,details'))return;
   const tile=e.target.closest('.board-slot');if(!tile)return;
   if(!state.ui.overview&&!e.target.closest('.board-slot-header'))return;
   e.preventDefault();e.stopPropagation();
   if(tile.dataset.panelId!==boardController.activePanel().id)boardController.activatePanel(tile.dataset.panelId);
   requestAnimationFrame(()=>openBoardFocus(tile));
 },true);
 // In the overview one gesture selects a panel. Editing is reserved for detail/focus.
 host.addEventListener('pointerdown',e=>{
   if(!state.ui.overview||boardFocus||!boardController?.isMulti()||!e.target.closest('.board-panel-body')||e.target.closest('button'))return;
   const tile=e.target.closest('.board-slot');if(tile){e.stopPropagation();tile.focus({preventScroll:true});}
 },true);
}


function positionExportPanel(){const a=$('export-trigger').getBoundingClientRect(),p=$('export-panel'),r=p.getBoundingClientRect();p.style.cssText=`position:fixed;inset:auto;margin:0;top:${Math.max(8,Math.min(innerHeight-r.height-8,a.bottom+6))}px;left:${Math.max(8,Math.min(a.right-r.width,innerWidth-r.width-8))}px`;}
if(!('popover' in HTMLElement.prototype)){$('export-trigger').onclick=()=>{const p=$('export-panel');p.classList.toggle('fallback-open');if(p.classList.contains('fallback-open'))positionExportPanel();};document.addEventListener('click',e=>{if(!$('export-panel').contains(e.target)&&!$('export-trigger').contains(e.target))$('export-panel').classList.remove('fallback-open');});}else $('export-panel').addEventListener('toggle',e=>{if(e.newState!=='open'||CSS.supports('position-area','block-end'))return;positionExportPanel();});
if(!('focusGroup' in HTMLElement.prototype)){const bar=$('gate-tools'),items=Array.from(bar.querySelectorAll('button'));items.forEach((b,i)=>b.tabIndex=i?-1:0);bar.addEventListener('focusin',e=>{if(items.includes(e.target))items.forEach(b=>b.tabIndex=b===e.target?0:-1);});bar.addEventListener('keydown',e=>{let index=items.indexOf(document.activeElement);if(index<0)return;const rtl=getComputedStyle(bar).direction==='rtl';if(e.key==='Home')index=0;else if(e.key==='End')index=items.length-1;else if(e.key==='ArrowRight')index=(index+(rtl?-1:1)+items.length)%items.length;else if(e.key==='ArrowLeft')index=(index+(rtl?1:-1)+items.length)%items.length;else return;e.preventDefault();items[index].focus();});}
for(const b of document.querySelectorAll('[data-tab]'))b.addEventListener('keydown',e=>{
 const tabs=Array.from(document.querySelectorAll('[data-tab]')),i=tabs.indexOf(b);
 if(!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return;
 e.preventDefault();tabs[e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length].focus();
});
// Light dismiss only for real dropdown menus (panel "⋯") and the export
// popover. Section accordions such as sample groups stay open when clicking
// elsewhere; they are not menus.
document.addEventListener('pointerdown',event=>{const layout=$('plot-layout');if(layout&&!layout.contains(event.target)){try{if(layout.matches(':open'))layout.blur();}catch{}}for(const menu of document.querySelectorAll('.board-panel-menu[open]'))if(!menu.contains(event.target))menu.open=false;const panel=$('export-panel');if(panel?.matches?.(':popover-open')&&!panel.contains(event.target)&&!$('export-trigger').contains(event.target))panel.hidePopover?.();},true);
document.addEventListener('keydown',e=>{if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==='k'){if(!document.querySelector('dialog[open]')){e.preventDefault();commandController?.open();}return;}const tag=(e.target?.tagName||'').toUpperCase(),kind=(e.target?.type||'').toLowerCase(),textEntry=tag==='TEXTAREA'||e.target?.isContentEditable===true||(tag==='INPUT'&&!['checkbox','radio','range','color','file','button','submit','reset','image'].includes(kind));if(document.querySelector('dialog[open]')||textEntry)return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();history(e.shiftKey?'redo':'undo');return;}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();exportAction('html');return;}if(e.ctrlKey||e.metaKey||e.altKey)return;if(e.key==='Delete'){if(dispatchDelete(deleteTargetFor(e)))e.preventDefault();return;}if(activeUmapView&&(e.key==='['||e.key===']')){stepActiveSample(e.key==='['?-1:1);return;}if(state.ui.drawer==='merged'||activeUmapView){const deleteTarget=deleteTargetFor(e);if(e.key==='Delete'&&$('sample-list').contains(deleteTarget)){e.preventDefault();deleteSamples();}return;}const tools={v:'select',p:'polygon',f:'freehand',t:'tracking',n:'exclude',r:'rectangle',e:'ellipse',q:'quadrant',h:'range',b:'bisect'};if(tools[e.key.toLowerCase()]){if(!state.workspace.entries.length||state.ui.noSample)return;e.preventDefault();setTool(tools[e.key.toLowerCase()]);}else if(e.key==='Escape'){if(!drag&&!draft.length&&boardFocus&&!document.querySelector('.board-panel-menu[open]')&&closeBoardFocus()){e.preventDefault();return;}cancelPointerDrag();draft=[];hover=null;drawGates();refresh();}else if(e.key==='Enter'&&draft.length){e.preventDefault();finishPolygon();}else if(e.key==='Backspace'&&draft.length){e.preventDefault();draft.pop();drawGates();}else if(e.key==='Delete'){if(dispatchDelete(e.target))e.preventDefault();}else if(e.key==='['||e.key===']'){stepActiveSample(e.key==='['?-1:1);}});
// One redraw per frame, and only when the container size or DPR differs from the last drawn one.
let resizeFrame=0;const resizeObserver=new ResizeObserver(()=>{if(resizeFrame)return;resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;const box=$('plot-container').getBoundingClientRect();if(!mapping||box.width+'x'+box.height+'@'+(devicePixelRatio||1)!==drawnSize)drawBase();});});resizeObserver.observe($('plot-container'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if(state.ui.theme==='system')setTheme('system');});
function normalizeHighlight(ui=state.ui,plan=analysisPlan()){Object.assign(ui,globalThis.FacsHighlightMode.normalize(ui,plan));if(ui===state.ui){$('backgate').checked=!!ui.backgate;$('tracking-enabled').checked=!!ui.trackingEnabled;}return ui;}
function highlightTarget(ui=state.ui,plan=analysisPlan()){return globalThis.FacsHighlightMode.target(ui,plan);}
function setHighlightMode(intent,{persistChange=true,redraw=true}={}){Object.assign(state.ui,globalThis.FacsHighlightMode.set(state.ui,intent,analysisPlan()));normalizeHighlight();panelReplyCache.clear();syncTrackingControls();if(persistChange)persist();if(redraw)refresh();return {backgate:state.ui.backgate,trackingEnabled:state.ui.trackingEnabled,trackingGate:state.ui.trackingGate};}
function currentTrackingGate(){const mode=globalThis.FacsHighlightMode.normalize(state.ui,analysisPlan());return mode.trackingEnabled?mode.trackingGate:null;}
function syncTrackingControls(){normalizeHighlight();const gates=analysisPlan().gates.filter(g=>g.tracking===true);$('tracking-controls').hidden=!gates.length;$('tracking-select').innerHTML='<option value="">选择追踪群体</option>'+gates.map(g=>`<option value="${html(g.id)}">${html(g.id)}</option>`).join('');$('tracking-select').value=state.ui.trackingGate||'';$('tracking-enabled').checked=!!state.ui.trackingEnabled;$('backgate').checked=!!state.ui.backgate;}
function pruneLayouts(){if(!state.layouts)return;const live=new Set(state.workspace.entries.map(e=>e.groupId));state.layouts=globalThis.FacsLayoutModel.normalizeLayouts(state.layouts,{groupIds:live,entryIds:new Set(state.workspace.entries.map(e=>e.id))});}
function blankPlan(){return {schema_version:1,compensation:'none',data_state:'uncompensated',panel:{},transforms:{},gates:[],statistics:[],plots:[],seed:42,samples:{}};}
// Removing every sample leaves the container group behind; reset it and the
// UI to the state of a freshly opened blank workbench, keeping embedded
// sources (and the undo checkpoint) so the deletion can still be undone.
function resetBlankWorkspace(){
 const group=WS.activeGroup(state);
 if(group){group.plan=blankPlan();group.view={parent:'root',x:null,y:null,type:'density',ranges:{}};}
 state.plan=group?group.plan:blankPlan();
 state.layouts=globalThis.FacsLayoutModel.normalizeLayouts(state.layouts,{groupIds:new Set(),entryIds:new Set()});
 state.embeddings=[];for(const key of ['embeddingGates','embeddingAttachments','subsetAnalyses'])delete state[key];
 const ui=state.ui;
 for(const key of ['noSample','sampleId','activeViewId','trackingGate','trackingEnabled','backgate','sampleSelection','sampleAnchor','layoutId','layoutViewMode','layoutByGroup','layoutViewByGroup','boardReferences','overview','foldTree','layoutRails'])delete ui[key];
 Object.assign(ui,{parent:'root',selected:'root',statSelected:'root',denominator:'root',x:null,y:null,type:'density',ranges:{},views:{},gateViews:{},drawer:'strategy',plotBoard:globalThis.FacsPlotBoard.normalizeBoard({layout:'single'})});
 const search=$('sample-search');if(search)search.value='';
 for(const b of document.querySelectorAll('[data-tab]')){const on=b.dataset.tab==='strategy';b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;}
 $('drawer-content').setAttribute('aria-labelledby','tab-strategy');
 document.querySelector('.analysis-pane')?.classList.remove('is-layout-view','is-data-view');layoutController?.unmount();
}
function deleteSamples(ids=selectedSampleIds()){if(!ids.length)return;try{cancelPointerDrag();const before=snapshot(),result=WS.removeEntries(state,meta,ids);if(result.empty)resetBlankWorkspace();pruneLayouts();reply=null;mapping=null;++viewSeq;++drawerSeq;state.ui.plotBoard=globalThis.FacsPlotBoard.normalizeBoard(state.ui.plotBoard);panelReplyCache.clear();commit(before,'已移除 '+result.removed.length+' 个分析条目；原 FCS 不变，可撤销');}catch(e){message(e.message,true);}}
function restorePhysicalSamples(){const before=snapshot(),group=WS.activeGroup(state);delete group.recovery;const existing=new Set(state.workspace.entries.map(e=>e.id));for(const s of meta.samples)if(!existing.has(s.id))state.workspace.entries.push({id:s.id,sourceId:s.id,name:s.name,groupId:group.id});if(state.workspace.entries.length){state.ui.sampleId=state.workspace.entries[0].id;WS.bind(state,meta);state.ui.sampleSelection=[state.ui.sampleId];}reply=null;mapping=null;commit(before,'已从内嵌来源恢复分析样本，原数据未改变');}
let emptyWorkspaceMarkup=null;
const populationsPane=()=>document.querySelector('.populations-pane');
function renderNoSampleSelection(){
 setTaskAppearance('strategy');layoutController?.unmount();
 ++viewSeq;++drawerSeq;reply=null;mapping=null;statsReply=null;
 if(!emptyWorkspaceMarkup)emptyWorkspaceMarkup=$('empty-workspace').innerHTML;
 $('plots-workspace').hidden=true;$('empty-workspace').hidden=false;
 $('empty-workspace').innerHTML='<h2>未选择样本</h2><p>在左侧点击一个样本，或选择可见样本继续分析。</p>';
 const pane=populationsPane();if(pane)pane.hidden=true;
 $('gate-tree').innerHTML='';$('stats-title').textContent='未选择样本';$('stat-count').textContent='—';$('stat-percent').textContent='—';$('intensity-stats').innerHTML='';$('stat-space-note').textContent='';$('denominator-caption').textContent='';
 $('drawer-content').innerHTML='<p class="empty-help">未选择样本。</p>';
 $('view-count').textContent='';$('breadcrumbs').textContent='';$('sampling-note').textContent='';$('stat-space-note').textContent='';
 setPlotControlsDisabled(true);sampleRows();applyBoardLayout();
}
// A blank workbench has no embedded sources: guide the user to import FCS and
// hide the restore action. Copies are ordinary files and save like any report.
function syncEmptyWorkspaceHints(){
 const hasSources=meta.samples.length>0,restore=$('restore-samples');
 restore.hidden=restore.disabled=!hasSources;
 if(hasSources){
   const empty=$('empty-workspace');
   empty.querySelector('h2').textContent='工作台中没有分析样本';
   empty.querySelector('p').textContent='可以撤销删除，或重新从内嵌来源建立样本。原 FCS 和内嵌事件均未删除。';
 }
}
function paintEmptyWorkspace(){syncEmptyWorkspaceHints();setTaskAppearance("strategy");layoutController?.unmount();setPlotControlsDisabled(true);$('plots-workspace').hidden=true;$('empty-workspace').hidden=false;$('plot-loading').hidden=true;$('plot-error').hidden=true;sampleRows();$('gate-tree').innerHTML='';$('drawer-content').innerHTML='<p class="empty-help">添加或恢复样本后，圈门树与统计会显示在这里。</p>';$('stat-count').textContent='—';$('stat-percent').textContent='—';$('intensity-stats').innerHTML='';$('view-count').textContent='0 个分析条目';$('sampling-note').textContent='原始文件和内嵌事件保持不变';for(const id of ['copy-sample','delete-samples','sample-actions','precise-new','up-population','not-gate','open-umap'])$(id).disabled=true;}
function renderEmptyWorkspace(){activeUmapView=null;umapController?.unmount();setUmapMode(false);reply=null;mapping=null;++drawerSeq;paintEmptyWorkspace();boardController?.render();compensationController?.refreshStatus();}
function capturePlot(gateId){if(activeUmapView&&typeof gateId!=='string')return clone(activeUmapView);const explicit=typeof gateId==='string',g=explicit&&gateId!=='root'?gate(gateId):null;if(explicit&&gateId!=='root'&&!g)throw new Error('群体不存在');const v=g?definitionView(g):explicit&&gateId==='root'?(state.ui.views.root||currentView()):currentView();return {kind:activeBranch()?'subset':'fcs',...(activeBranch()?{branchId:activeBranch().id,runId:activeBranch().runId,sourceId:sample().sourceId}:{}),entryId:state.ui.sampleId,groupId:WS.activeGroup(state).id,gate:explicit?gateId:state.ui.parent,x:v.x,y:v.y,type:v.type,space:'transformed',ranges:clone(v.ranges||{}),colormap:v.colormap||state.ui.colormap,dotPalette:v.dotPalette||'blue',linePalette:v.linePalette||'auto',densityStyle:densityStyle(v.densityStyle),histMode:v.histMode||state.ui.histMode};}

function boardContext(cfg){
 if(cfg.kind==='umap'){const resolved=globalThis.FacsUmapView.resolveRun(state.embeddings||[],cfg,{sources:meta.samples,groups:state.workspace.groups});if(!resolved.valid)throw new Error(resolved.message||'UMAP 结果不可用');return resolved;}
 const entry=allSamples().find(s=>s.id===cfg.entryId);if(!entry||entry.groupId!==cfg.groupId||cfg.sourceId&&cfg.sourceId!==entry.sourceId)throw new Error('来源样本已删除或已移动分组');
 const group=state.workspace.groups.find(g=>g.id===cfg.groupId);if(!group)throw new Error('来源分组不存在');
 const branch=cfg.kind==='subset'?(state.subsetAnalyses?.items?.find(b=>b.id===cfg.branchId&&b.runId===cfg.runId&&b.groupId===cfg.groupId)||stagedBranches.get(cfg.branchId)):null;
 if(cfg.kind==='subset'&&!branch)throw new Error('UMAP 通道分支不存在');
 const plan=branch?.plan||planForEntry(entry)||group.plan;if(cfg.gate!=='root'&&!plan.gates.some(g=>g.id===cfg.gate))throw new Error('该群体已被删除或改名');
 for(const ch of [cfg.x,...(cfg.type==='histogram'?[]:[cfg.y])])Core.resolveChannel(entry,ch,plan);
 return {entry,group,branch,plan:clone(plan),...(branch?subsetPayload(branch,entry):{})};
}
function boardValid(cfg){try{boardContext(cfg);return true;}catch(e){return e.message;}}
function contextualTransform(entry,plan,ch){const index=Core.resolveChannel(entry,ch,plan);let spec={type:'linear',scale:1,offset:0};for(const [k,v] of Object.entries(plan.transforms||{}))if(Core.resolveChannel(entry,k,plan)===index)spec=v;const tr=Core.makeTransform(spec);return Object.assign(tr,{type:spec.type,spec});}
function contextualRange(entry,plan,ch,ranges){if(ranges?.[ch])return ranges[ch];const tr=contextualTransform(entry,plan,ch),T=Number(entry.channels[Core.resolveChannel(entry,ch,plan)].range)||262144;return tr.type==='logicle'||tr.type==='hyperlog'?[0,1]:tr.type==='biex'?[0,4096]:tr.type==='asinh'?[tr.forward(-T/100),tr.forward(T)]:[tr.forward(0),tr.forward(T)];}
async function renderBoardPlot(c,cfg,context){
 if(cfg.kind==='umap'){const rendered=await umapController.render(c,cfg,{...context,runs:state.embeddings||[],gateModel:state.embeddingGates?.[cfg.runId]||null,sources:meta.samples,groups:state.workspace.groups,dark:dark(),compact:Plot.isCompact(c.parentElement?.clientWidth||720,c.parentElement?.clientHeight||540),title:'',subtitle:'',isCurrent:context.isCurrent});if(context.isCurrent()&&rendered){const run=(state.embeddings||[]).find(r=>r.id===cfg.runId),joint=globalThis.FacsGroupUmap.isGroupRun(run),rows=joint?rendered.evaluation?.countsBySource?.[cfg.sourceId]:rendered.evaluation?.counts;paintPopulationBadge(c.parentElement,cfg,rows,undefined,state.embeddingGates?.[cfg.runId]);}return;}
 const source=boardContext(cfg),{entry,plan}=source,signature=JSON.stringify(plan),subsetSignature=source.subset?.id,highlight=highlightTarget({...context.ui,selected:context.ui?.selected||cfg.gate},plan);
 const compact=!highlight&&(cfg.type==='histogram'||(cfg.type==='density'&&!dark()&&(!cfg.colormap||cfg.colormap==='classic')));
 const plotPreview=compact?{type:cfg.type,xRange:contextualRange(entry,plan,cfg.x,cfg.ranges),yRange:contextualRange(entry,plan,cfg.y||cfg.x,cfg.ranges)}:undefined;
 const requestView=context.requestView||((payload)=>call('view',payload));
 const result=await requestView({sampleId:entry.sourceId,plan,...(source.subset?{subset:source.subset}:{}),parent:cfg.gate,x:cfg.x,y:cfg.type==='histogram'?cfg.x:cfg.y,backgate:highlight,statGate:cfg.gate,statChannel:cfg.x,plotPreview});
 if(!context.isCurrent()||context.signal?.aborted)return;
 const live=boardContext(cfg);if(JSON.stringify(live.plan)!==signature||live.subset?.id!==subsetSignature)throw new Error('分析上下文已改变，等待刷新');
 if(context.panelId&&!result.plotProduct)panelReplyCache.set(context.panelId,{config:clone(cfg),signature,highlightTarget:highlight,data:result});
 const box=c.parentElement.getBoundingClientRect(),w=Math.max(1,box.width||400),h=Math.max(1,box.height||320);resizeCanvas(c,w,h);
 const m=Plot.draw(c.getContext('2d'),w,h,ordinaryPlotOptions(entry,plan,cfg,result,{width:w,height:h,overview:overviewBoard()}));
 contextualGates(c.getContext('2d'),m,cfg,entry,plan,result,{labels:!overviewBoard(),labelFont:Math.max(10,Math.min(15,Math.round(w/48))),selectionFill:true});paintPopulationBadge(c.parentElement,cfg,result.counts,plan);
}
function loadOrdinaryPanel(cfg,panel,options={}){
 const context=boardContext(cfg);cancelPointerDrag();leaveUmapMode();++viewSeq;++drawerSeq;++statsSeq;setPlotControlsDisabled(false);loadingPanel=true;
 const previousSample=state.ui.sampleId;
 try{
  WS.activate(state,meta,context.entry.id);followActiveSample(previousSample,context.entry.id);if(context.branch)restoreBranchView(context.branch);else delete state.ui.subsetBranchId;
  state.ui.parent=cfg.gate;state.ui.selected=cfg.gate;state.ui.actionGate=null;state.ui.statSelected=state.ui.selected;applyView(cfg);
  $('x-axis').hidden=false;$('y-axis').hidden=cfg.type==='histogram';
  for(const key of ['x','y']){const node=$(key+'-axis'),ch=key==='x'?cfg.x:(cfg.y||cfg.x);node.textContent=label(ch);node.setAttribute('aria-label','调整 '+key.toUpperCase()+' 轴 '+label(ch));node.title=label(ch)+' · 单击调整坐标轴';}
  state.ui.views=clone(panel?.ui?.views||context.branch?.view?.views||{});state.ui.panelHistory=clone(panel?.ui?.history||[]);state.ui.activeViewId=restoredDisplayId(cfg.gate,currentView(),panel?.ui?.activeViewId);
  Object.assign(state.ui,globalThis.FacsHighlightMode.normalize(panel?.ui||{},analysisPlan()));normalizeHighlight();if(!toolInitialized){tool=panel?.ui?.tool||'select';toolInitialized=true;}else if(panel?.ui)panel.ui.tool=tool;draft=[];hover=null;statsReply=null;
  const cached=panelReplyCache.get(panel?.id);reply=cached&&JSON.stringify(globalThis.FacsPlotBoard.validateConfig(cached.config))===JSON.stringify(globalThis.FacsPlotBoard.validateConfig(cfg))&&cached.signature===JSON.stringify(analysisPlan())&&cached.highlightTarget===highlightTarget()?cached.data:null;
  mapping=null;setUmapMode(false);const showCachedAxes=!!reply&&panel?.id===boardController?.activePanel?.()?.id;$('x-axis').hidden=!showCachedAxes;$('y-axis').hidden=!showCachedAxes||cfg.type==='histogram';if(reply)drawBase();overlay.dataset.tool=tool;for(const button of $('gate-tools').querySelectorAll('[data-tool]'))button.setAttribute('aria-pressed',String(button.dataset.tool===tool));
 }finally{loadingPanel=false;}
 if(!options.defer){persist();refresh();}
}
function loadPanel(cfg,panel,options={}){if(!cfg){loadBlankPanel(panel);if(!options.defer)persist();return;}if(cfg.kind==='umap'){setPlotControlsDisabled(false);activateUmapPanel(cfg,panel,options);return;}return loadOrdinaryPanel(cfg,panel,options);}
function restorePanelContext(){const panel=state.ui.plotBoard?.panels?.find(p=>p.id===state.ui.plotBoard.activePanelId);if(panel?.config===null)loadPanel(null,panel,{defer:true});else if(panel?.config&&boardValid(panel.config)===true)loadPanel(panel.config,panel,{defer:true});else if(activeUmapView)leaveUmapMode();}
function activateBoardPlot(cfg,panel){loadPanel(cfg,panel);}
// The plot board belongs to one group. Every configured panel carries the group
// of its sample, so the first configured panel names the board's group; an empty
// board has none and adopts the group of whatever sample is dropped into it.
// Sample picks are filtered to that group so one board never mixes groups.
function boardGroupId(){for(const panel of state.ui.plotBoard?.panels||[]){const gid=panel?.config?.groupId;if(gid)return gid;}return null;}
function groupNameById(id){return state.workspace.groups.find(g=>g.id===id)?.name||String(id||'');}
function panelAcceptsSample(panelId,entry){const board=state.ui.plotBoard,panel=board?.panels?.find(p=>p.id===panelId);if(!panel||!entry)return false;const boardGroup=boardGroupId();return !boardGroup||boardGroup===entry.groupId;}
function sampleChoices(cfg){
 const filter=$('sample-search').value.toLowerCase(),groupId=(cfg&&cfg.groupId)||boardGroupId()||WS.activeGroup(state).id;let entries=allSamples().filter(e=>e.groupId===groupId);
 if(cfg.kind==='umap'||cfg.kind==='subset'){
  const run=(state.embeddings||[]).find(r=>r.id===cfg.runId);if(!run)return [];
  const members=globalThis.FacsGroupUmap?.isGroupRun(run)?globalThis.FacsGroupUmap.entriesOf(run):[{entryId:run.entryId||run.provenance?.entryId,sourceId:run.sourceId}];
  entries=entries.filter(e=>e.groupId===run.groupId&&members.some(m=>m.entryId===e.id&&m.sourceId===e.sourceId));
 }
 return entries.filter(e=>!filter||e.name.toLowerCase().includes(filter)||e.groupName.toLowerCase().includes(filter)).map(e=>({entryId:e.id,sourceId:e.sourceId,groupId:e.groupId,label:e.groupName+' / '+e.name.replace(/\.fcs$/i,'')}));
}
function panelSampleConfig(entry){
  const group=state.workspace.groups.find(g=>g.id===entry.groupId),v=group?.view||{};
  const cs=entry.channels.map(c=>c.pnn),x0=cs.find(c=>c==='FSC-A')||cs[0],y0=cs.find(c=>c==='SSC-A')||cs[1]||x0;
  const gate=v.parent&&(group?.plan?.gates||[]).some(g=>g.id===v.parent)?v.parent:'root';
  return {kind:'fcs',entryId:entry.id,sourceId:entry.sourceId,groupId:entry.groupId,gate,
    x:cs.includes(v.x)?v.x:x0,y:cs.includes(v.y)?v.y:(v.type==='histogram'?x0:y0),
    type:v.type==='histogram'?'histogram':(v.type||'density'),space:'transformed',ranges:clone(v.ranges||{}),
    colormap:v.colormap||'classic',dotPalette:v.dotPalette||'blue',linePalette:v.linePalette||'auto',
    densityStyle:densityStyle(v.densityStyle),histMode:v.histMode||'count'};
}
function applySampleToPanel(panelId,entryId){
  const entry=allSamples().find(s=>s.id===entryId);if(!entry)throw new Error('找不到该样本');
  const board=state.ui.plotBoard,panels=board?.panels||[],active=panels.find(p=>p.id===board?.activePanelId);
  if(!panels.some(p=>p.id===panelId))throw new Error('目标图位不存在');
  if(!panelAcceptsSample(panelId,entry))throw new Error('样本在分组「'+entry.groupName+'」，当前图位属于「'+groupNameById(boardGroupId())+'」；不同分组的样本不能放进同一组图位，请先选中该样本切换分组');
  const activeCfg=active&&active.id!==panelId?active.config:null;
  const sameGroup=activeCfg&&['fcs','subset'].includes(activeCfg.kind)&&activeCfg.groupId===entry.groupId;
  const cfg=sameGroup?{...clone(activeCfg),entryId:entry.id,sourceId:entry.sourceId}:panelSampleConfig(entry);
  boardController.dropPanel(panelId,cfg);
}
function changePanelSample(cfg,id){const next=sampleChoices(cfg).find(s=>s.entryId===id);if(!next)throw new Error('样本不在当前筛选范围内');if(cfg.kind==='umap'){const run=(state.embeddings||[]).find(r=>r.id===cfg.runId);return globalThis.FacsUmapView.createConfig(run,{...clone(cfg),entryId:id,sourceId:next.sourceId,groupId:next.groupId});}if(next.groupId!==cfg.groupId)throw new Error('不同分组的样本不能放进同一组图位，请先切换分组');return {...clone(cfg),entryId:id,...(cfg.kind==='subset'||cfg.sourceId!==undefined?{sourceId:next.sourceId}:{})};}
function cyclePanelSample(cfg,direction){const choices=sampleChoices(cfg).filter(s=>s.groupId===cfg.groupId);if(!choices.length){message('当前筛选下没有同组样本');return cfg;}const i=choices.findIndex(s=>s.entryId===cfg.entryId),index=(i+direction+choices.length)%choices.length;return changePanelSample(cfg,choices[index].entryId);}

function stepActiveSample(direction){if(boardController?.activePanel()?.config)return boardController.stepSample(boardController.activePanel().id,direction);}
function renamePanelReferences(oldId,newId){const board=state.ui.plotBoard;if(!board?.panels)return;const groupId=WS.activeGroup(state).id;for(const p of board.panels){if(p.config?.groupId!==groupId||(p.config?.branchId||null)!==(activeBranch()?.id||null))continue;if(p.config.gate===oldId)p.config.gate=newId;if(p.ui?.selected===oldId)p.ui.selected=newId;if(p.ui?.actionGate===oldId)p.ui.actionGate=newId;if(p.ui?.trackingGate===oldId)p.ui.trackingGate=newId;for(const v of p.ui?.history||[])if(v.populationId===oldId)v.populationId=newId;if(p.ui?.views?.[oldId]){p.ui.views[newId]=p.ui.views[oldId];delete p.ui.views[oldId];}}panelReplyCache.clear();}
function setupPanelPointer(){const host=$('comparison-board');host.addEventListener('pointerdown',e=>{if(e.button!==0||e.isPrimary===false||e.target.closest('button,select,details,input,[data-board-handle]'))return;const card=e.target.closest('[data-panel-id]');if(!card||card.dataset.panelId===boardController?.activePanel?.()?.id)return;const target=e.target;boardController.activatePanel(card.dataset.panelId);if(target.tagName==='CANVAS'){e.preventDefault();e.stopImmediatePropagation();if(activeUmapView){const targetCanvas=$('umap-panel-host').querySelector('canvas');if(targetCanvas){const forwarded=new PointerEvent('pointerdown',{bubbles:true,cancelable:true,clientX:e.clientX,clientY:e.clientY,button:e.button,buttons:e.buttons,pointerId:e.pointerId,pointerType:e.pointerType,isPrimary:e.isPrimary,altKey:e.altKey,ctrlKey:e.ctrlKey,shiftKey:e.shiftKey,metaKey:e.metaKey});targetCanvas.dispatchEvent(forwarded);}return;}if(mapping&&reply){const forwarded=new PointerEvent('pointerdown',{bubbles:true,cancelable:true,clientX:e.clientX,clientY:e.clientY,button:e.button,buttons:e.buttons,pointerId:e.pointerId,pointerType:e.pointerType,isPrimary:e.isPrimary,altKey:e.altKey,ctrlKey:e.ctrlKey,shiftKey:e.shiftKey,metaKey:e.metaKey});overlay.dispatchEvent(forwarded);}else message('此图正在载入，请待事件显示后圈门');}},true);}

function leaveUmapMode(){delete $('stat-channel').dataset.umapChannels;activeUmapView=null;umapController?.unmount();umapMount=null;setUmapMode(false);}
function setUmapMode(enabled){
 $('plot-container').hidden=enabled;$('umap-panel-host').hidden=!enabled;document.querySelector('.plot-toolbar')?.removeAttribute('hidden');$('stat-denominator').disabled=enabled;$('add-table-column').disabled=enabled;
 for(const id of ['plot-type','palette-label','hist-mode-label','backgate','tracking-controls']){const node=$(id),target=id==='plot-type'||id==='backgate'?node?.closest('label'):node;if(target)target.hidden=enabled||(id==='hist-mode-label'&&state.ui.type!=='histogram')||(id==='palette-label'&&!['density','dots','contour','histogram'].includes(state.ui.type))||(id==='tracking-controls'&&!analysisPlan().gates.some(g=>g.tracking===true));}
 for(const b of $('gate-tools').querySelectorAll('[data-tool]')){const disabled=enabled&&['tracking','range','bisect'].includes(b.dataset.tool);b.disabled=disabled;b.setAttribute('aria-disabled',String(disabled));}
 $('umap-color-controls')?.setAttribute('hidden','');document.querySelector('.analysis-pane')?.setAttribute('data-active-view-kind',enabled?'umap':activeBranch()?'subset':'fcs');
}
function syncUmapControls(){if(!activeUmapView)return;$('stat-denominator').disabled=true;$('add-table-column').disabled=true;$('umap-color-marker-field')&&($('umap-color-marker-field').hidden=activeUmapView.colorBy!=='marker');const selected=umapMount?.getSelectedGate?.(),selectedId=typeof selected==='string'?selected:selected?.id;
 for(const b of $('gate-tools').querySelectorAll('[data-tool]'))b.setAttribute('aria-pressed',String(b.dataset.tool===(umapMount?.getTool?.()||'select')));
 $('delete-gate').disabled=!selectedId;$('enter-population').disabled=!selectedId&&!umapMount?.getSelection?.({details:false})?.count;$('selected-gate-name').disabled=!selectedId;$('rename-selected-gate').disabled=!selectedId;
 const model=state.embeddingGates?.[activeUmapView.runId],g=model?.gates.find(g=>g.id===selectedId);$('selected-gate-name').value=g?.label||selectedId||'';
 $('umap-color-by')&&($('umap-color-by').value=activeUmapView.colorBy||'cluster');
}
function activateUmapPanel(cfg,panel,options={}){
 cancelPointerDrag();++viewSeq;++drawerSeq;const resolved=boardContext(cfg),run=resolved.run,member=cfg.entryId||resolved.config?.entryId||run.entryId,entry=state.workspace.entries.find(e=>e.id===member&&e.groupId===run.groupId),previousSample=state.ui.sampleId;if(entry){WS.activate(state,meta,entry.id);followActiveSample(previousSample,entry.id);}
 activeUmapView=clone(resolved.config||cfg);reply=null;mapping=null;loadingPanel=true;
 try{setUmapMode(true);umapController?.unmount();umapMount=umapController.mount($('umap-panel-host'),clone(activeUmapView),{
 panelId:panel?.id,mode:boardController?.isMulti()?'panel':'single',onEnterSubset:enterSubset,onEnterClusterSubset:enterClusterSubset,onOpenNumeric:openUmapNumeric,
 onViewChange:next=>{activeUmapView=clone(next);persist();},onNavigate:next=>{activeUmapView=clone(next);persist();updateUmapStats();renderDrawer();},onSelectionChanged:()=>{updateUmapStats();syncUmapControls();},onToolChange:()=>syncUmapControls(),onGateSelection:()=>syncUmapControls()});
 sampleRows();if(!ordinaryCounts||ordinaryCounts.entryId!==state.ui.sampleId||ordinaryCounts.signature!==JSON.stringify(state.plan)){const countEntry=state.ui.sampleId,countPlan=clone(state.plan),countSignature=JSON.stringify(countPlan);call('summary',{sampleId:countEntry,plan:countPlan,stats:[]}).then(result=>{if(activeUmapView?.runId!==run.id||state.ui.sampleId!==countEntry||JSON.stringify(state.plan)!==countSignature)return;ordinaryCounts={entryId:countEntry,signature:countSignature,counts:result.counts};renderDrawer();}).catch(error=>message(error.message,true));}$('up-population').disabled=false;$('breadcrumbs').innerHTML=`<button data-parent="${html(run.provenance?.gate||'root')}">输入群体</button><span>/</span><span>${html(run.label||'UMAP')}</span>`;
 $('umap-color-controls')?.setAttribute('hidden','');
 }finally{loadingPanel=false;}if(!options.defer){persist();refresh();}
}
function updateUmapStats(){
 if(!activeUmapView||!umapMount)return;
 const run=(state.embeddings||[]).find(r=>r.id===activeUmapView.runId);if(!run)return;
 try{
  const result=umapMount.getEvaluation?.({full:false});if(!result)return;
  const physicalId=activeUmapView.sourceId||run.sourceId,model=state.embeddingGates?.[run.id],selectedId=umapMount.getSelectedGate?.()||activeUmapView.gateId||'root',rows=globalThis.FacsGroupUmap.isGroupRun(run)?result.countsBySource?.[physicalId]||[]:result.counts,row=rows.find(r=>r.id===selectedId),local=model?.gates.find(g=>g.id===selectedId),selection=umapMount.getSelection?.({details:false}),hasClusters=!!selection?.clusterIds?.length;
  $('stats-title').textContent=hasClusters?'Cluster '+selection.clusterIds.map(id=>id+1).join(', '):local?.label||run.label||'UMAP';
  $('stat-count').textContent=number(hasClusters?selection.count:row?.count,0);$('stat-percent').textContent=percent(hasClusters?selection.percent:row?.percent_parent);
  $('denominator-caption').textContent=hasClusters?'占本样本 UMAP 当前群体':selectedId==='root'?'占本样本 UMAP 输入':'占本样本 UMAP 父门';
  paintPopulationBadge($('umap-panel-host'),activeUmapView,rows,undefined,model);$('view-count').textContent=metricsNumbers(populationMetrics(activeUmapView,rows,undefined,model));$('sampling-note').textContent='本组共同 UMAP；当前仅显示本样本进入本次运行的事件。';
  $('stat-channel').disabled=true;$('intensity-stats').innerHTML='';$('stat-space-note').textContent='详细表达量、聚类统计与导出请打开 UMAP 窗口。';
  const localRows=listProjection([{id:'root',label:'UMAP',parent:null},...(model?.gates||[])]);
  $('gate-tree').innerHTML=localRows.map(g=>{const count=rows.find(r=>r.id===g.id),level=g.listDepth;return `<div class="population-row-wrap" style="--level:${level}">${listGuides(level)}<button class="gate-row" style="--level:${level}" data-umap-local="${html(g.id)}" title="${html((g.label||g.id)+' · UMAP1 × UMAP2')}"><span class="gate-name">${html(g.label||g.id)}</span><span class="gate-freq">${percent(count?.percent_parent)}<small>${number(count?.count,0)}</small></span></button></div>`;}).join('');
  syncUmapControls();
 }catch(error){message('UMAP 统计不可用：'+error.message,true);}
}

function umapConfig(runId,gateId=null){const run=(state.embeddings||[]).find(r=>r.id===runId);if(!run)throw new Error('UMAP 结果不存在');const group=globalThis.FacsGroupUmap.isGroupRun(run),members=globalThis.FacsGroupUmap.entriesOf(run),current=members.find(e=>e.entryId===state.ui.sampleId&&e.sourceId===sample().sourceId);return globalThis.FacsUmapView.createConfig(run,{gateId,...(group&&current?{entryId:current.entryId,sourceId:current.sourceId,groupId:run.groupId}:{})});}
function enterEmbedding(runId,gateId=null){const cfg=umapConfig(runId,gateId),panel=boardController.activePanel();boardController.dropPanel(panel.id,cfg);}
function mergeInitialContext(){
 const branch=activeBranch(),group=WS.activeGroup(state);
 if(activeUmapView){const view=clone(group.view||{});return {groupId:group.id,populationId:view.parent||'root',view};}
 return {groupId:group.id,populationId:state.ui.parent,view:currentView(),branchId:branch?.id||null,runId:branch?.runId||null};
}
function mergeInputContext(model,entry){
 if(model.branchId){const branch=state.subsetAnalyses?.items?.find(b=>b.id===model.branchId&&b.runId===model.runId&&b.groupId===model.groupId);if(!branch)throw new Error('所选 UMAP 通道分支已失效');return {plan:clone(branch.plan),parent:model.populationId,...subsetPayload(branch,entry)};}
 const group=state.workspace.groups.find(g=>g.id===model.groupId);if(!group)throw new Error('所选分组已不存在');return {plan:clone(planForEntry(entry)),parent:model.populationId};
}
let umapNumericContext=null;
function openUmapNumeric(info){umapNumericContext=info;$('umap-numeric-name').value=info.label||'';$('umap-numeric-geometry').value=JSON.stringify(info.geometry,null,2);$('umap-numeric-error').textContent='';$('umap-numeric-dialog').showModal();}
$('umap-numeric-dialog').addEventListener('close',()=>{umapNumericContext=null;});
$('umap-numeric-form').addEventListener('submit',event=>{event.preventDefault();const info=umapNumericContext;if(!info)return;try{const label=$('umap-numeric-name').value.trim();if(!label)throw new Error('请填写群体名称');const geometry=JSON.parse($('umap-numeric-geometry').value),applied=info.apply({label,geometry});if(applied===false)throw new Error('运行、来源或圈选已改变，请关闭后重新打开边界');$('umap-numeric-dialog').close();}catch(error){$('umap-numeric-error').textContent=error.message;}});

// ------------------------------------------------------------------ layout
// Free figure canvas. The editor owns DOM and geometry; these helpers give it
// the same plot pipeline the batch view uses, plus statistics and gate anchors.
const layoutGateBoxes=new Map(), layoutAxisBoxes=new Map();
function layoutGroupId(){return WS.activeGroup(state).id;}
function layoutPlanFor(entry){return planForEntry({id:entry?.id,groupId:entry?.groupId??layoutGroupId()});}
function layoutCfg(entry,item){const p=item.plot||{};return {kind:'fcs',gate:p.gate||'root',x:p.x,y:p.y,type:p.type||'dots',space:p.space||'transformed',ranges:p.ranges||{},colormap:p.colormap||state.ui.colormap,dotPalette:p.dotPalette||'blue',linePalette:p.linePalette||'auto',densityStyle:densityStyle(p.densityStyle||state.ui.densityStyle),histMode:p.histMode||state.ui.histMode,entryId:entry.id,sourceId:entry.sourceId,groupId:entry.groupId};}
async function layoutViewData(entry,item){if(!entry)throw new Error('来源样品已删除');const cfg=layoutCfg(entry,item),plan=layoutPlanFor(entry);const data=await call('view',{sampleId:entry.sourceId,plan,parent:cfg.gate,x:cfg.x,y:cfg.type==='histogram'?cfg.x:cfg.y,scan:true});return {cfg,plan,data};}
function layoutPlotOptions(entry,plan,cfg,data,item,width,height){const s=item.style||{},figureBg=(state.layouts?.items||[]).find(layout=>layout.items?.some(entry=>entry.id===item.id))?.options?.figureBackground!==false;return ordinaryPlotOptions(entry,plan,cfg,data,{width,height,title:item.title||'',subtitle:'',compact:false,preview:false,highlight:null,...(figureBg?{}:{background:'transparent'}),
 ...(s.axisSize?{axisFontSize:s.axisSize}:{}),...(s.tickSize?{tickFontSize:s.tickSize}:{}),...(s.axisColor?{axisLabelColor:s.axisColor}:{}),...(s.tickColor?{tickColor:s.tickColor}:{}),
 ...(s.xLabelOffset?{xLabelOffset:s.xLabelOffset}:{}),...(s.yLabelOffset?{yLabelOffset:s.yLabelOffset}:{})});}
function layoutGateBox(cfg,map,gate,width,height,entry,plan){
 if(!gate||!entry||!plan)return null;
 let axes,ds,detectors=[];
 try{
  const resolve=ch=>entry.channels[Core.resolveChannel(entry,ch,plan)].pnn;
  axes=[resolve(cfg.x),...(cfg.type==='histogram'?[]:[resolve(cfg.y)])];
  ds=(gate.dimensions||[]).map(d=>resolve(d.channel));
  if(plan.compensation!=='none')detectors=(typeof plan.compensation==='object'?plan.compensation?.detectors||[]:entry.spillover?.detectors||[]).map(ch=>resolve(ch));
  if(ds.length!==axes.length||new Set(ds).size!==ds.length||!axes.every(ch=>ds.includes(ch)))return null;
  if(effectiveSpace(gate)==='raw'&&plan.compensation!=='none'&&ds.some(ch=>detectors.includes(ch)))return null;
  const native=effectiveSpace(gate)!=='transformed',trs=ds.map(ch=>contextualTransform(entry,plan,ch));
  const convert=point=>{const v=point.map((value,index)=>native?trs[index].forward(value):value);return map.toPixel(ds[0]===axes[0]?v:[v[1],v[0]]);};
  const ranges=ds.map((ch,index)=>{const range=contextualRange(entry,plan,ch,cfg.ranges);return native?range.map(value=>trs[index].inverse(value)):range;});
  let points=[];
  if(gate.type==='rectangle'){
   const bounds=(gate.dimensions||[]).map((d,index)=>[d.min??ranges[index][0],d.max??ranges[index][1]]);
   if(bounds.length>=2)points=[[bounds[0][0],bounds[1][0]],[bounds[0][1],bounds[1][0]],[bounds[0][1],bounds[1][1]],[bounds[0][0],bounds[1][1]]].map(convert);
  }else if(gate.type==='polygon')points=sampledPath(gate.vertices||[],convert,true,native);
  else if(gate.type==='ellipse')points=sampledPath(Array.from({length:96},(_,i)=>ellipsePoint(gate,i*Math.PI/48)),convert,true,native);
  else if(gate.type==='quadrant')points=sampledPath(Quadrant.polygon(Quadrant.normalize(gate.quadrant),...ranges),convert,true,native);
  if(!points.length||!points.every(point=>point.every(Number.isFinite)))return null;
  const xs=points.map(point=>point[0]),ys=points.map(point=>point[1]);
  void width; void height;
  return {points,cx:(Math.min(...xs)+Math.max(...xs))/2,cy:(Math.min(...ys)+Math.max(...ys))/2,bottom:Math.max(...ys)};
 }catch{return null;}
}
function layoutGateLabelOptions(item){
 const size=Math.max(8,Math.min(48,Number(item?.style?.percentSize)||12)),color=item?.style?.percentColor;
 return item?.showPercent===false?{}:{labels:true,labelFont:size,...(color?{labelColor:color}:{})};
}
async function layoutRenderFigure(entry,item,{canvas,width,height}){
 const {cfg,plan,data}=await layoutViewData(entry,item);
 resizeCanvas(canvas,width,height);
 const ctx=canvas.getContext('2d');
 const map=Plot.draw(ctx,width,height,layoutPlotOptions(entry,plan,cfg,data,item,width,height));
 if(item.showGate!==false)contextualGates(ctx,map,cfg,entry,plan,data,layoutGateLabelOptions(item));
 const cacheBase=entry.id+':'+item.id;
 layoutAxisBoxes.set(cacheBase,{x:map.axisLabels?.x||null,y:map.axisLabels?.y||null});
 layoutGateBoxes.set(cacheBase,{plotRect:{left:map.rect.left,top:map.rect.top,width:map.rect.width,height:map.rect.height,right:map.rect.right,bottom:map.rect.bottom}});
 const gateObj=plan.gates.find(value=>value.id===cfg.gate),box=layoutGateBox(cfg,map,gateObj,width,height,entry,plan);
 if(box)layoutGateBoxes.set(cacheBase,{...layoutGateBoxes.get(cacheBase),...box});
 for(const child of plan.gates.filter(value=>(value.parent||'root')===cfg.gate)){
  const childBox=layoutGateBox(cfg,map,child,width,height,entry,plan),key=cacheBase+':'+child.id;
  if(childBox)layoutGateBoxes.set(key,childBox);else layoutGateBoxes.delete(key);
 }
 return map;
}
async function layoutFigureSvg(entry,item,{width,height}){
 const {cfg,plan,data}=await layoutViewData(entry,item);
 const plotOptions=layoutPlotOptions(entry,plan,cfg,data,item,width,height);
 const body=Plot.svg(width,height,plotOptions);
 const scratch=document.createElement('canvas');resizeCanvas(scratch,width,height);
 const map=Plot.draw(scratch.getContext('2d'),width,height,plotOptions);
 const cacheBase=entry.id+':'+item.id;
 layoutGateBoxes.set(cacheBase,{plotRect:{left:map.rect.left,top:map.rect.top,width:map.rect.width,height:map.rect.height,right:map.rect.right,bottom:map.rect.bottom}});
 const own=layoutGateBox(cfg,map,plan.gates.find(value=>value.id===cfg.gate),width,height,entry,plan);
 if(own)layoutGateBoxes.set(cacheBase,{...layoutGateBoxes.get(cacheBase),...own});
 for(const child of plan.gates.filter(value=>(value.parent||'root')===cfg.gate)){
  const childBox=layoutGateBox(cfg,map,child,width,height,entry,plan),key=cacheBase+':'+child.id;
  if(childBox)layoutGateBoxes.set(key,childBox);else layoutGateBoxes.delete(key);
 }
 if(item.showGate===false)return body;
 return withGateOverlay(body,map,cfg,entry,plan,data,width,height,layoutGateLabelOptions(item));
}
function withGateOverlay(body,map,cfg,entry,plan,data,width,height,labelOptions){
 const overlay=document.createElement('canvas');const density=2;resizeCanvas(overlay,width,height,density);
 contextualGates(overlay.getContext('2d'),map,cfg,entry,plan,data,labelOptions);
 const url=overlay.toDataURL('image/png');
 return body.replace('</svg>',`<image x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none" href="${url}"/></svg>`);
}
const layoutMetricNames={percent_parent:'% 父群体',percent_total:'% 全部',percent_reference:'% 对照',count:'事件数',median:'Median',mean:'Mean',geometric_mean:'Geo. mean',cv:'CV (%)',rcv:'Robust CV (%)',std:'SD',q01:'P01',q05:'P05',q25:'P25',q75:'P75',q95:'P95',q99:'P99'};
function layoutStatDisplay(item){const d=item?.display||{};return {showGate:d.showGate!==false,showMetric:d.showMetric!==false,showChannel:d.showChannel===true,label:typeof d.label==='string'?d.label:'',valueMode:d.valueMode==='fixed'?'fixed':'dynamic',fixedValue:typeof d.fixedValue==='string'?d.fixedValue:'',intensityDigits:Number.isInteger(d.intensityDigits)?d.intensityDigits:(Number.isInteger(item?.digits)?item.digits:1),percentDigits:Number.isInteger(d.percentDigits)?d.percentDigits:2,countDigits:Number.isInteger(d.countDigits)?d.countDigits:0};}
function layoutStatText(item,{gateLabel='',metricLabel='',channelLabel='',value=''}){const d=layoutStatDisplay(item),parts=[];if(d.label)parts.push(d.label);else if(d.showGate&&gateLabel)parts.push(gateLabel);if(d.showMetric&&metricLabel)parts.push(metricLabel);if(d.showChannel&&channelLabel)parts.push(channelLabel);if(d.valueMode==='fixed'&&d.fixedValue)parts.push(d.fixedValue);else if(value!==''&&value!=null)parts.push(value);return [item.prefix||'',parts.join(' · ')].filter(Boolean).join(' ');}
async function layoutStatValue(entry,item){
 if(!entry)throw new Error('来源样品已删除');
 const plan=layoutPlanFor(entry),gateId=item.gate||'root',channel=item.channel||$('stat-channel').value||state.ui.x,denominator=item.denominator||'root',display=layoutStatDisplay(item),gateLabel=name(gateId),metricLabel=layoutMetricNames[item.metric]||item.metric,space=statSpace(plan),channelLabel=channel?channelLabelFor(entry,plan,channel,space):'';
 if(display.valueMode==='fixed')return {text:layoutStatText(item,{gateLabel,metricLabel,channelLabel})};
 const result=await call('summary',{sampleId:entry.sourceId,plan,stats:[{gate:gateId,channel,denominator,space}],scan:true});
 const row=(result.counts||[]).find(c=>(c.id??c.gate)===gateId);
 if(['count','percent_parent','percent_total','percent_reference'].includes(item.metric)){
  if(!row)return {text:layoutStatText(item,{gateLabel,metricLabel,channelLabel,value:'—'}),error:'缺少该群体的计数'};
  if(item.metric==='count')return {text:layoutStatText(item,{gateLabel,metricLabel,channelLabel,value:'N='+number(row.count,display.countDigits)})};
  if(item.metric==='percent_parent')return {text:layoutStatText(item,{gateLabel,metricLabel,channelLabel,value:number(row.percent_parent,display.percentDigits)+'%'})};
  if(item.metric==='percent_total')return {text:layoutStatText(item,{gateLabel,metricLabel,channelLabel,value:number(row.percent_total,display.percentDigits)+'%'})};
  const t=(result.statistics||[])[0];return {text:layoutStatText(item,{gateLabel,metricLabel,channelLabel,value:number(t?.percent_reference,display.percentDigits)+'%'}),error:t?.error};
 }
 const stat=(result.statistics||[])[0];
 if(!stat||stat.error)return {text:layoutStatText(item,{gateLabel,metricLabel,channelLabel,value:'—'}),error:stat?.error||'统计失败'};
 return {text:layoutStatText(item,{gateLabel,metricLabel,channelLabel,value:number(stat[item.metric],display.intensityDigits)})};
}

function setupToolbarDock(){
 const dock=document.getElementById('toolbar-dock'),toolbar=document.querySelector('.plot-toolbar'),rows=document.querySelector('.scope-bar');
 if(!dock||!toolbar||!rows)return;
 const node=id=>document.getElementById(id);
 const copyAttributes=(from,to,names)=>{if(!from||!to)return;for(const name of names){const value=from.getAttribute(name);if(value===null){if(to.hasAttribute(name))to.removeAttribute(name);}else if(to.getAttribute(name)!==value)to.setAttribute(name,value);}};
 const copyDisabled=(from,to)=>{if(!from||!to)return;const disabled=!!from.disabled;if(to.disabled!==disabled)to.disabled=disabled;copyAttributes(from,to,['title','aria-label','aria-disabled']);};
 function sync(){
  copyDisabled(node('up-population'),node('dock-up-population'));
  copyDisabled(node('sample-actions'),node('dock-sample-actions'));
  copyAttributes(node('source-info'),node('dock-source-info'),['title','aria-label']);
  const crumbs=node('breadcrumbs'),dockCrumbs=node('dock-breadcrumbs');
  if(crumbs&&dockCrumbs&&dockCrumbs.innerHTML!==crumbs.innerHTML)dockCrumbs.innerHTML=crumbs.innerHTML;
  const count=node('view-count'),dockCount=node('dock-view-count');
  if(count&&dockCount&&dockCount.textContent!==count.textContent)dockCount.textContent=count.textContent;
  const group=node('active-group-label'),dockGroup=node('dock-group-label');
  if(group&&dockGroup&&dockGroup.innerHTML!==group.innerHTML)dockGroup.innerHTML=group.innerHTML;
  const comp=node('comp-status'),dockComp=node('dock-comp-status');
  if(comp&&dockComp){
   if(dockComp.textContent!==comp.textContent)dockComp.textContent=comp.textContent;
   const warning=comp.classList.contains('comp-warning');
   if(dockComp.classList.contains('comp-warning')!==warning)dockComp.classList.toggle('comp-warning',warning);
   copyAttributes(comp,dockComp,['title','aria-description','aria-label','aria-haspopup','aria-controls']);
  }
  schedule();
 }
 // A mirror never owns state: its clicks drive the real control.
 const wire=(dockId,sourceId)=>node(dockId)?.addEventListener('click',()=>{const target=node(sourceId);if(target&&!target.disabled)target.click();});
 wire('dock-up-population','up-population');
 wire('dock-sample-actions','sample-actions');
 wire('dock-source-info','source-info');
 wire('dock-comp-status','comp-status');
 node('dock-breadcrumbs')?.addEventListener('click',event=>{
  const button=event.target.closest('button'),origin=node('breadcrumbs');
  if(!button||!origin)return;
  const key=['data-parent','data-subset-umap'].find(name=>button.hasAttribute(name));
  if(!key)return;
  const value=button.getAttribute(key);
  const target=[...origin.querySelectorAll('button')].find(candidate=>candidate.getAttribute(key)===value);
  if(target)target.click();
 });
 // The dock lives in the toolbar's first row and is only worth showing once the
 // breadcrumb and group-scope rows have scrolled behind the sticky toolbar.
 const mirroredRows=[document.querySelector('.header-facts'),document.querySelector('.view-heading'),rows].filter(Boolean);
 let frame=0,shown=null;
 function place(){
  frame=0;
  const bar=toolbar.getBoundingClientRect(),row=rows.getBoundingClientRect();
  const show=bar.top<=1&&bar.bottom>0&&row.bottom<=bar.top+1;
  if(show===shown)return;
  shown=show;
  dock.hidden=!show;
  // The originals stay in place but leave the tab order and the accessibility
  // tree, so assistive tech is not offered two copies of the same controls.
  for(const el of mirroredRows){if(show)el.setAttribute('inert','');else el.removeAttribute('inert');}
 }
 // setTimeout (not rAF): rAF is paused in background tabs, and the dock must
 // still be in the right state when the tab is shown again.
 function schedule(){if(frame)return;frame=1;setTimeout(()=>{frame=0;place();},0);}
 const win=typeof window==='undefined'?null:window;
 if(win&&typeof win.addEventListener==='function'){
  win.addEventListener('scroll',schedule,{passive:true});
  win.addEventListener('resize',schedule);
 }
 // Scroll events cover the threshold; the observer also catches layout changes
 // and scroll restoration that move the rows without a scroll event.
 if(typeof IntersectionObserver==='function')new IntersectionObserver(schedule).observe(rows);
 // Selecting text in this sticky mirror would otherwise trigger the browser's
 // selection auto-scroll and drag the whole page; keep the page still while the
 // pointer is down inside the dock and release it on pointerup.
 let selectGuard=null;
 const hold=()=>{if(!selectGuard)return;if(window.scrollY!==selectGuard.y||window.scrollX!==selectGuard.x)window.scrollTo(selectGuard.x,selectGuard.y);};
 dock.addEventListener('pointerdown',event=>{if(event.button!==0)return;selectGuard={x:window.scrollX,y:window.scrollY,id:event.pointerId};},true);
 document.addEventListener('scroll',hold,true);
 const release=event=>{if(!selectGuard||(event&&event.pointerId!==selectGuard.id))return;selectGuard=null;};
 document.addEventListener('pointerup',release,true);
 document.addEventListener('pointercancel',release,true);
 sync();place();
 if(typeof MutationObserver==='function'){
  const observer=new MutationObserver(sync);
  for(const id of ['up-population','sample-actions','breadcrumbs','view-count','active-group-label','comp-status','source-info']){
   const el=node(id);
   if(el)observer.observe(el,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['disabled','class','title','aria-label','aria-description','aria-disabled']});
  }
 }
}
function setupFeatureControllers(){
 setupToolbarDock();
 if(typeof ResizeObserver==='function'){const bar=document.querySelector('.plot-toolbar');if(bar)new ResizeObserver(entries=>{const height=entries[0]?.contentRect?.height;if(height>0)document.documentElement.style?.setProperty('--plot-toolbar-height',Math.ceil(height+24)+'px');}).observe(bar);}
 setupDialogs();setupPanelPointer();umapController=globalThis.FacsUmapView.create({document,getRuns:()=>state.embeddings||[],getState:()=>state,getGateModel:id=>state.embeddingGates?.[id],saveGateModel:(id,model,context)=>{const before=snapshot();state.embeddingGates||={};state.embeddingGates[id]=model;pushUndo(before);persist();boardController?.render();renderDrawer();},getSources:()=>meta.samples,getGroups:()=>state.workspace.groups,getDark:dark,getGatePalette:resolvedGatePalette,notify:message,download});mergeController=globalThis.FacsMergeAnalysis.create({document,getState:()=>state,getEntries:()=>groupSamples(),getGroups:()=>[WS.activeGroup(state)],getInitialContext:mergeInitialContext,getInputContext:mergeInputContext,getDark:dark,getGatePalette:resolvedGatePalette,request:call,notify:message,download,commit:(before,text)=>{pushUndo(before);persist();message(text);}}); layoutController=globalThis.FacsLayoutEditor.create({document,getState:()=>state,getEntries:()=>groupSamples(),activeGroupId:layoutGroupId,getRail:()=>document.querySelector('.populations-pane'),renderFigure:layoutRenderFigure,figureSvg:layoutFigureSvg,statValue:layoutStatValue,snapshot,commit:(before,text)=>{pushUndo(before);persist();message(text);},setLayouts:next=>{state.layouts=next;},persist, onFigureDrop:id=>{if(!id)return;const tree=$('gate-tree'),scroll=tree?.scrollTop||0;state.ui.selected=id;state.ui.statSelected=id;state.ui.statViewId=null;treeRows();if(tree)tree.scrollTop=scroll;}, getTemplates:()=>state.layoutTemplates||{version:1,items:[]},setTemplates:next=>{state.layoutTemplates=next;},notify:message,download,getDark:dark,gateLabel:id=>name(id),gateColor:id=>gate(id)?.color,parentGate:id=>id==='root'?null:(gate(id)?.parent||'root'),gateChoices:()=>analysisPlan().gates.map(g=>[g.id,name(g.id)]),channelChoices:()=>sample().channels.map(c=>[c.pnn,c.pnn]),gateArea:(item,childGate,entry)=>layoutGateBoxes.get((entry?.id||'')+':'+item.id+(childGate?':'+childGate:''))||null,plotArea:(item,entry)=>layoutGateBoxes.get((entry?.id||'')+':'+item.id)?.plotRect||null,axisArea:(item,entry)=>layoutAxisBoxes.get((entry?.id||'')+':'+item.id)||null});
 boardController=globalThis.FacsPlotBoard.create({host:$('comparison-board'),mainPanel:$('main-plot-panel'),capturePanelUI,onActivate:(cfg,panel)=>loadPanel(cfg,panel),requestView:payload=>call('view',payload),onSampleStep:cyclePanelSample,getSampleChoices:sampleChoices,isFiltering:()=>!!$('sample-search').value,onSampleSelect:changePanelSample,getParentConfig:parentPanelConfig,layoutSelect:$('plot-layout'),addButton:$('add-current-plot'),getBoard:()=>state.ui.plotBoard,isPinned:isReference,compactTitles:overviewBoard,getPaintVersion:()=>boardPaintVersion,setBoard:(next,context={})=>{if(context.silent){state.ui.plotBoard=next;return;}const before=pendingBoardUndo||clone(state);pendingBoardUndo=null;if(!emptyPanelActive())WS.saveActive(before);state.ui.plotBoard=next;applyBoardLayout();if(!['activate-panel','sample-change','sync-sample-change'].includes(context.reason))pushUndo(before);if(!emptyPanelActive())WS.saveActive(state);queueDraft();if(['clear-panel','clear-panels','swap-panels','drop-panel','sample-change','sync-sample-change'].includes(context.reason))setTimeout(()=>{if(prunePopulationDisplays()){persist();treeRows();if((state.ui.drawer||'strategy')==='strategy')renderFullGateTree(++drawerSeq);}},0);},captureCurrent:()=>capturePlot(),getCopySource:copySource,captureGate:config=>clone(config),getSyncSampleSwitch:()=>!!state.ui.syncSampleSwitch,getRuns:()=>state.embeddings||[],describePlot:cfg=>cfg.kind==='umap'?(allSamples().find(e=>e.id===cfg.entryId)?.name||'来源样本')+' / UMAP':(allSamples().find(s=>s.id===cfg.entryId)?.name||'来源已删除').replace(/\.fcs$/i,'')+' / '+name(cfg.gate),activeAccent:()=>gateTheme().stroke,describePlotParts:cfg=>{const entry=allSamples().find(e=>e.id===cfg.entryId),sample=cfg.kind==='umap'?(entry?.name||'来源样本'):(entry?.name||'来源已删除').replace(/\.fcs$/i,'');return {sample,sampleHtml:entry?entryNameMarkup(overviewBoard()?overviewName(sample):sample):html(sample)};},renderPlot:renderBoardPlot,activatePlot:activateBoardPlot,isValid:boardValid,notify:message,sourceRoot:document});
 compensationController=globalThis.FacsCompensation.create({getState:()=>state,getSample:()=>state.ui.sampleId?sample():null,getEntries:()=>groupSamples(),getGroups:()=>[WS.activeGroup(state)],getSampleById:id=>meta.samples.find(s=>s.id===id),request:call,getGroupId:()=>WS.activeGroup(state).id,validate:validateScopeSource,getEntryPlan:planForEntry,getScopes:()=>WS.scopes(state),commitPlan:(candidate,context)=>{if(state!==context.stateIdentity||state.plan!==context.planIdentity||WS.activeGroup(state).id!==context.groupId||JSON.stringify(state.plan)!==context.planSignature)return false;if(state.ui.sampleId!==context.sampleId||WS.scopes(state).compensation!==context.shared)return false;const before=snapshot();state.plan=candidate;WS.saveActive(state);reply=null;mapping=null;statsReply=null;panelReplyCache.clear();statsCache.clear();commit(before,(context.shared?'当前组':'当前样本')+'补偿已应用，请重新检查门和对照');return true;},notify:message,document});
 advancedController=globalThis.FacsAdvanced.create({getState:()=>state,getSample:()=>sample(),getEntries:()=>groupSamples(),getSources:()=>meta.samples,getLaunchView:()=>currentView(),jobHost:$('analysis-job-host'),getGroupId:()=>WS.activeGroup(state).id,request:call,createWorker:()=>{const url=URL.createObjectURL(new Blob([$('facs-umap-vendor').textContent,'\n',$('facs-display-labels').textContent,'\n',$('facs-group-umap').textContent,'\n',$('facs-umap-worker').textContent],{type:'text/javascript'}));const w=new Worker(url);URL.revokeObjectURL(url);return w;},getGroups:()=>[WS.activeGroup(state)],onRunsChanged:()=>{if(reply||activeUmapView){if(reply)treeRows();renderDrawer();}},getRuns:()=>state.embeddings||[],saveRun:run=>{const before=snapshot();state.embeddings||=[];state.embeddings.push(run);if(globalThis.FacsEmbeddingGates){const mounted=globalThis.FacsEmbeddingGates.mount(state.embeddingAttachments,run,{parentGate:run.provenance?.gate||'root',parentDisplayId:run.provenance?.parentDisplayId||null});state.embeddingAttachments=mounted.model;}pushUndo(before);persist();},notify:message,download});
 $('comp-status').onclick=()=>{if(state.ui.sampleId)compensationController.open();};$('open-umap').onclick=()=>{if(state.ui.sampleId){if(activeBranch()){leaveSubsetMode();syncPanel(true);refresh();}advancedController.openUmap();}};$('delete-samples').onclick=()=>deleteSamples();$('restore-samples').onclick=restorePhysicalSamples;$('tracking-enabled').onchange=()=>{try{setHighlightMode({mode:'tracking',enabled:$('tracking-enabled').checked});}catch(error){syncTrackingControls();message(error.message,true);}};$('tracking-select').onchange=()=>{try{setHighlightMode({mode:'tracking',enabled:!!$('tracking-select').value,trackingGate:$('tracking-select').value||undefined});}catch(error){syncTrackingControls();message(error.message,true);}};

 $('umap-color-by').onchange=()=>{const mode=$('umap-color-by').value;$('umap-color-marker-field').hidden=mode!=='marker';umapMount?.setColor?.(mode,$('umap-color-marker').value);};$('umap-color-marker').onchange=()=>umapMount?.setColor?.($('umap-color-by').value,$('umap-color-marker').value);
 for(const [id,key]of [['auto-fill-subplots','autoFillSubplots'],['sync-sample-switch','syncSampleSwitch'],['show-population-badge','showPopulationBadge']])$(id).onchange=()=>{const before=snapshot();state.ui[key]=$(id).checked;pushUndo(before);persist();multiViewOptions();applyPopulationBadgeVisibility();if(key==='syncSampleSwitch')boardController?.render();};
 $('apply-gates-all').onchange=()=>setGatesApplyToAll($('apply-gates-all').checked);
 for(const kind of ['gates','compensation']){
  const select=$('scope-'+kind);
  if(select)select.onchange=()=>changeEditScope(kind,select.value==='group');
 }
 if($('sync-compensation'))$('sync-compensation').onclick=()=>changeEditScope('compensation',true,true);
 boardLayoutController=globalThis.FacsBoardLayout.create({board:$('comparison-board'),anchor:$('plots-workspace'),footer:document.querySelector('.plot-footnote'),getLayout:()=>state.ui.overview?'quad':state.ui.plotBoard?.layout||'single',observe:[$('board-browse'),document.querySelector('.drawer-tabs'),document.querySelector('.app-header'),$('restore-banner'),document.querySelector('.view-heading'),document.querySelector('.scope-bar'),document.querySelector('.plot-toolbar')].filter(Boolean)});
 applyBoardLayout();boardController.render();
}
function openBoardFocus(trigger){
 const host=$('comparison-board'),panel=boardController?.activePanel?.(),exit=$('exit-board-focus');
 if(boardFocus||!panel?.config||!boardController.isMulti()||!exit)return;
 boardFocus={id:panel.id,layout:state.ui.plotBoard.layout,trigger,x:window.scrollX||0,y:window.scrollY||0,left:host.scrollLeft,top:host.scrollTop};
 host.dataset.boardFocus=panel.id;$('plots-workspace').dataset.boardFocus=panel.id;
 exit.hidden=false;exit.focus({preventScroll:true});
 requestAnimationFrame(()=>{if(boardFocus?.id===panel.id){host.scrollIntoView?.({block:'nearest'});drawBase();}});
}
function closeBoardFocus(){
 const focused=boardFocus;if(!focused)return false;
 boardFocus=null;
 const host=$('comparison-board');delete host.dataset.boardFocus;delete $('plots-workspace').dataset.boardFocus;
 const exit=$('exit-board-focus');if(exit)exit.hidden=true;
 const restore=()=>{
  if(boardFocus)return;
  host.scrollLeft=focused.left;host.scrollTop=focused.top;window.scrollTo?.(focused.x,focused.y);
  const trigger=focused.trigger.isConnected?focused.trigger:host.querySelector('[data-panel-active="true"] [data-board-action="focus-view"]');
  trigger?.focus?.({preventScroll:true});drawBase();
 };
 requestAnimationFrame(restore);return true;
}
$('comparison-board').addEventListener('click',event=>{
 const button=event.target.closest?.('[data-board-action="focus-view"]');
 if(button)openBoardFocus(button);
});
const exitBoardFocus=$('exit-board-focus');
if(exitBoardFocus){
 exitBoardFocus.onclick=closeBoardFocus;
 exitBoardFocus.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&closeBoardFocus()){event.preventDefault();event.stopPropagation();}
 });
}
function applyBoardLayout(){const board=globalThis.FacsPlotBoard.normalizeBoard(state.ui.plotBoard);if(boardFocus&&(board.layout!==boardFocus.layout||board.activePanelId!==boardFocus.id||!board.panels.find(p=>p.id===boardFocus.id)?.config))closeBoardFocus();$('plots-workspace').dataset.layout=board.layout;$('plot-layout').value=board.layout;multiViewOptions();syncBrowseControls();boardLayoutController?.schedule();for(const b of document.querySelectorAll('[data-layout-choice]'))b.setAttribute('aria-pressed',String(b.dataset.layoutChoice===board.layout));}

// The header shows which build produced this file. A saved report keeps its
// own recorded version instead of whatever build the reader is running.
function paintAppVersion(){const badge=$('app-version');if(!badge)return;const v=meta.versions||{};if(!v.skill){badge.hidden=true;return;}badge.hidden=false;badge.textContent='v'+v.skill;badge.title=['FlowLens · 流镜 '+v.skill,v.python&&'Python '+v.python,v.flowkit&&'flowkit '+v.flowkit,v.flowio&&'flowio '+v.flowio].filter(Boolean).join(' · ');}
window.FacsWorkbench={enterSubset,enterClusterSubset,analysisPlan:()=>clone(analysisPlan()),getState:()=>clone(state),getMeta:()=>meta,refresh,exportPlan:buildPlan,request:call,selectGate,enterPopulation,createExclusionGate,requestGroupDeletion,capturePlot,captureDisplay,enterDisplay,populationProjection,displayTreeLayout,embeddingProjection,enterEmbedding,capturePanelUI,merge:()=>mergeController,umap:()=>umapMount,board:()=>boardController,importer:()=>importController};
function importCommitted(before,text,{activate=true,groupId,batchId=null}={}){
 syncPhysicalSources();
 const label=batchId===null?'导入 FCS':'批量导入 FCS';
 pushUndo(before,label,batchId);
 if(!activate){
  sampleRows();queueDraft();message(text);return;
 }
 const previous=WS.activeGroup(before)?.id,target=groupId||WS.activeGroup(state)?.id;
 state.ui.noSample=false;state.ui.sampleSelection=[state.ui.sampleId].filter(Boolean);state.ui.sampleAnchor=state.ui.sampleId;
 const pane=populationsPane();if(pane)pane.hidden=false;
 if(activeUmapView)leaveUmapMode();
 if(previous!==target){
  // The outgoing board belongs to the pre-import state, even if the importer
  // selected a newly created group before notifying us.
  const old=before.ui.plotBoard;
  if(previous&&old)plotBoards()[previous]=clone(old);
  isolateGroupUi(null);
 }
 lastActiveGroupId=target;
 reply=null;mapping=null;statsReply=null;++viewSeq;++drawerSeq;
 if(!focusPanelShowingSample(state.ui.sampleId)){
  const active=boardController?.activePanel?.();
  // Clear Selection deliberately blanks a panel. First import must now fill it.
  if(active?.config===null)active.config=capturePlot();
  syncPanel(true);persist();refresh();
 }
 sampleRows();queueDraft();message(text);
}
function workbenchCommands(){
 const hasSamples=state.workspace.entries.length>0,hasPlot=hasSamples&&!state.ui.noSample&&!emptyPanelActive(),ready=!booting;
 const action=(id,label,description,button,extra={})=>({id,label,description,disabled:!ready||!$(button)||$(button).disabled,run:()=>$(button).click(),...extra});
 return [
  action('import','导入 FCS','选择一个或多个文件，新建分组','import-fcs',{keywords:'open file 数据 文件'}),
  action('import-folder','导入文件夹','读取文件夹中的 FCS 文件','import-folder',{keywords:'folder 批量'}),
  action('import-plan','导入分析方案','载入单份方案或全部分组 JSON','import-plan',{disabled:!ready||!hasSamples}),
  action('exports','保存与导出','命名副本、完整归档、图表和方案','export-trigger',{keywords:'export CSV JSON HTML PNG SVG'}),
  action('save','另存为 HTML','打包当前分析和引用的事件来源','export-trigger',{shortcut:'Ctrl / ⌘ S',run:()=>exportAction('html')}),
  action('undo','撤销','撤销最近一次工作台编辑','undo',{shortcut:'Ctrl / ⌘ Z'}),
  action('redo','重做','恢复最近一次撤销的编辑','redo',{shortcut:'Ctrl / ⌘ Shift Z'}),
  action('settings','外观与操作','调整主题、界面密度与侧栏','settings',{keywords:'theme 密度 颜色 设置'}),
  action('shortcuts','查看快捷键','展开圈门与样本导航的快捷键说明','settings',{run:()=>{const section=document.querySelector('.settings-shortcuts');if(section)section.open=true;$('settings').click();}}),
  action('sources','数据来源','查看样本、仪器和采集元数据','source-info',{disabled:!ready||!meta.samples.length}),
  action('compensation','补偿设置','查看并调整当前组补偿方案','comp-status',{disabled:!ready||!hasSamples}),
  action('new-group','新增分组','创建独立的分析分组','new-group'),
  {id:'search',label:'筛选样本',description:'按样本或分组名称搜索',keywords:'find 搜索',disabled:!ready||!hasSamples,run:()=>{if(state.ui.showSampleRail===false)$('toggle-samples-rail').click();$('sample-search').focus({preventScroll:true});}},
  {id:'select-visible',label:'选择可见样本',description:'仅选择当前筛选可见的条目，保留活动图',disabled:!ready||!visibleSampleIds().length,run:selectVisibleSamples},
  {id:'expand-groups',label:'展开全部分组',description:'显示所有分组中的样本',disabled:!ready||!hasSamples||!!$('sample-search').value,run:()=>setAllGroupsCollapsed(false)},
  {id:'collapse-groups',label:'收起全部分组',description:'收起分组列表，保留当前分析',disabled:!ready||!hasSamples||!!$('sample-search').value,run:()=>setAllGroupsCollapsed(true)},
  ...[['strategy','圈门树'],['batch','批量检查'],['table','统计表'],['stats','统计绘图'],['merged','合并绘图'],['layout','组图']].map(([tab,label])=>({id:'view-'+tab,label:'切换到'+label,description:'打开'+label+'工作区',keywords:'视图 view',disabled:!ready||!hasSamples,run:()=>setTab(tab)})),
  ...[['samples','样本栏'],['populations','群体栏']].map(([rail,label])=>action('toggle-'+rail,'切换'+label,'展开或收起'+label,'toggle-'+rail+'-rail')),
  ...[['png','主图 PNG'],['svg','主图 SVG']].map(([kind,label])=>({id:'export-'+kind,label:'导出'+label,description:'导出最近绘制的当前图',disabled:!ready||!hasPlot,run:()=>exportAction(kind)}))
 ];
}
function setupWorkbenchUi(){
 setupReviewControls();
 if(!globalThis.FacsWorkbenchUI)return;
 commandController=globalThis.FacsWorkbenchUI.mount({document,getCommands:workbenchCommands,onError:error=>message('操作失败：'+error.message,true)});
 if($('command-trigger'))$('command-trigger').onclick=()=>commandController.open();
}
(async()=>{
 try{
  repairState();
  const experiment=$('experiment-title');
  if(meta.title&&meta.title!=='FlowLens · 流镜'){
   experiment.textContent=meta.title;
   experiment.title=meta.title;
   experiment.hidden=false;
  }
  paintAppVersion();$('sample-count').textContent=meta.samples.length;
  $('sample-total').textContent=nf.format(meta.samples.reduce((a,s)=>a+s.total_count,0))+' 原始事件';
  syncHistoryButtons();applyTheme(state.ui.theme||'light');
  // Read local data at boot, comparing after the starter view has normalized
  // its panel context so an untouched freshly opened report stays unprompted.
  try{draftStored=localStorage.getItem(draftKeyFor());draftSaved=JSON.parse(draftStored||'null');}catch{}
  legacyDraftBaseline=JSON.stringify(state.workspace||state.plan);appearanceBaseline=appearanceKey();
  await startWorker();
  $('plot-loading').textContent='正在绘图…';
  setupFeatureControllers();
  importController=globalThis.FacsFcsImport?.createController({getState:()=>state,getMeta:()=>meta,request:call,snapshot,commit:importCommitted,
   notify:(text,error)=>{message(text,error);if(error||/^导入(结束|已暂停)/.test(text))ioFeedback(text,error);},
   button:$('import-fcs')});
  importController?.wireRail?.();
  if(importController){
   for(const id of ['import-fcs','empty-import-fcs','import-folder','empty-folder'])$(id).disabled=false;
  }
  $('import-plan').disabled=$('save-now').disabled=$('export-trigger').disabled=false;
  await refresh();draftBaseline=draftKey();
  if(shouldOfferDraft(draftSaved))offerDraft(draftStored);
  setupWorkbenchUi();booting=false;message('准备就绪 · 数据只在本机计算；原 FCS 保持只读');
 }catch(e){booting=false;$('plot-loading').hidden=true;$('plot-error').hidden=false;$('plot-error').textContent=e.message;message(e.message,true);}
})();

})();
