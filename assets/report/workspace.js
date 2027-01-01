/* Pure, synchronous logical-sample/group model. No DOM, events, or dependencies.
 * CommonJS: require('./workspace.js'); browser: globalThis.FacsWorkspace.
 *
 * Binding protocol:
 *   init(state, meta) migrates legacy state and validates existing workspaces.
 *   It NEVER replaces an existing state.plan with a saved group plan.
 *   bind(state, meta) explicitly restores the active group's plan/view, including
 *   after JSON undo/redo/HTML snapshots have broken the plan reference alias.
 *   saveActive(state) records state.plan (including a newly REPLACED plan) and
 *   the allowlisted group view. Call before snapshots, persistence, or refresh.
 *   activate(...) saves the old group BEFORE selecting another logical entry.
 * Do not assign ui.sampleId before activate(), or call bind() on an unsaved plan.
 *
 * addGroup/duplicateEntry do not change selection. Duplicate without groupId
 * creates an isolated group cloned from the SOURCE entry's group. An explicit
 * groupId opts into that group's shared plan. Physical descriptors/events are
 * never changed or copied. entries() returns shallow read-only source overlays.
 * removeGroup deletes the group and its logical entries atomically; callers own
 * confirmation/undo. Removing the final group leaves one empty recovery group.
 * addGroup replaces empty recovery groups without moving or restoring entries.
 * bundle() is a portable analysis export (groups/plans and logical entries);
 * full state/HTML snapshots additionally retain collapsed groups and views.
 * Plan checks here are structural; the numerical engine validates geometry,
 * channels, transforms, compensation values, and gate evaluation separately.
 */
