/* Pure directional gate-tree geometry; no DOM, plot axes, or dependencies.
 * Browser: globalThis.FacsTree; CommonJS: require('./tree.js').
 * Nodes are visible preorder, with siblings in plan order; root uses the same
 * card size. childCount counts direct children, including collapsed children.
 * collapsed accepts an ID -> boolean object (or a legacy array of IDs).
 * All dimensions/coordinates are unscaled CSS pixels. fitScale's gutter is in
 * viewport pixels; zoomAt's contentWidth/Height are unscaled layout dimensions.
 * Callers retain their own zoom/scroll; these functions have no persistent state.
 */
(function (root) {
  'use strict';
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  const camera = () => root.FacsTreeCamera || (typeof require === 'function' ? require('./tree-camera.js') : fail('FacsTreeCamera is required'));

  function fail(message) { throw new Error('Tree: ' + message); }
  function record(value, label) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(label + ' must be an object');
    const proto = Object.getPrototypeOf(value);
    if (proto !== null && Object.getPrototypeOf(proto) !== null) fail(label + ' must be a plain object');
  }
  function field(value, key, label) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d) return undefined;
    if (!own(d, 'value')) fail(label + ' must not be an accessor');
    return d.value;
  }
  function safeId(value, label) {
    if (typeof value !== 'string' || !value.trim() || unsafe.has(value)) fail(label + ' must be a nonempty safe ID');
    return value;
  }
  function number(value, label, positive = false) {
    if (typeof value !== 'number' || !Number.isFinite(value) || (positive ? value <= 0 : value < 0)) {
      fail(label + ' must be a finite ' + (positive ? 'positive' : 'nonnegative') + ' number');
    }
    return value;
  }
  function collapsedIds(value) {
    const ids = new Set();
    if (Array.isArray(value)) {
      for (const id of value) ids.add(safeId(id, 'collapsed ID'));
    } else {
      record(value, 'collapsed');
      for (const id of Object.keys(value)) {
        safeId(id, 'collapsed ID');
        const flag = field(value, id, 'collapsed.' + id);
        if (typeof flag !== 'boolean') fail('collapsed.' + id + ' must be a boolean');
        if (flag) ids.add(id);
      }
    }
    return ids;
  }

  // Finalize already-oriented coordinates after callers remove a virtual root.
  // Never transpose here: layout() alone owns the depth/leaf axis transform.
  function orientLayout(tree, orientation = 'left-right', {padding = 28} = {}) {
    if (!['left-right', 'top-down'].includes(orientation)) fail('invalid orientation');
    number(padding, 'padding');
    const nodes = tree.nodes.map(n => ({...n})), byId = new Map(nodes.map(n => [n.id, n]));
    const edges = [];
    let width = 2 * padding, height = 2 * padding;
    for (const n of nodes) {
      width = Math.max(width, number(n.x + n.width + padding, 'layout width', true));
      height = Math.max(height, number(n.y + n.height + padding, 'layout height', true));
      const parent = byId.get(n.parent);
      if (!parent) continue;
      const vertical = orientation === 'top-down';
      const sx = parent.x + (vertical ? parent.width / 2 : parent.width);
      const sy = parent.y + (vertical ? parent.height : parent.height / 2);
      const tx = n.x + (vertical ? n.width / 2 : 0), ty = n.y + (vertical ? 0 : n.height / 2);
      const mx = (sx + tx) / 2, my = (sy + ty) / 2;
      edges.push({from:parent.id, to:n.id, path:vertical
        ? `M ${sx} ${sy} C ${sx} ${my} ${tx} ${my} ${tx} ${ty}`
        : `M ${sx} ${sy} C ${mx} ${sy} ${mx} ${ty} ${tx} ${ty}`});
    }
    return {...tree, nodes, edges, width, height};
  }

  function layout(gates, {collapsed = {}, nodeWidth = 220, nodeHeight = 215,
    gapX = 72, gapY = 30, padding = 28, orientation = 'left-right'} = {}) {
    if (!['left-right', 'top-down'].includes(orientation)) fail('invalid orientation');
    const vertical = orientation === 'top-down';
    // Reuse depth/leaf placement with physical dimensions and gaps swapped.
    if (vertical) { [nodeWidth, nodeHeight] = [nodeHeight, nodeWidth]; [gapX, gapY] = [gapY, gapX]; }
    if (!Array.isArray(gates)) fail('gates must be an array');
    number(nodeWidth, 'nodeWidth', true); number(nodeHeight, 'nodeHeight', true);
    number(gapX, 'gapX'); number(gapY, 'gapY'); number(padding, 'padding');
    const hidden = collapsedIds(collapsed);
    const first = {id:'root', parent:null, index:-1, children:[], deps:[], depth:0, y:0, state:2};
    const byId = new Map([['root', first]]), all = [first];
    for (let i = 0; i < gates.length; i++) {
      const gate = gates[i]; record(gate, 'gate[' + i + ']');
      const id = safeId(field(gate, 'id', 'gate.id'), 'gate.id');
      if (byId.has(id)) fail('duplicate or reserved gate ID: ' + id);
      const value = field(gate, 'parent', 'gate.parent');
      const parent = value === undefined ? 'root' : safeId(value, 'gate.parent');
      const refs = field(gate, 'refs', 'gate.refs');
      if (refs !== undefined && !Array.isArray(refs)) fail('gate.refs must be an array: ' + id);
      const deps = [{id:parent, label:'parent'}];
      if (refs !== undefined) for (const ref of refs) deps.push({id:safeId(ref, 'gate reference'), label:'gate'});
      const node = {id, parent, index:i, children:[], deps, depth:0, y:0, state:0};
      byId.set(id, node); all.push(node);
    }
    // Validate the entire plan BEFORE hiding anything. Iterative three-color
    // dependency traversal reports cycles without recursive calls or hangs.
    for (const node of all) for (const dep of node.deps) {
      if (!byId.has(dep.id)) fail('missing ' + dep.label + ' reference: ' + dep.id + ' (gate ' + node.id + ')');
    }
    for (const node of all) {
      if (node.state) continue;
      const stack = [{node, next:0}]; node.state = 1;
      while (stack.length) {
        const frame = stack[stack.length - 1];
        if (frame.next === frame.node.deps.length) { frame.node.state = 2; stack.pop(); continue; }
        const dependency = byId.get(frame.node.deps[frame.next++].id);
        if (dependency.state === 1) fail('cycle involving gate ' + dependency.id);
        if (!dependency.state) { dependency.state = 1; stack.push({node:dependency, next:0}); }
      }
    }
    for (const node of all) {
      for (const dep of node.deps) if (byId.get(dep.id).index >= node.index) {
        fail('forward ' + dep.label + ' reference: ' + dep.id + ' must precede gate ' + node.id);
      }
      if (node.parent !== null) byId.get(node.parent).children.push(node);
    }
    const visible = [], pending = [first]; let maxDepth = 0;
    while (pending.length) {
      const node = pending.pop(); node.collapsed = hidden.has(node.id);
      visible.push(node); maxDepth = Math.max(maxDepth, node.depth);
      if (!node.collapsed) for (let i = node.children.length - 1; i >= 0; i--) {
        const child = node.children[i]; child.depth = node.depth + 1; pending.push(child);
      }
    }
    // Leaf slots separate all disjoint subtrees by at least one card + gap.
    // An internal card sits midway between the centers of its first/last child.
    let leaves = 0;
    for (const node of visible) if (node.collapsed || !node.children.length) {
      node.y = padding + leaves++ * (nodeHeight + gapY);
    }
    for (let i = visible.length - 1; i >= 0; i--) {
      const node = visible[i], children = node.children;
      if (!node.collapsed && children.length) node.y = (children[0].y + children[children.length - 1].y) / 2;
    }
    const width = number(2 * padding + nodeWidth + maxDepth * (nodeWidth + gapX), 'layout width', true);
    const height = number(2 * padding + leaves * nodeHeight + (leaves - 1) * gapY, 'layout height', true);
    const nodes = visible.map(node => ({id:node.id, parent:node.parent, depth:node.depth,
      x:padding + node.depth * (nodeWidth + gapX), y:node.y, width:nodeWidth, height:nodeHeight,
      collapsed:node.collapsed, childCount:node.children.length}));
    if (vertical) for (const n of nodes) {
      [n.x, n.y] = [n.y, n.x]; [n.width, n.height] = [n.height, n.width];
    }
    return orientLayout({nodes, edges:[], width, height}, orientation, {padding});
  }

  // Resolve lazily so the report may register the camera immediately after Tree.
  function fitScale(tree, viewportW, viewportH, options) { return camera().fitScale(tree, viewportW, viewportH, options); }
  function focusViewport(tree, nodeId, viewportW, viewportH, scale) { return camera().focusViewport(tree, nodeId, viewportW, viewportH, scale); }
  function zoomAt(options) { return camera().zoomAt(options); }

  const api = {layout, orientLayout, fitScale, focusViewport, zoomAt};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FacsTree = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
