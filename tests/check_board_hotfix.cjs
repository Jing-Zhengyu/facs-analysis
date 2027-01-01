'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {createHarness,plain,syntheticFixture,scriptBody,plan}=require('./facs15_contract_harness.cjs');
const dir=path.resolve(process.argv[2]||path.join(__dirname,'../assets/report'));
const tests=[];
function test(name,check){tests.push([name,check]);}
async function sampleBoard(){
  const h=createHarness(dir,{ids:['s1','s2','s3','s4','s5']});
  await h.setup();h.app.setupReviewControls();
  h.app.board.setLayout('quad');await h.ready();
  await h.fire('board-fill','click');await h.ready();
  return h;
}
test('hidden plot is redrawn for the new sample before export',async()=>{
  const gates=[{id:'A',parent:'root',type:'rectangle',dimensions:[{channel:'X',min:45,max:92},{channel:'Y',min:35,max:90}]}];
  const data=syntheticFixture(dir,{plan:plan(gates)}), alternate=syntheticFixture(dir,{columns:[[10,12,13,14,15,16,17,18],[90,92,93,94,95,96,97,98],[5,6,7,8,9,10,11,12]]});
  const h=createHarness(dir,{html:data.replace('id="events-s2" type="application/octet-stream">'+scriptBody(data,'events-s2'),'id="events-s2" type="application/octet-stream">'+scriptBody(alternate,'events-s2'))});
  await h.setup();
  const plot=h.element('plot-container'),canvas=h.element('plot-canvas');
  const w=plot.clientWidth,height=plot.clientHeight;
  await h.app.exportAction('svg');
  // SVG clip paths deliberately get a fresh per-export id.
  const normalized=svg=>String(svg).replace(/facs-plot-clip-\d+/g,'facs-plot-clip');
  const first=normalized(h.downloads.at(-1).value);
  plot.clientWidth=plot.clientHeight=canvas.clientWidth=canvas.clientHeight=0;
  await h.app.board.selectSample(h.app.board.activePanel().id,'s2');await h.ready();
  assert.equal(h.app.state.ui.sampleId,'s2');
  await h.app.exportAction('svg');
  assert.equal(h.downloads.length,2,h.element('status').textContent);
  const hidden=normalized(h.downloads.at(-1).value);
  plot.clientWidth=canvas.clientWidth=w;plot.clientHeight=canvas.clientHeight=height;
  await h.ready();await h.app.exportAction('svg');
  assert.ok(hidden===normalized(h.downloads.at(-1).value),'export must use the same coordinates and data as the returned plot');
  assert.ok(first!==hidden,'the fixture must distinguish two samples');
});
test('clear search restores browsing without another sample switch',async()=>{
  const h=await sampleBoard();
  const filter=h.element('sample-search');
  filter.value='s2';await h.fire(filter,'input');
  assert.equal(h.element('board-page').textContent,'1 / 1');
  await h.fire('clear-sample-search','click');
  assert.equal(h.element('board-page').textContent,'1 / 2');
  assert.equal(h.element('board-next').disabled,false);
  await h.fire('board-next','click');await h.ready();
  assert.equal(h.app.board.activePanel().config.entryId,'s5');
});
test('panel menus track filtered options without changing the board',async()=>{
  const h=await sampleBoard();
  const menus=()=>h.element('comparison-board').querySelectorAll('.board-panel-sample-select');
  const prior=plain(h.app.state.ui.plotBoard);
  h.element('sample-search').value='s2';await h.fire('sample-search','input');
  assert.equal(menus().length,4);
  for(const menu of menus()){
    const enabled=menu.querySelectorAll('option').filter(opt=>!opt.disabled).map(opt=>opt.value);
    assert.deepEqual(Array.from(enabled),['s2']);
  }
  await h.fire('clear-sample-search','click');
  for(const menu of menus())assert.equal(menu.querySelectorAll('option').length,5);
  assert.deepEqual(plain(h.app.state.ui.plotBoard),prior);
});
test('a blocked replacement never moves the selection behind the pinned plot',async()=>{
  const h=await sampleBoard();
  await h.fire('board-pin','click');
  const active=h.app.state.ui.sampleId;
  const selected=plain(h.app.state.ui.sampleSelection||[active]);
  const target=h.element('sample-list').querySelector('[data-sample="s5"]');
  await h.fire(target,'click');
  assert.equal(h.app.state.ui.sampleId,active);
  assert.deepEqual(plain(h.app.state.ui.sampleSelection||[active]),selected);
  assert.match(h.element('status').textContent,/固定/);
});
test('clearing selection cannot strand a pinned board on the empty screen',async()=>{
  const h=await sampleBoard();
  await h.fire('board-pin','click');
  await h.fire('clear-sample-selection','click');
  assert.equal(h.element('plots-workspace').hidden,true);
  const pick=id=>h.fire(h.element('sample-list').querySelector('[data-sample="'+id+'"]'),'click');
  await pick('s4');await h.settle();
  assert.equal(h.element('plots-workspace').hidden,false);
  assert.equal(h.app.state.ui.sampleId,'s4');
  assert.equal(h.app.board.activePanel().id,h.app.state.ui.plotBoard.panels[3].id);
  assert.equal(h.app.state.ui.plotBoard.panels[0].config.entryId,'s1');
  await h.app.board.activatePanel(h.app.state.ui.plotBoard.panels[0].id);await h.ready();
  await h.fire('clear-sample-selection','click');await pick('s5');await h.settle();
  assert.equal(h.element('plots-workspace').hidden,false);
  assert.equal(h.app.state.ui.sampleId,'s1');
  assert.deepEqual(plain(h.app.state.ui.sampleSelection),['s1']);
  assert.match(h.element('status').textContent,/固定/);
});
test('explicit sources in restored ordinary panels are updated when paging',async()=>{
  const h=await sampleBoard();
  const ui=h.app.state.ui, panel=ui.plotBoard.panels[0];
  panel.config.sourceId=h.app.state.workspace.entries.find(e=>e.id===panel.config.entryId).sourceId;
  await h.fire('board-next','click');
  assert.equal(h.app.board.activePanel().config.entryId,'s5',h.element('status').textContent);
});
(async()=>{
  for(const [name,check] of tests){
    try{await check();console.log('PASS',name);}
    catch(e){console.error('FAIL',name,String(e.stack).slice(0,350));process.exitCode=1;}
  }
})();