"""Independent binary fixtures for the offline FCS parser/import transaction.

No downloaded input or package writer is used to generate the fixtures. Runtime
files and subprocess working directories live under pytest's task-local basetemp.
"""
from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys

import flowio
import flowkit
import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import workspace_batch as batch
import facs_core as core

NODE = shutil.which('node')
ASSETS = ROOT / 'assets' / 'report'
pytestmark = pytest.mark.skipif(NODE is None, reason='Node is required for browser parser parity')


BRIDGE = r'''
const fs=require('node:fs'), vm=require('node:vm'), crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
const path=process.argv[1], input=JSON.parse(fs.readFileSync(0,'utf8'));
globalThis.crypto ||= crypto.webcrypto;
const parser=require(path+'/fcs-parser.js'), imp=require(path+'/fcs-import.js'), ws=require(path+'/workspace.js'), core=require(path+'/engine.js');
const bytes=p=>fs.readFileSync(p);
const options=p=>({name:require('node:path').basename(p),sha256:crypto.createHash('sha256').update(bytes(p)).digest('hex')});
function encoded(k,v){if(ArrayBuffer.isView(v))return Array.from(v);if(typeof v==='number'){if(Object.is(v,-0))return '__-0__';if(!Number.isFinite(v))return Number.isNaN(v)?'__NaN__':v>0?'__Infinity__':'__-Infinity__';}return v;}
function worker(){
 const replies=[],waiting=[];
 const sandbox={Float32Array,Float64Array,Uint8Array,DataView,ArrayBuffer,Blob,DecompressionStream,atob,performance,
 self:{postMessage(m,t){const c=structuredClone(m,{transfer:t||[]});if(waiting.length)waiting.shift()(c);else replies.push(c);}}};
 vm.createContext(sandbox);vm.runInContext(fs.readFileSync(path+'/quadrant.js','utf8')+'\n'+fs.readFileSync(path+'/engine.js','utf8')+'\n'+fs.readFileSync(path+'/worker.js','utf8'),sandbox);
 let seq=0;
 return async(action,args={})=>{sandbox.self.onmessage({data:{requestId:++seq,action,...args}});const m=await(replies.length?Promise.resolve(replies.shift()):new Promise(r=>waiting.push(r)));if(m.error)throw new Error(m.error);return m.result;};
}
async function run(){
 if(input.op==='parse')return parser.parse(bytes(input.path),{...options(input.path),...(input.options||{})});
 if(input.op==='wasm-parity'){
  const data=bytes(input.path), opts=options(input.path);
  const js=await parser.parseInWorker(data,{...opts,wasm:false});
  const candidate=await parser.parseInWorker(data,opts);
  const exact=JSON.stringify(candidate.sample)===JSON.stringify(js.sample)&&
    candidate.columns.every((column,j)=>column.every((value,row)=>Object.is(value,js.columns[j][row])));
  return {decoder:candidate.decoder||'js',exact};
 }
 if(input.op==='defaultPlan'){
  const parsed=parser.parse(bytes(input.path),options(input.path));
  return {plan:imp.defaultPlan(parsed.sample),sample:parsed.sample};
 }
 if(input.op==='pack'){
  const p=parser.parse(bytes(input.path),options(input.path));p.sample.id='known';const pack=await imp.packColumns(p.sample,p.columns);const request=worker();
  const init=await request('init',{meta:{samples:[]},blocks:{}});const ack=await request('register-sources',{samples:[pack.sample],blocks:{known:pack.block}});
  const control=await request('control-data',{sampleId:'known',plan:input.plan||imp.defaultPlan(pack.sample),gate:input.gate||'root',channels:p.sample.channels.map(ch=>ch.pnn),...(input.maxEvents===undefined?{}:{maxEvents:input.maxEvents})});
  const again=await request('register-sources',{samples:[pack.sample],blocks:{known:pack.block}});
  return {init,ack,control,again,block:pack.block,sample:pack.sample};
 }
 if(input.op==='registration'){
  const p=parser.parse(bytes(input.path),options(input.path));p.sample.id='known';const a=await imp.packColumns(p.sample,p.columns);const request=worker();
  await request('init',{meta:{samples:[a.sample]},blocks:{known:a.block}});
  const b=structuredClone(a.sample);b.id='new';const bad=structuredClone(a.sample);bad.id='bad';
  const errors=[];
  for(const payload of [{samples:[b,bad],blocks:{new:a.block,bad:'corrupt'}},{samples:[{...a.sample,name:'replacement'}],blocks:{known:a.block}}]){
   try{await request('register-sources',payload);errors.push(null);}catch(e){errors.push(e.message);}
  }
  let notRegistered;try{await request('control-data',{sampleId:'new',channels:['X'],plan:{}});}catch(e){notRegistered=e.message;}
  const retained=await request('control-data',{sampleId:'known',channels:['X'],plan:{}});
  return {errors,notRegistered,retained};
 }
 if(input.op==='compatibility'){
  const p=parser.parse(bytes(input.path),options(input.path));const peer=structuredClone(p.sample);
  Object.assign(peer,input.peer||{});Object.assign(p.sample,input.sample||{});
  return imp.validateCompatibility(p.sample,p.columns,input.plan||{},input.peers===false?[]:[peer],core);
 }
 if(input.op==='controller'){
  const p=parser.parse(bytes(input.path),options(input.path));p.sample.id='base';
  if(input.existing==='sampled'){p.sample.event_count=1;p.columns=p.columns.map(c=>c.slice(0,1));delete p.sample.representation;delete p.sample.source.representation;}
  if(input.existing==='other')p.sample.source.sha256='0'.repeat(64);
  if(input.existing==='pythonfull')p.sample.representation.seed=null;
  if(input.existing==='legacyfull'){delete p.sample.representation;delete p.sample.source.representation;}
  const packed=await imp.packColumns(p.sample,p.columns);
  const meta={samples:[packed.sample]},state0={plan:input.plan||{schema_version:1,compensation:'none',gates:[]},ui:{sampleId:'base'}};
  let state=state0;ws.init(state,meta);ws.bind(state,meta);
  const call=worker();await call('init',{meta,blocks:{base:packed.block}});
  let commits=0,before,controller,requests=0,unblocked;
  const request=async(action,payload)=>{
   if(action==='register-sources'){
    requests++;if(input.reject)throw new Error('worker rejected import');
    const ack=await call(action,payload);
    if(input.cancel)controller.cancel();if(input.stale)state.ui.parent='changed';if(input.replace)state=structuredClone(state);
    return ack;
   }return call(action,payload);
  };
  controller=imp.createController({document:null,parser,core,workspace:ws,getState:()=>state,getMeta:()=>meta,request,snapshot:()=>{ws.saveActive(state);return structuredClone(state);},commit:b=>{commits++;before=b;}});
  const file={name:'known.fcs',size:bytes(input.path).length,arrayBuffer:async()=>bytes(input.path)};
  let result,error;
  try{result=await controller.importFiles([file],{confirm:false,...(input.group?{groupId:state.workspace.groups[0].id}:{})});}catch(e){error=e.message;}
  const importedState=structuredClone(state),importedSources=meta.samples.length,firstCommits=commits;
  // importedState becomes the live state below (undo/redo simulation + the
  // duplicate drop), so snapshot the first import's groups/entries now.
  const importedGroups=structuredClone(importedState.workspace.groups),importedEntries=structuredClone(importedState.workspace.entries);
  let redo,undo,duplicate,duplicateEntries,duplicateSources;
  if(commits){
   state=before;ws.init(state,meta);ws.bind(state,meta);undo=state.workspace.entries.length;
   state=importedState;ws.init(state,meta);ws.bind(state,meta);redo=state.workspace.entries.length;
   // A second drop of the same file must add a logical entry, not be skipped.
   duplicate=await controller.importFiles([file],{confirm:false,...(input.duplicateGroup?{groupId:state.workspace.groups[0].id}:{})});
   duplicateEntries=structuredClone(state.workspace.entries);duplicateSources=meta.samples.length;
  }
  const control=firstCommits?await call('control-data',{sampleId:meta.samples.at(-1).id,channels:p.sample.channels.map(ch=>ch.pnn),plan:{}}):null;
  return {result,error,commits:firstCommits,commitsAfterDuplicate:commits,requests,importedSources,groups:importedGroups,entries:importedEntries,undo,redo,duplicate,duplicateEntries,duplicateSources,blocks:Object.keys(controller.getBlocks()),bundle:ws.bundle(state,meta),control};
 }
 if(input.op==='stageOrder'){
  // The batch order drives 001_/002_ numbering and the sample grid; stageFiles
  // must sort whatever the browser handed back by file name.
  const meta={samples:[]},state={plan:{schema_version:1,compensation:'none',gates:[]},ui:{sampleId:null}};
  ws.init(state,meta);ws.bind(state,meta);
  const files=(input.files||[]).map(entry=>({name:entry.name,size:bytes(entry.path).length,
    webkitRelativePath:entry.relativePath||'',arrayBuffer:async()=>bytes(entry.path)}));
  const controller=imp.createController({document:null,parser,core,workspace:ws,getState:()=>state,getMeta:()=>meta,
    request:async()=>({registered:true,sample_ids:[]}),snapshot:()=>structuredClone(state),commit:()=>{}});
  const stage=await controller.stageFiles(files);
  return {rows:stage.rows.map(row=>row.fileName),names:stage.rows.map(row=>row.entryName)};
 }
 if(input.op==='stream'){
  const assert=require('node:assert/strict');
  const wait=async predicate=>{
   const deadline=Date.now()+3000;
   while(!predicate()){if(Date.now()>deadline)throw new Error('batch condition not reached');await new Promise(r=>setTimeout(r,5));}
  };
  const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
  const nodes=new Map();
  const element=tag=>({tag,children:[],style:{},dataset:{},hidden:true,textContent:'',
   setAttribute(k,v){if(k==='id')this.id=v;},addEventListener(){},removeEventListener(){},
   appendChild(e){this.append(e);return e;},append(...e){this.children.push(...e);},replaceChildren(...e){this.children=e;},
   showModal(){this.open=true;},close(){this.open=false;},remove(){this.removed=true;}});
  const find=(node,id)=>node?.children&&!node.removed && (node.id===id ? node : node.children.map(child=>find(child,id)).find(Boolean));
  const doc=element('document');doc.body=doc;doc.createElement=element;doc.getElementById=id=>nodes.get(id)||find(doc,id);
  for(const id of ['progress','progress-fill','progress-text','progress-cancel','progress-failures','progress-resume','progress-retry','progress-details','progress-dismiss'])nodes.set('import-'+id,element('div'));
  const initialPlan={schema_version:1,compensation:'none',gates:[]},meta={samples:[]},state={plan:initialPlan,ui:{sampleId:null}};
  ws.init(state,meta);ws.bind(state,meta);
  const counters={reads:[],slices:[],decodes:[],packs:0,requests:[]};
  const commits=[];
  const stream=globalThis.CompressionStream;
  globalThis.CompressionStream=class extends stream {constructor(...args){super(...args);counters.packs++;}};
  const workerCall=worker();await workerCall('init',{meta,blocks:{}});
  let blocked=deferred(),inRequest=deferred(),bFailed=false;
  const files=input.files.map(({name,path})=>{
   const source=bytes(path), blob=new Blob([source]);
   return {name,size:source.length, slice(start,end){counters.slices.push([name,start,end]);return blob.slice(start,end);},
    async arrayBuffer(){counters.reads.push(name);return blob.arrayBuffer();}};
  });
  const adapted={...parser,async parseAsync(buffer,opts){counters.decodes.push(opts.name);return parser.parseAsync(buffer,opts);}};
  const controller=imp.createController({document:doc,parser:adapted,core,workspace:ws,getState:()=>state,getMeta:()=>meta,
   snapshot:()=>structuredClone(state),commit:(prior,text,opts)=>commits.push({text,...opts}),
   async request(action,payload){
    const sample=payload.samples[0], name=sample.source.name; counters.requests.push(name);
    if(input.scenario==='mixed' && name.includes('beta') && !bFailed){bFailed=true;throw new Error('temporary registration failure');}
    if(['pause','edit','guard'].includes(input.scenario) && name.includes('beta') && !bFailed){bFailed=true;inRequest.resolve();await blocked.promise;}
    return workerCall(action,payload);
   }});
  const pending=controller.importFiles(files);
  await wait(()=>doc.getElementById('fcs-import-dialog'));
  const before={reads:counters.reads.slice(),slices:counters.slices.slice(),decodes:counters.decodes.slice(),packs:counters.packs,progress:controller.getProgress()};
  const dialog=doc.getElementById('fcs-import-dialog'), choices=dialog.children.find(e=>e.tag==='fieldset').children.slice(1).map(label=>label.children[0]);
  const confirm=doc.getElementById('fcs-import-confirm');
  if(input.scenario==='mixed'){
   choices.forEach(choice=>choice.checked=false);confirm.onclick();
   assert.equal(dialog.open,true);assert.equal(doc.getElementById('fcs-import-error').hidden,false);assert.equal(controller.getProgress(),null);
   choices.find(choice=>choice.value==='X').checked=true;
   doc.getElementById('fcs-import-strip-common').checked=true;
  }
  confirm.onclick();
  await pending;
  let afterStop, afterResume, afterRetry;
  if(input.scenario==='mixed'){
   await wait(()=>!controller.busy);afterStop=controller.getProgress();
   assert.match(nodes.get('import-progress-failures').children.map(row=>row.textContent).join(' '),/beta.*temporary registration failure/);
   await controller.retryFailed();afterRetry=controller.getProgress();
  }
  if(['pause','edit','guard'].includes(input.scenario)){
   await inRequest.promise;
   if(input.scenario!=='guard'){
    state.ui.parent='view-during-ack';
    const other=ws.addGroup(state,'unrelated');
    ws.duplicateEntry(state,meta,state.workspace.entries[0].id,{groupId:other});
    if(input.scenario==='pause'){
     controller.cancel();afterStop=controller.getProgress();
     const resuming=controller.resume();blocked.resolve();await resuming;afterResume=controller.getProgress();
    }else blocked.resolve();
   }else{
    state.plan.transforms.X={type:'linear',scale:2};
    blocked.resolve();await wait(()=>!controller.busy);
    afterStop=controller.getProgress();afterResume=await controller.resume();
   }
  }
  await wait(()=>!controller.busy);
  const control=await workerCall('control-data',{sampleId:meta.samples[0].id,channels:meta.samples[0].channels.map(ch=>ch.pnn),gate:'root',plan:{}});
  return {before,counters,commits,afterStop,afterResume,afterRetry,progress:controller.getProgress(),
   samples:meta.samples,entries:state.workspace.entries,plan:state.plan,parent:state.ui.parent,control,failures:nodes.get('import-progress-failures').children.map(row=>row.textContent)};
 }
 if(input.op==='gateViews'){
  const meta={samples:[{id:'a',name:'a',channels:[{pnn:'X'},{pnn:'Y'}],source:{sha256:'a'.repeat(64),path:''}}]};
  const state={plan:{schema_version:1,gates:[]},ui:{gateViews:{g:{x:'X',y:'Y',type:'dots',ranges:{X:[-1,3]},transformSignature:'sig',viewOrigin:'created',panels:['must not persist']}},plotBoard:{panels:['global']}}};
  ws.init(state,meta);ws.saveActive(state);const first=state.workspace.groups[0];const id=ws.addGroup(state,'second');ws.duplicateEntry(state,meta,'a',{groupId:id});ws.activate(state,meta,state.workspace.entries.at(-1).id);ws.activate(state,meta,'a');
  return {ui:state.ui,first:first.view,second:state.workspace.groups[1].view};
 }
 if(input.op==='drop'){
  const makeFile=n=>({name:n,size:100});
  let reads=0;
  const nested={name:'nested',isDirectory:true,createReader(){return{readEntries(ok){ok(reads++===0?[{name:'a.fcs',isFile:true,file(ok){ok(makeFile('a.fcs'));}}]:[]);}};}};
  const items=[{kind:'file',webkitGetAsEntry:()=>nested}];
  return imp.collectDrop({items});
 }
 if(input.op==='dropMulti'){
  // Browsers invalidate DataTransfer items as soon as the drop handler yields.
  // The flag flips on the first microtask turn, i.e. after collectDrop's
  // synchronous prefix but before any later await resumes.
  let closed=false;
  const entry=n=>({name:n,isFile:true,file(ok){setTimeout(()=>ok({name:n,size:100}),0);}});
  const items=['a.fcs','b.fcs','c.fcs'].map(n=>({kind:'file',webkitGetAsEntry:()=>closed?null:entry(n),getAsFile:()=>closed?null:{name:n,size:100}}));
  const pending=imp.collectDrop({items,files:[]});
  Promise.resolve().then(()=>{closed=true;});
  return (await pending).map(row=>row.file.name);
 }
 if(input.op==='dropFilesOnly'){
  let closed=false;
  const files=['a.fcs','b.fcs'].map(n=>({name:n,size:100}));
  const pending=imp.collectDrop({items:[],files});
  Promise.resolve().then(()=>{closed=true;});
  return (await pending).map(row=>row.file.name);
 }
 throw new Error('Unknown operation');
}
run().then(result=>process.stdout.write(JSON.stringify({result},encoded))).catch(e=>process.stdout.write(JSON.stringify({error:e.message})));
'''


