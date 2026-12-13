/* Group logical rows × stable axis pairs. One numeric request per controller,
 * including extents, viewport tiles and detail; pending generations replace work.
 * No selection options preserves the legacy all-pairs/exact request protocol. */
(function(root){
  'use strict';
  const clone=value=>Array.isArray(value)?value.map(clone):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,clone(v)])):value;
  const sourceId=entry=>entry.sourceId??entry.id;
  const compensation=plan=>plan.compensation===undefined?'none':plan.compensation;
  const fluor=channel=>! /^(FSC|SSC|Time)(?:$|[-_\s])/i.test(channel);
  const GEOMETRY={rowHeader:168,columnHeader:58,columnWidth:268,rowHeight:166};
  const pairId=(x,y)=>'pair:'+JSON.stringify([x,y]);
  const signature=value=>JSON.stringify(value&&typeof value==='object'?(Array.isArray(value)?value.map(v=>JSON.parse(signature(v))):Object.fromEntries(Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>[k,JSON.parse(signature(value[k]))]))):value??null);
  function numericPlan(plan){const c=compensation(plan);return {schema_version:plan.schema_version??1,data_state:plan.data_state??'uncompensated',compensation:c&&typeof c==='object'?{detectors:c.detectors,matrix:c.matrix}:c,panel:plan.panel??{},transforms:plan.transforms??{}};}
  function selectTarget(model,target){
    model.selectedTargetPnN=typeof target==='string'?target:null;
    if(model.viewMode==='focus')model.pairs.sort((a,b)=>(a.y===target?0:1)-(b.y===target?0:1)||model.detectors.indexOf(a.y)-model.detectors.indexOf(b.y));
  }
  function buildModel(entries,currentPlan,candidatePlan,options={}){
    const sources=new Map(),detectors=[],seen=new Set(),viewMode=options.viewMode??(options.focusPnN?'focus':'all');
    if(!['focus','all'].includes(viewMode))throw new Error('未知补偿概览视图');
    const focusPnN=typeof options.focusPnN==='string'&&options.focusPnN?options.focusPnN:null;
    if(viewMode==='focus'&&!focusPnN)throw new Error('焦点视图需要实际 source PnN');
    for(const entry of entries){const id=sourceId(entry);if(typeof id!=='string'||!id)throw new Error('分析条目缺少实际 sourceId');if(!sources.has(id))sources.set(id,{id,sample:entry,names:[]});sources.get(id).names.push(entry.name||entry.id||id);}
    const add=values=>{for(const d of values||[])if(typeof d==='string'&&d&&!seen.has(d)){seen.add(d);detectors.push(d);}};
    const none=compensation(currentPlan)==='none'&&compensation(candidatePlan)==='none';
    if(viewMode==='focus'){
      // The union is metadata-driven, not restricted to spillover detectors.
      for(const source of sources.values())add((source.sample.channels||[]).map(c=>typeof c==='string'?c:c.pnn).filter(d=>typeof d==='string'&&fluor(d)));
    }else{
      for(const plan of [currentPlan,candidatePlan]){
        const c=compensation(plan);
        if(c==='embedded')for(const source of sources.values())add(source.sample.spillover?.detectors);
        else if(c&&typeof c==='object')add(c.detectors);
      }
      if(none)for(const source of sources.values())add((source.sample.channels||[]).map(c=>typeof c==='string'?c:c.pnn).filter(d=>typeof d==='string'&&fluor(d)));
    }
    const pairs=[],legacy=options.viewMode===undefined&&options.focusPnN===undefined;
    const addPair=(x,y)=>pairs.push({id:legacy?'pair-'+pairs.length:pairId(x,y),x,y});
    if(viewMode==='focus'){
      for(const target of detectors)if(target!==focusPnN)addPair(focusPnN,target);
      if(!pairs.length&&detectors.includes(focusPnN))addPair(focusPnN,null);
    }else if(detectors.length===1)addPair(detectors[0],null);
    else for(let i=0;i<detectors.length;i++)for(let j=i+1;j<detectors.length;j++)addPair(detectors[i],detectors[j]);
    const model={entries:entries.map(clone),sources:[...sources.values()],detectors,pairs,none,focusPnN,viewMode,legacy};
    selectTarget(model,options.selectedTargetPnN);return model;
  }
  function unionRanges(model,extents){
    const ranges={};
    for(const pair of model.pairs){let x=null,y=null;
      for(const source of model.sources){const row=extents.get(source.id)?.get(pair.id);if(row?.status!=='ready'||!row.included)continue;
        const merge=(a,b)=>Array.isArray(b)&&b.length===2&&b.every(Number.isFinite)&&b[0]<b[1]?(a?[Math.min(a[0],b[0]),Math.max(a[1],b[1])]:b.slice()):a;
        x=merge(x,row.xRange);if(pair.y!==null)y=merge(y,row.yRange);
      }
      if(x&&(pair.y===null||y))ranges[pair.id]={x,...(pair.y===null?{}:{y})};
    }
    return ranges;
  }
  function visibleWindow(rows,columns,scrollTop,scrollLeft,width,height,overscan=1){
    const g=GEOMETRY,row=Math.max(0,Math.floor((scrollTop-g.columnHeader)/g.rowHeight)),col=Math.max(0,Math.floor((scrollLeft-g.rowHeader)/g.columnWidth));
    return {rowStart:Math.max(0,row-overscan),rowEnd:Math.min(rows,Math.ceil((scrollTop+height-g.columnHeader)/g.rowHeight)+overscan),
      columnStart:Math.max(0,col-overscan),columnEnd:Math.min(columns,Math.ceil((scrollLeft+width-g.rowHeader)/g.columnWidth)+overscan)};
  }
  function previewConfig(value){
    if(value===undefined)return undefined;
    if(!value||value.mode!=='sampled'||!Number.isSafeInteger(value.maxEvents)||value.maxEvents<1||!Number.isSafeInteger(value.seed))throw new Error('抽样预览需要 sampled、正整数 maxEvents 与整数 seed');
    return {mode:'sampled',maxEvents:value.maxEvents,seed:value.seed};
  }
  function previewMetadata(requested,metadata,sample,previous){
    if(!requested){if(metadata!==undefined)throw new Error('精确预览收到未请求的抽样回复');return null;}
    const n=sample.event_count,total=sample.total_count??n,k=metadata?.selected_count;
    if(!metadata||metadata.mode!=='sampled'||metadata.maxEvents!==requested.maxEvents||metadata.seed!==requested.seed||
      !Number.isSafeInteger(n)||n<0||metadata.embedded_count!==n||metadata.total_count!==total||!Number.isSafeInteger(total)||total<n||
      !Number.isSafeInteger(k)||k!==Math.min(n,requested.maxEvents)||typeof metadata.sampling!=='string'||!metadata.sampling||
      typeof metadata.sampling_key!=='string'||!metadata.sampling_key||typeof metadata.cache_hit!=='boolean'||
      !Array.isArray(metadata.eventIndices)||metadata.eventIndices.length!==k)throw new Error('抽样元数据 / 事件计数无效');
    let last=-1;for(const index of metadata.eventIndices){if(!Number.isSafeInteger(index)||index<=last||index>=n)throw new Error('抽样事件索引必须为原内嵌事件的升序唯一索引');last=index;}
    const identity=signature({sampling:metadata.sampling,sampling_key:metadata.sampling_key,eventIndices:metadata.eventIndices});
    if(previous&&previous.identity!==identity)throw new Error('同一来源抽样事件身份发生变化');
    return {...metadata,eventIndices:metadata.eventIndices.slice(),identity};
  }
  const fmt=value=>Number.isFinite(value)?Number(value.toPrecision(5)).toString():'—';
  // Canvases are sized in CSS pixels but rasterized at the device pixel ratio;
  // otherwise every label is upscaled by the browser on scaled displays.
  function sizeCanvas(canvas,width,height,doc,setStyle=true){
    const dpr=Math.max(1,Number(doc?.defaultView?.devicePixelRatio)||1);
    canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    if(setStyle&&canvas.style){canvas.style.width=width+'px';canvas.style.height=height+'px';}
    canvas.dataset.dpr=String(dpr);
  }
  function drawTile(canvas,tile,pair,dark=false){
    const ctx=canvas.getContext?.('2d');if(!ctx)return;
    const dpr=Math.max(1,Number(canvas.dataset?.dpr)||1);
    if(ctx.setTransform)ctx.setTransform(dpr,0,0,dpr,0,0);
    const width=canvas.width/dpr,height=canvas.height/dpr,half=Math.floor((width-12)/2),plotTop=20,plotHeight=Math.max(1,height-plotTop-3),bins=tile.bins||Math.round(pair.y===null?tile.beforeBins.length:Math.sqrt(tile.beforeBins.length));
    let max=1;
    for(const values of [tile.beforeBins,tile.afterBins])for(const v of values||[])if(v>max)max=v;
    ctx.clearRect(0,0,width,height);ctx.fillStyle=dark?'#1c2530':'#fbfcfe';ctx.fillRect(0,0,width,height);
    for(const [index,values]of [tile.beforeBins,tile.afterBins].entries()){
      if(!values)continue;
      const left=index*(half+12),plotLeft=left+2,plotWidth=half-4,rgb=index?[46,124,117]:[101,81,141];
      ctx.fillStyle=dark?'#202a35':'#ffffff';ctx.fillRect(plotLeft,plotTop,plotWidth,plotHeight);
      ctx.fillStyle=dark?'#f1f3f5':'#263341';ctx.font='600 11px sans-serif';ctx.fillText(index?'候选':'未补偿',plotLeft,12);
      // Keep every mark inside its bin. Fractional cells avoid ceil-sized overlaps
      // (48 preview / 128 detail bins both retain at least one canvas pixel).
      const cellWidth=plotWidth/bins,cellHeight=plotHeight/bins,logMax=Math.log1p(max);
      if(pair.y===null){ctx.fillStyle='rgb('+rgb.join(',')+')';for(let x=0;x<bins;x++){if(!values[x])continue;const bar=plotHeight*Math.log1p(values[x])/logMax;ctx.fillRect(plotLeft+x*cellWidth,plotTop+plotHeight-bar,cellWidth,bar);}}
      else for(let y=0;y<bins;y++)for(let x=0;x<bins;x++){const count=values[y*bins+x];if(!count)continue;const alpha=.45+.5*Math.log1p(count)/logMax;ctx.fillStyle='rgba('+rgb.join(',')+','+alpha+')';ctx.fillRect(plotLeft+x*cellWidth,plotTop+(bins-1-y)*cellHeight,cellWidth,cellHeight);}
    }
  }
  function create(options){
    const container=options.container,document=container.ownerDocument,clock=document.defaultView||root;
    const summary=document.createElement('p'),scroller=document.createElement('div'),space=document.createElement('div');
    summary.className='comp-overview-summary form-hint';summary.setAttribute('role','status');summary.setAttribute('aria-live','polite');
    scroller.className='comp-overview-scroll';scroller.tabIndex=0;scroller.setAttribute('role','grid');scroller.setAttribute('aria-label','当前组全部样本的当前 / 候选检测器对，共享事件和范围');
    Object.assign(scroller.style||{}, {position:'relative',overflow:'auto',height:'430px',minHeight:'240px'});
    space.className='comp-overview-space';if(space.style)space.style.position='relative';scroller.appendChild(space);
    // Header coordinates belong to native layout, never to a scroll/rAF repaint.
    // The two sticky flow boxes together occupy exactly the content height; tiles
    // stay absolute, so the transparent row overlay cannot intercept canvas clicks.
    const tilesLayer=document.createElement('div'),headerLayer=document.createElement('div'),rowLayer=document.createElement('div');
    tilesLayer.className='comp-overview-tiles';Object.assign(tilesLayer.style||{},{position:'absolute',left:'0px',top:'0px',width:'100%',height:'100%'});
    headerLayer.className='comp-overview-header-layer';Object.assign(headerLayer.style||{},{position:'sticky',top:'0px',height:GEOMETRY.columnHeader+'px',zIndex:'4',pointerEvents:'none'});
    rowLayer.className='comp-overview-row-layer';Object.assign(rowLayer.style||{},{position:'sticky',left:'0px',width:GEOMETRY.rowHeader+'px',zIndex:'3',pointerEvents:'none'});
    space.appendChild(tilesLayer);space.appendChild(headerLayer);space.appendChild(rowLayer);
    let headerIdentity=null;
    const detail=document.createElement('section');detail.className='comp-overview-detail';detail.hidden=true;detail.setAttribute('aria-label','检测器对放大检查');
    container.replaceChildren(summary,scroller,detail);container.classList?.add('comp-overview');
    let generation=0,state=null,displayed=null,animation=null,disposed=false,detailSerial=0,inflight=null,pendingDetail=null;
    const cacheLimit=320;
    const isLive=owner=>!!owner&&!disposed&&!owner.stopped&&state===owner&&owner.generation===generation&&(!options.isCurrent||options.isCurrent());
    const keyFor=(id,pair)=>JSON.stringify([id,pair.id]);
    function note(owner){
      if(!isLive(owner))return;
      scroller.setAttribute('aria-busy',String(!owner.extentsReady||displayed!==owner));
      const sampling=owner.preview?' 抽样预览（每来源最多 '+owner.preview.maxEvents+'；计数与 median 仅对应抽样事件）。':'';
      summary.textContent=owner.model.entries.length+' 个分析条目 · '+owner.model.sources.length+' 个物理来源 · '+owner.model.pairs.length+' 个检测器对'+
        (owner.model.none?'。未补偿和候选均为 none；仅展示全部可用荧光候选通道，不应用补偿。':'。每列共享所有物理来源的未补偿 / 候选范围；同格两图使用相同 root 有限事件交集。')+sampling+
        (owner.extentsReady?(owner===displayed?' 滚动浏览全部行列。':' 正在更新；保留上次有效预览。'):' 正在计算全组共同范围 '+owner.extentsDone+' / '+owner.model.sources.length+'。')+(owner.message?' '+owner.message:'');
    }
    function position(node,left,top,width,height){if(node.style)Object.assign(node.style,{position:'absolute',left:left+'px',top:top+'px',width:width+'px',height:height+'px',boxSizing:'border-box'});}
    function label(className,text){const node=document.createElement('div');node.className=className;node.textContent=text;return node;}
    function axisLabel(owner,sample,plan,pnn){
      const formatter=owner.formatAxisLabel||options.formatAxisLabel||root.FacsDisplayLabels?.axisLabel;
      const descriptor=(sample.channels||[]).find(c=>(typeof c==='string'?c:c.pnn)===pnn),pns=descriptor?.pns;
      const plain=typeof pns==='string'&&pns.trim()&&pns!==pnn?pns+' ('+pnn+')':pnn;
      if(formatter){const formatted=formatter(sample,plan,pnn,{space:'transformed',physical:false});if(typeof formatted==='string'&&(!/^comp-/i.test(formatted)||/^comp-/i.test(plain)))return formatted;}
      return plain;
    }
    function channelLabel(owner,sample,plan,pnn,dark){
      const descriptor=(sample.channels||[]).find(c=>(typeof c==='string'?c:c.pnn)===pnn);
      const node=document.createElement('span'),color=(options.channelColor||root.FacsMatrixEditor?.channelColor)?.(pnn,dark,descriptor)||(dark?'#b8b8b8':'#626262');
      const emission=root.FacsMatrixEditor?.channelEmission?.(pnn,descriptor)||{swatch:'#808080',status:'unknown',label:'染料发射峰 / 滤片未知；中性色。'};
      node.className='comp-overview-channel comp-channel-label';node.textContent=axisLabel(owner,sample,plan,pnn);node.setAttribute('data-pnn',pnn);node.title=emission.label;
      if(node.style){for(const [key,value]of [['--comp-channel-color',color],['--comp-channel-swatch',emission.swatch]]){if(node.style.setProperty)node.style.setProperty(key,value);else node.style[key]=value;}node.style.color='var(--comp-channel-color)';}
      if(emission.status==='nir'||emission.status==='uv'){const badge=document.createElement('span');badge.className='comp-channel-nir';badge.textContent=' '+(emission.status==='nir'?'NIR':'UV');node.appendChild(badge);}
      return node;
    }
    function axes(owner,sample,plan,pair){return axisLabel(owner,sample,plan,pair.x)+(pair.y===null?'（直方图）':' × '+axisLabel(owner,sample,plan,pair.y));}
    function pairedLabels(owner,sample,pair){return '未补偿 '+axes(owner,sample,owner.currentPlan,pair)+'；候选 '+axes(owner,sample,owner.candidatePlan,pair);}
    function counts(owner,id,row){const metadata=owner.metadata.get(id);return (owner.preview?'抽样共同 ':'共同 ')+row.included+' / '+row.total+'；排除 '+row.excluded+(metadata?'；内嵌 '+metadata.embedded_count+' / 原始 '+metadata.total_count:'');}
    function tileDescription(owner,sample,pair,tile){const range=owner.ranges[pair.id];return pairedLabels(owner,sample,pair)+'；'+counts(owner,sourceId(sample),tile)+(range?'；X ['+range.x.map(fmt).join(', ')+']'+(pair.y===null?'':'；Y ['+range.y.map(fmt).join(', ')+']'):'')+'；median X '+fmt(tile.beforeMedians?.x)+' → '+fmt(tile.afterMedians?.x)+(pair.y===null?'':'；Y '+fmt(tile.beforeMedians?.y)+' → '+fmt(tile.afterMedians?.y))+'；未补偿 / 候选范围外 '+(tile.beforeOutOfRange??0)+' / '+(tile.afterOutOfRange??0);}
    function errorRows(owner,source,error){owner.extents.set(source.id,new Map(owner.model.pairs.map(pair=>[pair.id,{...pair,status:'error',error:'来源 '+source.id+'：'+String(error?.message||error),total:owner.preview?null:source.sample.event_count??null,included:null,excluded:null}])));}
    function accept(owner,source,response,phase,pairs){
      if(response?.sampleId!==source.id||response?.phase!==phase||response?.revision!==owner.revision||!Array.isArray(response.pairs))throw new Error('预览回复来源 / 阶段 / 版本不匹配');
      const metadata=previewMetadata(owner.preview,response.preview,source.sample,owner.metadata.get(source.id));
      if(metadata)owner.metadata.set(source.id,metadata);
      const byId=new Map();for(const row of response.pairs){if(!row||byId.has(row.id))throw new Error('预览检测器对身份重复');byId.set(row.id,row);}
      return pairs.map(pair=>{
        const row=byId.get(pair.id),error=message=>({...pair,status:'error',error:'来源 '+source.id+'：'+message});
        if(!row||row.x!==pair.x||row.y!==pair.y||!['ready','error'].includes(row.status))return error('预览缺少对应检测器对');
        if(row.status==='ready'){
          if(!Number.isSafeInteger(row.total)||!Number.isSafeInteger(row.included)||!Number.isSafeInteger(row.excluded)||row.included<0||row.excluded<0||row.included+row.excluded!==row.total||(metadata&&row.total!==metadata.selected_count))return error('预览事件计数无效');
          if(phase==='tiles'){
            const expected=pair.y===null?row.bins:row.bins*row.bins;
            if(!Number.isInteger(row.bins)||row.bins<2||row.bins>256||row.beforeBins?.length!==expected||row.afterBins?.length!==expected)return error('预览分箱无效；不会补零');
          }
        }
        return row;
      });
    }
    function cancelPaint(){
      const job=animation;if(!job)return;animation=null;
      if(job.frame!==null)clock.cancelAnimationFrame?.(job.frame);
      if(job.timer!==null)clock.clearTimeout(job.timer);
    }
    function schedule(){
      if(animation!==null||disposed)return;
      // A browser may suspend rAF while asynchronous Worker messages still arrive.
      // Race one fallback timer, never a polling loop; the loser cannot repaint.
      const job={frame:null,timer:null};animation=job;
      const run=()=>{if(animation!==job||disposed)return;cancelPaint();render();};
      const hasFrame=typeof clock.requestAnimationFrame==='function';
      if(hasFrame)job.frame=clock.requestAnimationFrame(run);
      if(animation===job)job.timer=clock.setTimeout(run,hasFrame?80:0);
    }
    function closeDetail(focus=false){++detailSerial;pendingDetail=null;detail.hidden=true;detail.replaceChildren();if(focus)scroller.focus();}
    function inspect(owner,entry,pair){
      // A retained old frame is inspectable only after it becomes current again.
      if(!isLive(owner)||!owner.extentsReady||!owner.ranges[pair.id])return Promise.resolve();
      const token=++detailSerial,id=sourceId(entry),source=owner.model.sources.find(s=>s.id===id);
      detail.hidden=false;detail.replaceChildren();
      const header=label('comp-overview-detail-header',(entry.name||entry.id)+' · '+axes(owner,entry,owner.candidatePlan,pair)),close=document.createElement('button'),status=label('comp-overview-counts','载入 128 分箱放大图…');
      close.type='button';close.className='comp-overview-detail-close';close.textContent='收起放大图';close.addEventListener('click',()=>closeDetail(true));header.appendChild(close);detail.appendChild(header);detail.appendChild(status);close.focus();detail.scrollIntoView?.({block:'nearest',behavior:'auto'});
      pendingDetail={owner,source,pairs:[pair],bins:128,token,entry,status};drive();return Promise.resolve();
    }
    function showDetail(job,tile){
      const {owner,entry,source,pairs:[pair],status}=job,range=owner.ranges[pair.id];
      if(!isLive(owner)||job.token!==detailSerial||detail.hidden)return;
      if(tile.status!=='ready'){status.textContent='放大图不可用：'+tile.error;return;}
      const description=tileDescription(owner,entry,pair,tile),canvas=document.createElement('canvas');sizeCanvas(canvas,760,300,document,false);canvas.className='comp-overview-detail-canvas';canvas.setAttribute('role','img');canvas.setAttribute('aria-label',(entry.name||source.id)+'；'+description);canvas.title=description;
      status.hidden=true;
      detail.appendChild(canvas);drawTile(canvas,tile,pair,typeof options.dark==='function'?options.dark():!!options.dark);
      if(tile.beforeOutOfRange||tile.afterOutOfRange)detail.appendChild(label('comp-overview-error','范围外 '+(tile.beforeOutOfRange??0)+' / '+(tile.afterOutOfRange??0)));
    }
    function viewport(model){return visibleWindow(model.entries.length,model.pairs.length,scroller.scrollTop||0,scroller.scrollLeft||0,scroller.clientWidth||820,scroller.clientHeight||430);}
    function wanted(owner){
      const view=viewport(owner.model),items=new Map();owner.viewport=view;
      for(let i=view.rowStart;i<view.rowEnd;i++){
        const id=sourceId(owner.model.entries[i]),source=owner.model.sources.find(s=>s.id===id);
        for(let j=view.columnStart;j<view.columnEnd;j++){
          const pair=owner.model.pairs[j];if(!owner.ranges[pair.id]||owner.tiles.has(keyFor(id,pair))||owner.extents.get(id)?.get(pair.id)?.status==='error')continue;
          if(!items.has(id))items.set(id,{source,pairs:new Map()});items.get(id).pairs.set(pair.id,pair);
        }
      }
      return items;
    }
    function renderHeaders(owner,dark){
      const {model}=owner,g=GEOMETRY,identity=signature([owner.generation,owner.extentsReady,model.pairs.map(p=>p.id),model.selectedTargetPnN,dark]);
      if(headerIdentity===identity)return;headerIdentity=identity;
      const corner=label('comp-overview-corner','');corner.setAttribute('role','columnheader');corner.setAttribute('aria-rowindex','1');corner.setAttribute('aria-colindex','1');
      corner.appendChild(label('comp-overview-corner-title','样本 / 检测器对'));corner.appendChild(label('comp-overview-corner-axes','X轴 × Y轴'));
      Object.assign(corner.style||{},{position:'sticky',left:'0px',top:'0px',width:g.rowHeader+'px',height:g.columnHeader+'px',boxSizing:'border-box',zIndex:'5',pointerEvents:'auto'});
      const headings=[corner],sample=model.sources[0]?.sample||{};
      // Pair headers are bounded by the channel metadata; keeping them mounted
      // makes horizontal scrolling independent of virtual tile publication.
      for(let j=0;j<model.pairs.length;j++){
        const pair=model.pairs[j],r=owner.ranges[pair.id],selected=model.viewMode==='focus'&&pair.y===model.selectedTargetPnN,heading=label('comp-overview-colhead'+(selected?' is-selected':''),'');
        const pairLabel=label('comp-overview-pair-label','');pairLabel.appendChild(channelLabel(owner,sample,owner.candidatePlan,pair.x,dark));
        const separator=document.createElement('span');separator.className='comp-overview-pair-separator';separator.textContent=pair.y===null?'（直方图）':' × ';pairLabel.appendChild(separator);
        if(pair.y!==null)pairLabel.appendChild(channelLabel(owner,sample,owner.candidatePlan,pair.y,dark));heading.appendChild(pairLabel);
        heading.setAttribute('role','columnheader');heading.setAttribute('aria-rowindex','1');heading.setAttribute('aria-colindex',j+2);heading.setAttribute('data-pair-id',pair.id);heading.setAttribute('aria-selected',String(selected));heading.title=pairedLabels(owner,sample,pair)+(r?'；X ['+r.x.map(fmt).join(', ')+']'+(pair.y===null?'':'；Y ['+r.y.map(fmt).join(', ')+']'):'；暂无共同有限范围');
        position(heading,g.rowHeader+j*g.columnWidth,0,g.columnWidth,g.columnHeader);if(heading.style)heading.style.pointerEvents='auto';headings.push(heading);
      }
      headerLayer.replaceChildren(...headings);
    }
    function render(){
      if(disposed)return;
      const owner=displayed||state;if(!owner||options.isCurrent&&!options.isCurrent())return;
      const {model}=owner,g=GEOMETRY,view=viewport(model),children=[],rows=[],dark=typeof options.dark==='function'?options.dark():!!options.dark;
      scroller.setAttribute('aria-rowcount',model.entries.length+1);scroller.setAttribute('aria-colcount',model.pairs.length+1);
      const contentWidth=(g.rowHeader+model.pairs.length*g.columnWidth)+'px',rowsHeight=(model.entries.length*g.rowHeight)+'px';
      if(space.style){space.style.width=contentWidth;space.style.height=(g.columnHeader+model.entries.length*g.rowHeight)+'px';}
      if(headerLayer.style)headerLayer.style.width=contentWidth;if(rowLayer.style)rowLayer.style.height=rowsHeight;
      renderHeaders(owner,dark);
      for(let i=view.rowStart;i<view.rowEnd;i++){
        const entry=model.entries[i],id=sourceId(entry),heading=label('comp-overview-rowhead',entry.name||entry.id||id);
        heading.setAttribute('role','rowheader');heading.setAttribute('aria-rowindex',i+2);heading.setAttribute('aria-colindex','1');heading.title='source '+id;position(heading,0,i*g.rowHeight,g.rowHeader,g.rowHeight);if(heading.style)heading.style.pointerEvents='auto';rows.push(heading);
        for(let j=view.columnStart;j<view.columnEnd;j++){
          const pair=model.pairs[j],tile=owner.tiles.get(keyFor(id,pair)),extent=owner.extents.get(id)?.get(pair.id),cell=document.createElement('div'),selected=model.viewMode==='focus'&&pair.y===model.selectedTargetPnN;
          cell.className='comp-overview-cell'+(selected?' is-selected':'');cell.setAttribute('role','gridcell');cell.setAttribute('data-pair-id',pair.id);cell.setAttribute('aria-selected',String(selected));cell.setAttribute('aria-rowindex',i+2);cell.setAttribute('aria-colindex',j+2);position(cell,g.rowHeader+j*g.columnWidth,g.columnHeader+i*g.rowHeight,g.columnWidth,g.rowHeight);
          if(tile?.status==='ready'){
const description=tileDescription(owner,entry,pair,tile),canvas=document.createElement('canvas');sizeCanvas(canvas,244,116,document);canvas.className='comp-overview-canvas';canvas.setAttribute('role','img');canvas.setAttribute('aria-label',(entry.name||id)+'；'+description);cell.appendChild(canvas);drawTile(canvas,tile,pair,typeof options.dark==='function'?options.dark():!!options.dark);
            cell.title=description;
            if(tile.beforeOutOfRange||tile.afterOutOfRange)cell.appendChild(label('comp-overview-error','范围外 '+tile.beforeOutOfRange+' / '+tile.afterOutOfRange));
            const inspectButton=document.createElement('button');inspectButton.type='button';inspectButton.className='comp-overview-inspect';inspectButton.textContent='放大';inspectButton.disabled=!isLive(owner);inspectButton.setAttribute('aria-label','放大 '+(entry.name||entry.id)+' '+pairedLabels(owner,entry,pair));
            inspectButton.addEventListener('click',()=>inspect(owner,entry,pair));cell.appendChild(inspectButton);canvas.style&&(canvas.style.cursor='zoom-in');canvas.addEventListener('click',()=>inspect(owner,entry,pair));
          }else if(tile?.status==='error'||extent?.status==='error')cell.appendChild(label('comp-overview-error',tile?.error||extent.error));
          else if(owner.extentsReady&&!owner.ranges[pair.id])cell.appendChild(label('comp-overview-error','无共同有限事件可预览；不会补零'));
          else cell.appendChild(label('comp-overview-counts',owner.extentsReady?'载入未补偿 / 候选…':'计算全组共同范围…'));
          children.push(cell);
        }
      }
      rowLayer.replaceChildren(...rows);tilesLayer.replaceChildren(...children);drive();
    }
    function completeExtents(owner){
      if(!isLive(owner)||owner.extentsReady)return;
      if(!owner.retainRanges)owner.ranges=unionRanges(owner.model,owner.extents);
      owner.extentsReady=true;owner.resolve?.(true);owner.resolve=null;
      if(!displayed||displayed.context!==owner.context)displayed=owner;
      if(!Object.keys(owner.ranges).length)displayed=owner;
      note(owner);schedule();
    }
    function nextJob(){
      const owner=state;if(!isLive(owner)||!owner.model.pairs.length)return null;
      // Ranges only change on open/refit. While they are retained from the
      // previous frame the extents pass has nothing to contribute that the
      // tiles do not carry, so it is skipped entirely: with a large group a
      // coefficient edit then costs only the visible cells instead of one
      // round trip per physical source.
      const needsExtents=!owner.extentsReady&&!owner.retainRanges&&owner.extentsDone<owner.model.sources.length;
      if(needsExtents)return {owner,source:owner.model.sources[owner.extentsDone],phase:'extents',pairs:owner.model.pairs};
      if(pendingDetail&&isLive(pendingDetail.owner)){const job=pendingDetail;pendingDetail=null;if(job.token===detailSerial&&!detail.hidden)return {...job,phase:'tiles'};}
      const item=wanted(owner).values().next().value;
      if(item)return {owner,source:item.source,pairs:[...item.pairs.values()],phase:'tiles',bins:48};
      completeExtents(owner);
      return null;
    }
    async function drive(){
      if(inflight||disposed)return;
      const job=nextJob();if(!job)return;
      const {owner,source,phase,pairs}=job;
      const payload={sampleId:source.id,currentPlan:clone(owner.currentPlan),candidatePlan:clone(owner.candidatePlan),pairs:clone(pairs),phase,...(phase==='tiles'?{ranges:clone(owner.ranges),bins:job.bins}:{}),revision:owner.revision,...(owner.preview?{preview:clone(owner.preview)}:{})};
      inflight=job;
      // This is the only request call site. No per-generation asynchronous loops.
      try{
        const response=await options.request('compensation-overview',payload);
        if(!isLive(owner))return;
        const rows=accept(owner,source,response,phase,pairs);
        if(phase==='extents'){owner.extents.set(source.id,new Map(rows.map(row=>[row.id,row])));if(rows.some(row=>row.status==='error'))schedule();}
        else if(job.token!==undefined)showDetail(job,rows[0]);
        else{
          for(const row of rows){const key=keyFor(source.id,row);owner.tiles.delete(key);owner.tiles.set(key,row);}
          if(rows.some(row=>row.status==='ready')||!displayed)displayed=owner;
          const view=owner.viewport||viewport(owner.model),capacity=(view.rowEnd-view.rowStart)*(view.columnEnd-view.columnStart);
          while(owner.tiles.size>Math.max(cacheLimit,capacity,pairs.length))owner.tiles.delete(owner.tiles.keys().next().value);
        }
      }catch(error){
        if(!isLive(owner))return;
        if(phase==='extents')errorRows(owner,source,error);
        else if(job.token!==undefined)showDetail(job,{status:'error',error:String(error?.message||error)});
        else for(const pair of pairs)owner.tiles.set(keyFor(source.id,pair),{...pair,status:'error',error:'来源 '+source.id+'：'+String(error?.message||error)});
        owner.message='预览错误：'+String(error?.message||error);
      }finally{
        inflight=null;
        if(isLive(owner)){
          if(phase==='extents'){owner.extentsDone++;if(owner.extentsDone===owner.model.sources.length)completeExtents(owner);}
          note(owner);
          // Extents only feed ranges and error badges; repainting the whole grid
          // after each of them is what made large groups feel frozen. They paint
          // only when they report an error or finish (completeExtents schedules).
          if(phase!=='extents')schedule();
        }
        // An obsolete job finishes here and immediately yields to only the latest.
        drive();
      }
    }
    function stop(){generation++;if(state){state.stopped=true;state.resolve?.(false);state.resolve=null;}closeDetail();}
    function setPending(message='正在更新；保留上次有效预览。'){
      if(disposed)return;stop();summary.textContent=message;scroller.setAttribute('aria-busy','true');schedule();
    }
    function setSelection(selection={}){
      const model=state?.model||displayed?.model;if(!model||disposed)return false;
      const focus=selection.focusPnN===undefined?model.focusPnN:selection.focusPnN,mode=selection.viewMode??model.viewMode;
      if(focus!==model.focusPnN||mode!==model.viewMode)return false;
      if(selection.selectedTargetPnN!==undefined){
        selectTarget(model,selection.selectedTargetPnN);
        if(displayed&&displayed.model!==model&&displayed.model.focusPnN===focus&&displayed.model.viewMode===mode)selectTarget(displayed.model,selection.selectedTargetPnN);
      }
      schedule();return true;
    }
    function update(config){
      if(disposed)return Promise.resolve(false);
      const model=buildModel(config.entries,config.currentPlan,config.candidatePlan,config),preview=previewConfig(config.preview);
      const physical=model.sources.map(s=>({id:s.id,sample:s.sample})),axesKey=model.pairs.map(p=>[p.id,p.x,p.y]).sort((a,b)=>signature(a).localeCompare(signature(b)));
      const current=numericPlan(config.currentPlan),candidate=numericPlan(config.candidatePlan);
      const context=signature({physical,entries:model.entries.map(e=>[e.id,sourceId(e)]),axes:axesKey,focus:model.focusPnN,mode:model.viewMode,preview,current,candidate:{data_state:candidate.data_state,panel:candidate.panel,transforms:candidate.transforms}});
      const numeric=signature({context,candidate});
      if(!config.refit&&state&&!state.stopped&&state.numeric===numeric){setSelection({focusPnN:model.focusPnN,viewMode:model.viewMode,selectedTargetPnN:model.selectedTargetPnN});return state.done;}
      const previous=state?.context===context?state:displayed?.context===context?displayed:null;
      stop();
      let resolve;const done=new Promise(r=>{resolve=r;});
      const retainRanges=!!previous?.extentsReady&&!config.refit;
      const owner={generation,revision:'comp-sheet-'+generation,model,context,numeric,preview,formatAxisLabel:config.formatAxisLabel,currentPlan:clone(config.currentPlan),candidatePlan:clone(config.candidatePlan),
        extents:new Map(),ranges:retainRanges?clone(previous.ranges):{},retainRanges,metadata:new Map(previous?.metadata||[]),tiles:new Map(),extentsDone:0,extentsReady:false,done,resolve,stopped:false,message:''};state=owner;
      scroller.setAttribute('aria-busy','true');
      if(!model.pairs.length){owner.extentsReady=true;displayed=owner;owner.resolve(true);owner.resolve=null;summary.textContent='没有可用的实际荧光检测器；未补偿 / 候选均未应用额外补偿。';scroller.setAttribute('aria-busy','false');schedule();return done;}
      note(owner);render();drive();return done;
    }
    function clear(message='草稿未应用。'){
      stop();cancelPaint();state=null;displayed=null;headerIdentity=null;tilesLayer.replaceChildren();headerLayer.replaceChildren();rowLayer.replaceChildren();if(space.style){space.style.width='0px';space.style.height='0px';}if(headerLayer.style)headerLayer.style.width='0px';if(rowLayer.style)rowLayer.style.height='0px';summary.textContent=message;scroller.setAttribute('aria-busy','false');
    }
    const onScroll=()=>schedule();scroller.addEventListener('scroll',onScroll,{passive:true});
    const observer=typeof root.ResizeObserver==='function'?new root.ResizeObserver(schedule):null;observer?.observe(scroller);
    return {update,setPending,setSelection,clear,repaint:schedule,dispose(){clear();disposed=true;observer?.disconnect();scroller.removeEventListener?.('scroll',onScroll);},get model(){return state?.model;}};
  }
  const api={create,buildModel,unionRanges,visibleWindow,drawTile,GEOMETRY};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.FacsCompSheet=api;
})(typeof globalThis!=='undefined'?globalThis:this);
