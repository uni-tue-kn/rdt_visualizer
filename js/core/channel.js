/*
 * Unreliable channel (udt_send): transmission time, propagation delay, jitter,
 * FIFO delivery, packet loss and bit errors (corruption).
 *
 * Fates are decided at send time, in this order:
 *   1. scripted rules of the active scenario (deterministic),
 *   2. random loss / corruption with the configured probabilities (seeded RNG).
 * Users can additionally lose or corrupt packets in flight by clicking them.
 */
(function (RDT) {
  'use strict';

  /**
   * Rule format: { dir: 'data'|'ack', seq?: number, nth?: number, all?: bool,
   *                fate: 'lose'|'corrupt'|'delay', frac?: number,
   *                extra?: number, overtake?: bool }
   * 'delay' adds `extra` ms. With overtake: true later packets may pass the delayed
   * one (reordering); otherwise the channel stays FIFO.
   * seq matches the packet's display number (true seq / byte seq / ack number),
   * nth selects the n-th packet matching dir (+ seq), counted from 1.
   */
  function matchRule(sim, pkt) {
    var rules = sim.cfg.rules || [];
    var dir = pkt.kind === 'data' ? 'data' : 'ack';
    var hit = null;
    // every rule counts every matching packet, even if an earlier rule fires
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.dir !== dir) continue;
      if (r.seq !== undefined && r.seq !== pkt.key) continue;
      sim.ruleCounts[i] = (sim.ruleCounts[i] || 0) + 1;
      if (!hit && (r.all || sim.ruleCounts[i] === (r.nth || 1))) hit = r;
    }
    return hit;
  }

  function decideFate(sim, pkt) {
    var rule = matchRule(sim, pkt);
    if (rule) {
      if (rule.fate === 'delay') return { fate: 'ok', frac: 0, extra: rule.extra || 0, overtake: !!rule.overtake };
      return { fate: rule.fate === 'lose' ? 'lost' : 'corrupt', frac: rule.frac !== undefined ? rule.frac : 0.5 };
    }
    var cfg = sim.cfg;
    var isData = pkt.kind === 'data';
    // Always draw all random numbers so the RNG stream does not depend on outcomes.
    var a = sim.rng();
    var b = sim.rng();
    var c = sim.rng();
    var pLoss = isData ? cfg.lossData : cfg.lossAck;
    var pCorrupt = isData ? cfg.corruptData : cfg.corruptAck;
    if (a < pLoss) return { fate: 'lost', frac: 0.25 + 0.5 * c };
    if (b < pCorrupt) return { fate: 'corrupt', frac: 0.25 + 0.5 * c };
    return { fate: 'ok', frac: 0 };
  }

  /** Computes timing for a packet sent by `from` ('S' or 'R') at sim.now. */
  function timing(sim, from, pkt, extra, overtake) {
    var cfg = sim.cfg;
    var dtrans = pkt.kind === 'data' ? cfg.dtrans : cfg.dtransAck;
    var tStart = Math.max(sim.now, sim.linkFree[from]);
    var tEnd = tStart + dtrans;
    sim.linkFree[from] = tEnd;
    var jitter = cfg.jitter > 0 ? sim.rng() * cfg.jitter : 0;
    var tArrive = tEnd + cfg.delay + jitter + (extra || 0);
    // FIFO: a packet never overtakes an earlier one in the same direction,
    // unless a scripted rule lets later packets overtake this one.
    if (!overtake) {
      tArrive = Math.max(tArrive, sim.lastArrive[from] + 1);
      sim.lastArrive[from] = tArrive;
    }
    return { tStart: tStart, tEnd: tEnd, tArrive: tArrive };
  }

  RDT.Channel = { decideFate: decideFate, timing: timing };
})(globalThis.RDT = globalThis.RDT || {});