(function (root) {
  'use strict';
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const unsafe = new Set(['__proto__', 'constructor', 'prototype']);
  const viewKeys = ['parent', 'selected', 'x', 'y', 'type', 'dotPalette', 'linePalette', 'densityStyle', 'ranges', 'views', 'gateViews',
    'populationViews', 'tableColumns', 'denominator', 'treeCollapsed', 'trackingGate', 'trackingEnabled', 'backgate'];
  const plotTypes = new Set(['density', 'contour', 'dots', 'histogram']);
  const dotPalettes = new Set(['blue', 'teal', 'purple', 'orange', 'gray']);
  const linePalettes = new Set(['auto', 'blue', 'teal', 'purple', 'orange', 'gray']);
  const tableMetrics = new Set(['count', 'percent_parent', 'percent_total', 'percent_reference',
    'median', 'mean', 'geometric_mean', 'std', 'cv', 'rcv', 'q01', 'q05', 'q25', 'q75', 'q95', 'q99']);
  let serial = 0;

  function fail(message) { throw new Error('Workspace: ' + message); }
  function quadrantGeometry() {
    const q = root.FacsQuadrant || (typeof require === 'function' ? require('./quadrant.js') : null);
    if (!q) fail('FacsQuadrant is unavailable');
    return q;
  }
  function record(v) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === null || Object.getPrototypeOf(p) === null;
  }
  function object(v, label) { if (!record(v)) fail(label + ' must be an object'); }
  function id(v, label) {
    if (typeof v !== 'string' || !v.trim() || unsafe.has(v)) fail(label + ' must be a nonempty safe ID');
    return v;
  }
  function displayName(v, label) {
    if (typeof v !== 'string' || !v.trim()) fail(label + ' must be a nonempty name');
    return v.trim();
  }
  // Unlike JSON.parse/stringify, this rejects cycles, accessors, exotic values,
  // and prototype-pollution keys. Undefined object fields are simply optional.
  function clone(v, label = 'value', stack = new Set()) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v !== 'object' || (!Array.isArray(v) && !record(v))) fail(label + ' must contain only JSON data');
    if (stack.has(v)) fail(label + ' contains a cycle');
    stack.add(v);
    let result;
    if (Array.isArray(v)) {
      result = [];
      for (let i = 0; i < v.length; i++) {
        const d = Object.getOwnPropertyDescriptor(v, String(i));
        if (!d || !own(d, 'value')) fail(label + ' must not contain sparse arrays or accessors');
        result.push(clone(d.value, label + '[' + i + ']', stack));
      }
    } else {
      result = {};
      for (const key of Object.keys(v)) {
        if (unsafe.has(key)) fail(label + ' contains unsafe key ' + key);
        const d = Object.getOwnPropertyDescriptor(v, key);
        if (!d || !own(d, 'value')) fail(label + ' must not contain accessors');
        if (d.value !== undefined) result[key] = clone(d.value, label + '.' + key, stack);
      }
    }
    stack.delete(v);
    return result;
  }
  function emptyPlan() {
    return {schema_version: 1, compensation: 'none', data_state: 'uncompensated',
      panel: {}, transforms: {}, gates: [], statistics: [], plots: [], seed: 42};
  }
  function checkPlan(p) {
    object(p, 'plan');
    clone(p, 'plan');
    if (['format', 'groups', 'entries', 'workspace', 'version'].some(k => own(p, k))) fail('workspace/unsupported format is not a single plan');
    if (p.schema_version !== undefined && p.schema_version !== 1) fail('only plan schema_version=1 is supported');
    for (const key of ['panel', 'transforms', 'samples']) if (p[key] !== undefined) object(p[key], 'plan.' + key);
    for (const key of ['gates', 'statistics', 'plots']) {
      if (p[key] !== undefined && !Array.isArray(p[key])) fail('plan.' + key + ' must be an array');
    }
    if (p.compensation !== undefined && !['none', 'embedded'].includes(p.compensation) && !record(p.compensation)) fail('invalid compensation specification');
    if (p.data_state !== undefined && !['uncompensated', 'already_compensated'].includes(p.data_state)) fail('invalid data_state');
    const gateIds = new Set();
    for (const g of p.gates || []) {
      object(g, 'gate');
      id(g.id, 'gate.id');
      if (g.id === 'root' || gateIds.has(g.id)) fail('duplicate or reserved gate ID: ' + g.id);
      gateIds.add(g.id);
      if (g.parent !== undefined) id(g.parent, 'gate.parent');
      if (g.type !== undefined && !['rectangle', 'polygon', 'ellipse', 'boolean', 'quadrant'].includes(g.type)) fail('invalid gate type: ' + g.type);
      if (g.type === 'quadrant') {
        if (g.space !== undefined && !['raw', 'comp', 'transformed'].includes(g.space)) fail('invalid quadrant gate space');
        if (!Array.isArray(g.dimensions) || g.dimensions.length !== 2 ||
            g.dimensions.some(d => !record(d) || typeof d.channel !== 'string' || !d.channel.trim()) ||
            g.dimensions[0].channel === g.dimensions[1].channel) fail('quadrant needs two distinct channel dimensions');
        quadrantGeometry().normalize(g.quadrant);
      }
      if (g.dimensions !== undefined) {
        if (!Array.isArray(g.dimensions)) fail('gate.dimensions must be an array');
        for (const d of g.dimensions) { object(d, 'gate dimension'); if (d.channel !== undefined) id(d.channel, 'dimension.channel'); }
      }
      if (g.refs !== undefined) {
        if (!Array.isArray(g.refs)) fail('gate.refs must be an array');
        for (const ref of g.refs) id(ref, 'gate reference');
      }
    }
    for (const key of ['statistics', 'plots']) for (const item of p[key] || []) object(item, 'plan.' + key + ' item');
    return p;
  }
  function sources(meta) {
    object(meta, 'meta');
    if (!Array.isArray(meta.samples)) fail('meta.samples must be an array');
    const byId = new Map();
    for (const s of meta.samples) {
      object(s, 'physical sample');
      id(s.id, 'physical sample.id');
      if (byId.has(s.id)) fail('duplicate physical source ID: ' + s.id);
      displayName(s.name, 'physical sample.name');
      byId.set(s.id, s);
    }
    return byId;
  }
  function ranges(v) {
    if (!record(v)) return {};
    const out = {};
    for (const [key, value] of Object.entries(v)) {
      if (Array.isArray(value) && value.length === 2 && value.every(x => typeof x === 'number' && Number.isFinite(x)) && value[0] < value[1]) out[key] = value.slice();
    }
    return out;
  }
  // Keep display identities group-local without depending on the optional UI
  // projection module. Clone/allowlist here; gate-aware repair remains its job.
  function populationViews(input) {
    const out = {version: 1, items: [], gateParentView: {}};
    if (!record(input) || input.version !== 1 || !Array.isArray(input.items)) return out;
    const ids = new Set();
    for (const item of input.items) {
      if (!record(item) || typeof item.id !== 'string' || !item.id.trim() || unsafe.has(item.id) || ids.has(item.id) ||
          typeof item.populationId !== 'string' || !item.populationId.trim() || unsafe.has(item.populationId) || !record(item.view)) continue;
      const saved = {ranges: ranges(item.view.ranges)};
      for (const axis of ['x', 'y']) if (typeof item.view[axis] === 'string' && item.view[axis].trim() && !unsafe.has(item.view[axis])) saved[axis] = item.view[axis];
      if (plotTypes.has(item.view.type)) saved.type = item.view.type;
      if (dotPalettes.has(item.view.dotPalette)) saved.dotPalette = item.view.dotPalette;
      if (linePalettes.has(item.view.linePalette)) saved.linePalette = item.view.linePalette;
      if (['thumbnail', 'native'].includes(item.view.densityStyle)) saved.densityStyle = item.view.densityStyle;
      for (const field of ['colormap', 'histMode', 'transformSignature', 'viewOrigin']) if (typeof item.view[field] === 'string') saved[field] = item.view[field];
      ids.add(item.id);
      out.items.push({id: item.id, populationId: item.populationId, view: saved});
    }
    if (record(input.gateParentView)) for (const [childId, displayId] of Object.entries(input.gateParentView)) {
      if (childId.trim() && !unsafe.has(childId) && typeof displayId === 'string' && ids.has(displayId)) out.gateParentView[childId] = displayId;
    }
    return out;
  }
  function view(input) {
    if (input === undefined) input = {};
    object(input, 'group view');
    // Filter before cloning: global UI values are never persisted inside a group.
    const allowed = {};
    for (const key of viewKeys) if (own(input, key) && input[key] !== undefined) allowed[key] = input[key];
    const v = clone(allowed, 'group view');
    const out = {parent: 'root', selected: 'root', type: 'density', ranges: {}, views: {}, tableColumns: [], treeCollapsed: {}};
    for (const key of ['parent', 'selected', 'x', 'y', 'denominator', 'trackingGate']) {
      if (typeof v[key] === 'string' && v[key].trim() && !unsafe.has(v[key])) out[key] = v[key];
    }
    if (v.trackingGate === null) out.trackingGate = null;
    if (typeof v.trackingEnabled === 'boolean') out.trackingEnabled = v.trackingEnabled;
    if (typeof v.backgate === 'boolean') out.backgate = v.backgate;
    if (plotTypes.has(v.type)) out.type = v.type;
    if (dotPalettes.has(v.dotPalette)) out.dotPalette = v.dotPalette;
    if (linePalettes.has(v.linePalette)) out.linePalette = v.linePalette;
    if (['thumbnail', 'native'].includes(v.densityStyle)) out.densityStyle = v.densityStyle;
    out.ranges = ranges(v.ranges);
    if (record(v.views)) for (const [key, item] of Object.entries(v.views)) {
      if (!record(item)) continue;
      const saved = {};
      for (const axis of ['x', 'y']) if (typeof item[axis] === 'string' && item[axis].trim() && !unsafe.has(item[axis])) saved[axis] = item[axis];
      if (plotTypes.has(item.type)) saved.type = item.type;
      if (dotPalettes.has(item.dotPalette)) saved.dotPalette = item.dotPalette;
      if (linePalettes.has(item.linePalette)) saved.linePalette = item.linePalette;
      if (['thumbnail', 'native'].includes(item.densityStyle)) saved.densityStyle = item.densityStyle;
      if (record(item.ranges)) saved.ranges = ranges(item.ranges);
      for (const field of ['colormap', 'histMode', 'transformSignature', 'viewOrigin']) if (own(item, field)) saved[field] = clone(item[field], 'views.' + field);
      out.views[key] = saved;
    }
    if (record(v.gateViews)) {
      out.gateViews = {};
      for (const [key, item] of Object.entries(v.gateViews)) {
        if (!record(item)) continue;
        const saved = {};
        for (const axis of ['x', 'y']) if (typeof item[axis] === 'string' && item[axis].trim() && !unsafe.has(item[axis])) saved[axis] = item[axis];
        if (plotTypes.has(item.type)) saved.type = item.type;
        if (dotPalettes.has(item.dotPalette)) saved.dotPalette = item.dotPalette;
        if (linePalettes.has(item.linePalette)) saved.linePalette = item.linePalette;
        if (['thumbnail', 'native'].includes(item.densityStyle)) saved.densityStyle = item.densityStyle;
        if (record(item.ranges)) saved.ranges = ranges(item.ranges);
        // Definition views contain only JSON; panel identities/history remain
        // global. Main owns signature/origin semantics and migration labels.
        for (const field of ['colormap', 'histMode', 'transformSignature', 'viewOrigin']) if (own(item, field)) saved[field] = clone(item[field], 'gateViews.' + field);
        out.gateViews[key] = saved;
      }
    }
    if (own(v, 'populationViews')) out.populationViews = populationViews(v.populationViews);
    if (Array.isArray(v.tableColumns)) out.tableColumns = v.tableColumns.filter(record);
    if (Array.isArray(v.treeCollapsed)) out.treeCollapsed = v.treeCollapsed.filter(x => typeof x === 'string' && !unsafe.has(x));
    else if (record(v.treeCollapsed)) {
      for (const [key, value] of Object.entries(v.treeCollapsed)) if (typeof value === 'boolean') out.treeCollapsed[key] = value;
    }
    return out;
  }
  function workspace(state) {
    object(state, 'state');
    object(state.workspace, 'workspace');
    const w = state.workspace;
    if (w.version !== 1) fail('only workspace version=1 is supported');
    if (!Array.isArray(w.groups) || !w.groups.length || !Array.isArray(w.entries)) fail('workspace needs nonempty groups and an entries array');
    return w;
  }
  function checkWorkspace(w, bySource) {
    clone(w, 'workspace');
    const groups = new Map(), entries = new Map();
    if (w.version !== 1 || !Array.isArray(w.groups) || !w.groups.length || !Array.isArray(w.entries)) fail('invalid workspace structure/version');
    for (const g of w.groups) {
      object(g, 'group'); id(g.id, 'group.id'); displayName(g.name, 'group.name');
      if (groups.has(g.id)) fail('duplicate group ID: ' + g.id);
      if (g.collapsed !== undefined && typeof g.collapsed !== 'boolean') fail('group.collapsed must be boolean');
      if (g.recovery !== undefined && typeof g.recovery !== 'boolean') fail('group.recovery must be boolean');
      if (g.blank !== undefined && typeof g.blank !== 'boolean') fail('group.blank must be boolean');
      if (g.gatesApplyToAll !== undefined && typeof g.gatesApplyToAll !== 'boolean') fail('group.gatesApplyToAll must be boolean');
      if (g.compensationApplyToAll !== undefined && typeof g.compensationApplyToAll !== 'boolean') fail('group.compensationApplyToAll must be boolean');
      checkPlan(g.plan); view(g.view);
      groups.set(g.id, g);
    }
    for (const e of w.entries) {
      object(e, 'entry'); id(e.id, 'entry.id'); id(e.sourceId, 'entry.sourceId'); id(e.groupId, 'entry.groupId'); displayName(e.name, 'entry.name');
      if (entries.has(e.id)) fail('duplicate entry ID: ' + e.id);
      if (!groups.has(e.groupId)) fail('entry references missing group: ' + e.groupId);
      if (bySource && !bySource.has(e.sourceId)) fail('entry references missing physical source: ' + e.sourceId);
      if (e.copyOf !== undefined) id(e.copyOf, 'entry.copyOf');
      if (e.analysisCopy !== undefined && typeof e.analysisCopy !== 'boolean') fail('entry.analysisCopy must be boolean');
      if (e.plan !== undefined) checkPlan(e.plan);
      entries.set(e.id, e);
    }
    for (const e of w.entries) if (e.copyOf !== undefined) {
      const source = entries.get(e.copyOf);
      if (!source || source === e || source.sourceId !== e.sourceId) fail('invalid copyOf reference: ' + e.id);
      const seen = new Set([e.id]); let current = e;
      while (current.copyOf !== undefined) {
        if (seen.has(current.copyOf)) fail('copyOf cycle: ' + e.id);
        seen.add(current.copyOf); current = entries.get(current.copyOf);
        if (!current) fail('missing copyOf entry');
      }
    }
    return {groups, entries};
  }
  function activeGroup(state) {
    const w = workspace(state);
    const e = w.entries.find(x => x.id === state.ui?.sampleId);
    return e ? w.groups.find(g => g.id === e.groupId) || null : w.entries.length ? null : w.groups[0];
  }
  function requireGroup(state, groupId) {
    id(groupId, 'group ID');
    const g = workspace(state).groups.find(x => x.id === groupId);
    if (!g) fail('unknown group: ' + groupId);
    return g;
  }
  function requireEntry(state, entryId) {
    id(entryId, 'entry ID');
    const e = workspace(state).entries.find(x => x.id === entryId);
    if (!e) fail('unknown logical entry: ' + entryId);
    return e;
  }
  function objects(v, set = new Set()) {
    if (v && typeof v === 'object' && !set.has(v)) {
      set.add(v); for (const child of Object.values(v)) objects(child, set);
    }
    return set;
  }
  // Older reports stored a workspace-wide default. Explicit group preferences
  // take precedence so switching one group never changes another group's gates.
  // Legacy entry plans were independent in both dimensions. Keep that default
  // until an explicit group preference is recorded. A mixed workspace still
  // materializes full plans, so old v2 readers can reproduce every entry.
  function scopes(state, group = activeGroup(state)) {
    const gates = (group?.gatesApplyToAll ?? state.ui?.gatesApplyToAll) !== false;
    return {gates, compensation: group?.compensationApplyToAll ?? gates};
  }
  function usesEntryPlans(state, group = activeGroup(state)) {
    const mode = scopes(state, group);
    return !mode.gates || !mode.compensation;
  }
  function withCompensation(base, donor) {
    const next = {...base};
    for (const key of ['data_state','compensation']) {
      if (own(donor,key)) next[key] = donor[key]; else delete next[key];
    }
    return next;
  }
  function effectivePlan(state, group, entry) {
    const base = group?.plan || state.plan;
    if (!entry?.plan || !group) return base;
    const mode = scopes(state,group);
    if (mode.gates === mode.compensation) return mode.gates ? base : entry.plan;
    return mode.gates ? withCompensation(base,entry.plan) : withCompensation(entry.plan,base);
  }
  function entryPlan(state, group, entry) {
    if (!usesEntryPlans(state, group) || !group || !entry) return group ? group.plan : state.plan;
    const plan = effectivePlan(state, group, entry);
    if (entry.plan !== plan) { entry.plan = clone(plan); checkPlan(entry.plan); }
    return entry.plan;
  }
  // Preview a scope transition, including a one-time compensation copy. Do
  // not mutate live state before confirmation and all validation requests.
  function scopeProposal(state, kind, shared, once = false) {
    if (!['gates','compensation'].includes(kind) || typeof shared !== 'boolean' ||
        (once && kind !== 'compensation')) fail('invalid scope change');
    const group = activeGroup(state), mode = scopes(state,group), active = requireEntry(state,state.ui.sampleId);
    if (!group || group.id !== active.groupId) fail('活动分组已更改');
    const nextMode = {...mode, [kind]: once ? mode[kind] : shared};
    const copy = shared || once;
    function update(plan) {
      if (!copy) return clone(plan);
      if (kind === 'gates') return clone(withCompensation(state.plan,plan));
      return clone(withCompensation(plan,state.plan));
    }
    const items = state.workspace.entries.filter(e=>e.groupId===group.id).map(entry=>{
      const prior = entry===active ? state.plan : effectivePlan(state,group,entry);
      const plan = update(prior);
      if (kind==='compensation' && copy && (prior.data_state || 'uncompensated') !== (plan.data_state || 'uncompensated')) {
        fail('样本「'+entry.name+'」的数据补偿状态与当前样本不同，不能直接同步。请分别核对来源和输入状态。');
      }
      checkPlan(plan);
      const differs = key => stable(plan[key]) !== stable(prior[key]);
      return {id:entry.id, name:entry.name, sourceId:entry.sourceId, plan,
        changed: stable(plan)!==stable(prior),
        gates:differs('gates'), compensation:differs('compensation')||differs('data_state'),
        transforms:differs('transforms'), other:['statistics','plots','panel','samples','seed'].some(differs)};
    });
    return {groupId:group.id, activeId:active.id, mode:nextMode, items,
      groupPlan: once ? clone(group.plan) : update(group.plan)};
  }
  function applyScope(state, change) {
    const group = activeGroup(state);
    if (group.id !== change.groupId || state.ui.sampleId!==change.activeId) fail('活动样本已更改');
    const entries = state.workspace.entries.filter(e=>e.groupId===group.id);
    if (entries.length!==change.items.length || entries.some((e,i)=>e.id!==change.items[i].id || e.sourceId!==change.items[i].sourceId)) fail('样本列表已更改');
    group.gatesApplyToAll = change.mode.gates;
    group.compensationApplyToAll = change.mode.compensation;
    group.plan = change.groupPlan;
    const perEntry = usesEntryPlans(state,group);
    for (const [i,entry] of entries.entries()) {
      if (perEntry) entry.plan = change.items[i].plan;
      else delete entry.plan;
      if (entry.id===change.activeId) state.plan = perEntry ? entry.plan : group.plan;
    }
  }
  // Live callers can accidentally supply the same plan or nested gate array to
  // multiple groups. Keep the active plan identity; detach only overlapping ones.
  function isolate(w, active) {
    const seen = new Set();
    const ordered = active ? [active, ...w.groups.filter(g => g !== active)] : w.groups;
    const detach = (holder, key) => {
      let refs = objects(holder[key]);
      if ([...refs].some(o => seen.has(o))) { holder[key] = clone(holder[key]); refs = objects(holder[key]); }
      for (const ref of refs) seen.add(ref);
    };
    for (const g of ordered) detach(g, 'plan');
    for (const e of w.entries) if (e.plan !== undefined) detach(e, 'plan');
  }
  function nextId(prefix, w, extra = []) {
    const used = new Set([...w.groups.map(g => g.id), ...w.entries.map(e => e.id), ...extra]);
    if (typeof root.crypto?.randomUUID === 'function') {
      try { const value = prefix + '-' + root.crypto.randomUUID(); if (!used.has(value)) return value; } catch (_) { /* e.g. restricted file origin */ }
    }
    let value;
    do { value = prefix + '-' + Date.now().toString(36) + '-' + (++serial).toString(36); } while (used.has(value));
    return value;
  }
  function uniqueName(base, values) {
    const used = new Set(values); let name = base, n = 2;
    while (used.has(name)) name = base + ' ' + n++;
    return name;
  }
  function restoreExperimentGroupIndex(entry, source) {
    const original = source.source?.name;
    if (!/^fcs-/.test(entry.sourceId) || typeof original !== 'string') return;
    const parts = /^(.*_Experiment_Group)_(\d+)(\.fcs)$/i.exec(original);
    const display = /^(\d{3,})(?:_(.*))?\.fcs$/i.exec(entry.name);
    if (!parts || !display) return;
    const [, base, number, extension] = parts;
    const [, prefix, stem] = display;
    const recovered = stem === base ? prefix + '_' + original
      : stem === undefined ? prefix + '_' + number + extension : null;
    if (recovered && recovered.length <= 150) entry.name = recovered;
  }
  function init(state, meta) {
    object(state, 'state');
    const bySource = sources(meta);
    if (state.ui !== undefined) object(state.ui, 'state.ui');
    if (!own(state, 'workspace') || state.workspace === undefined) {
      checkPlan(state.plan);
      const w = {version: 1, groups: [], entries: []};
      const groupId = nextId('group', w, bySource.keys());
      // A file without sources owns one implicit group. The sidebar hides it until
      // the first import or an explicit "新增分组" claims it, so a blank workbench
      // never shows a preset empty group.
      const g = {id: groupId, name: '全部样本', collapsed: false, plan: state.plan, view: view(state.ui),
                 ...(bySource.size ? {} : {blank: true})};
      w.groups.push(g);
      for (const s of bySource.values()) w.entries.push({id: s.id, sourceId: s.id, name: s.name, groupId});
      state.workspace = w;
    } else {
      const w = workspace(state);
      checkWorkspace(w, bySource);
      if (state.plan !== undefined) checkPlan(state.plan);
    }
    state.ui ||= {};
    const w = workspace(state);
    for (const entry of w.entries) restoreExperimentGroupIndex(entry, bySource.get(entry.sourceId));
    if (!w.entries.some(e => e.id === state.ui.sampleId)) state.ui.sampleId = w.entries[0]?.id ?? null;
    for (const g of w.groups) { g.collapsed ??= false; g.view = view(g.view); }
    isolate(w, activeGroup(state));
    return state;
  }
  function repairView(state, source) {
    const branch = state.ui.subsetBranchId && state.subsetAnalyses?.items?.find(b => b.id === state.ui.subsetBranchId && b.groupId === activeGroup(state)?.id);
    const valid = new Set(['root', ...((branch?.plan || state.plan).gates || []).map(g => g.id)]);
    if (!valid.has(state.ui.parent)) state.ui.parent = 'root';
    if (!valid.has(state.ui.selected)) state.ui.selected = state.ui.parent;
    if (state.ui.denominator !== undefined && !valid.has(state.ui.denominator)) delete state.ui.denominator;
    const channels = (source?.channels || []).map(c => c.pnn);
    if (channels.length) {
      if (!channels.includes(state.ui.x)) state.ui.x = channels.find(c => c === 'FSC-A') || channels[0];
      if (!channels.includes(state.ui.y)) state.ui.y = channels.find(c => c === 'SSC-A') || channels[1] || channels[0];
    }
  }
  function applyView(ui, value) {
    for (const key of viewKeys) delete ui[key];
    Object.assign(ui, view(value));
  }
  function mergeBranchView(previous, saved) {
    const out = clone(previous || {});
    // Branch-only metadata stays intact, but a missing/invalid palette must not
    // leak back from the previous snapshot after the view sanitizer dropped it.
    delete out.dotPalette;
    delete out.linePalette;
    delete out.densityStyle;
    return {...out, ...saved};
  }
  function bind(state, meta) {
    init(state, meta);
    const g = activeGroup(state);
    const e = state.workspace.entries.find(x => x.id === state.ui.sampleId);
    if (g) state.plan = entryPlan(state, g, e);
    const branch = state.ui.subsetBranchId && state.subsetAnalyses?.items?.find(b => b.id === state.ui.subsetBranchId && b.groupId === g.id);
    if (!branch) delete state.ui.subsetBranchId;
    applyView(state.ui, branch?.view || g.view);
    repairView(state, e && meta.samples.find(s => s.id === e.sourceId));
    if (branch) branch.view = mergeBranchView(branch.view, view(state.ui));
    else g.view = view(state.ui);
    return state;
  }
  function saveActive(state) {
    const w = workspace(state), g = activeGroup(state);
    if (!g) fail('active entry is missing; call init/bind or activate first');
    checkPlan(state.plan);
    const savedView = view(state.ui);
    // Per-sample gates belong to the active logical entry; otherwise the plan is
    // the group's own and every sample in it follows the same gate tree.
    const entry = usesEntryPlans(state, g) ? w.entries.find(x => x.id === state.ui?.sampleId) : null;
    if (entry) {
      entry.plan = state.plan;
      const mode = scopes(state,g);
      // Preserve the inactive dimension of the shared template and every
      // existing entry. Clones prevent live drag previews leaking to siblings.
      if (mode.gates !== mode.compensation) {
        const base = mode.gates ? withCompensation(state.plan,g.plan) : withCompensation(g.plan,state.plan);
        if (JSON.stringify(base) !== JSON.stringify(g.plan)) {
          g.plan = clone(base);
          for (const peer of w.entries) if (peer !== entry && peer.groupId === g.id && peer.plan) {
            peer.plan = clone(effectivePlan(state,g,peer));
          }
        }
      }
    } else g.plan = state.plan;
    const branch = state.ui.subsetBranchId && state.subsetAnalyses?.items?.find(b => b.id === state.ui.subsetBranchId && b.groupId === g.id);
    if (branch) { checkPlan(branch.plan); branch.view = mergeBranchView(branch.view, savedView); }
    else g.view = savedView;
    isolate(w, g);
    return state;
  }
  function entries(state, meta, groupId) {
    const bySource = sources(meta), w = workspace(state);
    const index = checkWorkspace(w, bySource);
    if (groupId !== undefined) requireGroup(state, groupId);
    return w.entries.filter(e => groupId === undefined || e.groupId === groupId).map(e => {
      const source = bySource.get(e.sourceId), g = index.groups.get(e.groupId);
      return {...source, id: e.id, sourceId: source.id, name: e.name,
        groupId: g.id, groupName: g.name, isCopy: e.copyOf !== undefined || e.analysisCopy === true};
    });
  }
  function activate(state, meta, entryId) {
    init(state, meta);
    const e = requireEntry(state, entryId), target = requireGroup(state, e.groupId);
    const previous = activeGroup(state);
    saveActive(state);
    const wasSubset = !!state.ui.subsetBranchId;
    delete state.ui.subsetBranchId;
    state.ui.sampleId = e.id;
    state.plan = entryPlan(state, target, e);
    if (previous !== target || wasSubset) applyView(state.ui, target.view);
    repairView(state, meta.samples.find(s => s.id === e.sourceId));
    target.view = view(state.ui);
    return state;
  }
  function addGroup(state, name, options = {}) {
    object(options, 'addGroup options');
    const w = workspace(state);
    let groupName;
    if (name === undefined) {
      let n = 1; const used = new Set(w.groups.map(g => g.name));
      do { groupName = '分组 ' + n++; } while (used.has(groupName));
    } else groupName = displayName(name, 'group name');
    if (options.copyPlan !== undefined && typeof options.copyPlan !== 'boolean') fail('copyPlan must be boolean');
    const implicit = w.groups.length === 1 && w.groups[0].blank === true && !w.entries.length;
    saveActive(state);
    const source = activeGroup(state), copyPlan = options.copyPlan !== false;
    if (implicit) {
      // The first import or explicit group creation claims the hidden placeholder
      // instead of leaving a preset empty group behind.
      const g = w.groups[0];
      delete g.blank;
      g.name = groupName;
      g.collapsed = false;
      g.plan = copyPlan ? clone(source.plan) : emptyPlan();
      g.view = view(copyPlan ? source.view : {});
      if (!copyPlan) { state.plan = g.plan; applyView(state.ui, g.view); }
      return g.id;
    }
    const g = {id: nextId('group', w), name: groupName, collapsed: false,
      plan: copyPlan ? clone(source.plan) : emptyPlan(), view: view(copyPlan ? source.view : {})};
    const occupied = new Set(w.entries.map(e => e.groupId));
    const groups = w.groups.filter(group => group.recovery !== true || occupied.has(group.id));
    const replaceActive = !groups.includes(source);
    w.groups = [...groups, g];
    if (replaceActive) {
      // With no entries the first group owns state.plan. Do not let the next
      // saveActive overwrite its plan with the discarded placeholder's plan.
      const target = activeGroup(state);
      state.plan = entryPlan(state, target, w.entries.find(x => x.id === state.ui.sampleId));
      applyView(state.ui, target.view);
      repairView(state);
      target.view = view(state.ui);
    }
    return g.id;
  }
  function renameGroup(state, groupId, name) {
    const g = requireGroup(state, groupId); g.name = displayName(name, 'group name'); return g;
  }
  function setCollapsed(state, groupId, collapsed) {
    if (typeof collapsed !== 'boolean') fail('collapsed must be boolean');
    const g = requireGroup(state, groupId); g.collapsed = collapsed; return g;
  }
  function transferredPlan(state, source, target, entry) {
    // Background imports can still be using the source template. Visiting an
    // entry (which materializes entry.plan) must not change the transfer.
    if (!usesEntryPlans(state,target) || !usesEntryPlans(state,source)) return undefined;
    const plan = effectivePlan(state,source,entry);
    return clone(effectivePlan(state,target,{plan}));
  }
  function moveEntry(state, meta, entryId, targetGroupId) {
    init(state, meta);
    const e = requireEntry(state, entryId), target = requireGroup(state, targetGroupId);
    const isActive = state.ui.sampleId === e.id;
    // Save before changing groupId: activeGroup() must still name the old group.
    saveActive(state);
    if (e.groupId === target.id) return e;
    const plan = transferredPlan(state,requireGroup(state,e.groupId),target,e);
    e.groupId = target.id;
    if (plan) e.plan = plan;
    else delete e.plan;
    if (isActive) {
      delete state.ui.subsetBranchId;
      state.plan = entryPlan(state, target, e);
      applyView(state.ui, target.view);
      repairView(state, meta.samples.find(s => s.id === e.sourceId));
      target.view = view(state.ui);
    }
    return e;
  }
  // Deletes logical entries only. IDs are deduplicated in caller order and the
  // whole request is validated before init/saveActive can touch live state.
  // Selection fallback uses nearest original workspace order (next wins ties),
  // preferring entries in expanded groups. Search/plot-board state is UI-owned.
  // Returns {removed, activeEntryId, empty}; the caller owns one batch undo step.
  function removeEntries(state, meta, ids) {
    object(state, 'state');
    if (!Array.isArray(ids)) fail('entry IDs must be an array');
    const requested = [...new Set(ids)];
    for (const entryId of requested) id(entryId, 'entry ID');
    const bySource = sources(meta);
    const existing = own(state, 'workspace') && state.workspace !== undefined;
    const known = existing ? checkWorkspace(workspace(state), bySource).entries : bySource;
    for (const entryId of requested) if (!known.has(entryId)) fail('unknown logical entry: ' + entryId);
    if (!requested.length) return {removed: [], activeEntryId: state.ui?.sampleId ?? null, empty: !known.size};
    init(state, meta);
    const w = workspace(state), removed = new Set(requested), previous = activeGroup(state);
    const original = new Map(w.entries.map(e => [e.id, e]));
    const activeIndex = w.entries.findIndex(e => e.id === state.ui.sampleId);
    const remaining = w.entries.filter(e => !removed.has(e.id));
    let chosen = original.get(state.ui.sampleId);
    if (removed.has(state.ui.sampleId)) {
      const visible = new Set(w.groups.filter(g => !g.collapsed).map(g => g.id));
      const preferred = remaining.filter(e => visible.has(e.groupId));
      const candidates = new Set((preferred.length ? preferred : remaining).map(e => e.id));
      chosen = undefined;
      for (let distance = 1; distance < w.entries.length && !chosen; distance++) {
        for (const position of [activeIndex + distance, activeIndex - distance]) {
          const entry = w.entries[position];
          if (entry && candidates.has(entry.id)) { chosen = entry; break; }
        }
      }
    }
    // Resolve against the intact ancestry, before changing any copyOf fields.
    const repairs = remaining.filter(e => removed.has(e.copyOf)).map(entry => {
      let ancestor = original.get(entry.copyOf);
      while (ancestor && removed.has(ancestor.id)) ancestor = original.get(ancestor.copyOf);
      return {entry, ancestor};
    });
    saveActive(state);
    const groupsBefore = new Set(w.entries.map(entry => entry.groupId));
    w.entries = remaining;
    // Deleting the last sample of a group removes that group as well. An empty
    // workspace keeps one container, hidden as a blank placeholder that the next
    // import or "新增分组" claims.
    const removedGroups = new Set();
    if (!remaining.length) {
      const keep = w.groups[0];
      for (const group of w.groups.slice(1)) removedGroups.add(group.id);
      w.groups = keep ? [keep] : [];
      if (keep) keep.blank = true;
    } else for (const groupId of groupsBefore) {
      if (!remaining.some(entry => entry.groupId === groupId) && w.groups.length > 1) {
        const index = w.groups.findIndex(group => group.id === groupId);
        if (index >= 0) { w.groups.splice(index, 1); removedGroups.add(groupId); }
      }
    }
    if (removedGroups.size && state.subsetAnalyses?.items) state.subsetAnalyses.items = state.subsetAnalyses.items.filter(branch => !removedGroups.has(branch.groupId));
    for (const {entry, ancestor} of repairs) {
      if (ancestor) entry.copyOf = ancestor.id;
      else { delete entry.copyOf; entry.analysisCopy = true; }
    }
    if (removed.has(state.ui.sampleId)) {
      const target = chosen ? w.groups.find(g => g.id === chosen.groupId) : w.groups[0];
      const wasSubset = !!state.ui.subsetBranchId;
      delete state.ui.subsetBranchId;
      state.ui.sampleId = chosen?.id ?? null;
      state.plan = entryPlan(state, target, chosen);
      if (previous !== target || wasSubset) applyView(state.ui, target.view);
      repairView(state, chosen && bySource.get(chosen.sourceId));
      target.view = view(state.ui);
    }
    const valid = new Set(remaining.map(e => e.id));
    if (Array.isArray(state.ui.sampleSelection)) state.ui.sampleSelection = [...new Set(state.ui.sampleSelection.filter(entryId => valid.has(entryId)))];
    if (state.ui.sampleAnchor !== undefined && !valid.has(state.ui.sampleAnchor)) state.ui.sampleAnchor = null;
    return {removed: requested, activeEntryId: state.ui.sampleId, empty: !remaining.length};
  }
  // Explicit whole-group deletion; confirmation belongs to the controller. Work
  // only on a candidate until all removal, copy/selection repair, and binding
  // succeed, including when an invalid request would otherwise normalize state.
  function removeGroup(state, meta, groupId) {
    object(state, 'state');
    requireGroup(state, groupId);
    const candidate = {workspace: clone(state.workspace, 'workspace'),
      plan: clone(state.plan, 'plan'), ui: clone(state.ui || {}, 'state.ui'),
      ...(state.subsetAnalyses === undefined ? {} : {subsetAnalyses:clone(state.subsetAnalyses, 'subsetAnalyses')})};
    init(candidate, meta);
    saveActive(candidate);
    const w = workspace(candidate), removedEntries = w.entries.filter(e => e.groupId === groupId).map(e => e.id);
    removeEntries(candidate, meta, removedEntries);
    const previous = activeGroup(candidate);
    const remaining = w.groups.filter(g => g.id !== groupId);
    if (!remaining.length) remaining.push({id: nextId('group', w, meta.samples.map(s => s.id)),
      name: '未分组', collapsed: false, recovery: true, plan: emptyPlan(), view: view({})});
    w.groups = remaining;
    // removeEntries can leave an empty workspace bound to the group being
    // deleted. Its replacement must own both plan and group-local view.
    if (previous !== activeGroup(candidate)) bind(candidate, meta);
    checkWorkspace(w, sources(meta));
    const result = {removedGroupId: groupId, removedEntries,
      activeEntryId: candidate.ui.sampleId, empty: !w.entries.length};
    state.workspace = w; state.ui = candidate.ui; state.plan = candidate.plan;
    return result;
  }
  function duplicateEntry(state, meta, entryId, options = {}) {
    object(options, 'duplicateEntry options');
    init(state, meta);
    const original = requireEntry(state, entryId), w = workspace(state);
    if (options.groupId !== undefined) requireGroup(state, options.groupId);
    const base = options.name === undefined ? original.name + ' 副本' : displayName(options.name, 'entry name');
    saveActive(state);
    const source = requireGroup(state, original.groupId);
    let groupId = options.groupId;
    if (groupId === undefined) {
      groupId = nextId('group', w, meta.samples.map(s => s.id));
      const mode = scopes(state,source);
      w.groups.push({id: groupId, name: uniqueName(base, w.groups.map(g => g.name)),
        collapsed: false, plan: clone(source.plan), view: view(source.view),
        gatesApplyToAll:mode.gates, compensationApplyToAll:mode.compensation});
    }
    const plan = transferredPlan(state,source,requireGroup(state,groupId),original);
    const e = {id: nextId('entry', w, meta.samples.map(s => s.id)), sourceId: original.sourceId,
      name: uniqueName(base, w.entries.map(x => x.name)), groupId, copyOf: original.id,
      ...(plan ? {plan} : {})};
    w.entries.push(e);
    return e;
  }
  function renameEntry(state, entryId, name) {
    const e = requireEntry(state, entryId); e.name = displayName(name, 'entry name'); return e;
  }
  function fingerprint(source, includeRepresentation = false) {
    const s = source.source || {};
    if (s.path !== undefined && typeof s.path !== 'string') fail('source.path must be a string');
    if (s.sha256 !== undefined && typeof s.sha256 !== 'string') fail('source.sha256 must be a string');
    const result = {path: s.path || '', sha256: s.sha256 || ''};
    for (const key of ['name', 'size', 'relativePath', 'representation']) if (s[key] !== undefined) result[key] = clone(s[key], 'source.' + key);
    if (result.representation === undefined && source.representation !== undefined) result.representation = clone(source.representation, 'representation');
    if (source.representation !== undefined && s.representation !== undefined &&
        representationKey(source.representation) !== representationKey(s.representation)) fail('conflicting physical source representations');
    if (includeRepresentation && result.representation === undefined && Number.isSafeInteger(source.event_count) &&
        Number.isSafeInteger(source.total_count) && source.event_count === source.total_count && Array.isArray(source.channels)) {
      result.representation = importRepresentation(source);
    }
    return result;
  }
  const stable = value => JSON.stringify(value, (_, item) => record(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item);
  function importRepresentation(sample) {
    const api = root.FacsFcsImport || (typeof require === 'function' ? require('./fcs-import.js') : null);
    return api?.representation(sample);
  }
  function representationKey(value) {
    if (value === undefined || value === null) return stable(value);
    const r = clone(value, 'source representation');
    // Same equivalence as the importer: full events have no sampling RNG
    // and packed column order is irrelevant. Keep subset identities strict.
    if (r.version === 1 && r.preprocessing === 'flowkit-preprocess-v1' &&
        r.scope === 'all' && Number.isSafeInteger(r.event_count) && r.event_count >= 0 &&
        r.event_count === r.total_count && Array.isArray(r.channels) && r.channels.length &&
        r.channels.every(c => typeof c === 'string' && c.trim()) && new Set(r.channels).size === r.channels.length) {
      return stable(importRepresentation({representation:r}) ?? r);
    }
    return stable(r);
  }
  function scopedView(input, plans) {
    const saved = view(input), ids = new Set(['root', ...plans.flatMap(p => (p.gates || []).map(g => g.id))]);
    for (const key of ['parent', 'selected', 'denominator', 'trackingGate']) if (!ids.has(saved[key])) delete saved[key];
    for (const key of ['views', 'gateViews']) if (saved[key]) {
      saved[key] = Object.fromEntries(Object.entries(saved[key]).filter(([gateId]) => ids.has(gateId)));
      for (const item of Object.values(saved[key])) {
        if (!['classic', 'viridis', 'gray'].includes(item.colormap)) delete item.colormap;
        if (!['count', 'mode'].includes(item.histMode)) delete item.histMode;
        for (const field of ['transformSignature', 'viewOrigin']) if (typeof item[field] !== 'string') delete item[field];
      }
    }
    if (saved.populationViews) {
      saved.populationViews.items = saved.populationViews.items.filter(item => ids.has(item.populationId));
      const displays = new Set(saved.populationViews.items.map(item => item.id));
      saved.populationViews.gateParentView = Object.fromEntries(Object.entries(saved.populationViews.gateParentView)
        .filter(([gateId, displayId]) => ids.has(gateId) && displays.has(displayId)));
      if (!saved.populationViews.items.length) delete saved.populationViews;
    }
    saved.tableColumns = saved.tableColumns.filter(c => ids.has(c.gate) &&
      (c.denominator === undefined || ids.has(c.denominator)) && tableMetrics.has(c.metric))
      .map(c => Object.fromEntries(['gate', 'channel', 'metric', 'denominator'].filter(k => typeof c[k] === 'string').map(k => [k, c[k]])));
    // Collapse state and cursor/highlight are not needed to use a portable plan.
    for (const key of ['treeCollapsed', 'trackingEnabled', 'trackingGate', 'backgate']) delete saved[key];
    for (const [key, value] of Object.entries(saved)) if (value && typeof value === 'object' && !Object.keys(value).length) delete saved[key];
    return saved;
  }
  function bundle(state, meta, options = {}) {
    init(state, meta); saveActive(state);
    const bySource = sources(meta), w = workspace(state), groups = checkWorkspace(w, bySource).groups;
    const perEntry = w.groups.some(g => usesEntryPlans(state, g));
    const version = options.version ?? (perEntry ? 2 : 1);
    if (![1, 2].includes(version) || (version === 1 && perEntry)) fail('per-entry plans require bundle version=2');
    return {format: 'facs-workspace-1', version,
      groups: w.groups.map(g => ({id: g.id, name: g.name, plan: clone(g.plan),
        ...(g.recovery === undefined ? {} : {recovery: g.recovery}),
        ...(version === 2 ? {gatesApplyToAll: !usesEntryPlans(state, g),
          ...(scopes(state,g).gates !== scopes(state,g).compensation ? {scopes:scopes(state,g)} : {}),
          view: scopedView(g.view, [g.plan, ...w.entries.filter(e => e.groupId === g.id).map(e => effectivePlan(state, g, e))])} : {})})),
      entries: w.entries.map(e => {
        const g = groups.get(e.groupId), source = bySource.get(e.sourceId);
        return {id: e.id, sourceId: e.sourceId, name: e.name, groupId: e.groupId,
          ...(e.copyOf === undefined ? {} : {copyOf: e.copyOf}),
          ...(e.analysisCopy === undefined ? {} : {analysisCopy: e.analysisCopy}),
          ...(version === 2 && usesEntryPlans(state, g) ? {plan: clone(effectivePlan(state, g, e))} : {}),
          source: fingerprint(source, version === 2)};
      })};
  }
  function matchesRepresentation(saved, source) {
    return saved === undefined || representationKey(fingerprint(source, true).representation ?? null) === representationKey(saved);
  }
  function sourceFor(entry, bySource, v2) {
    id(entry.sourceId, 'bundle entry.sourceId');
    if (entry.source !== undefined) object(entry.source, 'bundle source');
    const source = entry.source || {};
    if (source.path !== undefined && typeof source.path !== 'string') fail('bundle source.path must be a string');
    if (source.sha256 !== undefined && typeof source.sha256 !== 'string') fail('bundle source.sha256 must be a string');
    const hash = (source.sha256 || '').trim().toLowerCase();
    if (v2 && !/^[a-f0-9]{64}$/.test(hash)) fail('invalid bundle source SHA256 for ' + entry.sourceId);
    const compatibleRepresentation = s => matchesRepresentation(source.representation, s);
    const exact = bySource.get(entry.sourceId);
    if (exact) {
      const actual = fingerprint(exact).sha256.trim().toLowerCase();
      if (hash && (v2 || actual) && hash !== actual) fail('sourceId/SHA256 conflict for ' + entry.sourceId);
      if (!compatibleRepresentation(exact)) fail('sourceId/representation conflict for ' + entry.sourceId);
      return exact;
    }
    if (!hash) fail('missing physical source for ' + entry.sourceId + '; no SHA256 fallback');
    if (v2 && !record(source.representation)) fail('source representation is required to relocate ' + entry.sourceId);
    const matches = [...bySource.values()].filter(s => fingerprint(s).sha256.trim().toLowerCase() === hash && compatibleRepresentation(s));
    if (matches.length !== 1) fail('SHA256 source match must be unique for ' + entry.sourceId + '; got ' + matches.length);
    return matches[0];
  }
  function loadBundle(state, meta, input) {
    object(state, 'state');
    const bySource = sources(meta), data = clone(input, 'bundle');
    object(data, 'bundle');
    if (data.format !== 'facs-workspace-1' || ![1, 2].includes(data.version)) fail('unsupported bundle format/version');
    const v2 = data.version === 2;
    if (!Array.isArray(data.groups) || !data.groups.length || !Array.isArray(data.entries)) fail('bundle needs groups and entries arrays');
    const w = {version: 1, groups: data.groups.map(g => {
      object(g, 'bundle group');
      if (g.collapsed !== undefined && typeof g.collapsed !== 'boolean') fail('group.collapsed must be boolean');
      if (g.recovery !== undefined && typeof g.recovery !== 'boolean') fail('group.recovery must be boolean');
      if (v2 ? typeof g.gatesApplyToAll !== 'boolean' : own(g, 'gatesApplyToAll')) fail('group.gatesApplyToAll requires a bundle version=2 boolean');
      if (own(g,'scopes') && (!v2 || g.gatesApplyToAll || !record(g.scopes) ||
          typeof g.scopes.gates!=='boolean' || typeof g.scopes.compensation!=='boolean' ||
          g.scopes.gates === g.scopes.compensation)) fail('invalid mixed workspace scopes');
      return {id: g.id, name: g.name, collapsed: g.collapsed ?? false,
        ...(g.recovery === undefined ? {} : {recovery: g.recovery}),
        gatesApplyToAll: v2 ? (g.scopes?.gates ?? g.gatesApplyToAll) : true,
        ...(g.scopes ? {compensationApplyToAll: g.scopes.compensation} : {}),
        plan: clone(g.plan, 'bundle plan'), view: view(g.view)};
    }), entries: data.entries.map(e => {
      object(e, 'bundle entry');
      const source = sourceFor(e, bySource, v2);
      return {id: e.id, sourceId: source.id, name: e.name, groupId: e.groupId,
        ...(e.copyOf === undefined ? {} : {copyOf: e.copyOf}),
        ...(e.analysisCopy === undefined ? {} : {analysisCopy: e.analysisCopy}),
        ...(own(e, 'plan') ? {plan: clone(e.plan, 'entry plan')} : {})};
    })};
    const index = checkWorkspace(w, bySource);
    for (const e of w.entries) {
      const group = index.groups.get(e.groupId);
      if (own(e, 'plan') !== (v2 && usesEntryPlans(state,group))) fail('entry.plan must be present only in per-entry mode: ' + e.id);
      if (e.plan && stable(effectivePlan(state,group,e)) !== stable(e.plan)) fail('entry.plan conflicts with shared scope: '+e.id);
    }
    if (v2) for (const g of w.groups) g.view = scopedView(g.view, [g.plan, ...w.entries.filter(e => e.groupId === g.id && e.plan).map(e => e.plan)]);
    const candidate = {workspace: w, ui: clone(state.ui || {}, 'state.ui')};
    // Validate and prepare the entire replacement before touching the live state.
    bind(candidate, meta);
    state.workspace = candidate.workspace; state.ui = candidate.ui; state.plan = candidate.plan;
    return state;
  }

  const api = {samePlan:(a,b)=>stable(a)===stable(b), init, bind, saveActive, entries, activeGroup, scopes, usesEntryPlans, effectivePlan, withCompensation, scopeProposal, applyScope, activate, addGroup,
    renameGroup, setCollapsed, moveEntry, removeEntries, removeGroup, duplicateEntry, renameEntry, bundle, loadBundle,
    scopedView, checkPlan, fingerprint, matchesRepresentation};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FacsWorkspace = api;
})(globalThis);
