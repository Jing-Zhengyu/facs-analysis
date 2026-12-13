'use strict';
// Numeric-owner 1.15 integration checks; synthetic events only, no DOM/network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const assets = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const C = require(path.join(assets, 'engine.js'));
const W = require(path.join(assets, 'workspace.js'));
const S = require(path.join(assets, 'subset-analysis.js'));
const sectors = ['--', '+-', '-+', '++'];
const copy = v => JSON.parse(JSON.stringify(v));
const q = sector => ({version:1,xTop:0,xBottom:0,yLeft:0,yRight:0,sector});
const gate = (sector, spec=q(sector)) => ({id:sector,parent:'parent',type:'quadrant',space:'raw',dimensions:[{channel:'X'},{channel:'Y'}],quadrant:spec});
const raw = [[-1e100,-1,0,0,1,1e100,NaN,Infinity,2,-2],[-1e100,1,-1,0,1,-1e100,2,-2,Infinity,NaN],[1,1,1,1,1,1,1,1,1,1]];
const sample = {id:'synthetic',name:'Synthetic',event_count:raw[0].length,total_count:raw[0].length,channels:['X','Y','P'].map(pnn=>({pnn,pns:''})),source:{sha256:'a'.repeat(64),path:'synthetic.fcs'}};
const parent = {id:'parent',type:'rectangle',space:'raw',dimensions:[{channel:'P',min:1,max:2}]};
const plan = {schema_version:1,compensation:'none',transforms:{},gates:[parent,...sectors.map(s=>gate(s))],statistics:[]};
const tests = [];
const test = (name, run) => tests.push({name,run});
function indices(mask) { return Array.from(mask).flatMap((v,i)=>v?[i]:[]); }
function frozen(v) { if(v && typeof v==='object') { Object.values(v).forEach(frozen); Object.freeze(v); } return v; }
function row(result,id) { return result.counts.find(r=>r.id===id); }

test('finite partition, boundary ties, offscale events, parent and empty denominators', () => {
  const p=frozen(copy(plan)), before=JSON.stringify(p), result=C.evaluate(sample,raw,p);
  assert.equal(Object.keys(result.errors).length,0);
  assert.deepEqual(indices(result.masks['--']),[0]);
  assert.deepEqual(indices(result.masks['-+']),[1]);
  assert.deepEqual(indices(result.masks['+-']),[2,5]);
  assert.deepEqual(indices(result.masks['++']),[3,4]);
  for(let i=0;i<sample.event_count;i++) assert.equal(sectors.reduce((n,s)=>n+result.masks[s][i],0),Number(Number.isFinite(raw[0][i])&&Number.isFinite(raw[1][i])));
  assert.equal(row(result,'parent').count,10);
  assert.equal(row(result,'++').parent_count,10);
  assert.equal(row(result,'++').percent_parent,20);
  assert.equal(JSON.stringify(p),before);
  const empty=copy(plan); empty.gates[0].dimensions[0].min=9; empty.gates[0].dimensions[0].max=10;
  const e=C.evaluate(sample,raw,empty);
  assert.equal(row(e,'++').count,0); assert.equal(row(e,'++').percent_parent,null);
});

test('initial cross is exactly the legacy half-open rectangles; no legacy migration', () => {
  const old=sectors.map(s=>({id:'old'+s,parent:'parent',type:'rectangle',space:'raw',dimensions:[
    {channel:'X',...(s[0]==='+'?{min:0}:{max:0})},{channel:'Y',...(s[1]==='+'?{min:0}:{max:0})}]}));
  const p={...copy(plan),gates:[...copy(plan.gates),...old]}, before=JSON.stringify(p), result=C.evaluate(sample,raw,p);
  for(const s of sectors) assert.deepEqual(result.masks[s],result.masks['old'+s]);
  assert.equal(JSON.stringify(p),before);
  assert.ok(p.gates.filter(g=>g.id.startsWith('old')).every(g=>g.type==='rectangle'&&!('quadrant' in g)));
});

test('subset root, view/backgate, summary and cache preserve full event identity', () => {
  const options={subset:{id:'verified-subset',rootMask:[1,1,1,0,1,1,1,0,0,0],revision:3}};
  const result=C.evaluate(sample,raw,plan,options);
  assert.equal(row(result,'root').count,6); assert.equal(row(result,'++').parent_count,6);
  assert.deepEqual(indices(result.masks['++']),[4]);
  const view=C.view(sample,raw,plan,{...options,x:'X',y:'Y',space:'raw',parent:'++',backgate:'+-'});
  assert.equal(view.x.length,sample.event_count); assert.deepEqual(indices(view.mask),[4]); assert.deepEqual(indices(view.highlight),[2,5]);
  const summary=C.summary(sample,raw,plan,[{gate:'++',channel:'X',denominator:'parent',space:'raw'}],options);
  assert.equal(summary.statistics[0].median,1); assert.equal(summary.statistics[0].percent_reference,100/6);
  const changed=copy(options); changed.subset.rootMask[3]=1; changed.subset.rootMask[4]=0;
  assert.deepEqual(indices(C.evaluate(sample,raw,plan,changed).masks['++']),[3]);
});