def js(tmp_path, op, *, error=None, **payload):
    runner = tmp_path / 'runner'
    runner.mkdir(exist_ok=True)
    result = subprocess.run([NODE, '-e', BRIDGE, str(ASSETS)],
                            input=json.dumps({'op': op, **payload}), text=True, encoding='utf-8',
                            capture_output=True, cwd=runner, timeout=60, check=False)
    assert result.returncode == 0, result.stderr
    assert not result.stderr, result.stderr
    record = json.loads(result.stdout)
    if error:
        assert error.lower() in record.get('error', '').lower(), record
        return record
    assert 'error' not in record, record
    return record['result']


def fixture_fcs(path, *, datatype='F', endian='<', widths=None, values=None,
                ranges=None, extra=None, omit=(), delimiter='|', version='3.1'):
    if values is None:
        values = [[0, 1, 2], [7, 8, 9], [12, 13, 14]]
    par = len(values[0])
    widths = widths or [32 if datatype != 'D' else 64] * par
    ranges = ranges or [2**b if datatype == 'I' else 262144 for b in widths]
    text_start, data_start = 256, 4096
    payload = b''.join(struct.pack(endian + ({8: 'B', 16: 'H', 32: 'I'}[widths[c]] if datatype == 'I' else datatype.lower()), value)
                       for row in values for c, value in enumerate(row))
    data_end = data_start + len(payload) - 1
    pairs = {'$TOT': str(len(values)), '$PAR': str(par), '$MODE': 'L', '$DATATYPE': datatype,
             '$BYTEORD': '1,2,3,4' if endian == '<' else '4,3,2,1', '$NEXTDATA': '0',
             '$BEGINDATA': str(data_start), '$ENDDATA': str(data_end),
             '$BEGINANALYSIS': '0', '$ENDANALYSIS': '0', '$BEGINSTEXT': '0', '$ENDSTEXT': '0'}
    for c in range(par):
        pairs.update({f'$P{c+1}N': ['X', 'Y', 'Time'][c] if c < 3 else f'FL{c}',
                      f'$P{c+1}B': str(widths[c]), f'$P{c+1}R': str(ranges[c]), f'$P{c+1}E': '0,0'})
    pairs.update(extra or {})
    for key in omit:
        pairs.pop(key, None)
    escape = lambda s: str(s).replace(delimiter, delimiter * 2)
    text = (delimiter + delimiter.join(escape(x) for pair in pairs.items() for x in pair) + delimiter).encode('utf-8')
    assert len(text) + text_start < data_start
    fields = [text_start, text_start + len(text) - 1, data_start, data_end, 0, 0]
    header = ('FCS' + version + '    ' + ''.join(f'{field:8d}' for field in fields)).encode('ascii')
    content = header + b'\0' * (text_start - len(header)) + text
    content += b'\0' * (data_start - len(content)) + payload
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_bytes(content)
    return path


