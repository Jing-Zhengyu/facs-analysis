/* Browser FCS importing, staging and append-only event persistence.
 * createController({getState,getMeta,request,snapshot,commit,notify,button?}).
 * Main calls request(action,payload) and serializes getBlocks() together with
 * existing event scripts + getMeta() when saving HTML. New scripts are also
 * inserted immediately so HTML reopened without this controller still works.
 * No source/event registration is undone; only logical workspace edits are.
 * CommonJS helpers are exposed for offline regression tests, without a DOM.
 */
(function (root) {
  'use strict';
  const clone = value => JSON.parse(JSON.stringify(value));
  function fail(message) { throw new Error('FCS import: ' + message); }
  // Internal prefix for logs and tests; the UI shows the same text without it.
  const readable = message => String(message?.message ?? message ?? '').replace(/^FCS import:\s*/, '');
  function abort() { const e = new Error('FCS import cancelled or stale; no entries were added'); e.name = 'AbortError'; throw e; }
  function stable(value) {
    if (value && typeof value === 'object' && !Array.isArray(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    return JSON.stringify(value);
  }
  function representation(sample) {
    const saved = sample.representation || sample.source?.representation;
    const result = saved ? clone(saved) : {version: 1, preprocessing: 'flowkit-preprocess-v1',
      scope: sample.event_count === sample.total_count ? 'all' : 'sampled',
      event_count: sample.event_count, total_count: sample.total_count ?? sample.event_count,
      channels: sample.channels.map(ch => ch.pnn)};
    if (result.scope === 'all' && result.event_count === result.total_count) {
      // Full representations have no sampling RNG. Channel order in the packed
      // column layout does not change the represented physical panel/events.
      delete result.seed; delete result.sampling;
      result.channels = result.channels.slice().sort();
    }
    return result;
  }
  function identity(sample) { return (sample.source?.sha256 || '').toLowerCase() + ':' + stable(representation(sample)); }
  async function sha256(bytes) {
    if (!root.crypto?.subtle) fail('this browser cannot compute SHA256 offline; use a current Chrome/Edge/Firefox/Safari');
    const digest = await root.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  }
  async function packColumns(sample, columns, signal) {
    if (typeof CompressionStream !== 'function') fail('this browser needs CompressionStream(gzip) for lossless offline saving');
    if (signal?.aborted) abort();
    let offset = 0;
    const descriptors = sample.channels.map((ch, i) => {
      if (!(columns[i] instanceof Float64Array) || columns[i].length !== sample.event_count) fail('raw columns do not match sample');
      const result = {...ch, dtype: 'f8', offset, length: sample.event_count}; offset += sample.event_count * 8; return result;
    });
    const little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
    let channel = 0, start = 0;
    const packed = new ReadableStream({pull(controller) {
      if (signal?.aborted) abort();
      if (channel === columns.length || !sample.event_count) { controller.close(); return; }
      const column = columns[channel], end = Math.min(start + 32768, column.length);
      const bytes = little ? new Uint8Array(column.buffer, column.byteOffset + start * 8, (end - start) * 8)
        : new Uint8Array((end - start) * 8);
      if (!little) {
        const data = new DataView(bytes.buffer);
        for (let i = start; i < end; i++) data.setFloat64((i - start) * 8, column[i], true);
      }
      controller.enqueue(bytes);
      if (end === column.length) { channel++; start = 0; }
      else start = end;
    }});
    const reader = packed.pipeThrough(new CompressionStream('gzip')).getReader();
    const parts = []; let length = 0;
    try {
      for (;;) { const chunk = await reader.read(); if (signal?.aborted) abort(); if (chunk.done) break; parts.push(chunk.value); length += chunk.value.length; }
    } catch (e) { try { await reader.cancel(); } catch (_) {} throw e; }
    finally { reader.releaseLock(); }
    let binary = '';
    for (const part of parts) for (let i = 0; i < part.length; i += 8192) binary += String.fromCharCode(...part.subarray(i, i + 8192));
    return {sample: {...sample, channels: descriptors}, block: btoa(binary), byteLength: offset, compressedBytes: length};
  }
  function defaultPlan(sample) {
    const transforms = {};
    for (const ch of sample.channels) if (!/^(?:FSC|SSC)(?:[- _]|$)/i.test(ch.pnn)) transforms[ch.pnn] = {type: 'logicle', T: ch.range || 262144, W: .5, M: 4.5, A: 0};
    // A file that carries its own SPILL/SPILLOVER is compensated on import: the
    // acquisition already recorded the spill matrix, so requiring a manual step
    // only produced uncompensated plots. `none` remains available in 补偿设置.
    return {schema_version: 1, panel: {}, transforms, compensation: sample?.spillover ? 'embedded' : 'none', data_state: 'uncompensated', gates: [], statistics: [], plots: [], seed: 42};
  }
  function requiredLabels(plan) {
    return [...Object.keys(plan.panel || {}), ...Object.keys(plan.transforms || {}),
      ...(plan.gates || []).flatMap(g => (g.dimensions || []).map(d => d.channel)),
      ...(plan.statistics || []).map(s => s.channel), ...(plan.plots || []).flatMap(p => [p.x, p.y].filter(Boolean))];
  }
  // The embedded SPILL covers the recorded panel. When the channel selector drops
  // a channel, the stored sample keeps the principal submatrix of the detectors
  // that remain: the dropped channel was never stored, so its row/column can be
  // neither measured nor applied. Nothing is zero filled, and a source that loses
  // every detector keeps no matrix. Older reports are repaired the same way.
  function restrictSpillover(spillover, channels) {
    const dropped = [];
    if (!spillover || !Array.isArray(spillover.detectors) || !Array.isArray(spillover.matrix)) return {spillover: spillover || null, dropped};
    const n = spillover.detectors.length;
    if (spillover.matrix.length !== n) return {spillover, dropped};
    for (let i = 0; i < n; i++) if (!Array.isArray(spillover.matrix[i]) || spillover.matrix[i].length !== n) return {spillover, dropped};
    const present = new Set((Array.isArray(channels) ? channels : []).map(ch => typeof ch === 'string' ? ch : ch && ch.pnn));
    const keep = [];
    spillover.detectors.forEach((detector, index) => { if (present.has(detector)) keep.push(index); else dropped.push(detector); });
    if (!dropped.length) return {spillover, dropped};
    if (!keep.length) return {spillover: null, dropped};
    return {spillover: {
      detectors: keep.map(index => spillover.detectors[index]),
      matrix: keep.map(row => keep.map(column => spillover.matrix[row][column]))
    }, dropped};
  }
  function validatePanelCompatibility(sample, plan, peers, core) {
    if (!core) fail('FacsCore engine is unavailable');
    const labels = requiredLabels(plan);
    for (const label of labels) {
      const index = core.resolveChannel(sample, label, plan), pnn = sample.channels[index].pnn;
      for (const peer of peers) if (peer.channels[core.resolveChannel(peer, label, plan)].pnn !== pnn) fail('target panel maps ' + label + ' to different physical detectors');
    }
    // Require a consistent physical panel, including stain assignments, rather
    // than silently treating an identically named detector as a different dye.
    for (const peer of peers) {
      const actual = new Map(sample.channels.map(ch => [ch.pnn, ch]));
      if (peer.channels.length !== actual.size || peer.channels.some(ch => !actual.has(ch.pnn))) fail('target group has a different physical channel panel');
      for (const ch of peer.channels) {
        const other = actual.get(ch.pnn);
        if ((ch.pns || '') !== (other.pns || '')) fail('target panel stain label differs for ' + ch.pnn);
        if (Number(ch.range) !== Number(other.range)) fail('target acquisition range differs for ' + ch.pnn);
      }
    }
    const state = plan.data_state ?? 'uncompensated';
    if (state === 'already_compensated') fail('incoming FCS compensation state is unverified; cannot append to an already_compensated group');
    if (plan.compensation === 'embedded') {
      if (!sample.spillover) fail('target group requests embedded compensation but imported FCS has none');
      for (const peer of peers) if (stable(peer.spillover) !== stable(sample.spillover)) fail('target group embedded compensation matrix differs');
    }
    if (plan.compensation && typeof plan.compensation === 'object') {
      for (const detector of plan.compensation.detectors || []) if (!sample.channels.some(ch => ch.pnn === detector)) fail('compensation detector is not an exact PnN: ' + detector);
    }
    if (plan.compensation && plan.compensation !== 'none') {
      const detectors = plan.compensation === 'embedded' ? sample.spillover.detectors : plan.compensation.detectors || [];
      for (const peer of peers) {
        const a = sample.acquisition, b = peer.acquisition;
        if (!a || !b) fail('target compensation compatibility cannot be verified: missing acquisition settings');
        if (a.cytometer && b.cytometer && a.cytometer !== b.cytometer) fail('target compensation cytometer differs');
        for (const detector of detectors) {
          const incoming = a.channels?.find(ch => ch.pnn === detector), previous = b.channels?.find(ch => ch.pnn === detector);
          if (!incoming || !previous) fail('target compensation acquisition channel is missing: ' + detector);
          for (const field of ['png', 'pne', 'pnr', 'pnv']) {
            const x = incoming[field], y = previous[field];
            if (x !== null && x !== undefined && y !== null && y !== undefined && stable(x) !== stable(y)) fail('target compensation acquisition ' + field + ' differs for ' + detector);
          }
        }
      }
    }
  }
  function validateCompatibility(sample, columns, plan, peers = [], core = root.FacsCore) {
    validatePanelCompatibility(sample, plan, peers, core);
    try {
      const evaluation = core.evaluate(sample, columns, plan);
      if (Object.keys(evaluation.errors).length) fail('target plan is incompatible: ' + JSON.stringify(evaluation.errors));
    } finally { core.clearCache(columns); }
    return true;
  }
  // Evaluating a zero-event descriptor validates the plan and principal SPILL
  // submatrix before allocating any DATA columns.
  function validateDescriptor(sample, plan, peers, core) {
    const empty = new Float64Array(0);
    return validateCompatibility({...sample, event_count: 0}, sample.channels.map(() => empty), plan, peers, core);
  }
  function selectChannels(sample, selected) {
    if (!selected.length) fail('至少选择一个通道');
    if (new Set(selected).size !== selected.length) fail('所选通道必须唯一');
    const chosen = new Set(selected), indices = [];
    sample.channels.forEach((channel, index) => { if (chosen.has(channel.pnn)) indices.push(index); });
    if (indices.length !== chosen.size) {
      const present = new Set(sample.channels.map(channel => channel.pnn));
      fail('缺少所选通道（精确 PnN）：' + selected.filter(pnn => !present.has(pnn)).join('、'));
    }
    if (indices.length === sample.channels.length) return {sample, indices, dropped: []};
    const channels = indices.map(index => sample.channels[index]);
    const {spillover, dropped} = restrictSpillover(sample.spillover, channels);
    const selectedRepr = {...representation(sample), channels: channels.map(ch => ch.pnn)};
    return {
      sample: {...sample, channels, spillover, representation: selectedRepr,
        source: {...sample.source, representation: selectedRepr},
        ...(dropped.length ? {spilloverRestricted: {dropped: dropped.slice()}} : {})},
      indices, dropped
    };
  }
  async function collectDrop(dataTransfer, signal) {
    const output = [], items = Array.from(dataTransfer.items || []); let visited = 0;
    function check() { if (signal?.aborted) abort(); if (++visited > 20000) fail('folder import exceeds 20000 entries; choose a smaller folder'); }
    async function walk(entry, prefix) {
      check(); const path = prefix + entry.name;
      if (entry.isFile) { const file = await new Promise((resolve, reject) => entry.file(resolve, reject)); output.push({file, relativePath: path}); }
      else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (;;) { const entries = await new Promise((resolve, reject) => reader.readEntries(resolve, reject)); if (!entries.length) break; for (const child of entries) await walk(child, path + '/'); }
      }
    }
    // Chrome's legacy FileSystem entries (webkitGetAsEntry) are blocked on
    // file:// pages — how the offline report is normally opened — and any read
    // fails with EncodingError ("…Data URL has exceeded…"). The File System
    // Access handles are the standard replacement and work there.
    async function walkHandle(handle, prefix) {
      check(); const path = prefix + handle.name;
      if (handle.kind === 'file') { const file = await handle.getFile(); output.push({file, relativePath: path}); }
      else if (handle.kind === 'directory') { for await (const child of handle.values()) await walkHandle(child, path + '/'); }
    }
    function explain(error) {
      const message = String(error?.message || error);
      if (error?.name === 'EncodingError' || /Data URL/i.test(message)) return new Error('Chrome 不允许在本地文件（file://）页面里读取拖入的文件夹。请改用“导入 FCS”选择文件夹里的 FCS 文件，或把页面放到本地服务器（http）上打开后再拖文件夹。');
      return error;
    }
    // Browsers invalidate DataTransferItem objects as soon as the drop handler
    // returns, so every entry/file/handle must be requested before the first await.
    // Reading items lazily inside the loop kept only the first dropped file.
    const captured = [];
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const handlePromise = typeof item.getAsFileSystemHandle === 'function' ? Promise.resolve(item.getAsFileSystemHandle()).catch(() => null) : null;
      const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
      // Plain files come straight from getAsFile(); entry.file() stays the fallback
      // for folders and for drags whose File has no usable size.
      const file = entry?.isDirectory ? null : (item.getAsFile?.() || null);
      if (entry || file || handlePromise) captured.push({entry, file, handlePromise});
    }
    const listed = Array.from(dataTransfer.files || []);
    if (captured.length) {
      for (const {entry, file, handlePromise} of captured) {
        if (file && Number.isSafeInteger(file.size) && file.size >= 58) { output.push({file, relativePath: file.webkitRelativePath || ''}); continue; }
        try {
          const handle = handlePromise ? await handlePromise : null;
          if (handle) { await walkHandle(handle, ''); continue; }
          if (entry) await walk(entry, '');
          else if (file) output.push({file, relativePath: file.webkitRelativePath || ''});
        } catch (error) { throw explain(error); }
      }
    } else for (const file of listed) output.push({file, relativePath: file.webkitRelativePath || ''});
    return output;
  }
  const experimentGroupName = /^(.*_Experiment_Group_)(?:\d+(?:\(\d+\))?|NTC(?:-STAIN)?)\.fcs$/i;
  // Longest substring shared by every staged name (case-insensitive), returned
  // with the first name's casing. Hits shorter than 4 characters are ignored so
  // the opt-in clean-up cannot eat meaningful characters by accident.
  function sharedNamePart(names) {
    // Compare base names only: ".fcs" is shared by every file and would win otherwise.
    const originals = [...new Set(names.filter(Boolean).map(String))];
    if (originals.length < 2) return '';
    const values = [...new Set(originals.map(name => experimentGroupName.exec(name)?.[1] || name.replace(/\.fcs$/i, '')))];
    if (values.length === 1 && !originals.every(name => experimentGroupName.test(name))) return '';
    const first = values[0], lower = first.toLowerCase(), folded = values.map(name => name.toLowerCase());
    let best = '';
    for (let start = 0; start < lower.length; start++) {
      for (let end = start + Math.max(best.length, 3) + 1; end <= lower.length; end++) {
        const probe = lower.slice(start, end);
        if (probe.length <= best.length) continue;
        if (!folded.every(name => name.includes(probe))) break;
        best = probe;
      }
    }
    if (best.length < 4) return '';
    const at = lower.indexOf(best);
    return first.slice(at, at + best.length);
  }
  // Delete the shared part. Separators that surrounded it (in either neighbour
  // or at its own edges) collapse into one "_" at the junction, so "001_Specimen_LSR_x"
  // does not become "001x"; pure mid-word deletions stay pure deletions.
  function withoutSharedPart(name, part) {
    if (!part) return name;
    const at = name.toLowerCase().indexOf(part.toLowerCase());
    if (at < 0) return name;
    const rawLeft = name.slice(0, at), rawRight = name.slice(at + part.length);
    const left = rawLeft.replace(/[_\-\s]+$/, ''), right = rawRight.replace(/^[_\-\s]+/, '');
    const glue = left && right && (/^[_\-\s]/.test(rawRight) || /[_\-\s]$/.test(rawLeft) || /^[_\-\s]/.test(part) || /[_\-\s]$/.test(part)) ? '_' : '';
    const tidy = (left + glue + right).replace(/_{2,}/g, '_').replace(/^[_\-\s]+|[_\-\s]+$/g, '');
    return tidy || name;
  }
  // Browsers hand a multi-file selection back in whatever order the operating
  // system listed it (Windows file dialogs return the click order; folder drags
  // return directory order). Every later step — the 001_/002_… prefix, the
  // confirmation list and the sample grid — follows that array, so a batch used
  // to be numbered "randomly" against the file names. Sort by relative path with
  // numeric collation (…_2 before …_10) before anything is numbered.
  function fileOrderKey(item) {
    return String(item?.relativePath || item?.file?.webkitRelativePath || item?.file?.name || item?.name || '');
  }
  function compareFileOrder(a, b) {
    const left = fileOrderKey(a), right = fileOrderKey(b);
    const folded = left.localeCompare(right, undefined, {numeric: true, sensitivity: 'base'});
    return folded || (left < right ? -1 : left > right ? 1 : 0);
  }
  function orderFiles(items) {
    // Array#sort is stable, but keep the original index as an explicit tie-break
    // so equal names (same file picked twice) never swap places.
    return items.map((item, index) => ({item, index}))
      .sort((a, b) => compareFileOrder(a.item, b.item) || a.index - b.index)
      .map(entry => entry.item);
  }
  function createController(opts) {
    for (const key of ['getState', 'getMeta', 'request', 'snapshot', 'commit']) if (typeof opts?.[key] !== 'function') fail('controller needs ' + key + '()');
    const parser = opts.parser || root.FacsFcsParser, ws = opts.workspace || root.FacsWorkspace;
    if (!parser || !ws) fail('parser/workspace is unavailable');
    const document = opts.document === undefined ? root.document : opts.document;
    const dropSurface = opts.dropRoot || document;
    const notify = opts.notify || (() => {}), registered = new Map(), savedBlocks = Object.create(null);
    let generation = 0, active = null, destroyed = false, dialog = null, dialogHandle = null, rejectPreview = null;
    let dropDepth = 0, dropTarget = null, lastDropTarget = null;
    const listeners = [];
    function listen(node, type, fn, options) { node?.addEventListener(type, fn, options); listeners.push(() => node?.removeEventListener(type, fn, options)); }
    function dropTargetFor(event) {
      const candidates = [event.target];
      if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
        const point = document?.elementFromPoint?.(event.clientX, event.clientY);
        if (point) candidates.push(point);
      }
      for (const candidate of candidates) {
        const node = candidate?.nodeType === 3 ? candidate.parentElement : candidate;
        const layout = node?.closest?.('.layout-canvas[data-group]');
        if (layout?.dataset.group) return {node: layout, groupId: layout.dataset.group};
        const group = node?.closest?.('[data-group]');
        if (group) return {node: group, groupId: group.dataset.group};
        const pane = node?.closest?.('.samples-pane');
        if (pane) return {node: pane, groupId: null};
      }
      return null;
    }
    function paintDropTarget(next) {
      if (dropTarget?.node === next?.node) return;
      if (dropTarget?.node) {
        dropTarget.node.classList.remove('fcs-drop-active', 'fcs-drop-group-active');
        dropTarget.node.removeAttribute('data-fcs-drop-active');
      }
      dropTarget = next;
      lastDropTarget = next || lastDropTarget;
      if (dropTarget?.node) {
        dropTarget.node.classList.add(dropTarget.groupId ? 'fcs-drop-group-active' : 'fcs-drop-active');
        dropTarget.node.setAttribute('data-fcs-drop-active', 'true');
      }
    }
    function clearDropTarget() { dropDepth = 0; lastDropTarget = null; paintDropTarget(null); }
    function dragEnter(event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dropDepth++;
      const target = dropTargetFor(event);
      if (target) paintDropTarget(target);
      else if (lastDropTarget) paintDropTarget(lastDropTarget);
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    }
    function dragLeave(event) {
      if (!hasFiles(event)) return;
      const related = event.relatedTarget;
      if (related && document?.documentElement?.contains?.(related)) {
        const target = dropTargetFor({target: related});
        if (target) paintDropTarget(target);
        return;
      }
      // Chrome reports a null relatedTarget for drags that cross child elements.
      // Decide by where the pointer really is instead of clearing on every leave.
      const point = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
        ? document?.elementFromPoint?.(event.clientX, event.clientY) : null;
      const inside = point ? dropTargetFor({target: point}) : null;
      if (inside) { paintDropTarget(inside); return; }
      clearDropTarget();
    }
    let job = null, batchSerial = 0, registration = Promise.resolve();
    const byId = id => document?.getElementById?.(id);
    const owns = (session, signal) => job === session && active?.signal === signal && !signal.aborted;
    function progressFor(session) {
      if (!session?.confirmed) return null;
      const imported = session.items.filter(item => item.status === 'imported').length;
      const failed = session.items.filter(item => item.status === 'failed').length;
      return {running: session.running, total: session.items.length, imported, processed: imported + failed};
    }
    function renderProgress() {
      const box = byId('import-progress'), progress = progressFor(job);
      if (!box) return;
      box.hidden = !progress || (!progress.running && progress.imported === progress.total);
      if (box.hidden) return;
      const {running, total, imported, processed} = progress;
      const failed = job.items.filter(item => item.status === 'failed');
      const pending = total - processed;
      box.dataset.state = running ? 'running' : 'outcome';
      const fill = byId('import-progress-fill'), text = byId('import-progress-text');
      if (fill) fill.style.inlineSize = Math.round(processed / total * 100) + '%';
      if (text) text.textContent = '成功 ' + imported + '/' + total + ' · 已处理 ' + processed + '/' + total +
        (failed.length ? ' · 失败 ' + failed.length : '') + (job.current ? ' · ' + job.current : '') +
        (!running && pending ? ' · 暂停' : '') + (job.stopReason ? ' · ' + job.stopReason : '');
      for (const [id, visible] of [['cancel', running], ['resume', !running && pending > 0],
        ['retry', !running && failed.some(item => item.retryable)], ['dismiss', !running], ['details', failed.length > 0]]) {
        const element = byId('import-progress-' + id);
        if (element) element.hidden = !visible;
      }
      const failures = byId('import-progress-failures');
      if (failures) {
        failures.hidden = !failed.length;
        failures.replaceChildren(...failed.map(item => {
          const row = document.createElement('li');
          row.textContent = (item.relativePath || item.file.name) + '：' + item.error;
          return row;
        }));
      }
    }
    function closeDialog() {
      const previous = dialog, handle = dialogHandle; dialog = null; dialogHandle = null;
      handle?.dispose();
      if (previous) { if (previous.open) previous.close(); previous.remove(); }
    }
    function showDialog(heading, options = {}) {
      (document.body || document.documentElement).appendChild(dialog);
      dialog.setAttribute('closedby', 'any');
      dialogHandle = root.FacsDialogs?.enhance(dialog, {onDismiss: cancel, header: heading, minWidth: 300, minHeight: 180}) || null;
      // Fallback preserves cancellation when this controller is used without the
      // shared helper (older saved reports and isolated controller harnesses).
      if (!dialogHandle) dialog.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
      if (typeof dialog.showModal !== 'function') fail('this browser needs native dialog.showModal() for FCS import');
      // The progress dialog is non-modal: reading and packaging a big batch must
      // not lock the workbench while the user waits. Harnesses that only stub
      // showModal() keep the modal path.
      if (options.modal === false && typeof dialog.show === 'function') dialog.show(); else dialog.showModal();
    }
    function cancel() {
      generation++; active?.abort(); active = null;
      if (rejectPreview) { const reject = rejectPreview; rejectPreview = null; reject(new Error('FCS import cancelled')); }
      closeDialog();
      if (job?.running) {
        job.running = false; job.current = '';
        job.stopReason = '已终止';
      }
      renderProgress();
    }
    function reset() { job = null; cancel(); }
    function target(state, meta, groupId) {
      if (!groupId) return {group: null, plan: null, peers: [], signature: null};
      const group = state.workspace.groups.find(g => g.id === groupId);
      if (!group) return null;
      const perEntry = ws.usesEntryPlans ? ws.usesEntryPlans(state, group) : (group.gatesApplyToAll ?? state.ui.gatesApplyToAll) === false;
      const plan = !perEntry && group.id === ws.activeGroup(state)?.id ? state.plan : group.plan;
      const ids = [...new Set(state.workspace.entries.filter(e => e.groupId === groupId).map(e => e.sourceId))].sort();
      const peers = ids.map(id => meta.samples.find(s => s.id === id));
      if (peers.some(peer => !peer)) return null;
      // No UI, unrelated groups, entry order/names or append-only registry size.
      const panel = peers.map(peer => [peer.id, peer.channels.map(ch => [ch.pnn, ch.pns || '', Number(ch.range)]),
        ...(plan?.compensation && plan.compensation !== 'none' ? [peer.spillover, peer.acquisition] : [])]);
      return {group, plan, peers, signature: stable([plan, panel])};
    }
    function guard(stage) {
      if (destroyed || stage.generation !== generation || stage.signal.aborted || opts.getState() !== stage.state || opts.getMeta() !== stage.meta) abort();
      if (stage.background) {
        if (target(stage.state, stage.meta, stage.groupId)?.signature !== stage.signature) abort();
      } else if (stable(stage.state) !== stage.signature || stable(stage.meta.samples) !== stage.metaSignature) abort();
    }
    function newStage(options, background = false) {
      const before = background ? null : opts.snapshot(), state = opts.getState(), meta = opts.getMeta();
      const groupId = options.groupId || null, destination = target(state, meta, groupId);
      if (!destination) fail('目标分组已不存在；请重新选择导入位置');
      return {generation, signal: active.signal, state, meta, before, background, destination, groupId,
        signature: background ? destination.signature : stable(state), metaSignature: background ? null : stable(meta.samples),
        rows: [], skipped: [], ignored: [], plan: null, peers: destination.peers};
    }
    // Re-importing a registered source adds another logical entry. Entries are
    // distinguished by the leading 001_/002_… prefix, so a repeated drop takes
    // the next free prefix over the same stem instead of a “副本” suffix. The
    // chosen prefix is cached on the row so toggling the name options does not
    // renumber previous rows.
    function importName(name, strip, shared) {
      const base = name.replace(/\.fcs$/i, '');
      const suffix = name.slice(base.length);
      const stem = strip && !experimentGroupName.test(name) ? base.replace(/_\d+$/, '') || base : base;
      return withoutSharedPart(stem, shared) + suffix;
    }
    function prefixedCopyName(stage, used, row, stem) {
      const build = () => String(row.copyPrefix).padStart(3, '0') + '_' + stem;
      while (!row.copyPrefix || used.has(build().toLowerCase())) row.copyPrefix = stage.prefixStart++;
      return build();
    }
    // The 001_/002_ prefix is a report-wide id, not a per-batch counter. A later
    // import (also after samples were moved between groups) continues from the
    // highest number already in use instead of restarting at 001 and duplicating
    // another sample's number.
    function nextPrefixStart(meta, state) {
      let max = 0;
      for (const row of [...(meta?.samples || []), ...(state?.workspace?.entries || [])]) {
        const match = /^(\d{3,})_/.exec(String(row?.name || ''));
        if (match) max = Math.max(max, Number(match[1]));
      }
      return max + 1;
    }
    // Preserve source indices by default and keep assigned prefixes stable.
    function nameStaged(stage) {
      const existing = new Set([...stage.meta.samples, ...stage.state.workspace.entries].map(row => String(row.name || '').toLowerCase()));
      const strip = stage.stripIndex === true;
      const shared = stage.sharedPart ?? (stage.stripCommon === true ? sharedNamePart(stage.rows.map(row => row.fileName)) : '');
      for (const row of stage.rows) {
        const stem = importName(row.fileName, strip, shared);
        const current = String(row.sample.name || '');
        const reusablePrefix = !row.again && row.reuse && /^\d{3,}_/.exec(current)?.[0];
        const orphanName = reusablePrefix && reusablePrefix + stem;
        const name = orphanName && (orphanName === current || !existing.has(orphanName.toLowerCase()))
          ? orphanName : prefixedCopyName(stage, existing, row, stem);
        existing.add(name.toLowerCase());
        if (!row.reuse && !row.acknowledged) row.sample = {...row.sample, name};
        row.entryName = name;
      }
      if (stage.autoGroupName) stage.groupName = stage.rows.length === 1 ? String(stage.rows[0].entryName || stage.rows[0].sample.name).replace(/\.fcs$/i, '') : '导入 FCS';
      stage.againCount = stage.rows.filter(row => row.again).length;
    }
    function rememberBlocks(stage) {
      const fresh = stage.rows.filter(row => !row.reuse);
      if (document) {
        for (const {sample, block} of fresh) {
          const element = byId('events-' + sample.id);
          if (element && element.textContent.trim() !== block) fail('existing event script ID conflict');
        }
      }
      for (const {sample, block} of fresh) {
        savedBlocks[sample.id] = block;
        if (!document || byId('events-' + sample.id)) continue;
        const element = document.createElement('script');
        element.id = 'events-' + sample.id;
        element.type = 'application/octet-stream';
        element.textContent = block;
        (document.body || document.documentElement).appendChild(element);
      }
    }
    // Turn a raw panel/channel rejection into something actionable: name the
    // group, the channels its plan still needs, and what to do instead.
    function panelMismatchNote(group, sample, plan) {
      if (!group) return '';
      const core = opts.core || root.FacsCore;
      const missing = [];
      if (core) for (const label of requiredLabels(plan)) {
        try { core.resolveChannel(sample, label, plan); } catch { missing.push(label); }
      }
      const first = missing.length
        ? '分组「' + group.name + '」的门/统计/变换需要通道 ' + missing.join('、') + '，本文件没有这些通道'
        : '分组「' + group.name + '」已有样本的通道面板与本次文件不同';
      return '（' + first + '；可改为拖到样本栏空白处导入到新分组，或先补齐这些通道）';
    }
    async function parseFile(buffer, file, options) {
      const source = document?.getElementById?.('facs-fcs-parser')?.textContent;
      if (!source || !parser.workerEntry || typeof root.Worker !== 'function' || buffer.byteLength < 256 * 1024) {
        return parser.parseAsync(buffer, options);
      }
      const {signal, ...workerOptions} = options;
      let worker, url;
      try {
        url = URL.createObjectURL(new Blob([source, '\n(', parser.workerEntry.toString(), ')();'], {type:'text/javascript'}));
        worker = new root.Worker(url);
      } catch (_) {
        return parser.parseAsync(buffer, options);
      } finally { if (url) URL.revokeObjectURL(url); }
      const workerFailure = new Error('FCS import worker unavailable');
      let stop;
      try {
        return await new Promise((resolve, reject) => {
          stop = () => { try { abort(); } catch (error) { reject(error); } };
          if (signal.aborted) return stop();
          signal.addEventListener('abort', stop, {once: true});
          worker.onmessage = ({data}) => data.error ? reject(new Error(data.error)) : resolve(data.result);
          worker.onerror = event => { event.preventDefault(); reject(workerFailure); };
          worker.onmessageerror = () => reject(workerFailure);
          try { worker.postMessage({buffer, options: workerOptions}, [buffer]); }
          catch (_) { reject(workerFailure); }
        });
      } catch (error) {
        if (signal.aborted) abort();
        if (error !== workerFailure) throw error;
        const retry = buffer.byteLength ? buffer : await file.arrayBuffer();
        if (!buffer.byteLength && await sha256(retry) !== options.sha256) fail(file.name + ': file changed during import');
        return parser.parseAsync(retry, options);
      } finally {
        signal.removeEventListener('abort', stop);
        worker.terminate();
      }
    }
    const core = opts.core || root.FacsCore;
    const budget = opts.maxBytes ?? parser.DEFAULT_MAX_BYTES;
    function orderedItems(files) {
      return orderFiles(Array.from(files || []).filter(Boolean).map(item => item.file ? item : {file: item, relativePath: item.webkitRelativePath || ''}));
    }
    function checkFile(file) {
      const name = file.name || '';
      if (/\.(zip|rar|7z)$/i.test(name)) fail('不支持压缩包；请先解压并选择 FCS 文件或文件夹');
      if (!/\.fcs$/i.test(name)) return false;
      if (!Number.isSafeInteger(file.size) || file.size < 58) fail(name + ': missing or truncated file');
      if (file.size > budget) fail(name + ': full-event memory budget exceeded; no silent sampling was applied');
      return true;
    }
    function fileOptions(item, signal) {
      return {name: item.file.name, relativePath: item.relativePath || '', signal, maxBytes: budget};
    }
    async function readDescriptor(item, stage, remaining = budget) {
      if (item.file.size > remaining) fail(item.file.name + '：剩余导入预算不足，请分批导入。');
      const options = {...fileOptions(item, stage.signal), maxBytes: remaining};
      if (typeof item.file.slice === 'function' && typeof parser.readMetadata === 'function') {
        const result = await parser.readMetadata(item.file, options); guard(stage);
        return {sample: result.sample, byteCost: result.byteCost};
      }
      // Legacy parser adapters and File-like objects lack Blob slicing. Inspect
      // their result once and reuse it after confirmation without re-decoding.
      const buffer = await item.file.arrayBuffer(); guard(stage);
      const parsed = await parser.parseAsync(buffer, options); guard(stage);
      return {sample: parsed.sample, byteCost: item.file.size + parsed.sample.event_count * parsed.sample.channels.length * 16, parsed, buffer};
    }
    function preselected(sample, peers) {
      return peers.length ? peers[0].channels.map(ch => ch.pnn) : sample.channels.map(ch => ch.pnn);
    }
    function project(sample, chosen, destination, plan) {
      try {
        const projected = selectChannels(sample, chosen);
        const effective = destination.plan || plan || defaultPlan(projected.sample);
        validateDescriptor(projected.sample, effective, destination.peers, core);
        return {...projected, plan: effective};
      } catch (error) {
        throw new Error(error.message + panelMismatchNote(destination.group, sample, destination.plan || plan || defaultPlan(sample)));
      }
    }
    async function prepareRow(item, chosen, stage, options = {}) {
      guard(stage);
      const {file} = item, remaining = options.remaining ?? budget;
      const descriptor = item.descriptor || await readDescriptor(item, stage);
      const projected = project(descriptor.sample, chosen, stage.destination, stage.plan);
      guard(stage);
      let buffer = descriptor.buffer || await file.arrayBuffer(); guard(stage);
      if (buffer.byteLength !== file.size) fail(file.name + ': file changed during import');
      const hash = await sha256(buffer); guard(stage);
      const prospective = {...projected.sample, source: {...projected.sample.source, sha256: hash}};
      const key = identity(prospective);
      const existingRow = stage.rows.find(row => identity(row.sample) === key);
      const existing = stage.meta.samples.find(sample => identity(sample) === key) || existingRow?.sample;
      const holder = existing && stage.state.workspace.entries.find(entry => entry.sourceId === existing.id);
      if (existing) {
        validateDescriptor(existing, projected.plan, [...stage.destination.peers, projected.sample], core);
        return {sample: existing, block: null, plan: projected.plan, reuse: true, again: !!holder || !!existingRow,
          copyOf: holder?.id, fileName: file.name, dropped: projected.dropped, byteCost: 0};
      }
      if (descriptor.byteCost > remaining) fail('full-event memory budget exceeded for ' + file.name + '；请分批导入。');
      // Keep the v1.31.70 physical IDs for both full and subset representations.
      const isSubset = projected.indices.length !== descriptor.sample.channels.length;
      const repr = isSubset ? representation(prospective) : prospective.representation;
      const reprHash = await sha256(new TextEncoder().encode(stable(repr))); guard(stage);
      const id = 'fcs-' + hash + '-' + reprHash.slice(0, 16);
      const previous = registered.get(id);
      if (previous) {
        if (identity(previous.sample) !== key) fail('source/representation ID conflict');
        validateDescriptor(previous.sample, projected.plan, stage.destination.peers, core);
        return {...previous, plan: projected.plan, fileName: file.name, dropped: projected.dropped, byteCost: descriptor.byteCost, acknowledged: true};
      }
      const parseOptions = {...fileOptions(item, stage.signal), sha256: hash, maxBytes: remaining};
      const parsed = descriptor.parsed || await parseFile(buffer, file, parseOptions); guard(stage);
      buffer = null;
      const actual = selectChannels(parsed.sample, chosen);
      const sample = {...actual.sample, id, source: {...actual.sample.source, sha256: hash}};
      if (identity(sample) !== key || stable(sample.channels) !== stable(prospective.channels) ||
          stable(sample.acquisition) !== stable(prospective.acquisition) || stable(sample.spillover) !== stable(prospective.spillover)) {
        fail(file.name + ': file changed during import');
      }
      const columns = actual.indices.map(index => parsed.columns[index]);
      if (projected.plan.compensation && projected.plan.compensation !== 'none') {
        sample.warnings = (sample.warnings || []).filter(warning => !/compensation remains disabled/i.test(warning));
      }
      // register-sources evaluates the saved representation after decoding the
      // block. The public eager stage API also validates the live columns.
      if (options.eager) validateCompatibility(sample, columns, projected.plan, stage.destination.peers, core);
      const packed = await packColumns(sample, columns, stage.signal); guard(stage);
      return {...packed, plan: projected.plan, fileName: file.name, hash, dropped: actual.dropped,
        byteCost: descriptor.byteCost, ...(options.eager ? {columns} : {})};
    }
    // The public staging API stays eager and transactional. Interactive import
    // uses its own metadata preview to avoid full-file work before confirmation.
    async function stageFiles(files, options = {}) {
      reset();
      if (destroyed) abort();
      const controller = active = new AbortController();
      try {
        const stage = newStage(options, options.keepSession === true && !!options.groupId);
        const items = orderedItems(files);
        if (!items.length) fail('no files were selected');
        const channelSelectionBudget = 64 * 1024 * 1024;
        let blockBytes = 0, selectionBytes = 0, keepColumns = true;
        for (const item of items) {
          if (!checkFile(item.file)) { stage.ignored.push(item.file.name); continue; }
          const descriptor = await readDescriptor(item, stage, budget - blockBytes - selectionBytes);
          const chosen = options.channels || preselected(descriptor.sample, stage.peers);
          stage.destination.peers = [...stage.peers, ...stage.rows.map(row => row.sample)];
          const row = await prepareRow({...item, descriptor}, chosen, stage, {eager: true, remaining: budget - blockBytes - selectionBytes});
          blockBytes += (row.block?.length || 0) * 2;
          const columnBytes = (row.columns || []).reduce((total, column) => total + column.byteLength, 0);
          if (keepColumns && (selectionBytes + columnBytes > channelSelectionBudget ||
              blockBytes + selectionBytes + columnBytes > budget)) {
            keepColumns = false;
            selectionBytes = 0;
            for (const previous of stage.rows) delete previous.columns;
          }
          if (blockBytes > budget) fail('全量事件压缩数据超过本批暂存预算，请分批导入。');
          if (keepColumns) selectionBytes += columnBytes;
          else delete row.columns;
          stage.rows.push(row); stage.plan ||= row.plan;
        }
        guard(stage);
        if (!stage.rows.length) fail('no FCS files found in selection');
        stage.selectable = keepColumns && stage.rows.some(row => row.columns);
        if (!stage.selectable) for (const row of stage.rows) delete row.columns;
        stage.prefixStart = Number.isInteger(options.prefixStart) ? options.prefixStart : nextPrefixStart(stage.meta, stage.state);
        stage.stripIndex = options.stripSampleIndex === true;
        stage.stripCommon = options.stripCommon === true;
        stage.autoGroupName = !options.groupName;
        stage.groupName = options.groupName || '';
        nameStaged(stage);
        stage.spillNotes = [...new Set(stage.rows.flatMap(row => row.dropped))];
        return stage;
      } catch (error) {
        if (active === controller) active = null;
        throw error;
      }
    }
    function candidateFor(stage, options) {
      const fresh = stage.rows.filter(row => !row.reuse);
      const candidate = clone(stage.state), futureMeta = {...stage.meta, samples: [...stage.meta.samples, ...fresh.map(row => row.sample)]};
      ws.init(candidate, stage.meta);
      let groupId = stage.groupId;
      if (!groupId) {
        groupId = ws.addGroup(candidate, stage.groupName, {copyPlan: false});
        const group = candidate.workspace.groups.find(g => g.id === groupId);
        group.plan = clone(stage.plan);
        if (!candidate.workspace.entries.length && ws.activeGroup(candidate)?.id === groupId) candidate.plan = group.plan;
      }
      const entryIds = new Set(candidate.workspace.entries.map(e => e.id));
      const firstEntry = entryIds.size === 0;
      const added = [];
      for (const row of stage.rows) {
        const base = 'import-' + row.sample.id;
        let id = base, extra = 1;
        while (entryIds.has(id)) id = base + '-' + (++extra);
        entryIds.add(id);
        const entry = {id, sourceId: row.sample.id, name: row.entryName || row.sample.name, groupId};
        const parent = candidate.workspace.entries.find(e => e.sourceId === row.sample.id && (row.copyOf ? e.id === row.copyOf : row.again));
        if (parent) entry.copyOf = parent.id;
        candidate.workspace.entries.push(entry); added.push(entry);
      }
      // init selects the first available entry. Do not subsequently save the
      // old placeholder's plan into that entry as if it had been active before.
      if (firstEntry) {
        candidate.ui.sampleId = added[0].id;
        ws.bind(candidate, futureMeta);
      } else {
        ws.init(candidate, futureMeta);
        if (options.activate !== false) ws.activate(candidate, futureMeta, added[0].id);
      }
      return {candidate, groupId, added};
    }
    async function register(stage, rows) {
      if (!rows.length) return;
      const previous = registration;
      const pending = previous.then(async () => {
        guard(stage);
        // Another job may have received a late ACK for the same ID. Reuse its
        // exact registered descriptor/block so the worker stays append-only.
        const fresh = [];
        for (const row of rows) {
          const cached = registered.get(row.sample.id);
          if (!cached) { fresh.push(row); continue; }
          if (identity(cached.sample) !== identity(row.sample)) fail('source/representation ID conflict');
          validateDescriptor(cached.sample, row.plan, stage.destination.peers, core);
          Object.assign(row, cached);
        }
        if (!fresh.length) return;
        const payload = {samples: fresh.map(row => row.sample), blocks: Object.fromEntries(fresh.map(row => [row.sample.id, row.block])), plans: Object.fromEntries(fresh.map(row => [row.sample.id, row.plan]))};
        const ack = await opts.request('register-sources', payload);
        if (!ack?.registered || !Array.isArray(ack.sample_ids) || ack.sample_ids.length !== fresh.length || fresh.some(row => !ack.sample_ids.includes(row.sample.id))) fail('worker did not acknowledge all staged sources');
        for (const row of fresh) registered.set(row.sample.id, {sample: row.sample, block: row.block});
      });
      registration = pending.catch(() => {});
      await pending;
    }
    async function commitStaged(stage, options = {}) {
      if (stage.committing) fail('this staged import is already being committed');
      guard(stage);
      stage.committing = true;
      try {
        const activate = options.activate !== false;
        const fresh = stage.rows.filter(row => !row.reuse);
        let edit = candidateFor(stage, options);
        await register(stage, fresh); guard(stage);
        // Other groups, selection and view can change during the worker ACK.
        // Build against the live workspace and apply only the destination append.
        const before = stage.background ? clone(stage.state) : stage.before;
        if (stage.background) edit = candidateFor(stage, options);
        const {candidate, groupId, added} = edit;
        rememberBlocks(stage);
        if (stage.spillNotes?.length) {
          const notice = '内嵌 SPILL 含未导入通道 ' + stage.spillNotes.join('、') + '；已按保留检测器取子矩阵，未导入通道的串色无法扣除。';
          stage.meta.warnings = Array.isArray(stage.meta.warnings) ? stage.meta.warnings : [];
          if (!stage.meta.warnings.includes(notice)) stage.meta.warnings.push(notice);
        }
        stage.meta.samples.push(...fresh.map(row => row.sample));
        if (!activate && stage.groupId && stage.state.workspace.entries.length) stage.state.workspace.entries.push(...added);
        else {
          stage.state.workspace = candidate.workspace;
          stage.state.ui = candidate.ui;
          stage.state.plan = candidate.plan;
        }
        const compensation = stage.plan?.compensation;
        const detectors = stage.rows[0]?.sample.spillover?.detectors?.length || 0;
        const compensationNote = compensation === 'embedded'
          ? '；已应用 FCS 内嵌补偿矩阵（' + detectors + ' 个检测器）'
          : (compensation && compensation !== 'none' ? '；已应用导入的补偿矩阵' : '；未补偿');
        const result = {imported: stage.rows.length, skipped: stage.skipped.length, groupId, sampleIds: stage.rows.map(row => row.sample.id)};
        options.onApplied?.(result);
        opts.commit(before, '已导入 ' + stage.rows.length + ' 个全量 FCS' + compensationNote +
          (stage.againCount ? '；其中 ' + stage.againCount + ' 个是已登记来源的再次导入（新建逻辑条目，共享事件）' : '') +
          (stage.spillNotes?.length ? '；内嵌 SPILL 已按保留检测器取子矩阵（忽略 ' + stage.spillNotes.join('、') + '）' : ''),
        {activate, groupId, batchId: options.batchId});
        return result;
      } finally {
        if (options.batchId === undefined && stage.generation === generation) { active = null; generation++; }
      }
    }
    function preview(stage, session, first) {
      return new Promise((resolve, reject) => {
        rejectPreview = reject;
        dialog = document.createElement('dialog'); dialog.id = 'fcs-import-dialog'; dialog.className = 'fcs-import-dialog'; dialog.setAttribute('aria-label', '导入 FCS 确认');
        const heading = document.createElement('h2'); heading.textContent = '导入 FCS'; dialog.appendChild(heading);
        const pending = session.items.filter(item => item.status === 'pending');
        const summary = document.createElement('div'); summary.className = 'import-summary';
        const count = document.createElement('strong'); count.textContent = pending.length + ' 个 FCS 文件';
        const destination = document.createElement('label');
        const group = document.createElement('input');
        group.type = 'text'; group.id = 'import-group-name'; group.maxLength = 100;
        group.placeholder = pending.length > 1 ? '导入 FCS' : '自动使用样本名';
        group.value = session.groupName || '';
        if (stage.groupId) destination.textContent = '加入分组 · ' + stage.destination.group.name;
        else destination.append('新分组名称', group);
        summary.append(count, destination); dialog.appendChild(summary);
        const title = document.createElement('h3'); title.textContent = '样本名称预览'; dialog.appendChild(title);
        const strip = document.createElement('input'); strip.type = 'checkbox'; strip.id = 'fcs-import-strip-index'; strip.checked = session.stripIndex;
        const common = document.createElement('input'); common.type = 'checkbox'; common.id = 'fcs-import-strip-common';
        common.checked = !!session.sharedPart && session.stripCommon; common.disabled = !session.sharedPart;
        for (const [input, text] of [[strip, '去掉文件名末尾编号，保留样本序号'],
          [common, session.sharedPart ? '去掉共同部分「' + session.sharedPart + '」' : '未检测到共同部分']]) {
          const label = document.createElement('label'); label.className = 'fcs-import-option'; label.append(input, text); dialog.appendChild(label);
        }
        const list = document.createElement('ul'); list.className = 'fcs-import-list'; dialog.appendChild(list);
        const selectable = first.descriptor.sample.channels;
        const section = document.createElement('fieldset'); section.className = 'fcs-import-channels';
        const legend = document.createElement('legend');
        legend.textContent = stage.peers.length ? '导入通道（已按目标分组预设）' : '导入通道（默认全部）';
        section.appendChild(legend);
        const boxes = [];
        for (const {pnn} of selectable) {
          const label = document.createElement('label'), input = document.createElement('input');
          input.type = 'checkbox'; input.checked = session.channels.includes(pnn); input.value = pnn;
          input.setAttribute('data-import-channel', pnn);
          label.append(input, pnn); section.appendChild(label); boxes.push(input);
        }
        const chosen = () => boxes.filter(box => box.checked).map(box => box.value);
        const actions = document.createElement('div'); actions.className = 'channel-actions';
        dialog.append(actions, section);
        const counter = document.createElement('span'); counter.setAttribute('role','status'); actions.appendChild(counter);
        const updateCount = () => {
          counter.textContent = '已选通道 ' + chosen().length + ' / ' + boxes.length;
          error.hidden = true;
        };
        for (const [label, apply] of [['全选', () => true], ['清空', () => false], ['恢复默认', box => session.channels.includes(box.value)]]) {
          const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = label;
          btn.onclick = () => { for (const box of boxes) box.checked = apply(box); updateCount(); };
          actions.appendChild(btn);
        }
        const fill = () => {
          list.replaceChildren();
          let prefix = session.prefixStart;
          for (const item of pending) {
            const li = document.createElement('li');
            const name = importName(item.file.name, strip.checked, common.checked ? session.sharedPart : '');
            const nameLabel = document.createElement('span');
            nameLabel.textContent = String(prefix++).padStart(3, '0') + '_' + name;
            nameLabel.title = item.file.name;
            const size = document.createElement('small');
            size.textContent = item === first ? first.descriptor.sample.event_count.toLocaleString() + ' 事件' : '待读取';
            li.append(nameLabel,size);
            list.appendChild(li);
          }
        };
        strip.onchange = common.onchange = fill;
        for (const input of boxes) input.onchange = updateCount;
        fill();
        const note = document.createElement('p');
        const excluded = session.items.filter(item => item.status === 'failed').length;
        note.className = 'import-note';
        note.textContent = '设置应用于本批文件。确认后读取完整数据并计算 SHA256，仅在本机处理。' + (excluded ? ' 已发现 ' + excluded + ' 个无法导入的文件。' : '') +
          (session.ignored ? ' 忽略 ' + session.ignored + ' 个非 FCS 文件。' : '');
        dialog.appendChild(note);
        const error = document.createElement('p'); error.id = 'fcs-import-error'; error.className = 'form-error'; error.setAttribute('role','alert'); updateCount(); dialog.appendChild(error);
        const yes = document.createElement('button'); yes.id = 'fcs-import-confirm'; yes.type = 'button'; yes.className = 'primary'; yes.textContent = '导入 ' + pending.length + ' 个文件';
        yes.onclick = () => {
          try { guard(stage); }
          catch (e) { reject(e); return; }
          const channels = chosen();
          if (!channels.length) { error.textContent = '请至少选择一个通道。'; error.hidden = false; return; }
          if (!stage.groupId) session.groupName = group.value.trim();
          try { project(first.descriptor.sample, channels, stage.destination); }
          catch (e) { error.textContent = readable(e); error.hidden = false; return; }
          rejectPreview = null; closeDialog(); resolve({channels, stripIndex: strip.checked, stripCommon: common.checked});
        };
        const no = document.createElement('button'); no.id = 'fcs-import-cancel'; no.type = 'button'; no.textContent = '取消'; no.onclick = cancel;
        const footer = document.createElement('div'); footer.className = 'dialog-actions';
        footer.append(no,yes); dialog.appendChild(footer);
        showDialog(heading);
      });
    }
    function markFailed(item, error, retryable = true) {
      item.status = 'failed'; item.error = readable(error); item.retryable = retryable;
      delete item.descriptor;
    }
    function destinationValid(session) {
      return opts.getState() === session.state && opts.getMeta() === session.meta &&
        target(session.state, session.meta, session.groupId)?.signature === session.signature;
    }
    function finishRun(session, signal, stopReason = '') {
      if (!owns(session, signal)) return;
      active = null; session.running = false; session.current = ''; session.stopReason = stopReason;
      const progress = progressFor(session), failed = progress.processed - progress.imported;
      renderProgress();
      notify('导入' + (stopReason ? '已暂停' : '结束') + ' · 成功 ' + progress.imported + '/' + progress.total +
        ' · 已处理 ' + progress.processed + '/' + progress.total + (failed ? ' · 失败 ' + failed : '') +
        (stopReason ? ' · ' + stopReason : ''), !!stopReason || failed > 0);
    }
    async function runBatch(session, signal, onFirst, initialStage = null, eligible = null) {
      try {
        for (const item of session.items) {
          if (!owns(session, signal)) return;
          if (item.status !== 'pending' || (eligible && !eligible.has(item))) continue;
          if (!destinationValid(session)) { finishRun(session, signal, '目标分组或工作台已变化'); return; }
          session.current = item.file.name; renderProgress();
          try {
            if (!checkFile(item.file)) fail('请选择 FCS 文件');
            const stage = initialStage || newStage({groupId: session.groupId}, true);
            initialStage = null;
            const row = await prepareRow(item, session.channels, stage, {remaining: budget - session.used});
            guard(stage);
            stage.rows.push(row); stage.plan = row.plan;
            stage.spillNotes = row.dropped;
            stage.stripIndex = session.stripIndex;
            stage.sharedPart = session.stripCommon ? session.sharedPart : '';
            stage.prefixStart = Math.max(session.prefixStart, nextPrefixStart(stage.meta, stage.state));
            stage.autoGroupName = !session.groupName;
            stage.groupName = session.groupName || (session.items.length > 1 ? '导入 FCS' : '');
            if (stage.groupName) stage.autoGroupName = false;
            nameStaged(stage);
            const result = await commitStaged(stage, {
              activate: !session.hasImported && session.activate, batchId: session.id,
              onApplied(applied) {
                item.status = 'imported'; delete item.error; delete item.descriptor;
                session.hasImported = true; session.groupId = applied.groupId; session.used += row.byteCost;
                session.signature = target(session.state, session.meta, session.groupId)?.signature;
                onFirst.resolve(applied);
              }
            });
            // Activation can normalize the plan. Compare future asynchronous
            // appends with the destination as it stood after this commit.
            if (owns(session, signal) && opts.getState() === session.state && opts.getMeta() === session.meta) {
              session.signature = target(session.state, session.meta, result.groupId)?.signature;
            }
          } catch (error) {
            if (!owns(session, signal)) return;
            if (error.name === 'AbortError') { finishRun(session, signal, '目标分组或工作台已变化'); onFirst.reject(error); return; }
            if (item.status === 'pending') markFailed(item, error);
          }
          if (owns(session, signal)) renderProgress();
        }
        finishRun(session, signal);
        const failed = session.items.filter(item => item.status === 'failed');
        if (!session.hasImported) onFirst.reject(new Error(failed.length ? failed[0].error : '没有可导入的 FCS'));
      } finally {
        onFirst.reject(new Error('FCS import cancelled or stale'));
      }
    }
    async function importFiles(files, options = {}) {
      reset();
      if (destroyed) abort();
      const controller = active = new AbortController(), {signal} = controller;
      const session = job = {id: ++batchSerial, items: [], ignored: 0, running: false, confirmed: false, used: 0,
        hasImported: false, activate: options.activate !== false, groupName: options.groupName};
      try {
        const initial = newStage(options);
        Object.assign(session, {state: initial.state, meta: initial.meta, groupId: initial.groupId, signature: initial.destination.signature});
        for (const item of orderedItems(files)) {
          const record = {...item, status: 'pending'};
          try { if (!checkFile(record.file)) { session.ignored++; continue; } }
          catch (error) { markFailed(record, error, false); }
          session.items.push(record);
        }
        if (!session.items.length) fail('没有可导入的 FCS' + (session.ignored ? '（忽略 ' + session.ignored + ' 个非 FCS 文件）' : ''));
        let first;
        for (const item of session.items) {
          if (item.status !== 'pending') continue;
          try {
            item.descriptor = await readDescriptor(item, initial);
            const channels = options.channels || preselected(item.descriptor.sample, initial.peers);
            project(item.descriptor.sample, channels, initial.destination);
            session.channels = channels.slice(); first = item; break;
          } catch (error) {
            if (!owns(session, signal) || error.name === 'AbortError') abort();
            markFailed(item, error);
          }
        }
        if (!first) fail(session.items.map(item => item.file.name + '：' + item.error).join('\n'));
        guard(initial);
        session.prefixStart = Number.isInteger(options.prefixStart) ? options.prefixStart : nextPrefixStart(initial.meta, initial.state);
        session.stripIndex = options.stripSampleIndex !== false && options.stripIndex !== false &&
          (options.stripSampleIndex === true || options.stripIndex === true);
        session.stripCommon = options.stripCommon === true;
        session.sharedPart = sharedNamePart(session.items.filter(item => item.status === 'pending').map(item => item.file.name));
        const interactive = document && options.confirm !== false;
        if (interactive) Object.assign(session, await preview(initial, session, first));
        guard(initial);
        // Confirmation has frozen import options. From here the browser job is
        // guarded by workspace identity and its destination, including file one.
        if (interactive) { initial.background = true; initial.signature = session.signature; }
        session.confirmed = session.running = true; renderProgress();
        const result = new Promise((resolve, reject) => {
          const stopped = () => reject(new Error('FCS import cancelled'));
          signal.addEventListener('abort', stopped, {once: true});
          runBatch(session, signal, {resolve, reject}, initial).catch(error => {
            if (owns(session, signal)) finishRun(session, signal, readable(error));
            reject(error);
          }).finally(() => signal.removeEventListener('abort', stopped));
        });
        return await result;
      } catch (error) {
        if (owns(session, signal)) {
          if (session.confirmed) finishRun(session, signal, readable(error));
          else { active = null; rejectPreview = null; closeDialog(); }
        }
        if (job === session && error.name !== 'AbortError' && !/cancelled/.test(error.message)) notify(readable(error), true);
        throw error;
      }
    }
    function continueBatch(retry) {
      const session = job;
      if (!session?.confirmed || session.running || active || destroyed) return Promise.resolve(false);
      if (!destinationValid(session)) {
        session.stopReason = '目标分组或工作台已变化，请重新导入剩余文件'; renderProgress();
        return Promise.resolve(false);
      }
      const eligible = session.items.filter(item => retry ? item.status === 'failed' && item.retryable : item.status === 'pending');
      if (!eligible.length) return Promise.resolve(false);
      if (retry) {
        for (const item of eligible) { item.status = 'pending'; delete item.error; }
      }
      const controller = active = new AbortController();
      session.running = true; session.stopReason = ''; renderProgress();
      return runBatch(session, controller.signal, {resolve() {}, reject() {}}, null, new Set(eligible)).then(() => true, error => {
        if (owns(session, controller.signal)) finishRun(session, controller.signal, readable(error));
        return false;
      });
    }
    function open(options = {}) {
      if (!document) fail('file chooser requires a browser document');
      const input = document.createElement('input'); input.type = 'file'; input.multiple = true; input.accept = '.fcs';
      if (options.folder) { input.setAttribute('webkitdirectory', ''); input.setAttribute('directory', ''); }
      input.onchange = () => { const files = Array.from(input.files || []); if (files.length) importFiles(files, options).catch(() => {}); input.remove(); };
      input.hidden = true; (document.body || document.documentElement).appendChild(input); input.click();
      input.addEventListener('cancel', () => input.remove(), {once: true});
    }
    function hasFiles(event) { return Array.from(event.dataTransfer?.types || []).includes('Files'); }
    listen(document, 'dragenter', dragEnter, true);
    listen(document, 'dragover', event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      const target = dropTargetFor(event);
      if (target) paintDropTarget(target);
      else if (lastDropTarget) paintDropTarget(lastDropTarget);
      event.dataTransfer.dropEffect = 'copy';
    }, true);
    listen(document, 'dragleave', dragLeave, true);
    listen(document, 'drop', event => {
      if (!hasFiles(event)) return;
      event.preventDefault(); event.stopPropagation();
      const target = dropTargetFor(event) || lastDropTarget;
      // A drop outside the sample rail and the layout sheet (toolbar, settings,
      // blank area) used to be discarded without any feedback. Fall back to the
      // active group so a dropped FCS file is never silently ignored.
      const fallbackGroup = !target && ws.activeGroup?.(opts.getState());
      if (!target && !fallbackGroup) { clearDropTarget(); notify('把 FCS 拖到样本栏或组图画布上，或使用“导入 FCS”按钮'); return; }
      const groupId = target ? (target.groupId || null) : fallbackGroup.id;
      clearDropTarget();
      reset(); const controller = active = new AbortController();
      collectDrop(event.dataTransfer, controller.signal).then(files => {
        if (active === controller && !controller.signal.aborted) return importFiles(files, {groupId}).catch(() => {});
      }).catch(error => {
        if (active !== controller) return;
        active = null;
        if (error.name !== 'AbortError') notify(readable(error), true);
      });
    }, true);
    listen(opts.button, 'click', () => open());
    const railButtons = new WeakSet();
    return {open, importFiles, stageFiles, commitStaged, cancel,
      getBlocks: () => ({...savedBlocks}), getProgress: () => progressFor(job),
      retryFailed: () => continueBatch(true), resume: () => continueBatch(false),
      clearDropTarget,
      destroy() { clearDropTarget(); reset(); destroyed = true; for (const remove of listeners) remove(); },
      get busy() { return !!active; },
      wireRail() {
        for (const [id, action] of [['cancel', cancel], ['retry', () => continueBatch(true)],
          ['resume', () => continueBatch(false)], ['dismiss', () => { if (!job?.running) reset(); }]]) {
          const button = byId('import-progress-' + id);
          if (!button || railButtons.has(button)) continue;
          railButtons.add(button); listen(button, 'click', action);
        }
        renderProgress();
      }};
  }
  const api = {createController, packColumns, validateCompatibility, restrictSpillover, defaultPlan, representation, identity, collectDrop, sharedNamePart, withoutSharedPart, orderFiles, compareFileOrder};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FacsFcsImport = api;
})(globalThis);
