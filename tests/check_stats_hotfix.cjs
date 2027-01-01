'use strict';
// Run from the skill root with node tests/check_stats_hotfix.cjs assets/report
const assert = require('node:assert/strict');
const path = require('node:path');
const assets = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'report'));
require(path.join(assets,'stats.js'));
const S = global.FacsStats;
let failures = 0;
function test(label,fn) {
  try { fn(); console.log('ok',label); }
  catch(e) { failures++; console.error('FAIL',label,e.message.slice(0,190)); }
}
function series(values,metric,names){
  return S.model(values.map((value,i)=>({
    entryId:'e'+i,sourceId:'s'+i,sampleName:names?.[i]||'A'+i,value
  })),{scope:'sample',metric,chart:'dot'});
}
function ticks(svg){
  return [...svg.matchAll(/<text [^>]*text-anchor="end"[^>]*>([^<]+)<\/text>/g)].map(m=>m[1]);
}
function groups(svg){
  return [...svg.matchAll(/<text [^>]*text-anchor="middle"[^>]*font-size="11"[^>]*>([^<]+)<\/text>/g)].map(m=>m[1]);
}
const cv=series([15,160],'cv'),rcv=series([210,28],'rcv'),median=series([11000,11600],'median');
test('CV and robust CV use percent units, not intensity',()=>{
  assert.equal(S.formatValue(15,'cv'),'15.00%');
  assert.equal(S.formatValue(210,'rcv'),'210.00%');
  assert.ok(ticks(S.svg(cv)).every(t=>t.endsWith('%')));
});
test('CV plus median normalizes both, while CV and robust CV retain values above 100%',()=>{
  assert.ok(S.multiSvg([cv,median]).includes('归一化值'));
  const svg=S.multiSvg([cv,rcv]);
  assert.equal(svg.includes('归一化值'),false);
  const labels=ticks(svg);
  assert.ok(labels.every(t=>t.endsWith('%')));
  assert.ok(Math.max(...labels.map(parseFloat))>=210);
});
test('fractional count summaries and low-count tick labels cannot round to whole events',()=>{
  const m=S.model([1,2].map((value,i)=>({entryId:'e'+i,condition:'A',value})),{metric:'count'});
  assert.equal(S.formatValue(m.conditions[0].stats.mean,'count'),'1.5');
  assert.equal(S.formatValue(m.conditions[0].stats.iqr,'count'),'0.5');
  assert.equal(S.formatValue(1234567,'count'),'1234567');
  const t=ticks(S.svg(series([0,1],'count')));
  assert.equal(new Set(t).size,t.length);
});
test('duplicate sample names and colliding shortened names stay distinct in single and overlay SVG',()=>{
  const names=['same','same','2027_shared_sample_prefix_A','2027_shared_sample_prefix_B'];
  const first=series([10,20,null,40],'median',names);
  const second=series([2,3,0,1],'count',names);
  const single=groups(S.svg(first,{width:900})), multi=groups(S.multiSvg([first,second],{width:900}));
  assert.equal(single.length,4);assert.equal(new Set(single).size,4);
  assert.equal(multi.length,4);assert.equal(new Set(multi).size,4);
  assert.deepEqual(single,multi);
  assert.ok(S.multiSvg([first,second]).includes(names[3]));
  assert.deepEqual(first.conditions.map(c=>c.name),names);
});
if(failures)process.exitCode=1;