def decoded_columns(record):
    mapping = {'__-0__': -0.0, '__NaN__': np.nan, '__Infinity__': np.inf, '__-Infinity__': -np.inf}
    return np.asarray([[mapping.get(v, v) if isinstance(v, str) else v for v in col] for col in record['columns']], dtype=float).T


@pytest.mark.parametrize('datatype,widths', [('I', [8, 8, 8]), ('I', [16, 16, 16]), ('I', [32, 32, 32]), ('I', [8, 16, 32]), ('F', None), ('D', None)])
@pytest.mark.parametrize('endian', ['<', '>'])
def test_strict_formats_match_flowio_and_flowkit(tmp_path, datatype, widths, endian):
    values = [[0, 1, 2], [3, 17, 30], [100, 90, 80]]
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs', datatype=datatype, widths=widths, endian=endian, values=values)
    actual = decoded_columns(js(tmp_path, 'parse', path=str(path)))
    flow = flowio.FlowData(str(path)).as_array(preprocess=True)
    kit = flowkit.Sample(str(path), preprocess=True).get_events(source='raw')
    np.testing.assert_array_equal(actual, np.asarray(values))
    np.testing.assert_array_equal(actual, flow)
    np.testing.assert_array_equal(actual, kit)


@pytest.mark.parametrize('datatype,endian,log,decoder', [
    ('F', '<', False, 'wasm'), ('F', '>', False, 'wasm'),
    ('D', '<', False, 'wasm'), ('D', '>', False, 'wasm'),
    ('F', '<', True, 'js'), ('I', '<', False, 'js'),
])
def test_embedded_decoder_matches_javascript_exactly(tmp_path, datatype, endian, log, decoder):
    rows = [[-0.0, float('nan'), 12.5], [float('inf'), -5.25, -0.0],
            [float('-inf'), 17.125, 30.5], [0.5, 0.0, 0.25]]
    if datatype == 'I':
        rows = [[0, 1, 2], [17, 5, 30], [14, 12, 7], [1, 0, 0]]
    path = fixture_fcs(tmp_path / 'input' / 'kernel.fcs', datatype=datatype, endian=endian,
                       widths=[32] * 3 if datatype == 'I' else None,
                       values=rows * 6000 + rows[:1],
                       extra={'$P1G': '2.5', '$P2E': '4,1' if log else '0,0', '$TIMESTEP': '0.05'})
    assert js(tmp_path, 'wasm-parity', path=str(path)) == {'decoder': decoder, 'exact': True}


