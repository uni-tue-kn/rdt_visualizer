/*
 * Controller: owns config + recorded inputs + the running simulator, drives the
 * animation loop and wires the UI. Step back / jump use deterministic replay.
 */
(function (RDT) {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var i18n = RDT.i18n;

  var store = RDT.chrome.store;

  var PROTO_GROUPS = [
    ['grp.rdt', ['rdt10', 'rdt20', 'rdt21', 'rdt22', 'rdt30']],
    ['grp.pipelined', ['gbn', 'sr']]
    // TCP is disabled for now:
    // ['grp.tcp', ['tcpconn']]
  ];

  // timing used whenever a protocol is chosen without a scenario
  var BASE = { delay: 1000, dtrans: 250, dtransAck: 0, jitter: 0, lossData: 0, lossAck: 0,
    corruptData: 0, corruptAck: 0, seed: 1, app: 'saturated', rate: 30, limit: 0, rules: [] };

  var app = {
    cfg: null,
    inputs: [],
    sim: null,
    scenario: null,
    mode: 'paused',
    speed: 1,
    view: 'seq',
    tab: 'fsm',
    st: { follow: true, zoom: 0.09, tTop: 0, snapshots: false, presenter: false },
    dirty: true,
    lastFrame: 0,
    lastPanel: 0,
    fsmKey: null,
    stepFrom: 0
  };
  RDT.app = app;

  /* ---------- configuration ---------- */

  function protocolConfig(id) {
    return Object.assign({}, RDT.defaultConfig, BASE, RDT.protocols[id].defaults || {}, { protocol: id });
  }

  function loadProtocol(id) {
    app.scenario = null;
    app.cfg = protocolConfig(id);
    reset();
  }

  function loadScenario(id) {
    var sc = RDT.scenarioById(id);
    if (!sc) return;
    app.scenario = sc;
    app.cfg = Object.assign(protocolConfig(sc.protocol), sc.cfg);
    reset();
  }

  /** Restart from t=0, keeping the current settings (including live changes). */
  function reset() {
    foldLive();
    app.sim = new RDT.Simulator(app.cfg);
    app.inputs = [];
    app.mode = 'paused';
    app.st.tTop = 0;
    app.st.follow = true;
    app.st.winSnap = true;
    $('opt-follow').checked = true;
    app.fsmKey = null;
    refreshChrome();
  }

  /** Settings changed while running live in sim.cfg; keep them for the next run. */
  function foldLive() {
    if (!app.sim) return;
    RDT.settings.liveKeys().forEach(function (k) { app.cfg[k] = app.sim.cfg[k]; });
  }

  function setSetting(key, value, live) {
    if (live) {
      userInput({ type: 'cfg', key: key, value: value });
      app.cfg[key] = value;
      if (key === 'app') refreshChrome();
      else renderSettings();   // keep quick bar and settings tab in sync
      return;
    }
    // structural change: restart with the new value
    foldLive();
    app.sim = null;
    app.cfg[key] = value;
    reset();
  }
  app.setSetting = setSetting;

  function renderSettings() {
    RDT.settings.render($('tab-settings'), app);
    RDT.settings.renderQuick($('quick'), app);
  }

  function setQuick(on) {
    $('quick').hidden = !on;
    $('btn-quick').classList.toggle('on', on);
    $('btn-quick').setAttribute('aria-pressed', on ? 'true' : 'false');
    store.set('quick', on ? '1' : '0');
  }

  app.openSettings = function () {
    setTab('settings');
    var side = document.querySelector('.side');
    if (side.getBoundingClientRect().top > window.innerHeight * 0.6) side.scrollIntoView({ behavior: 'smooth' });
  };

  /* ---------- inputs & replay ---------- */

  function userInput(inp) {
    var sim = app.sim;
    inp.t = sim.now;
    inp.after = sim.processed;
    app.inputs.push(inp);
    sim.applyInput(inp);
    app.dirty = true;
  }

  /** Rebuild the state right after event number c (inputs taken later are dropped). */
  function replayTo(c, keepInputsAtC) {
    app.inputs = app.inputs.filter(function (x) { return x.after < c || (keepInputsAtC && x.after === c); });
    app.sim = RDT.Simulator.replay(app.cfg, app.inputs, { count: c });
    app.mode = 'paused';
    app.st.follow = true;
    app.dirty = true;
    app.fsmKey = null;
  }

  function back() {
    var sim = app.sim;
    var pendingActions = app.inputs.some(function (x) { return x.after === sim.processed; });
    if (pendingActions) { replayTo(sim.processed, false); return; }   // undo clicks since the last event
    // back to the state right after the previous event that did something visible
    var last = sim.eventVisible[sim.processed - 1] ? sim.processed : sim.prevVisible(sim.processed);
    if (sim.processed > 0) replayTo(sim.prevVisible(last), false);
  }

  function step() {
    var t = app.sim.peekTime();
    if (t === Infinity) return;
    app.mode = 'stepping';
    app.stepFrom = app.sim.now;
  }

  function togglePlay() {
    if (app.mode === 'playing') {
      app.mode = 'paused';
    } else {
      app.mode = 'playing';
      app.st.follow = true;
      $('opt-follow').checked = true;
    }
    app.dirty = true;
  }

  function sendOne() {
    userInput({ type: 'send' });
  }

  function clickPacket(id, corrupt) {
    var p = app.sim.packets[id];
    if (!p) return;
    userInput({ type: 'fate', pkt: id, fate: corrupt ? 'corrupt' : 'lose' });
  }

  /* ---------- animation loop ---------- */

  function frame(ts) {
    var dt = app.lastFrame ? Math.min(100, ts - app.lastFrame) : 16;
    app.lastFrame = ts;
    var sim = app.sim;
    if (app.mode === 'playing') {
      sim.advanceTo(sim.now + dt * app.speed);
      if (!sim.hasPending() && sim.cfg.app !== 'manual') app.mode = 'paused';
      app.dirty = true;
    } else if (app.mode === 'stepping') {
      var te = sim.peekTime();
      if (te === Infinity) {
        app.mode = 'paused';
      } else {
        var rate = Math.max(app.speed, (te - app.stepFrom) / 450);
        var nt = sim.now + dt * rate;
        if (nt >= te) {
          sim.now = te;
          sim.processNext();
          // silent internal events (e.g. a refused retry of the application) are not a step
          if (sim.eventVisible[sim.processed - 1] || !sim.hasPending()) app.mode = 'paused';
          else app.stepFrom = sim.now;
        } else {
          sim.now = nt;
        }
      }
      app.dirty = true;
    }
    if (app.dirty || app.view === 'win') {
      renderStage(dt);
      if (ts - app.lastPanel > 120 || app.mode === 'paused') {
        renderPanels();
        app.lastPanel = ts;
      }
      updateTransport();
      app.dirty = false;
    }
    requestAnimationFrame(frame);
  }

  function renderStage(dt) {
    app.st.presenter = document.body.classList.contains('presenter');
    if (app.view === 'seq') RDT.views.sequence.render($('seq-svg'), app.sim, app.st);
    else RDT.views.windows.render($('win-svg'), app.sim, app.st, dt);
  }

  function renderPanels() {
    var sim = app.sim;
    if (app.tab === 'fsm') {
      var key = [sim.proto.id, i18n.lang, sim.fsm.S.t, sim.fsm.S.recent.join(), sim.fsm.R.t, sim.fsm.R.recent.join(),
        sim.sender.state, sim.receiver.state, JSON.stringify(sim.sender.view().vars), JSON.stringify(sim.receiver.view().vars)].join('|');
      if (key !== app.fsmKey) {
        RDT.views.fsm.render($('tab-fsm'), sim);
        app.fsmKey = key;
      }
    } else if (app.tab === 'log') {
      RDT.views.log.render($('log'), sim);
    } else if (app.tab === 'stats') {
      RDT.views.stats.render($('tab-stats'), sim);
    }
    // status banner
    var msgs = [];
    var warn = false;
    if (sim.stuck()) { msgs.push(i18n.t('ui.stuck')); warn = true; }
    if (sim.stats.failures) msgs.push('⚠ ' + i18n.t('ui.failures', { n: sim.stats.failures }));
    var b = $('status-banner');
    b.hidden = !msgs.length;
    b.classList.toggle('warn', warn && !sim.stats.failures);
    b.textContent = msgs.join('  ·  ');
  }

  function updateTransport() {
    var playing = app.mode === 'playing';
    $('btn-play').classList.toggle('playing', playing);
    $('play-label').textContent = i18n.t(playing ? 'ui.pause' : 'ui.play');
    $('btn-back').disabled = app.sim.processed === 0 && !app.inputs.length;
    $('btn-step').disabled = !app.sim.hasPending();
    var acts = app.sim.proto.actions;
    if (acts) {
      document.querySelectorAll('#actions [data-act]').forEach(function (b) {
        b.disabled = !canAct(acts[Number(b.dataset.act)]);
      });
    }
    $('clock').textContent = (app.sim.now / 1000).toFixed(2) + ' s';
  }

  /* ---------- chrome (selects, banners, legend, i18n) ---------- */

  function buildSelects() {
    var ps = $('protocol');
    ps.innerHTML = PROTO_GROUPS.map(function (g) {
      return '<optgroup label="' + i18n.t(g[0]) + '">' + g[1].map(function (id) {
        return '<option value="' + id + '">' + i18n.t('proto.' + id) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
    var ss = $('scenario');
    var html = '<option value="">' + i18n.t('ui.scenario.none') + '</option>';
    PROTO_GROUPS.forEach(function (g) {
      g[1].forEach(function (id) {
        var list = RDT.scenarios.filter(function (s) { return s.protocol === id; });
        if (!list.length) return;
        html += '<optgroup label="' + i18n.t('proto.' + id) + '">' + list.map(function (s) {
          return '<option value="' + s.id + '">' + RDT.svg.esc(s.title[i18n.lang] || s.title.en) + '</option>';
        }).join('') + '</optgroup>';
      });
    });
    ss.innerHTML = html;
  }

  function refreshChrome() {
    $('protocol').value = app.cfg.protocol;
    $('scenario').value = app.scenario ? app.scenario.id : '';
    var sb = $('scenario-banner');
    if (app.scenario) {
      var sc = app.scenario;
      sb.hidden = false;
      sb.innerHTML = '<b>' + RDT.svg.esc(sc.title[i18n.lang] || sc.title.en) + '</b><span class="slide">' +
        i18n.t('ui.slides') + ' ' + sc.slide + '</span><br>' + RDT.svg.esc(sc.desc[i18n.lang] || sc.desc.en);
    } else {
      var p = app.sim.proto;
      sb.hidden = false;
      sb.innerHTML = '<b>' + i18n.t('proto.' + p.id) + '</b><span class="slide">' + i18n.t('ui.slides') + ' ' + p.slides + '</span>';
    }
    $('btn-send').classList.toggle('ghost', app.sim.cfg.app !== 'manual');
    buildActions();
    var noWin = !!app.sim.proto.noWindowView;
    document.querySelector('#view-switch [data-view=win]').hidden = noWin;
    if (noWin && app.view === 'win') setView('seq', true);
    renderSettings();
    RDT.views.stats.rebuild($('tab-stats'));
    buildLegend();
    app.fsmKey = null;
    app.dirty = true;
    writeHash();
  }

  /** Socket-call buttons (listen(), connect(), close() …) for protocols that define them. */
  function buildActions() {
    var acts = app.sim.proto.actions;
    $('btn-send').hidden = !!acts;
    $('actions').innerHTML = !acts ? '' : acts.map(function (a, i) {
      var who = i18n.t(a.side === 'S' ? 'ui.client' : 'ui.server');
      return '<button class="btn act ' + (a.side === 'S' ? 'c' : 's') + '" data-act="' + i + '">' +
        '<small>' + who + '</small>' + a.label + '</button>';
    }).join('');
  }

  function canAct(a) {
    var eng = a.side === 'S' ? app.sim.sender : app.sim.receiver;
    return eng.can ? eng.can(a.name) : true;
  }

  function buildLegend() {
    var t = i18n.t;
    var items;
    if (app.view === 'seq') {
      var lanes = RDT.protocols[app.cfg.protocol].lanes;
      items = lanes ? [['var(--c-data)', 'leg.c2s', 'line'], ['var(--c-ack)', 'leg.s2c', 'line']] :
        [['var(--c-data)', 'leg.data', 'line'], ['var(--c-ack)', 'leg.ack', 'line']];
      if (app.cfg.protocol === 'rdt20' || app.cfg.protocol === 'rdt21') items.push(['var(--c-nak)', 'leg.nak', 'line']);
      items.push(['var(--c-timer)', 'leg.timer', 'line']);
      items = items.map(function (x) { return '<span><i class="line" style="background:' + x[0] + '"></i>' + t(x[1]) + '</span>'; });
      items.push('<span>✕ ' + t('leg.lost') + '</span>', '<span style="color:var(--c-corrupt)">⚡</span><span>' + t('leg.corrupt') + '</span>');
      // the coloured window strips need their key too
      if (RDT.protocols[app.cfg.protocol].windowed) items = items.concat(windowItems());
    } else {
      items = windowItems();
    }
    $('legend').innerHTML = items.join('');
  }

  function windowItems() {
    var t = i18n.t;
    var stroke = { sent: 'sent-stroke', unusable: 'unusable-stroke', delivered: 'delivered-stroke' };
    return ['acked', 'sent', 'usable', 'unusable', 'delivered', 'buffered', 'expected', 'acceptable'].map(function (k) {
      return '<span><i style="background:var(--w-' + k + ');border-color:var(--w-' + (stroke[k] || k) + ')"></i>' + t('leg.' + k) + '</span>';
    });
  }

  function applyI18n() {
    RDT.chrome.applyStatic();
    buildSelects();
    refreshChrome();
  }

  function setView(v, temporary) {
    app.view = v;
    if (!temporary) store.set('view', v);
    $('view-seq').hidden = v !== 'seq';
    $('view-win').hidden = v !== 'win';
    document.querySelectorAll('#view-switch button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === v); });
    app.st.winSnap = true;
    buildLegend();
    app.dirty = true;
  }

  var TABS = ['fsm', 'log', 'stats', 'settings'];

  function setTab(tab) {
    if (TABS.indexOf(tab) < 0) tab = 'fsm';
    app.tab = tab;
    store.set('tab', tab);
    document.querySelectorAll('#tabs button[data-tab]').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    TABS.forEach(function (x) { $('tab-' + x).hidden = x !== tab; });
    app.fsmKey = null;
    if (tab === 'log') RDT.views.log.render($('log'), app.sim, true);
    app.dirty = true;
  }

  // log2 of the speed factor; 0.25x gives ~5 s per hop with the default 1 s delay
  // (the original TKN animation also used a 5 s end-to-end delay)
  var DEFAULT_SPEED = -2;

  function setSpeed(v) {
    app.speed = Math.pow(2, v);
    store.set('speed', v);
    $('speed').value = v;
    var sp = app.speed;
    $('speed-out').textContent = (sp < 1 ? sp.toFixed(2) : sp.toFixed(sp < 10 ? 1 : 0)).replace(/\.0+$/, '') + '×';
  }

  /* ---------- shareable URL ---------- */

  var HASH_KEYS = ['N', 'k', 'delay', 'dtrans', 'timeout', 'jitter', 'lossData', 'lossAck', 'corruptData', 'corruptAck',
    'seed', 'app', 'rate', 'limit'];

  function writeHash() {
    var ref = app.scenario ? Object.assign(protocolConfig(app.scenario.protocol), app.scenario.cfg) : protocolConfig(app.cfg.protocol);
    var parts = [app.scenario ? 'sc=' + app.scenario.id : 'p=' + app.cfg.protocol];
    HASH_KEYS.forEach(function (k) {
      if (String(app.cfg[k]) !== String(ref[k])) parts.push(k + '=' + encodeURIComponent(app.cfg[k]));
    });
    var h = '#' + parts.join('&');
    if (location.hash !== h) {
      try { history.replaceState(null, '', h); } catch (e) { /* file:// in some browsers */ }
    }
  }

  function readHash() {
    var h = location.hash.replace(/^#/, '');
    if (!h) return false;
    var q = {};
    h.split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) q[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
    });
    if (q.sc && RDT.scenarioById(q.sc)) {
      var sc = RDT.scenarioById(q.sc);
      app.scenario = sc;
      app.cfg = Object.assign(protocolConfig(sc.protocol), sc.cfg);
    } else if (q.p && RDT.protocols[q.p]) {
      app.scenario = null;
      app.cfg = protocolConfig(q.p);
    } else {
      return false;
    }
    HASH_KEYS.forEach(function (k) {
      if (q[k] === undefined) return;
      var v = q[k];
      app.cfg[k] = v === 'true' ? true : v === 'false' ? false : isNaN(Number(v)) ? v : Number(v);
    });
    return true;
  }

  /* ---------- events ---------- */

  function wire() {
    $('protocol').addEventListener('change', function (e) { app.sim = null; loadProtocol(e.target.value); });
    $('scenario').addEventListener('change', function (e) {
      app.sim = null;
      if (e.target.value) loadScenario(e.target.value);
      else loadProtocol(app.cfg.protocol);
    });
    $('btn-play').addEventListener('click', togglePlay);
    $('btn-step').addEventListener('click', step);
    $('btn-back').addEventListener('click', back);
    $('btn-reset').addEventListener('click', function () { reset(); });
    $('btn-send').addEventListener('click', sendOne);
    $('actions').addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b || b.disabled) return;
      var a = app.sim.proto.actions[Number(b.dataset.act)];
      if (a.input === 'send') sendOne();
      else userInput({ type: 'action', side: a.side, name: a.name });
    });
    $('speed').addEventListener('input', function (e) { setSpeed(Number(e.target.value)); });
    document.querySelectorAll('#view-switch button').forEach(function (b) {
      b.addEventListener('click', function () { setView(b.dataset.view); });
    });
    document.querySelectorAll('#tabs button[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.tab); });
    });
    $('btn-quick').addEventListener('click', function () { setQuick($('quick').hidden); });
    $('opt-follow').addEventListener('change', function (e) { app.st.follow = e.target.checked; app.dirty = true; });
    $('opt-snap').addEventListener('change', function (e) { app.st.snapshots = e.target.checked; app.dirty = true; });
    $('opt-zoom').addEventListener('input', function (e) { app.st.zoom = Number(e.target.value); app.dirty = true; });

    // packets: click = lose, shift+click / right-click = bit error
    ['seq-svg', 'win-svg'].forEach(function (id) {
      var svg = $(id);
      svg.addEventListener('mousedown', function (e) {
        var g = e.target.closest && e.target.closest('.head');
        if (!g) return;
        e.preventDefault();
        clickPacket(Number(g.dataset.pkt), e.shiftKey || e.button === 2);
      });
      svg.addEventListener('contextmenu', function (e) {
        if (e.target.closest && e.target.closest('.head')) e.preventDefault();
      });
    });

    // scroll through time in the sequence diagram
    $('seq-svg').addEventListener('wheel', function (e) {
      e.preventDefault();
      app.st.follow = false;
      $('opt-follow').checked = false;
      app.st.tTop = Math.max(0, app.st.tTop + e.deltaY / app.st.zoom * 0.6);
      app.dirty = true;
    }, { passive: false });
    $('seq-svg').addEventListener('dblclick', function () {
      app.st.follow = true;
      $('opt-follow').checked = true;
      app.dirty = true;
    });

    $('log').addEventListener('click', function (e) {
      var li = e.target.closest('li');
      if (!li) return;
      replayTo(Number(li.dataset.idx), true);
      app.st.follow = true;
      RDT.views.log.render($('log'), app.sim, true);
    });

    window.addEventListener('resize', function () { app.dirty = true; });

    document.addEventListener('keydown', function (e) {
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' || e.ctrlKey || e.metaKey || e.altKey) return;
      var k = e.key;
      if (k === ' ') { e.preventDefault(); togglePlay(); }
      else if (k === 'ArrowRight') { e.preventDefault(); step(); }
      else if (k === 'ArrowLeft') { e.preventDefault(); back(); }
      else if (k === 's' || k === 'S') sendOne();
      else if (k === 'r' || k === 'R') reset();
      else if (k === '1') setView('seq');
      else if (k === '2') setView('win');
      else if (k === '+' || k === '=') setSpeed(Math.min(2, Number($('speed').value) + 0.5));
      else if (k === '-') setSpeed(Math.max(-4, Number($('speed').value) - 0.5));
      else if (k === 'f' || k === 'F') {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
      }
    });
  }

  /* ---------- boot ---------- */

  function boot() {
    RDT.chrome.init({
      onLang: function () { applyI18n(); },
      onChange: function () { app.dirty = true; },
      beforeShare: function () { writeHash(); }
    });
    setQuick(store.get('quick') !== '0');
    var sp = Number(store.get('speed'));
    setSpeed(store.get('speed') !== null && !isNaN(sp) ? sp : DEFAULT_SPEED);
    if (!readHash()) {
      // start where the lecture starts: rdt1.0 over a reliable channel
      app.cfg = protocolConfig('rdt10');
      app.scenario = null;
    }
    app.sim = new RDT.Simulator(app.cfg);
    wire();
    buildSelects();
    applyI18n();
    setView(store.get('view') === 'win' ? 'win' : 'seq');
    setTab(store.get('tab') || 'fsm');
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(globalThis.RDT = globalThis.RDT || {});
