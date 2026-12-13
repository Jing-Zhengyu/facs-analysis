/* Pure presentation of completed merge-analysis v2 snapshots. No event engine,
 * DOM, state writes, network, resampling, binning or statistical calculations.
 * Browser: FacsMergeFigure; CommonJS: require('./merge-figure.js'). Load after
 * plot.js, engine.js and workbench-core.js, before merge-analysis.js.
 *
 * geometry(snapshot, width=960, height=width, settings={}) -> mapping
 * render(ctx, width, height, snapshot, settings={}) -> the same mapping
 * svg(snapshot, width=1200, height?, settings={}) -> standalone SVG string
 * exportSize(snapshot, {width=1200,includeProportionPanel=true,...}={}) -> {width,height}
 * csv(snapshot) -> RFC4180 CSV, all rows (including hidden) x saved local gates
 * gateVertices(gate,snapshot), ellipseVertices(gate) -> native-coordinate outlines
 *
 * Shared settings: includeProportionPanel (default true), selectedGateId (null),
 * selectedGateEmphasis (SVG default false; canvas defaults true), optional title.
 * render/geometry must receive the same settings for interactive hit testing.
 * map.rect/toPixel/fromPixel retain the merge controller's original signature.
 * xRange/yRange and points are ALREADY transformed: transforms label ticks only.
 * The right panel contains visible samples, input N, and only the selected gate's
 * saved n/%; without a selected gate it shows input N only. Notes stay in metadata.
 * Figure-only exports are width x width; a panel reserves space at the right and
 * grows the height for long names/many rows without stretching the square core.
 * Text width uses a deterministic conservative font metric shared by both paths;
 * SVG textLength prevents platform font substitutions from overflowing its boxes.
 * CSV null is literal "null"; numeric percent is never rounded or recomputed.
 * Spreadsheet-unsafe text gets a leading apostrophe. raw_ids is a JSON object
 * preserving the exact original IDs, including any protected text-cell prefixes.
 */
