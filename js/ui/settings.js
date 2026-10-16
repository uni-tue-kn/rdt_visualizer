/*
 * Settings panel generated from a schema. "live" settings are applied to the
 * running simulation (recorded as inputs, so replay stays exact); the others
 * restart the simulation.
 */
(function (RDT) {
  'use strict';
  var esc = RDT.svg.esc;

  var ms = function (v) { return v + ' ms'; };
  var pc = function (v) { return Math.round(v * 100) + ' %'; };

  var SCHEMA = [
    { group: 'set.window', items: [
      { key: 'N', type: 'range', min: 1, max: 16, step: 1, needs: 'N' },
      { key: 'k', type: 'select', needs: 'k', options: [0, 1, 2, 3, 4, 5, 6],
        label: function (v) { return v ? v + ' bit → 0…' + (Math.pow(2, v) - 1) : RDT.i18n.t('set.k.unbounded'); } }
    ] },
    { group: 'set.timing', items: [
      { key: 'delay', type: 'range', min: 100, max: 4000, step: 50, fmt: ms, live: true },
      { key: 'dtrans', type: 'range', min: 0, max: 1500, step: 10, fmt: ms, live: true },
      { key: 'timeout', type: 'range', min: 300, max: 15000, step: 100, fmt: ms, live: true, needs: 'timeout' },
      { key: 'jitter', type: 'range', min: 0, max: 3000, step: 50, fmt: ms, live: true }
    ] },
    { group: 'set.channel', items: [
      { key: 'lossData', type: 'range', min: 0, max: 0.6, step: 0.01, fmt: pc, live: true, assumes: 'loss' },
      { key: 'lossAck', type: 'range', min: 0, max: 0.6, step: 0.01, fmt: pc, live: true, assumes: 'loss' },
      { key: 'corruptData', type: 'range', min: 0, max: 0.6, step: 0.01, fmt: pc, live: true, assumes: 'corrupt' },
      { key: 'corruptAck', type: 'range', min: 0, max: 0.6, step: 0.01, fmt: pc, live: true, assumes: 'corruptAck' },
      { key: 'seed', type: 'number', min: 1, step: 1 }
    ] },
    { group: 'set.tcpconn', needs: 'tcpconn', items: [
      { key: 'timeWait', type: 'range', min: 1000, max: 30000, step: 500, fmt: ms, live: true, needs: 'tcpconn' },
      { key: 'serverAutoClose', type: 'toggle', live: true },
      { key: 'serverCloseDelay', type: 'range', min: 0, max: 5000, step: 100, fmt: ms, live: true }
    ] },
    { group: 'set.app', not: 'tcpconn', items: [
      { key: 'app', type: 'select', live: true, options: ['saturated', 'auto', 'manual'],
        label: function (v) { return RDT.i18n.t('set.app.' + v); } },
      { key: 'rate', type: 'range', min: 1, max: 120, step: 1, live: true },
      { key: 'limit', type: 'number', min: 0, step: 1 }
    ] }
  ];

  function assumed(proto, what) {
    var c = proto.channel || {};
    if (what === 'corruptAck') return c.corruptAck !== undefined ? c.corruptAck : !!c.corrupt;
    return !!c[what];
  }

  function render(container, app) {
    var t = RDT.i18n.t;
    var sim = app.sim, proto = sim.proto, cfg = sim.cfg;
    var settings = proto.settings || [];
    var html = '<p class="restart-note">' + t('ui.restartNote') + ' (N, k, seed, max)</p>';
    SCHEMA.forEach(function (g) {
      if (g.needs && settings.indexOf(g.needs) < 0) return;
      if (g.not && settings.indexOf(g.not) >= 0) return;
      var items = g.items.filter(function (it) { return !it.needs || settings.indexOf(it.needs) >= 0; });
      if (!items.length) return;
      html += '<div class="panel-section"><h3>' + t(g.group) + '</h3>';
      items.forEach(function (it) { html += control(it, cfg, proto, 'setting'); });
      if (g.group === 'set.window') html += warning(sim);
      html += '</div>';
    });
    container.innerHTML = html;
    bind(container, app);
  }

  /** HTML for one control; cls = 'setting' (full panel) or 'qs' (quick bar). */
  function control(it, cfg, proto, cls) {
    var t = RDT.i18n.t;
    var v = cfg[it.key];
    var off = it.assumes && !assumed(proto, it.assumes);
    var label = t('set.' + it.key);
    var note = off ? '<span class="note">' + t('set.assumption') + '</span>' : '';
    if (it.type === 'range') {
      return '<label class="' + cls + (off ? ' off' : '') + '"' + (off ? ' title="' + esc(t('set.assumption')) + '"' : '') + '><span>' + label + '</span><output>' + esc(it.fmt ? it.fmt(v) : v) + '</output>' +
        '<input type="range" data-key="' + it.key + '" min="' + it.min + '" max="' + it.max + '" step="' + it.step + '" value="' + v + '">' +
        (cls === 'setting' ? note : '') + '</label>';
    }
    if (it.type === 'select') {
      return '<label class="' + cls + '"><span>' + label + '</span><select data-key="' + it.key + '">' +
        it.options.map(function (o) {
          return '<option value="' + o + '"' + (String(o) === String(v) ? ' selected' : '') + '>' + esc(it.label ? it.label(o) : o) + '</option>';
        }).join('') + '</select></label>';
    }
    if (it.type === 'number') {
      return '<label class="' + cls + '"><span>' + label + '</span><input type="number" data-key="' + it.key + '" min="' + it.min + '" step="' + it.step + '" value="' + v + '"></label>';
    }
    return '<label class="' + cls + ' toggle"><input type="checkbox" data-key="' + it.key + '"' + (v ? ' checked' : '') + '><span>' + label + '</span></label>';
  }

  // the settings most worth changing during a lecture, shown above the diagram
  var QUICK = ['N', 'k', 'timeout', 'timeWait', 'delay', 'lossData', 'lossAck', 'corruptData', 'app'];

  function renderQuick(container, app) {
    var sim = app.sim, proto = sim.proto, settings = proto.settings || [];
    var html = QUICK.map(find).filter(function (it) {
      if (it.key === 'app' && settings.indexOf('tcpconn') >= 0) return false;
      return !it.needs || settings.indexOf(it.needs) >= 0;
    })
      .map(function (it) { return control(it, sim.cfg, proto, 'qs'); }).join('');
    html += '<button class="btn ghost more" id="btn-more-settings">⚙ ' + RDT.i18n.t('ui.allSettings') + '</button>';
    container.innerHTML = html + warning(sim);
    bind(container, app);
    container.querySelector('#btn-more-settings').addEventListener('click', function () { app.openSettings(); });
  }

  function bind(container, app) {
    container.querySelectorAll('[data-key]').forEach(function (inp) {
      var it = find(inp.dataset.key);
      function value() {
        if (it.type === 'toggle') return inp.checked;
        if (it.type === 'select') return isNaN(Number(inp.value)) ? inp.value : Number(inp.value);
        return Number(inp.value);
      }
      if (it.type === 'range') {
        inp.addEventListener('input', function () {
          var out = inp.parentNode.querySelector('output');
          out.textContent = it.fmt ? it.fmt(value()) : value();
        });
      }
      inp.addEventListener('change', function () { app.setSetting(it.key, value(), !!it.live); });
    });
  }

  function warning(sim) {
    var S = sim.S, N = sim.cfg.N, id = sim.proto.id;
    if (!S.bounded()) return '';
    if (id === 'gbn' && N > S.M - 1) return '<p class="warnline">⚠ ' + RDT.i18n.t('warn.gbnN') + '</p>';
    if (id === 'sr' && N > S.M / 2) return '<p class="warnline">⚠ ' + RDT.i18n.t('warn.srN') + '</p>';
    return '';
  }

  function find(key) {
    for (var g = 0; g < SCHEMA.length; g++) {
      for (var i = 0; i < SCHEMA[g].items.length; i++) if (SCHEMA[g].items[i].key === key) return SCHEMA[g].items[i];
    }
    return null;
  }

  RDT.settings = { render: render, renderQuick: renderQuick, liveKeys: function () {
    var out = [];
    SCHEMA.forEach(function (g) { g.items.forEach(function (it) { if (it.live) out.push(it.key); }); });
    return out;
  } };
})(globalThis.RDT = globalThis.RDT || {});
