/*
 * Charts for the congestion control page.
 *   cwnd chart: cwnd (and ssthresh / BDP estimate) per transmission round, like
 *               the slide figures, with phase shading of the selected flow and
 *               loss markers (✕ timeout, ◆ 3 dup ACKs).
 *   network:    queue occupancy and per-flow throughput below, on the same x-axis.
 *   phase plot: throughput of flow 1 vs. flow 2 (slide 104, fairness).
 * Flows use three validated categorical colours plus marker shapes, so identity
 * never depends on colour alone.
 */
(function (RDT) {
  'use strict';
  var s = RDT.svg, el = s.el;
  var cc = RDT.cc;

  var SHAPES = ['circle', 'square', 'triangle'];

  function niceMax(v) {
    if (v <= 0) return 10;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var m = v / p;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
  }

  function ticks(max, n) {
    var step = niceMax(max / n);
    var out = [];
    for (var v = 0; v <= max + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
    return out;
  }

  function marker(shape, x, y, r, cls) {
    if (shape === 'square') return el('rect', { x: x - r, y: y - r, width: 2 * r, height: 2 * r, class: cls });
    if (shape === 'triangle') return el('path', { d: 'M' + x + ',' + (y - r * 1.2) + ' L' + (x + r * 1.1) + ',' + (y + r * 0.8) + ' L' + (x - r * 1.1) + ',' + (y + r * 0.8) + ' Z', class: cls });
    return el('circle', { cx: x, cy: y, r: r, class: cls });
  }

  /**
   * st = { sel, anim (0..1 progress of the newest round), hover (round|null), presenter }
   * Returns geometry used for hit testing ({x2r}).
   */
  function render(svg, m, st) {
    var W = svg.clientWidth || 800, H = svg.clientHeight || 520;
    var sc = st.presenter ? 1.2 : 1;
    var cfg = m.cfg, R = m.rounds.length;
    var net = cfg.mode === 'network';
    var ml = 48 * sc, mr = 118 * sc, mt = 18, mb = 34 * sc;
    var gap = 26 * sc;
    var smallH = net ? Math.max(70, (H - mt - mb) * 0.17) : 0;
    var mainH = H - mt - mb - (net ? 2 * (smallH + gap) : 0);
    var x0 = ml, x1 = W - mr;
    var xMax = Math.max(cfg.rounds, R + 1);
    function x(r) { return x0 + (r / Math.max(1, xMax - 1)) * (x1 - x0); }
    var out = [];

    // y range of the main chart
    var ymax = 4;
    m.rounds.forEach(function (rec) {
      rec.flows.forEach(function (f) { if (f) ymax = Math.max(ymax, f.cwnd, f.w || 0, f.bdp || 0); });
    });
    var cwMax = ymax;
    m.rounds.forEach(function (rec) {
      rec.flows.forEach(function (f) { if (f && f.ssthresh && f.ssthresh < cwMax * 1.6) ymax = Math.max(ymax, f.ssthresh); });
    });
    if (net) ymax = Math.max(ymax, cfg.C + cfg.B);
    if (cfg.rwnd) ymax = Math.max(ymax, cfg.rwnd);
    ymax = niceMax(ymax * 1.08);
    var top = mt, bot = mt + mainH;
    function y(v) { return bot - Math.min(v, ymax * 1.02) / ymax * mainH; }

    // phase shading for the selected flow
    var sel = st.sel || 0;
    m.rounds.forEach(function (rec, r) {
      var f = rec.flows[sel];
      if (!f) return;
      var ph = f.phase;
      if (ph === 'ca' || ph === 'probebw') return;
      var w = (x1 - x0) / Math.max(1, xMax - 1);
      out.push(el('rect', { x: x(r) - w / 2, y: top, width: w, height: mainH, class: 'ph ph-' + ph }));
    });

    // grid + axes
    ticks(ymax, 5).forEach(function (v) {
      out.push(el('line', { x1: x0, x2: x1, y1: y(v), y2: y(v), class: 'grid' }));
      out.push(s.text(x0 - 6, y(v) + 3.5, v, { class: 'axis-t', 'text-anchor': 'end' }));
    });
    var xt = ticks(xMax - 1, Math.max(4, Math.floor((x1 - x0) / 70)));
    xt.forEach(function (r) {
      out.push(el('line', { x1: x(r), x2: x(r), y1: bot, y2: bot + 4, class: 'axis-l' }));
    });
    out.push(s.text(x0 - 6, top - 6, 'cwnd (MSS)', { class: 'axis-title', 'text-anchor': 'start' }));

    // reference lines
    var refs = [];
    if (net) {
      refs.push([cfg.C, 'C = BDP']);
      refs.push([cfg.C + cfg.B, 'C + B']);
    }
    if (cfg.rwnd) refs.push([cfg.rwnd, 'rwnd']);
    var labelsAt = [];
    refs.forEach(function (rf) {
      out.push(el('line', { x1: x0, x2: x1, y1: y(rf[0]), y2: y(rf[0]), class: 'ref' }));
      labelsAt.push({ y: y(rf[0]) + 3.5, text: rf[1] + ' = ' + rf[0], ref: true });
    });

    // series
    var anim = st.anim === undefined ? 1 : st.anim;
    cfg.flows.forEach(function (fl, i) {
      var cls = 'f' + (i + 1);
      var pts = [], thr = [], bdp = [];
      m.rounds.forEach(function (rec, r) {
        var f = rec.flows[i];
        if (!f) return;
        pts.push([r, f.cwnd]);
        if (f.ssthresh !== undefined && f.ssthresh < cwMax * 1.6) thr.push([r, f.ssthresh]);
        if (f.bdp) bdp.push([r, f.bdp]);
      });
      if (!pts.length) return;
      // animate the newest segment
      var draw = pts.slice();
      if (draw.length >= 2 && anim < 1) {
        var a = draw[draw.length - 2], b = draw[draw.length - 1];
        draw[draw.length - 1] = [a[0] + (b[0] - a[0]) * anim, a[1] + (b[1] - a[1]) * anim];
      }
      if (thr.length) out.push(el('path', { d: step(thr, x, y), class: 'thr ' + cls }));
      if (bdp.length) out.push(el('path', { d: line(bdp, x, y), class: 'thr ' + cls }));
      out.push(el('path', { d: line(draw, x, y), class: 'cw ' + cls }));
      var showDots = (x1 - x0) / Math.max(1, xMax) > 7;
      draw.forEach(function (p, j) {
        if (showDots || j === draw.length - 1) out.push(marker(SHAPES[i], x(p[0]), y(p[1]), 3.2 * sc, 'dot ' + cls));
      });
      var last = draw[draw.length - 1];
      labelsAt.push({ y: y(last[1]), text: (i + 1) + ' · ' + algoName(fl.algo), cls: cls, shape: SHAPES[i] });
    });

    // loss markers (only for completed rounds)
    m.rounds.forEach(function (rec, r) {
      if (r === R - 1 && anim < 1) return;
      rec.flows.forEach(function (f, i) {
        if (!f || !f.loss) return;
        var px = x(r), py = y(f.cwnd) - 11 * sc;
        if (f.loss === 'timeout') out.push(s.cross(px, py, 5 * sc).replace('class="lost"', 'class="lossm f' + (i + 1) + '"'));
        else out.push(el('path', { d: 'M' + px + ',' + (py - 6 * sc) + ' L' + (px + 5 * sc) + ',' + py + ' L' + px + ',' + (py + 6 * sc) + ' L' + (px - 5 * sc) + ',' + py + ' Z', class: 'lossd f' + (i + 1) }));
        if (f.inflated && i === sel) {
          out.push(el('circle', { cx: x(r + 0.5), cy: y(f.inflated), r: 3 * sc, class: 'infl f' + (i + 1) }, el('title', {}, 'cwnd = ssthresh + 3 = ' + f.inflated)));
        }
      });
    });

    // direct labels at the right, de-overlapped
    labelsAt.sort(function (a, b) { return a.y - b.y; });
    var lastY = -1e9;
    labelsAt.forEach(function (l) {
      var ly = Math.max(l.y, lastY + 14 * sc);
      lastY = ly;
      if (l.ref) {
        out.push(s.text(x1 + 6, ly, l.text, { class: 'ref-t' }));
        return;
      }
      out.push(marker(l.shape, x1 + 10, ly - 3.5, 3.5 * sc, 'dot ' + l.cls));
      out.push(s.text(x1 + 18, ly, l.text, { class: 'direct-t' }));
    });

    // small multiples: queue and throughput
    if (net) {
      var qTop = bot + gap, qBot = qTop + smallH;
      var tTop = qBot + gap, tBot = tTop + smallH;
      var qMax = niceMax(Math.max(1, cfg.B));
      function yq(v) { return qBot - v / qMax * smallH; }
      out.push(s.text(x0 - 6, qTop - 6, RDT.i18n.t('cc.queue'), { class: 'axis-title' }));
      ticks(qMax, 2).forEach(function (v) {
        out.push(el('line', { x1: x0, x2: x1, y1: yq(v), y2: yq(v), class: 'grid' }));
        out.push(s.text(x0 - 6, yq(v) + 3.5, v, { class: 'axis-t', 'text-anchor': 'end' }));
      });
      var qpts = m.rounds.map(function (rec, r) { return [r, rec.q]; });
      if (qpts.length) {
        out.push(el('path', { d: 'M' + x(0) + ',' + qBot + ' ' + qpts.map(function (p) { return 'L' + x(p[0]) + ',' + yq(p[1]); }).join(' ') +
          ' L' + x(qpts[qpts.length - 1][0]) + ',' + qBot + ' Z', class: 'qarea' }));
      }
      var tMax = niceMax(cfg.C * 1.1);
      function yt(v) { return tBot - Math.min(v, tMax) / tMax * smallH; }
      out.push(s.text(x0 - 6, tTop - 6, RDT.i18n.t('cc.thr'), { class: 'axis-title' }));
      ticks(tMax, 2).forEach(function (v) {
        out.push(el('line', { x1: x0, x2: x1, y1: yt(v), y2: yt(v), class: 'grid' }));
        out.push(s.text(x0 - 6, yt(v) + 3.5, v, { class: 'axis-t', 'text-anchor': 'end' }));
      });
      out.push(el('line', { x1: x0, x2: x1, y1: yt(cfg.C), y2: yt(cfg.C), class: 'ref' }));
      out.push(s.text(x1 + 6, yt(cfg.C) + 3.5, 'C = ' + cfg.C, { class: 'ref-t' }));
      if (cfg.flows.length > 1) {
        var fair = cfg.C / cfg.flows.length;
        out.push(el('line', { x1: x0, x2: x1, y1: yt(fair), y2: yt(fair), class: 'ref fair' }));
        out.push(s.text(x1 + 6, yt(fair) + 3.5, 'C/' + cfg.flows.length, { class: 'ref-t' }));
      }
      cfg.flows.forEach(function (fl, i) {
        var pts = [];
        m.rounds.forEach(function (rec, r) { if (rec.flows[i]) pts.push([r, rec.flows[i].rate]); });
        if (pts.length) out.push(el('path', { d: line(pts, x, yt), class: 'cw thin f' + (i + 1) }));
      });
      bot = tBot;
    }

    // x axis labels
    xt.forEach(function (r) { out.push(s.text(x(r), bot + 16 * sc, r, { class: 'axis-t', 'text-anchor': 'middle' })); });
    out.push(s.text((x0 + x1) / 2, bot + 30 * sc, RDT.i18n.t('cc.rounds'), { class: 'axis-title', 'text-anchor': 'middle' }));

    // current round + hover crosshair
    if (R) out.push(el('line', { x1: x(R - 1), x2: x(R - 1), y1: top, y2: bot, class: 'cursor' }));
    if (st.hover !== null && st.hover !== undefined && st.hover < R) {
      out.push(el('line', { x1: x(st.hover), x2: x(st.hover), y1: top, y2: bot, class: 'cross' }));
    }

    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = out.join('');
    return {
      roundAt: function (px) {
        var r = Math.round((px - x0) / (x1 - x0) * Math.max(1, xMax - 1));
        return Math.max(0, Math.min(R - 1, r));
      },
      xOf: x
    };
  }

  function line(pts, x, y) {
    return pts.map(function (p, i) { return (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1); }).join(' ');
  }

  /* ssthresh is constant within a round: draw it as steps */
  function step(pts, x, y) {
    var d = '';
    pts.forEach(function (p, i) {
      d += (i ? 'L' + x(p[0]).toFixed(1) + ',' + y(pts[i - 1][1]).toFixed(1) + ' L' : 'M') + x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1) + ' ';
    });
    return d;
  }

  function algoName(id) { return { tahoe: 'Tahoe', reno: 'Reno', cubic: 'CUBIC', bbr: 'BBR' }[id] || id; }

  /* ---------- phase plot (fairness, slide 104) ---------- */

  function phasePlot(m) {
    var cfg = m.cfg;
    if (cfg.mode !== 'network' || cfg.flows.length !== 2) return '';
    var S = 260, pad = 34;
    var max = cfg.C;
    function px(v) { return pad + Math.min(v, max * 1.05) / max * (S - 2 * pad); }
    function py(v) { return S - pad - Math.min(v, max * 1.05) / max * (S - 2 * pad); }
    var out = [];
    out.push(el('line', { x1: px(0), y1: py(max), x2: px(max), y2: py(0), class: 'ref' }));
    out.push(el('line', { x1: px(0), y1: py(0), x2: px(max), y2: py(max), class: 'ref fair' }));
    out.push(el('line', { x1: px(0), y1: py(0), x2: px(max), y2: py(0), class: 'axis-l' }));
    out.push(el('line', { x1: px(0), y1: py(0), x2: px(0), y2: py(max), class: 'axis-l' }));
    out.push(s.text(px(max), py(0) + 16, 'R', { class: 'axis-t', 'text-anchor': 'middle' }));
    out.push(s.text(px(0) - 8, py(max) + 4, 'R', { class: 'axis-t', 'text-anchor': 'end' }));
    out.push(s.text((px(0) + px(max)) / 2, S - 6, RDT.i18n.t('cc.flowThr', { n: 1 }), { class: 'axis-t', 'text-anchor': 'middle' }));
    out.push(s.text(10, (py(0) + py(max)) / 2, RDT.i18n.t('cc.flowThr', { n: 2 }), { class: 'axis-t', 'text-anchor': 'middle',
      transform: 'rotate(-90 10 ' + (py(0) + py(max)) / 2 + ')' }));
    out.push(s.text(px(max * 0.62), py(max * 0.68), RDT.i18n.t('cc.equalShare'), { class: 'ref-t' }));
    var pts = [];
    m.rounds.forEach(function (rec) {
      if (rec.flows[0] && rec.flows[1]) pts.push([rec.flows[0].rate, rec.flows[1].rate]);
    });
    if (pts.length) {
      out.push(el('path', { d: pts.map(function (p, i) { return (i ? 'L' : 'M') + px(p[0]).toFixed(1) + ',' + py(p[1]).toFixed(1); }).join(' '), class: 'trace' }));
      var l = pts[pts.length - 1];
      out.push(el('circle', { cx: px(l[0]), cy: py(l[1]), r: 4.5, class: 'dot f1' }));
    }
    return '<svg class="phase-svg" viewBox="0 0 ' + S + ' ' + S + '" role="img" aria-label="phase plot">' + out.join('') + '</svg>';
  }

  cc.charts = { render: render, phasePlot: phasePlot, algoName: algoName, SHAPES: SHAPES, marker: marker };
})(globalThis.RDT = globalThis.RDT || {});