@pytest.mark.parametrize('version', ['2.0', '3.0', '3.1'])
def test_fcs_versions_are_explicitly_supported(tmp_path, version):
    path = fixture_fcs(tmp_path / 'input' / 'version.fcs', version=version)
    result = js(tmp_path, 'parse', path=str(path))
    assert result['version'] == 'FCS' + version
    np.testing.assert_array_equal(decoded_columns(result), flowio.FlowData(str(path)).as_array())


@pytest.mark.parametrize('value', ['', '|leading', 'trailing|', '|both|', 'middle||escaped'])
def test_optional_empty_and_edge_escaped_values(tmp_path, value):
    path = fixture_fcs(tmp_path / 'input' / 'text.fcs', extra={'$P1S': value, '$TIMESTEP': ' '})
    result = js(tmp_path, 'parse', path=str(path))
    assert result['sample']['channels'][0]['pns'] == value
    assert result['sample']['acquisition']['timestep'] == 1


def _assert_filter_metadata_parity(tmp_path, cases, *, reverse=False):
    import html_report as report
    from test_html_packing import read_report, unpack_sample

    values = [[row * len(cases) + col for col in range(len(cases))] for row in range(3)]
    # Range/excitation deliberately look like wavelengths; neither is emission.
    extra = {f'$P{i}L': '488' for i in range(1, len(cases) + 1)}
    for i, (text, _) in enumerate(cases, 1):
        if text is not None:
            extra[f'$P{i}F' if i % 2 else f'$p{i}f'] = text
    path = fixture_fcs(tmp_path / 'input' / 'filters.fcs', values=values,
                       ranges=[488] * len(cases), extra=extra)
    before = core.fingerprint(path)
    loaded = core.load_sample(path)
    metadata = loaded.get_metadata()
    browser = js(tmp_path, 'parse', path=str(path))
    labels = list(loaded.pnn_labels)
    selection = labels[::-1] if reverse else labels
    output = tmp_path / 'filters.html'
    report.export_html([path], output, max_events=0, channels=selection)
    packed, state, reader = read_report(output)
    sample = packed['samples'][0]
    by_name = {ch['pnn']: ch for ch in sample['channels']}
    for i, ((text, center), ch) in enumerate(zip(cases, browser['sample']['channels'])):
        key = f'p{i + 1}f'
        if text is None:
            assert key not in metadata and key not in browser['metadata']
        else:
            # FlowIO may omit a trailing empty optional TEXT value.
            assert metadata.get(key, '') == browser['metadata'][key] == text
        expected = {} if center is None else {'filterCenterNm': center}
        assert {k: v for k, v in ch.items() if k == 'filterCenterNm'} == expected
        assert {k: v for k, v in by_name[ch['pnn']].items() if k == 'filterCenterNm'} == expected
        assert set(ch) == {'pnn', 'pns', 'range'} | set(expected)
        assert set(by_name[ch['pnn']]) == {'pnn', 'pns', 'range', 'dtype', 'offset', 'length'} | set(expected)
    raw = loaded.get_events(source='raw')
    np.testing.assert_array_equal(decoded_columns(browser), raw)
    np.testing.assert_array_equal(np.column_stack(unpack_sample(sample, reader)),
                                  raw[:, [labels.index(name) for name in selection]])
    assert core.fingerprint(path) == before
    assert sample['source']['sha256'] == browser['sample']['source']['sha256'] == before['sha256']

    # The same numeric fixture without PnF has identical packed event bytes,
    # channel descriptors, plan, and representation; only optional optics differ.
    baseline = fixture_fcs(tmp_path / 'baseline' / 'no_filters.fcs', values=values,
                           ranges=[488] * len(cases), extra={f'$P{i}L': '488' for i in range(1, len(cases) + 1)})
    baseline_out = tmp_path / 'baseline.html'
    report.export_html([baseline], baseline_out, max_events=0, channels=selection)
    baseline_meta, baseline_state, baseline_reader = read_report(baseline_out)
    baseline_sample = baseline_meta['samples'][0]
    assert [{k: v for k, v in ch.items() if k != 'filterCenterNm'}
            for ch in sample['channels']] == baseline_sample['channels']
    assert reader.scripts['events-' + sample['id']] == baseline_reader.scripts['events-' + baseline_sample['id']]
    assert state['plan'] == baseline_state['plan']
    assert sample['representation'] == baseline_sample['representation']
    assert report._channel_filter_metadata({'p1f': 530}, 0) == {}


