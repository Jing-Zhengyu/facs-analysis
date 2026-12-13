'use strict';
// Production dialog/import code, deterministic pointer/DOM/native-event model.
// Header bounds below are fixtures, not browser layout: CSS spacing, close/reset
// rect overlap, native focus containment and actual capture need browser QA.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const {makeDocument, Node} = require('./facs15_contract_harness.cjs');
const assetDir = process.argv[2] || path.resolve(__dirname, '../assets/report');
const source = fs.readFileSync(path.join(assetDir, 'dialogs.js'), 'utf8');
let passed = 0, total = 0;
async function test(name, run) { total++; try { await run(); passed++; } catch (error) { error.message = name + ': ' + error.message; throw error; } }
function deferred() { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; }
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(native = false) {
  const doc = makeDocument('<html><body></body></html>'), observers = [], captureCalls = [], releaseCalls = [];
  doc.activeElement = doc.body;
  const win = new Node('window', doc); win.innerWidth = 1000; win.innerHeight = 700; win.Event = Event;
  win.visualViewport = new Node('viewport', doc); Object.assign(win.visualViewport, {width:1000,height:700,offsetLeft:0,offsetTop:0});
  win.HTMLDialogElement = function HTMLDialogElement() {};
  if (native) win.HTMLDialogElement.prototype.closedBy = 'closerequest';
  win.getComputedStyle = node => ({minWidth:node.style.minWidth || '0px',minHeight:node.style.minHeight || '0px',userSelect:node._selectable || (node.classList.contains('facs-dialog-header') ? 'none' : 'auto')});
  win.getSelection = () => ({isCollapsed:true});
  win.MutationObserver = class {
    constructor(fn) { this.fn=fn; this.alive=true; observers.push(this); }
    observe() {} disconnect() { this.alive=false; }
  };
  doc.defaultView = win;
  const originalCreate = doc.createElement;
  doc.createElement = tag => {
    const node = originalCreate(tag), values = new Map();
    node.style = new Proxy({
      getPropertyValue(key) { return values.get(key)?.value || ''; },
      getPropertyPriority(key) { return values.get(key)?.priority || ''; },
      setProperty(key,value,priority='') { values.set(key,{value:String(value),priority}); },
      removeProperty(key) { const old=values.get(key)?.value||'';values.delete(key);return old; }
    }, {
      get(target,key) { if (key in target) return target[key]; return values.get(String(key).replace(/[A-Z]/g,c=>'-'+c.toLowerCase()))?.value || ''; },
      set(target,key,value) { values.set(String(key).replace(/[A-Z]/g,c=>'-'+c.toLowerCase()), {value:String(value),priority:''}); return true; }
    });
    Object.defineProperty(node,'nextSibling',{get() { const siblings=this.parentNode?.children||[];return siblings[siblings.indexOf(this)+1]||null; }});
    node.insertBefore = (child,before) => { if(!before) return node.appendChild(child);const i=node.children.indexOf(before);assert.ok(i>=0);child.remove();child.parentNode=node;node.children.splice(i,0,child);return child; };
    const matches=node.matches.bind(node);
    node.matches = selector => selector===':modal' ? !!node.open && node._modal : matches(selector);
    node.showModal = () => { node.open=true;node._modal=true;node.setAttribute('open','');doc.activeElement=node.querySelector('button')||node; };
    node.show = () => { node.open=true;node._modal=false;node.setAttribute('open',''); };
    node.close = () => { node.open=false;node._modal=false;node.removeAttribute('open');node._closeQueued=true; };
    node._flushClose = () => { if(node._closeQueued){node._closeQueued=false;doc.dispatchSync(node,'close');} };
    node.requestClose = () => {const e=doc.dispatchSync(node,'cancel');if(!e.defaultPrevented)node.close();};
    node.setPointerCapture = id => { captureCalls.push(id);node._capture.add(id); };
    node.releasePointerCapture = id => {releaseCalls.push(id);node._capture.delete(id);};
    node.getBoundingClientRect = () => {
      const base=node._rect || (node.classList.contains('facs-dialog-titlebar') ? {left:100,top:104,width:420,height:52} : {left:100,top:80,width:420,height:320});
      const left=parseFloat(node.style.left)||base.left, top=parseFloat(node.style.top)||base.top;
      const width=parseFloat(node.style.width)||base.width;
      const height=node.style.height==='auto' && node._naturalHeight ? node._naturalHeight(width) : parseFloat(node.style.height)||base.height;
      return {left,top,width,height,right:left+width,bottom:top+height};
    };
    return node;
  };
  const context=vm.createContext({console,document:doc,Event,AbortController,crypto:webcrypto,Blob,CompressionStream,DecompressionStream,ReadableStream,TextEncoder,Float64Array,Uint8Array,DataView,ArrayBuffer,btoa,setTimeout,clearTimeout});
  vm.runInContext(source,context,{filename:'dialogs.js'});
  function flush() { for(const o of observers) if(o.alive)o.fn([]); }
  function create(options={}, open=true) {
    const dialog=doc.createElement('dialog'),header=doc.createElement('h2');header.textContent='Existing title';dialog.appendChild(header);doc.body.appendChild(dialog);
    const api=context.FacsDialogs.enhance(dialog,options);
    if(open){dialog.showModal();flush();}
    return {dialog,header,api};
  }
  function fire(target,type,details={}) { return doc.dispatchSync(target,type,{pointerType:'mouse',clientX:120,clientY:90,buttons:type==='pointerup'?0:1,...details}); }
  function nativeCancel(dialog) { const event=fire(dialog,'cancel'); if(!event.defaultPrevented)dialog.close();return event; }
  const listenerCount=node => [...node.listeners.values()].reduce((sum,items)=>sum+items.length,0);
  return {doc,win,context,flush,create,fire,nativeCancel,captureCalls,releaseCalls,listenerCount,observers};
}
function outside(h,dialog,extra={}) { h.fire(dialog,'pointerdown',{clientX:10,clientY:10,...extra});h.fire(dialog,'pointerup',{clientX:12,clientY:12,...extra}); }
function border(dialog,direction) {
  const r=dialog.getBoundingClientRect();
  return {clientX:direction.includes('w')?r.left+1:direction.includes('e')?r.right-1:r.left+r.width/2,
    clientY:direction.includes('n')?r.top+1:direction.includes('s')?r.bottom-1:r.top+r.height/2};
}
function contentLayout(h,dialog,height) {
  const layout={height,measurements:[]},computed=h.win.getComputedStyle;
  h.win.getComputedStyle=node=>({...computed(node),borderTopWidth:'6px',borderBottomWidth:'6px',borderLeftWidth:'6px',borderRightWidth:'6px'});
  dialog._naturalHeight=width=>typeof layout.height==='function'?layout.height(width):layout.height;
  Object.defineProperties(dialog,{
    offsetHeight:{get:()=>dialog.getBoundingClientRect().height},
    clientHeight:{get:()=>dialog.getBoundingClientRect().height-12},
    clientWidth:{get:()=>dialog.getBoundingClientRect().width-12},
    scrollHeight:{get(){
      assert.equal(dialog.style.height,'auto');assert.equal(dialog.style.boxSizing,'border-box');
      for(const handle of dialog.querySelectorAll('.facs-dialog-resize-handle'))assert.equal(handle.style.display,'none');
      const width=dialog.getBoundingClientRect().width;layout.measurements.push(width);return dialog._naturalHeight(width)-12;
    }}
  });
  return layout;
}
async function sharedTests() {
  await test('idempotent API updates owner and preserves heading', () => {
    const h=harness(), a=h.create(), calls=[];
    const second=h.context.FacsDialogs.enhance(a.dialog,{onDismiss:()=>calls.push('current')});
    assert.equal(second,a.api);assert.equal(a.dialog.querySelectorAll('.facs-dialog-reset').length,1);assert.equal(a.dialog.querySelectorAll('.facs-dialog-resize-handle').length,8);
    assert.equal(a.header.textContent,'Existing title');assert.equal(a.header.hasAttribute('tabindex'),false);
    assert.equal(a.header.parentNode.classList.contains('facs-dialog-titlebar'),true);assert.equal(a.header.parentNode.getAttribute('tabindex'),'0');
    assert.equal(a.dialog.getAttribute('closedby'),'any');outside(h,a.dialog);assert.deepEqual(calls,['current']);assert.equal(a.dialog.open,true);
  });
  await test('reuse replaces stale owner callback without duplicate handlers', () => {
    const h=harness(),calls=[],a=h.create({onDismiss:()=>calls.push('old')});
    h.context.FacsDialogs.enhance(a.dialog,{onDismiss:()=>calls.push('new')});h.nativeCancel(a.dialog);assert.deepEqual(calls,['new']);
    a.dialog.close();h.flush();a.dialog.showModal();h.flush();h.context.FacsDialogs.enhance(a.dialog,{onDismiss:()=>calls.push('reopened')});outside(h,a.dialog);assert.deepEqual(calls,['new','reopened']);
  });
  await test('accessible names and reset are created without form fields', () => {
    const h=harness(),a=h.create();
    assert.equal(a.dialog.querySelectorAll('input,textarea,select').length,0);
    for(const node of a.dialog.querySelectorAll('button'))assert.ok(node.getAttribute('aria-label'));
    const row=a.dialog.querySelector('.facs-dialog-titlebar');
    assert.match(row.getAttribute('aria-keyshortcuts'),/Alt\+Shift\+ArrowRight/);
    assert.match(row.getAttribute('aria-description'),/Home/);
  });
  await test('bare titles inside forms become one row without moving form contents', () => {
    const h=harness(),dialog=h.doc.createElement('dialog'),form=h.doc.createElement('form'),title=h.doc.createElement('h2'),field=h.doc.createElement('input');
    title.id='title';title.textContent='长标题 / very long title '.repeat(12);dialog.setAttribute('aria-labelledby','title');
    form.append(title,field);dialog.appendChild(form);h.doc.body.appendChild(dialog);
    const before=form.outerHTML,api=h.context.FacsDialogs.enhance(dialog),row=dialog.querySelector('.facs-dialog-titlebar'),actions=row.querySelector('.facs-dialog-actions');
    assert.equal(form.children[0],row);assert.equal(row.children[0],title);assert.equal(form.children[1],field);assert.equal(field.parentNode,form);
    assert.equal(dialog.querySelectorAll('h2').length,1);assert.equal(title.textContent,'长标题 / very long title '.repeat(12));assert.equal(title.children.length,0);
    assert.equal(dialog.getAttribute('aria-labelledby'),'title');assert.equal(actions.children.length,1);assert.equal(actions.children[0].type,'button');
    for(let i=0;i<4;i++){assert.equal(h.context.FacsDialogs.enhance(dialog,{header:title}),api);h.flush();}
    assert.equal(dialog.querySelectorAll('.facs-dialog-titlebar').length,1);assert.equal(dialog.querySelectorAll('.facs-dialog-actions').length,1);
    api.dispose();assert.equal(form.outerHTML,before);assert.equal(dialog.children[0],form);
  });
  await test('existing header retains original controls/listeners and restores exact order', () => {
    const h=harness(),dialog=h.doc.createElement('dialog'),row=h.doc.createElement('div'),title=h.doc.createElement('h2'),close=h.doc.createElement('button'),note=h.doc.createElement('span'),extra=h.doc.createElement('button');
    row.className='dialog-heading owner';row.setAttribute('tabindex','-1');row.setAttribute('aria-description','owner hint');row.setAttribute('aria-keyshortcuts','F2');row.setAttribute('title','owner title');
    title.id='original-title';title.textContent='Original title';close.textContent='关闭';close.type='button';extra.textContent='Help';extra.type='button';note.textContent='status';
    row.append(title,close,note,extra);dialog.appendChild(row);dialog.setAttribute('aria-labelledby',title.id);h.doc.body.appendChild(dialog);
    const before=row.outerHTML;let closes=0;close.addEventListener('click',()=>closes++);
    const api=h.context.FacsDialogs.enhance(dialog,{header:row});dialog.showModal();h.flush();
    const actions=row.querySelector('.facs-dialog-actions'),reset=actions.querySelector('.facs-dialog-reset');
    assert.equal(dialog.querySelector('.facs-dialog-titlebar'),row);assert.equal(actions.children[0],reset);assert.equal(actions.children[1],close);assert.equal(actions.children[2],extra);
    assert.equal(title.textContent,'Original title');assert.equal(row.getAttribute('role'),null);assert.equal(close.parentNode,actions);
    for(const target of [reset,close,extra]){h.fire(target,'pointerdown');h.fire(target,'pointerup');const key=h.fire(target,'keydown',{key:'ArrowRight',altKey:true});assert.equal(key.defaultPrevented,false);}
    assert.equal(h.captureCalls.length,0);h.fire(close,'click');assert.equal(closes,1);
    api.dispose();assert.equal(row.outerHTML,before);assert.equal(close.parentNode,row);assert.equal(extra.parentNode,row);
    h.fire(close,'click');assert.equal(closes,2);assert.equal(h.listenerCount(reset),0);
  });
  await test('owner action group survives enhancement and disposal unchanged', () => {
    const h=harness(),dialog=h.doc.createElement('dialog'),row=h.doc.createElement('header'),title=h.doc.createElement('h2'),actions=h.doc.createElement('div'),close=h.doc.createElement('button');
    title.textContent='Owner title';actions.className='facs-dialog-actions owner-actions';actions.appendChild(close);row.append(title,actions);dialog.appendChild(row);h.doc.body.appendChild(dialog);
    const before=row.outerHTML,api=h.context.FacsDialogs.enhance(dialog,{header:row});
    for(let i=0;i<4;i++)h.context.FacsDialogs.enhance(dialog,{header:row});
    assert.equal(row.querySelectorAll('.facs-dialog-actions').length,1);assert.equal(actions.children[1],close);
    api.dispose();assert.equal(row.outerHTML,before);assert.equal(close.parentNode,actions);
  });
  await test('dispose unwraps extra content and respects owner moves/removals', () => {
    const h=harness(),a=h.create({},false),row=a.header.parentNode,extra=h.doc.createElement('span');extra.textContent='owner added';row.appendChild(extra);
    a.api.dispose();assert.deepEqual(a.dialog.children,[a.header,extra]);
    const dialog=h.doc.createElement('dialog'),header=h.doc.createElement('div'),title=h.doc.createElement('h2'),keep=h.doc.createElement('button'),removed=h.doc.createElement('button');
    header.className='dialog-heading';header.append(title,keep,removed);dialog.appendChild(header);h.doc.body.appendChild(dialog);
    const api=h.context.FacsDialogs.enhance(dialog);dialog.appendChild(keep);removed.remove();api.dispose();
    assert.equal(keep.parentNode,dialog);assert.equal(removed.parentNode,null);assert.deepEqual(header.children,[title]);
  });
  await test('detached wrapper does not resurrect replaced owner markup', () => {
    const h=harness(),a=h.create({},false),oldRow=a.header.parentNode,newTitle=h.doc.createElement('h2');newTitle.textContent='Replacement';
    a.dialog.replaceChildren(newTitle);h.context.FacsDialogs.enhance(a.dialog);
    assert.equal(a.header.parentNode,null);assert.equal(oldRow.children.length,0);assert.equal(a.dialog.querySelectorAll('h2').length,1);
    assert.equal(a.dialog.querySelector('h2'),newTitle);a.api.dispose();assert.deepEqual(a.dialog.children,[newTitle]);
  });
  await test('native cancel invokes current owner only once before close', () => {
    const h=harness(true),calls=[],a=h.create({onDismiss:()=>{calls.push('owner');a.dialog.close();}});
    a.dialog.addEventListener('cancel',()=>calls.push('legacy bubble'));
    h.nativeCancel(a.dialog);assert.deepEqual(calls,['owner']);assert.equal(a.dialog.open,false);
    a.dialog._flushClose();assert.equal(h.listenerCount(h.doc),0);
  });
  await test('native light dismissal never manually double invokes owner', () => {
    const h=harness(true);let calls=0;const a=h.create({onDismiss:()=>calls++});
    outside(h,a.dialog);assert.equal(calls,0);h.nativeCancel(a.dialog);assert.equal(calls,1);
  });
  await test('fallback no-owner dispatches native cancel before close', () => {
    const h=harness(),a=h.create();let calls=0;
    a.dialog.addEventListener('cancel',e=>{calls++;e.preventDefault();});outside(h,a.dialog);
    assert.equal(calls,1);assert.equal(a.dialog.open,true);
  });
  await test('fallback no-owner defaults to native close', () => {const h=harness(),a=h.create();outside(h,a.dialog);assert.equal(a.dialog.open,false);});
  await test('programmatic close does not call owner', () => {const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++});a.dialog.close();a.dialog._flushClose();assert.equal(calls,0);});
  await test('outside press AND release required; padding and controls remain open', () => {
    const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++});
    for(const [start,end] of [[[120,150],[10,10]],[[10,10],[120,150]],[[120,150],[130,150]]]){
      h.fire(a.dialog,'pointerdown',{clientX:start[0],clientY:start[1]});h.fire(a.dialog,'pointerup',{clientX:end[0],clientY:end[1]});
    }
    assert.equal(calls,0);outside(h,a.dialog);assert.equal(calls,1);
  });
  await test('outside release without down does not dismiss', () => {const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++});h.fire(a.dialog,'pointerup',{clientX:1,clientY:1});assert.equal(calls,0);});
  await test('right/middle/nonprimary/modifier press never dismiss', () => {
    const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++});
    for(const details of [{button:1},{button:2},{buttons:3},{isPrimary:false},{altKey:true},{ctrlKey:true},{metaKey:true},{shiftKey:true}])outside(h,a.dialog,details);
    assert.equal(calls,0);
  });
  await test('pointer ids/types cannot complete another pointer backdrop', () => {
    const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++});
    h.fire(a.dialog,'pointerdown',{pointerId:1,clientX:1,clientY:1});h.fire(a.dialog,'pointerup',{pointerId:2,clientX:1,clientY:1});assert.equal(calls,0);
    h.fire(a.dialog,'pointercancel',{pointerId:1});
    h.fire(a.dialog,'pointerdown',{pointerType:'touch',pointerId:3,clientX:1,clientY:1});h.fire(a.dialog,'pointerup',{pointerType:'pen',pointerId:3,clientX:1,clientY:1});assert.equal(calls,0);
  });
  await test('second pointer poisons outside gesture until all released', () => {
    const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++});
    h.fire(a.dialog,'pointerdown',{pointerId:1,clientX:1,clientY:1});h.fire(a.dialog,'pointerdown',{pointerId:2,isPrimary:false,clientX:1,clientY:1});
    h.fire(a.dialog,'pointerup',{pointerId:1,clientX:1,clientY:1});h.fire(a.dialog,'pointerup',{pointerId:2,isPrimary:false,clientX:1,clientY:1});
    assert.equal(calls,0);outside(h,a.dialog);assert.equal(calls,1);
  });
  await test('title drag captures pointer and tracks document release', () => {
    const h=harness(),a=h.create();
    h.fire(a.header,'pointerdown');assert.deepEqual(h.captureCalls,[1]);
    h.fire(h.doc.body,'pointermove',{clientX:230,clientY:160});assert.equal(a.dialog.getBoundingClientRect().left,210);assert.equal(a.dialog.getBoundingClientRect().top,150);
    h.fire(h.doc.body,'pointerup',{clientX:230,clientY:160});assert.deepEqual(h.releaseCalls,[1]);assert.equal(a.dialog.classList.contains('is-dialog-dragging'),false);
  });
  await test('inner top padding through row bottom is draggable without resize', () => {
    for(const y of [87,100,155]){
      const h=harness(),a=h.create(),event=h.fire(a.dialog,'pointerdown',{clientX:300,clientY:y});
      assert.equal(event.defaultPrevented,true);assert.equal(a.dialog.classList.contains('is-dialog-dragging'),true);
      h.fire(h.doc.body,'pointermove',{clientX:330,clientY:y+40});const rect=a.dialog.getBoundingClientRect();
      assert.equal(rect.left,130);assert.equal(rect.top,120);assert.equal(rect.width,420);assert.equal(rect.height,320);
      h.fire(h.doc.body,'pointerup',{clientX:330,clientY:y+40});assert.deepEqual(h.releaseCalls,[1]);
    }
  });
  await test('form padding participates but body, outside, and controls do not', () => {
    const h=harness(),dialog=h.doc.createElement('dialog'),form=h.doc.createElement('form'),title=h.doc.createElement('h2'),input=h.doc.createElement('input');
    form.append(title,input);dialog.appendChild(form);h.doc.body.appendChild(dialog);h.context.FacsDialogs.enhance(dialog);dialog.showModal();h.flush();
    h.fire(form,'pointerdown',{clientX:300,clientY:90});assert.equal(h.captureCalls.length,1);assert.equal(dialog.classList.contains('is-dialog-dragging'),true);h.fire(form,'pointerup');
    for(const [target,x,y] of [[dialog,300,157],[form,300,250],[dialog,99,85],[dialog,521,85],[dialog,300,79],[input,300,90]]){
      const event=h.fire(target,'pointerdown',{clientX:x,clientY:y});assert.equal(event.defaultPrevented,false);h.fire(target,'pointerup',{clientX:x,clientY:y});
    }
    assert.equal(h.captureCalls.length,1);
  });
  await test('real north edge resizes while inner header drags; north keys still resize', () => {
    const h=harness(),a=h.create(),north=a.dialog.querySelector('[data-direction="n"]');
    h.fire(a.header,'pointerdown',{clientX:300,clientY:81});assert.equal(a.dialog.classList.contains('is-dialog-dragging'),false);
    assert.equal(a.dialog.classList.contains('is-dialog-resizing'),true);h.fire(h.doc.body,'pointermove',{clientX:300,clientY:121});
    let rect=a.dialog.getBoundingClientRect();assert.equal(rect.top,120);assert.equal(rect.bottom,400);assert.equal(rect.height,280);
    h.fire(h.doc.body,'pointerup');a.api.reset();h.fire(north,'keydown',{key:'ArrowUp'});rect=a.dialog.getBoundingClientRect();
    assert.equal(rect.top,70);assert.equal(rect.height,330);assert.equal(rect.bottom,400);
    h.fire(north,'keydown',{key:'Home'});h.fire(a.header,'pointerdown',{clientX:300,clientY:100});
    assert.equal(a.dialog.classList.contains('is-dialog-dragging'),true);h.fire(h.doc.body,'pointermove',{clientX:330,clientY:140});
    rect=a.dialog.getBoundingClientRect();assert.equal(rect.left,130);assert.equal(rect.top,120);assert.equal(rect.height,320);
  });
  await test('geometry capture wins before form/content handlers even with scrolling and padding', () => {
    for(const tag of ['form','div','input']){
      const h=harness(),a=h.create(),content=h.doc.createElement(tag);a.dialog.appendChild(content);
      a.dialog.scrollTop=220;a.dialog.scrollLeft=40;a.dialog.style.padding='48px';
      a.header.parentNode._rect={left:148,top:-92,width:324,height:52};
      for(const handle of a.dialog.querySelectorAll('.facs-dialog-resize-handle'))handle._rect={left:148,top:200,width:20,height:20};
      let captured=false;content.addEventListener('pointerdown',e=>{captured=a.dialog.classList.contains('is-dialog-resizing');e.stopPropagation();});
      const event=h.fire(content,'pointerdown',border(a.dialog,'e'));assert.equal(event.defaultPrevented,true);assert.equal(captured,true);
      h.fire(h.doc.body,'pointermove',{clientX:549,clientY:240});const r=a.dialog.getBoundingClientRect();assert.equal(r.width,450);assert.equal(r.left,100);
    }
  });
  await test('interior controls and displaced keyboard handles never start pointer resize', () => {
    const h=harness(),a=h.create();
    for(const tag of ['input','button','textarea','select','a','label']){
      const control=h.doc.createElement(tag);a.header.parentNode.appendChild(control);
      const event=h.fire(control,'pointerdown',{clientX:300,clientY:90});assert.equal(event.defaultPrevented,false);h.fire(control,'pointerup');
    }
    for(const handle of a.dialog.querySelectorAll('.facs-dialog-resize-handle')){
      const event=h.fire(handle,'pointerdown',{clientX:300,clientY:240});assert.equal(event.defaultPrevented,false);h.fire(handle,'pointerup');
    }
    assert.equal(h.captureCalls.length,0);
  });
  await test('mouse edge band is 6px and touch/coarse is 10px', () => {
    for(const [pointerType,coarse,distance,expected] of [['mouse',false,6,true],['mouse',false,7,false],['touch',false,10,true],['touch',false,11,false],['mouse',true,10,true],['mouse',true,11,false]]){
      const h=harness(),a=h.create(),input=h.doc.createElement('input');a.dialog.appendChild(input);h.win.matchMedia=()=>({matches:coarse});
      const event=h.fire(input,'pointerdown',{pointerType,clientX:520-distance,clientY:240});assert.equal(event.defaultPrevented,expected);
      assert.equal(a.dialog.classList.contains('is-dialog-resizing'),expected);
    }
  });
  await test('real edges ignore modifiers nonprimary chorded and nonfinite pointers', () => {
    const h=harness(),a=h.create();
    for(const detail of [{shiftKey:true},{altKey:true},{ctrlKey:true},{metaKey:true},{button:1},{button:2},{buttons:3},{isPrimary:false},{clientX:NaN},{clientY:Infinity}]){
      const event=h.fire(a.dialog,'pointerdown',{...border(a.dialog,'n'),...detail});assert.equal(event.defaultPrevented,false);h.fire(a.dialog,'pointercancel');
    }
    assert.equal(h.captureCalls.length,0);
  });
  await test('native right bottom and RTL scrollbar tracks remain usable near edges', () => {
    for(const rtl of [false,true]){
      const h=harness(),a=h.create();Object.assign(a.dialog,{offsetWidth:420,offsetHeight:320,clientWidth:403,clientHeight:303,clientLeft:rtl?16:1,clientTop:1});
      const baseStyle=h.win.getComputedStyle;h.win.getComputedStyle=node=>({...baseStyle(node),borderLeftWidth:'1px',borderRightWidth:'1px',borderTopWidth:'1px',borderBottomWidth:'1px'});
      for(const [x,y] of [[rtl?102:518,100],[rtl?102:518,240],[300,398],[rtl?102:518,398]]){
        const event=h.fire(a.dialog,'pointerdown',{clientX:x,clientY:y});assert.equal(event.defaultPrevented,false);h.fire(a.dialog,'pointerup');
        h.fire(a.dialog,'pointermove',{clientX:x,clientY:y,buttons:0});assert.equal(a.dialog.style.cursor,'');
      }
      assert.equal(h.captureCalls.length,0);
      h.fire(a.dialog,'pointerdown',{clientX:rtl?100:520,clientY:240});assert.equal(a.dialog.classList.contains('is-dialog-resizing'),true);
    }
  });
  await test('scrolled keyboard handles stay in visible client box and remain keyboard accessible', () => {
    const h=harness(),a=h.create();Object.assign(a.dialog,{clientWidth:392,clientHeight:292,scrollLeft:40,scrollTop:220});
    h.fire(a.dialog,'scroll');
    for(const handle of a.dialog.querySelectorAll('.facs-dialog-resize-handle')){
      const x=parseFloat(handle.style.left)-40,y=parseFloat(handle.style.top)-220,w=parseFloat(handle.style.width),height=parseFloat(handle.style.height),d=handle.dataset.direction;
      assert.ok(x>=0&&y>=0&&x+w<=392&&y+height<=292);
      if(d.includes('w'))assert.equal(x,0);if(d.includes('e'))assert.equal(x+w,391);
      if(d.includes('n'))assert.equal(y,0);if(d.includes('s'))assert.equal(y+height,291);
      assert.equal(handle.getAttribute('tabindex'),null);assert.ok(handle.getAttribute('aria-label'));assert.equal(handle.style.inset,'auto');
    }
    const south=a.dialog.querySelector('[data-direction="s"]');south.focus();h.fire(south,'focusin');
    assert.equal(h.doc.activeElement,south);h.fire(south,'keydown',{key:'ArrowDown'});assert.equal(a.dialog.getBoundingClientRect().height,330);
    a.dialog.scrollTop=0;h.fire(a.dialog,'scroll');assert.equal(a.dialog.querySelector('[data-direction="n"]').style.top,'0px');
  });
  await test('reserved real border resizes beside right bottom and RTL scrollbar tracks', () => {
    for(const rtl of [false,true]){
      const h=harness(),a=h.create();Object.assign(a.dialog,{offsetWidth:420,offsetHeight:320,clientWidth:392,clientHeight:292,clientLeft:rtl?22:6,clientTop:6});
      const computed=h.win.getComputedStyle;h.win.getComputedStyle=node=>({...computed(node),borderLeftWidth:'6px',borderRightWidth:'6px',borderTopWidth:'6px',borderBottomWidth:'6px'});
      for(const [x,y] of [[rtl?103:517,240],[300,397]]){
        h.fire(a.dialog,'pointermove',{clientX:x,clientY:y,buttons:0});assert.ok(a.dialog.getAttribute('data-dialog-edge'));
        const down=h.fire(a.dialog,'pointerdown',{clientX:x,clientY:y});assert.equal(down.defaultPrevented,true);h.fire(a.dialog,'pointerup');
      }
      for(const [x,y] of [[rtl?108:508,240],[300,388]]){
        h.fire(a.dialog,'pointermove',{clientX:x,clientY:y,buttons:0});assert.equal(a.dialog.getAttribute('data-dialog-edge'),null);
        const down=h.fire(a.dialog,'pointerdown',{clientX:x,clientY:y});assert.equal(down.defaultPrevented,false);h.fire(a.dialog,'pointerup');
      }
    }
  });
  await test('edge hover changes only dialog cursor and restores original value/priority', () => {
    const h=harness(),a=h.create(),input=h.doc.createElement('input');input.style.cursor='text';a.dialog.appendChild(input);
    a.dialog.style.setProperty('cursor','crosshair','important');
    for(const [direction,cursor] of [['n','ns-resize'],['ne','nesw-resize'],['e','ew-resize'],['se','nwse-resize'],['s','ns-resize'],['sw','nesw-resize'],['w','ew-resize'],['nw','nwse-resize']]){
      const event=h.fire(input,'pointermove',{...border(a.dialog,direction),buttons:0});assert.equal(event.defaultPrevented,false);
      assert.equal(a.dialog.style.cursor,cursor);assert.equal(input.style.cursor,'text');
      assert.equal(a.dialog.getAttribute('data-dialog-edge'),direction);assert.equal(a.dialog.style.getPropertyValue('--facs-dialog-edge-cursor'),cursor);
    }
    h.fire(input,'pointermove',{clientX:300,clientY:240,buttons:0});assert.equal(a.dialog.style.cursor,'crosshair');assert.equal(a.dialog.style.getPropertyPriority('cursor'),'important');
    h.fire(a.dialog,'pointermove',{...border(a.dialog,'e'),buttons:0});h.fire(a.dialog,'pointerleave');assert.equal(a.dialog.style.cursor,'crosshair');
    h.fire(a.dialog,'pointermove',{...border(a.dialog,'e'),buttons:0,pointerType:'touch'});assert.equal(a.dialog.style.cursor,'crosshair');
    h.fire(a.dialog,'pointermove',{...border(a.dialog,'e'),buttons:0,altKey:true});assert.equal(a.dialog.style.cursor,'crosshair');
    h.fire(a.dialog,'pointermove',{...border(a.dialog,'e'),buttons:0});h.fire(h.doc.body,'pointermove',{clientX:600,clientY:240,buttons:0});assert.equal(a.dialog.style.cursor,'crosshair');
  });
  await test('hover cursor and CSS state clear throughout interaction lifecycle', () => {
    for(const action of ['cancel','reset','blur','close','dispose','down','scroll','resize','keyboard']){
      const h=harness(),a=h.create();h.fire(a.dialog,'pointermove',{...border(a.dialog,'e'),buttons:0});assert.equal(a.dialog.style.cursor,'ew-resize');
      if(action==='cancel')h.fire(a.dialog,'pointercancel');
      if(action==='reset')a.api.reset();
      if(action==='blur')h.fire(h.win,'blur');
      if(action==='down')h.fire(a.dialog,'pointerdown',border(a.dialog,'e'));
      if(action==='scroll')h.fire(a.dialog,'scroll');
      if(action==='resize')h.fire(h.win,'resize');
      if(action==='keyboard')h.fire(a.dialog.querySelector('.facs-dialog-titlebar'),'keydown',{key:'ArrowRight',altKey:true});
      if(action==='close'){a.dialog.close();a.dialog._flushClose();assert.equal(h.listenerCount(h.doc),0);assert.equal(h.listenerCount(h.win),0);}
      if(action==='dispose'){a.api.dispose();assert.equal(h.listenerCount(a.dialog),0);assert.equal(h.listenerCount(h.doc),0);assert.equal(h.listenerCount(h.win),0);}
      assert.equal(a.dialog.style.cursor,'');assert.equal(a.dialog.getAttribute('data-dialog-edge'),null);assert.equal(a.dialog.style.getPropertyValue('--facs-dialog-edge-cursor'),'');
    }
  });
  await test('real border resize preserves multi-pointer cancellation and backdrop rules', () => {
    const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++});
    h.fire(a.dialog,'pointerdown',border(a.dialog,'e'));h.fire(h.doc.body,'pointermove',{pointerId:2,clientX:600,clientY:240});assert.equal(a.dialog.getBoundingClientRect().width,420);
    h.fire(h.doc.body,'pointerdown',{pointerId:2,isPrimary:false});assert.deepEqual(h.releaseCalls,[1]);
    h.fire(h.doc.body,'pointermove',{clientX:600,clientY:240});assert.equal(a.dialog.getBoundingClientRect().width,420);
    h.fire(a.dialog,'pointerup',{clientX:1,clientY:1});h.fire(h.doc.body,'pointerup',{pointerId:2,isPrimary:false});assert.equal(calls,0);
    h.fire(a.dialog,'pointerdown',border(a.dialog,'e'));h.fire(a.dialog,'pointercancel');assert.deepEqual(h.releaseCalls,[1,1]);
    h.fire(a.dialog,'pointerup',{clientX:1,clientY:1});assert.equal(calls,0);outside(h,a.dialog);assert.equal(calls,1);
  });
  await test('padding drag preserves modifiers/selectable ancestors and current header bounds', () => {
    const h=harness(),a=h.create(),row=a.dialog.querySelector('.facs-dialog-titlebar');
    for(const detail of [{shiftKey:true},{altKey:true},{ctrlKey:true},{metaKey:true},{button:2},{buttons:3},{isPrimary:false}]){
      const event=h.fire(a.dialog,'pointerdown',{clientX:300,clientY:90,...detail});assert.equal(event.defaultPrevented,false);h.fire(a.dialog,'pointerup');
    }
    a.dialog.setAttribute('data-dialog-no-drag','');h.fire(a.dialog,'pointerdown',{clientX:300,clientY:90});h.fire(a.dialog,'pointerup');assert.equal(h.captureCalls.length,0);
    a.dialog.removeAttribute('data-dialog-no-drag');row._rect={left:100,top:80,width:420,height:100};
    h.fire(a.dialog,'pointerdown',{clientX:300,clientY:179});assert.equal(h.captureCalls.length,1);
  });
  await test('drag release outside cannot falsely dismiss', () => {
    const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++});h.fire(a.header,'pointerdown');h.fire(a.dialog,'pointermove',{clientX:1100,clientY:900});h.fire(a.dialog,'pointerup',{clientX:1100,clientY:900});assert.equal(calls,0);
    outside(h,a.dialog);assert.equal(calls,1);
  });
  await test('controls and selectable title text do not start drag', () => {
    const h=harness(),a=h.create({header:'.heading'},false),header=h.doc.createElement('div');header.className='heading';a.dialog.appendChild(header);
    h.context.FacsDialogs.enhance(a.dialog,{header});a.dialog.showModal();h.flush();
    for(const tag of ['button','input','select','textarea','a','label']){const control=h.doc.createElement(tag);header.appendChild(control);h.fire(control,'pointerdown');h.fire(control,'pointerup');}
    const text=h.doc.createElement('span');text._selectable='text';header.appendChild(text);h.fire(text,'pointerdown');h.fire(text,'pointerup');
    text._selectable='auto';text.setAttribute('data-dialog-selectable','');h.fire(text,'pointerdown');h.fire(text,'pointerup');
    assert.equal(h.captureCalls.length,0);
  });
  await test('active text selection is preserved', () => {
    const h=harness(),a=h.create();h.win.getSelection=()=>({isCollapsed:false,containsNode:()=>true});h.fire(a.header,'pointerdown');assert.equal(h.captureCalls.length,0);
  });
  await test('modified/nonprimary/chorded title down does not start drag', () => {
    const h=harness(),a=h.create();for(const details of [{altKey:true},{ctrlKey:true},{metaKey:true},{shiftKey:true},{button:2},{buttons:3},{isPrimary:false}]){h.fire(a.header,'pointerdown',details);h.fire(a.header,'pointerup',details);}assert.equal(h.captureCalls.length,0);
  });
  await test('wrong pointer and extra pointer cannot move owned drag', () => {
    const h=harness(),a=h.create();h.fire(a.header,'pointerdown');h.fire(h.doc.body,'pointermove',{pointerId:2,clientX:500,clientY:500});assert.equal(a.dialog.getBoundingClientRect().left,100);
    h.fire(h.doc.body,'pointerdown',{pointerId:2,isPrimary:false});h.fire(h.doc.body,'pointermove',{clientX:500,clientY:500});assert.equal(a.dialog.getBoundingClientRect().left,100);assert.deepEqual(h.releaseCalls,[1]);
  });
  await test('pointer cancel and lost capture end gesture without close', () => {
    const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++});
    h.fire(a.header,'pointerdown');h.fire(a.dialog,'lostpointercapture');h.fire(a.dialog,'pointerup',{clientX:1,clientY:1});assert.equal(calls,0);
    h.fire(a.header,'pointerdown');h.fire(a.dialog,'pointercancel');h.fire(a.dialog,'pointermove',{clientX:500,clientY:500});assert.equal(a.dialog.getBoundingClientRect().left,100);
  });
  await test('lost buttons cancels drag', () => {const h=harness(),a=h.create();h.fire(a.header,'pointerdown');h.fire(h.doc.body,'pointermove',{buttons:0,clientX:500,clientY:500});assert.equal(a.dialog.getBoundingClientRect().left,100);assert.deepEqual(h.releaseCalls,[1]);});
  await test('move is clamped to viewport with title reachable', () => {
    const h=harness(),a=h.create();h.fire(a.header,'pointerdown');h.fire(h.doc.body,'pointermove',{clientX:-500,clientY:-500});let r=a.dialog.getBoundingClientRect();assert.equal(r.left,8);assert.equal(r.top,8);
    h.fire(h.doc.body,'pointermove',{clientX:5000,clientY:5000});r=a.dialog.getBoundingClientRect();assert.equal(r.right,992);assert.equal(r.bottom,692);
  });
  for(const direction of ['n','ne','e','se','s','sw','w','nw'])await test('real border resize '+direction+' keeps opposite edges and minimums', () => {
    const h=harness(),a=h.create({minWidth:300,minHeight:200});
    h.fire(a.dialog,'pointerdown',border(a.dialog,direction));h.fire(h.doc.body,'pointermove',{clientX:direction.includes('w')?1000:-1000,clientY:direction.includes('n')?1000:-1000});
    const r=a.dialog.getBoundingClientRect();if(/[ew]/.test(direction))assert.equal(r.width,300);if(/[ns]/.test(direction))assert.equal(r.height,200);
    if(direction.includes('w'))assert.equal(r.right,520);if(direction.includes('n'))assert.equal(r.bottom,400);
    h.fire(a.dialog,'pointerup',{clientX:1,clientY:1});assert.equal(a.dialog.open,true);
  });
  await test('resize growth never crosses viewport', () => {
    const h=harness(),a=h.create();h.fire(a.dialog,'pointerdown',border(a.dialog,'se'));h.fire(h.doc.body,'pointermove',{clientX:5000,clientY:5000});const r=a.dialog.getBoundingClientRect();assert.equal(r.right,992);assert.equal(r.bottom,692);
  });
  await test('tiny viewport overrides minimum to keep title and controls reachable', () => {
    const h=harness();h.win.visualViewport.width=180;h.win.visualViewport.height=120;const a=h.create({minWidth:600,minHeight:500}),r=a.dialog.getBoundingClientRect();assert.equal(r.left,8);assert.equal(r.top,8);assert.equal(r.width,164);assert.equal(r.height,104);
  });
  await test('viewport shrink/offset refits live dialog', () => {
    const h=harness(),a=h.create();h.win.visualViewport.width=350;h.win.visualViewport.height=250;h.win.visualViewport.offsetLeft=30;h.win.visualViewport.offsetTop=20;
    h.fire(h.win.visualViewport,'resize');const r=a.dialog.getBoundingClientRect();assert.equal(r.width,334);assert.equal(r.height,234);assert.equal(r.left,38);assert.equal(r.top,28);
  });
  await test('fitContent grows and shrinks natural content at the current width without loops', () => {
    const h=harness(),a=h.create(),layout=contentLayout(h,a.dialog,510);
    a.dialog.style.padding='24px';a.dialog.scrollTop=70;a.dialog.scrollLeft=12;
    const focus=a.dialog.querySelector('.facs-dialog-reset');focus.focus();
    assert.equal(a.api.fitContent(),true);let r=a.dialog.getBoundingClientRect();assert.equal(r.height,510);assert.equal(r.width,420);
    assert.equal(a.dialog.scrollTop,0);assert.equal(a.dialog.scrollLeft,12);assert.equal(h.doc.activeElement,focus);assert.equal(a.dialog.style.padding,'24px');
    a.dialog.scrollTop=220;h.fire(a.dialog,'scroll');layout.height=190;assert.equal(a.api.fitContent(),true);assert.equal(a.dialog.getBoundingClientRect().height,190);
    assert.equal(a.dialog.scrollTop,0);assert.equal(a.dialog.querySelector('[data-direction="s"]').style.top,'170px');
    assert.equal(a.api.fitContent(),false);assert.equal(layout.measurements.length,3);
    for(let i=0;i<5;i++)h.flush();assert.equal(layout.measurements.length,3);
    for(const handle of a.dialog.querySelectorAll('.facs-dialog-resize-handle'))assert.equal(handle.style.display,'');
    assert.equal(h.context.FacsDialogs.enhance(a.dialog),a.api);
  });
  await test('fitContent force releases dragged and explicitly resized height but retains user width', () => {
    const h=harness(),a=h.create(),layout=contentLayout(h,a.dialog,width=>width<480?590:370);
    h.fire(a.header,'pointerdown');h.fire(h.doc.body,'pointermove',{clientX:180,clientY:130});h.fire(h.doc.body,'pointerup');
    assert.equal(a.api.fitContent(),false);assert.equal(layout.measurements.length,0);
    assert.equal(a.api.fitContent({force:true}),true);assert.equal(a.dialog.getBoundingClientRect().height,590);
    const east=a.dialog.querySelector('[data-direction="e"]');h.fire(east,'keydown',{key:'ArrowRight'});
    const width=a.dialog.getBoundingClientRect().width;assert.equal(width,430);assert.equal(a.api.fitContent(),false);
    assert.equal(a.api.fitContent({force:true,minWidth:500}),true);let r=a.dialog.getBoundingClientRect();assert.equal(r.width,500);assert.equal(r.height,370);
    layout.height=250;assert.equal(a.api.fitContent(),true);r=a.dialog.getBoundingClientRect();assert.equal(r.width,500);assert.equal(r.height,250);
  });
  await test('fitContent constrains minimums viewport and position including visual offsets', () => {
    const h=harness(),a=h.create({minHeight:180}),layout=contentLayout(h,a.dialog,2400);
    h.win.visualViewport.width=350;h.win.visualViewport.height=250;h.win.visualViewport.offsetLeft=30;h.win.visualViewport.offsetTop=20;
    assert.equal(a.api.fitContent({force:true,minWidth:500}),true);let r=a.dialog.getBoundingClientRect();
    assert.equal(r.width,334);assert.equal(r.height,234);assert.equal(r.left,38);assert.equal(r.top,28);
    a.dialog.scrollTop=200;h.fire(a.dialog,'scroll');assert.equal(a.api.fitContent(),false);assert.equal(a.dialog.scrollTop,200);
    a.dialog.scrollTop=5000;h.fire(a.dialog,'scroll');assert.equal(a.api.fitContent(),false);assert.equal(a.dialog.scrollTop,2166);
    layout.height=40;assert.equal(a.api.fitContent(),true);r=a.dialog.getBoundingClientRect();assert.equal(r.height,180);assert.equal(r.width,334);assert.equal(a.dialog.scrollTop,0);
  });
  await test('fitContent skips active gestures closed and disposed dialogs and reset removes user lock', () => {
    const h=harness(),a=h.create(),layout=contentLayout(h,a.dialog,400);
    h.fire(a.header,'pointerdown');assert.equal(a.api.fitContent({force:true}),false);assert.equal(layout.measurements.length,0);
    h.fire(h.doc.body,'pointermove',{clientX:160,clientY:120});h.fire(h.doc.body,'pointerup');a.api.reset();assert.equal(a.api.fitContent(),true);
    a.dialog.close();h.flush();assert.equal(a.api.fitContent({force:true}),false);a.api.dispose();assert.equal(a.api.fitContent({force:true}),false);
  });
  await test('fitContent restores temporary styles and handle visibility when layout measurement fails', () => {
    const h=harness(),a=h.create(),layout=contentLayout(h,a.dialog,450),handle=a.dialog.querySelector('[data-direction="se"]');
    a.dialog.style.setProperty('height','320px','important');handle.style.setProperty('display','block','important');
    a.dialog._naturalHeight=()=>{throw new Error('layout failed');};assert.throws(()=>a.api.fitContent(),/layout failed/);
    assert.equal(a.dialog.style.height,'320px');assert.equal(a.dialog.style.getPropertyPriority('height'),'important');assert.equal(a.dialog.classList.contains('is-dialog-positioned'),false);
    assert.equal(handle.style.display,'block');assert.equal(handle.style.getPropertyPriority('display'),'important');
    a.dialog._naturalHeight=()=>450;assert.equal(a.api.fitContent(),true);assert.equal(a.dialog.getBoundingClientRect().height,450);assert.equal(layout.measurements.length,1);
  });
  await test('keyboard move resize reset require advertised modifiers', () => {
    const h=harness(),a=h.create(),row=a.dialog.querySelector('.facs-dialog-titlebar');let e=h.fire(row,'keydown',{key:'ArrowRight'});assert.equal(e.defaultPrevented,false);
    e=h.fire(row,'keydown',{key:'ArrowRight',altKey:true});assert.equal(e.defaultPrevented,true);assert.equal(a.dialog.getBoundingClientRect().left,110);
    h.fire(row,'keydown',{key:'ArrowDown',altKey:true,shiftKey:true});assert.equal(a.dialog.getBoundingClientRect().height,330);
    h.fire(row,'keydown',{key:'Home',altKey:true});assert.equal(a.dialog.style.left,'');assert.equal(a.dialog.getBoundingClientRect().left,100);
  });
  await test('keyboard modifier shortcuts ignore controls/composition/meta/control', () => {
    const h=harness(),a=h.create(),input=h.doc.createElement('input'),row=a.dialog.querySelector('.facs-dialog-titlebar');row.appendChild(input);
    for(const [target,detail] of [[input,{}],[row,{ctrlKey:true}],[row,{metaKey:true}],[row,{isComposing:true}]]){
      const e=h.fire(target,'keydown',{key:'ArrowRight',altKey:true,...detail});assert.equal(e.defaultPrevented,false);
    }assert.equal(a.dialog.getBoundingClientRect().left,100);
  });
  await test('handle keyboard arrows and Home are usable', () => {
    const h=harness(),a=h.create(),handle=a.dialog.querySelector('[data-direction="se"]');h.fire(handle,'keydown',{key:'ArrowRight'});assert.equal(a.dialog.getBoundingClientRect().width,430);
    h.fire(handle,'keydown',{key:'Home'});assert.equal(a.dialog.style.width,'');
  });
  await test('accessible reset button restores initial inline geometry', () => {
    const h=harness(),a=h.create({},false);a.api.dispose();a.dialog.style.width='430px';const api=h.context.FacsDialogs.enhance(a.dialog);a.dialog.showModal();h.flush();h.fire(a.dialog.querySelector('.facs-dialog-titlebar'),'keydown',{key:'ArrowRight',altKey:true,shiftKey:true});assert.equal(a.dialog.style.width,'440px');h.fire(a.dialog.querySelector('.facs-dialog-reset'),'click');assert.equal(a.dialog.style.width,'430px');api.dispose();
  });
  await test('only active top modal responds to cancel/pointer/keyboard', () => {
    const h=harness();let ac=0,bc=0;const a=h.create({onDismiss:()=>ac++}),b=h.create({onDismiss:()=>bc++});
    outside(h,a.dialog);h.nativeCancel(a.dialog);h.fire(a.dialog.querySelector('.facs-dialog-titlebar'),'keydown',{key:'ArrowRight',altKey:true});h.fire(a.header,'pointerdown');h.fire(a.header,'pointerup');assert.equal(ac,0);assert.equal(a.dialog.style.left,'');assert.equal(h.captureCalls.length,0);
    outside(h,b.dialog);assert.equal(bc,1);b.dialog.close();b.dialog._flushClose();a.header.focus();outside(h,a.dialog);assert.equal(ac,1);
  });
  await test('unowned native modal blocks enhanced lower dialog', () => {
    const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++}),other=h.doc.createElement('dialog');h.doc.body.appendChild(other);other.showModal();outside(h,a.dialog);assert.equal(calls,0);
  });
  await test('nonmodal and closed dialog ignore interaction', () => {
    const h=harness();let calls=0;const a=h.create({onDismiss:()=>calls++},false);a.dialog.show();h.flush();outside(h,a.dialog);assert.equal(calls,0);a.dialog.close();h.flush();h.nativeCancel(a.dialog);assert.equal(calls,0);
  });
  await test('close releases global listeners capture and stale outside press', () => {
    const h=harness(),a=h.create();h.fire(a.header,'pointerdown');assert.ok(h.listenerCount(h.doc)>0);a.dialog.close();a.dialog._flushClose();assert.equal(h.listenerCount(h.doc),0);assert.equal(h.listenerCount(h.win),0);assert.deepEqual(h.releaseCalls,[1]);
    a.dialog.showModal();h.flush();h.fire(a.dialog,'pointerup',{clientX:1,clientY:1});assert.equal(a.dialog.open,true);
  });
  await test('queued old close cannot clean up reopened dialog', () => {
    const h=harness(),a=h.create();a.dialog.close();h.flush();a.dialog.showModal();h.flush();a.dialog._flushClose();h.fire(a.header,'pointerdown');assert.equal(h.captureCalls.length,1);
  });
  await test('removed dialog observer disposes every listener/control', () => {
    const h=harness(),a=h.create();h.fire(a.header,'pointerdown');a.dialog.remove();h.flush();assert.equal(h.listenerCount(h.doc),0);assert.equal(h.listenerCount(a.dialog),0);assert.equal(a.dialog.querySelectorAll('button').length,0);assert.equal(a.header.hasAttribute('tabindex'),false);assert.equal(h.observers.filter(o=>o.alive).length,0);
  });
  await test('dispose restores attributes/styles and is idempotent', () => {
    const h=harness(),a=h.create({},false);a.api.dispose();a.header.setAttribute('title','owner');a.header.setAttribute('tabindex','-1');a.dialog.setAttribute('closedby','closerequest');
    const api=h.context.FacsDialogs.enhance(a.dialog);api.dispose();api.dispose();assert.equal(a.header.getAttribute('title'),'owner');assert.equal(a.header.getAttribute('tabindex'),'-1');assert.equal(a.dialog.getAttribute('closedby'),'closerequest');assert.equal(h.listenerCount(h.doc),0);
  });
  await test('headerless dialogs keep one action row and no synthesized heading', () => {
    const h=harness(),dialog=h.doc.createElement('dialog'),body=h.doc.createElement('p');body.textContent='Owner body';dialog.appendChild(body);h.doc.body.appendChild(dialog);
    const api=h.context.FacsDialogs.enhance(dialog);dialog.showModal();h.flush();const row=dialog.querySelector('.facs-dialog-titlebar');
    for(let i=0;i<4;i++){h.flush();assert.equal(h.context.FacsDialogs.enhance(dialog),api);}
    assert.equal(dialog.querySelectorAll('h1,h2,input').length,0);assert.equal(dialog.querySelectorAll('.facs-dialog-reset').length,1);
    assert.equal(dialog.querySelectorAll('.facs-dialog-titlebar').length,1);assert.equal(dialog.children[0],row);
    api.dispose();assert.deepEqual(dialog.children,[body]);
  });
  await test('in-place header replacement rebuilds actions without reviving old close', () => {
    const h=harness(),dialog=h.doc.createElement('dialog'),row=h.doc.createElement('div'),oldTitle=h.doc.createElement('h2'),oldClose=h.doc.createElement('button');
    row.className='dialog-heading';row.append(oldTitle,oldClose);dialog.appendChild(row);h.doc.body.appendChild(dialog);
    const api=h.context.FacsDialogs.enhance(dialog),oldReset=row.querySelector('.facs-dialog-reset'),title=h.doc.createElement('h2'),close=h.doc.createElement('button');
    title.textContent='Current';close.textContent='Close current';row.replaceChildren(title,close);h.flush();
    assert.equal(row.querySelectorAll('.facs-dialog-actions').length,1);assert.equal(row.querySelectorAll('.facs-dialog-reset').length,1);
    assert.equal(row.querySelector('.facs-dialog-reset'),oldReset);assert.equal(dialog.contains(oldClose),false);assert.equal(dialog.querySelectorAll('h2').length,1);
    api.dispose();assert.deepEqual(row.children,[title,close]);assert.equal(title.textContent,'Current');
  });
  await test('stylesheet minimums survive repeated resize frames', () => {
    const h=harness(),a=h.create({},false);a.dialog.style.minWidth='380px';a.dialog.style.minHeight='250px';a.dialog.showModal();h.flush();
    h.fire(a.dialog,'pointerdown',border(a.dialog,'se'));h.fire(h.doc.body,'pointermove',{clientX:-1000,clientY:-1000});h.fire(h.doc.body,'pointermove',{clientX:-2000,clientY:-2000});
    const r=a.dialog.getBoundingClientRect();assert.equal(r.width,380);assert.equal(r.height,250);
  });
  await test('closed reused dialog accepts replaced markup without losing handles', () => {
    const h=harness(),a=h.create();a.dialog.close();h.flush();a.dialog.replaceChildren(h.doc.createElement('h2'));h.context.FacsDialogs.enhance(a.dialog);a.dialog.showModal();h.flush();assert.equal(a.dialog.querySelectorAll('.facs-dialog-resize-handle').length,8);assert.equal(a.dialog.querySelectorAll('.facs-dialog-reset').length,1);
  });
  await test('replacement header gets one reset and helper is reusable', () => {
    const h=harness(),a=h.create(),newHeader=h.doc.createElement('h2');a.header.remove();a.dialog.appendChild(newHeader);h.context.FacsDialogs.enhance(a.dialog,{header:newHeader});assert.equal(a.header.hasAttribute('tabindex'),false);assert.equal(newHeader.hasAttribute('tabindex'),false);assert.equal(newHeader.parentNode.getAttribute('tabindex'),'0');assert.equal(a.dialog.querySelectorAll('.facs-dialog-reset').length,1);
  });
}
function importer(h, request) {
  for(const name of ['quadrant.js','engine.js','workspace.js','fcs-import.js'])vm.runInContext(fs.readFileSync(path.join(assetDir,name),'utf8'),h.context,{filename:name});
  const plan={schema_version:1,gates:[],compensation:'none',transforms:{},statistics:[],plots:[]};
  const sample={id:'base',name:'base.fcs',event_count:1,total_count:1,channels:[{pnn:'X',pns:'',range:100}],source:{sha256:'b'.repeat(64)}};
  const meta={samples:[sample]},state={plan,ui:{sampleId:'base'}};h.context.FacsWorkspace.init(state,meta);h.context.FacsWorkspace.bind(state,meta);
  let commits=0,requests=0;
  const parser={DEFAULT_MAX_BYTES:1024*1024,parseAsync:async(_buffer,opts)=>({sample:{name:opts.name,event_count:1,total_count:1,channels:[{pnn:'X',pns:'',range:100}],source:{sha256:opts.sha256},representation:{version:1,scope:'all',event_count:1,total_count:1,channels:['X']}},columns:[new Float64Array([12.25])]})};
  const controller=h.context.FacsFcsImport.createController({document:h.doc,parser,getState:()=>state,getMeta:()=>meta,
    request:async(action,payload)=>{requests++;return request?request(action,payload):{registered:true,sample_ids:payload.samples.map(s=>s.id)};},
    snapshot:()=>structuredClone(state),commit:()=>commits++});
  const file={name:'incoming.fcs',size:64,arrayBuffer:async()=>new Uint8Array(64).buffer};
  return {controller,file,state,meta,get commits(){return commits;},get requests(){return requests;}};
}
async function waitFor(predicate) {
  // SHA256 and CompressionStream complete on native I/O turns. A fixed number
  // of setImmediate turns can expire before either finishes under suite load.
  const deadline=Date.now()+5000;
  for(let attempts=0;attempts<500&&Date.now()<deadline;attempts++){
    const value=predicate();if(value)return value;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  throw new Error('fixture condition not reached within 5 seconds');
}
async function importTests() {
  await test('staging opens no progress dialog and the rail strip stays hidden', async () => {
    const h=harness(),i=importer(h),read=deferred();i.file.arrayBuffer=()=>read.promise;
    const pending=i.controller.importFiles([i.file]);const rejection=assert.rejects(pending,/cancelled|stale/);h.flush();
    // 1.31.69: progress moved into the sample rail and appears only once the
    // channel/name dialog is confirmed, so nothing is shown while the first file
    // is read — not even a dialog.
    assert.equal(h.doc.getElementById('fcs-import-progress'),null,'staging must not open a progress dialog');
    const rail=h.doc.getElementById('import-progress');
    if(rail)assert.equal(rail.hidden,true,'the rail strip stays hidden during staging');
    // The preview dialog (once the file is parsed) still gets the helper chrome.
    read.resolve(new Uint8Array(64).buffer);
    const dialog=await waitFor(()=>h.doc.getElementById('fcs-import-dialog'));h.flush();
    assert.equal(dialog.open,true);assert.equal(dialog.querySelectorAll('.facs-dialog-reset').length,1);
    h.fire(h.doc.getElementById('fcs-import-cancel'),'click');
    await rejection;assert.equal(i.requests,0);assert.equal(i.commits,0);assert.equal(i.meta.samples.length,1);i.controller.destroy();assert.equal(h.listenerCount(h.doc),0);
  });
  await test('confirmation backdrop cancels rejection and never registers sources', async () => {
    const h=harness(),i=importer(h),pending=i.controller.importFiles([i.file]);const rejection=assert.rejects(pending,/cancelled/);
    const dialog=await waitFor(()=>h.doc.getElementById('fcs-import-dialog'));h.flush();outside(h,dialog);await rejection;
    assert.equal(i.controller.busy,false);assert.equal(i.requests,0);assert.equal(i.commits,0);assert.equal(i.meta.samples.length,1);i.controller.destroy();assert.equal(h.listenerCount(h.doc),0);
  });
  await test('native confirmation cancel invokes owner once', async () => {
    const h=harness(true),i=importer(h),pending=i.controller.importFiles([i.file]);const rejection=assert.rejects(pending,/cancelled/);
    const dialog=await waitFor(()=>h.doc.getElementById('fcs-import-dialog'));h.flush();h.nativeCancel(dialog);await rejection;assert.equal(dialog.isConnected,false);assert.equal(i.requests,0);i.controller.destroy();
  });
  await test('import accept preserves complete worker acknowledgement and commits once', async () => {
    const h=harness(),ack=deferred();let payload;const i=importer(h,(_a,p)=>{payload=p;return ack.promise;});const pending=i.controller.importFiles([i.file]);
    await waitFor(()=>h.doc.getElementById('fcs-import-dialog'));h.flush();h.fire(h.doc.getElementById('fcs-import-confirm'),'click');await waitFor(()=>payload);assert.equal(i.commits,0);assert.equal(i.meta.samples.length,1);
    ack.resolve({registered:true,sample_ids:payload.samples.map(s=>s.id)});const result=await pending;assert.equal(result.imported,1);assert.equal(i.commits,1);assert.equal(i.meta.samples.length,2);assert.equal(h.doc.getElementById('fcs-import-dialog'),null);i.controller.destroy();
  });
  await test('cancel after accept rejects late worker ACK without partial metadata', async () => {
    const h=harness(),ack=deferred();let payload;const i=importer(h,(_a,p)=>{payload=p;return ack.promise;});const pending=i.controller.importFiles([i.file]);const rejection=assert.rejects(pending,/cancelled|stale/);
    await waitFor(()=>h.doc.getElementById('fcs-import-dialog'));h.flush();h.fire(h.doc.getElementById('fcs-import-confirm'),'click');await waitFor(()=>payload);i.controller.cancel();
    ack.resolve({registered:true,sample_ids:payload.samples.map(s=>s.id)});await rejection;assert.equal(i.commits,0);assert.equal(i.meta.samples.length,1);assert.equal(Object.keys(i.controller.getBlocks()).length,0);i.controller.destroy();
  });
  await test('cancelling an older import leaves the newer one alone', async () => {
    const h=harness(),i=importer(h),oldRead=deferred(),newRead=deferred();
    const first=i.controller.importFiles([{...i.file,arrayBuffer:()=>oldRead.promise}]);const rejectedFirst=assert.rejects(first,/cancelled|stale/);h.flush();i.controller.cancel();
    const second=i.controller.importFiles([{...i.file,arrayBuffer:()=>newRead.promise}]);const rejectedSecond=assert.rejects(second,/cancelled|stale/);h.flush();
    oldRead.resolve(new Uint8Array(64).buffer);await rejectedFirst;assert.equal(i.controller.busy,true,'the newer import keeps running');
    newRead.resolve(new Uint8Array(64).buffer);
    const dialog=await waitFor(()=>h.doc.getElementById('fcs-import-dialog'));h.flush();assert.equal(dialog.open,true);
    h.fire(h.doc.getElementById('fcs-import-cancel'),'click');await rejectedSecond;i.controller.destroy();
  });
  await test('stale confirmation and incomplete ACK cannot commit', async () => {
    for(const stale of [true,false]){
      const h=harness(),i=importer(h,async()=>({registered:true,sample_ids:[]})),pending=i.controller.importFiles([i.file]);const rejection=assert.rejects(pending,stale?/cancelled|stale/:/acknowledge/);
      await waitFor(()=>h.doc.getElementById('fcs-import-dialog'));h.flush();if(stale)i.state.ui.parent='changed';h.fire(h.doc.getElementById('fcs-import-confirm'),'click');await rejection;assert.equal(i.commits,0);assert.equal(i.meta.samples.length,1);assert.equal(i.controller.busy,false);i.controller.destroy();
    }
  });
}
(async()=>{await sharedTests();await importTests();console.log('HTML dialog fixtures: '+passed+'/'+total+' passed');})().catch(error=>{console.error(error);process.exitCode=1;});
