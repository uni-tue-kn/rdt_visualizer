/*
 * Time-sequence diagram in the style of the slides (34/35, 43, 48, 66/67):
 * sender lifeline left, receiver right, time runs downwards. Only the past is
 * drawn (everything above the "now" line); packets in flight carry a clickable
 * head on the now line.
 */
(function (RDT) {
  'use strict';
  var s = RDT.svg, el = s.el;

  function render(svg, sim, st) {
    var W = svg.clientWidth || 800, H = svg.clientHeight || 500;
    var sc = st.presenter ? 1.3 : 1;
    var fs = 12.5 * sc;
    var narrow = W < 560;   // phones: arrows only, the log tab has the annotations
    var xS = Math.round(W * (narrow ? 0.2 : 0.37));
    var xR = Math.round(W * (narrow ? 0.8 : 0.63));
    var windowed = !!sim.proto.windowed;
    var top = (windowed ? 98 : 62) * sc, k = st.zoom;
    var now = sim.now;
    var span = (H - top - 8) / k;
    if (st.follow) st.tTop = Math.max(0, now - span * 0.8);
    var tTop = st.tTop, tBot = tTop + span;
    function y(t) { return top + (t - tTop) * k; }
    var yNow = y(now);
    var out = [];
    var i18n = RDT.i18n;

    // grid with seconds
    var step = k > 0.12 ? 500 : k > 0.05 ? 1000 : 2000;
    for (var g = Math.ceil(tTop / step) * step; g <= tBot; g += step) {
      out.push(el('line', { x1: 0, x2: W, y1: y(g), y2: y(g), class: 'grid' }));
      out.push(s.text(4, y(g) - 3, (g / 1000).toFixed(g % 1000 ? 1 : 0) + ' s', { class: 'muted mono', 'font-size': 9.5 * sc }));
    }

    // lane titles + live windows; texts grow outwards from the lifelines
    var sv = sim.sender.view(), rv = sim.receiver.view();
    var lanes = sim.proto.lanes || { S: 'ui.sender', R: 'ui.receiver' };
    out.push(s.text(xS, 18 * sc, i18n.t(lanes.S), { class: 'lane-title', 'text-anchor': 'middle', 'font-size': 15 * sc }));
    out.push(s.text(xR, 18 * sc, i18n.t(lanes.R), { class: 'lane-title', 'text-anchor': 'middle', 'font-size': 15 * sc }));
    var mid = (xS + xR) / 2;
    var room = mid - 8;
    if (windowed) {
      // coloured window strips as on slide 47, centred on the lifelines where possible
      out.push(headerStrip(sv, xS, 8, mid - 8, sc, true));
      out.push(headerStrip(rv, xR, mid + 8, W - 8, sc, false));
    } else {
      [[sv, mid - 8, 'end'], [rv, mid + 8, 'start']].forEach(function (h) {
        var wt = RDT.windowText(h[0], sim.S);
        var vt = varsText(h[0]);
        out.push(s.text(h[1], 36 * sc, wt, { class: 'mono', 'text-anchor': h[2], 'font-size': fit(wt, 11 * sc, room) }));
        out.push(s.text(h[1], 51 * sc, vt, { class: 'mono muted', 'text-anchor': h[2], 'font-size': fit(vt, 10 * sc, room) }));
      });
    }

    out.push(el('line', { x1: xS, x2: xS, y1: top - 4, y2: H, class: 'lifeline' }));
    out.push(el('line', { x1: xR, x2: xR, y1: top - 4, y2: H, class: 'lifeline' }));

    // ---- the past: packets (clipped at now) ----
    var past = [];
    var heads = [];
    sim.packets.forEach(function (p) {
      var tEndVis = p.fate === 'lost' ? p.tFate : p.tArrive;
      if (p.tStart > tBot || tEndVis < tTop - 2000) return;
      var x1 = p.from === 'S' ? xS : xR, x2 = p.from === 'S' ? xR : xS;
      var dt = p.tEnd - p.tStart;
      var kind = p.kind;
      var cls = kind === 'data' ? 'pkt-data' : kind === 'nak' ? 'pkt-nak' : 'pkt-ack';
      var frac = p.fate === 'lost' ? p.frac : 1;
      // the arrow joins the send event (first bit leaves) and the receive event
      // (last bit arrives); the head in flight travels exactly along it
      var ax = x1, ay = y(p.tStart);
      var bx = x2, by = y(p.tArrive);
      var lx = ax + (bx - ax) * frac, ly = ay + (by - ay) * frac;
      if (dt > 0) {
        // light band between first bit and last bit shows the transmission time L/R
        var lyLead = ay + (y(p.tArrive - dt) - ay) * frac;
        var lyTrail = y(p.tEnd) + (by - y(p.tEnd)) * frac;
        past.push(el('polygon', { points: [x1, ay, lx, lyLead, lx, lyTrail, x1, y(p.tEnd)].join(' '), class: 'pkt-band' }));
      }
      past.push(el('line', { x1: ax, y1: ay, x2: lx, y2: ly, class: cls + (p.retx ? ' pkt-retx' : '') }));
      if (p.fate !== 'lost') past.push(arrowHead(ax, ay, bx, by, cls));
      // label along the line
      var ang = Math.atan2(by - ay, bx - ax) * 180 / Math.PI;
      if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
      var f = 0.2;
      var tx = ax + (bx - ax) * f, ty = ay + (by - ay) * f;
      var lbl = p.label;
      past.push(s.text(tx, ty - 5, lbl, {
        class: kind === 'data' ? 'lbl-data' : kind === 'nak' ? 'lbl-nak' : 'lbl-ack',
        'font-size': 11 * sc, 'text-anchor': 'middle',
        transform: 'rotate(' + ang.toFixed(1) + ' ' + tx.toFixed(1) + ' ' + ty.toFixed(1) + ')'
      }));
      if (p.fate === 'lost') {
        past.push(s.cross(lx, ly, 7 * sc));
        past.push(s.text(lx + 10 * sc, ly + 4, '(' + i18n.t('leg.lost') + ')', { class: 'lost-text', 'font-size': 10.5 * sc }));
      } else if (p.fate === 'corrupt') {
        var cx = ax + (bx - ax) * p.frac, cy = ay + (by - ay) * p.frac;
        past.push(s.bolt(cx, cy, sc));
      }
      // in flight: head on the now line
      var gone = p.fate === 'lost' ? now >= p.tFate : now >= p.tArrive;
      if (now >= p.tStart && !gone) {
        var hf = Math.min(1, (now - p.tStart) / (p.tArrive - p.tStart));
        heads.push({ p: p, x: x1 + (x2 - x1) * hf, y: yNow, x0: ax, y0: ay, kind: kind });
      }
    });
    var clipTop = top - 6;
    out.push('<defs><clipPath id="clip-past"><rect x="0" y="' + clipTop + '" width="' + W + '" height="' + Math.max(0, yNow - clipTop) + '"/></clipPath>' +
      '<clipPath id="clip-body"><rect x="0" y="' + clipTop + '" width="' + W + '" height="' + H + '"/></clipPath></defs>');
    out.push('<g clip-path="url(#clip-past)">' + past.join('') + '</g>');

    // ---- timers ----
    var timers = [];
    sim.timerSpans.forEach(function (sp) {
      var end = sp.tStop !== null ? sp.tStop : sp.tEnd;
      if (sp.t0 > tBot || end < tTop) return;
      if (sp.t0 > now) return;
      var slot = typeof sp.key === 'number' ? ((sp.key % 4) + 4) % 4 : 0;
      var x = sp.side === 'S' ? xS + (9 + slot * 6) * sc : xR - (9 + slot * 6) * sc;
      var stop = sp.tStop !== null ? Math.min(sp.tStop, now) : now;
      timers.push(el('line', { x1: x, x2: x, y1: y(sp.t0), y2: y(stop), class: 'timer' }, el('title', {}, s.esc(sp.label))));
      timers.push(el('line', { x1: x - 4, x2: x + 4, y1: y(sp.t0), y2: y(sp.t0), class: 'timer' }));
      if (sp.tStop === null && !sp.fired) {
        timers.push(el('line', { x1: x, x2: x, y1: y(now), y2: y(sp.tEnd), class: 'timer-future' }));
        timers.push(el('line', { x1: x - 4, x2: x + 4, y1: y(sp.tEnd), y2: y(sp.tEnd), class: 'timer' }));
      } else if (sp.fired && sp.tStop <= now) {
        timers.push(el('circle', { cx: x, cy: y(sp.tStop), r: 4 * sc, class: 'timer-fired' }));
      }
    });
    out.push('<g clip-path="url(#clip-body)">' + timers.join('') + '</g>');

    // ---- event annotations at the lifelines ----
    var notes = [];
    var lh = fs * 1.25;
    var lastY = { S: -1e9, R: -1e9 };
    var maxW = { S: xS - 18 * sc - 34 * sc, R: W - xR - 18 * sc - 34 * sc };
    for (var i = 0; i < sim.log.length && !narrow; i++) {
      var e = sim.log[i];
      if (e.side === 'C' || e.t > now) continue;
      var ey = y(e.t);
      if (ey < top - 200 || ey > H + 20) continue;
      var side = e.side;
      var ly2 = Math.max(ey + fs * 0.35, lastY[side] + lh);
      var strip = st.snapshots && windowed ? (side === 'S' ? e.stripS : e.stripR) : null;
      var snap = st.snapshots && !windowed ? (side === 'S' ? e.snapS : e.snapR) : '';
      var snapH = strip ? 17 * sc : snap ? lh * 0.9 : 0;
      var maxChars = Math.floor(Math.max(60, maxW[side]) / (fs * 0.56));
      var rows = wrap(i18n.parts(e.parts), maxChars);
      lastY[side] = ly2 + (rows.length - 1) * lh + snapH;
      if (lastY[side] < top - 10 || ly2 > H + 10) continue;
      var anchorX = side === 'S' ? xS - 14 * sc - 30 * sc : xR + 14 * sc + 30 * sc;
      var lifeX = side === 'S' ? xS : xR;
      notes.push(el('circle', { cx: lifeX, cy: ey, r: 3 * sc, class: 'ev-dot' }));
      if (Math.abs(ly2 - fs * 0.35 - ey) > 2) {
        notes.push(el('line', { x1: lifeX, y1: ey, x2: anchorX + (side === 'S' ? 4 : -4), y2: ly2 - fs * 0.35, class: 'leader' }));
      }
      notes.push(el('text', { x: anchorX, y: ly2, class: 'ev-text ' + e.level, 'text-anchor': side === 'S' ? 'end' : 'start' },
        rows.map(function (r, j) { return '<tspan x="' + anchorX + '" dy="' + (j ? lh : 0) + '">' + s.esc(r) + '</tspan>'; }).join('')));
      if (snap) {
        notes.push(s.text(anchorX, ly2 + (rows.length - 1) * lh + lh * 0.85, snap, { class: 'snap', 'text-anchor': side === 'S' ? 'end' : 'start' }));
      }
      if (strip) {
        var cw = s.stripCell(strip, 8 * sc, 12 * sc);
        var sw = strip.cells.length * cw;
        var sx = side === 'S' ? anchorX - sw : anchorX;
        notes.push('<g class="mini">' + s.strip(strip, sx, ly2 + (rows.length - 1) * lh + 5 * sc, cw, 11 * sc, 8 * sc).svg + '</g>');
      }
    }

    out.push('<g clip-path="url(#clip-body)">' + notes.join('') + '</g>');

    // ---- now line + heads ----
    if (yNow >= top - 2 && yNow <= H) {
      out.push(el('line', { x1: 0, x2: W, y1: yNow, y2: yNow, class: 'now' }));
      out.push(s.text(W - 6, yNow - 5, (now / 1000).toFixed(2) + ' s', { class: 'now-label mono', 'text-anchor': 'end', 'font-size': 10.5 * sc }));
    }
    heads.forEach(function (h) {
      var label = h.p.label;
      var w = s.textWidth(label, 12 * sc) + 16 * sc, hh = 24 * sc;
      var corrupt = h.p.fate === 'corrupt' && now >= h.p.tFate;
      // generous hit area: the whole visible arrow plus a circle around the chip
      out.push('<g class="head ' + h.kind + '" data-pkt="' + h.p.id + '">' +
        el('line', { x1: h.x0, y1: h.y0, x2: h.x, y2: h.y, class: 'hit-line' }) +
        el('circle', { cx: h.x, cy: h.y, r: 28 * sc, class: 'hit' }) +
        el('rect', { x: h.x - w / 2, y: h.y - hh / 2, width: w, height: hh, rx: hh / 2 }) +
        s.text(h.x, h.y + 4.5 * sc, label, { 'text-anchor': 'middle', 'font-size': 12 * sc }) +
        (corrupt ? s.bolt(h.x + w / 2, h.y - hh / 2, 0.9 * sc) : '') +
        el('title', {}, s.esc(RDT.i18n.t('ui.hint'))) + '</g>');
    });

    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = out.join('');
  }

  /**
   * Live window strip in a lane header: cells, frame and the pointer names
   * (send_base / nextseqnum or rcv_base / expectedseqnum) below.
   * cx = lifeline x, [lo, hi] = horizontal space available.
   */
  function headerStrip(view, cx, lo, hi, sc, isSender) {
    var snap = RDT.windowSnap(view, 3);
    var fs = 11 * sc, ch = 22 * sc;
    var cw = s.stripCell(snap, fs, 22 * sc);
    var avail = hi - lo;
    if (snap.cells.length * cw > avail) {
      cw = avail / snap.cells.length;
      fs = Math.min(fs, (cw - 4) / (Math.max.apply(null, snap.cells.map(function (c) { return String(c.label).length; })) * 0.62));
      if (fs < 6) fs = 0;
    }
    var width = snap.cells.length * cw;
    var x0 = Math.max(lo, Math.min(hi - width, cx - width / 2));
    var y0 = 34 * sc;
    var out = s.strip(snap, x0, y0, cw, ch, fs).svg;
    // pointers
    var vars = snap.vars;
    var pts = [];
    if (vars[0]) pts.push({ n: snap.base, name: vars[0][0] + '=' + vars[0][1] });
    if (isSender && vars[1] && snap.next !== undefined) pts.push({ n: snap.next, name: vars[1][0] + '=' + vars[1][1] });
    var lastRight = -1e9;
    pts.forEach(function (p) {
      var i = p.n - snap.cells[0].n;
      var px = x0 + (i + 0.5) * cw;
      var py = y0 + ch + 16 * sc;
      var w = p.name.length * 10 * sc * 0.6;
      var left = px - w / 2;
      if (left < lastRight + 6) { left = lastRight + 6; }
      out += el('line', { x1: px, x2: px, y1: y0 + ch + 3, y2: py - 9 * sc, class: 'pointer-line' });
      out += s.text(left, py, p.name, { class: 'pointer', 'font-size': 10 * sc });
      lastRight = left + w;
    });
    return out;
  }

  /** Font size that makes monospace text fit into width w (never larger than size). */
  function fit(txt, size, w) {
    var need = String(txt).length * size * 0.6;
    return need > w ? Math.max(7, size * w / need) : size;
  }

  /** Wraps a log line at its ", " separators so that rows fit into maxChars. */
  function wrap(txt, maxChars) {
    var parts = txt.split(', ');
    var rows = [''];
    parts.forEach(function (p) {
      var cur = rows[rows.length - 1];
      var add = (cur ? ', ' : '') + p;
      if (cur && (cur + add).length > maxChars) rows.push(p);
      else rows[rows.length - 1] = cur + add;
    });
    return rows;
  }

  function varsText(v) {
    return (v.vars || []).map(function (p) { return p[0] + '=' + p[1]; }).join('  ');
  }

  function arrowHead(ax, ay, bx, by, cls) {
    var a = Math.atan2(by - ay, bx - ax), L = 9, Wd = 4.5;
    var p1x = bx - L * Math.cos(a) + Wd * Math.sin(a), p1y = by - L * Math.sin(a) - Wd * Math.cos(a);
    var p2x = bx - L * Math.cos(a) - Wd * Math.sin(a), p2y = by - L * Math.sin(a) + Wd * Math.cos(a);
    var color = cls === 'pkt-data' ? 'data' : cls === 'pkt-nak' ? 'nak' : 'ack';
    return el('path', { d: 'M' + bx + ',' + by + ' L' + p1x + ',' + p1y + ' L' + p2x + ',' + p2y + ' Z',
      style: 'fill: var(--c-' + color + '); stroke: none' });
  }

  RDT.views = RDT.views || {};
  RDT.views.sequence = { render: render };
})(globalThis.RDT = globalThis.RDT || {});