def test_bandpass_filter_metadata_python_browser_parity(tmp_path):
    _assert_filter_metadata_parity(tmp_path, [
        ('530/30', 530), ('530/30 BP', 530), (' 530.5 / 30.0 bp ', 530.5),
        ('200/10', 200), ('2000/40', 2000), ('380/20BP', 380),
    ], reverse=True)


def test_invalid_or_absent_filter_metadata_keeps_legacy_shape(tmp_path):
    _assert_filter_metadata_parity(tmp_path, [
        (None, None), ('530 LP', None), ('530/30 LP', None),
        ('530 HP', None), ('invalid text', None), ('488', None),
        ('199/30', None), ('2001/30', None), ('530/0', None),
        ('530/-30', None), ('530/1060', None), ('530/1061', None),
        ('NaN/30', None), ('Infinity/30', None), ('530/Infinity', None),
        ('530/' + '9' * 310, None), ('530/30 trailing', None),
        ('prefix 530/30', None), ('530/30\nBP', None), ('5.3e2/30', None), ('', None),
    ])


def test_latin1_fallback_is_not_windows1252(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'latin.fcs', extra={'$P1S': 'unique_marker'})
    content = path.read_bytes().replace(b'unique_marker', b'caf\xe9\x80_markerx')
    path.write_bytes(content)
    result = js(tmp_path, 'parse', path=str(path))
    assert result['sample']['channels'][0]['pns'] == 'caf\xe9\x80_markerx'


def test_gain_log_time_preprocessing_and_integer_mask(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'gain.fcs', datatype='I', widths=[16, 16, 16], ranges=[1000, 1024, 65536],
                       values=[[65535, 0, 10], [1025, 512, 20], [1, 1023, 30]],
                       extra={'$P1G': '2', '$P2E': '4,0', '$P2G': '4', '$P3G': '7', '$TIMESTEP': '.01'})
    actual = decoded_columns(js(tmp_path, 'parse', path=str(path)))
    expected = [[1023/2, .25, .1], [.5, 25, .2], [.5, 10**(4*1023/1024)/4, .3]]
    np.testing.assert_allclose(actual, expected, rtol=3e-15)
    np.testing.assert_allclose(actual, flowio.FlowData(str(path)).as_array(), rtol=3e-15)
    np.testing.assert_allclose(actual, flowkit.Sample(str(path)).get_events(source='raw'), rtol=3e-15)


def test_float_double_specials_and_lossless_saved_roundtrip(tmp_path):
    values = [[-0.0, -123.45678901234567, 1e-12], [1e100, np.nan, np.inf], [-np.inf, np.nextafter(1., 2.), 3.141592653589793]]
    path = fixture_fcs(tmp_path / 'input' / 'precise.fcs', datatype='D', values=values)
    actual = js(tmp_path, 'pack', path=str(path))
    assert actual['ack']['sample_ids'] == ['known']
    assert actual['again']['added_ids'] == []
    assert actual['control']['rows'][0][0] == '__-0__'
    assert actual['control']['rows'][1] == [1e100, '__NaN__', '__Infinity__']
    assert actual['control']['rows'][2][1] == np.nextafter(1., 2.)
    assert actual['control']['eventIndices'] == [0, 1, 2]
    assert actual['control']['provenance']['preprocessed']
    assert actual['control']['provenance']['space'] == 'raw'


@pytest.mark.parametrize('delimiter', ['|', '/', '\\', '*', '\x0c'])
def test_escaped_text_delimiter_and_unicode_preserved(tmp_path, delimiter):
    path = fixture_fcs(tmp_path / 'input' / 'escaped.fcs', delimiter=delimiter,
                       extra={'$P1S': 'CD' + delimiter + 'marker$α', '$CYT': '仪器', 'COMMENT': 'A' + delimiter + 'B'})
    actual = js(tmp_path, 'parse', path=str(path))
    assert actual['metadata']['comment'] == 'A' + delimiter + 'B'
    assert actual['sample']['channels'][0]['pns'] == 'CD' + delimiter + 'marker$α'
    assert actual['sample']['acquisition']['cytometer'] == '仪器'


def test_acquisition_metadata_keeps_machine_lasers_and_channel_settings(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'meta.fcs', extra={
        '$CYT': 'LSRFortessa', '$CYTNUM': '1', 'CREATOR': 'BD FACSDiva', 'OP': 'Admin',
        'TUBE NAME': 'T1', 'EXPERIMENT NAME': 'Exp', '$DATE': '24-APR-2024',
        '$BTIM': '12:00:00', '$ETIM': '12:01:00', '$LASER1NAME': 'Blue',
        '$LASER1DELAY': '10.00', '$LASER1ASF': '0.92', 'THRESHOLD': 'FSC,5000',
        '$P1V': '480', '$P1F': '525/50 BP', '$P1G': '2', '$P1E': '4,1'})
    acquisition = js(tmp_path, 'parse', path=str(path))['sample']['acquisition']
    assert acquisition['cytometer'] == 'LSRFortessa'
    assert acquisition['creator'] == 'BD FACSDiva'
    assert acquisition['operator'] == 'Admin'
    assert acquisition['tube'] == 'T1'
    assert acquisition['experiment'] == 'Exp'
    assert acquisition['threshold'] == 'FSC,5000'
    assert acquisition['lasers'] == [{'name': 'Blue', 'delay': '10.00', 'asf': '0.92'}]
    channel = acquisition['channels'][0]
    assert channel['pnv'] == '480' and channel['png'] == 2 and channel['pne'] == [4, 1]
    assert channel['pnf'] == '525/50 BP' and channel['filterCenterNm'] == 525 and channel['pnb'] == 32


@pytest.mark.parametrize('extra,omit,message', [
    ({'$NEXTDATA': '7000'}, (), 'multiple datasets'), ({'$MODE': 'C'}, (), 'list-mode'),
    ({'$DATATYPE': 'A'}, (), 'DATATYPE'), ({'$BYTEORD': '1,3,2,4'}, (), 'BYTEORD'),
    ({'$P1B': '24'}, (), 'unsupported'), ({'$P1B': '64'}, (), 'inconsistent'),
    ({'$P1R': 'NaN'}, (), 'finite'), ({'$P1G': '-1'}, (), 'negative'),
    ({'$P1E': '-1,0'}, (), 'negative'), ({'$TIMESTEP': 'bad'}, (), 'TIMESTEP'),
    ({'$BEGINSTEXT': '1000'}, (), 'supplemental'), ({'$P2N': 'X'}, (), 'duplicate'),
    ({'$ENDDATA': '4132'}, (), 'discrepancy'), ({}, ('$P1E',), 'missing required'),
    ({}, ('$P1B',), 'missing required'), ({}, ('$NEXTDATA',), 'missing required'),
])
def test_unsupported_and_missing_fields_fail_explicitly(tmp_path, extra, omit, message):
    path = fixture_fcs(tmp_path / 'input' / 'bad.fcs', extra=extra, omit=omit)
    js(tmp_path, 'parse', path=str(path), error=message)


