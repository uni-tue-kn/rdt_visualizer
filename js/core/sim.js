/*
 * Deterministic discrete-event simulator.
 *
 * Time is virtual (milliseconds). Everything random comes from a seeded RNG and
 * every user interaction is recorded as an "input" tagged with the number of
 * events processed before it, so any state can be reproduced by replaying
 * config + inputs. That is what makes "step back" and "jump to log entry" work.
 */
(function (RDT) {
  'use strict';

  RDT.defaultConfig = {
    protocol: 'gbn',
    N: 4,              // window size
    k: 0,              // sequence number bits (0 = unbounded)
    delay: 1000,       // one-way propagation delay
    dtrans: 200,       // transmission time of a data packet (L/R)
    dtransAck: 0,      // transmission time of an ACK
    jitter: 0,         // extra random delay in [0, jitter)
    timeout: 3000,     // retransmission timeout
    lossData: 0, lossAck: 0, corruptData: 0, corruptAck: 0,
    seed: 1,
    app: 'saturated',  // 'saturated' | 'auto' | 'manual'
    rate: 30,          // packets per minute in 'auto' mode
    limit: 0,          // max. number of data units the application hands down (0 = unlimited)
    rules: []          // scripted fates (see channel.js)
  };

  /* mulberry32: small, fast, good enough and reproducible everywhere. */
  function makeRng(seed) {
    var a = seed >>> 0 || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var PRIO = { arrive: 0, loss: 0, timeout: 1, app: 2, action: 2 };

  function Simulator(cfg) {
    this.cfg = Object.assign({}, RDT.defaultConfig, cfg);
    this.proto = RDT.protocols[this.cfg.protocol];
    if (!this.proto) throw new Error('unknown protocol ' + this.cfg.protocol);
    this.S = new RDT.SeqSpace(this.proto.fixedK !== undefined ? this.proto.fixedK : this.cfg.k);
    this.now = 0;
    this.queue = [];
    this.evSeq = 0;
    this.rng = makeRng(this.cfg.seed);
    this.ruleCounts = [];
    this.processed = 0;
    this.eventTimes = [];
    this.eventVisible = [];   // did event i log anything? (silent app retries do not)
    this.packets = [];
    this.log = [];
    this.timers = {};
    this.timerSpans = [];
    this.linkFree = { S: 0, R: 0 };
    this.lastArrive = { S: -1, R: -1 };
    this.nextPayload = 0;
    this.expectedPayload = 0;
    this.appBlocked = false;
    this.appPending = false;
    this.deferred = [];
    // last fired transition per side; `recent` holds all transitions fired at time t
    this.fsm = { S: { trans: null, t: -1, recent: [] }, R: { trans: null, t: -1, recent: [] } };
    this.stats = {
      dataSent: 0, retx: 0, acksSent: 0, delivered: 0, lost: 0, corrupted: 0,
      failures: 0, refused: 0, busy: 0
    };
    this.sender = this.proto.createSender(this.ctx('S'));
    this.receiver = this.proto.createReceiver(this.ctx('R'));
    if (this.cfg.app !== 'manual') this.schedule(0, 'app', {});
    // scripted application calls, e.g. listen() / connect() / close() for TCP connections
    (this.cfg.actions || []).forEach(function (a) { this.schedule(a.t, 'action', a); }, this);
  }

  var P = Simulator.prototype;

  /* ---------- event queue ---------- */

  P.schedule = function (t, type, data) {
    var ev = { t: t, type: type, data: data, prio: PRIO[type], seq: this.evSeq++, cancelled: false };
    var q = this.queue;
    var lo = 0, hi = q.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (before(q[mid], ev)) lo = mid + 1; else hi = mid;
    }
    q.splice(lo, 0, ev);
    return ev;
  };

  function before(a, b) {
    if (a.t !== b.t) return a.t < b.t;
    if (a.prio !== b.prio) return a.prio < b.prio;
    return a.seq < b.seq;
  }

  P.purge = function () {
    while (this.queue.length && this.queue[0].cancelled) this.queue.shift();
  };

  /** Time of the next pending event, or Infinity. */
  P.peekTime = function () {
    this.purge();
    return this.queue.length ? this.queue[0].t : Infinity;
  };

  P.hasPending = function () {
    return this.peekTime() !== Infinity;
  };

  /** Processes exactly one event (if any). Returns false when idle. */
  P.processNext = function () {
    this.purge();
    var ev = this.queue.shift();
    if (!ev) return false;
    this.now = Math.max(this.now, ev.t);
    this.processed++;
    this.eventTimes.push(ev.t);
    var logLen = this.log.length;
    this.dispatch(ev);
    this.flushDeferred();
    this.eventVisible.push(this.log.length > logLen);
    return true;
  };

  /** Number of processed events up to and including the last visible one before `count`. */
  P.prevVisible = function (count) {
    for (var c = count - 1; c > 0; c--) if (this.eventVisible[c - 1]) return c;
    return 0;
  };

  /** Processes all events up to time t and sets the clock to t. */
  P.advanceTo = function (t) {
    while (this.peekTime() <= t) this.processNext();
    this.now = Math.max(this.now, t);
  };

  /* ---------- dispatch ---------- */

  P.dispatch = function (ev) {
    var d = ev.data;
    switch (ev.type) {
      case 'action':
        this.action(d.side, d.name);
        break;
      case 'app':
        this.appPending = false;
        this.appEvent();
        break;
      case 'arrive':
        d.pkt.arrived = true;
        if (d.pkt.from === 'S') {
          this.receiver.onPacket(this.wireView(d.pkt));
        } else {
          this.sender.onPacket(this.wireView(d.pkt));
          this.retryApp();
        }
        break;
      case 'loss':
        this.stats.lost++;
        this.addLog('C', [['lost', { pkt: d.pkt.label }]], 'warn');
        break;
      case 'timeout':
        var tm = this.timers[d.side + ':' + d.key];
        if (tm) {
          tm.span.tStop = this.now;
          tm.span.fired = true;
          delete this.timers[d.side + ':' + d.key];
        }
        (d.side === 'S' ? this.sender : this.receiver).onTimeout(d.key);
        if (d.side === 'S') this.retryApp();
        break;
    }
  };

  /** What the protocol engine sees of a packet: header fields + corrupt flag. */
  P.wireView = function (pkt) {
    return {
      kind: pkt.kind, seq: pkt.seq, ack: pkt.ack, len: pkt.len, flags: pkt.flags || {},
      payload: pkt.payload, corrupt: pkt.fate === 'corrupt', id: pkt.id
    };
  };

  /* ---------- application layer ---------- */

  P.appEvent = function () {
    var cfg = this.cfg;
    if (cfg.app === 'manual') return;
    if (cfg.limit && this.nextPayload >= cfg.limit) return;
    var ok = this.appSend(cfg.app === 'auto');
    if (cfg.app === 'auto') {
      this.scheduleApp(this.now + 60000 / Math.max(1, cfg.rate));
    } else if (ok) {
      // saturated: hand down the next data unit as soon as the link is free
      this.scheduleApp(Math.max(this.now + 1, this.linkFree.S));
    } else {
      this.appBlocked = true;
    }
  };

  P.scheduleApp = function (t) {
    if (this.appPending) return;
    if (this.cfg.limit && this.nextPayload >= this.cfg.limit) return;
    this.appPending = true;
    this.schedule(t, 'app', {});
  };

  /** Saturated source retries after every sender-side event. */
  P.retryApp = function () {
    if (this.cfg.app === 'saturated' && this.appBlocked) {
      this.appBlocked = false;
      this.scheduleApp(Math.max(this.now, this.linkFree.S));
    }
  };

  /** rdt_send() from the layer above. Returns true if accepted. */
  P.appSend = function (logRefusal) {
    var payload = { id: this.nextPayload };
    var prevFsm = this.fsm.S;
    var ok = this.sender.rdtSend(payload);
    // a saturated source silently retrying is not an FSM event worth highlighting
    if (!ok && logRefusal === false) this.fsm.S = prevFsm;
    if (ok) {
      this.nextPayload++;
    } else {
      this.stats.refused++;
      if (logRefusal !== false) this.addLog('S', [['refuse', {}]], 'muted');
    }
    return ok;
  };

  /** An application call on one side (socket API), e.g. connect() or close(). */
  P.action = function (side, name) {
    if (name === 'send') { this.appSend(true); return; }
    var eng = side === 'S' ? this.sender : this.receiver;
    if (eng.action && (!eng.can || eng.can(name))) eng.action(name);
  };

  /* ---------- user inputs ---------- */

  /** Applies a recorded input. inp = {t, after, type, ...} */
  P.applyInput = function (inp) {
    this.now = Math.max(this.now, inp.t);
    switch (inp.type) {
      case 'send':
        if (!this.cfg.limit || this.nextPayload < this.cfg.limit) this.appSend(true);
        break;
      case 'fate':
        this.forceFate(inp.pkt, inp.fate);
        break;
      case 'action':
        this.action(inp.side, inp.name);
        break;
      case 'cfg':
        this.cfg[inp.key] = inp.value;
        if (inp.key === 'app' || inp.key === 'rate') {
          this.appBlocked = false;
          if (inp.value !== 'manual') this.scheduleApp(this.now);
        }
        break;
    }
  };

  /** Loses or corrupts a packet that is currently in flight. */
  P.forceFate = function (id, fate) {
    var pkt = this.packets[id];
    if (!pkt || pkt.arrived) return false;
    if (pkt.fate === 'lost' && this.now >= pkt.tFate) return false;
    if (this.now < pkt.tStart || this.now >= pkt.tArrive) return false;
    var frac = (this.now - pkt.tStart) / (pkt.tArrive - pkt.tStart);
    if (fate === 'lose') {
      if (pkt.fate === 'lost') {
        // randomly lost later anyway: move the loss to the clicked position
        pkt.lossEv.cancelled = true;
        this.stats.lost--;
      } else {
        if (pkt.fate === 'corrupt') this.stats.corrupted--;
        pkt.arrivalEv.cancelled = true;
      }
      pkt.fate = 'lost';
      pkt.frac = frac;
      pkt.tFate = this.now;
      pkt.userFate = true;
      this.stats.lost++;
      this.addLog('C', [['lostUser', { pkt: pkt.label }]], 'warn');
    } else if (pkt.fate === 'ok') {
      pkt.fate = 'corrupt';
      pkt.frac = frac;
      pkt.tFate = this.now;
      pkt.userFate = true;
      this.stats.corrupted++;
      this.addLog('C', [['corruptUser', { pkt: pkt.label }]], 'warn');
    }
    return true;
  };

  /* ---------- context handed to protocol engines ---------- */

  P.ctx = function (side) {
    var sim = this;
    return {
      side: side,
      cfg: sim.cfg,
      S: sim.S,
      now: function () { return sim.now; },
      send: function (pkt) { return sim.transmit(side, pkt); },
      startTimer: function (key, dur, label) { sim.startTimer(side, key, dur, label); },
      stopTimer: function (key) { sim.stopTimer(side, key); },
      timerRunning: function (key) { return !!sim.timers[side + ':' + key]; },
      deliver: function (payload) { sim.deliver(payload); },
      rng: function () { return sim.rng(); },
      accepted: function (n, payload) { sim.checkAccepted(n, payload); },
      log: function (parts, level) { sim.addLog(side, parts, level); },
      fire: function (trans) {
        var cur = sim.fsm[side];
        var recent = cur.t === sim.now ? cur.recent.concat([trans]) : [trans];
        sim.fsm[side] = { trans: trans, t: sim.now, recent: recent };
      }
    };
  };

  /**
   * udt_send(). pkt = {kind, seq?, ack?, len?, payload?, key, label, retx?, trueSeq?}
   * key   = the number used by scenario rules and the window view
   * label = how the packet is called in diagrams ("pkt2", "ACK1", "Seq=92")
   */
  P.transmit = function (from, p) {
    var pkt = Object.assign({ id: this.packets.length, from: from, arrived: false, retx: false }, p);
    var f = RDT.Channel.decideFate(this, pkt);
    var tm = RDT.Channel.timing(this, from, pkt, f.extra, f.overtake);
    pkt.tStart = tm.tStart;
    pkt.tEnd = tm.tEnd;
    pkt.tArrive = tm.tArrive;
    pkt.delayed = !!f.extra;
    pkt.fate = f.fate;
    pkt.frac = f.frac;
    pkt.tFate = pkt.tStart + f.frac * (pkt.tArrive - pkt.tStart);
    this.packets.push(pkt);
    if (pkt.kind === 'data') {
      this.stats.dataSent++;
      this.stats.busy += pkt.tEnd - pkt.tStart;
      if (pkt.retx) this.stats.retx++;
    } else {
      this.stats.acksSent++;
    }
    if (pkt.fate === 'lost') {
      pkt.lossEv = this.schedule(pkt.tFate, 'loss', { pkt: pkt });
    } else {
      if (pkt.fate === 'corrupt') this.stats.corrupted++;
      pkt.arrivalEv = this.schedule(pkt.tArrive, 'arrive', { pkt: pkt });
    }
    return pkt;
  };

  P.startTimer = function (side, key, dur, label) {
    this.stopTimer(side, key, true);
    var id = side + ':' + key;
    var span = { side: side, key: key, label: label !== undefined ? label : String(key),
      t0: this.now, tEnd: this.now + dur, tStop: null, fired: false };
    this.timerSpans.push(span);
    this.timers[id] = { ev: this.schedule(this.now + dur, 'timeout', { side: side, key: key }), span: span };
  };

  P.stopTimer = function (side, key) {
    var id = side + ':' + key;
    var tm = this.timers[id];
    if (!tm) return;
    tm.ev.cancelled = true;
    tm.span.tStop = this.now;
    delete this.timers[id];
  };

  /** deliver_data(): checks the delivered data stream against what was sent. */
  P.deliver = function (payload) {
    this.stats.delivered++;
    var exp = this.expectedPayload;
    if (payload.corrupt) {
      this.fail([['failCorrupt', { d: payload.id }]]);
    } else if (payload.id < exp) {
      this.fail([['failDup', { d: payload.id }]]);
      return;
    } else if (payload.id > exp) {
      this.fail([['failGap', { d: payload.id, exp: exp }]]);
    }
    this.expectedPayload = payload.id + 1;
  };

  /**
   * Receiver buffered a packet as new data with true number n. If the payload
   * belongs to a different data unit, the receiver misinterpreted a wrapped-around
   * sequence number (slide 49).
   */
  P.checkAccepted = function (n, payload) {
    if (payload.id === n) return;
    this.fail([['failAlias', { pkt: 'pkt' + this.S.wire(n), d: payload.id, n: n }]]);
  };

  /** Protocol errors are logged after the receiver's own log line of the same event. */
  P.fail = function (parts) {
    this.stats.failures++;
    this.deferred.push(parts);
  };

  P.flushDeferred = function () {
    while (this.deferred.length) this.addLog('R', this.deferred.shift(), 'error');
  };

  P.addLog = function (side, parts, level) {
    this.log.push({
      t: this.now, idx: this.processed, side: side, parts: parts, level: level || 'info',
      snapS: this.sender ? RDT.windowText(this.sender.view(), this.S) : '',
      snapR: this.receiver ? RDT.windowText(this.receiver.view(), this.S) : '',
      stripS: this.sender && this.proto.windowed ? RDT.windowSnap(this.sender.view(), 2) : null,
      stripR: this.receiver && this.proto.windowed ? RDT.windowSnap(this.receiver.view(), 2) : null
    });
  };

  /** True if nothing will ever happen again without user action, but data is outstanding. */
  P.stuck = function () {
    return !this.hasPending() && this.sender.busy();
  };

  /* ---------- replay ---------- */

  /**
   * Rebuilds a simulator from config + inputs.
   *   opts.count: stop after this many processed events
   *   opts.time:  stop at this time (process all events with t <= time)
   */
  Simulator.replay = function (cfg, inputs, opts) {
    var sim = new Simulator(cfg);
    var ins = inputs.slice().sort(function (a, b) { return a.after - b.after || a.t - b.t; });
    var i = 0;
    var count = opts.count !== undefined ? opts.count : Infinity;
    var time = opts.time !== undefined ? opts.time : Infinity;
    for (;;) {
      while (i < ins.length && ins[i].after <= sim.processed && ins[i].t <= time) {
        sim.applyInput(ins[i++]);
      }
      if (sim.processed >= count) break;
      var nt = sim.peekTime();
      if (nt > time || nt === Infinity) break;
      sim.processNext();
    }
    var target = opts.count !== undefined ? (sim.eventTimes[count - 1] || 0) : time;
    if (target !== Infinity) {
      // inputs between the last processed event and the target time
      while (i < ins.length && ins[i].after <= sim.processed && ins[i].t <= target) sim.applyInput(ins[i++]);
      sim.now = Math.max(sim.now, target);
    }
    return sim;
  };

  /* ---------- helpers ---------- */

  /**
   * Slide-48 style window snapshot, e.g. "0 1 [2 3 4 5] 6 7".
   * view = {base, N, from?, labelOf(n)}
   */
  RDT.windowText = function (view, S) {
    if (!view || view.N === undefined) return '';
    var from = Math.max(view.first !== undefined ? view.first : 0, view.base - 2);
    var to = view.base + view.N + 1;
    var out = [];
    for (var n = from; n <= to; n++) {
      var l = view.labelOf ? view.labelOf(n) : String(S.wire(n));
      if (l === null) continue;
      if (n === view.base) l = '[' + l;
      if (n === view.base + view.N - 1) l = l + ']';
      out.push(l);
    }
    return out.join(' ');
  };

  /**
   * Structured window snapshot for drawing coloured strips (slides 47/48):
   * cells around the window with their status, plus base / next / N.
   */
  RDT.windowSnap = function (view, margin) {
    var from = Math.max(view.first !== undefined ? view.first : 0, view.base - margin);
    var to = view.base + view.N + margin - 1;
    var cells = [];
    for (var n = from; n <= to; n++) cells.push({ n: n, label: view.labelOf(n), status: view.status(n) });
    return { base: view.base, next: view.next, N: view.N, cells: cells, vars: view.vars || [] };
  };

  RDT.Simulator = Simulator;
  RDT.protocols = RDT.protocols || {};
})(globalThis.RDT = globalThis.RDT || {});
