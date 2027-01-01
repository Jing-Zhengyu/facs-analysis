/* Offline compensation editor; no event data, engine, persistence or undo ownership.
 * Browser: globalThis.FacsCompensation; CommonJS: require('./compensation.js').
 * create({getState,getSample,getEntries,getGroupId,validate,commitPlan,notify,document,
 *   getGroups?,getSampleById?,request?,preview?})
 *   getEntries(): ALL hydrated logical entries; getGroups(): live {id,name,plan} objects.
 *   getSampleById(sourceId): physical source metadata including acquisition/source.
 *   request('view'|'control-data', payload): worker promises, private plan snapshots.
 *   preview?(canvas, plotOptions, {kind,isCurrent}): optional async renderer. It gets
 *     a private detached canvas; otherwise FacsPlot.draw renders the paired plots.
 *   getSample(): active hydrated sample (channels with physical pnn, spillover).
 *   getEntries(): hydrated entries, optionally already filtered to the active group.
 *   validate(physicalSourceId, candidatePlan): Promise<{valid,errors}> (or true).
 *   commitPlan(candidatePlan, context): synchronous boolean; host owns one undo commit.
 * context includes stateIdentity, planIdentity, groupId, planSignature, entrySignature,
 * sampleId and dialogToken. Host must preserve the current group and recheck context.
 * Call refreshStatus() during host refreshes so a group/plan change cancels open edits.
 * Private draft values are coefficients. The editable grid displays percentages.
 */