@pytest.mark.parametrize('corruption,message', [('truncated','file size'),('overlap','overlapping'),('offbyone','byte length'),('duplicate','duplicate TEXT'),('unclosed','end with')])
def test_malformed_offsets_and_text(tmp_path, corruption, message):
    path = fixture_fcs(tmp_path / 'input' / 'bad.fcs')
    content = bytearray(path.read_bytes())
    if corruption == 'truncated':
        content = content[:-1]
    elif corruption == 'overlap':
        content[26:34] = b'     256'
        content[34:42] = b'     291'
        content = content.replace(b'|$BEGINDATA|4096|', b'|$BEGINDATA|0256|').replace(b'|$ENDDATA|4131|', b'|$ENDDATA|0291|')
    elif corruption == 'offbyone':
        content += b'\0'
        content[34:42] = b'    4132'
        content = content.replace(b'|$ENDDATA|4131|', b'|$ENDDATA|4132|')
    elif corruption == 'duplicate':
        content = content.replace(b'$ENDSTEXT', b'$NEXTDATA')
    else:
        end = int(content[18:26])
        content[end] = ord('!')
    path.write_bytes(content)
    js(tmp_path, 'parse', path=str(path), error=message)


def test_full_events_memory_limit_is_not_silent_sampling(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'small.fcs')
    js(tmp_path, 'parse', path=str(path), options={'maxBytes': 100}, error='no silent')


