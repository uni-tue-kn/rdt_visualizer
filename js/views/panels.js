/* Side panels: event log and performance (statistics + utilization calculator). */
(function (RDT) {
  'use strict';
  var esc = RDT.svg.esc;

  /* ---------- log ---------- */

  var logState = { sim: null, count: 0, lang: null };

  function renderLog(ol, sim, force) {
    var i18n = RDT.i18n;
    if (force || logState.sim !== sim || logState.lang !== i18n.lang || sim.log.length < logState.count) {
      ol.innerHTML = '';
      logState.count = Math.max(0, sim.log.length - 800);
      logState.sim = sim;
      logState.lang = i18n.lang;
    }
    if (sim.log.length === logState.count) return;
    var atBottom = ol.parentNode.scrollHeight - ol.parentNode.scrollTop - ol.parentNode.clientHeight < 40;
    var html = '';
    for (var i = logState.count; i < sim.log.length; i++) {
      var e = sim.log[i];
      html += '<li class="' + e.level + '" data-idx="' + e.idx + '" data-t="' + e.t + '">' +
        '<span class="t">' + (e.t / 1000).toFixed(2) + '</span>' +
        '<span class="side ' + e.side + '">' + (e.side === 'C' ? '⇄' : e.side) + '</span>' +
        '<span class="txt">' + esc(i18n.parts(e.parts)) + '</span></li>';
    }
    ol.insertAdjacentHTML('beforeend', html);
    logState.count = sim.log.length;
    if (atBottom || force) ol.parentNode.scrollTop = ol.parentNode.scrollHeight;
  }

  /* ---------- performance ---------- */

  var calc = { L: 1000, R: 1, RTT: 30, n: 3 };

  function fmtRate(bps) {
    if (bps >= 1e9) return (bps / 1e9).toFixed(2) + ' Gbit/s';
    if (bps >= 1e6) return (bps / 1e6).toFixed(2) + ' Mbit/s';
    if (bps >= 1e3) return (bps / 1e3).toFixed(0) + ' kbit/s';
    return bps.toFixed(0) + ' bit/s';
  }

  function pct(u) {
    if (u < 0.01) return (u * 100).toPrecision(2) + ' %';
    return (u * 100).toFixed(1) + ' %';
  }

  function buildStats(container) {
    var t = RDT.i18n.t;
    container.innerHTML =
      '<div class="panel-section"><div class="tiles" id="st-tiles"></div><div id="st-util"></div></div>' +
      '<div class="panel-section"><h3>' + t('st.calc') + '</h3>' +
      '<p class="formula-text">θ = n·L / (RTT + L/R)<br>U = n·(L/R) / (RTT + L/R)</p>' +
      '<div class="calc">' +
      ['L', 'R', 'RTT', 'n'].map(function (k) {
        return '<label>' + t('st.' + k) + '<input type="number" min="0" step="any" data-calc="' + k + '" value="' + calc[k] + '"></label>';
      }).join('') + '</div><div id="calc-out"></div></div>';
    container.querySelectorAll('[data-calc]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var v = parseFloat(inp.value);
        if (!isNaN(v) && v >= 0) calc[inp.dataset.calc] = v;
        renderCalc(container);
      });
    });
    renderCalc(container);
  }

  function renderCalc(container) {
    var t = RDT.i18n.t;
    var Lb = calc.L * 8, R = calc.R * 1e9, rtt = calc.RTT / 1000;
    var d = Lb / R;
    function row(n) {
      var th = n * Lb / (rtt + d), u = Math.min(1, n * d / (rtt + d));
      return '<div class="big"><div class="row"><span>n = ' + n + '</span></div>' +
        '<div class="row"><span>' + t('st.throughput') + '</span><span class="v">' + fmtRate(th) + '</span></div>' +
        '<div class="row"><span>' + t('st.utilization') + '</span><span class="v">' + pct(u) + '</span></div></div>';
    }
    container.querySelector('#calc-out').innerHTML = row(1) + (calc.n !== 1 ? row(calc.n) : '');
  }

  function renderStats(container, sim) {
    if (!container.querySelector('#st-tiles')) buildStats(container);
    var t = RDT.i18n.t, st = sim.stats, cfg = sim.cfg;
    var tiles = [
      ['st.sent', st.dataSent], ['st.retx', st.retx], ['st.acks', st.acksSent], ['st.delivered', st.delivered],
      ['st.lost', st.lost], ['st.corrupted', st.corrupted], ['st.failures', st.failures, st.failures > 0],
      ['st.time', (sim.now / 1000).toFixed(1) + ' s']
    ];
    container.querySelector('#st-tiles').innerHTML = tiles.map(function (x) {
      return '<div class="tile' + (x[2] ? ' bad' : '') + '"><div class="k">' + t(x[0]) + '</div><div class="v">' + x[1] + '</div></div>';
    }).join('');
    var meas = sim.now > 0 ? Math.min(1, st.busy / sim.now) : 0;
    var n = sim.proto.windowed ? cfg.N : 1;
    var rtt = 2 * cfg.delay + cfg.dtransAck;
    var form = cfg.dtrans > 0 ? Math.min(1, n * cfg.dtrans / (rtt + cfg.dtrans)) : 0;
    var good = sim.now > 0 ? st.delivered / (sim.now / 1000) : 0;
    container.querySelector('#st-util').innerHTML =
      '<div class="big"><div class="row"><span>' + t('st.util') + ' (' + t('st.measured') + ')</span><span class="v">' + pct(meas) + '</span></div>' +
      '<div class="bar"><i style="width:' + (meas * 100).toFixed(1) + '%"></i></div>' +
      '<div class="row"><span>' + t('st.formula') + '</span><span class="v">' + pct(form) + '</span></div>' +
      '<div class="bar formula"><i style="width:' + (form * 100).toFixed(1) + '%"></i></div>' +
      '<p class="formula-text">U = ' + n + '·(L/R) / (RTT + L/R) = ' + n + '·' + cfg.dtrans + ' / (' + rtt + ' + ' + cfg.dtrans + ')</p>' +
      '<div class="row"><span>' + t('st.thr') + '</span><span class="v">' + good.toFixed(2) + ' pkt/s</span></div></div>';
  }

  RDT.views.log = { render: renderLog };
  RDT.views.stats = { render: renderStats, rebuild: buildStats };
})(globalThis.RDT = globalThis.RDT || {});
