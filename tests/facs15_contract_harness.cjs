'use strict';

// Test-only DOM and transport. Production app/controller/engine/worker code runs
// unchanged, apart from an in-memory lexical bridge and skipped auto-bootstrap.
// This deliberately does not claim browser layout, native drag/drop, or capture QA.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const plain = value => JSON.parse(JSON.stringify(value,(_,item)=>ArrayBuffer.isView(item)?Array.from(item):item));
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const unescape = value => String(value).replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
const safeJSON = value => JSON.stringify(value).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
function scriptBody(html, id) {
  const key = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const found = html.match(new RegExp('<script\\b(?=[^>]*\\bid="' + key + '")[^>]*>([\\s\\S]*?)<\\/script>','i'));
  assert.ok(found, 'Missing embedded script ' + id);
  return found[1];
}
function context2d() {
  const calls = [], ctx = {calls, measureText:text=>({width:String(text).length*6}),
    createImageData:(w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)}),
    createPattern:()=>({}), createLinearGradient:()=>({addColorStop(){}})};
  for (const method of ['save','restore','beginPath','closePath','moveTo','lineTo','stroke','fill','clip','clearRect','fillRect','strokeRect','rect','arc','ellipse','setLineDash','setTransform','resetTransform','translate','rotate','scale','drawImage','fillText','putImageData']) {
    ctx[method] = (...args) => calls.push({method,args});
  }
  return ctx;
}
function selectorParts(selector) {return selector.split(/\s*,\s*/).map(s=>s.trim());}
class Node {
  constructor(tag, doc) {
    this.tagName=tag.toUpperCase(); this.ownerDocument=doc; this.parentNode=null; this.children=[];
    this.attributes=new Map(); this.listeners=new Map(); this.style={setProperty(k,v){this[k]=v;},getPropertyValue(k){return this[k]||'';},getPropertyPriority(){return '';},removeProperty(k){delete this[k];}};
    this._text=''; this._html=''; this.value=''; this.checked=false; this.hidden=false; this.disabled=false; this.open=false;
    this.clientWidth=640; this.clientHeight=540; this.width=640; this.height=540;
    this.scrollLeft=0; this.scrollTop=0; this._capture=new Set(); this._context=context2d(); this._context.canvas=this;
    const classes=new Set();
    this.classList={add:(...v)=>v.forEach(x=>classes.add(x)),remove:(...v)=>v.forEach(x=>classes.delete(x)),
      contains:x=>classes.has(x),toggle:(x,on)=>{const next=on===undefined?!classes.has(x):!!on;next?classes.add(x):classes.delete(x);return next;},
      toString:()=>[...classes].join(' ')};
    this.dataset=new Proxy({}, {set:(obj,key,value)=>{obj[key]=String(value);this.attributes.set('data-'+String(key).replace(/[A-Z]/g,c=>'-'+c.toLowerCase()),String(value));return true;}});
  }
  // Axis bounds are assigned as numbers by the app; native DOM values are strings.
  get value(){return this._value;} set value(value){this._value=String(value);}
  get id(){return this.getAttribute('id')||'';} set id(value){this.setAttribute('id',value);}
  get className(){return this.classList.toString();} set className(value){this.classList.remove(...this.className.split(/\s+/).filter(Boolean));this.classList.add(...String(value).split(/\s+/).filter(Boolean));}
  get parentElement(){return this.parentNode?.tagName==='#DOCUMENT'?null:this.parentNode;}
  get firstElementChild(){return this.children[0]||null;} get childNodes(){return this.children;}
  get nextSibling(){return this.parentNode?.children[this.parentNode.children.indexOf(this)+1]||null;}
  get isConnected(){return !!this.ownerDocument?.contains(this);}
  get options(){return this.children.filter(c=>c.tagName==='OPTION');}
  get selectedOptions(){return this.options.filter(c=>c.value===this.value||c.selected);}
  get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
  set textContent(value){this.replaceChildren();this._text=String(value??'');this._html='';}
  get innerHTML(){return this._html;} set innerHTML(value){this.replaceChildren();this._text='';this._html=String(value);parseInto(this,String(value));}
  get outerHTML(){return '<'+this.tagName.toLowerCase()+[...this.attributes].map(([k,v])=>' '+k+'="'+escape(v)+'"').join('')+'>'+(['SCRIPT','STYLE'].includes(this.tagName)?this._text:escape(this._text))+this.children.map(c=>c.outerHTML).join('')+'</'+this.tagName.toLowerCase()+'>';}
  setAttribute(name,value){value=String(value);this.attributes.set(name,value);if(name==='class')this.className=value;if(name.startsWith('data-'))this.dataset[name.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=value;if(name==='value')this.value=value;if(name==='hidden')this.hidden=true;if(name==='disabled')this.disabled=true;}
  getAttribute(name){return this.attributes.get(name)??null;} hasAttribute(name){return this.attributes.has(name);}
  toggleAttribute(name,force){const next=force===undefined?!this.hasAttribute(name):!!force;next?this.setAttribute(name,''):this.removeAttribute(name);return next;}
  removeAttribute(name){this.attributes.delete(name);if(name==='hidden')this.hidden=false;if(name==='disabled')this.disabled=false;}
  append(...nodes){for(let node of nodes){if(typeof node==='string'){this._text+=node;continue;}node.remove();node.parentNode=this;this.children.push(node);}}
  appendChild(node){this.append(node);return node;} prepend(...nodes){for(const node of [...nodes].reverse()){node.remove();node.parentNode=this;this.children.unshift(node);}}
  insertBefore(node,reference){if(reference==null)return this.appendChild(node);assert.equal(reference.parentNode,this);node.remove();this.children.splice(this.children.indexOf(reference),0,node);node.parentNode=this;return node;}
  replaceChildren(...nodes){for(const node of [...this.children])node.remove();this._text='';this.append(...nodes);}
  removeChild(node){assert.equal(node.parentNode,this);node.remove();return node;}
  replaceWith(node){const parent=this.parentNode;if(!parent)return;const at=parent.children.indexOf(this);node.remove();this.remove();parent.children.splice(at,0,node);node.parentNode=parent;}
  remove(){if(this.parentNode){const p=this.parentNode;this.parentNode=null;p.children.splice(p.children.indexOf(this),1);}}
  contains(node){return this===node||this.children.some(child=>child.contains(node));}
  matches(selector){return selectorParts(selector).some(part=>{
    if(part===':modal')return this.tagName==='DIALOG'&&!!this.open;
    const child=part.match(/^(.*?)\s*>\s*([^>]+)$/);
    if(child)return this.matches(child[2].trim())&&!!this.parentElement?.matches(child[1].trim());
    if(part.includes(' '))part=part.split(/\s+/).at(-1);
    const attrs=[...part.matchAll(/\[([^=\]\s]+)(?:\s*=\s*["']?([^"'\]]*)["']?)?\]/g)];
    for(const m of attrs)if(!this.hasAttribute(m[1])||(m[2]!==undefined&&this.getAttribute(m[1])!==m[2]))return false;
    let rest=part.replace(/\[[^\]]*\]/g,'');
    const id=rest.match(/#([\w-]+)/);if(id&&this.id!==id[1])return false;
    for(const m of rest.matchAll(/\.([\w-]+)/g))if(!this.classList.contains(m[1]))return false;
    rest=rest.replace(/[#.][\w-]+/g,'');
    return !rest||rest==='*'||this.tagName.toLowerCase()===rest.toLowerCase();
  });}
  closest(selector){return this.matches(selector)?this:this.parentNode?.closest(selector)||null;}
  querySelectorAll(selector){const result=[];for(const child of this.children){if(child.matches(selector))result.push(child);result.push(...child.querySelectorAll(selector));}return result;}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  addEventListener(type,fn,options){if(!this.listeners.has(type))this.listeners.set(type,[]);this.listeners.get(type).push({fn,capture:options===true||!!options?.capture});}
  removeEventListener(type,fn){this.listeners.set(type,(this.listeners.get(type)||[]).filter(r=>r.fn!==fn));}
  focus(){this.ownerDocument.activeElement=this;} select(){} setSelectionRange(){}
  getBoundingClientRect(){return {left:0,top:0,right:this.clientWidth,bottom:this.clientHeight,width:this.clientWidth,height:this.clientHeight};}
  getContext(){return this._context;}
  setPointerCapture(id){this._capture.add(id);} hasPointerCapture(id){return this._capture.has(id);} releasePointerCapture(id){this._capture.delete(id);}
  showModal(){this.ownerDocument.dispatchSync(this,'beforetoggle',{newState:'open'});this.open=true;this.setAttribute('open','');} close(){this.open=false;this.removeAttribute('open');this.ownerDocument.dispatchSync(this,'close');}
  hidePopover(){} showPopover(){} scrollIntoView(){} toDataURL(){return 'data:image/png;base64,';}
  toBlob(fn,type){if(this.ownerDocument.onCanvasBlob)this.ownerDocument.onCanvasBlob(this,fn,type);else fn(new Blob(['fixture'],{type}));}
  click(){return this.ownerDocument.fire(this,'click');}
  dispatchEvent(event){return !this.ownerDocument.dispatchSync(this,event.type,event).defaultPrevented;}
}
function parseInto(parent, html) {
  const doc=parent.ownerDocument||parent, stack=[parent], voids=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
  const token=/<!--[\s\S]*?-->|<![^>]*>|<script\b[^>]*>[\s\S]*?<\/script>|<\/?[^>]+>|[^<]+/gi;
  for(const hit of html.matchAll(token)){
    const text=hit[0];if(text.startsWith('<!'))continue;
    if(text.startsWith('</')){if(stack.length>1)stack.pop();continue;}
    if(text.startsWith('<')){
      const open=text.match(/^<([\w-]+)([^>]*?)>/);if(!open)continue;
      const node=new Node(open[1],doc);
      for(const attr of open[2].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))node.setAttribute(attr[1],unescape(attr[2]??attr[3]??attr[4]??''));
      stack.at(-1).append(node);
      if(node.tagName==='SCRIPT'){node.textContent=text.slice(open[0].length,text.toLowerCase().lastIndexOf('</script>'));continue;}
      if(!voids.has(open[1].toLowerCase())&&!text.endsWith('/>'))stack.push(node);
    }else stack.at(-1)._text+=unescape(text);
  }
}
function makeDocument(html){
  const doc=new Node('#document',null);doc.ownerDocument=doc;doc.defaultView={AbortController,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1,cancelAnimationFrame(){}};doc.activeElement=null;
  doc.created=[];doc.createElement=tag=>{const node=new Node(tag,doc);doc.created.push(node);return node;};doc.getElementById=id=>doc.querySelector('#'+id);doc.elementFromPoint=()=>doc.pointTarget||null;
  parseInto(doc,html);doc.documentElement=doc.querySelector('html')||doc;doc.body=doc.querySelector('body')||doc;
  doc.dispatchSync=(target,type,detail={})=>{
    const e={type,target,button:0,pointerId:1,isPrimary:true,defaultPrevented:false,stopped:false,
      preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.stopped=true;this.immediate=true;},...detail};
    const chain=[];for(let node=target;node;node=node.parentNode)chain.push(node);
    for(const capture of [true,false]){
      for(const node of capture?[...chain].reverse():chain){
        for(const {fn,capture:phase} of [...(node.listeners.get(type)||[])])if(phase===capture){const result=fn(e);assert.ok(!result?.then,'Synchronous fixture event must not await an async listener');if(e.immediate)break;}
        if(!capture&&!e.immediate&&typeof node['on'+type]==='function'){const result=node['on'+type](e);assert.ok(!result?.then,'Synchronous fixture event must not await an async handler');}
        if(e.stopped)break;
      }
      if(e.stopped)break;
    }
    return e;
  };
  doc.fire=async(target,type,detail={})=>{
    const e={type,target,button:0,pointerId:1,isPrimary:true,defaultPrevented:false,stopped:false,
      preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.stopped=true;this.immediate=true;},...detail};
    const chain=[];for(let node=target;node;node=node.parentNode)chain.push(node);
    for(const capture of [true,false])for(const node of capture?[...chain].reverse():chain){
      for(const {fn,capture:phase} of [...(node.listeners.get(type)||[])])if(phase===capture){await fn(e);if(e.immediate)break;}
      if(!capture&&!e.immediate&&typeof node['on'+type]==='function')await node['on'+type](e);
      if(e.stopped)break;
    }
    return e;
  };
  return doc;
}
const assetNames={STYLE:'report.css',QUADRANT:'quadrant.js',ENGINE:'engine.js',DISPLAYLABELS:'display-labels.js',HIGHLIGHTMODE:'highlight-mode.js',WORKBENCHCORE:'workbench-core.js',BOARDLAYOUT:'board-layout.js',TREECAMERA:'tree-camera.js',COMPOVERVIEW:'compensation-overview.js',WORKER:'worker.js',PLOT:'plot.js',STATS:'stats.js',POPVIEWS:'population-views.js',DIALOGS:'dialogs.js',WORKSPACE:'workspace.js',TREE:'tree.js',PLOTBOARD:'plotboard.js',GROUPUMAP:'group-umap.js',EMBEDDINGGATES:'embedding-gates.js',SUBSETANALYSIS:'subset-analysis.js',LAYOUTPICKER:'layout-picker.js',UMAPVIEW:'umap-view.js',MERGEFIGURE:'merge-figure.js',MERGEANALYSIS:'merge-analysis.js',LAYOUTMODEL:'layout-model.js',LAYOUTEDITOR:'layout-editor.js',MATRIXEDITOR:'matrix-editor.js',COMPSHEET:'compensation-sheet.js',COMPENSATION:'compensation.js',ADVANCED:'advanced.js',UMAPVENDOR:'vendor/umap-js.min.js',UMAPWORKER:'umap-worker.js',NOTICES:'vendor/THIRD_PARTY.txt',WORKBENCHUI:'workbench-ui.js',APP:'app.js',FCSPARSER:'fcs-parser.js',FCSIMPORT:'fcs-import.js',AUTOCOMP:'autocomp.js'};
function plan(gates=[]){return {schema_version:1,compensation:'none',data_state:'uncompensated',panel:{},transforms:{},gates,statistics:[],plots:[],seed:42};}
function syntheticFixture(assetDir, options={}){
  const columns=options.columns||[[10,25,35,50,70,85,95,45],[10,25,70,50,70,85,95,40],[15,20,40,60,80,30,50,70]];
  const n=columns[0].length, channels=options.channels||['X','Y','Z'];
  const samples=(options.ids||['s1','s2']).map((id,index)=>({id,name:id+'.fcs',event_count:n,total_count:n,
    channels:channels.map((pnn,j)=>({pnn,pns:options.pns?.[pnn]||'',range:100,dtype:'f8',length:n,offset:j*n*8})),
    ...(options.samplePatch||{}),
    source:{path:'/readonly/'+id+'.fcs',sha256:String(index+1).repeat(64),representation:{version:1,preprocessing:'flowkit-preprocess-v1',scope:'all',event_count:n,total_count:n,channels:channels.slice().sort()}}}));
  const meta={report_id:'contract15',title:'FACS 1.5 contracts',max_events:0,samples,...(options.shell?{shell:true}:{}),...(options.versions?{versions:options.versions}:{})};
  const state={plan:options.plan||plan(),ui:{sampleId:'s1',parent:'root',selected:'root',x:'X',y:'Y',type:'dots',ranges:{X:[0,100],Y:[0,100],Z:[0,100]},views:{},tableColumns:[],colormap:'classic',histMode:'count',...options.ui}};
  const blocks={};
  for(const sample of samples){const bytes=Buffer.alloc(n*channels.length*8);columns.forEach((col,j)=>col.forEach((value,i)=>bytes.writeDoubleLE(value,(j*n+i)*8)));blocks[sample.id]=zlib.gzipSync(bytes).toString('base64');}
  const values={TITLE:meta.title,META:safeJSON(meta),STATE:safeJSON(state),EVENTS:Object.entries(blocks).map(([id,value])=>'<script id="events-'+id+'" type="application/octet-stream">'+value+'</script>').join('\n')};
  const template=fs.readFileSync(path.join(assetDir,'template.html'),'utf8');
  return template.replace(/@@([A-Z][A-Z0-9_]*)@@/g,(_,key)=>{
    if(Object.hasOwn(values,key))return values[key];
    assert.ok(assetNames[key],'Add new template asset mapping for '+key);
    return fs.readFileSync(path.join(assetDir,assetNames[key]),'utf8').replace(/<\/script/gi,'<\\/script');
  });
}
function createHarness(assetDir, options={}){
  const html=options.html||syntheticFixture(assetDir,options), doc=makeDocument(html), downloads=[],requests=[],failures=[],pending=new Set(),observers=[],storageWrites=[];
  // In-memory localStorage. Storage writes are debounced through setTimeout(350),
  // which this harness never runs, so draft tests call the app's own saveDraft().
  // `storage.quota` reproduces a full per-origin bucket to keep the write path
  // (eviction, honest save-status) testable; without a quota writes always succeed.
  const storageMap=new Map(Object.entries(options.storage?.seed||{}));
  const storageBytes=()=>{let total=0;for(const [key,value] of storageMap)total+=key.length+value.length;return total;};
  const localStorageStub={getItem:key=>storageMap.has(key)?storageMap.get(key):null,
    setItem:(key,value)=>{value=String(value);
      const after=storageBytes()-(storageMap.has(key)?key.length+storageMap.get(key).length:0)+key.length+value.length;
      if(options.storage?.quota!=null&&after>options.storage.quota)throw Object.assign(new Error('Setting the value exceeded the quota'),{name:'QuotaExceededError'});
      storageMap.set(key,value);storageWrites.push({key,value});},
    removeItem:key=>{storageMap.delete(key);},
    key:index=>[...storageMap.keys()][index]??null,
    get length(){return storageMap.size;}};
  const data=JSON.parse(scriptBody(html,'facs-meta'));
  const track=promise=>{pending.add(promise);promise.then(()=>pending.delete(promise),e=>{pending.delete(promise);failures.push(e);});return promise;};
  const host=vm.createContext({document:doc,window:{},console,Blob,Buffer,ArrayBuffer,Uint8Array,structuredClone,AbortController,TextEncoder,TextDecoder,
    crypto:crypto.webcrypto,URL,atob,btoa,DecompressionStream,CompressionStream,ReadableStream,performance,
    Event,Path2D:class{constructor(path){this.path=path;}},PointerEvent:class{constructor(type,detail){Object.assign(this,detail,{type});}},
    DataTransfer:class{constructor(){this.map=new Map();this.effectAllowed='';this.dropEffect='';}setData(type,value){this.map.set(type,String(value));}getData(type){return this.map.get(type)||'';}get types(){return [...this.map.keys()];}},
    DragEvent:class extends Event{constructor(type,detail={}){super(type);this.dataTransfer=detail.dataTransfer||null;this.clientX=detail.clientX;this.clientY=detail.clientY;}},
    setTimeout:(fn,ms)=>ms===0?setTimeout(fn,0):0,clearTimeout:id=>clearTimeout(id),requestAnimationFrame:()=>1,cancelAnimationFrame(){},devicePixelRatio:1,
    getComputedStyle:()=>({colorScheme:'light',direction:'ltr'}),matchMedia:()=>({matches:false,addEventListener(){}}),
    ResizeObserver:class{observe(){}disconnect(){}},IntersectionObserver:class{constructor(callback){this.callback=callback;this.targets=new Set();observers.push(this);}observe(node){this.targets.add(node);}unobserve(node){this.targets.delete(node);}disconnect(){this.targets.clear();}},
    HTMLElement:Node,scheduler:{yield:()=>Promise.resolve()},localStorage:localStorageStub,CSS:{supports:()=>false},innerWidth:1800,innerHeight:1000});
  Object.assign(doc.defaultView,{setTimeout:host.setTimeout,clearTimeout:host.clearTimeout});
  const worker=vm.createContext({console,Blob,DecompressionStream,atob,performance,TextEncoder,TextDecoder,crypto:crypto.webcrypto});
  worker.self=worker;worker.postMessage=message=>host.__contracts.deliver(message);
  // Both realms execute the bytes embedded in the report, including saved HTML.
  // The host follows production script order rather than a second dependency list.
  for(const id of ['facs-quadrant','facs-engine','facs-plot','facs-comp-overview','facs-worker'])vm.runInContext(scriptBody(html,id),worker,{filename:'contracts-worker/'+id});
  const loadedScripts=[],seenScripts=new Set();
  for(const node of doc.querySelectorAll('script')){
    const type=(node.getAttribute('type')||'').toLowerCase();
    if(type&&!['text/javascript','application/javascript'].includes(type)||node.id==='facs-app')continue;
    assert.ok(node.id,'Every executable report script needs a stable asset ID');
    assert.ok(!seenScripts.has(node.id),'Embedded script must execute once: '+node.id);
    seenScripts.add(node.id);loadedScripts.push(node.id);
    vm.runInContext(node.textContent,host,{filename:path.join(assetDir,node.id)});
  }
  const plotDraws=[],productionDraw=host.FacsPlot.draw;
  host.FacsPlot.draw=(ctx,width,height,opts)=>{plotDraws.push({canvas:ctx.canvas,options:opts});return productionDraw(ctx,width,height,opts);};
  // Compensation/UMAP have their own full controller suites. Their factory
  // options are captured here so app setup and source-context wiring still run.
  for(const name of ['FacsCompensation','FacsAdvanced']){const production=host[name];host[name]={...production,create(opts){if((name==='FacsAdvanced'&&options.realAdvanced)||(name==='FacsCompensation'&&options.realCompensation))return {...production.create(opts),options:opts};return {options:opts,open(){},openUmap(){},refreshStatus(){},attachments:()=>[],openRun(){}};}};}
  // Opt-in transaction observation for app integration tests. The production
  // controller and callbacks still run; no behavior is replaced or simulated.
  const boardWrites=[];let boardOptions=null;
  if(options.observeBoard){const production=host.FacsPlotBoard;host.FacsPlotBoard={...production,create(opts){boardOptions=opts;const write=opts.setBoard;opts.setBoard=(next,context)=>{boardWrites.push({board:plain(next),context:plain(context||{})});return write(next,context);};return production.create(opts);}};}
  const productionSource=scriptBody(html,'facs-app');
  const source=options.transformApp?options.transformApp(productionSource):productionSource;
  const start=source.search(/\r?\n\(async\(\)=>\{\s*try\{\s*repairState\(\);/);
  assert.ok(start>0,'Test-only bootstrap bridge needs updating');
  const optional=['capturePanelUI','activateBoardPlot','syncActivePanel','createExclusionGate','gateDefinitionView','gateView','importController','fcsImportController','layoutController','clearGroupGates','pruneInvalidBoardPanels','groupPlanCompatibility','applyGroupPlanPart'];
  const bridge=`\nconst originalDrawer=renderDrawer;renderDrawer=()=>{};
    globalThis.__contracts={get state(){return state;},get tool(){return tool;},get mapping(){return mapping;},get reply(){return reply;},get board(){return boardController;},get undoDepth(){return historyStacks().undo.length;},get advanced(){return advancedController;},get compensation(){return compensationController;},get merge(){return mergeController;},get umap(){return umapController;},get umapMount(){return umapMount;},
    get optional(){return {${optional.map(n=>n+':typeof '+n+'===\'undefined\'?undefined:'+n).join(',')}};},
    deliver(message){const p=waiting.get(message.requestId);if(!p)return;waiting.delete(message.requestId);message.error?p.reject(new Error(String(message.error))):p.resolve(message.result);},
    connect(transport,save){worker={postMessage:transport};download=save;},
    initializeImporter(){if(globalThis.FacsFcsImport)importController=globalThis.FacsFcsImport.createController({getState:()=>state,getMeta:()=>meta,request:call,snapshot,commit:importCommitted,notify:message,button:document.getElementById('import-fcs')});},
    repairState,refresh,persist,saveDraft,snapshot,history,newGate,renameGate,deleteGate,enterPopulation,upPopulation,selectGate,currentView,populationViewOptions,activePopulationView,setTool,setHighlightMode,normalizeHighlight,highlightTarget,capturePlot,buildPlan,exportAction,setupReviewControls,setupFeatureControllers,startWorker,boardValid,renderBoardPlot,embeddingProjection,displayTreeLayout,setTab,renderDrawer:originalDrawer,useRealDrawer(){renderDrawer=originalDrawer;},renderTree:()=>renderFullGateTree(drawerSeq),columns,tableContext,tableData,renderBatch,paintAppVersion,
    setDraftSaved(value){draftSaved=value;},
    workspace:WS,core:Core};\n})();`;
  vm.runInContext(source.slice(0,start)+bridge,host,{filename:path.join(assetDir,'app.js')});
  const app=host.__contracts;
  let requestInterceptor=null;
  app.connect(message=>{requests.push(plain(message));const send=()=>worker.onmessage({data:structuredClone(message)});requestInterceptor?requestInterceptor(message,send):send();},(value,type,filename)=>downloads.push({value,type,filename}));
  // Independent init ACK uses the same production worker dispatch as requests.
  let initResolve,initReject;const init=new Promise((resolve,reject)=>{initResolve=resolve;initReject=reject;});
  const post=worker.postMessage;worker.postMessage=message=>{if(message.requestId===-1){message.error?initReject(new Error(message.error)):initResolve(message.result);}else post(message);};
  worker.onmessage({data:{requestId:-1,action:'init',meta:data,blocks:Object.fromEntries(data.samples.map(s=>[s.id,scriptBody(html,'events-'+s.id)]))}});
  const builtinRefresh=app.refresh;
  async function ready(){await init;for(let i=0;i<3;i++){await builtinRefresh();await Promise.resolve();}if(failures.length)throw failures[0];assert.equal(doc.getElementById('plot-error').hidden,true,doc.getElementById('plot-error').textContent);}
  async function settle(){for(let i=0;i<12;i++)await new Promise(resolve=>setImmediate(resolve));if(pending.size)await Promise.all([...pending]);}
  async function waitFor(predicate,promise){let rejection;promise?.catch(error=>{rejection=error;});const deadline=Date.now()+5000;for(let attempts=0;attempts<500&&Date.now()<deadline;attempts++){const value=predicate();if(value)return value;if(rejection)throw rejection;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out waiting for the expected integration condition');}
  function element(id){const node=doc.getElementById(id);assert.ok(node,'Required DOM control missing: #'+id);return node;}
  async function fire(id,type,detail={}){await doc.fire(typeof id==='string'?element(id):id,type,detail);await settle();}
  async function setup(){await ready();app.setupFeatureControllers();app.initializeImporter();await ready();await settle();}
  async function saveHTML(){await app.exportAction('html');const saved=downloads.findLast(d=>d.type.startsWith('text/html'));assert.ok(saved,element('status').textContent);return saved.value instanceof Blob?await saved.value.text():saved.value;}
  function startTreePreview(id){const target=doc.querySelectorAll('[data-tree-canvas]').find(n=>n.dataset.treeCanvas===id);assert.ok(target,'Missing preview canvas '+id);const observer=observers.findLast(o=>o.targets.has(target));assert.ok(observer,'Missing tree preview observer');observer.callback([{target,isIntersecting:true}]);return target;}
  async function stroke(vertices,tool='freehand'){
    app.setTool(tool);await ready();const overlay=element('gate-canvas');
    const points=vertices.map(p=>app.mapping.toPixel(p));
    for(let i=0;i<points.length;i++)await fire(overlay,i?'pointermove':'pointerdown',{clientX:points[i][0],clientY:points[i][1]});
    await fire(overlay,'pointerup',{clientX:points[0][0],clientY:points[0][1]});await ready();
  }
  return {app,host,doc,meta:host.window.FacsWorkbench.getMeta(),requests,downloads,plotDraws,loadedScripts,boardWrites,get boardOptions(){return boardOptions;},html,element,fire,ready,setup,settle,waitFor,saveHTML,stroke,storage:storageMap,
    interceptRequests(fn){requestInterceptor=fn;},
    async renderTree(){await app.renderTree();await settle();},
    startTreePreview,
    async previewGate(id){const target=startTreePreview(id);await waitFor(()=>target.getContext('2d').calls.some(c=>c.method==='fillText'));await settle();return target;},
    config:()=>plain(app.capturePlot()),plain,track,storageWrites};
}
module.exports={createHarness,makeDocument,Node,context2d,syntheticFixture,scriptBody,plan,plain,safeJSON};
