'use strict';
// Scope regressions use mock sources and a synthetic importer, never user files.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(process.argv[2] || path.join(__dirname,'../assets/report'));
const W = require(path.join(dir,'workspace.js'));
const F = require(path.join(dir,'fcs-import.js'));
function plan(seed) {
  return {schema_version:1,compensation:'none',data_state:'uncompensated',panel:{},transforms:{},
    gates:[],statistics:[],plots:[],seed};
}
function sample(id) {
  return {id,name:id+'.fcs',channels:[{pnn:'X',range:1024}],event_count:1,total_count:1,
    source:{name:id+'.fcs',sha256:id.repeat(64)}};
}
function fixture(ids) {
  const meta={samples:ids.map(sample)},state={plan:plan(1),ui:{sampleId:ids[0]??null}};
  W.bind(state,meta);
  return {meta,state,group:W.activeGroup(state)};
}
function reopen(state,meta) {
  const saved=W.bundle(state,meta,{version:2}), other={ui:{sampleId:state.ui.sampleId}};
  W.loadBundle(other,meta,saved);
  return other;
}

test('an explicitly shared group copy overrides the older workspace-wide independent preference',()=>{
  const {meta,state,group}=fixture(['a','b']);
  state.ui.gatesApplyToAll=false;
  group.gatesApplyToAll=true;
  const first=W.duplicateEntry(state,meta,'a');
  const second=W.duplicateEntry(state,meta,'b',{groupId:first.groupId});
  W.activate(state,meta,first.id);
  assert.deepEqual(W.scopes(state),{gates:true,compensation:true});
  state.plan.seed=51;
  W.activate(state,meta,second.id);
  assert.equal(state.plan.seed,51);
  assert.equal(group.plan.seed,1);
  assert.deepEqual(W.scopes(reopen(state,meta)),W.scopes(state));
});

for (const own of ['gates','compensation']) {
  test('moving an unvisited appended entry preserves independent '+own+' just like a visited entry',()=>{
    const transfer=visit=>{
      const {meta,state,group}=fixture(['a','b']);
      group.gatesApplyToAll=own!=='gates'; group.compensationApplyToAll=own!=='compensation';
      const dest=W.addGroup(state,'destination');
      const target=state.workspace.groups.find(g=>g.id===dest);
      target.gatesApplyToAll=group.gatesApplyToAll; target.compensationApplyToAll=group.compensationApplyToAll;
      target.plan.seed=25; target.plan.compensation='embedded';
      target.plan.gates=[{id:'target',parent:'root',type:'rectangle',dimensions:[{channel:'X',min:7}]}];
      // Like a background import, b initially uses its group's plan without an entry override.
      if(visit) { W.activate(state,meta,'b'); W.activate(state,meta,'a'); }
      W.moveEntry(state,meta,'b',dest);
      W.activate(state,meta,'b');
      const other=reopen(state,meta);
      assert.deepEqual(other.plan,state.plan);
      assert.equal(target.plan.seed,25); assert.equal(target.plan.compensation,'embedded');
      return [state.plan.seed,state.plan.compensation,state.plan.gates.map(g=>g.id)];
    };
    assert.deepEqual(transfer(false),transfer(true));
    assert.deepEqual(transfer(false),own==='gates'?[1,'embedded',[]]:[25,'none',['target']]);
  });
}

function importer(state,meta) {
  const parser={DEFAULT_MAX_BYTES:4096,async parseAsync(buffer,{name}){
    return {sample:{...sample('c'),name},columns:[new Float64Array([buffer.byteLength])]};
  }};
  return F.createController({parser,document:null,workspace:W,
    core:{evaluate:()=>({errors:{}}),clearCache(){},resolveChannel:()=>0},
    getState:()=>state,getMeta:()=>meta,snapshot:()=>structuredClone(state),commit(){},
    request:async(action,payload)=>({registered:true,sample_ids:payload.samples.map(s=>s.id)})});
}
function file(id) {return {name:id+'.fcs',size:64,arrayBuffer:async()=>new Uint8Array(64).fill(id).buffer};}

for (const activate of [true,false]) test('first import into the second empty group binds its validated plan, activate='+activate,async()=>{
  const {meta,state}=fixture([]);
  W.addGroup(state,'first');
  const dest=W.addGroup(state,'second');
  const target=state.workspace.groups.find(g=>g.id===dest);
  target.plan.seed=87;
  target.plan.gates=[{id:'only-second',parent:'root',type:'rectangle',dimensions:[{channel:'X',min:5}]}];
  const controller=importer(state,meta);
  try {
    await controller.importFiles([file(1)],{groupId:dest,confirm:false,activate});
    assert.equal(W.activeGroup(state).id,dest);
    assert.equal(state.plan.seed,87);
    assert.equal(state.workspace.groups[0].plan.seed,1);
    assert.equal(reopen(state,meta).plan.seed,87);
    assert.equal(state.plan.gates[0].id,'only-second');
  } finally {controller.destroy();}
});

test('background append, group move and reopen preserve private compensation and shared gates',async()=>{
  const {meta,state,group}=fixture(['a']);
  group.gatesApplyToAll=true; group.compensationApplyToAll=false;
  const dest=W.addGroup(state,'second');
  const target=state.workspace.groups.find(g=>g.id===dest);
  target.gatesApplyToAll=true; target.compensationApplyToAll=false;
  target.plan.compensation='embedded';
  target.plan.gates=[{id:'target',parent:'root',type:'rectangle',dimensions:[{channel:'X',min:5}]}];
  const controller=importer(state,meta);
  try {
    await controller.importFiles([file(1),file(2)],{groupId:group.id,confirm:false});
    for(let i=0;controller.busy&&i<100;i++) await new Promise(r=>setTimeout(r,5));
    assert.equal(controller.getProgress().imported,2);
    const [,first,second]=state.workspace.entries;
    assert.equal(state.ui.sampleId,first.id);
    W.moveEntry(state,meta,second.id,dest);
    assert.equal(state.ui.sampleId,first.id);
    const other=reopen(state,meta);
    W.activate(other,meta,second.id);
    assert.equal(other.plan.compensation,'none');
    assert.equal(other.plan.gates[0].id,'target');
    W.activate(other,meta,first.id);
    assert.equal(other.plan.gates.length,0);
  } finally {controller.destroy();}
});