(function (root) {
  'use strict';
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const clone = value => Array.isArray(value) ? value.map(clone) : record(value)
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])) : value;
  const signature = value => JSON.stringify(value);
  const dataState = plan => plan.data_state === undefined ? 'uncompensated' : plan.data_state;
  const compensation = plan => plan.compensation === undefined ? 'none' : plan.compensation;
  const modeOf = plan => record(compensation(plan)) ? 'custom' : compensation(plan);
  const textOf = error => error instanceof Error ? error.message : String(error?.message || error);
  const Matrix = root.FacsMatrixEditor || (typeof require === 'function' ? require('./matrix-editor.js') : null);
  const Sheet = root.FacsCompSheet || (typeof require === 'function' ? require('./compensation-sheet.js') : null);
  function fail(message) { throw new Error(message); }

  // No Number(...), trimming, clamping, normalization, alias matching or zero filling.
  // Finite inverse/rank and event-space checks belong to the host's engine validator.
  function validateMatrix(spec, channels) {
    if (!record(spec)) fail('矩阵 JSON 必须是含 detectors 和 matrix 的对象');
    const {detectors, matrix} = spec;
    if (!Array.isArray(detectors) || !detectors.length) fail('detectors 必须是非空的实际 PnN 数组');
    for (const detector of detectors) {
      if (typeof detector !== 'string' || !detector.trim()) fail('每个 detector 必须是非空的实际 PnN 字符串');
    }
    if (new Set(detectors).size !== detectors.length) fail('detectors 中有重复的实际 PnN');
    if (!Array.isArray(matrix) || matrix.length !== detectors.length) fail('matrix 必须是与 detectors 等长的方阵');
    for (let i = 0; i < matrix.length; i++) {
      const row = matrix[i];
      if (!Array.isArray(row) || row.length !== detectors.length) fail('matrix 第 ' + (i + 1) + ' 行长度不正确；不会补零');
      for (let j = 0; j < row.length; j++) {
        if (typeof row[j] !== 'number' || !Number.isFinite(row[j])) {
          fail('matrix[' + i + '][' + j + '] 必须是有限数值系数，不接受字符串、空值或百分号');
        }
      }
    }
    if (channels !== undefined) {
      if (!Array.isArray(channels)) fail('缺少实际 PnN 通道元数据');
      const labels = channels.map(ch => typeof ch === 'string' ? ch : ch?.pnn);
      for (const detector of detectors) {
        const matches = labels.filter(label => label === detector).length;
        if (matches !== 1) fail('检测器 ' + detector + ' 必须精确对应唯一的实际 PnN；不接受 PnS 或 panel 别名');
      }
    }
    const checked = {detectors: detectors.slice(), matrix: matrix.map(row => row.slice())};
    // Estimator provenance travels with the explicitly reviewed matrix into plan exports.
    if (record(spec.provenance) && ['gated-median-difference-v1','manual-edit-v1'].includes(spec.provenance.method)) checked.provenance = clone(spec.provenance);
    return checked;
  }

  function selectionValue(selection, channels) {
    if (!record(selection) || !['uncompensated', 'already_compensated'].includes(selection.data_state)) fail('请选择有效的数据状态');
    if (!['none', 'embedded', 'custom'].includes(selection.mode)) fail('请选择 none、embedded 或 custom 补偿模式');
    if (selection.data_state === 'already_compensated' && selection.mode !== 'none') {
      fail('数据已补偿（already_compensated）时仅允许 none；拒绝二次补偿，请选择“不再补偿”');
    }
    return selection.mode === 'custom' ? validateMatrix(selection.matrix, channels) : selection.mode;
  }

  function deriveCandidate(plan, selection, channels) {
    if (!record(plan)) fail('当前方案必须是对象');
    const next = selectionValue(selection, channels);
    const candidate = clone(plan);
    candidate.data_state = selection.data_state;
    candidate.compensation = next;
    return candidate;
  }

  function hasChanges(plan, candidate) {
    const a = compensation(plan), b = compensation(candidate);
    const spec = c => record(c) ? {detectors: c.detectors, matrix: c.matrix} : c;
    return dataState(plan) !== dataState(candidate) || signature(spec(a)) !== signature(spec(b));
  }

  function describe(plan) {
    if (dataState(plan) === 'already_compensated') return '数据已补偿 · 不再补偿（none）';
    const mode = modeOf(plan);
    return mode === 'none' ? '未补偿 · 补偿未启用（none）' : mode === 'embedded'
      ? '未补偿数据 · 使用各来源内嵌 SPILL' : '未补偿数据 · 使用自定义矩阵';
  }

  function percent(value) { return Matrix.percentText(value) + '%'; }

  function heatColor(value, dark = false, diagonal = false) { return Matrix.heatColor(value, dark, diagonal); }
  function matrixMarkup(spec, options = {}) {
    const {detectors, matrix} = validateMatrix(spec), heat = options.heat !== false, dark = !!options.dark;
    return '<table class="comp-matrix"><caption>Spillover 矩阵 S · 百分数（%），行=源 → 列=检测器；comp = raw @ inv(S)</caption>' +
      '<thead><tr><th scope="col" class="comp-matrix-corner"><strong>行：串色来源</strong><span>列：扣除串色的目标</span><small>从列信号中扣除行的串色贡献<br>多通道联立求解，非直接相减</small></th>' + detectors.map(d => Matrix.channelHeader(d,'col',dark,options.channelMetadata?.[d])).join('') +
      '</tr></thead><tbody>' + matrix.map((row, i) => '<tr>' + Matrix.channelHeader(detectors[i],'row',dark,options.channelMetadata?.[detectors[i]]) +
        row.map((value,j) => '<td' + (heat ? ' style="background-color:'+heatColor(value,dark,i===j)+';color:'+(dark?'#f2f6f8':'#172d38')+'"' : '') +
          ' title="系数：' + escape(value) + '" aria-label="' + escape(detectors[i]+' → '+detectors[j]+'：'+percent(value)+'，系数 '+value) + '">' +
          escape(percent(value)) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  }

  // Full embedded event arrays retain index identity. Both sides use exactly the
  // SAME finite/root intersection and ranges; no independent sampling or gating.
  function pairedPreview(current, candidate) {
    const n=current?.x?.length;
    if (!Number.isSafeInteger(n) || !candidate || [current.y,current.mask,candidate.x,candidate.y,candidate.mask].some(a=>!a || a.length!==n)) fail('当前/候选预览事件数不一致');
    const mask=new Uint8Array(n), eventIndices=[];
    let loX=Infinity,hiX=-Infinity,loY=Infinity,hiY=-Infinity;
    for (let i=0;i<n;i++) if (current.mask[i] && candidate.mask[i] && [current.x[i],current.y[i],candidate.x[i],candidate.y[i]].every(Number.isFinite)) {
      mask[i]=1;eventIndices.push(i);
      loX=Math.min(loX,current.x[i],candidate.x[i]);hiX=Math.max(hiX,current.x[i],candidate.x[i]);
      loY=Math.min(loY,current.y[i],candidate.y[i]);hiY=Math.max(hiY,current.y[i],candidate.y[i]);
    }
    if (!eventIndices.length) fail('当前/候选没有共同的有限事件可预览');
    const range=(lo,hi)=>{const pad=(hi/2-lo/2)*.1 || Math.max(1,Math.abs(lo)*.05);return [Number.isFinite(lo-pad)?lo-pad:lo,Number.isFinite(hi+pad)?hi+pad:hi];};
    const median=a=>{const v=eventIndices.map(i=>a[i]).sort((a,b)=>a-b),m=v.length>>1;return v.length%2?v[m]:v[m-1]/2+v[m]/2;};
    const medians={current:[median(current.x),median(current.y)],candidate:[median(candidate.x),median(candidate.y)]};
    return {current:{x:current.x,y:current.y,mask},candidate:{x:candidate.x,y:candidate.y,mask},eventIndices,
      xRange:range(loX,hiX),yRange:range(loY,hiY),medians,excluded:n-eventIndices.length,total:n};
  }

  const template = `
<form id="comp-form" novalidate>
  <h2 id="comp-title">补偿设置</h2>
  <p id="comp-group" class="comp-group"></p>
  <p id="comp-current" class="form-hint"></p>
  <p id="comp-scope" class="form-hint">设置应用于当前分组的所有样本；其他组独立。原始 FCS 和内嵌事件不被改写，不上传数据。</p>
  <div class="field-pair">
    <label for="comp-data-state">输入数据状态<select id="comp-data-state" autofocus data-comp-edit>
      <option value="uncompensated">尚未补偿（uncompensated）</option>
      <option value="already_compensated">数据已补偿（already_compensated）</option>
    </select></label>
    <label for="comp-mode">补偿模式<select id="comp-mode" aria-describedby="comp-mode-note" data-comp-edit>
      <option value="none">不再补偿 / 不启用（none）</option>
      <option value="embedded">各来源的内嵌 SPILL（embedded）</option>
      <option value="custom">自定义矩阵（custom）</option>
    </select></label>
  </div>
  <p id="comp-mode-note" class="form-hint">已补偿数据只允许 none。是否已补偿需依据采集 / 导出记录确认，不能凭负值推断。</p>
  <p id="comp-unused" class="comp-warning" role="status" hidden></p>
  <section id="comp-custom" aria-labelledby="comp-custom-title" hidden>
    <h3 id="comp-custom-title">自定义矩阵草稿</h3>
    <p class="form-hint">直接在下表输入百分数。未编辑单元格保留原始完整系数精度；空白或未完成数字不会补零。导入文件的 detectors 必须精确使用实际 PnN，matrix 仍使用系数（0.01 = 1%）。</p>
    <div class="comp-import-actions"><button id="comp-copy-embedded" type="button" data-comp-edit>复制当前来源内嵌矩阵</button>
      <label for="comp-file">读取本地矩阵文件<input id="comp-file" type="file" accept=".json,application/json" data-comp-edit></label></div>
    <p id="comp-draft-error" class="form-error" aria-live="polite"></p>
  </section>
  <section class="comp-matrix-section" aria-labelledby="comp-matrix-title">
    <h3 id="comp-matrix-title">矩阵（百分数）</h3>
    <label class="comp-confirm-label" for="comp-heat"><input id="comp-heat" type="checkbox" checked>柔和三色热图：负值淡紫，零值近白，正值青绿；对角线参与同一色标</label>
    <label id="comp-matrix-source-label" for="comp-matrix-source">查看来源<select id="comp-matrix-source" data-comp-edit></select></label>
    <p id="comp-matrix-note" class="form-hint"></p>
    <div id="comp-matrix" class="comp-matrix-scroll" tabindex="0" aria-label="补偿矩阵，百分数输入"></div>
  </section>
  <section class="comp-impact-section" aria-labelledby="comp-impact-title">
    <h3 id="comp-impact-title">应用影响</h3>
    <p id="comp-impact"></p>
    <p class="form-hint">草稿不改变方案。选中矩阵格后，预览 X 为行源通道、Y 为列目标通道。默认只预览当前样品与当前行/列；需要时再勾选“全部样品”或“全部通道对”。快速预览按每个物理来源固定抽取最多 3000 个内嵌事件（seed 42），同格未补偿 / 候选共享有限事件与范围。应用仍校验全部内嵌事件；图不改变正式统计或门。</p>
    <div class="comp-preview-actions"><label class="comp-preview-toggle"><input id="comp-all-pairs" type="checkbox" data-comp-edit>全部通道对</label>
      <label class="comp-preview-toggle"><input id="comp-all-samples" type="checkbox" data-comp-edit>全部样品</label>
      <label id="comp-preview-sample-label" class="comp-preview-sample" for="comp-preview-sample">预览样品<select id="comp-preview-sample" data-comp-edit></select></label>
      <button id="comp-refit" type="button" data-comp-edit>重新适配预览范围</button>
      <button id="comp-apply" class="primary" type="submit">应用至当前组</button></div>
    <div id="comp-overview"></div>
  </section>
  <details id="comp-auto" class="comp-auto-section">
    <summary>从指定组的单染对照计算候选 S</summary>
    <p class="form-hint">门控中位数差法：S[i][j] = (med阳_j − med阴_j) / (med阳_i − med阴_i)。仅用未补偿 raw 线性值；本功能不是 AutoSpill，不做光谱解混，也未实现 SSM。缺行、可信阴性不足或低分离时阻止生成；负系数原值保留并提示复核。</p>
    <label for="comp-control-group">已有对照组<select id="comp-control-group" data-comp-edit></select></label>
    <p class="form-hint">先在该组已有门中指定互斥的阳性与阴性群体。可使用同管阴性；只有无合适管内阴性时才需要另选未染参照。每个目标荧光检测器都必须有完整对照行，不能用单位行补缺失。明确选择目标实际 PnN，不按文件名猜主检测器。</p>
    <label for="comp-auto-detectors">目标检测器（实际 PnN，可多选）<select id="comp-auto-detectors" multiple size="5" data-comp-edit></select></label>
    <button id="comp-auto-map" type="button" data-comp-edit>按检测器建立映射表</button>
    <div id="comp-auto-mapping" class="comp-auto-mapping"></div>
    <div class="field-pair"><label for="comp-auto-min">每群最少事件（工程阈值）<input id="comp-auto-min" type="number" min="3" step="1" value="100" data-comp-edit></label>
      <label for="comp-auto-separation">最小稳健分离（工程阈值）<input id="comp-auto-separation" type="number" min="0.01" step="0.1" value="3" data-comp-edit></label></div>
    <p class="form-hint">稳健分离 = 主通道阳阴中位数差 / 两群较大的 (P84−P16)/2。默认 100 / 3 是工程保护值，非通用生物学合格标准；零宽度群体报告为常量，不伪造置信区间。矩阵数值条件数上限为 10⁶。</p>
    <label class="comp-confirm-label" for="comp-auto-settings"><input id="comp-auto-settings" type="checkbox" data-comp-edit>我依据采集记录确认传统流式、尚未补偿、染料/串联批次适用，所有对照与目标组的仪器、采集增益/电压及线性范围一致。缺失元数据不能视为自动验证通过。</label>
    <button id="comp-auto-calculate" type="button" data-comp-edit>计算供审阅的候选矩阵</button>
    <p id="comp-auto-status" role="status" aria-live="polite"></p>
    <div id="comp-auto-result" class="comp-auto-result"></div>
    <label class="comp-confirm-label" for="comp-auto-review"><input id="comp-auto-review" type="checkbox" data-comp-edit>我已审阅每行的对照、阳阴事件数、中位数差、负系数及限制；将候选送入草稿，随后仍需显式应用。</label>
    <button id="comp-auto-use" type="button" data-comp-edit disabled>把已审阅候选送入自定义草稿</button>
  </details>
  <p id="comp-progress" role="status" aria-live="polite"></p>
  <div id="comp-error" class="form-error" role="alert" tabindex="-1" hidden><p id="comp-error-summary"></p><ul id="comp-sample-errors"></ul></div>
  <div class="dialog-actions"><button id="comp-cancel" type="button">取消</button></div>
</form>`;

  function create(options) {
    for (const key of ['getState', 'getSample', 'getEntries', 'getGroupId', 'validate', 'commitPlan']) {
      if (typeof options?.[key] !== 'function') fail('FacsCompensation.create 需要 ' + key + ' 回调');
    }
    const document = options.document || root.document;
    if (!document?.body) fail('补偿设置需要 document.body');
    let dialog = document.getElementById('compensation-dialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'compensation-dialog';
      document.body.appendChild(dialog);
    } else if (String(dialog.tagName).toLowerCase() !== 'dialog') fail('compensation-dialog 必须是原生 dialog');
    if (dialog.open) dialog.close();
    dialog.classList.add('compensation-dialog');
    dialog.setAttribute('aria-labelledby', 'comp-title');
    dialog.setAttribute('aria-describedby', 'comp-scope');
    dialog.innerHTML = template; // Static markup only; all user values use textContent or escape().
    const refs = {};
    for (const key of ['form', 'group', 'scope', 'current', 'data-state', 'mode', 'unused', 'custom', 'copy-embedded', 'file',
      'draft-error', 'matrix-source-label', 'matrix-source', 'matrix-note', 'matrix', 'impact',
      'progress', 'error', 'error-summary', 'sample-errors', 'cancel', 'apply', 'heat', 'overview', 'all-pairs', 'all-samples', 'preview-sample', 'preview-sample-label', 'refit',
      'auto', 'control-group', 'auto-detectors', 'auto-map', 'auto-mapping', 'auto-min',
      'auto-separation', 'auto-settings', 'auto-calculate', 'auto-status', 'auto-result', 'auto-review', 'auto-use']) {
      refs[key] = dialog.querySelector('#comp-' + key);
      if (!refs[key]) fail('缺少补偿界面节点：comp-' + key);
    }
    const editFields = Array.from(dialog.querySelectorAll('[data-comp-edit]'));
    const clock = document.defaultView || root;
    let session = null, serial = 0, importSerial = 0, returnFocus = null, previewSerial = 0, previewTimer = null, autoSerial = 0;
    const estimator = () => root.FacsAutoComp;
    const groups = () => typeof options.getGroups === 'function' ? options.getGroups() : options.getState().workspace?.groups || [];
    const physical = entry => typeof options.getSampleById === 'function' ? options.getSampleById(entry.sourceId ?? entry.id) || entry : entry;
    const allEntries = () => options.getEntries();
    const sourceMetadata = source => ({id:source?.id,sourceId:source?.sourceId,source:source?.source,channels:source?.channels,
      spillover:source?.spillover,event_count:source?.event_count,total_count:source?.total_count,representation:source?.representation,acquisition:source?.acquisition});
    const dark = () => options.getState().ui?.theme === 'dark' || (options.getState().ui?.theme !== 'light' && !!root.matchMedia?.('(prefers-color-scheme: dark)').matches);
    let matrixView = null;
    const overview = typeof options.request === 'function' && Sheet ? Sheet.create({container:refs.overview,request:options.request,dark,channelColor:Matrix.channelColor,
      formatAxisLabel:(sample,plan,pnn,opts)=>root.FacsDisplayLabels?.axisLabel?.(sample,plan,pnn,opts) || pnn,
      isCurrent:()=>!!session && !session.invalid && dialog.open && sameContext(session.context) && (!session.overviewKey || session.overviewKey===draftKey())}) : null;
    const dialogEnhancement = root.FacsDialogs?.enhance?.(dialog,{onDismiss:close});
    const inform = (message, error = false) => { if (typeof options.notify === 'function') options.notify(message, error); };

    function entriesFor(groupId) {
      const entries = options.getEntries();
      if (!Array.isArray(entries)) fail('getEntries 必须返回含物理通道和矩阵元数据的样本数组');
      return entries.filter(entry => entry.groupId === undefined || entry.groupId === groupId);
    }
    function entryKey(entries) {
      return signature(entries.map(e => ({id:e.id, sourceId:e.sourceId ?? e.id, groupId:e.groupId, name:e.name,
        metadata:sourceMetadata(physical(e))})));
    }
    const scope = () => options.getScopes?.() ?? {gates:true,compensation:true};
    function targets(entries,shared,sampleId) {
      return shared ? entries : entries.filter(e=>e.id===sampleId);
    }
    function capture() {
      const state = options.getState(), groupId = options.getGroupId();
      if (!record(state?.plan) || groupId === undefined || groupId === null) fail('当前分组或方案不可用');
      const mode=scope(), shared=mode.compensation, sampleId=options.getSample()?.id;
      const entries=targets(entriesFor(groupId),shared,sampleId);
      return {stateIdentity:state, planIdentity:state.plan, groupId, shared, planSignature:signature(state.plan),
        scopeSignature:signature([mode, shared && !mode.gates && options.getEntryPlan ? entries.map(e=>options.getEntryPlan(e)) : null]),
        entrySignature:entryKey(entries), sampleId, dialogToken:session?.token};
    }
    function sameContext(context) {
      try {
        const current = capture();
        return current.stateIdentity === context.stateIdentity && current.planIdentity === context.planIdentity &&
          current.groupId === context.groupId && current.planSignature === context.planSignature && current.scopeSignature===context.scopeSignature &&
          current.entrySignature === context.entrySignature && current.sampleId === context.sampleId &&
          (!session?.generatedDraft || (sameAutoContext(session.generatedDraft.context) && session.generatedDraft.key===autoKey()));
      } catch { return false; }
    }
    function draftKey() {
      return signature([refs['data-state'].value, refs.mode.value, session?.draft?.key(), session?.draftError]);
    }
    function live(owner, context, draft) {
      return session === owner && !owner.invalid && dialog.open && owner.token === context.dialogToken &&
        sameContext(context) && (draft === undefined || draftKey() === draft);
    }
    function controls() {
      const locked = !session || session.busy || session.autoBusy || session.invalid;
      for (const field of [...editFields,...(session?.autoFields || [])]) field.disabled = !!locked;
      refs['auto-use'].disabled = !!locked || !session?.autoResult?.valid || !refs['auto-review'].checked;
      refs['auto-calculate'].disabled = !!locked || typeof options.request !== 'function' || !estimator();
      refs['all-pairs'].disabled = !!locked || !overview;
      refs.refit.disabled = !!locked || !overview;
      refs['all-pairs'].checked = session?.viewMode === 'all';
      refs['all-samples'].disabled = !!locked || !overview || !session?.context.shared;
      refs['all-samples'].checked = !!session?.previewAllSamples;
      fillPreviewSamples();
      for (const option of Array.from(refs.mode.options)) {
        option.disabled = refs['data-state'].value === 'already_compensated' && option.value !== 'none';
      }
      const selectedSource = session?.sources.find(source=>source.id===refs['matrix-source'].value);
      refs['copy-embedded'].disabled = locked || refs['data-state'].value === 'already_compensated' || !record(selectedSource?.sample?.spillover);
      matrixView?.setDisabled(locked || refs['data-state'].value === 'already_compensated');
      refs.apply.disabled = locked || session.loading || !session.changed;
      refs.form.setAttribute('aria-busy', String(!!session?.busy || !!session?.autoBusy || !!session?.loading));
    }
    // The preview grid shows one logical entry by default; "全部样品" widens it to
    // the whole group. The picker follows the sample chosen here, not the app's.
    function fillPreviewSamples() {
      const select = refs['preview-sample'], label = refs['preview-sample-label'];
      const entries = session?.entries || [];
      const all = !!session?.previewAllSamples;
      label.hidden = !session || all || entries.length < 2;
      const ids = entries.map(entry => entry.id).join('\u0000');
      if (select.dataset.ids !== ids) {
        select.replaceChildren();
        for (const entry of entries) {
          const option = document.createElement('option');
          option.value = entry.id;
          option.textContent = entry.name || entry.id;
          select.appendChild(option);
        }
        select.dataset.ids = ids;
      }
      const chosen = entries.some(entry => entry.id === session?.previewSampleId) ? session.previewSampleId : entries[0]?.id || '';
      if (chosen && select.value !== chosen) select.value = chosen;
      if (session && chosen) session.previewSampleId = chosen;
    }
    function clearErrors() {
      refs.error.hidden = true;
      refs['error-summary'].textContent = '';
      refs['sample-errors'].replaceChildren();
    }
    function showError(message, failures = [], focus = true) {
      refs.error.hidden = false;
      refs['error-summary'].textContent = message;
      refs['sample-errors'].replaceChildren();
      for (const failure of failures) {
        const li = document.createElement('li');
        li.textContent = failure;
        refs['sample-errors'].appendChild(li);
      }
      if (focus) refs.error.focus();
    }
    function stale(owner) {
      if (session !== owner || !dialog.open) return;
      owner.invalid = true;
      owner.busy = false;
      owner.loading = false;
      owner.autoBusy = false;
      ++previewSerial; ++autoSerial;
      if (previewTimer !== null) { clock.clearTimeout(previewTimer); previewTimer = null; }
      overview?.clear('上下文已变化，预览已作废。');
      refs.progress.textContent = '';
      showError('分组、样本、方案或输入已变化；此次修改未应用。请关闭后重新打开补偿设置。', [], false);
      controls();
    }
    function sources(entries) {
      const byId = new Map();
      for (const entry of entries) {
        const id = entry.sourceId ?? entry.id;
        if (typeof id !== 'string' || !id) fail('样本缺少物理 sourceId：' + (entry.name || entry.id || '未命名'));
        if (!byId.has(id)) byId.set(id, {id, sample:entry, names:[]});
        byId.get(id).names.push(entry.name || entry.id || id);
      }
      return Array.from(byId.values());
    }
    function selection() {
      const value = {data_state:refs['data-state'].value, mode:refs.mode.value};
      if (value.mode === 'custom') {
        if (session.draftError) fail(session.draftError);
        if (!session.draft) fail('请读取矩阵文件、复制内嵌矩阵或先计算单染候选');
        value.matrix = session.draft.snapshot();
      }
      return value;
    }
    function setDraft(spec) {
      session.draft = Matrix.createDraft(validateMatrix(spec,session.sample?.channels));
      session.draftError = '';
    }
    function preview() {
      const owner=session, mode=refs.mode.value, source=owner.sources.find(source=>source.id===refs['matrix-source'].value);
      refs['matrix-source-label'].hidden=owner.sources.length<2;
      refs['draft-error'].textContent=owner.draftError || '';
      matrixView?.dispose();matrixView=null;refs.matrix.replaceChildren();
      try {
        let draft=mode==='custom'?owner.draft:null;
        if(mode!=='custom' && source?.sample?.spillover){
          const metadata=validateMatrix(source.sample.spillover,source.sample.channels);
          metadata.provenance={method:'embedded-source-metadata',sourceId:source.id,sourceSignature:signature(sourceMetadata(source.sample))};
          draft=Matrix.createDraft(metadata);
        }
        if(!draft){refs['matrix-note'].textContent=mode==='custom'?'请先导入或复制一个完整矩阵。':'此来源没有内嵌 SPILL。'+(mode==='embedded'?'应用时将拒绝该来源并列出错误。':'当前不应用补偿矩阵。');return;}
        const enabled=refs['data-state'].value!=='already_compensated';
        refs['matrix-note'].textContent=(mode==='custom'?'自定义私有草稿':'来源：'+source.names.join('、'))+
          (mode==='none'?'；仅查看来源元数据，此矩阵不会应用。':(owner.context.shared?'；应用前逐一校验当前组全部物理来源。':'；仅校验并写入当前样本。'))+
          (enabled?' 编辑任一单元格会生成自定义草稿；源矩阵不改变。显示两位小数，未编辑值保留完整精度。':' 输入已补偿，矩阵仅查看；拒绝二次补偿。')+
          (source?.sample?.spilloverRestricted?.dropped?.length?' 内嵌 SPILL 原含未导入通道 '+source.sample.spilloverRestricted.dropped.join('、')+'，已按保留检测器取子矩阵；该通道的串色无法扣除。':'');
        if(!owner.focusPnN){owner.focusPnN=draft.detectors[0];owner.selectedTargetPnN=draft.detectors[1] || draft.detectors[0];owner.viewMode='focus';}
        const channelMetadata=Object.fromEntries((source?.sample?.channels||owner.sample?.channels||[]).filter(ch=>ch&&typeof ch.pnn==='string').map(ch=>[ch.pnn,ch]));
        matrixView=Matrix.mount(refs.matrix,{draft,channelMetadata,heat:refs.heat.checked,dark:dark(),disabled:!enabled || owner.busy || owner.autoBusy || owner.invalid,
          selected:{sourcePnN:owner.focusPnN,targetPnN:owner.selectedTargetPnN},onSelect:cell=>selectPreview(owner,cell),onChange:()=>{
          if(session!==owner || owner.busy || owner.autoBusy || owner.invalid || refs['data-state'].value==='already_compensated')return;
          owner.draft=draft;owner.draftError='';refs.mode.value='custom';
          if(owner.generatedDraft)owner.generatedDraft.signature=null;
          edited(false);
        }});
      }catch(error){refs['matrix-note'].textContent='尚无可用矩阵；不会用零替代无效值。 '+textOf(error);refs['draft-error'].textContent=textOf(error);}
    }
    function option(select, value, text) {
      const item=document.createElement('option');item.value=value;item.textContent=text;select.appendChild(item);
    }
    function previewSelection(owner=session) {
      return {focusPnN:owner.focusPnN,selectedTargetPnN:owner.selectedTargetPnN,viewMode:owner.viewMode};
    }
    function selectPreview(owner,cell) {
      if(session!==owner || owner.busy || owner.autoBusy || owner.invalid || !dialog.open)return;
      if(!sameContext(owner.context)){stale(owner);return;}
      const sameFocus=owner.focusPnN===cell.sourcePnN && owner.viewMode==='focus';
      const sameTarget=owner.selectedTargetPnN===cell.targetPnN;
      owner.focusPnN=cell.sourcePnN;owner.selectedTargetPnN=cell.targetPnN;owner.viewMode='focus';
      controls();
      if(sameFocus && sameTarget)return;
      if(sameFocus){
        // Target identity changes presentation only. In-flight work keeps the latest
        // selection; an existing debounce reads this session when it dispatches.
        const applied=overview?.setSelection?.(previewSelection(owner));
        if(applied || previewTimer!==null || (owner.overviewKey===draftKey() && owner.overviewFocusPnN===owner.focusPnN && owner.overviewViewMode===owner.viewMode))return;
      }
      schedulePreview();
    }
    function schedulePreview({refit=false}={}) {
      const owner=session,generation=++previewSerial;
      if(previewTimer!==null){clock.clearTimeout(previewTimer);previewTimer=null;}
      if(!owner || owner.invalid)return;
      owner.previewRefit=!!owner.previewRefit || refit;
      if(!overview){refs.overview.textContent='当前宿主未提供全组预览接口。矩阵草稿尚未应用。';return;}
      const key=draftKey();let currentPlan,candidatePlan;
      try{
        // The left pane is a fixed baseline: always the same events without any
        // compensation matrix, even when the group already has compensation applied.
        const selected=owner.previewAllSamples ? null : owner.entries.find(e=>e.id===owner.previewSampleId);
        const previewPlan=selected && !scope().gates && options.getEntryPlan
          ? options.getEntryPlan(selected) || owner.context.planIdentity : owner.context.planIdentity;
        currentPlan=clone(previewPlan);currentPlan.compensation='none';
        candidatePlan=deriveCandidate(previewPlan,selection(),selected?.channels ?? owner.sample?.channels);
      }catch(error){
        overview.setPending('草稿尚未有效：'+textOf(error)+'。保留上次有效预览与说明，未应用。');
        return;
      }
      overview.setPending('正在更新快速预览；保留上次有效图与说明，尚未应用。');
      previewTimer=clock.setTimeout(async()=>{
        previewTimer=null;
        if(session!==owner || generation!==previewSerial || !dialog.open || owner.invalid || !sameContext(owner.context) || key!==draftKey())return;
        try{
          owner.overviewKey=key;owner.overviewFocusPnN=owner.focusPnN;owner.overviewViewMode=owner.viewMode;
          const refit=!!owner.previewRefit;owner.previewRefit=false;
          const entries = owner.previewAllSamples ? owner.entries
            : owner.entries.filter(entry => entry.id === owner.previewSampleId).slice(0, 1);
          await overview.update({entries:entries.length ? entries : owner.entries.slice(0, 1),currentPlan,candidatePlan,...previewSelection(owner),preview:{mode:'sampled',maxEvents:3000,seed:42},refit});
        }catch(error){if(session===owner && generation===previewSerial)overview.setPending('分布预览不可用：'+textOf(error)+'；保留上次有效预览，未应用。');}
      },80);
    }
    function autoContext(groupId) {
      const group=groups().find(g=>g.id===groupId);
      if(!group || !record(group.plan)) fail('对照组不存在或缺少方案');
      return {groupId,group,plan:group.plan,planSignature:signature(group.plan),entries:entryKey(entriesFor(groupId))};
    }
    function sameAutoContext(context) {
      try {const current=autoContext(context.groupId);return current.group===context.group && current.plan===context.plan && current.planSignature===context.planSignature && current.entries===context.entries;} catch {return false;}
    }
    const selectedDetectors=()=>Array.from(refs['auto-detectors'].options).filter(option=>option.selected).map(option=>option.value);
    function autoKey() {
      return signature([refs['control-group'].value,selectedDetectors(),refs['auto-min'].value,refs['auto-separation'].value,refs['auto-settings'].checked,
        (session?.mappings || []).map(row=>[row.primary,row.positive.value,row.positiveGate.value,row.negative.value,row.negativeGate.value,row.confirm.checked])]);
    }
    function clearAuto() {
      ++autoSerial;
      if(!session) return;
      session.autoResult=null;refs['auto-review'].checked=false;refs['auto-result'].replaceChildren();refs['auto-status'].textContent='映射或设置已变化；请重新计算并审阅。';controls();
    }
    function buildMappings() {
      const owner=session;if(!owner || owner.busy || owner.autoBusy || owner.invalid)return;
      clearAuto();refs['auto-mapping'].replaceChildren();owner.mappings=[];owner.autoFields=[];
      try {
        const detectors=selectedDetectors();
        validateMatrix({detectors,matrix:detectors.map((_,i)=>detectors.map((_,j)=>i===j?1:0))},owner.sample.channels);
        const group=groups().find(g=>g.id===refs['control-group'].value);
        if(!group)fail('请指定已有单染对照组');
        const entries=entriesFor(group.id), gates=(group.plan?.gates || []).filter(g=>!g.ui_internal);
        if(!entries.length)fail('对照组没有分析条目');
        for(const primary of detectors) {
          const holder=document.createElement('fieldset'),legend=document.createElement('legend');legend.textContent='主检测器 '+primary;holder.appendChild(legend);
          const row={primary};
          for(const [key,label,choices] of [['positive','单染阳性来源',entries],['positiveGate','阳性门',[{id:'root',name:'全部事件'},...gates]],
            ['negative','阴性 / 未染参照来源',entries],['negativeGate','阴性门',[{id:'root',name:'全部事件'},...gates]]]) {
            const field=document.createElement('label'),select=document.createElement('select');field.textContent=label;
            select.setAttribute('aria-label',primary+' '+label);option(select,'','请明确选择');
            for(const choice of choices)option(select,choice.id,choice.name || choice.id);
            select.value='';field.appendChild(select);holder.appendChild(field);row[key]=select;owner.autoFields.push(select);
            select.addEventListener('change',()=>{if(session===owner && !owner.autoBusy && !owner.busy)clearAuto();});
          }
          const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';label.className='comp-confirm-label';
          label.textContent='我确认上述群体分别是本染料阳性和可信阴性，阳阴背景/自荧光可比，均在线性未饱和范围内。';label.appendChild(check);holder.appendChild(label);
          row.confirm=check;owner.autoFields.push(check);check.addEventListener('change',()=>{if(session===owner && !owner.autoBusy && !owner.busy)clearAuto();});
          owner.mappings.push(row);refs['auto-mapping'].appendChild(holder);
        }
        owner.autoDetectors=detectors.slice();owner.mappingSignature=signature([group.id,selectedDetectors()]);
        refs['auto-status'].textContent='已列出 '+detectors.length+' 行；每行明确选择来源、阳性门及合适阴性门 / 未染参照。不自动选择低峰。';
      } catch(error){refs['auto-status'].textContent='无法建立映射：'+textOf(error);}
      controls();
    }
    async function calculateAuto() {
      const owner=session;if(!owner || owner.busy || owner.autoBusy || owner.invalid)return;
      clearAuto();const token=++autoSerial;
      let context,key;
      try {
        if(!sameContext(owner.context)){stale(owner);return;}
        if(!estimator() || typeof options.request!=='function')fail('宿主未提供自动补偿模块 / 原始事件接口');
        if(refs['data-state'].value!=='uncompensated')fail('已补偿输入不能估计/再次应用补偿');
        if(owner.mappingSignature!==signature([refs['control-group'].value,selectedDetectors()]) || !owner.mappings?.length)fail('检测器 / 对照组已变化，请重新建立映射表');
        context=autoContext(refs['control-group'].value);key=autoKey();
        if(dataState(context.plan)!=='uncompensated')fail('所选对照组声明数据已补偿；不能作为 raw 单染输入');
        if(!refs['auto-settings'].checked)fail('请依据采集记录确认仪器、设置、数据状态及染料适用性');
        for(const row of owner.mappings) if(!row.positive.value || !row.positiveGate.value || !row.negative.value || !row.negativeGate.value || !row.confirm.checked)fail(row.primary+'：必须明确选择阳阴来源和门，并确认可信阴性 / 背景 / 线性范围');
        owner.autoBusy=true;controls();
        const isCurrent=()=>session===owner && dialog.open && !owner.invalid && token===autoSerial && sameContext(owner.context) && sameAutoContext(context) && key===autoKey();
        const controlsInput=[], cache=new Map();
        async function read(entryId,gate) {
          const entry=entriesFor(context.groupId).find(e=>e.id===entryId);if(!entry)fail('所选对照条目已失效');
          const sampleId=entry.sourceId ?? entry.id, cacheKey=signature([sampleId,gate]);
          if(cache.has(cacheKey))return cache.get(cacheKey);
          const result=await options.request('control-data',{sampleId,plan:clone(context.plan),gate,channels:owner.autoDetectors.slice()});
          if(!isCurrent())fail('对照组、方案、来源或映射已变化；过期计算已丢弃');
          if(result?.provenance?.sampleId!==sampleId || result?.provenance?.gate!==gate)fail('control-data 来源 / 门 provenance 与请求不匹配');
          cache.set(cacheKey,result);return result;
        }
        for(let i=0;i<owner.mappings.length;i++) {
          const row=owner.mappings[i];refs['auto-status'].textContent='读取 raw 对照 '+(i+1)+' / '+owner.mappings.length+'：'+row.primary;
          const positive=await read(row.positive.value,row.positiveGate.value),negative=await read(row.negative.value,row.negativeGate.value);
          controlsInput.push({primary:row.primary,positive,negative,confirmations:{credibleNegative:true,matchedBackground:true,linearRange:true}});
        }
        if(!isCurrent())fail('对照上下文已变化；过期计算已丢弃');
        const result=estimator().estimate({detectors:owner.autoDetectors,controls:controlsInput,targets:owner.sources.map(s=>({...physical(s.sample),sampleId:s.id})),settingsConfirmed:refs['auto-settings'].checked,
          parameters:{minEvents:Number(refs['auto-min'].value),minSeparation:Number(refs['auto-separation'].value)}});
        if(!isCurrent())return;
        result.provenance.controlGroup={id:context.groupId,planSignature:context.planSignature,entrySignature:context.entries};
        result.provenance.createdUtc=new Date().toISOString();
        owner.autoResult=result;owner.autoContext=context;owner.autoKey=key;
        refs['auto-result'].innerHTML=(result.matrix?matrixMarkup({detectors:result.detectors,matrix:result.matrix},{heat:refs.heat.checked,dark:dark()}):'')+
          '<table class="comp-matrix"><caption>逐行审阅（仅这些对照上的诊断，不代表独立验证）</caption><thead><tr><th scope="col">主 PnN</th><th scope="col">阳 / 阴事件数</th><th scope="col">主通道 Δmedian</th><th scope="col">稳健分离</th><th scope="col">状态 / 问题</th></tr></thead><tbody>'+
          result.rows.map(d=>'<tr><th scope="row">'+escape(d.primary)+'</th><td>'+escape(d.positiveCount ?? '—')+' / '+escape(d.negativeCount ?? '—')+'</td><td>'+escape(d.primaryDifference ?? '—')+'</td><td>'+escape(d.separation ?? '常量 / 不可用')+'</td><td>'+escape([...d.errors,...d.warnings].join('；') || '需用户审阅')+'</td></tr>').join('')+'</tbody></table>'+result.rows.map(d=>'<details><summary>'+escape(d.primary)+'：群体中位数与补偿后观察</summary><p>'+escape('阳性 '+(d.positive?.sampleId || '未知')+' / '+(d.positive?.gate || '未知')+'；阴性 '+(d.negative?.sampleId || '未知')+' / '+(d.negative?.gate || '未知'))+'</p><pre>'+escape(JSON.stringify({detectors:result.detectors,positiveMedians:d.positiveMedians,negativeMedians:d.negativeMedians,compensatedMedianDifference:d.compensatedMedianDifference},null,2))+'</pre></details>').join('')+'<p>'+escape('cond∞(S) = '+(result.condition ?? '不可用'))+'</p><ul>'+
          [...result.errors,...result.warnings].map(t=>'<li>'+escape(t)+'</li>').join('')+'</ul>';
        refs['auto-status'].textContent=result.valid?'候选已计算，尚未应用。请审阅后勾选，再送入自定义草稿。':'已阻止生成可应用矩阵：'+result.errors.join('；');
      } catch(error) {if(session===owner && dialog.open && token===autoSerial){owner.autoResult=null;refs['auto-status'].textContent='未生成候选：'+textOf(error);}}
      finally {if(session===owner){owner.autoBusy=false;controls();}}
    }
    function useAuto() {
      const owner=session;if(!owner || owner.autoBusy || owner.busy || owner.invalid || !owner.autoResult?.valid || !refs['auto-review'].checked)return;
      if(!sameContext(owner.context) || !sameAutoContext(owner.autoContext) || owner.autoKey!==autoKey()){clearAuto();refs['auto-status'].textContent='对照上下文已变化，请重新计算。';return;}
      const result=owner.autoResult,spec={detectors:result.detectors,matrix:result.matrix,provenance:result.provenance};
      refs.mode.value='custom';refs['data-state'].value='uncompensated';setDraft(spec);
      owner.generatedDraft={signature:signature(spec),context:owner.autoContext,key:owner.autoKey};
      edited();refs['auto-status'].textContent='已审阅候选送入草稿；仍未应用。检查未补偿/候选分布并显式应用。';
    }
    function renderDraft(remount = true) {
      if (!session) return;
      refs.custom.hidden = refs.mode.value !== 'custom';
      const unused = refs.mode.value === 'none' && session.sources.some(source => source.sample.spillover != null);
      refs.unused.hidden = !unused;
      refs.unused.textContent = unused ? '所选范围存在内嵌 SPILL 来源元数据，但选择了 none：不应用矩阵。请核对数据状态与采集 / 导出记录，存在矩阵不代表已经补偿。' : '';
      let next;
      try {
        const value = selection();
        next = {data_state:value.data_state, compensation:selectionValue(value, session.sample?.channels)};
        session.changed = hasChanges(session.context.planIdentity, next);
      } catch (error) {
        session.changed = true; // Keep Apply reachable so the exact refusal is announced.
        refs.impact.textContent = '暂不能应用：' + textOf(error);
      }
      if (next) refs.impact.textContent = session.changed
        ? '将'+(session.context.shared ? '当前组 '+session.entries.length+' 个分析条目（'+session.sources.length+' 个物理来源）' :
          '当前样本「'+session.entries[0].name+'」（1 个分析条目）')+'从“'+describe(session.context.planIdentity)+'”改为“'+describe(next)+'”。保留各样本的门和变换。'
        : '与'+(session.context.shared?'当前组':'当前样本')+'已保存的补偿设置相同，无需应用。';
      if (remount) preview();
      else {
        try { selection(); refs['draft-error'].textContent = ''; }
        catch (error) { refs['draft-error'].textContent = textOf(error); }
      }
      schedulePreview();
      controls();
    }
    function edited(remount = true) {
      if (!session || session.busy || session.autoBusy || session.invalid) return;
      // A newer manual draft supersedes a pending file read immediately.
      if (session.loading) { ++importSerial; session.loading = false; refs.file.value = ''; }
      clearErrors();
      refs.progress.textContent = '';
      renderDraft(remount !== false);
    }
    function validationMessages(result) {
      if (result === true) return [];
      const messages = [];
      if (record(result?.errors)) for (const [key, value] of Object.entries(result.errors)) messages.push(key + '：' + textOf(value));
      else if (Array.isArray(result?.errors)) messages.push(...result.errors.map(textOf));
      else if (result?.errors) messages.push(textOf(result.errors));
      if (result?.error) messages.push(textOf(result.error));
      for (const row of result?.counts || []) if (row.error) messages.push((row.id || row.gate || '门') + '：' + textOf(row.error));
      if (result?.valid !== true && !messages.length) messages.push('引擎未确认此来源的方案有效');
      return Array.from(new Set(messages));
    }

    async function apply(event) {
      event.preventDefault();
      const owner = session;
      if (!owner || owner.busy || owner.autoBusy || owner.loading || owner.invalid || !dialog.open) return;
      clearErrors();
      if (!sameContext(owner.context)) { stale(owner); return; }
      let context, candidate, candidateKey, draft;
      try {
        context = Object.freeze({...capture(), dialogToken:owner.token}); // Fresh apply-time identity/group/plan/membership snapshot.
        candidate = deriveCandidate(context.planIdentity, selection(), owner.sample?.channels);
        if (!hasChanges(context.planIdentity, candidate)) {
          refs.progress.textContent = '设置未变化，无需应用。';
          owner.changed = false; controls(); return;
        }
        if (!owner.sources.length) fail('所选范围内没有可校验的样本，未应用补偿设置');
        candidateKey = signature(candidate);
        draft = draftKey();
        owner.busy = true; controls();
        const failures = [];
        // A shared compensation may be applied over several independent gate
        // trees for the same physical source. Validate each distinct pair.
        let jobs=owner.sources.map(source=>({source,plan:candidate}));
        if (context.shared && !scope().gates && options.getEntryPlan) {
          const unique=new Map();
          for (const entry of owner.entries) {
            const plan=deriveCandidate(options.getEntryPlan(entry),selection(),entry.channels);
            const key=signature([entry.sourceId,plan]);
            if (!unique.has(key)) unique.set(key,{source:{id:entry.sourceId,sample:entry,names:[]},plan});
            unique.get(key).source.names.push(entry.name);
          }
          jobs=Array.from(unique.values());
        }
        for (let i = 0; i < jobs.length; i++) {
          if (!live(owner, context, draft)) { stale(owner); return; }
          const {source,plan} = jobs[i], errors = [];
          refs.progress.textContent = '正在校验方案 ' + (i + 1) + ' / ' + jobs.length + '：' + source.names.join('、');
          if (candidate.compensation !== 'none') {
            try {
              if (!Array.isArray(source.sample.channels)) fail('缺少实际 PnN 通道元数据');
              if (candidate.compensation === 'embedded' && !record(source.sample.spillover)) fail('此来源缺少内嵌 SPILL 矩阵，不能使用 embedded');
              validateMatrix(candidate.compensation === 'embedded' ? source.sample.spillover : candidate.compensation, source.sample.channels);
            } catch (error) { errors.push(textOf(error)); }
          }
          // Even after a local metadata refusal, ask the engine about every distinct
          // physical source. A rank-deficient/non-finite inverse must fail there.
          try { errors.push(...validationMessages(await options.validate(source.id, plan))); }
          catch (error) { errors.push(textOf(error)); }
          if (!live(owner, context, draft)) { stale(owner); return; }
          if (signature(candidate) !== candidateKey) fail('校验回调改变了候选方案；未应用，请重新打开设置');
          if (errors.length) failures.push(source.names.join('、') + ' [' + source.id + ']：' + Array.from(new Set(errors)).join('；'));
        }
        if (!live(owner, context, draft)) { stale(owner); return; }
        if (failures.length) {
          refs.progress.textContent = '';
          showError('以下来源未通过校验，补偿设置没有应用。所有方案、门和统计均保持不变。', failures);
          return;
        }
        // Exactly one synchronous host commit; no state mutation or undo entry here.
        const committed = options.commitPlan(candidate, context);
        if (committed !== true) {
          showError('当前状态已变化或提交被拒绝；补偿未应用。请关闭后重新打开设置。');
          return;
        }
        close();
        refreshStatus();
        inform((context.shared?'补偿设置已应用至当前组。':'补偿设置仅应用至「'+owner.entries[0].name+'」。') + ((candidate.gates || []).length ? '门几何保持原样，请重新核对所有门。' : ''));
      } catch (error) {
        if (session === owner && dialog.open) {
          if (context && !live(owner, context, draft)) stale(owner);
          else showError(textOf(error));
        }
      } finally {
        if (session === owner && dialog.open) {
          owner.busy = false; controls();
        }
      }
    }

    function close() {
      const wasOpen = !!session || dialog.open;
      session = null; ++serial; ++importSerial; ++previewSerial; ++autoSerial;
      if (previewTimer!==null){clock.clearTimeout(previewTimer);previewTimer=null;}
      overview?.clear();matrixView?.dispose();matrixView=null;
      if (dialog.open) dialog.close();
      if (wasOpen && returnFocus?.isConnected !== false && typeof returnFocus?.focus === 'function') returnFocus.focus();
      return wasOpen;
    }
    function open() {
      if (session && dialog.open && !session.invalid && sameContext(session.context)) { refs['data-state'].focus(); return true; }
      close();
      try {
        const context = capture(), entries = targets(entriesFor(context.groupId),context.shared,context.sampleId);
        if (!entries.length) fail('请选择要设置补偿的样本');
        const sample = options.getSample();
        session = {token:++serial, context, entries:clone(entries.map(e => ({...sourceMetadata(physical(e)),id:e.id, sourceId:e.sourceId ?? e.id,
          groupId:e.groupId, name:e.name, channels:e.channels, spillover:e.spillover}))),
          sample:clone({id:sample?.id, sourceId:sample?.sourceId, channels:sample?.channels, spillover:sample?.spillover}),
          busy:false, autoBusy:false, loading:false, invalid:false, changed:false,mappings:[],autoFields:[],
          focusPnN:null,selectedTargetPnN:null,viewMode:'focus',previewRefit:false,previewAllSamples:false,previewSampleId:sample?.id ?? entries[0]?.id ?? null};
        context.dialogToken = session.token;
        session.sources = sources(session.entries);
        const group = context.stateIdentity.workspace?.groups?.find(group => group.id === context.groupId);
        refs.group.textContent = '当前分组：' + (group?.name || sample?.groupName || context.groupId) + ' · ' +
          (context.shared?'共享补偿 · '+entries.length+' 个分析条目':'逐样本补偿 · 仅 '+entries[0].name);
        refs.scope.textContent = (context.shared?'预览样品的选择不影响写入范围，提交时更新本组全部样本。':'仅预览、校验并修改当前条目，其他样本的补偿保持不变。')+
          (context.shared&&!scope().gates?'单个样本用自身变换预览，全部样本用当前样本的统一坐标预览。提交后各样本的门和变换保持不变。':'')+
          '原始 FCS 和内嵌事件保持不变，所有操作在本机完成。';
        refs.apply.textContent = context.shared?'应用至当前组':'仅应用到当前样本';
        refs.current.textContent = '已保存：' + describe(context.planIdentity);
        refs['data-state'].value = dataState(context.planIdentity);
        refs.mode.value = modeOf(context.planIdentity);
        session.draft=null;session.draftError='';
        if(record(compensation(context.planIdentity)))setDraft(compensation(context.planIdentity));
        refs.file.value = ''; refs.progress.textContent = '';
        refs['matrix-source'].replaceChildren();
        for (const source of session.sources) {
          const option = document.createElement('option');
          option.value = source.id; option.textContent = source.names.join('、');
          refs['matrix-source'].appendChild(option);
        }
        const activeSource = sample?.sourceId ?? sample?.id;
        refs['matrix-source'].value = session.sources.some(source => source.id === activeSource) ? activeSource : session.sources[0]?.id || '';
        refs.heat.checked=true;
        refs['control-group'].replaceChildren();option(refs['control-group'],'','请指定已有对照组');
        for(const g of groups())option(refs['control-group'],g.id,g.name || g.id);
        refs['control-group'].value='';refs['auto-mapping'].replaceChildren();refs['auto-result'].replaceChildren();
        refs['auto-detectors'].replaceChildren();
        for(const channel of sample?.channels || []){
          // Show the marker ($PnS) beside the exact detector ($PnN): a Thermo/
          // Attune export names the detector BL1-A, so PnN alone is unreadable.
          option(refs['auto-detectors'],channel.pnn,Matrix.channelDisplayName(channel.pnn,channel));
          const item=Array.from(refs['auto-detectors'].options).slice(-1)[0];
          item.selected=! /^(FSC|SSC|Time)(?:$|[-_\s])/i.test(channel.pnn);
        }
        refs['auto-min'].value='100';refs['auto-separation'].value='3';refs['auto-settings'].checked=false;refs['auto-review'].checked=false;
        refs['auto-status'].textContent=estimator() && typeof options.request==='function'?'请选择已有单染对照组，再建立逐检测器映射。':'当前宿主未提供自动补偿模块 / raw 事件接口。';
        clearErrors();
        returnFocus = document.activeElement || document.getElementById('comp-status');
        dialog.showModal(); dialogEnhancement?.reset?.(); renderDraft(); refs['data-state'].focus();
        return true;
      } catch (error) {
        close(); inform('无法打开补偿设置：' + textOf(error), true); return false;
      }
    }
    function refreshStatus() {
      const state = options.getState(), groupId = options.getGroupId(), shared=scope().compensation;
      const entries=targets(entriesFor(groupId),shared,state?.ui?.sampleId), target=shared?'当前组':'当前样本';
      const unused = compensation(state.plan) === 'none' && entries.some(entry => entry.spillover != null);
      const status = document.getElementById('comp-status');
      if (status) {
        const fullState=describe(state.plan)+(unused?' · 有矩阵未启用：来源含 SPILL 元数据，当前 none 不应用矩阵，请核对补偿与数据状态':'');
        status.textContent = '补偿设置';
        status.classList.toggle('comp-warning', unused);
        status.setAttribute('aria-haspopup', 'dialog');
        status.setAttribute('aria-controls', 'compensation-dialog');
        status.setAttribute('aria-label', '补偿设置，打开'+target+'补偿设置');
        status.setAttribute('aria-description', fullState);
        status.title = fullState+'；查看或修改'+target+'补偿、数据状态及矩阵';
      }
      if (session && dialog.open && !sameContext(session.context)) stale(session);
      return {groupId, text:describe(state.plan), warning:unused};
    }

    refs.form.addEventListener('submit', apply);
    refs.cancel.addEventListener('click', close);
    if(!dialogEnhancement)dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('close', () => {
      // Native close events are queued: an old close must not invalidate a reopened dialog.
      if (!dialog.open && session) { session = null; ++serial; ++importSerial; ++previewSerial; ++autoSerial;if(previewTimer!==null){clock.clearTimeout(previewTimer);previewTimer=null;}overview?.clear();matrixView?.dispose();matrixView=null; }
    });
    refs['data-state'].addEventListener('change', edited);
    refs.mode.addEventListener('change', edited);
    refs['matrix-source'].addEventListener('change', () => {
      if(session && !session.busy && !session.autoBusy && !session.invalid){
        const before=signature(previewSelection());preview();controls();
        if(before!==signature(previewSelection()))schedulePreview();
      }
    });
    refs.heat.addEventListener('change',()=>{if(session && !session.invalid)preview();});
    refs['all-pairs'].addEventListener('change',()=>{
      if(!session || session.busy || session.autoBusy || session.invalid)return;
      session.viewMode=refs['all-pairs'].checked?'all':'focus';controls();schedulePreview();
    });
    refs['all-samples'].addEventListener('change',()=>{
      if(!session || session.busy || session.autoBusy || session.invalid)return;
      session.previewAllSamples=refs['all-samples'].checked;controls();schedulePreview();
    });
    refs['preview-sample'].addEventListener('change',()=>{
      if(!session || session.busy || session.autoBusy || session.invalid)return;
      session.previewSampleId=refs['preview-sample'].value;schedulePreview();
    });
    refs.refit.addEventListener('click',()=>{if(session && !session.busy && !session.autoBusy && !session.invalid)schedulePreview({refit:true});});
    refs['auto-map'].addEventListener('click',buildMappings);
    refs['auto-calculate'].addEventListener('click',calculateAuto);
    refs['auto-use'].addEventListener('click',useAuto);
    refs['auto-review'].addEventListener('change',controls);
    for(const key of ['control-group','auto-detectors','auto-min','auto-separation','auto-settings'])refs[key].addEventListener('change',()=>{if(session && !session.autoBusy && !session.busy)clearAuto();});
    refs['copy-embedded'].addEventListener('click', () => {
      if (!session || session.busy || session.autoBusy || session.invalid || refs.mode.value !== 'custom' || refs['data-state'].value === 'already_compensated') return;
      try {
        const source=session.sources.find(source=>source.id===refs['matrix-source'].value);
        setDraft(validateMatrix(source?.sample?.spillover,source?.sample?.channels));session.generatedDraft=null;
        edited();matrixView?.focus();refs.progress.textContent = '已复制所选来源内嵌矩阵到私有草稿；尚未应用。';
      } catch (error) { showError('无法复制内嵌矩阵：' + textOf(error)); }
    });
    refs.file.addEventListener('change', async () => {
      const owner = session, file = refs.file.files?.[0];
      if (!owner || owner.busy || owner.autoBusy || owner.invalid || !file || refs.mode.value !== 'custom' || refs['data-state'].value === 'already_compensated') return;
      const token = ++importSerial, before = draftKey();
      owner.loading = true; controls();
      refs.progress.textContent = '正在本地读取矩阵 JSON；尚未应用。';
      try {
        const text = await file.text();
        if (token !== importSerial || !live(owner, owner.context, before)) return;
        owner.loading = false;
        try { setDraft(JSON.parse(text)); owner.generatedDraft=null; }
        catch(error) { owner.draftError='矩阵文件无效：'+textOf(error)+'；不会替换为零或提交旧草稿。'; }
        edited();
        refs.progress.textContent = owner.draftError ? '矩阵文件被拒绝；请修正后重新读取。' : '矩阵已读入私有草稿，请检查 PnN 和百分数后显式应用。';
      } catch (error) {
        if (token === importSerial && live(owner, owner.context)) showError('读取矩阵 JSON 失败：' + textOf(error));
      } finally {
        if (token === importSerial && session === owner) {
          owner.loading = false; refs.file.value = ''; controls();
        }
      }
    });
    refreshStatus();
    return {open, close, refreshStatus};
  }

  const api = {create, validateMatrix, deriveCandidate, hasChanges, matrixMarkup, heatColor, pairedPreview};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FacsCompensation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
