'use strict';
// Dependency-free scope model regressions. No user files, events or app storage.
const assert=require('node:assert/strict');
const path=require('node:path');
const W=require(path.resolve(process.argv[2]||path.join(__dirname,'../assets/report'),'workspace.js'));
const copy=o=>JSON.parse(JSON.stringify(o));
const make=()=>{
 const plan={schema_version:1,compensation:'none',data_state:'uncompensated',transforms:{X:{type:'linear'}},
  gates:[{id:'base',parent:'root',type:'rectangle',dimensions:[{channel:'X',min:2}]}],statistics:[],plots:[]};
 const state={plan,ui:{sampleId:'a',x:'X',y:'Y',parent:'root'}};
 const meta={samples:['a','b','c'].map(id=>({id,name:id+'.fcs',channels:[{pnn:'X'},{pnn:'Y'}],source:{sha256:id.repeat(64)},event_count:10,total_count:10}))};
 W.init(state,meta);W.bind(state,meta);
 const group=W.activeGroup(state);
 const apply=(kind,value,once)=>W.applyScope(state,W.scopeProposal(state,kind,value,once));
 const at=id=>W.effectivePlan(state,group,state.workspace.entries.find(e=>e.id===id));
 return {state,group,meta,apply,at};
};
let n=0;
function test(name,f){f(make());n++;console.log('PASS',name);}
test('old saved entry plans keep independent compensation',({state,group,meta,at})=>{
 group.gatesApplyToAll=false;W.bind(state,meta);
 assert.deepEqual(W.scopes(state),{gates:false,compensation:false});
 state.plan.compensation='embedded';W.saveActive(state);W.activate(state,meta,'b');
 assert.equal(state.plan.compensation,'none');assert.equal(at('a').compensation,'embedded');
});
test('independent gates with shared compensation survive activation and edits',({state,meta,apply,at})=>{
 apply('gates',false);
 state.plan.gates[0].id='aOnly';state.plan.compensation='embedded';W.saveActive(state);
 assert.equal(at('b').gates[0].id,'base');assert.equal(at('b').compensation,'embedded');
 W.activate(state,meta,'b');state.plan.transforms.X.type='b';W.saveActive(state);
 W.activate(state,meta,'a');assert.equal(state.plan.gates[0].id,'aOnly');assert.equal(state.plan.transforms.X.type,'linear');
});
test('independent compensation with shared gates survives activation and edits',({state,meta,apply,at})=>{
 apply('compensation',false);
 state.plan.gates[0].id='shared';state.plan.compensation='embedded';W.saveActive(state);
 assert.equal(at('b').gates[0].id,'shared');assert.equal(at('b').compensation,'none');
 W.activate(state,meta,'b');state.plan.gates[0].id='shared2';W.saveActive(state);
 W.activate(state,meta,'a');assert.equal(state.plan.gates[0].id,'shared2');assert.equal(state.plan.compensation,'embedded');
});
test('scope preview does not mutate and one-time copy keeps gates and transforms',({state,meta,apply,at})=>{
 apply('gates',false);apply('compensation',false);
 state.plan.gates[0].id='aOnly';state.plan.compensation='embedded';state.plan.transforms.X.type='custom';W.saveActive(state);
 const before=copy(state),change=W.scopeProposal(state,'compensation',true,true);
 assert.deepEqual(state,before);assert.equal(change.items.filter(i=>i.changed).length,2);
 W.applyScope(state,change);assert.deepEqual(W.scopes(state),{gates:false,compensation:false});
 assert.equal(at('c').compensation,'embedded');assert.equal(at('b').gates[0].id,'base');assert.equal(at('b').transforms.X.type,'linear');
 state.plan.compensation='none';W.saveActive(state);assert.equal(at('b').compensation,'embedded');
 const undo=copy(before);W.bind(undo,meta);assert.equal(undo.workspace.entries[1].plan.compensation,'none');
});
test('restoring shared gates preserves per-entry compensation',({state,meta,apply,at})=>{
 apply('gates',false);apply('compensation',false);state.plan.gates[0].id='aOnly';state.plan.compensation='embedded';W.saveActive(state);
 apply('gates',true);assert.equal(at('b').gates[0].id,'aOnly');assert.equal(at('b').compensation,'none');assert.equal(at('a').compensation,'embedded');
 apply('compensation',true);assert.equal(at('b').compensation,'embedded');assert.ok(state.workspace.entries.every(e=>!e.plan));
});
for(const kind of ['compensation','gates']){
 test('mixed workspace round-trip '+kind,({state,group,meta,apply})=>{
  apply(kind,false);if(kind==='compensation')state.plan.compensation='embedded';else state.plan.gates[0].id='aOnly';W.saveActive(state);
  const bundle=W.bundle(state,meta),restored={ui:{sampleId:'a'}};
  assert.equal(bundle.version,2);assert.equal(bundle.groups[0].gatesApplyToAll,false);
  assert.ok(bundle.entries.every(e=>!!e.plan));W.loadBundle(restored,meta,bundle);
  assert.deepEqual(W.scopes(restored),W.scopes(state));assert.deepEqual(restored.plan,state.plan);
  const damaged=copy(bundle);
  if(kind==='compensation')damaged.entries[1].plan.gates=[];else damaged.entries[1].plan.compensation='embedded';
  const original=copy(restored);assert.throws(()=>W.loadBundle(restored,meta,damaged),/scope/);assert.deepEqual(restored,original);
 });
}
test('mismatched data state prevents synchronization',({state,apply})=>{
 apply('compensation',false);state.plan.data_state='already_compensated';W.saveActive(state);
 const before=copy(state);assert.throws(()=>W.scopeProposal(state,'compensation',true,true),/数据补偿状态/);assert.deepEqual(state,before);
});
test('group changes invalidate scope proposal and isolate duplicates',({state,group,meta,apply,at})=>{
 apply('gates',false);state.plan.gates[0].id='first';W.saveActive(state);
 const change=W.scopeProposal(state,'gates',true),e=W.duplicateEntry(state,meta,'a');
 W.activate(state,meta,e.id);const before=copy(state);
 assert.throws(()=>W.applyScope(state,change),/已更改/);assert.deepEqual(before,state);
 assert.deepEqual(W.scopes(state),{gates:false,compensation:true});assert.equal(state.plan.gates[0].id,'first');
 state.plan.gates[0].id='new';W.saveActive(state);assert.equal(at('a').gates[0].id,'first');
});
console.log('scope checks:',n);
const {createHarness}=require('./facs15_contract_harness.cjs');
const assetDir=path.resolve(process.argv[2]||path.join(__dirname,'../assets/report'));
async function integration(){
 const h=createHarness(assetDir,{realCompensation:true,samplePatch:{spillover:{detectors:['X','Y'],matrix:[[1,0.1],[0,1]]}}});
 await h.setup();const {app,element}=h;
 const clickScope=async(kind,value)=>{const field=element('scope-'+kind);field.value=value;await field.onchange();await h.ready();};
 await clickScope('compensation','entry');
 assert.equal(element('scope-compensation').value,'entry');
 assert.equal(element('scope-gates').value,'group');
 assert.ok(app.compensation.open(),element('status').textContent);
 element('comp-mode').value='embedded';await h.fire('comp-mode','change');
 assert.match(element('comp-impact').textContent,/当前样本.*s1/);
 assert.equal(element('comp-all-samples').disabled,true);
 const start=h.requests.length;
 await h.fire('comp-form','submit');await h.ready();
 assert.equal(app.state.plan.compensation,'embedded',element('comp-error').textContent);
 assert.deepEqual(h.requests.slice(start).filter(q=>q.action==='validate').map(q=>q.sampleId),['s1']);
 assert.equal(app.state.workspace.entries[1].plan.compensation,'none');
 app.history('undo');await h.ready();assert.equal(app.state.plan.compensation,'none');
 app.history('redo');await h.ready();assert.equal(app.state.plan.compensation,'embedded');
 const saved=await h.saveHTML();const reopened=createHarness(assetDir,{html:saved});await reopened.setup();
 assert.deepEqual(copy(reopened.app.workspace.scopes(reopened.app.state)),{gates:true,compensation:false});
 assert.equal(reopened.app.state.workspace.entries[1].plan.compensation,'none');
 console.log('PASS independent compensation dialog, validation, undo, redo, and HTML round-trip');
 const pending=element('sync-compensation').onclick(),confirm=h.doc.querySelector('.scope-confirm');
 assert.ok(confirm?.open,'scope change should wait for confirmation');assert.match(confirm.textContent,/补偿差异 1 份/);
 confirm.returnValue='cancel';confirm.close();await pending;await h.ready();
 assert.equal(app.state.workspace.entries[1].plan.compensation,'none');
 const commit=element('sync-compensation').onclick(),confirm2=h.doc.querySelector('.scope-confirm');confirm2.returnValue='apply';confirm2.close();
 await commit;await h.ready();assert.equal(app.state.workspace.entries[1].plan.compensation,'embedded');
 assert.equal(element('scope-compensation').value,'entry');app.history('undo');await h.ready();
 assert.equal(app.state.workspace.entries[1].plan.compensation,'none');
 console.log('PASS compensation sync confirmation, cancellation, apply and undo');
 await clickScope('gates','entry');
 app.state.workspace.entries[1].plan.gates=[{id:'local',type:'rectangle',parent:'root',space:'raw',dimensions:[{channel:'X',min:11}]}];
 const comp=element('scope-compensation');comp.value='group';const share=comp.onchange();
 const prompt=h.doc.querySelector('.scope-confirm');prompt.returnValue='apply';prompt.close();await share;await h.ready();
 assert.equal(element('scope-compensation').value,'group');
 assert.equal(app.state.workspace.entries[1].plan.gates[0].id,'local');
 assert.ok(app.compensation.open(),element('status').textContent);
 element('comp-mode').value='none';await h.fire('comp-mode','change');
 assert.match(element('comp-impact').textContent,/当前组 2 个分析条目/);
 const pos=h.requests.length;
 await h.fire('comp-form','submit');await h.ready();
 assert.equal(app.state.plan.compensation,'none');assert.equal(app.state.workspace.entries[1].plan.compensation,'none');
 const jobs=h.requests.slice(pos).filter(q=>q.action==='validate');
 assert.equal(jobs.length,2);assert.equal(jobs.find(q=>q.sampleId==='s2').plan.gates[0].id,'local');
 assert.equal(app.state.workspace.entries[1].plan.gates[0].id,'local');assert.equal(app.state.plan.gates.length,0);
 console.log('PASS shared compensation validates each entry with its own independent gates');
}
integration().catch(e=>{console.error(e);process.exitCode=1;});
