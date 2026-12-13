/* Pure display labels. Browser/Worker: FacsDisplayLabels; CommonJS: require().
 * Callers supply their own plan or completed-run snapshot; no active state, DOM,
 * spillover inference, numerical compensation or mutation belongs in this module.
 * channelLabel(channelOrPnN, plan, {space:'transformed', physical:true}) formats
 * PnS (PnN). All physical axes, including FSC/SSC/Time, share the same prefix.
 * Uncompensated raw space and nonphysical labels never acquire comp-; raw values
 * declared already_compensated do. UMAP1/UMAP2 are nonphysical by default.
 * axisLabel(sample, plan, pnn, options) resolves exact PnN metadata only.
 */
(function (root) {
  'use strict';
  function compensationState(plan) {
    const p = plan || {};
    if (p.data_state === 'already_compensated') return {compensated:true, kind:'already_compensated', label:'数据已补偿'};
    if (p.compensation === 'embedded') return {compensated:true, kind:'embedded', label:'补偿：内嵌 SPILL'};
    if (p.compensation && typeof p.compensation === 'object' && !Array.isArray(p.compensation)) {
      return {compensated:true, kind:'custom', label:'补偿：自定义矩阵'};
    }
    return {compensated:false, kind:'none', label:'补偿：未启用'};
  }
  function channelLabel(channelOrPnN, plan, options = {}) {
    const descriptor = channelOrPnN && typeof channelOrPnN === 'object' ? channelOrPnN : null;
    const pnn = descriptor ? descriptor.pnn : channelOrPnN;
    if (typeof pnn !== 'string') throw new Error('Display labels: channel needs an exact PnN string');
    const pns = descriptor?.pns;
    const label = typeof pns === 'string' && pns.trim() && pns !== pnn ? pns + ' (' + pnn + ')' : pnn;
    const physical = options.physical === undefined ? !/^UMAP[12]$/i.test(pnn) : options.physical;
    const state = compensationState(plan), space = options.space === undefined ? 'transformed' : options.space;
    const compensated = state.compensated && (state.kind === 'already_compensated' || space === 'comp' || space === 'transformed');
    return physical && compensated && !/^comp-/i.test(label) ? 'comp-' + label : label;
  }
  function axisLabel(sample, plan, pnn, options) {
    const descriptor = sample?.channels?.find(channel => channel?.pnn === pnn);
    return channelLabel(descriptor || pnn, plan, options);
  }
  const api = {compensationState, channelLabel, axisLabel};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FacsDisplayLabels = api;
})(typeof globalThis === 'object' ? globalThis : this);