(function (root) {
  'use strict';
  const FONT='Arial, "Microsoft YaHei", sans-serif';
  const INK='#25313c', MUTED='#4b5964', BORDER='#667580';
  // Fallbacks only: every valid saved row color, including older defaults, wins.
  const COLORS=Object.freeze(['#0072b2','#d55e00','#009e73','#cc79a7','#e69f00','#56b4e9','#000000','#f0e442']);
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  const dependency=(globalName,file)=>root[globalName]||(typeof require==='function'?require(file):null);
  function plot() {
    const api=dependency('FacsPlot','./plot.js');
    if(!api?.layout||!api?.ticks)throw new Error('Merge figure requires FacsPlot.layout/ticks');
    return api;
  }
  function quadrant() {
    const api=dependency('FacsQuadrant','./quadrant.js');
    if(!api?.polygon||!api?.segments)throw new Error('Merge figure requires FacsQuadrant.polygon/segments');
    return api;
  }
  function scopeKey(value) {
    return Array.isArray(value)?'['+value.map(scopeKey).join(',')+']':value&&typeof value==='object'
      ?'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+scopeKey(value[key])).join(',')+'}':JSON.stringify(value);
  }
  function quadrantGroups(snapshot) {
    const groups=new Map();
    for(const gate of snapshot.gates){
      if(gate.type!=='quadrant')continue;
      const group=gate.ui_group,linked=group?.type==='quadrant'&&group.version===1&&typeof group.id==='string';
      const key=linked?scopeKey([group.id,gate.axes??null,...['xTop','xBottom','yLeft','yRight'].map(k=>gate.quadrant[k])]):JSON.stringify(['gate',gate.id]);
      if(groups.has(key))groups.get(key).gates.push(gate);
      else groups.set(key,{id:linked?group.id:gate.id,gates:[gate],...quadrant().segments(gate.quadrant,snapshot.xRange,snapshot.yRange)});
    }
    return [...groups.values()];
  }
  function ellipseVertices(gate) {
    const api=dependency('FacsWorkbenchCore','./workbench-core.js');
    if(!api?.ellipseParts)throw new Error('Merge figure requires FacsWorkbenchCore.ellipseParts');
    const {rx,ry,theta}=api.ellipseParts(gate.covariance,gate.distance_square??1),c=Math.cos(theta),s=Math.sin(theta);
    return Array.from({length:97},(_,i)=>{
      const t=i/96*Math.PI*2,x=rx*Math.cos(t),y=ry*Math.sin(t);
      return [gate.center[0]+x*c-y*s,gate.center[1]+x*s+y*c];
    });
  }
  function gateVertices(gate,snapshot) {
    if(gate.type==='polygon'||gate.type==='freehand')return gate.vertices.map(p=>p.slice());
    if(gate.type==='ellipse')return ellipseVertices(gate);
    if(gate.type==='quadrant')return quadrant().polygon(gate.quadrant,snapshot.xRange,snapshot.yRange);
    if(gate.type!=='range'&&gate.type!=='rectangle')throw new Error('Unsupported saved merge gate: '+gate.type);
    const x=gate.bounds[0].map((v,i)=>v??snapshot.xRange[i]);
    const y=gate.bounds[1]?.map((v,i)=>v??snapshot.yRange[i])||snapshot.yRange;
    return [[x[0],y[0]],[x[1],y[0]],[x[1],y[1]],[x[0],y[1]]];
  }
  function color(value,fallback) {
    return typeof value==='string'&&/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)?value:fallback;
  }
  function dimension(value,fallback) {
    if(value==null)return fallback;
    if(typeof value!=='number'||!Number.isFinite(value)||value<=0)throw new RangeError('Merge figure dimensions must be positive finite numbers');
    return value;
  }
  function validate(snapshot) {
    if(!snapshot||!Array.isArray(snapshot.rows)||!Array.isArray(snapshot.gates))throw new TypeError('A completed merge snapshot is required');
    for(const r of [snapshot.xRange,snapshot.yRange])if(!Array.isArray(r)||r.length!==2||!r.every(Number.isFinite)||!(r[0]<r[1])||!Number.isFinite(r[1]-r[0]))throw new RangeError('Saved merge ranges must be finite and ascending');
  }
  const xml=value=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
    .replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  // Integer counts print exactly (as in the on-page table); fractions keep 5 significant digits.
  const displayNumber=value=>value==null?'—':typeof value==='number'&&Number.isFinite(value)?(Number.isInteger(value)?String(value):String(Number(value.toPrecision(5)))):String(value);
  const percentText=value=>value==null?'—':displayNumber(value)+'%';
  function measure(value,size) {
    let units=0;
    for(const ch of Array.from(String(value??''))){
      if(/[\u0300-\u036f\ufe00-\ufe0f\u200d]/u.test(ch))continue;
      units+=/[\u2e80-\uffef]/u.test(ch)||ch.codePointAt(0)>0xffff?1.04:/[MW@#%&]/.test(ch)?.94:/[ilI1.,:;'!|\s]/.test(ch)?.34:.66;
    }
    return units*size;
  }
  function wrap(value,width,size) {
    const text=String(value??''),lines=[];
    for(const paragraph of text.split(/\r\n?|\n/)){
      let line='';
      for(const ch of Array.from(paragraph)){
        if(line&&measure(line+ch,size)>width){
          const candidate=line+ch,boundary=Array.from(candidate.matchAll(/\s+/g)).at(-1);
          if(boundary&&boundary.index>0){lines.push(candidate.slice(0,boundary.index).trimEnd());line=candidate.slice(boundary.index+boundary[0].length).trimStart();}
          else {lines.push(line.trimEnd());line=ch.trimStart();}
        }else line+=ch;
      }
      lines.push(line.trimEnd());
    }
    return lines.length?lines:[''];
  }
  function fit(value,width,size) {
    const fullText=String(value??''),max=Math.max(0,width);
    let actual=Math.min(size,Math.max(8,size*max/(measure(fullText,size)||1))),text=fullText;
    if(measure(text,actual)>max){
      const chars=Array.from(text);
      while(chars.length&&measure(chars.join('')+'…',actual)>max)chars.pop();
      text=chars.length?chars.join('')+'…':'';
    }
    return {text,fullText,fontSize:actual,width:measure(text,actual),availableWidth:max};
  }
  function settingsOf(settings={}) {
    return {includeProportionPanel:settings.includeProportionPanel!==false,selectedGateId:settings.selectedGateId??null,
      selectedGateEmphasis:settings.selectedGateEmphasis,title:settings.title==null?'':String(settings.title),
      dark:!!settings.dark,gatePalette:settings.gatePalette};
  }
  // Merge figures retain their white plotting surface in either application theme.
  function gateStyle(settings) {return settings.gatePalette==null?null:plot().gateStyle?.(false,settings.gatePalette);}
  function selectedGate(snapshot,settings) {return snapshot.gates.find(g=>g.id===settings.selectedGateId)||null;}
  function panelWidth(width) {return Math.min(width*.48,Math.max(Math.min(170,width*.4),width*.32));}
  function panelLayout(snapshot,width,scale,settings) {
    const padding=14*scale,swatch=12*scale,gap=9*scale,size=13*scale,line=17*scale;
    const available=Math.max(size*2,width-2*padding-swatch-gap),gate=selectedGate(snapshot,settings);
    const header=wrap(gate?'Samples · '+(gate.name||gate.id):'Samples',width-2*padding,size);
    let y=padding+header.length*line+12*scale;
    const items=[];
    snapshot.rows.forEach((row,index)=>{
      if(row.visible===false)return;
      const names=wrap(row.label??row.entryId??row.rowId,available,size),stat=gate?(row.gates||[]).find(g=>g.id===gate.id):null;
      const summary='N = '+displayNumber(row.inputCount)+(gate?'   n = '+displayNumber(stat?.count)+'   '+percentText(stat?.percent):'');
      const stats=wrap(summary,available,12*scale),height=names.length*line+stats.length*line+12*scale;
      items.push({rowId:row.rowId,entryId:row.entryId,color:color(row.color,COLORS[index%COLORS.length]),
        label:String(row.label??row.entryId??row.rowId??''),lines:names,stats,inputCount:row.inputCount,
        count:stat?.count??null,percent:stat?.percent??null,denominator:stat?.inputCount??null,
        left:padding+swatch+gap,top:y,width:available,height,swatch:{left:padding,top:y+2*scale,width:swatch,height:swatch}});
      y+=height+2*scale;
    });
    return {width,height:y+padding,header,items,padding,line,fontSize:size,statsFontSize:12*scale};
  }
  function exportSize(snapshot,settings={}) {
    validate(snapshot);
    const options=settingsOf(settings),width=dimension(settings.width,1200);
    if(!options.includeProportionPanel)return {width,height:width};
    const pw=panelWidth(width),plotWidth=width-pw,scale=clamp(plotWidth/720,1,1.65);
    const p=panelLayout(snapshot,pw,scale,options),height=Math.max(plotWidth,p.height+32*scale);
    return {width,height:Math.ceil(height)};
  }
  function axisTransform(spec) {
    if(!spec)return null;
    const api=dependency('FacsCore','./engine.js');
    if(!api?.makeTransform)throw new Error('Merge figure requires FacsCore.makeTransform for saved axis labels');
    // The transform is used ONLY by FacsPlot.ticks; positions/events stay saved.
    return {...api.makeTransform(spec),spec};
  }
  function errorLines(snapshot,width,size) {
    const errors=snapshot.errors||[];
    if(!errors.length)return [];
    const first=errors[0],message=typeof first==='string'?first:first.error||first.message||'Invalid input';
    const text='Invalid analysis: '+String(message).replace(/\s+/g,' ')+(errors.length>1?' (+'+(errors.length-1)+')':'');
    return wrap(text,width,size).slice(0,2).map((v,i)=>i===1&&measure(text,size)>width*2?fit(v+'…',width,size).text:v);
  }
  function geometry(snapshot,width=960,height,settings={}) {
    validate(snapshot);
    width=dimension(width,960);height=dimension(height,width);
    const options=settingsOf(settings),pw=options.includeProportionPanel?panelWidth(width):0,plotWidth=width-pw;
    const scale=clamp(Math.min(plotWidth,height)/720,1,1.65),tickSize=12*scale,axisSize=14*scale;
    const panel=options.includeProportionPanel?panelLayout(snapshot,pw,scale,options):null;
    const base=plot().layout(plotWidth,height,{compact:plotWidth<380});
    // Reuse the normal square layout, reserving extra left room for actual tick
    // text and the rotated full axis title without changing any numeric range.
    const xTransform=axisTransform(snapshot.transforms?.x),yTransform=snapshot.mode==='histogram'?null:axisTransform(snapshot.transforms?.y);
    const count=clamp(Math.floor(base.width/(72*scale))+1,2,7);
    const tx=plot().ticks(snapshot.xRange,xTransform,count),ty=plot().ticks(snapshot.yRange,yTransform,count);
    const widestY=Math.max(0,...ty.map(t=>measure(t.label,tickSize))),sx=Math.min(1,plotWidth/180),sy=Math.min(1,height/180);
    const leftPad=Math.max((plotWidth<380?44:70)*sx,axisSize+widestY+19*scale),rightPad=Math.max(15*scale,(plotWidth<380?14:24)*sx);
    const topPad=Math.max(18*scale,(plotWidth<380?26:32)*sy)+(options.title?axisSize+8*scale:0);
    const bottomPad=Math.max((plotWidth<380?40:62)*sy,tickSize+axisSize+24*scale);
    const errors=errorLines(snapshot,Math.max(1,plotWidth-leftPad-rightPad),11*scale),errorBand=errors.length*15*scale;
    const side=Math.max(1,Math.min(base.width,plotWidth-leftPad-rightPad,height-topPad-bottomPad-errorBand));
    const left=leftPad+Math.max(0,plotWidth-leftPad-rightPad-side)/2;
    // A very tall right legend never vertically stretches or recenters the plot.
    const cellHeight=Math.min(height,plotWidth),top=topPad+errorBand+Math.max(0,cellHeight-topPad-bottomPad-errorBand-side)/2;
    const rect={left,top,width:side,height:side,right:left+side,bottom:top+side};
    const [a,b]=snapshot.xRange,[c,d]=snapshot.yRange;
    const x=v=>rect.left+(v-a)/(b-a)*side,y=v=>rect.bottom-(v-c)/(d-c)*side;
    const ix=p=>a+(p-rect.left)/side*(b-a),iy=p=>c+(rect.bottom-p)/side*(d-c);
    const map={rect,toPixel:p=>[x(p[0]),y(p[1])],fromPixel:p=>[ix(p[0]),iy(p[1])],
      L:left,T:top,W:side,H:side,x,y,ix,iy,width,height,plotWidth,scale,settings:options,
      ticks:{x:[],y:[]},axisLabels:{},gateLabels:[],legend:null,errors};
    let previousRight=-Infinity;
    for(const t of tx){
      const w=measure(t.label,tickSize),px=clamp(x(t.position),w/2+3,Math.max(w/2+3,plotWidth-w/2-3));
      if(px-w/2<previousRight+6*scale)continue;
      map.ticks.x.push({...t,x:px,y:rect.bottom+tickSize+9*scale,width:w,fontSize:tickSize});previousRight=px+w/2;
    }
    let previousY=Infinity;
    for(const t of ty){
      const py=y(t.position);if(previousY-py<tickSize+5*scale)continue;
      map.ticks.y.push({...t,x:rect.left-9*scale,y:py+tickSize*.34,width:measure(t.label,tickSize),fontSize:tickSize});previousY=py;
    }
    const xLabel=fit(snapshot.xLabel??snapshot.x,Math.max(1,plotWidth-16*scale),axisSize);
    map.axisLabels.x={...xLabel,x:clamp((rect.left+rect.right)/2,xLabel.width/2+4,Math.max(xLabel.width/2+4,plotWidth-xLabel.width/2-4)),y:Math.min(height-8*scale,rect.bottom+tickSize+axisSize+23*scale),rotate:0};
    const yLabel=fit(snapshot.yLabel??(snapshot.mode==='histogram'?(snapshot.histMode==='density'?'Density (1 / display unit)':'Count'):snapshot.y),Math.max(1,Math.min(height-20*scale,side+topPad)),axisSize);
    map.axisLabels.y={...yLabel,x:axisSize*.65+3*scale,y:(rect.top+rect.bottom)/2,rotate:-90};
    if(panel){
      panel.left=plotWidth;panel.top=16*scale;
      panel.items=panel.items.map(item=>({...item,left:item.left+panel.left,top:item.top+panel.top,
        swatch:{...item.swatch,left:item.swatch.left+panel.left,top:item.swatch.top+panel.top}}));
      map.legend=panel;
    }
    map.gateLabels=placeGateLabels(snapshot,map);
    map.quadrantGroups=quadrantGroups(snapshot);
    map.quadrantControls=[];
    const selected=map.quadrantGroups.find(group=>group.gates.some(g=>g.id===options.selectedGateId));
    if(selected){
      const add=(arm,value)=>{const pixel=map.toPixel(value);if(pixel.every(Number.isFinite)&&pixel[0]>=rect.left&&pixel[0]<=rect.right&&pixel[1]>=rect.top&&pixel[1]<=rect.bottom)map.quadrantControls.push({gateId:options.selectedGateId,groupId:selected.id,arm,value:value.slice(),pixel});};
      for(const arm of selected.arms||[])add(arm.id,arm.a.map((v,i)=>v/2+arm.b[i]/2));
      if(selected.center)add('all',selected.center);
    }
    return map;
  }
  function overlaps(a,b,gap=2) {return a.left<b.left+b.width+gap&&a.left+a.width+gap>b.left&&a.top<b.top+b.height+gap&&a.top+a.height+gap>b.top;}
  function placeGateLabels(snapshot,map) {
    const r=map.rect,labels=[],scale=map.scale,pad=4*scale,maxWidth=Math.min(r.width-2*pad,140*scale),style=gateStyle(map.settings);
    for(const gate of snapshot.gates){
      const vertices=gateVertices(gate,snapshot).map(map.toPixel).filter(p=>p.every(Number.isFinite));
      if(!vertices.length)continue;
      const loX=Math.min(...vertices.map(p=>p[0])),hiX=Math.max(...vertices.map(p=>p[0])),loY=Math.min(...vertices.map(p=>p[1])),hiY=Math.max(...vertices.map(p=>p[1]));
      if(hiX<r.left||loX>r.right||hiY<r.top||loY>r.bottom)continue;
      const fullText=String(gate.name||gate.id),fitted=fit(fullText,Math.max(1,maxWidth-2*pad),12*scale);
      const width=fitted.width+2*pad,height=fitted.fontSize+2*pad;
      if(width>r.width||height>r.height)continue;
      const anchor=[clamp(loX,r.left+pad,r.right-pad),clamp(loY,r.top+pad,r.bottom-pad)];
      const candidates=[[anchor[0]+pad,anchor[1]+pad],[anchor[0]+pad,anchor[1]-height-pad],
        [Math.min(hiX,r.right)-width-pad,Math.max(loY,r.top)+pad],[Math.max(loX,r.left)+pad,Math.min(hiY,r.bottom)-height-pad]];
      // A bounded grid is the fallback for adjacent/identical gates. Every label
      // retains its anchor via a leader line; insufficient room omits the label.
      for(let row=0;row<Math.floor(r.height/(height+pad));row++)for(let col=0;col<Math.floor(r.width/(width+pad));col++){
        if(candidates.length>=2048)break;
        candidates.push([r.left+pad+col*(width+pad),r.top+pad+row*(height+pad)]);
      }
      let chosen=null;
      for(const [cx,cy]of candidates){
        const box={left:clamp(cx,r.left+pad,r.right-width-pad),top:clamp(cy,r.top+pad,r.bottom-height-pad),width,height};
        if(!labels.some(l=>overlaps(box,l,pad))){chosen=box;break;}
      }
      if(chosen)labels.push({...chosen,id:gate.id,text:fitted.text,fullText,fontSize:fitted.fontSize,
        color:style?.label || color(gate.color,'#4f5260'),anchor,x:chosen.left+pad,y:chosen.top+pad+fitted.fontSize*.82,
        leader:Math.hypot(chosen.left-anchor[0],chosen.top-anchor[1])>18*scale});
    }
    return labels;
  }
  function histogramPath(snapshot,row,map) {
    if(!Array.isArray(row.heights)||!Array.isArray(snapshot.edges)||snapshot.edges.length!==row.heights.length+1)return [];
    const points=[map.toPixel([snapshot.edges[0],0])];
    for(let i=0;i<row.heights.length;i++){
      if(!Number.isFinite(row.heights[i])||!Number.isFinite(snapshot.edges[i])||!Number.isFinite(snapshot.edges[i+1]))throw new Error('Saved histogram contains nonfinite geometry');
      points.push(map.toPixel([snapshot.edges[i],row.heights[i]]),map.toPixel([snapshot.edges[i+1],row.heights[i]]));
    }
    points.push(map.toPixel([snapshot.edges.at(-1),0]));return points;
  }
  function scene(painter,snapshot,map,emphasize,controls=false) {
    const r=map.rect,scale=map.scale,options=map.settings,gateInk=gateStyle(options);
    painter.background(map.width,map.height);
    if(options.title)painter.text(fit(options.title,map.plotWidth-20*scale,15*scale).text,r.left,17*scale,{size:15*scale,color:INK});
    map.errors.forEach((line,i)=>painter.text(line,r.left,25*scale+i*15*scale,{size:11*scale,color:'#a32626'}));
    painter.clip(r);
    snapshot.rows.forEach((row,index)=>{
      if(row.visible===false)return;
      const ink=color(row.color,COLORS[index%COLORS.length]);
      if(snapshot.mode==='histogram'){
        const points=histogramPath(snapshot,row,map);if(points.length)painter.path(points,{color:ink,width:1.8*scale,kind:'histogram',id:row.rowId});
      }else{
        const points=[];
        for(const point of row.points||[]){
          const [x,y]=point;
          if(!Number.isFinite(x)||!Number.isFinite(y)||x<snapshot.xRange[0]||x>snapshot.xRange[1]||y<snapshot.yRange[0]||y>snapshot.yRange[1])continue;
          points.push(map.toPixel(point));
        }
        painter.dots(points,{color:ink,radius:1.6*scale,alpha:.58,id:row.rowId});
      }
    });
    for(const gate of snapshot.gates)if(gate.type!=='quadrant')painter.path(gateVertices(gate,snapshot).map(map.toPixel),{
      color:gateInk?.stroke || color(gate.color,'#4f5260'),width:(emphasize&&gate.id===options.selectedGateId?2.6:1.5)*scale,
      dash:gate.exclude?[6*scale,4*scale]:[],close:true,kind:'gate',id:gate.id});
    for(const group of map.quadrantGroups){
      const selected=group.gates.find(g=>g.id===options.selectedGateId),gate=selected||group.gates[0];
      const style={color:gateInk?.stroke || color(gate.color,'#4f5260'),width:(emphasize&&selected?2.6:1.5)*scale,dash:[],close:false,kind:'quadrant-arm'};
      for(const arm of group.arms||[])painter.path([arm.a,arm.b].map(map.toPixel),{...style,id:group.id+':'+arm.id});
      if(group.connector)painter.path([group.connector.a,group.connector.b].map(map.toPixel),{...style,kind:'quadrant-connector',id:group.id});
    }
    if(controls)for(const control of map.quadrantControls){
      const size=(control.arm==='all'?8:7)*scale;
      painter.box({left:control.pixel[0]-size/2,top:control.pixel[1]-size/2,width:size,height:size},{fill:'#ffffff',color:INK,width:1.3*scale,kind:'quadrant-control',id:control.groupId+':'+control.arm});
    }
    painter.unclip();
    painter.box(r,{color:BORDER,width:scale});
    for(const t of map.ticks.x){
      const px=map.x(t.position);painter.line(px,r.bottom,px,r.bottom+5*scale,BORDER,scale);
      painter.text(t.label,t.x,t.y,{size:t.fontSize,color:MUTED,anchor:'middle',width:t.width});
    }
    for(const t of map.ticks.y){
      const py=map.y(t.position);painter.line(r.left-5*scale,py,r.left,py,BORDER,scale);
      painter.text(t.label,t.x,t.y,{size:t.fontSize,color:MUTED,anchor:'end',width:t.width});
    }
    for(const axis of Object.values(map.axisLabels))painter.text(axis.text,axis.x,axis.y,{
      size:axis.fontSize,color:INK,anchor:'middle',rotate:axis.rotate,width:axis.width,title:axis.fullText});
    for(const label of map.gateLabels){
      if(label.leader)painter.line(label.anchor[0],label.anchor[1],label.left+label.width/2,label.top+label.height/2,label.color,.75*scale);
      painter.box(label,{fill:'#ffffff',alpha:.92,kind:'gate-label',id:label.id});
      painter.text(label.text,label.x,label.y,{size:label.fontSize,color:label.color,width:measure(label.text,label.fontSize),title:label.fullText});
    }
    if(map.legend){
      const p=map.legend;
      p.header.forEach((line,i)=>painter.text(line,p.left+p.padding,p.top+p.padding+p.fontSize+i*p.line,{size:p.fontSize,color:INK,width:measure(line,p.fontSize)}));
      for(const item of p.items){
        painter.box(item.swatch,{fill:item.color,kind:'sample-swatch',id:item.rowId});
        item.lines.forEach((line,i)=>painter.text(line,item.left,item.top+p.fontSize+i*p.line,{size:p.fontSize,color:INK,width:measure(line,p.fontSize),title:item.label}));
        item.stats.forEach((line,i)=>painter.text(line,item.left,item.top+p.fontSize+(item.lines.length+i)*p.line,{size:p.statsFontSize,color:MUTED,width:measure(line,p.statsFontSize)}));
      }
    }
  }
  function canvasPainter(ctx) {
    return {
      background(w,h){ctx.clearRect(0,0,w,h);ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);},
      clip(r){ctx.save();ctx.beginPath();ctx.rect(r.left,r.top,r.width,r.height);ctx.clip();},
      unclip(){ctx.restore();},
      line(x1,y1,x2,y2,ink,width){ctx.save();ctx.strokeStyle=ink;ctx.lineWidth=width;ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();ctx.restore();},
      box(r,o){ctx.save();ctx.globalAlpha=o.alpha??1;if(o.fill){ctx.fillStyle=o.fill;ctx.fillRect(r.left,r.top,r.width,r.height);}if(o.color){ctx.strokeStyle=o.color;ctx.lineWidth=o.width??1;ctx.setLineDash([]);ctx.strokeRect(r.left,r.top,r.width,r.height);}ctx.restore();},
      path(points,o){if(!points.length)return;ctx.save();ctx.strokeStyle=o.color;ctx.lineWidth=o.width;ctx.setLineDash(o.dash||[]);ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));if(o.close)ctx.closePath();ctx.stroke();ctx.restore();},
      dots(points,o){ctx.save();ctx.fillStyle=o.color;ctx.globalAlpha=o.alpha;for(const p of points){ctx.beginPath();ctx.arc(p[0],p[1],o.radius,0,Math.PI*2);ctx.fill();}ctx.restore();},
      text(value,x,y,o){if(!value)return;ctx.save();ctx.fillStyle=o.color;ctx.font=o.size+'px '+FONT;ctx.textBaseline='alphabetic';ctx.textAlign=o.anchor==='middle'?'center':o.anchor==='end'?'right':'left';if(o.rotate){ctx.translate(x,y);ctx.rotate(o.rotate*Math.PI/180);ctx.fillText(value,0,0,o.width||undefined);}else ctx.fillText(value,x,y,o.width||undefined);ctx.restore();}
    };
  }
  function render(ctx,width,height,snapshot,settings={}) {
    const map=geometry(snapshot,width,height,settings);
    ctx.save();try{scene(canvasPainter(ctx),snapshot,map,settings.selectedGateEmphasis!==false,true);}finally{ctx.restore();}
    return map;
  }
  function svgPainter(parts) {
    return {
      background(w,h){parts.push('<rect x="0" y="0" width="'+w+'" height="'+h+'" fill="white"/>');},
      clip(r){parts.push('<defs><clipPath id="merge-plot"><rect x="'+r.left+'" y="'+r.top+'" width="'+r.width+'" height="'+r.height+'"/></clipPath></defs><g clip-path="url(#merge-plot)">');},
      unclip(){parts.push('</g>');},
      line(x1,y1,x2,y2,ink,width){parts.push('<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+ink+'" stroke-width="'+width+'"/>');},
      box(r,o){parts.push('<rect x="'+r.left+'" y="'+r.top+'" width="'+r.width+'" height="'+r.height+'" fill="'+(o.fill||'none')+'"'+(o.alpha==null?'':' fill-opacity="'+o.alpha+'"')+(o.color?' stroke="'+o.color+'" stroke-width="'+(o.width??1)+'"':'')+(o.kind?' data-kind="'+o.kind+'" data-id="'+xml(o.id)+'"':'')+'/>');},
      path(points,o){if(!points.length)return;parts.push('<'+(o.close?'polygon':'polyline')+' fill="none" stroke="'+o.color+'" stroke-width="'+o.width+'"'+(o.dash?.length?' stroke-dasharray="'+o.dash.join(' ')+'"':'')+' data-kind="'+o.kind+'" data-id="'+xml(o.id)+'" points="'+points.map(p=>p.join(',')).join(' ')+'"/>');},
      dots(points,o){parts.push('<g fill="'+o.color+'" fill-opacity="'+o.alpha+'" data-kind="points" data-id="'+xml(o.id)+'">');for(const p of points)parts.push('<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+o.radius+'"/>');parts.push('</g>');},
      text(value,x,y,o){if(!value)return;parts.push('<text x="'+x+'" y="'+y+'" font-size="'+o.size+'" fill="'+o.color+'" text-anchor="'+(o.anchor||'start')+'"'+(o.rotate?' transform="rotate('+o.rotate+' '+x+' '+y+')"':'')+(o.width?' textLength="'+o.width+'" lengthAdjust="spacingAndGlyphs"':'')+'>'+xml(value)+(o.title?'<title>'+xml(o.title)+'</title>':'')+'</text>');}
    };
  }
  // Publication metadata is not a serialized analysis session. In particular,
  // subsetSignature includes a packed membership mask and points include event
  // indices. Keep visible geometry in SVG paths/marks, not in metadata.
  const fields=(value,keys)=>Object.fromEntries(keys.filter(key=>value?.[key]!=null).map(key=>[key,value[key]]));
  const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
  function inputScope(snapshot,row){
    const e=count(row.embeddedCount),t=count(row.totalCount),scope=row.provenance?.representation?.scope;
    const source=scope==='subset'||scope==='sampled'||(e!==null&&t!==null&&e<t)?'sampled'
      :((e!==null&&t!==null&&e===t)||scope==='all')?'all':'unknown';
    const analysis=snapshot.branchId||row.provenance?.branchId||((row.populationId??snapshot.populationId??'root')!=='root')?'subset':source;
    return {source,analysis};
  }
  function figureMetadata(snapshot) {
    return {...fields(snapshot,['version','revision','groupId','populationId','viewId','branchId','runId','mode','x','y','xLabel','yLabel',
      'xRange','yRange','transforms','bins','binWidth','histMode','seed','maxPoints','statisticsScope','sampling','denominator','biologicalReplicates']),
      gates:snapshot.gates.map(gate=>fields(gate,['id','name','type','exclude','color'])),
      rows:snapshot.rows.map(row=>{
        const p=row.provenance;
        return {...fields(row,['rowId','entryId','sourceId','groupId','populationId','label','color','visible','inputCount','finiteCount','nonfiniteCount',
          'embeddedCount','totalCount','outsideCount','underflow','overflow','renderedCount']),
          scopes:inputScope(snapshot,row),
          gates:(row.gates||[]).map(gate=>fields(gate,['id','label','count','inputCount','percent','nonfiniteCount'])),
          provenance:{...fields(p,['space','data_state','compensation','branchId','runId','statistics_scope']),
            source:fields(p?.source,['sha256','name','size']),
            representation:fields(p?.representation,['version','preprocessing','scope','event_count','total_count','channels','seed'])}};
      })};
  }
  function svg(snapshot,width=1200,height,settings={}) {
    const options=settingsOf(settings),size=exportSize(snapshot,{...settings,width});
    width=size.width;height=dimension(height,size.height);
    const map=geometry(snapshot,width,height,options),parts=['<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'" role="img"><title>Merged flow cytometry figure</title>'];
    parts.push('<metadata>'+xml(JSON.stringify({format:'facs-merge-figure-1',snapshot:figureMetadata(snapshot),figure:{width,height,...options}}))+'</metadata><g font-family="'+xml(FONT)+'">');
    scene(svgPainter(parts),snapshot,map,options.selectedGateEmphasis===true);
    parts.push('</g></svg>');return parts.join('');
  }
  function csvCell(value) {
    if(value==null)return 'null';
    if(typeof value==='number'){
      if(!Number.isFinite(value))throw new Error('Cannot export a nonfinite saved merge statistic');
      return String(value);
    }
    if(typeof value==='boolean')return String(value);
    let text=String(value);
    if(/^[\s\u0000-\u001f]*[=+\-@\t\r\n]/u.test(text)||/^[\t\r\n]/.test(text))text="'"+text;
    return /[",\r\n]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text;
  }
  const json=value=>JSON.stringify(value??null);
  function csv(snapshot) {
    validate(snapshot);
    const columns=['row_id','entry_id','source_id','group_id','population_id','view_id','branch_id','run_id','gate_id','sample','visible','color',
      'input_N','finite_N','nonfinite_N','embedded_N','total_N','outside_N','underflow_N','overflow_N','rendered_N',
      'gate_n','gate_input_N','gate_percent','gate_nonfinite_N','gate_name','denominator','statistics_scope','raw_ids','provenance','snapshot_metadata'];
    const metadata={};for(const key of Object.keys(snapshot))if(key!=='rows')metadata[key]=snapshot[key];
    const encodedMetadata=json(metadata),lines=[columns.join(',')];
    for(const row of snapshot.rows){
      for(const gate of snapshot.gates.length?snapshot.gates:[null]){
        const stat=gate?(row.gates||[]).find(g=>g.id===gate.id):null;
        const ids={rowId:row.rowId??null,entryId:row.entryId??null,sourceId:row.sourceId??null,groupId:row.groupId??snapshot.groupId??null,
          populationId:row.populationId??snapshot.populationId??null,viewId:snapshot.viewId??null,branchId:snapshot.branchId??null,runId:snapshot.runId??null,gateId:gate?.id??null};
        const values=[ids.rowId,ids.entryId,ids.sourceId,ids.groupId,ids.populationId,ids.viewId,ids.branchId,ids.runId,ids.gateId,
          row.label,row.visible!==false,row.color,row.inputCount,row.finiteCount,row.nonfiniteCount,row.embeddedCount,row.totalCount,
          row.outsideCount,row.underflow,row.overflow,row.renderedCount,stat?.count,stat?.inputCount,stat?.percent,stat?.nonfiniteCount,
          gate?(stat?.label??gate.name??gate.id):null,snapshot.denominator,snapshot.statisticsScope,json(ids),json(row.provenance),encodedMetadata];
        lines.push(values.map(csvCell).join(','));
      }
    }
    return lines.join('\r\n')+'\r\n';
  }
  const api=Object.freeze({geometry,render,svg,exportSize,csv,gateVertices,ellipseVertices});
  root.FacsMergeFigure=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
