/* Native layout select. Browser: FacsLayoutPicker; CommonJS: require('./layout-picker.js').
 * markup(value='single') supplies the labelled #plot-layout control for templates.
 * enhance(select) progressively decorates an existing select in place; unsupported
 * browsers keep their native text options. No input/change/keyboard interception,
 * cloned values, synthetic events, observers, or dependency on PlotBoard.
 * Programmatic select.value assignments and native change events remain owned by
 * the caller. CSS is supplied separately for the report owner to append.
 */
(function (root) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const layouts = Object.freeze([
    Object.freeze({value:'single', label:'单图', cols:1, rows:1, count:1}),
    Object.freeze({value:'dual', label:'双图', cols:2, rows:1, count:2, hidden:true}),
    Object.freeze({value:'focus', label:'主图 + 两小图', cols:2, rows:2, count:3, hidden:true}),
    Object.freeze({value:'quad', label:'4 图', cols:2, rows:2, count:4}),
    Object.freeze({value:'nine', label:'9 图', cols:3, rows:3, count:9}),
    Object.freeze({value:'twelve', label:'12 图', cols:4, rows:3, count:12}),
    Object.freeze({value:'twenty', label:'20 图', cols:5, rows:4, count:20}),
    Object.freeze({value:'twenty-five', label:'25 图', cols:5, rows:5, count:25}),
    Object.freeze({value:'thirty-six', label:'36 图', cols:6, rows:6, count:36})
  ]);
  function definition(value) {
    const result = layouts.find(item => item.value === value);
    if (!result) throw new RangeError('LayoutPicker: unknown layout');
    return result;
  }
  function cells(value) {
    const item = definition(value);
    if (value === 'focus') return [
      {x:2, y:2, width:17, height:24},
      {x:21, y:2, width:9, height:11},
      {x:21, y:15, width:9, height:11}
    ];
    const gap = 2, width = (28 - gap * (item.cols - 1)) / item.cols;
    const height = (24 - gap * (item.rows - 1)) / item.rows;
    return Array.from({length:item.count}, (_, i) => ({
      x:2 + i % item.cols * (width + gap),
      y:2 + Math.floor(i / item.cols) * (height + gap), width, height
    }));
  }
  function icon(value) {
    return '<svg class="layout-option-icon" xmlns="' + NS + '" width="32" height="28" viewBox="0 0 32 28" aria-hidden="true" focusable="false" fill="currentColor">'
      + cells(value).map(r => '<rect x="' + r.x + '" y="' + r.y + '" width="' + r.width + '" height="' + r.height + '" rx="1"/>').join('') + '</svg>';
  }
  function markup(value = 'single') {
    definition(value);
    return '<label class="layout-control" for="plot-layout">布局</label>\n'
      + '<select id="plot-layout" name="plot-layout" class="layout-picker">\n'
      + '  <button type="button"><selectedcontent></selectedcontent></button>\n'
      + layouts.map(item => '  <option value="' + item.value + '"' + (item.value === value ? ' selected' : '') + (item.hidden ? ' hidden' : '') + '>'
        + icon(item.value) + '<span class="layout-option-label">' + item.label + '</span></option>').join('\n')
      + '\n</select>';
  }
  function supports(css = root.CSS) {
    return !!css && typeof css.supports === 'function'
      && css.supports('appearance', 'base-select') && css.supports('selector(::picker(select))');
  }
  function enhance(select) {
    if (!select || String(select.tagName).toLowerCase() !== 'select') throw new TypeError('LayoutPicker: a native select is required');
    // Static markup needs no JS at all. This helper is only for existing plain
    // selects; retain their node, options, values, labels, selected state/listeners.
    if (select.classList) select.classList.add('layout-picker');
    if (!select.getAttribute('name')) select.setAttribute('name', select.id || 'plot-layout');
    const doc = select.ownerDocument, css = doc?.defaultView?.CSS || root.CSS;
    if (!supports(css) || !doc?.createElement || !doc.createElementNS) return select;
    const options = Array.from(select.options || []);
    // Do not silently replace a different control or discard additional options.
    if (options.length !== layouts.length || layouts.some(item => options.filter(o => o.value === item.value).length !== 1)) {
      throw new RangeError('LayoutPicker: expected the board layout values');
    }
    if (!select.querySelector('selectedcontent')) {
      const button = doc.createElement('button'); button.type = 'button';
      button.appendChild(doc.createElement('selectedcontent'));
      select.insertBefore(button, select.firstChild);
    }
    for (const option of options) {
      if (option.querySelector('.layout-option-icon')) continue;
      const text = option.textContent || definition(option.value).label;
      const svg = doc.createElementNS(NS, 'svg');
      for (const [key, value] of Object.entries({class:'layout-option-icon', width:'32', height:'28', viewBox:'0 0 32 28', 'aria-hidden':'true', focusable:'false', fill:'currentColor'})) svg.setAttribute(key, value);
      for (const cell of cells(option.value)) {
        const rect = doc.createElementNS(NS, 'rect');
        for (const [key, value] of Object.entries({...cell, rx:1})) rect.setAttribute(key, String(value));
        svg.appendChild(rect);
      }
      const label = doc.createElement('span'); label.className = 'layout-option-label'; label.textContent = text;
      option.replaceChildren(svg, label);
    }
    return select;
  }
  const api = Object.freeze({layouts, cells, icon, markup, supports, enhance});
  root.FacsLayoutPicker = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
