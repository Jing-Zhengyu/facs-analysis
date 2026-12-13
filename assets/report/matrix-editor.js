/* Private coefficient draft and accessible percentage matrix editor. No plan mutation. */
(function(root){
  'use strict';
  const clone=value=>Array.isArray(value)?value.map(clone):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,clone(v)])):value;
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function expand(value){
    const match=String(value).match(/^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i);
    if(!match)return String(value);
    const digits=match[2]+(match[3]||''),point=match[2].length+Number(match[4]);
    return match[1]+(point<=0?'0.'+'0'.repeat(-point)+digits:point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point)+'.'+digits.slice(point));
  }
  function percentText(value){
    if(typeof value!=='number'||!Number.isFinite(value))throw new Error('系数必须是有限数值');
    if(value===0)return '0';
    const scaled=value*100;
    if(Number.isFinite(scaled)){
      const fixed=scaled.toFixed(2);
      return /e/i.test(fixed)?expand(fixed)+'.00':fixed;
    }
    // Percent overflow is display-only; the original finite coefficient is retained.
    const parts=value.toExponential(16).split('e');
    return expand(parts[0]+'e'+(Number(parts[1])+2))+'.00';
  }
  function parsePercent(text){
    if(typeof text!=='string'||!text.trim()||! /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim()))throw new Error('请输入完整有限百分数；空白或未完成的数字不会替换为 0');
    const percent=Number(text.trim());
    if(!Number.isFinite(percent))throw new Error('百分数必须为有限数值');
    const coefficient=percent/100;
    if(percent!==0&&coefficient===0)throw new Error('百分数过小，不能以有限系数精确保留；不会替换为 0');
    return coefficient;
  }
  function heatColor(value,dark=false,diagonal=false){
    // Keep the diagonal argument for callers; every coefficient shares one scale.
    const t=Math.sqrt(Math.min(1,Math.abs(value)));
    const low=dark?[37,45,53]:[247,248,250];
    const high=value<0?(dark?[81,70,95]:[222,212,232]):(dark?[53,91,86]:[185,217,209]);
    return 'rgb('+low.map((v,i)=>Math.round(v+(high[i]-v)*t)).join(',')+')';
  }
  const NEUTRAL_SWATCH='#808080';
  // Bounded reference list for this panel, not detector/filter wavelengths.
  // Thermo Fisher flow cytometry resource guide; nprot.2012.037 fluor table.
  // Product-name numbers are not generally emission peaks (notably AF700).
  const EMISSIONS={
    gfp:[509,'GFP；通用名称，变体未知，约'],fitc:[520,'FITC；参考资料约 520–525 nm，采用约'],
    pe:[578,'PE；参考约'],petexasred:[615,'PE–Texas Red 串联；参考约'],texasred:[615,'Texas Red；参考约'],
    apc:[660,'APC；参考约'],pacificblue:[455,'Pacific Blue；参考约'],
    alexafluor700:[719,'Alexa Fluor 700；参考约'],af700:[719,'Alexa Fluor 700；参考约'],
    apccy7:[780,'APC–Cy7；供应商约 767–785 nm，采用约'],pecy7:[780,'PE–Cy7；供应商约 767–785 nm，采用约'],
    percp:[678,'PerCP；参考约'],'percpcy5.5':[695,'PerCP–Cy5.5 串联；参考约'],percpcy55:[695,'PerCP–Cy5.5 串联；参考约'],
    mcherry:[610,'mCherry；参考约'],dsred:[583,'DsRed；变体未知，约'],dapi:[461,'DAPI；参考约'],
    alexafluor488:[519,'Alexa Fluor 488；参考约'],af488:[519,'Alexa Fluor 488；参考约'],
    alexafluor647:[668,'Alexa Fluor 647；参考约'],af647:[668,'Alexa Fluor 647；参考约'],bv421:[421,'BV421；参考约']
  };
  function visibleSwatch(nm){
    // Approximate visible wavelength RGB, not a measured spectrum or brightness.
    let rgb;
    if(nm<440)rgb=[(440-nm)/60,0,1];
    else if(nm<490)rgb=[0,(nm-440)/50,1];
    else if(nm<510)rgb=[0,1,(510-nm)/20];
    else if(nm<580)rgb=[(nm-510)/70,1,0];
    else if(nm<645)rgb=[1,(645-nm)/65,0];
    else rgb=[1,0,0];
    // Display-only edge rolloff; it does not encode actual fluor brightness.
    const edge=nm<420?.3+.7*(nm-380)/40:nm>700?1-.7*(nm-700)/50:1;
    return '#'+rgb.map(v=>Math.round(255*(Math.max(0,Math.min(1,v))*edge)**.8).toString(16).padStart(2,'0')).join('');
  }
  // $PnN is an opaque detector code for some vendors (Thermo/Attune names the
  // detector BL1-A and keeps the dye in $PnS: "CD19-FITC-A"). Recognition stays
  // name-based and inside the bounded list: only whole dye tokens, or runs of
  // adjacent tokens ending at the last token (the dye follows the marker),
  // match, so "pecam-1" is not read as PE and "evolve 605" stays unknown.
  function markerDye(pns){
    const tokens=String(pns??'').trim().replace(/[-_\s]+[ahw]$/i,'').split(/[-_\s]+/)
      .map(token=>token.toLowerCase().replace(/[^a-z0-9.]/g,'')).filter(Boolean);
    for(let span=Math.min(3,tokens.length);span>=1;span--){
      const key=tokens.slice(tokens.length-span).join('');
      if(Object.prototype.hasOwnProperty.call(EMISSIONS,key))return {key,reference:EMISSIONS[key]};
    }
    return null;
  }
  // Markers are shown next to the exact detector, the same way axis labels do it.
  function channelDisplayName(pnn,metadata){
    const pns=typeof metadata?.pns==='string'?metadata.pns.trim():'';
    return pns&&pns!==pnn?pns+' ('+pnn+')':pnn;
  }
  function channelEmission(pnn,metadata={}){
    const name=String(pnn??'').trim().toLowerCase().replace(/[-_\s]+[ahw]$/,'').replace(/[-_\s]+/g,'');
    const qdot=name.match(/^qdot(\d{3,4})$/),reference=Object.prototype.hasOwnProperty.call(EMISSIONS,name)?EMISSIONS[name]:null;
    const marker=reference||qdot?null:markerDye(metadata?.pns);
    const validNm=nm=>typeof nm==='number'&&Number.isFinite(nm)&&nm>=200&&nm<=2000;
    const peakNm=reference?reference[0]:qdot&&validNm(Number(qdot[1]))?Number(qdot[1]):marker?marker.reference[0]:null;
    // Only an explicit filter field or an unambiguous bandpass name is a filter.
    const filterName=String(pnn??'').trim().match(/^(\d{3,4})\s*\/\s*(\d{1,3})(?:[-_\s]+[AHW])?$/i);
    const namedCenter=filterName&&Number(filterName[2])>0&&Number(filterName[2])<Number(filterName[1])?Number(filterName[1]):null;
    const filterCenterNm=validNm(metadata?.filterCenterNm)?metadata.filterCenterNm:validNm(namedCenter)?namedCenter:null;
    const basis=peakNm!==null?(marker?'marker':'emission'):filterCenterNm!==null?'filter':'unknown',displayNm=peakNm??filterCenterNm;
    const status=displayNm===null?'unknown':displayNm>=750?'nir':displayNm<380?'uv':'visible';
    const swatch=status==='visible'?visibleSwatch(displayNm):status==='unknown'?NEUTRAL_SWATCH:'#000000';
    const origin=basis==='emission'?'基于 PnN 染料名的参考发射峰；'+(reference?reference[1]:'Qdot；名称数字为参考发射峰，约')+' '+peakNm+' nm；非 detector 滤片或实测光谱。':basis==='marker'?'PnN 未给出染料名；按 PnS 标记名中的染料配色，'+(marker.reference[1])+' '+peakNm+' nm；非滤片或实测光谱。':basis==='filter'?'染料发射峰未知；按滤光片中心 '+filterCenterNm+' nm 配色；filter fallback，非染料发射峰或实测光谱。':'未知染料 / 发射峰未知，未提供明确滤片；中性色，不从产品或通道数字猜测波长。';
    const label=origin+(status==='unknown'?'':status==='nir'?' NIR 近红外，非可见光：黑色色块。':status==='uv'?' UV 紫外，非可见光：黑色色块。':' approx display：可见波长近似 RGB；边缘颜色不表达实际亮度。');
    return {peakNm,filterCenterNm:basis==='filter'?filterCenterNm:null,displayNm,basis,swatch,status,label};
  }
  function channelColor(pnn,dark=false,metadata){
    const hex=channelEmission(pnn,metadata).swatch;
    const rgb=hex.match(/[a-f\d]{2}/gi).map(v=>parseInt(v,16));
    const luminance=values=>values.map(v=>{const x=v/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
    const background=luminance(dark?[48,57,68]:[237,240,243]);
    const contrast=values=>{const ink=luminance(values);return (Math.max(ink,background)+.05)/(Math.min(ink,background)+.05);};
    // Blend toward white/black only as far as needed for readable header text.
    let adjusted=rgb;
    for(let step=1;contrast(adjusted)<4.5&&step<=100;step++)adjusted=rgb.map(v=>Math.round(v+((dark?255:0)-v)*step/100));
    return '#'+adjusted.map(v=>v.toString(16).padStart(2,'0')).join('');
  }
  function channelHeader(pnn,scope,dark=false,metadata){
    const emission=channelEmission(pnn,metadata),style='--comp-channel-color:'+channelColor(pnn,dark,metadata)+';--comp-channel-swatch:'+emission.swatch;
    const suffix=emission.status==='nir'?'NIR':emission.status==='uv'?'UV':'';
    return '<th class="comp-channel-header" scope="'+escape(scope)+'" style="'+style+'"><span class="comp-channel-label" style="'+style+'" title="'+escape(emission.label)+'">'+escape(channelDisplayName(pnn,metadata))+(suffix?' <span class="comp-channel-nir">'+suffix+'</span>':'')+'</span></th>';
  }
  function createDraft(spec){
    if(!spec||!Array.isArray(spec.detectors)||!spec.detectors.length||new Set(spec.detectors).size!==spec.detectors.length||!Array.isArray(spec.matrix)||spec.matrix.length!==spec.detectors.length)throw new Error('需要完整、唯一实际 PnN 的方阵');
    const base=clone(spec),edits=new Map();let revision=0;
    for(let i=0;i<base.detectors.length;i++){
      if(typeof base.detectors[i]!=='string'||!base.detectors[i].trim()||!Array.isArray(base.matrix[i])||base.matrix[i].length!==base.detectors.length)throw new Error('矩阵行列无效；不会补零');
      for(const value of base.matrix[i])if(typeof value!=='number'||!Number.isFinite(value))throw new Error('矩阵必须含有限数值系数；不会补零');
    }
    const key=(i,j)=>{if(!Number.isInteger(i)||!Number.isInteger(j)||i<0||j<0||i>=base.detectors.length||j>=base.detectors.length)throw new Error('矩阵坐标越界');return i+':'+j;};
    function cell(i,j){const edit=edits.get(key(i,j));return edit?{...edit,touched:true}:{text:percentText(base.matrix[i][j]),value:base.matrix[i][j],valid:true,touched:false};}
    function set(i,j,text){
      const k=key(i,j),before=cell(i,j);
      // Input events can fire without a changed display (IME, browser autofill,
      // programmatic dispatch). A rounded display is never a new coefficient.
      if(text===before.text || (before.valid&&text===percentText(before.value)))return before;
      let value,error;try{value=parsePercent(text);}catch(e){error=e.message;}
      if(!error&&text===percentText(base.matrix[i][j])){edits.delete(k);revision++;return cell(i,j);}
      edits.set(k,{text,value,valid:!error,error});revision++;return cell(i,j);
    }
    function restore(i,j,previous){
      const before=cell(i,j);if(before.text===previous.text&&Object.is(before.value,previous.value)&&before.valid===previous.valid&&before.touched===previous.touched)return;
      if(previous.touched)edits.set(key(i,j),{text:previous.text,value:previous.value,valid:previous.valid,error:previous.error});else edits.delete(key(i,j));revision++;
    }
    function snapshot(){
      const next=clone(base),changed=[];
      for(const [k,edit]of edits){const [i,j]=k.split(':').map(Number);if(!edit.valid)throw new Error(base.detectors[i]+' → '+base.detectors[j]+'：'+edit.error);next.matrix[i][j]=edit.value;if(!Object.is(edit.value,base.matrix[i][j]))changed.push({row:base.detectors[i],column:base.detectors[j],previous:base.matrix[i][j],coefficient:edit.value});}
      if(changed.length)next.provenance={method:'manual-edit-v1',orientation:'row-source; comp = raw @ inv(S)',derivedFrom:clone(base.provenance||{method:'explicit-matrix'}),edits:changed};
      return next;
    }
    return {detectors:base.detectors.slice(),cell,set,restore,snapshot,key:()=>JSON.stringify([base,[...edits]]),get revision(){return revision;},get valid(){return [...edits.values()].every(e=>e.valid);}};
  }
  function markup(draft,{dark=false,heat=true,disabled=false,channelMetadata={}}={}){
    return '<table class="comp-matrix comp-percent-grid"><caption>Spillover S · 百分数（%），行=源 → 列=检测器；comp = raw @ inv(S)</caption><thead><tr><th scope="col" class="comp-matrix-corner"><strong>行名：<span data-corner="row">—</span></strong><span>列名：<span data-corner="col">—</span></span><small>行：串色来源；列：扣除串色的目标<br>从列信号中扣除行的串色贡献<br>多通道联立求解，非直接相减</small></th>'+draft.detectors.map(d=>channelHeader(d,'col',dark,channelMetadata[d])).join('')+'</tr></thead><tbody>'+draft.detectors.map((d,i)=>'<tr>'+channelHeader(d,'row',dark,channelMetadata[d])+draft.detectors.map((target,j)=>{
      const c=draft.cell(i,j),sign=c.valid?(c.value<0?'negative':c.value>0?'positive':'zero'):'invalid',bg=heat?heatColor(c.valid?c.value:0,dark,i===j):'',ink=dark?'#f2f6f8':'#172d38';
      return '<td class="comp-grid-cell'+(i===j?' comp-diagonal':'')+(!c.valid?' comp-cell-invalid':'')+'" data-sign="'+sign+'"'+(heat?' style="background-color:'+bg+';--comp-cell-bg:'+bg+';--comp-cell-ink:'+ink+';color:'+ink+'"':'')+'><input class="comp-coefficient" data-comp-row="'+i+'" data-comp-column="'+j+'" type="text" inputmode="decimal" spellcheck="false" value="'+escape(c.text)+'" aria-label="'+escape(d+' → '+target+'，百分数')+'" aria-invalid="'+!c.valid+'" title="'+escape(c.valid?'系数：'+c.value:c.error)+'"'+(disabled?' disabled':'')+'></td>';
    }).join('')+'</tr>').join('')+'</tbody></table>';
  }
  function mount(container,options){
    const draft=options.draft;let disabled=!!options.disabled,disposed=false,selected=null,lastNotified=null;
    container.innerHTML=markup(draft,options);container.classList?.add('comp-matrix-editor');
    const inputs=Array.from(container.querySelectorAll('input[data-comp-row]')),starts=new WeakMap();
    const coordinates=input=>[Number(input.getAttribute('data-comp-row')),Number(input.getAttribute('data-comp-column'))];
    const descriptor=input=>{const [row,column]=coordinates(input);return {row,column,sourcePnN:draft.detectors[row],targetPnN:draft.detectors[column]};};
    function select(input,notify=true){
      if(disposed||!input)return null;
      const next=descriptor(input);
      if(selected?.row!==next.row||selected?.column!==next.column)lastNotified=null;
      selected=next;
      const rowName=container.querySelector('[data-corner="row"]');
      const colName=container.querySelector('[data-corner="col"]');
      if(rowName)rowName.textContent=next.sourcePnN||'—';
      if(colName)colName.textContent=next.targetPnN||'—';
      for(const node of inputs){const active=node===input;node.parentElement?.classList?.toggle('comp-cell-selected',active);node.setAttribute('aria-current',String(active));}
      if(notify&&lastNotified!==input){lastNotified=input;options.onSelect?.({...selected});}
      return {...selected};
    }
    function selectedInput(value){
      if(!value)return null;
      const row=value.sourcePnN!==undefined?draft.detectors.indexOf(value.sourcePnN):value.row;
      const column=value.targetPnN!==undefined?draft.detectors.indexOf(value.targetPnN):value.column;
      return inputs.find(node=>{const [i,j]=coordinates(node);return i===row&&j===column;});
    }
    function paint(input,format=false){
      const [i,j]=coordinates(input),c=draft.cell(i,j),td=input.parentElement;
      if(format&&c.valid)input.value=percentText(c.value);
      input.setAttribute('aria-invalid',String(!c.valid));input.title=c.valid?'系数：'+c.value:c.error;
      td?.classList?.toggle('comp-cell-invalid',!c.valid);td?.setAttribute('data-sign',c.valid?(c.value<0?'negative':c.value>0?'positive':'zero'):'invalid');
      if(options.heat!==false&&td?.style){const bg=heatColor(c.valid?c.value:0,!!options.dark,i===j);td.style.backgroundColor=bg;td.style.setProperty?.('--comp-cell-bg',bg);td.style.setProperty?.('--comp-cell-ink',options.dark?'#f2f6f8':'#172d38');}
    }
    for(const input of inputs){
      input.addEventListener('focus',()=>{if(disposed||disabled||input.disabled)return;const [i,j]=coordinates(input);starts.set(input,draft.cell(i,j));lastNotified=null;select(input);});
      const click=()=>{if(disposed||disabled||input.disabled)return;input.focus();select(input);};
      input.addEventListener('click',click);
      // Cell padding and the displayed number lead to this same native input.
      // A bubbled input click is harmless: select deduplicates focus/click events.
      input.parentElement?.addEventListener('click',click);
      input.addEventListener('input',()=>{if(disposed||disabled)return;const [i,j]=coordinates(input),revision=draft.revision;draft.set(i,j,input.value);paint(input);if(draft.revision!==revision)options.onChange?.(draft,{row:i,column:j});});
      input.addEventListener('blur',()=>{if(!disposed)paint(input,true);});
      input.addEventListener('keydown',event=>{
        if(disposed||disabled||event.isComposing)return;
        let [i,j]=coordinates(input);const n=draft.detectors.length;
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation?.();const before=starts.get(input);if(before){const revision=draft.revision;draft.restore(i,j,before);input.value=before.text;paint(input,true);if(draft.revision!==revision)options.onChange?.(draft,{row:i,column:j});}return;}
        if(!['Enter','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key))return;
        // Left/right still support caret movement within an actively edited number.
        if(event.key==='ArrowLeft'&&input.selectionStart>0)return;
        if(event.key==='ArrowRight'&&input.selectionEnd<input.value.length)return;
        event.preventDefault();paint(input,true);
        if(event.key==='ArrowUp')i--;else if(event.key==='ArrowDown'||event.key==='Enter')i+=event.shiftKey?-1:1;else if(event.key==='ArrowLeft')j--;else j++;
        i=Math.max(0,Math.min(n-1,i));j=Math.max(0,Math.min(n-1,j));
        const next=inputs.find(node=>node.getAttribute('data-comp-row')===String(i)&&node.getAttribute('data-comp-column')===String(j));next?.focus();next?.select?.();
      });
    }
    select(selectedInput(options.selected),false);
    return {draft,setDisabled(value){if(disposed)return;disabled=!!value;for(const input of inputs)input.disabled=disabled;},
      selectCell(value,{focus=false,notify=false}={}){const input=selectedInput(value);if(disposed||!input)return null;if(focus&&!disabled){input.focus();return {...selected};}return select(input,notify);},
      get selected(){return selected?{...selected}:null;},focus(){if(!disposed)(selectedInput(selected)||inputs[0])?.focus();},
      refresh(){if(!disposed)for(const input of inputs)paint(input,false);},dispose(){disposed=true;container.replaceChildren();}};
  }
  const api={createDraft,parsePercent,percentText,heatColor,channelEmission,channelColor,channelDisplayName,channelHeader,markup,mount};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;root.FacsMatrixEditor=api;
})(typeof globalThis!=='undefined'?globalThis:this);
