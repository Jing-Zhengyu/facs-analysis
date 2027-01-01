'use strict';
// node tests/check_stats140.cjs [assets/report]
// Synthetic regression checks for the 1.40.0 statistical drawing workflow.
const assert = require('node:assert/strict');
const path = require('node:path');
const assets = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
const {createHarness, plan, scriptBody} = require('./facs15_contract_harness.cjs');
require(path.join(assets, 'stats.js'));
const S = globalThis.FacsStats;
const model = (values, opts={}) => S.model(values.map((value,i)=>({
  condition:'ABC'[Math.floor(i/3)], entryId:'sample'+i, sourceId:'source'+i, pair:'p'+(i%3), value
})), {metric:'median',...opts});
const series = (values, metric) => S.model(values.map((value,i)=>({
  condition:'ABC'[i],sampleName:'ABC'[i],entryId:'id'+i,value
})),{metric});
const chart = (models) => S.multiSvg(models,{width:900,height:460,chart:'dot'});
const markers = svg => [...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)"[^>]*data-stat-row="(\d+)"/g)]
 .map(m=>({x:+m[1],y:+m[2],row:+m[3]}));
const counts=series([100,0,70],'count');
for(const index of [0,1,2]){
 const med=series([10,20,40].map((v,i)=>i===index?null:v),'median');
 for(const list of [[counts,med],[med,counts]]){
  const svg=chart(list), dots=markers(svg);
  assert.match(svg,/3 个有效来源/);
  assert.match(svg,/Median n=2/);
  assert.match(svg,/事件数 n=3/);
  assert.match(svg,/data-missing="true"/);
  assert.equal(dots.length,5);
  for(const dot of dots)assert.equal(Math.floor((dot.x-68)/(808/3)),dot.row);
 }
}
const noValues=series([null,null,null],'median');
assert.match(chart([noValues,counts]),/Median n=0/);
assert.equal(markers(chart([noValues,counts])).length,3);
assert.doesNotMatch(chart([noValues, noValues]),/NaN|Infinity/);
const duplicateNames=S.model([{entryId:'a',sampleName:'sample',value:5},{entryId:'b',sampleName:'sample',value:6}],{scope:'sample'});
assert.equal(duplicateNames.conditions.length,2);
const data = [2,4,7,10,13,15];
for(const [paired,test] of [[true,'welch'],[false,'paired-t'],[false,'kruskal']]){
 const m=model(data,{paired,test});
 assert.ok(m.incompatible);assert.match(m.warnings.join(' '),/不匹配/);assert.equal(m.tests.length,0);
}
for(const [paired,test,actual] of [[true,'auto','wilcoxon'],[false,'auto','mannwhitney'],[true,'paired-t','paired-t'],[false,'welch','welch']]){
 const m=model(data,{paired,test});
 assert.equal(m.tests[0].test,actual);assert.equal(m.resolvedTest,actual);
}
assert.equal(model([...data,16,17,18]).omnibus.test,'kruskal');
assert.equal(model([...data,16,17,18],{test:'welch'}).omnibus,null);
const pair=model(data,{paired:true});
for(const svg of [S.svg(pair),chart([pair,pair])]){
 const dots=markers(svg);
 const lines=[...svg.matchAll(/data-pair-line="true" x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/g)];
 assert.equal(lines.length,dots.length/2);
 for(const line of lines){
  const a=dots.find(d=>d.x===+line[1]&&d.y===+line[2]);
  const b=dots.find(d=>d.x===+line[3]&&d.y===+line[4]);
  assert.equal(a.row+3,b.row);
 }
}
assert.doesNotMatch(S.svg(model(data,{paired:true,pairLines:false})),/data-pair-line/);
const reordered=model(data,{categoryStyles:[{key:'c:B',color:'#040302'}]});
assert.equal(reordered.conditions[0].name,'B');
assert.equal(reordered.conditions[0].color,'#040302');
assert.equal(reordered.tests[0].group1,'B');
console.log('ok 1.40 metric alignment, effective n, pairing, choice and styles');

(async()=>{
 const ids=['a1','a2','a3','b1','b2','b3'];
 const h=createHarness(assets,{ids,plan:plan([])});
 await h.setup();h.app.useRealDrawer();
 h.app.state.ui.statsOptions.scope='condition';h.app.setTab('stats');
 await h.waitFor(()=>h.element('drawer-content').querySelector('.stats-toolbar'));
 const root=h.element('drawer-content');
 const paste=(from,text)=>{
  const target=root.querySelector('input[data-entry="'+from+'"][data-stats-field="condition"]');
  const event={target,clipboardData:{getData:()=>text},preventDefault(){this.prevented=true;}};
  root.querySelector('.stats-samples').onpaste(event);
  assert.equal(event.prevented,true);
 };
 paste('a1','A\t1\r\nA\t2\r\nA\t3\r\nB\t1\r\nB\t2\r\nB\t3\r\n');
 assert.equal(h.app.state.ui.statsDesign.a2.pair,'2');
 assert.equal(h.app.state.ui.statsDesign.b1.condition,'B');
 paste('b3','C\t1\nD\t2');
 assert.equal(h.app.state.ui.statsDesign.b3.condition,'B');
 assert.match(h.element('stats-paste-result').textContent,/未粘贴/);
 const method=h.element('stats-test');
 assert.ok(!method.querySelector('[value="paired-t"]'));
 method.value='welch';await h.fire(method,'change');
 const box=h.element('stats-paired');box.checked=true;await h.fire(box,'change');
 assert.ok(!root.querySelector('.stats-tests'));
 assert.match(h.element('stats-test-warning').textContent,/不匹配/);
 const again=h.element('stats-test');again.value='paired-t';await h.fire(again,'change');
 assert.ok(root.querySelector('.stats-tests'));
 const color=root.querySelector('[data-stat-color="0"]');color.value='#012345';await h.fire(color,'change');
 assert.equal(h.app.state.ui.statsOptions.styles.condition[0].color,'#012345');
 const move=[...root.querySelectorAll('[data-stat-move]')].find(x=>x.dataset.statMove==='0'&&x.dataset.step==='1');
 await h.fire(move,'click');assert.equal(h.app.state.ui.statsOptions.styles.condition[0].key,'c:B');
 h.app.state.ui.sampleSelection=['a1','b1'];
 h.element('stats-bulk-target').value='selection';h.element('stats-bulk-text').value='Other';
 await h.fire(h.element('stats-bulk-apply'),'click');
 assert.equal(h.app.state.ui.statsDesign.a1.condition,'Other');
 assert.equal(h.app.state.ui.statsDesign.b1.condition,'Other');
 assert.equal(h.app.state.ui.statsDesign.a2.condition,'A');
 const saved=JSON.parse(scriptBody(await h.saveHTML(),'facs-state'));
 assert.equal(saved.ui.statsOptions.styles.condition[0].key,'c:B');
 assert.equal(saved.ui.statsOptions.styles.condition[1].color,'#012345');
 console.log('ok 1.40 paste, method change, style persistence, bulk assignment');
})().catch(e=>{console.error(e);process.exitCode=1;});
