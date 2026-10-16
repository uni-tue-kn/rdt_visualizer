/*
 * FSM panel. Graph FSMs (rdt1.0-3.0) are drawn like the slide figures with the
 * current state and the last fired transition highlighted. Single-state
 * protocols (GBN, SR) are shown as event/action cards mirroring the slide
 * pseudocode, with the branch that just executed highlighted.
 */
(function (RDT) {
  'use strict';
  var s = RDT.svg, el = s.el;

  var LOOP = { top: -90, right: 0, bottom: 90, left: 180, upright: -45, upleft: -135, downright: 45, downleft: 135 };
  var R = 40;
  var RH = 17;      // half height of rectangular states
  var FS = 12;       // edge label font size (monospace, see .fsm-svg .edge text)

  function graph(def, curState, recent, uid) {
    var rect = def.shape === 'rect';
    /** Distance from a state's centre to its outline in direction th. */
    function rad(st, th) {
      if (!rect) return R;
      var c = Math.abs(Math.cos(th)), sn = Math.abs(Math.sin(th));
      return Math.min(c > 1e-6 ? st.hw / c : Infinity, sn > 1e-6 ? RH / sn : Infinity);
    }
    if (rect) def.states.forEach(function (st) { st.hw = Math.max(44, String(st.label).length * 3.6 + 10); });
    var states = {};
    def.states.forEach(function (st) { states[st.id] = st; });
    var out = [];
    var box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    function grow(x, y) {
      box.x0 = Math.min(box.x0, x); box.y0 = Math.min(box.y0, y);
      box.x1 = Math.max(box.x1, x); box.y1 = Math.max(box.y1, y);
    }
    function label(x, y, txt, anchor, on) {
      var w = String(txt).length * FS * 0.62;
      var x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
      grow(x0, y - FS); grow(x0 + w, y + 4);
      return s.text(x, y, txt, { 'text-anchor': anchor });
    }

    def.trans.forEach(function (t) {
      var a = states[t.from], b = states[t.to];
      var on = recent.indexOf(t.id) >= 0;
      var cls = 'edge' + (on ? ' on' : '') + (t.note ? ' note' : '');
      var path, lx, ly, anchor = 'middle', end, dir;
      if (t.from === t.to) {
        var th = (LOOP[t.loop] !== undefined ? LOOP[t.loop] : -90) * Math.PI / 180;
        var r0 = rad(a, th);
        var p1 = polar(a, rad(a, th - 0.42), th - 0.42), p2 = polar(a, rad(a, th + 0.42), th + 0.42);
        if (rect) {   // keep both ends on the same side of the box
          var sp = Math.abs(Math.cos(th)) > 0.5 ? RH * 0.8 : a.hw * 0.5;
          var ox = Math.abs(Math.cos(th)) > 0.5 ? 0 : sp, oy = Math.abs(Math.cos(th)) > 0.5 ? sp : 0;
          var e = polar(a, r0, th);
          p1 = { x: e.x - ox, y: e.y - oy }; p2 = { x: e.x + ox, y: e.y + oy };
        }
        var c1 = { x: p1.x + 52 * Math.cos(th - 0.25), y: p1.y + 52 * Math.sin(th - 0.25) };
        var c2 = { x: p2.x + 52 * Math.cos(th + 0.25), y: p2.y + 52 * Math.sin(th + 0.25) };
        path = 'M' + p1.x + ',' + p1.y + ' C' + c1.x + ',' + c1.y + ' ' + c2.x + ',' + c2.y + ' ' + p2.x + ',' + p2.y;
        end = p2; dir = Math.atan2(p2.y - c2.y, p2.x - c2.x);
        var lp = polar(a, r0 + 50, th);
        lx = lp.x; ly = lp.y + 4;
        var cs = Math.cos(th);
        anchor = cs > 0.3 ? 'start' : cs < -0.3 ? 'end' : 'middle';
        if (Math.sin(th) < -0.7) ly -= 4;
        if (Math.sin(th) > 0.7) ly += 8;
        grow(c1.x, c1.y); grow(c2.x, c2.y);
      } else {
        var dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
        var nx = -dy / len, ny = dx / len;
        var bend = t.bend || 0;
        var mx = (a.x + b.x) / 2 + nx * bend, my = (a.y + b.y) / 2 + ny * bend;
        var sa = toward(a, mx, my, rad(a, Math.atan2(my - a.y, mx - a.x)));
        var eb = toward(b, mx, my, rad(b, Math.atan2(my - b.y, mx - b.x)) + 2);
        path = 'M' + sa.x + ',' + sa.y + ' Q' + mx + ',' + my + ' ' + eb.x + ',' + eb.y;
        end = eb; dir = Math.atan2(eb.y - my, eb.x - mx);
        // label on the outer side of the curve
        var side = t.side || (bend !== 0 ? Math.sign(bend) : -1);
        var qx = 0.25 * sa.x + 0.5 * mx + 0.25 * eb.x, qy = 0.25 * sa.y + 0.5 * my + 0.25 * eb.y;
        lx = qx + nx * 14 * side; ly = qy + ny * 14 * side + 4;
        if (Math.abs(nx * side) > 0.5) anchor = nx * side > 0 ? 'start' : 'end';
      }
      out.push('<g class="' + cls + '">' + el('path', { d: path }) + arrow(end, dir, on) +
        label(lx, ly, t.short || t.ev, anchor, on) + el('title', {}, s.esc(t.ev + '\n——\n' + t.act)) + '</g>');
    });

    def.states.forEach(function (st) {
      var hw = rect ? st.hw : R, hh = rect ? RH : R;
      grow(st.x - hw, st.y - hh); grow(st.x + hw, st.y + hh);
      if (st.init) {
        var th = { left: 180, top: -90, right: 0, bottom: 90 }[st.init] * Math.PI / 180;
        var p0 = polar(st, rad(st, th) + 30, th), p1 = polar(st, rad(st, th) + 2, th);
        out.push(el('path', { d: 'M' + p0.x + ',' + p0.y + ' L' + p1.x + ',' + p1.y, class: 'init' }) +
          arrow(p1, Math.atan2(p1.y - p0.y, p1.x - p0.x), false));
        grow(p0.x, p0.y);
      }
      var shape = rect ? el('rect', { x: st.x - hw, y: st.y - hh, width: 2 * hw, height: 2 * hh, rx: 7 }) :
        el('circle', { cx: st.x, cy: st.y, r: R });
      out.push('<g class="state' + (st.id === curState ? ' on' : '') + '">' + shape +
        s.lines(st.x, st.y + 3.5, st.label, 11.5, { 'text-anchor': 'middle' }) + '</g>');
    });

    var m = 6;
    var vb = [box.x0 - m, box.y0 - m, box.x1 - box.x0 + 2 * m, box.y1 - box.y0 + 2 * m].map(function (v) { return Math.round(v); });
    // never scale above natural size (single-state machines would get huge)
    return '<svg class="fsm-svg" viewBox="' + vb.join(' ') + '" style="max-width:' + Math.round(vb[2] * 1.1) + 'px" data-uid="' + uid + '">' +
      out.join('') + '</svg>';
  }

  function polar(c, r, th) { return { x: c.x + r * Math.cos(th), y: c.y + r * Math.sin(th) }; }
  function toward(c, x, y, r) {
    var dx = x - c.x, dy = y - c.y, l = Math.hypot(dx, dy) || 1;
    return { x: c.x + dx / l * r, y: c.y + dy / l * r };
  }
  function arrow(p, dir, on) {
    var L = 8, Wd = 4;
    var a = { x: p.x - L * Math.cos(dir) + Wd * Math.sin(dir), y: p.y - L * Math.sin(dir) - Wd * Math.cos(dir) };
    var b = { x: p.x - L * Math.cos(dir) - Wd * Math.sin(dir), y: p.y - L * Math.sin(dir) + Wd * Math.cos(dir) };
    return el('path', { d: 'M' + p.x + ',' + p.y + ' L' + a.x + ',' + a.y + ' L' + b.x + ',' + b.y + ' Z', class: 'arrowhead' + (on ? ' on' : '') });
  }

  function card(t, on) {
    return '<div class="trans-card' + (on ? ' on' : '') + (t.note ? ' note' : '') + '">' +
      '<div class="ev">' + s.esc(t.ev) + '</div><div class="act">' + s.esc(t.act) + '</div></div>';
  }

  function varsHtml(view) {
    var v = (view && view.vars) || [];
    if (!v.length) return '';
    return '<div class="vars">' + v.map(function (p) {
      return '<span class="var">' + s.esc(p[0]) + ' = <b>' + s.esc(p[1]) + '</b></span>';
    }).join('') + '</div>';
  }

  /** Full panel HTML for both sides. */
  function render(container, sim) {
    var i18n = RDT.i18n;
    var html = '';
    ['S', 'R'].forEach(function (side) {
      var def = sim.proto.fsm[side];
      var eng = side === 'S' ? sim.sender : sim.receiver;
      var recent = sim.fsm[side].recent || [];
      var lanes = sim.proto.lanes || { S: 'fsm.sender', R: 'fsm.receiver' };
      html += '<div class="panel-section"><h3>' + i18n.t(lanes[side]) + '</h3>';
      html += varsHtml(eng.view());
      if (def.kind === 'graph') {
        html += graph(def, eng.state, recent, side + sim.fsm[side].t);
        // all transitions fired at the last instant, in order (e.g. "ACK0" then "rdt_send")
        var fired = recent.map(function (id) { return def.trans.filter(function (x) { return x.id === id; })[0]; })
          .filter(Boolean);
        html += '<h3 style="margin-top:8px">' + i18n.t('fsm.last') + '</h3>';
        html += fired.length ? fired.map(function (t) { return card(t, true); }).join('') :
          '<div class="trans-card">' + i18n.t('fsm.none') + '</div>';
      } else {
        if (def.init) html += '<p class="init-card">' + s.esc(def.init) + '</p>';
        html += def.trans.map(function (t) { return card(t, recent.indexOf(t.id) >= 0); }).join('');
      }
      html += '</div>';
    });
    container.innerHTML = html;
  }

  RDT.views = RDT.views || {};
  RDT.views.fsm = { render: render, graph: graph, card: card };
})(globalThis.RDT = globalThis.RDT || {});
