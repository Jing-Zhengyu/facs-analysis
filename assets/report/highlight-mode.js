/* Pure highlight UI policy. Browser: globalThis.FacsHighlightMode;
 * CommonJS: require('./highlight-mode.js'). No DOM, plan edits or event IDs.
 *
 * normalize(ui, plan) -> NEW {backgate, trackingEnabled, trackingGate}.
 *   Restore validates the saved tracking ID against this plan before resolving
 *   conflicting flags. Valid enabled tracking wins; invalid tracking turns off
 *   without discarding selected highlighting. Never chooses another gate.
 * set(ui, {mode:'selected'|'tracking', enabled:boolean, trackingGate?:id}, plan)
 *   -> the same three fields. Enabling one mode disables the other; disabling
 *   never enables the other. Only explicit user tracking enable may choose the
 *   explicit ID, a valid saved ID, or the first actual tracking:true gate, in
 *   that order. Throws if none exists. Disabled valid gate choices are retained.
 * target(ui, plan) -> enabled valid tracking ID, else ui.selected when backgate
 *   is enabled, else null. `selected` remains caller-owned runtime UI state.
 *
 * Callers merge results into their full UI. Passive render/restore must use
 * normalize/target, never set(...enabled:true). Historical tracking geometry is
 * read-only and unrestricted here; numerical/geometry validation stays upstream.
 */
(function (root) {
  'use strict';
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  const validId = value => typeof value === 'string' && !!value.trim() && !unsafe.has(value) && value !== 'root';
  function trackingGates(plan) {
    return (Array.isArray(plan?.gates) ? plan.gates : []).filter(gate =>
      gate && gate.tracking === true && validId(gate.id));
  }
  function normalize(ui, plan) {
    const trackingGate = trackingGates(plan).find(gate => gate.id === ui?.trackingGate)?.id ?? null;
    const trackingEnabled = ui?.trackingEnabled === true && trackingGate !== null;
    return {backgate:ui?.backgate === true && !trackingEnabled, trackingEnabled, trackingGate};
  }
  function set(ui, intent, plan) {
    if (!intent || !['selected', 'tracking'].includes(intent.mode) || typeof intent.enabled !== 'boolean') {
      throw new Error('HighlightMode: intent requires selected/tracking mode and boolean enabled');
    }
    const next = normalize(ui, plan);
    if (intent.mode === 'selected') {
      next.backgate = intent.enabled;
      if (intent.enabled) next.trackingEnabled = false;
    } else if (!intent.enabled) {
      next.trackingEnabled = false;
    } else {
      const gates = trackingGates(plan);
      const chosen = gates.find(gate => gate.id === intent.trackingGate) ||
        gates.find(gate => gate.id === next.trackingGate) || gates[0];
      if (!chosen) throw new Error('HighlightMode: no actual tracking:true gate is available');
      next.backgate = false;
      next.trackingEnabled = true;
      next.trackingGate = chosen.id;
    }
    return next;
  }
  function target(ui, plan) {
    const next = normalize(ui, plan);
    return next.trackingEnabled ? next.trackingGate : next.backgate ? ui?.selected ?? null : null;
  }
  const api = {normalize, set, target};
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  root.FacsHighlightMode = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
