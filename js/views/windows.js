/*
 * Window view: a modern take on the original TKN animation. Sender sequence
 * numbers on top, receiver at the bottom, packets travel vertically. Slot colors
 * follow slide 47 (SR: sender and receiver windows).
 */
(function (RDT) {
  'use strict';
  var s = RDT.svg, el = s.el;

  function render(svg, sim, st, dt) {
    var W = svg.clientWidth || 800, H = svg.clientHeight || 460;
    var sc = st.presenter ? 1.25 : 1;
    var size = Math.max(30, Math.min(46, W / 22)) * sc;
    var gap = size * 0.22;
    var pad = 28;
    var rowS = 92 * sc, rowR = H - 92 * sc - size;
    var now = sim.now;
    var sv = sim.sender.view(), rv = sim.receiver.view();
    var count = Math.max(4, Math.floor((W - 2 * pad + gap) / (size + gap)));
    var bounded = sim.S.bounded();
    var proto = sim.proto;

    // scroll so that both windows are visible
    var lo = Math.min(sv.base, rv.base);
    var hi = Math.max(sv.base + sv.N, rv.base + rv.N, sv.next || 0) + 1;
    var target = Math.max(0, lo - 2);
    if (hi - target > count) target = Math.max(0, hi - count);
    if (st.winFirst === undefined || st.winSnap) { st.winFirst = target; st.winSnap = false; }
    st.winFirst += (target - st.winFirst) * Math.min(1, (dt || 16) / 180);
    var first = st.winFirst;
    function x(n) { return pad + (n - first) * (size + gap); }

    var out = [];
    var i18n = RDT.i18n;

    // lane titles
    out.push(s.text(pad, 24 * sc, i18n.t('ui.sender'), { class: 'lane-title', 'font-size': 15 * sc }));
    out.push(s.text(pad, H - 14 * sc, i18n.t('ui.receiver'), { class: 'lane-title', 'font-size': 15 * sc }));
    out.push(s.text(W - pad, 24 * sc, varsText(sv), { class: 'mono muted', 'text-anchor': 'end', 'font-size': 11 * sc }));
    out.push(s.text(W - pad, H - 14 * sc, varsText(rv), { class: 'mono muted', 'text-anchor': 'end', 'font-size': 11 * sc }));

    // slots
    var n0 = Math.floor(first) - 1, n1 = Math.ceil(first + count) + 1;
    for (var n = Math.max(0, n0); n <= n1; n++) {
      out.push(slot(x(n), rowS, size, sv.status(n), sv.labelOf(n), bounded ? n : null, sc));
      out.push(slot(x(n), rowR, size, rv.status(n), rv.labelOf(n), bounded ? n : null, sc));
    }

    // window frames
    var fp = 5 * sc;
    out.push(el('rect', { x: x(sv.base) - fp, y: rowS - fp, width: sv.N * (size + gap) - gap + 2 * fp, height: size + 2 * fp, rx: 10, class: 'frame' }));
    out.push(el('rect', { x: x(rv.base) - fp, y: rowR - fp, width: rv.N * (size + gap) - gap + 2 * fp, height: size + 2 * fp, rx: 10, class: 'frame' }));

    // pointers (send_base / nextseqnum below the sender row, rcv_base above the receiver row)
    var vs = sv.vars || [];
    var pts = [];
    if (vs[0]) pts.push({ n: sv.base, name: vs[0][0] });
    if (vs[1] && sv.next !== undefined) pts.push({ n: sv.next, name: vs[1][0] });
    pts.forEach(function (p, i) {
      var px = x(p.n) + size / 2, py = rowS + size + fp + 6;
      var ly = py + (14 + i * 14) * sc;
      if (pts.length === 2 && pts[0].n === pts[1].n && i === 1) ly += 2;
      out.push(el('line', { x1: px, x2: px, y1: py, y2: ly - 10 * sc, class: 'pointer-line' }));
      out.push(s.text(px, ly, p.name, { class: 'pointer', 'text-anchor': 'middle', 'font-size': 10.5 * sc }));
    });
    var rvs = rv.vars || [];
    if (rvs[0]) {
      var rx = x(rv.base) + size / 2, ry = rowR - fp - 6;
      out.push(el('line', { x1: rx, x2: rx, y1: ry, y2: ry - 8 * sc, class: 'pointer-line' }));
      out.push(s.text(rx, ry - 12 * sc, rvs[0][0], { class: 'pointer', 'text-anchor': 'middle', 'font-size': 10.5 * sc }));
    }

    // timers
    Object.keys(sim.timers).forEach(function (id) {
      var sp = sim.timers[id].span;
      var f = Math.max(0, Math.min(1, (sp.tEnd - now) / (sp.tEnd - sp.t0)));
      var r = 9 * sc;
      if (sp.side === 'S') {
        if (proto.timerMode === 'perPacket' && typeof sp.key === 'number') {
          var cx = x(sp.key) + size / 2, cy = rowS - r - 9 * sc;
          out.push(el('circle', { cx: cx, cy: cy, r: r, class: 'pie-bg' }) + s.pie(cx, cy, r, f, 'pie'));
        } else {
          var gx = x(sv.base) - fp + 2, gy = rowS - r - 12 * sc;
          out.push(el('circle', { cx: gx + r, cy: gy, r: r, class: 'ring-bg' }) + s.arc(gx + r, gy, r, f, 'ring'));
          out.push(s.text(gx + 2 * r + 6, gy + 4, sp.label + '  ' + ((sp.tEnd - now) / 1000).toFixed(1) + ' s',
            { class: 'timer-text mono', 'font-size': 10.5 * sc }));
        }
      } else {
        var tx = x(rv.base) + size / 2, ty = rowR + size + r + 10 * sc;
        out.push(el('circle', { cx: tx, cy: ty, r: r, class: 'pie-bg' }) + s.pie(tx, ty, r, f, 'pie'));
      }
    });

    // packets in flight
    var yA = rowS + size + 4, yB = rowR - 4;
    var hh = 28 * sc;
    sim.packets.forEach(function (p) {
      if (now < p.tStart) return;
      var lost = p.fate === 'lost';
      if (!lost && now >= p.tArrive) return;
      if (lost && now >= p.tFate + 1500) return;
      var nSlot = p.trueSeq !== undefined ? p.trueSeq : p.key;
      var cx = x(nSlot) + size / 2;
      if (cx < -40 || cx > W + 40) return;
      var tRef = lost ? Math.min(now, p.tFate) : now;
      var f = (tRef - p.tStart) / (p.tArrive - p.tStart);
      var py = p.from === 'S' ? yA + hh / 2 + f * (yB - yA - hh) : yB - hh / 2 - f * (yB - yA - hh);
      var label = p.label;
      var w = Math.max(size * 0.9, s.textWidth(label, 12 * sc) + 14 * sc);
      if (lost && now >= p.tFate) {
        var fade = 1 - (now - p.tFate) / 1500;
        out.push('<g opacity="' + fade.toFixed(2) + '">' + s.cross(cx, py, 10 * sc) + '</g>');
        return;
      }
      var corrupt = p.fate === 'corrupt' && now >= p.tFate;
      out.push('<g class="head ' + p.kind + '" data-pkt="' + p.id + '">' +
        el('rect', { x: cx - w / 2 - 16, y: py - hh / 2 - 22, width: w + 32, height: hh + 44, class: 'hit' }) +
        el('rect', { x: cx - w / 2, y: py - hh / 2, width: w, height: hh, rx: 8 * sc }) +
        s.text(cx, py + 4.5 * sc, label, { 'text-anchor': 'middle', 'font-size': 12 * sc }) +
        (corrupt ? s.bolt(cx + w / 2, py - hh / 2, 0.9 * sc) : '') +
        el('title', {}, s.esc(i18n.t('ui.hint'))) + '</g>');
    });

    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = out.join('');
  }

  function slot(x, y, size, status, label, trueN, sc) {
    var out = el('rect', { x: x, y: y, width: size, height: size, rx: 6, class: 'slot s-' + status });
    out += s.text(x + size / 2, y + size / 2 + (trueN !== null ? 0 : 4.5 * sc), label,
      { class: 'slot-label t-' + status, 'text-anchor': 'middle', 'font-size': (label.length > 3 ? 10 : 13) * sc });
    if (trueN !== null) out += s.text(x + size / 2, y + size - 5 * sc, '#' + trueN, { class: 'slot-sub t-' + status, 'text-anchor': 'middle' });
    return out;
  }

  function varsText(v) {
    return (v.vars || []).map(function (p) { return p[0] + ' = ' + p[1]; }).join('   ');
  }

  RDT.views.windows = { render: render };
})(globalThis.RDT = globalThis.RDT || {});
