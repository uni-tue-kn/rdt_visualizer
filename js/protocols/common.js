/*
 * Helpers shared by the protocol engines.
 *
 * Engine contract (see sim.js ctx()):
 *   sender   = { state, rdtSend(payload) -> bool, onPacket(pkt), onTimeout(key), view(), busy() }
 *   receiver = { state, onPacket(pkt), onTimeout(key), view() }
 * Log entries are lists of [i18nKey, args] parts, joined with ", " like the
 * annotations on the slides ("rcv pkt3, discard, send ACK1").
 */
(function (RDT) {
  'use strict';

  RDT.protocols = RDT.protocols || {};

  RDT.P = {
    pkt: function (S, n) { return 'pkt' + S.wire(n); },
    ack: function (S, n) { return 'ACK' + S.wire(n); },

    /** Data packet record for ctx.send(). */
    dataPkt: function (S, n, payload, retx) {
      return { kind: 'data', seq: S.wire(n), key: n, trueSeq: n, payload: payload,
        label: 'pkt' + S.wire(n), retx: !!retx };
    },

    /** ACK record for ctx.send(); n is the (believed) true number being ACKed. */
    ackPkt: function (S, n) {
      return { kind: 'ack', ack: S.wire(n), key: n, trueSeq: n, label: 'ACK' + S.wire(n) };
    },

    /** Status of slot n in a classic sliding sender window. */
    senderStatus: function (n, base, next, N, acked) {
      if (n < base || (acked && acked[n])) return 'acked';
      if (n < next) return 'sent';
      if (n < base + N) return 'usable';
      return 'unusable';
    }
  };
})(globalThis.RDT = globalThis.RDT || {});
