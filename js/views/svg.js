/* Tiny helpers for building SVG markup strings. */
(function (RDT) {
  'use strict';

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function attrs(a) {
    var out = '';
    for (var k in a) {
      if (a[k] === undefined || a[k] === null || a[k] === false) continue;
      var v = typeof a[k] === 'number' ? Math.round(a[k] * 100) / 100 : a[k];
      out += ' ' + k + '="' + esc(v) + '"';
    }
    return out;
  }

  function el(tag, a, inner) {
    return '<' + tag + attrs(a || {}) + (inner === undefined ? '/>' : '>' + inner + '</' + tag + '>');
  }

  function text(x, y, s, a) {
    return el('text', Object.assign({ x: x, y: y }, a || {}), esc(s));
  }

  /** Multi-line text, lines separated by "\n". */
  function lines(x, y, s, lh, a) {
    var parts = String(s).split('\n');
    var y0 = y - ((parts.length - 1) * lh) / 2;
    return el('text', Object.assign({ x: x, y: y0 }, a || {}), parts.map(function (p, i) {
      return '<tspan x="' + x + '" dy="' + (i ? lh : 0) + '">' + esc(p) + '</tspan>';
    }).join(''));
  }

  /** Pie slice for a countdown: fraction f in [0,1] remaining, drawn clockwise from 12 o'clock. */
  function pie(cx, cy, r, f, cls) {
    if (f <= 0) return '';
    if (f >= 0.999) return el('circle', { cx: cx, cy: cy, r: r, class: cls });
    var a = 2 * Math.PI * f;
    var x = cx + r * Math.sin(a), y = cy - r * Math.cos(a);
    return el('path', { d: 'M' + cx + ',' + cy + ' L' + cx + ',' + (cy - r) + ' A' + r + ',' + r + ' 0 ' + (f > 0.5 ? 1 : 0) + ' 1 ' + x + ',' + y + ' Z', class: cls });
  }

  function arc(cx, cy, r, f, cls) {
    if (f <= 0) return '';
    if (f >= 0.999) return el('circle', { cx: cx, cy: cy, r: r, class: cls });
    var a = 2 * Math.PI * f;
    var x = cx + r * Math.sin(a), y = cy - r * Math.cos(a);
    return el('path', { d: 'M' + cx + ',' + (cy - r) + ' A' + r + ',' + r + ' 0 ' + (f > 0.5 ? 1 : 0) + ' 1 ' + x + ',' + y, class: cls });
  }

  /** Lightning bolt (bit error marker) centred at x,y. */
  function bolt(x, y, s) {
    s = s || 1;
    var p = [[1, -9], [-5, 1], [-1, 1], [-3, 9], [5, -2], [1, -2], [3, -9]];
    return el('path', { d: 'M' + p.map(function (q) { return (x + q[0] * s) + ',' + (y + q[1] * s); }).join(' L') + ' Z', class: 'corrupt' });
  }

  function cross(x, y, r) {
    return el('path', { d: 'M' + (x - r) + ',' + (y - r) + ' L' + (x + r) + ',' + (y + r) + ' M' + (x + r) + ',' + (y - r) + ' L' + (x - r) + ',' + (y + r), class: 'lost' });
  }

  /** Approximate text width (px) without layout. */
  function textWidth(s, size) {
    return String(s).length * size * 0.56;
  }

  /**
   * Coloured window strip like slide 47: one cell per sequence number, coloured
   * by status, with a frame around the window. snap = RDT.windowSnap(...).
   * Returns {svg, x0, cw, width}; x0 is the left edge, cell i spans x0 + i*cw.
   */
  function strip(snap, x0, y, cw, ch, fs) {
    var out = '';
    var first = -1, last = -1;
    snap.cells.forEach(function (c, i) {
      var x = x0 + i * cw;
      out += el('rect', { x: x + 1, y: y, width: cw - 2, height: ch, rx: Math.min(4, cw / 4), class: 'slot s-' + c.status });
      if (fs > 0) out += text(x + cw / 2, y + ch / 2 + fs * 0.36, c.label, { class: 'slot-label t-' + c.status, 'text-anchor': 'middle', 'font-size': fs });
      if (c.n >= snap.base && c.n < snap.base + snap.N) {
        if (first < 0) first = i;
        last = i;
      }
    });
    if (first >= 0) {
      out += el('rect', { x: x0 + first * cw - 1, y: y - 3, width: (last - first + 1) * cw + 2, height: ch + 6, rx: 5, class: 'frame' });
    }
    return { svg: out, x0: x0, cw: cw, width: snap.cells.length * cw };
  }

  /** Cell width that fits the longest label in a monospace font of size fs. */
  function stripCell(snap, fs, min) {
    var len = 1;
    snap.cells.forEach(function (c) { len = Math.max(len, String(c.label).length); });
    return Math.max(min, len * fs * 0.62 + 6);
  }

  RDT.svg = { esc: esc, el: el, text: text, lines: lines, pie: pie, arc: arc, bolt: bolt, cross: cross, textWidth: textWidth,
    strip: strip, stripCell: stripCell };
})(globalThis.RDT = globalThis.RDT || {});