def test_registration_is_atomic_and_existing_ids_cannot_be_replaced(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    result = js(tmp_path, 'registration', path=str(path))
    assert all(result['errors'])
    assert 'Append-only' in result['errors'][1]
    assert 'Unknown sampleId' in result['notRegistered']
    assert result['retained']['rows'] == [[0], [7], [12]]


def test_control_data_refuses_already_compensated_input(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    js(tmp_path, 'pack', path=str(path), plan={'compensation': 'none', 'data_state': 'already_compensated'}, error='requires uncompensated')


def test_optional_gain_zero_is_flowio_no_gain(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'zero_gain.fcs', extra={'$P1G': '0'})
    result = js(tmp_path, 'parse', path=str(path))
    np.testing.assert_array_equal(decoded_columns(result), flowkit.Sample(str(path)).get_events(source='raw'))


def test_control_data_gate_selects_same_ids_but_returns_raw(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    plan = {'compensation': 'none', 'transforms': {'X': {'type': 'linear', 'scale': 2}},
            'gates': [{'id': 'selected', 'type': 'rectangle', 'space': 'transformed', 'dimensions': [{'channel': 'X', 'min': 14}]}]}
    result = js(tmp_path, 'pack', path=str(path), plan=plan, gate='selected')
    assert result['control']['eventIndices'] == [1, 2]
    assert result['control']['rows'] == [[7, 8, 9], [12, 13, 14]]
    limited = js(tmp_path, 'pack', path=str(path), plan=plan, gate='selected', maxEvents=1)
    assert limited['control']['provenance']['selectedEvents'] == 2
    assert limited['control']['provenance']['returnedEvents'] == 1


@pytest.mark.parametrize('option', [{'cancel': True}, {'stale': True}, {'replace': True}, {'reject': True}])
def test_cancel_stale_generation_and_worker_rejection_do_not_commit(tmp_path, option):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    result = js(tmp_path, 'controller', path=str(path), existing='other', **option)
    assert result['error']
    assert result['commits'] == 0 and result['importedSources'] == 1
    assert len(result['entries']) == len(result['groups']) == 1
    assert result['blocks'] == []


@pytest.mark.parametrize('existing,source_already_registered', [('other', False), ('sampled', False), ('full', True), ('legacyfull', True), ('pythonfull', True)])
def test_sha_representation_duplicate_policy_undo_and_redo(tmp_path, existing, source_already_registered):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    result = js(tmp_path, 'controller', path=str(path), existing=existing)
    assert not result.get('error')
    # A registered source is never silently dropped: the drop becomes another
    # logical entry, either as a new source or as a copy of the existing one.
    assert result['result']['imported'] == 1
    assert result['commits'] == 1
    assert result['undo'] == 1 and result['redo'] == 2
    assert result['importedSources'] == (1 if source_already_registered else 2)
    assert len(result['blocks']) == (0 if source_already_registered else 1)
    assert result['control']['rows'] == [[0, 1, 2], [7, 8, 9], [12, 13, 14]]
    assert result['groups'][-1]['plan']['compensation'] == 'none'
    assert result['bundle']['entries'][-1]['source']['path'] == ''
    if existing != 'legacyfull':
        assert result['bundle']['entries'][-1]['source']['representation']['scope'] == 'all'
    duplicate = result['duplicate']
    assert duplicate['imported'] == 1 and duplicate['skipped'] == 0
    assert result['commitsAfterDuplicate'] == 2
    assert result['duplicateSources'] == result['importedSources']
    entries = result['duplicateEntries']
    assert len(entries) == 3
    first, copy = entries[0], entries[-1]
    assert copy['id'] != first['id'] and copy['id'].startswith('import-')
    assert copy['sourceId'] == entries[1]['sourceId']
    owner = next(e for e in entries if e['sourceId'] == copy['sourceId'])
    assert copy['copyOf'] == owner['id']
    # Copies are numbered by the leading prefix; the stem stays the same.
    owner_stem = re.sub(r'^\d{3,}_', '', owner['name'])
    assert copy['name'].endswith('_' + owner_stem)
    assert copy['name'] != owner['name'] and '副本' not in copy['name']
    assert len({e['name'] for e in entries}) == 3


def test_batch_import_numbers_files_in_name_order(tmp_path):
    """The file chooser/drop order is OS-defined; numbering follows the names."""
    files = []
    for index, name in enumerate(['EZ-LF8_10-2.fcs', 'EZ-LF8_2-1.fcs', 'EZ-LF8_10-1.fcs', 'EZ-LF8_1-1.fcs']):
        path = tmp_path / 'input' / name
        path.parent.mkdir(exist_ok=True)
        with path.open('wb') as handle:
            flowio.create_fcs(handle, [float(index), float(index) + .5, float(index) + 1], ['X'])
        files.append({'name': name, 'path': str(path)})
    result = js(tmp_path, 'stageOrder', files=files)
    assert result['rows'] == ['EZ-LF8_1-1.fcs', 'EZ-LF8_2-1.fcs', 'EZ-LF8_10-1.fcs', 'EZ-LF8_10-2.fcs']
    assert result['names'] == ['001_EZ-LF8_1-1.fcs', '002_EZ-LF8_2-1.fcs',
                               '003_EZ-LF8_10-1.fcs', '004_EZ-LF8_10-2.fcs']


def stream_fixture(tmp_path, name, **options):
    path = fixture_fcs(tmp_path / 'input' / name, **options)
    return {'name': name, 'path': str(path)}


def test_metadata_first_batch_selection_names_spill_and_retry(tmp_path):
    malformed = tmp_path / 'bad.fcs'
    malformed.write_bytes(bytes(100))
    files = [
        {'name': '00_notes.txt', 'path': str(malformed)},
        {'name': '01_bad.fcs', 'path': str(malformed)},
        stream_fixture(tmp_path, 'PREFIX_alpha_001.fcs', extra={'$SPILL': '2,X,Y,1,.1,.2,1'}),
        stream_fixture(tmp_path, 'PREFIX_beta_002.fcs', values=[[5, 7, 9]], extra={'$SPILL': '2,X,Y,1,.3,.4,1'}),
        stream_fixture(tmp_path, 'PREFIX_zeta_003.fcs', extra={'$P1N': 'Other', '$P1S': 'X'}),
    ]
    result = js(tmp_path, 'stream', scenario='mixed', files=files)
    assert result['before']['reads'] == result['before']['decodes'] == []
    assert result['before']['packs'] == 0 and result['before']['progress'] is None
    slices = result['before']['slices']
    assert slices[:2] == [['01_bad.fcs', 0, 58], ['PREFIX_alpha_001.fcs', 0, 58]]
    assert len(slices) == 3 and slices[2][1] == 256
    assert result['afterStop'] == {'running': False, 'total': 4, 'imported': 1, 'processed': 4}
    assert result['afterRetry'] == {'running': False, 'total': 4, 'imported': 2, 'processed': 4}
    assert result['counters']['decodes'] == ['PREFIX_alpha_001.fcs', 'PREFIX_beta_002.fcs', 'PREFIX_beta_002.fcs']
    assert result['counters']['packs'] == 3  # Exactly once for each attempt that decodes.
    assert [entry['name'] for entry in result['entries']] == ['001_alpha_001.fcs', '002_beta_002.fcs']
    assert [commit['activate'] for commit in result['commits']] == [True, False]
    assert len({commit['batchId'] for commit in result['commits']}) == 1
    assert result['plan']['compensation'] == 'embedded'
    for sample in result['samples']:
        assert [ch['pnn'] for ch in sample['channels']] == ['X']
        assert sample['source']['representation']['channels'] == ['X']
        assert sample['spillover'] == {'detectors': ['X'], 'matrix': [[1]]}
        assert sample['spilloverRestricted'] == {'dropped': ['Y']}
    assert result['control']['rows'] == [[0], [7], [12]]
    assert any('精确 PnN' in failure for failure in result['failures'])


def test_batch_reuses_exact_source_without_decoding_or_packing_twice(tmp_path):
    first = stream_fixture(tmp_path, 'alpha.fcs')
    result = js(tmp_path, 'stream', scenario='reuse', files=[first, {**first, 'name': 'beta.fcs'}])
    assert result['progress'] == {'running': False, 'total': 2, 'imported': 2, 'processed': 2}
    assert result['counters']['decodes'] == ['alpha.fcs']
    assert result['counters']['packs'] == 1
    assert [entry['name'] for entry in result['entries']] == ['001_alpha.fcs', '002_beta.fcs']
    assert len(result['samples']) == 1
    assert result['entries'][1]['copyOf'] == result['entries'][0]['id']


@pytest.mark.parametrize('scenario', ['pause', 'edit', 'guard'])
def test_import_job_resume_and_destination_guard(tmp_path, scenario):
    files = [stream_fixture(tmp_path, 'alpha.fcs'),
             stream_fixture(tmp_path, 'beta.fcs', values=[[5, 7, 9]]),
             stream_fixture(tmp_path, 'gamma.fcs', values=[[2, 4, 8]])]
    result = js(tmp_path, 'stream', scenario=scenario, files=files)
    if scenario != 'edit':
        assert result['afterStop'] == {'running': False, 'total': 3, 'imported': 1, 'processed': 1}
    if scenario == 'guard':
        assert result['afterResume'] is False
        assert len(result['samples']) == len(result['commits']) == 1
    else:
        assert result.get('afterResume', result['progress']) == {'running': False, 'total': 3, 'imported': 3, 'processed': 3}
        assert result['parent'] == 'view-during-ack'
        assert len(result['entries']) == 4  # The unrelated entry survives the ACK.
        assert result['counters']['decodes'] == ['alpha.fcs', 'beta.fcs', 'gamma.fcs']
        assert result['counters']['requests'] == ['alpha.fcs', 'beta.fcs', 'gamma.fcs']
        assert len(result['samples']) == len(result['commits']) == 3
        assert [commit['activate'] for commit in result['commits']] == [True, False, False]
        assert len({commit['batchId'] for commit in result['commits']}) == 1


def test_reimport_into_the_same_group_adds_a_copy_there(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    result = js(tmp_path, 'controller', path=str(path), existing='full', duplicateGroup=True)
    assert not result.get('error')
    entries = result['duplicateEntries']
    assert len(entries) == 3
    assert result['duplicate']['groupId'] == entries[0]['groupId']
    assert entries[-1]['groupId'] == entries[0]['groupId'], 'The repeat import lands in the requested group'
    assert entries[-1]['sourceId'] == entries[0]['sourceId']
    assert entries[-1]['id'] != entries[0]['id']
    assert len({e['name'] for e in entries}) == 3


@pytest.mark.parametrize('time_name', ['Time', 'time', 'TIME'])
def test_browser_default_plan_logicle_includes_time_and_excludes_scatter(tmp_path, time_name):
    scatter = ['FSC-A', 'FSC-H', 'FSC-W', 'SSC-A', 'SSC-H', 'SSC-W']
    labels = scatter + ['FL1-A', 'FL2-A', time_name]
    ranges = [262144] * len(scatter) + [65536, 131072, 4096]
    path = fixture_fcs(tmp_path / 'input' / 'default.fcs',
                       values=[[float(i) for i in range(len(labels))]], ranges=ranges,
                       extra={f'$P{i}N': name for i, name in enumerate(labels, 1)})
    result = js(tmp_path, 'defaultPlan', path=str(path))
    expected = {name: {'type': 'logicle', 'T': value, 'W': .5, 'M': 4.5, 'A': 0}
                for name, value in zip(labels, ranges) if name not in scatter}
    assert result['plan']['transforms'] == expected
    assert all(name not in result['plan']['transforms'] for name in scatter)
    assert result['plan']['compensation'] == 'none'
    assert [ch['range'] for ch in result['sample']['channels']] == ranges
    imported = js(tmp_path, 'controller', path=str(path), existing='other')
    assert imported['result']['imported'] == 1
    assert imported['groups'][-1]['plan'] == result['plan']


@pytest.mark.parametrize('time_transform', [{}, {'type': 'linear', 'scale': 2, 'offset': 3}])
def test_existing_target_group_preserves_explicit_time_plan(tmp_path, time_transform):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    plan = {'schema_version': 1, 'compensation': 'none', 'gates': [],
            'transforms': {'X': {'type': 'asinh', 'cofactor': 20}}}
    if time_transform:
        plan['transforms']['Time'] = time_transform
    result = js(tmp_path, 'controller', path=str(path), existing='other', group=True, plan=plan)
    assert not result.get('error')
    assert result['result']['imported'] == 1
    assert len(result['groups']) == 1
    assert result['groups'][0]['plan'] == plan
    assert result['bundle']['groups'][0]['plan'] == plan
    assert result['control']['rows'] == [[0, 1, 2], [7, 8, 9], [12, 13, 14]]


def test_existing_target_group_accepts_compatible_channels(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    result = js(tmp_path, 'controller', path=str(path), existing='other', group=True)
    assert result['result']['imported'] == 1
    assert len(result['groups']) == 1
    assert result['entries'][0]['groupId'] == result['entries'][1]['groupId']


@pytest.mark.parametrize('payload,message', [
    ({'plan': {'panel': {'bad': 'missing'}}}, 'expected one match'),
    ({'plan': {'data_state': 'already_compensated', 'compensation': 'none'}}, 'unverified'),
    ({'plan': {'compensation': 'embedded'}}, 'has none'),
    ({'peer': {'channels': [{'pnn': 'missing'}]}}, 'different physical'),
    ({'peer': {'channels': [{'pnn': 'X', 'pns': 'different', 'range': 262144}, {'pnn': 'Y', 'range': 262144}, {'pnn': 'Time', 'range': 262144}]}}, 'stain label'),
])
def test_compatibility_rejections_are_explicit(tmp_path, payload, message):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    js(tmp_path, 'compatibility', path=str(path), error=message, **payload)


def test_spillover_is_preserved_and_not_automatically_applied(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'spill.fcs', extra={'$SPILLOVER': '2,X,Y,1,.1,.2,1'})
    result = js(tmp_path, 'parse', path=str(path))
    assert result['sample']['spillover'] == {'detectors': ['X', 'Y'], 'matrix': [[1, .1], [.2, 1]]}
    np.testing.assert_array_equal(decoded_columns(result), [[0, 1, 2], [7, 8, 9], [12, 13, 14]])
    assert any('disabled' in warning for warning in result['warnings'])


@pytest.mark.parametrize('spill', ['2,X,Y,1,1,1,1', '2,X,X,1,0,0,1', '2,X,Y,1,0,bad,1'])
def test_invalid_embedded_spillover_fails_clearly(tmp_path, spill):
    path = fixture_fcs(tmp_path / 'input' / 'spill.fcs', extra={'$SPILLOVER': spill})
    js(tmp_path, 'parse', path=str(path), error='SPILL')


def test_target_explicit_compensation_validates_acquisition(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    matrix = {'detectors': ['X', 'Y'], 'matrix': [[1, .1], [.2, 1]]}
    assert js(tmp_path, 'compatibility', path=str(path), plan={'compensation': matrix})
    acquisition = {'cytometer': None, 'channels': [
        {'pnn': 'X', 'png': 99, 'pne': [0, 0], 'pnr': 262144},
        {'pnn': 'Y', 'png': 1, 'pne': [0, 0], 'pnr': 262144}]}
    js(tmp_path, 'compatibility', path=str(path), plan={'compensation': matrix}, peer={'acquisition': acquisition}, error='png differs')
    js(tmp_path, 'compatibility', path=str(path), plan={'compensation': matrix}, peer={'acquisition': None}, error='missing acquisition')


def test_gate_definition_views_survive_group_switch_without_panel_leakage(tmp_path):
    result = js(tmp_path, 'gateViews')
    assert result['first']['gateViews']['g'] == {'x': 'X', 'y': 'Y', 'type': 'dots', 'ranges': {'X': [-1, 3]}, 'transformSignature': 'sig', 'viewOrigin': 'created'}
    assert result['ui']['gateViews'] == result['first']['gateViews']
    assert 'plotBoard' not in result['first']


def test_directory_drop_enumerates_all_reader_batches(tmp_path):
    result = js(tmp_path, 'drop')
    assert result[0]['relativePath'] == 'nested/a.fcs'


def test_multi_file_drop_survives_item_invalidation(tmp_path):
    """Every dropped file must be captured before the first await."""
    assert js(tmp_path, 'dropMulti') == ['a.fcs', 'b.fcs', 'c.fcs']
    assert js(tmp_path, 'dropFilesOnly') == ['a.fcs', 'b.fcs']


def test_pathless_browser_bundle_resolves_only_via_explicit_sha_root(tmp_path):
    path = fixture_fcs(tmp_path / 'input' / 'known.fcs')
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    bundle = {'format': 'facs-workspace-1', 'version': 1,
              'groups': [{'id': 'g', 'name': 'g', 'plan': {'schema_version': 1}}],
              'entries': [{'id': 'e', 'sourceId': 's', 'name': 'e', 'groupId': 'g',
                           'source': {'name': 'known.fcs', 'sha256': sha, 'size': path.stat().st_size}}]}
    normalized = batch.load_workspace(bundle)
    assert normalized['entries'][0]['source']['path'] == ''
    resolver = batch._SourceResolver(tmp_path, None)
    with pytest.raises(batch.SourceResolutionError, match='--fcs-root'):
        resolver.resolve(normalized['entries'][0]['source'])
    resolver = batch._SourceResolver(tmp_path, path.parent)
    actual, before, method = resolver.resolve(normalized['entries'][0]['source'])
    assert actual == path and method == 'fcs_root.sha256' and before['sha256'] == sha
    result = batch.analyze_workspace(bundle, tmp_path / 'output', fcs_root=path.parent)
    assert result['success_count'] == 1
    assert json.loads(Path(result['manifest']).read_text())['all_events_for_statistics']
    shutil.copyfile(path, path.with_name('duplicate.fcs'))
    resolver = batch._SourceResolver(tmp_path, path.parent)
    with pytest.raises(batch.SourceResolutionError, match='Multiple'):
        resolver.resolve(normalized['entries'][0]['source'])
