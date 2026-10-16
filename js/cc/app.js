/*
 * Controller of the congestion control page. The model is a pure function of
 * (config, injected events, number of rounds), so stepping back, jumping to a
 * round or changing a setting simply re-runs it from round 0.
 */
(function (RDT) {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var i18n = RDT.i18n, cc = RDT.cc, esc = RDT.svg.esc;
  var store = RDT.chrome.store;

  var app = {
    cfg: null, inputs: [], scenario: null, model: null,
    playing: false, speed: 2, sel: 0, anim: 1, acc: 0, last: 0,
    hover: null, tab: 'fsm', dirty: true, geo: null, extended: false, fsmKey: null
  };
  RDT.ccApp = app;

  var ALGOS = ['tahoe', 'reno', 'cubic', 'bbr'];

  /* ---------- model ---------- */

  function rounds() { return app.model ? app.model.rounds.length : 0; }

  function recompute(n) {
    app.model = cc.run(app.cfg, app.inputs, Math.max(1, n));
    app.anim = 1;
    app.dirty = true;
    app.fsmKey = null;
  }

  function stepRound() {
    var m = app.model;
    m.step(app.inputs.filter(function (e) { return e.round === m.r; }));
    app.anim = 0;
    app.dirty = true;
  }

  function back() {
    if (rounds() > 1) recompute(rounds() - 1);
    app.playing = false;
  }

  function reset() {
    app.inputs = app.scenario ? app.scenario.inputs.slice() : [];
    app.playing = false;
    app.extended = false;
    recompute(1);
  }

  /** Congestion signal for the selected flow in the newest round. */
  function inject(type) {
    var r = rounds() - 1;
    if (r < 0 || r < (app.cfg.flows[app.sel].start || 0)) return;
    app.inputs = app.inputs.filter(function (e) { return !(e.round === r && e.flow === app.sel); });
    app.inputs.push({ round: r, flow: app.sel, type: type });
    recompute(rounds());
    writeHash();
  }

  function loadScenario(id) {
    var sc = cc.scenarioById(id);
    app.scenario = sc;
    app.cfg = Object.assign({}, cc.defaultConfig, sc ? JSON.parse(JSON.stringify(sc.cfg)) : {});
    app.sel = 0;
    reset();
    refreshChrome();
  }

  function setCfg(key, value) {
    app.cfg[key] = value;
    if (key === 'mode' && value === 'scripted') {
      app.cfg.flows.forEach(function (f) { if (f.algo === 'bbr') f.algo = 'reno'; });
    }
    recompute(rounds());
    refreshChrome();
  }

  /* ---------- loop ---------- */

  function frame(ts) {
    var dt = app.last ? Math.min(100, ts - app.last) : 16;
    app.last = ts;
    if (app.playing) {
      if (app.anim < 1) {
        app.anim = Math.min(1, app.anim + dt / 1000 * app.speed * 1.6);
      } else {
        app.acc += dt / 1000 * app.speed;
        if (app.acc >= 0.4) {
          app.acc = 0;
          if (rounds() >= app.cfg.rounds && !app.extended) app.playing = false;
          else stepRound();
        }
      }
      app.dirty = true;
    } else if (app.anim < 1) {
      app.anim = Math.min(1, app.anim + dt / 300);
      app.dirty = true;
    }
    if (app.dirty) {
      render();
      app.dirty = false;
    }
    requestAnimationFrame(frame);
  }

  function render() {
    app.geo = cc.charts.render($('cc-svg'), app.model, {
      sel: app.sel, anim: app.anim, hover: app.hover, presenter: document.body.classList.contains('presenter')
    });
    $('clock').textContent = rounds() - 1;
    $('btn-play').classList.toggle('playing', app.playing);
    $('play-label').textContent = i18n.t(app.playing ? 'ui.pause' : 'ui.play');
    $('btn-back').disabled = rounds() <= 1;
    var flow = app.cfg.flows[app.sel];
    var canInject = flow && rounds() - 1 >= (flow.start || 0);
    $('btn-dup').disabled = !canInject;
    $('btn-timeout').disabled = !canInject;
    renderPanels();
  }

  /* ---------- side panels ---------- */

  function renderPanels() {
    if (app.tab === 'fsm') renderFsm();
    else if (app.tab === 'log') renderLog();
    else if (app.tab === 'stats') renderStats();
  }

  function flowTitle(i) {
    return i18n.t('cc.flow', { n: i + 1 }) + ' · ' + cc.charts.algoName(app.cfg.flows[i].algo);
  }

  function flowChips(cls) {
    if (app.cfg.flows.length < 2) return '';
    return '<div class="flowchips ' + (cls || '') + '">' + app.cfg.flows.map(function (f, i) {
      return '<button class="chip f' + (i + 1) + (i === app.sel ? ' on' : '') + '" data-sel="' + i + '">' + esc(flowTitle(i)) + '</button>';
    }).join('') + '</div>';
  }

  function renderFsm() {
    var m = app.model, i = app.sel;
    var fl = m.flows[i], algo = fl.algo.id;
    var lastRec = m.rounds[m.rounds.length - 1];
    var f = lastRec && lastRec.flows[i];
    var fired = f && f.fired ? f.fired : [];
    var key = [algo, i, m.rounds.length, i18n.lang, fired.join(), fl.st.phase, app.cfg.flows.length].join('|');
    if (key === app.fsmKey) return;
    app.fsmKey = key;
    var def = cc.fsm[algo];
    var html = flowChips() + '<div class="panel-section"><h3>' + esc(flowTitle(i)) + '</h3>';
    html += '<div class="vars">' + fl.algo.vars(fl.st).map(function (p) {
      return '<span class="var">' + esc(p[0]) + ' = <b>' + esc(p[1]) + '</b></span>';
    }).join('') + '<span class="var">' + i18n.t('cc.phase') + ' = <b>' + esc(i18n.t('cc.ph.' + fl.st.phase)) + '</b></span></div>';
    html += RDT.views.fsm.graph(def, fl.st.phase, fired, 'cc' + key);
    html += '<h3 style="margin-top:8px">' + i18n.t('cc.lastRound') + (f ? ' ' + (m.rounds.length - 1) : '') + '</h3>';
    var cards = fired.map(function (id) { return def.trans.filter(function (t) { return t.id === id; })[0]; }).filter(Boolean);
    html += cards.length ? cards.map(function (t) { return RDT.views.fsm.card(t, true); }).join('') :
      '<div class="trans-card">' + i18n.t('fsm.none') + '</div>';
    html += '</div><div class="panel-section"><h3>' + i18n.t('cc.equations') + '</h3><p class="init-card">' + esc(cc.cards[algo]) + '</p></div>';
    $('tab-fsm').innerHTML = html;
  }

  var logState = { model: null, count: 0, lang: null };

  function renderLog() {
    var m = app.model, ol = $('log');
    if (logState.model !== m || logState.lang !== i18n.lang || m.log.length < logState.count) {
      ol.innerHTML = '';
      logState = { model: m, count: 0, lang: i18n.lang };
    }
    if (m.log.length === logState.count) return;
    var html = '';
    for (var k = logState.count; k < m.log.length; k++) {
      var e = m.log[k];
      html += '<li class="' + e.level + '" data-round="' + e.r + '"><span class="t">' + i18n.t('cc.round') + ' ' + e.r + '</span>' +
        '<span class="side flowtag f' + (e.flow + 1) + '">' + (e.flow + 1) + '</span>' +
        '<span class="txt">' + esc(cc.charts.algoName(app.cfg.flows[e.flow].algo) + ': ' + i18n.parts(e.parts)) + '</span></li>';
    }
    ol.insertAdjacentHTML('beforeend', html);
    logState.count = m.log.length;
    ol.parentNode.scrollTop = ol.parentNode.scrollHeight;
  }

  var statsTick = 0;
  function renderStats() {
    if (app.playing && ++statsTick % 6) return;
    var m = app.model, cfg = app.cfg, t = i18n.t;
    if (cfg.mode !== 'network') {
      $('tab-stats').innerHTML = '<p class="hint">' + t('cc.st.scripted') + '</p>' + statsTable(m, false);
      return;
    }
    var html = statsTable(m, true);
    // utilisation and fairness over the second half of the run (after start-up)
    var from = Math.floor(m.rounds.length / 2);
    var recs = m.rounds.slice(from);
    var util = recs.length ? recs.reduce(function (a, r) {
      return a + Math.min(1, r.flows.reduce(function (s, f) { return s + (f ? f.rate : 0); }, 0) / cfg.C);
    }, 0) / recs.length : 0;
    var rates = cfg.flows.map(function (fl, i) {
      var rr = recs.filter(function (r) { return r.flows[i]; });
      return rr.length ? rr.reduce(function (a, r) { return a + r.flows[i].rate; }, 0) / rr.length : 0;
    });
    var sum = rates.reduce(function (a, b) { return a + b; }, 0);
    var sq = rates.reduce(function (a, b) { return a + b * b; }, 0);
    var jain = sq ? sum * sum / (rates.length * sq) : 1;
    html += '<div class="big"><div class="row"><span>' + t('cc.st.util') + '</span><span class="v">' + (util * 100).toFixed(0) + ' %</span></div>' +
      '<div class="bar"><i style="width:' + (util * 100).toFixed(1) + '%"></i></div>';
    if (cfg.flows.length > 1) {
      html += '<div class="row"><span>' + t('cc.st.jain') + '</span><span class="v">' + jain.toFixed(2) + '</span></div>' +
        '<p class="formula-text">J = (Σxᵢ)² / (n·Σxᵢ²), 1 = ' + t('cc.st.fair') + '</p>';
    }
    html += '<p class="formula-text">' + t('cc.st.window') + '</p></div>';
    if (cfg.flows.length === 1 && cfg.flows[0].algo === 'reno' && !cfg.rwnd) {
      var Wl = cfg.C + cfg.B;
      html += '<div class="big"><p class="formula-text">' + t('cc.st.renoModel') + '</p>' +
        '<div class="row"><span>0.75·W = 0.75·' + Wl + '</span><span class="v">' + (0.75 * Wl).toFixed(1) + ' MSS</span></div>' +
        '<div class="row"><span>' + t('cc.st.avgCwnd') + ' (' + t('st.measured') + ')</span><span class="v">' + avgCwnd(m, 0, from).toFixed(1) + ' MSS</span></div></div>';
    }
    if (cfg.flows.length === 2) {
      html += '<div class="panel-section"><h3>' + t('cc.st.phase') + '</h3>' + cc.charts.phasePlot(m) + '</div>';
    }
    $('tab-stats').innerHTML = html;
  }

  function avgCwnd(m, i, from) {
    var recs = m.rounds.slice(from || 0).filter(function (r) { return r.flows[i]; });
    return recs.length ? recs.reduce(function (a, r) { return a + r.flows[i].cwnd; }, 0) / recs.length : 0;
  }

  function statsTable(m, net) {
    var t = i18n.t;
    var rows = app.cfg.flows.map(function (fl, i) {
      var recs = m.rounds.filter(function (r) { return r.flows[i]; });
      var dup = recs.filter(function (r) { return r.flows[i].loss === 'dup'; }).length;
      var to = recs.filter(function (r) { return r.flows[i].loss === 'timeout'; }).length;
      var thr = recs.length ? recs.reduce(function (a, r) { return a + r.flows[i].rate; }, 0) / recs.length : 0;
      return '<tr><td><span class="flowtag f' + (i + 1) + '">' + (i + 1) + '</span> ' + cc.charts.algoName(fl.algo) + '</td>' +
        '<td>' + avgCwnd(m, i).toFixed(1) + '</td>' + (net ? '<td>' + thr.toFixed(1) + '</td>' : '') + '<td>' + dup + ' / ' + to + '</td></tr>';
    }).join('');
    return '<table class="rtt-table cc-table"><tr><th>' + t('cc.st.flow') + '</th><th>' + t('cc.st.avgCwnd') + '</th>' +
      (net ? '<th>' + t('cc.st.avgThr') + '</th>' : '') + '<th>' + t('cc.st.losses') + '</th></tr>' + rows + '</table>';
  }

  /* ---------- chrome: legend, banner, quick settings ---------- */

  function refreshChrome() {
    var sc = app.scenario;
    $('scenario').value = sc ? sc.id : '';
    var b = $('scenario-banner');
    b.hidden = !sc;
    if (sc) {
      b.innerHTML = '<b>' + esc(sc.title[i18n.lang] || sc.title.en) + '</b>' +
        (sc.slide !== '–' ? '<span class="slide">' + i18n.t('ui.slides') + ' ' + sc.slide + '</span>' : '') +
        '<br>' + esc(sc.desc[i18n.lang] || sc.desc.en);
    }
    if (app.sel >= app.cfg.flows.length) app.sel = 0;
    buildQuick();
    buildLegend();
    $('flowpick').innerHTML = app.cfg.flows.length > 1 ? flowChips('inline') : '';
    app.fsmKey = null;
    app.dirty = true;
    writeHash();
  }

  function buildLegend() {
    var t = i18n.t, cfg = app.cfg;
    var items = cfg.flows.map(function (f, i) {
      return '<span><svg width="16" height="12">' + cc.charts.marker(cc.charts.SHAPES[i], 8, 6, 4, 'dot f' + (i + 1)) +
        '</svg><i class="lg f' + (i + 1) + '"></i>' + esc(flowTitle(i)) + '</span>';
    });
    items.push('<span><i class="lg dash"></i>' + t('cc.lg.ssthresh') + '</span>');
    items.push('<span><svg width="12" height="12"><path d="M2,2 L10,10 M10,2 L2,10" class="lossm"/></svg>' + t('cc.timeout') + '</span>');
    items.push('<span><svg width="12" height="12"><path d="M6,0 L11,6 L6,12 L1,6 Z" class="lossd"/></svg>' + t('cc.dup3') + '</span>');
    var phases = cfg.flows[app.sel].algo === 'bbr' ? ['startup', 'drain', 'probertt'] : ['ss'];
    phases.forEach(function (p) { items.push('<span><i class="sw ph-' + p + '"></i>' + t('cc.ph.' + p) + '</span>'); });
    $('legend').innerHTML = items.join('');
  }

  function rangeCtl(key, label, min, max, stepv, fmt) {
    var v = app.cfg[key];
    return '<label class="qs"><span>' + label + '</span><output>' + esc(fmt ? fmt(v) : v) + '</output>' +
      '<input type="range" data-cc="' + key + '" min="' + min + '" max="' + max + '" step="' + stepv + '" value="' + v + '"></label>';
  }

  function selectCtl(key, label, opts) {
    var v = app.cfg[key];
    return '<label class="qs"><span>' + label + '</span><select data-cc="' + key + '">' + opts.map(function (o) {
      return '<option value="' + o[0] + '"' + (String(o[0]) === String(v) ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('') + '</select></label>';
  }

  function buildQuick() {
    var t = i18n.t, cfg = app.cfg, net = cfg.mode === 'network';
    var html = selectCtl('mode', t('cc.mode'), [['scripted', t('cc.mode.scripted')], ['network', t('cc.mode.network')]]);
    cfg.flows.forEach(function (f, i) {
      html += '<label class="qs flowctl"><span><i class="lg f' + (i + 1) + '"></i>' + t('cc.flow', { n: i + 1 }) + '</span>' +
        (i > 0 ? '<button class="mini-x" data-rm="' + i + '" title="' + t('cc.remove') + '">✕</button>' : '<span></span>') +
        '<select data-flow="' + i + '">' + ALGOS.map(function (a) {
          var dis = a === 'bbr' && !net;
          return '<option value="' + a + '"' + (a === f.algo ? ' selected' : '') + (dis ? ' disabled' : '') + '>' +
            cc.charts.algoName(a) + (dis ? ' (' + t('cc.needsNet') + ')' : '') + '</option>';
        }).join('') + '</select>' +
        (i > 0 ? '<span class="start">' + t('cc.start') + ' <input type="number" min="0" step="1" data-start="' + i + '" value="' + (f.start || 0) + '"></span>' : '') +
        '</label>';
    });
    if (cfg.flows.length < 3) html += '<button class="btn ghost more" id="btn-add-flow">' + t('cc.addFlow') + '</button>';
    html += rangeCtl('initSsthresh', t('cc.initSsthresh'), 2, 128, 1);
    if (net) {
      html += rangeCtl('C', t('cc.C'), 4, 120, 1);
      html += rangeCtl('B', t('cc.B'), 0, 120, 1);
      html += rangeCtl('rttMs', t('cc.rttMs'), 10, 500, 10, function (v) { return v + ' ms'; });
      html += rangeCtl('randomLoss', t('cc.randomLoss'), 0, 0.05, 0.001, function (v) { return (v * 100).toFixed(1) + ' %'; });
      html += selectCtl('lossDetect', t('cc.lossDetect'), [['auto', t('cc.ld.auto')], ['dup', t('cc.dup3')], ['timeout', t('cc.timeout')]]);
    }
    html += rangeCtl('rwnd', t('cc.rwnd'), 0, 120, 1, function (v) { return v ? v : '∞'; });
    html += rangeCtl('rounds', t('cc.roundsShown'), 10, 400, 5);
    $('quick').innerHTML = html;
  }

  function wireQuick() {
    var q = $('quick');
    q.addEventListener('input', function (e) {
      var el = e.target;
      if (el.type === 'range' && el.dataset.cc) {
        var out = el.parentNode.querySelector('output');
        var v = Number(el.value);
        out.textContent = el.dataset.cc === 'rttMs' ? v + ' ms' : el.dataset.cc === 'randomLoss' ? (v * 100).toFixed(1) + ' %' :
          el.dataset.cc === 'rwnd' && !v ? '∞' : v;
      }
    });
    q.addEventListener('change', function (e) {
      var el = e.target;
      if (el.dataset.cc) {
        var v = el.tagName === 'SELECT' ? el.value : Number(el.value);
        setCfg(el.dataset.cc, v);
      } else if (el.dataset.flow !== undefined) {
        app.cfg.flows[Number(el.dataset.flow)].algo = el.value;
        setCfg('flows', app.cfg.flows);
      } else if (el.dataset.start !== undefined) {
        app.cfg.flows[Number(el.dataset.start)].start = Math.max(0, Math.round(Number(el.value) || 0));
        setCfg('flows', app.cfg.flows);
      }
    });
    q.addEventListener('click', function (e) {
      var el = e.target;
      if (el.id === 'btn-add-flow') {
        e.preventDefault();
        var used = app.cfg.flows.map(function (f) { return f.algo; });
        var algo = ALGOS.filter(function (a) { return used.indexOf(a) < 0 && (a !== 'bbr' || app.cfg.mode === 'network'); })[0] || 'reno';
        app.cfg.flows.push({ algo: algo, start: 0 });
        setCfg('flows', app.cfg.flows);
      } else if (el.dataset.rm !== undefined) {
        e.preventDefault();
        var idx = Number(el.dataset.rm);
        app.cfg.flows.splice(idx, 1);
        app.inputs = app.inputs.filter(function (x) { return x.flow !== idx; }).map(function (x) {
          return x.flow > idx ? Object.assign({}, x, { flow: x.flow - 1 }) : x;
        });
        setCfg('flows', app.cfg.flows);
      }
    });
  }

  function selectFlow(i) {
    if (i < 0 || i >= app.cfg.flows.length) return;
    app.sel = i;
    refreshChrome();
  }

  /* ---------- hover tooltip ---------- */

  function showTip(ev) {
    if (!app.geo) return;
    var svg = $('cc-svg'), r = svg.getBoundingClientRect();
    var W = svg.viewBox.baseVal.width || r.width;
    var px = (ev.clientX - r.left) * W / r.width;
    var round = app.geo.roundAt(px);
    app.hover = round;
    app.dirty = true;
    var rec = app.model.rounds[round];
    if (!rec) return;
    var t = i18n.t;
    var lines = [t('cc.round') + ' ' + round];
    rec.flows.forEach(function (f, i) {
      if (!f) return;
      var l = (i + 1) + ' ' + cc.charts.algoName(app.cfg.flows[i].algo) + ': cwnd ' + round2(f.cwnd);
      if (f.ssthresh !== undefined) l += ', ssthresh ' + round2(f.ssthresh);
      if (f.bdp) l += ', BDP ' + round2(f.bdp);
      l += ' · ' + t('cc.ph.' + f.phase);
      if (f.loss) l += ' · ' + (f.loss === 'dup' ? t('cc.dup3') : t('cc.timeout'));
      lines.push(l);
    });
    if (app.cfg.mode === 'network') lines.push(t('cc.queue') + ' ' + round2(rec.q) + ' · RTT ' + Math.round(rec.rtt * 1000) + ' ms');
    var tip = $('tip');
    tip.textContent = lines.join('\n');
    tip.hidden = false;
    var left = ev.clientX - r.left + 14;
    tip.style.left = Math.min(r.width - 280, left) + 'px';
    tip.style.top = Math.max(0, ev.clientY - r.top - 20) + 'px';
  }

  function round2(v) { return Math.round(v * 10) / 10; }

  /* ---------- URL ---------- */

  function writeHash() {
    var unchanged = app.scenario && JSON.stringify(Object.assign({}, cc.defaultConfig, app.scenario.cfg)) === JSON.stringify(app.cfg) &&
      JSON.stringify(app.scenario.inputs) === JSON.stringify(app.inputs);
    var h = unchanged ? '#sc=' + app.scenario.id : '#c=' + encodeURIComponent(JSON.stringify({ cfg: diffCfg(), inputs: app.inputs }));
    if (location.hash !== h) { try { history.replaceState(null, '', h); } catch (e) { /* file:// */ } }
  }

  function diffCfg() {
    var d = {};
    Object.keys(app.cfg).forEach(function (k) {
      if (JSON.stringify(app.cfg[k]) !== JSON.stringify(cc.defaultConfig[k])) d[k] = app.cfg[k];
    });
    return d;
  }

  function readHash() {
    var h = location.hash.replace(/^#/, '');
    if (h.indexOf('sc=') === 0 && cc.scenarioById(h.slice(3))) { loadScenario(h.slice(3)); return true; }
    if (h.indexOf('c=') === 0) {
      try {
        var o = JSON.parse(decodeURIComponent(h.slice(2)));
        app.scenario = null;
        app.cfg = Object.assign({}, cc.defaultConfig, o.cfg);
        app.inputs = o.inputs || [];
        recompute(1);
        refreshChrome();
        return true;
      } catch (e) { return false; }
    }
    return false;
  }

  /* ---------- wiring ---------- */

  function setSpeed(v) {
    app.speed = Math.pow(2, v);
    $('speed').value = v;
    store.set('ccspeed', v);
    $('speed-out').textContent = (app.speed < 1 ? app.speed.toFixed(2) : app.speed.toFixed(app.speed < 10 ? 1 : 0)).replace(/\.0+$/, '') + ' ' + i18n.t('cc.perSec');
  }

  function setTab(tab) {
    if (['fsm', 'log', 'stats'].indexOf(tab) < 0) tab = 'fsm';
    app.tab = tab;
    store.set('cctab', tab);
    document.querySelectorAll('#tabs button[data-tab]').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    ['fsm', 'log', 'stats'].forEach(function (x) { $('tab-' + x).hidden = x !== tab; });
    app.fsmKey = null;
    logState.model = null;
    app.dirty = true;
  }

  function buildScenarioSelect() {
    $('scenario').innerHTML = '<option value="">' + i18n.t('ui.scenario.none') + '</option>' + cc.scenarios.map(function (s) {
      return '<option value="' + s.id + '">' + esc(s.title[i18n.lang] || s.title.en) + '</option>';
    }).join('');
  }

  function setQuick(on) {
    $('quick').hidden = !on;
    $('btn-quick').classList.toggle('on', on);
    store.set('quick', on ? '1' : '0');
  }

  function togglePlay() {
    if (!app.playing && rounds() >= app.cfg.rounds) app.extended = true;
    app.playing = !app.playing;
    app.dirty = true;
  }

  function wire() {
    $('btn-play').addEventListener('click', togglePlay);
    $('btn-step').addEventListener('click', function () { app.playing = false; stepRound(); });
    $('btn-back').addEventListener('click', back);
    $('btn-reset').addEventListener('click', reset);
    $('btn-dup').addEventListener('click', function () { inject('dup'); });
    $('btn-timeout').addEventListener('click', function () { inject('timeout'); });
    $('btn-quick').addEventListener('click', function () { setQuick($('quick').hidden); });
    $('speed').addEventListener('input', function (e) { setSpeed(Number(e.target.value)); });
    $('scenario').addEventListener('change', function (e) {
      if (e.target.value) loadScenario(e.target.value);
      else { app.scenario = null; app.inputs = []; recompute(1); refreshChrome(); }
    });
    document.querySelectorAll('#tabs button[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.tab); });
    });
    document.addEventListener('click', function (e) {
      var c = e.target.closest && e.target.closest('[data-sel]');
      if (c) selectFlow(Number(c.dataset.sel));
    });
    $('log').addEventListener('click', function (e) {
      var li = e.target.closest('li');
      if (li) { app.playing = false; recompute(Number(li.dataset.round) + 1); }
    });
    var svg = $('cc-svg');
    svg.addEventListener('mousemove', showTip);
    svg.addEventListener('mouseleave', function () { $('tip').hidden = true; app.hover = null; app.dirty = true; });
    svg.addEventListener('click', function () {
      if (app.hover === null) return;
      app.playing = false;
      recompute(app.hover + 1);
    });
    wireQuick();
    window.addEventListener('resize', function () { app.dirty = true; });
    document.addEventListener('keydown', function (e) {
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || e.ctrlKey || e.metaKey || e.altKey) return;
      var k = e.key;
      if (k === ' ') { e.preventDefault(); togglePlay(); }
      else if (k === 'ArrowRight') { e.preventDefault(); app.playing = false; stepRound(); }
      else if (k === 'ArrowLeft') { e.preventDefault(); back(); }
      else if (k === 'd' || k === 'D') inject('dup');
      else if (k === 't' || k === 'T') inject('timeout');
      else if (k === 'r' || k === 'R') reset();
      else if (k >= '1' && k <= '3') selectFlow(Number(k) - 1);
      else if (k === '+' || k === '=') setSpeed(Math.min(4.4, Number($('speed').value) + 0.5));
      else if (k === '-') setSpeed(Math.max(-2, Number($('speed').value) - 0.5));
      else if (k === 'f' || k === 'F') {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
      }
    });
  }

  function boot() {
    RDT.chrome.init({
      onLang: function () { buildScenarioSelect(); setSpeed(Number($('speed').value)); refreshChrome(); },
      onChange: function () { app.dirty = true; app.fsmKey = null; },
      beforeShare: writeHash
    });
    var sp = Number(store.get('ccspeed'));
    setSpeed(store.get('ccspeed') !== null && !isNaN(sp) ? sp : 1);
    setQuick(store.get('quick') !== '0');
    buildScenarioSelect();
    wire();
    if (!readHash()) loadScenario('slide');
    setTab(store.get('cctab') || 'fsm');
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(globalThis.RDT = globalThis.RDT || {});
