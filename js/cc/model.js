/*
 * Round-based TCP congestion control model (slides 85-104).
 *
 * Time advances in transmission rounds (one RTT each), exactly like the cwnd
 * figures on the slides. Window sizes are in MSS. Two modes:
 *   - scripted: no network; losses are injected as "3 dup ACKs" or "timeout"
 *   - network:  1..3 flows share a bottleneck with capacity C (MSS per base RTT,
 *               i.e. the bandwidth-delay product) and a drop-tail buffer of B MSS.
 *               Overflow causes losses; the queue adds delay to the RTT.
 *
 * Algorithms: Tahoe, Reno (incl. fast recovery), CUBIC (RFC 9438) and BBR v1.
 * Everything is deterministic (seeded RNG for optional random loss), so the
 * controller can rebuild any round by re-running from round 0.
 */
(function (RDT) {
  'use strict';

  var cc = RDT.cc = RDT.cc || {};

  cc.defaultConfig = {
    mode: 'scripted',          // 'scripted' | 'network'
    flows: [{ algo: 'reno', start: 0 }],
    initCwnd: 1,
    initSsthresh: 16,          // MSS ("64 KB" on slide 97)
    rwnd: 0,                   // receive window (flow control), 0 = unlimited
    C: 20,                     // bottleneck capacity in MSS per base RTT (= BDP)
    B: 10,                     // buffer size in MSS
    rttMs: 100,                // base RTT
    randomLoss: 0,             // per-segment random loss probability (network mode)
    lossDetect: 'auto',        // 'auto' | 'dup' | 'timeout'
    seed: 1,
    rounds: 40                 // x-axis length shown initially
  };

  function rng(seed) {
    var a = seed >>> 0 || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function half(x) { return Math.max(2, Math.floor(x / 2)); }
  function fmt(x) { return Math.round(x * 100) / 100; }

  /*
   * cwnd only grows while it is what limits the sender (RFC 7661). If the receive
   * window rwnd is smaller, ACKs arrive but cwnd stays put.
   */
  function rwndLimited(st, ev, out) {
    if (!ev.rwndLimited) return false;
    out.fired.push(st.phase === 'ss' ? 'ssAck' : 'caAck');
    return true;
  }

  /* Slow start per round as in the slide figures: double, but never beyond ssthresh. */
  function slowStart(st, w, out) {
    st.cwnd = st.cwnd + w >= st.ssthresh ? Math.max(st.cwnd, st.ssthresh) : st.cwnd + w;
    out.fired.push('ssAck');
    if (st.cwnd >= st.ssthresh) {
      st.phase = 'ca';
      out.fired.push('ss2ca');
      out.log.push(['ccToCa', { cwnd: fmt(st.cwnd), ssthresh: st.ssthresh }]);
    }
  }

  /* ---------- Tahoe ---------- */

  var tahoe = {
    id: 'tahoe', lossBased: true,
    init: function (cfg) { return { cwnd: cfg.initCwnd, ssthresh: cfg.initSsthresh, phase: 'ss' }; },
    window: function (st) { return Math.max(1, Math.floor(st.cwnd)); },
    onRound: function (st, ev, out) {
      if (ev.loss) {
        var from = st.phase;
        st.ssthresh = half(st.cwnd);
        st.cwnd = 1;
        st.phase = 'ss';
        out.fired.push(ev.loss === 'dup' ? from + 'Dup3' : from + 'Timeout');
        out.log.push([ev.loss === 'dup' ? 'ccDupTahoe' : 'ccTimeout', { ssthresh: st.ssthresh }]);
        return;
      }
      if (rwndLimited(st, ev, out)) return;
      if (st.phase === 'ss') slowStart(st, ev.w, out);
      else { st.cwnd += ev.w / st.cwnd; out.fired.push('caAck'); }
    },
    vars: function (st) { return [['cwnd', fmt(st.cwnd)], ['ssthresh', st.ssthresh]]; }
  };

  /* ---------- Reno (slide 97) ---------- */

  var reno = {
    id: 'reno', lossBased: true,
    init: tahoe.init,
    window: tahoe.window,
    onRound: function (st, ev, out) {
      var from = st.phase;
      if (ev.loss === 'timeout') {
        st.ssthresh = half(st.cwnd);
        st.cwnd = 1;
        st.phase = 'ss';
        out.fired.push(from + 'Timeout');
        out.log.push(['ccTimeout', { ssthresh: st.ssthresh }]);
        return;
      }
      if (ev.loss === 'dup') {
        // fast retransmit + fast recovery, completed within the round (as in the slide figure)
        st.ssthresh = half(st.cwnd);
        out.inflated = st.ssthresh + 3;
        st.cwnd = st.ssthresh;
        st.phase = 'ca';
        out.fired.push(from + 'Dup', from + '2fr', 'frDup', 'fr2ca');
        out.log.push(['ccDupReno', { ssthresh: st.ssthresh, inflated: out.inflated }]);
        return;
      }
      if (rwndLimited(st, ev, out)) return;
      if (st.phase === 'ss') slowStart(st, ev.w, out);
      else { st.cwnd += ev.w / st.cwnd; out.fired.push('caAck'); }
    },
    vars: tahoe.vars
  };

  /* ---------- CUBIC (RFC 9438) ---------- */

  var C_CUBIC = 0.4, BETA = 0.7, ALPHA = 3 * (1 - BETA) / (1 + BETA);

  var cubic = {
    id: 'cubic', lossBased: true,
    init: function (cfg) {
      return { cwnd: cfg.initCwnd, ssthresh: cfg.initSsthresh, phase: 'ss', wmax: 0, epoch: null, K: 0, west: 0, region: '' };
    },
    window: tahoe.window,
    reduce: function (st) {
      // fast convergence: release bandwidth if the window shrank since the last loss
      st.wmax = st.cwnd < st.wmax ? st.cwnd * (1 + BETA) / 2 : st.cwnd;
      st.ssthresh = Math.max(2, st.cwnd * BETA);
      st.epoch = null;
    },
    onRound: function (st, ev, out) {
      var from = st.phase;
      if (ev.loss === 'timeout') {
        cubic.reduce(st);
        st.cwnd = 1;
        st.phase = 'ss';
        out.fired.push(from + 'Timeout');
        out.log.push(['ccTimeoutCubic', { ssthresh: fmt(st.ssthresh), wmax: fmt(st.wmax) }]);
        return;
      }
      if (ev.loss === 'dup') {
        cubic.reduce(st);
        st.cwnd = st.ssthresh;
        st.phase = 'ca';
        out.fired.push(from + 'Dup', from + '2fr', 'frDup', 'fr2ca');
        out.log.push(['ccDupCubic', { cwnd: fmt(st.cwnd), wmax: fmt(st.wmax) }]);
        return;
      }
      if (rwndLimited(st, ev, out)) return;
      if (st.phase === 'ss') { slowStart(st, ev.w, out); return; }
      // congestion avoidance: cubic window as a function of the time since the last reduction
      if (st.epoch === null) {
        st.epoch = ev.t;
        if (st.wmax < st.cwnd) st.wmax = st.cwnd;
        st.K = Math.cbrt((st.wmax - st.cwnd) / C_CUBIC);
        st.west = st.cwnd;
      }
      var t = ev.t + ev.rtt - st.epoch;
      var wcubic = C_CUBIC * Math.pow(t - st.K, 3) + st.wmax;
      st.west += ALPHA * ev.w / st.cwnd;
      var target;
      if (st.west > wcubic) { target = st.west; st.region = 'friendly'; }
      else { target = Math.min(wcubic, 1.5 * st.cwnd); st.region = st.cwnd < st.wmax ? 'concave' : 'convex'; }
      st.cwnd = Math.max(st.cwnd, target);
      out.fired.push('caAck');
    },
    vars: function (st) {
      var v = [['cwnd', fmt(st.cwnd)], ['ssthresh', fmt(st.ssthresh)]];
      if (st.wmax) v.push(['Wmax', fmt(st.wmax)], ['K', fmt(st.K) + ' s']);
      if (st.region) v.push(['region', st.region]);
      return v;
    }
  };

  /* ---------- BBR v1 ---------- */

  var HIGH_GAIN = 2 / Math.LN2;   // 2.885
  var CYCLE = [1.25, 0.75, 1, 1, 1, 1, 1, 1];

  var bbr = {
    id: 'bbr', lossBased: false,
    init: function (cfg) {
      return { cwnd: cfg.initCwnd, phase: 'startup', btlbw: 0, samples: [], rtprop: Infinity, rtpropStamp: 0,
        fullBw: 0, fullCnt: 0, cycle: 0, probeLeft: 0, pacingGain: HIGH_GAIN, cwndGain: HIGH_GAIN, rttPrev: cfg.rttMs / 1000 };
    },
    bdp: function (st) { return st.btlbw * (st.rtprop === Infinity ? st.rttPrev : st.rtprop); },
    window: function (st) {
      if (st.phase === 'probertt') return 4;
      if (!st.btlbw) return Math.max(1, st.cwnd);
      var byRate = st.pacingGain * st.btlbw * st.rttPrev;
      var cap = Math.max(4, st.cwndGain * bbr.bdp(st));
      return Math.max(1, Math.min(byRate, cap));
    },
    onRound: function (st, ev, out) {
      st.cwnd = ev.w;
      // model update: max-filtered delivery rate (10 rounds), min-filtered RTT (10 s)
      st.samples.push(ev.delivered / ev.rtt);
      if (st.samples.length > 10) st.samples.shift();
      st.btlbw = Math.max.apply(null, st.samples);
      if (ev.rtt <= st.rtprop || ev.t - st.rtpropStamp > 10) { st.rtprop = ev.rtt; st.rtpropStamp = ev.t; }
      st.rttPrev = ev.rtt;
      if (ev.loss) out.log.push(['ccBbrLoss', {}]);
      var bdp = bbr.bdp(st);
      switch (st.phase) {
        case 'startup':
          out.fired.push('startupRound');
          if (st.btlbw >= st.fullBw * 1.25) { st.fullBw = st.btlbw; st.fullCnt = 0; }
          else if (++st.fullCnt >= 3) {
            st.phase = 'drain';
            st.pacingGain = 1 / HIGH_GAIN;
            out.fired.push('startup2drain');
            out.log.push(['ccBbrDrain', { bw: fmt(st.btlbw * st.rtprop) }]);
          }
          break;
        case 'drain':
          out.fired.push('drainRound');
          if (ev.w <= bdp) {
            st.phase = 'probebw';
            st.cycle = 2;
            st.pacingGain = 1;
            st.cwndGain = 2;
            out.fired.push('drain2probe');
            out.log.push(['ccBbrProbeBw', {}]);
          }
          break;
        case 'probebw':
          st.cycle = (st.cycle + 1) % CYCLE.length;
          st.pacingGain = CYCLE[st.cycle];
          out.fired.push('probeCycle');
          break;
        case 'probertt':
          out.fired.push('probeRttRound');
          if (--st.probeLeft <= 0) {
            st.rtpropStamp = ev.t;
            st.phase = 'probebw';
            st.cwndGain = 2;
            st.pacingGain = 1;
            out.fired.push('probeRtt2bw');
            out.log.push(['ccBbrProbeRttDone', { rtt: Math.round(st.rtprop * 1000) }]);
          }
          return;
      }
      if (st.phase !== 'startup' && ev.t - st.rtpropStamp > 10) {
        st.phase = 'probertt';
        st.probeLeft = Math.max(1, Math.ceil(0.2 / ev.rtt));
        out.fired.push('toProbeRtt');
        out.log.push(['ccBbrProbeRtt', {}]);
      }
    },
    vars: function (st) {
      var v = [['inflight', fmt(st.cwnd)]];
      if (st.btlbw) {
        v.push(['BtlBw', fmt(st.btlbw * st.rtprop) + ' MSS/RTprop'], ['RTprop', Math.round(st.rtprop * 1000) + ' ms'],
          ['pacing_gain', fmt(st.pacingGain)], ['cwnd_gain', fmt(st.cwndGain)]);
      }
      return v;
    }
  };

  cc.algos = { tahoe: tahoe, reno: reno, cubic: cubic, bbr: bbr };

  /* ---------- simulation ---------- */

  function Model(cfg) {
    this.cfg = Object.assign({}, cc.defaultConfig, cfg);
    this.rng = rng(this.cfg.seed);
    this.r = 0;
    this.t = 0;                       // seconds
    this.rounds = [];
    this.log = [];
    this.flows = this.cfg.flows.map(function (f, i) {
      var algo = cc.algos[f.algo];
      return { i: i, algo: algo, start: f.start || 0, st: algo.init(this.cfg) };
    }, this);
  }

  /** Computes one round. events: [{flow, type}] injected for this round. */
  Model.prototype.step = function (events) {
    var cfg = this.cfg, r = this.r;
    var base = cfg.rttMs / 1000;
    // 1. windows sent this round (cwnd limited by the receive window: flow control)
    var w = this.flows.map(function (f) {
      if (r < f.start) return 0;
      var x = f.algo.window(f.st);
      return cfg.rwnd > 0 ? Math.min(x, cfg.rwnd) : x;
    });
    var rec = { r: r, t: this.t, flows: [], q: 0, rtt: base, drop: 0 };
    this.flows.forEach(function (f, i) {
      rec.flows.push(r < f.start ? null : {
        cwnd: f.algo.lossBased ? f.st.cwnd : w[i], ssthresh: f.st.ssthresh, phase: f.st.phase,
        w: w[i], bdp: f.algo.id === 'bbr' && f.st.btlbw ? cc.algos.bbr.bdp(f.st) : null,
        vars: f.algo.vars(f.st)
      });
    });
    // 2. network
    var lost = w.map(function () { return 0; });
    var W = w.reduce(function (a, b) { return a + b; }, 0);
    if (cfg.mode === 'network' && W > 0) {
      var q = Math.max(0, W - cfg.C);
      var drop = Math.max(0, q - cfg.B);
      q -= drop;
      rec.q = q;
      rec.drop = drop;
      rec.rtt = base * (1 + q / cfg.C);
      if (drop > 0) {
        // drop-tail drops discrete packets; each hits a flow with probability w_i / W,
        // so a flow with a larger window is more likely to see a loss (slide 104)
        var D = Math.max(1, Math.round(drop));
        for (var d = 0; d < D; d++) {
          var u = this.rng() * W, acc = 0;
          for (var j = 0; j < w.length; j++) {
            acc += w[j];
            if (u < acc) { lost[j] += 1; break; }
          }
        }
      }
    }
    var rtt = rec.rtt;
    // 3. per-flow loss detection + algorithm update
    var self = this;
    this.flows.forEach(function (f, i) {
      var fr = rec.flows[i];
      if (!fr) return;
      var loss = null;
      var inj = (events || []).filter(function (e) { return e.flow === i; })[0];
      if (inj) {
        loss = inj.type;
        fr.injected = true;
      } else if (cfg.mode === 'network') {
        var hit = lost[i] >= 1;
        if (!hit && cfg.randomLoss > 0) hit = self.rng() < 1 - Math.pow(1 - cfg.randomLoss, w[i]);
        if (hit) {
          var survivors = w[i] - Math.max(1, lost[i]);
          loss = cfg.lossDetect !== 'auto' ? cfg.lossDetect : survivors >= 3 ? 'dup' : 'timeout';
        }
      }
      var delivered = Math.max(0, w[i] - lost[i]);
      fr.delivered = delivered;
      fr.rate = delivered / rtt * base;        // MSS per base RTT, comparable to C
      fr.loss = loss;
      var out = { fired: [], log: [] };
      var rwndLim = cfg.rwnd > 0 && f.algo.lossBased && f.algo.window(f.st) > cfg.rwnd;
      fr.rwndLimited = rwndLim;
      f.algo.onRound(f.st, { w: w[i], loss: loss, rtt: rtt, t: self.t, delivered: delivered, rwndLimited: rwndLim }, out);
      fr.fired = out.fired;
      fr.inflated = out.inflated;
      if (loss) out.log.unshift([loss === 'dup' ? 'ccLossDup' : 'ccLossTimeout', {}]);
      out.log.forEach(function (p) { self.log.push({ r: r, flow: i, parts: [p], level: loss ? 'warn' : 'info' }); });
    });
    rec.util = cfg.mode === 'network' ? Math.min(1, W / cfg.C) : null;
    this.rounds.push(rec);
    this.t += rtt;
    this.r++;
    return rec;
  };

  /** Runs `n` rounds with injected inputs [{round, flow, type}]. */
  cc.run = function (cfg, inputs, n) {
    var m = new Model(cfg);
    for (var r = 0; r < n; r++) {
      m.step((inputs || []).filter(function (e) { return e.round === r; }));
    }
    return m;
  };

  cc.Model = Model;
})(globalThis.RDT = globalThis.RDT || {});