test('invalid specs and alias-resolved duplicate axes fail without fabricated counts', () => {
  for(const edit of [g=>{g.quadrant.version=2;},g=>{g.quadrant.sector='bad';},g=>{delete g.quadrant.xTop;},g=>{g.quadrant.extra=0;},g=>{g.dimensions=[{channel:'X'}];},g=>{g.dimensions[1].channel='alias';}]) {
    const g=gate('++'); edit(g); const p={...copy(plan),panel:{alias:'X'},gates:[parent,g]};
    const r=C.evaluate(sample,raw,p); assert.equal(r.masks['++'],null); assert.equal(row(r,'++').count,null); assert.ok(r.errors['++']);
  }
});

test('workspace and channel subset preserve valid q plans and reject malformed new q only', () => {
  const original=copy(plan), before=JSON.stringify(original), state={plan:original,ui:{sampleId:sample.id}};
  W.init(state,{samples:[sample]});
  const bundle=W.bundle(state,{samples:[sample]});
  assert.deepEqual(bundle.groups[0].plan,original); assert.equal(JSON.stringify(original),before);
  const options={runId:'run',gateId:'local',groupId:'group',plan:original,label:'Subset'};
  const branch=S.ensure(null,options).branch;
  assert.deepEqual(branch.plan,original); assert.equal(JSON.stringify(original),before);
  for(const change of [g=>{g.quadrant.version=2;},g=>{g.quadrant.xTop='0';},g=>{g.dimensions[1].channel='X';},g=>{g.space='umap';}]) {
    const p=copy(plan); change(p.gates[1]);
    assert.throws(()=>W.init({plan:p,ui:{}},{samples:[sample]}));
    assert.throws(()=>S.ensure(null,{...options,plan:p}));
  }
});

test('browser globals remain lazy: old plans work without quadrant module', () => {
  const box=vm.createContext({Float64Array,Float32Array,Uint8Array,ArrayBuffer,performance});
  for(const file of ['engine.js','workspace.js','subset-analysis.js']) vm.runInContext(fs.readFileSync(path.join(assets,file),'utf8'),box);
  const p={compensation:'none',gates:[parent]};
  assert.equal(Object.keys(box.FacsCore.evaluate(sample,raw,p).errors).length,0);
  box.FacsWorkspace.init({plan:p,ui:{}},{samples:[sample]});
  box.FacsSubsetAnalysis.ensure(null,{runId:'r',gateId:'g',groupId:'group',plan:p});
  assert.match(box.FacsCore.evaluate(sample,raw,plan).errors['++'],/FacsQuadrant is unavailable/);
  assert.throws(()=>box.FacsWorkspace.init({plan,ui:{}},{samples:[sample]}),/FacsQuadrant is unavailable/);
});

test('actual quadrant-prefixed Worker validates, views and summarizes a subset', async () => {
  const replies=[], pending=[];
  const box=vm.createContext({Float32Array,Float64Array,Uint8Array,ArrayBuffer,DataView,Blob,DecompressionStream,atob,performance,
    self:{postMessage(message,transfer){const r=structuredClone(message,{transfer:transfer||[]}); if(pending.length) pending.shift()(r); else replies.push(r);}}});
  vm.runInContext(['quadrant.js','engine.js','worker.js'].map(f=>fs.readFileSync(path.join(assets,f),'utf8')).join('\n'),box);
  const sm=copy(sample); sm.channels=sm.channels.map((ch,i)=>({...ch,dtype:'f8',length:sample.event_count,offset:i*sample.event_count*8}));
  const bytes=Buffer.alloc(raw.length*sample.event_count*8);
  raw.forEach((column,j)=>column.forEach((value,i)=>bytes.writeDoubleLE(value,(j*sample.event_count+i)*8)));
  const send=async message=>{box.self.onmessage({data:message}); const r=replies.length?replies.shift():await new Promise(resolve=>pending.push(resolve)); assert.equal(r.error,undefined); return r.result;};
  await send({requestId:1,action:'init',meta:{samples:[sm]},blocks:{synthetic:zlib.gzipSync(bytes).toString('base64')}});
  const subset={id:'worker-subset',rootMask:[1,1,1,0,1,1,1,0,0,0]};
  const valid=await send({requestId:2,action:'validate',sampleId:sm.id,plan,subset});
  assert.equal(valid.valid,true); assert.equal(row(valid,'++').count,1); assert.equal(row(valid,'root').count,6);
  const view=await send({requestId:3,action:'view',sampleId:sm.id,plan,subset,x:'X',y:'Y',parent:'++',space:'raw'});
  assert.deepEqual(indices(view.mask),[4]);
  const summary=await send({requestId:4,action:'summary',sampleId:sm.id,plan,subset,stats:[{gate:'++',channel:'X',denominator:'parent',space:'raw'}]});
  assert.equal(summary.statistics[0].median,1); assert.equal(row(summary,'++').count,1);
  const again=await send({requestId:5,action:'view',sampleId:sm.id,plan,subset,x:'X',y:'Y',parent:'++',space:'raw'});
  assert.deepEqual(indices(again.mask),[4]);
});

(async()=>{let passed=0; for(const {name,run} of tests){await run();passed++;process.stdout.write('PASS '+name+'\n');}process.stdout.write(`Quadrant numeric 1.15: ${passed}/${tests.length} passed\n`);})().catch(e=>{process.stderr.write(e.stack+'\n');process.exitCode=1;});
