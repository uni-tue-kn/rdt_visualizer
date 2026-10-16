/*
 * Selective Repeat (slides 45-49).
 * Sender: one timer per packet, ACK(n) accepted if send_base <= n < send_base+N.
 * Receiver: individually ACKs every correctly received packet in
 *           [rcv_base-N, rcv_base+N), buffers out-of-order packets and
 *           delivers in order.
 */
(function (RDT) {
  'use strict';
  var P = RDT.P;

  function createSender(ctx) {
    var S = ctx.S;
    var me = {
      state: 'wait',
      base: 0,
      next: 0,
      acked: {},
      sndpkt: {},

      rdtSend: function (payload) {
        var cfg = ctx.cfg;
        if (me.next >= me.base + cfg.N) {
          ctx.fire('refuse');
          return false;
        }
        var n = me.next;
        me.sndpkt[n] = payload;
        ctx.send(P.dataPkt(S, n, payload));
        ctx.startTimer(n, cfg.timeout, P.pkt(S, n));
        me.next++;
        var parts = [['send', { pkt: P.pkt(S, n) }]];
        if (me.next === me.base + cfg.N) parts.push(['windowFull', {}]);
        ctx.log(parts);
        ctx.fire('send');
        return true;
      },

      onPacket: function (p) {
        var label = 'ACK' + p.ack;
        if (p.corrupt) {
          ctx.log([['rcvCorrupt', { pkt: 'ACK' }], ['ignored', {}]], 'muted');
          ctx.fire('corrupt');
          return;
        }
        var d = S.fwd(p.ack, me.base);
        var N = ctx.cfg.N;
        if (d >= 0 && d < N && me.base + d < me.next) {
          var n = me.base + d;
          if (!me.acked[n]) {
            me.acked[n] = true;
            ctx.stopTimer(n);
          }
          var parts = [['rcv', { pkt: label }], ['markAcked', { pkt: P.pkt(S, n) }]];
          if (n === me.base) {
            while (me.acked[me.base]) me.base++;
            parts.push(['advance', { v: 'send_base', n: S.wire(me.base) }]);
          }
          ctx.log(parts);
          ctx.fire('ack');
        } else {
          ctx.log([['rcv', { pkt: label }], ['outOfWindow', {}]], 'muted');
          ctx.fire('ignore');
        }
      },

      onTimeout: function (n) {
        ctx.send(P.dataPkt(S, n, me.sndpkt[n], true));
        ctx.startTimer(n, ctx.cfg.timeout, P.pkt(S, n));
        ctx.log([['timeout', { what: P.pkt(S, n) }], ['resend', { pkt: P.pkt(S, n) }]], 'warn');
        ctx.fire('timeout');
      },

      view: function () {
        var N = ctx.cfg.N;
        return {
          base: me.base, next: me.next, N: N,
          status: function (n) { return P.senderStatus(n, me.base, me.next, N, me.acked); },
          labelOf: function (n) { return String(S.wire(n)); },
          vars: [['send_base', S.wire(me.base)], ['nextseqnum', S.wire(me.next)]]
        };
      },

      busy: function () { return me.next > me.base; }
    };
    return me;
  }

  function createReceiver(ctx) {
    var S = ctx.S;
    var me = {
      state: 'wait',
      base: 0,
      buffer: {},

      onPacket: function (p) {
        var N = ctx.cfg.N;
        var label = 'pkt' + p.seq;
        if (p.corrupt) {
          ctx.log([['rcvCorrupt', { pkt: label }], ['discard', {}]], 'muted');
          ctx.fire('corrupt');
          return;
        }
        var d = S.fwd(p.seq, me.base);
        if (d >= 0 && d < N) {
          var n = me.base + d;
          ctx.send(P.ackPkt(S, n));
          if (d === 0) {
            me.buffer[n] = p.payload;
            var list = [];
            while (me.buffer[me.base] !== undefined) {
              ctx.deliver(me.buffer[me.base]);
              list.push(P.pkt(S, me.base));
              delete me.buffer[me.base];
              me.base++;
            }
            ctx.log([['rcv', { pkt: label }], ['deliverList', { list: list.join(',') }], ['send', { pkt: P.ack(S, n) }]]);
          } else {
            var fresh = me.buffer[n] === undefined;
            me.buffer[n] = p.payload;
            ctx.log([['rcv', { pkt: label }], ['buffered', {}], ['send', { pkt: P.ack(S, n) }]]);
            if (fresh) ctx.accepted(n, p.payload);
          }
          ctx.fire('inWin');
          return;
        }
        var b = S.back(p.seq, me.base);
        if (b >= 1 && b <= N) {
          ctx.send(P.ackPkt(S, me.base - b));
          ctx.log([['rcv', { pkt: label }], ['alreadyDelivered', {}], ['send', { pkt: P.ack(S, me.base - b) }]], 'muted');
          ctx.fire('old');
        } else {
          ctx.log([['rcv', { pkt: label }], ['ignored', {}]], 'muted');
          ctx.fire('ignore');
        }
      },

      onTimeout: function () {},

      view: function () {
        var N = ctx.cfg.N;
        return {
          base: me.base, N: N,
          status: function (n) {
            if (n < me.base) return 'delivered';
            if (me.buffer[n] !== undefined) return 'buffered';
            if (n === me.base) return 'expected';
            if (n < me.base + N) return 'acceptable';
            return 'unusable';
          },
          labelOf: function (n) { return String(S.wire(n)); },
          vars: [['rcv_base', S.wire(me.base)]]
        };
      }
    };
    return me;
  }

  RDT.protocols.sr = {
    id: 'sr',
    family: 'pipelined',
    slides: '45–49',
    channel: { loss: true, corrupt: true },
    settings: ['N', 'k', 'timeout'],
    windowed: true,
    receiverWindow: true,
    timerMode: 'perPacket',
    maxN: function (S) { return S.bounded() ? S.M / 2 : Infinity; },
    defaults: { N: 4, k: 0, timeout: 3000 },
    fsm: {
      S: {
        kind: 'cards',
        init: 'send_base = 0\nnextseqnum = 0',
        trans: [
          { id: 'send', ev: 'rdt_send(data)\nif next available seq# in window',
            act: 'send pkt nextseqnum\nstart timer(nextseqnum)\nnextseqnum++' },
          { id: 'refuse', ev: 'rdt_send(data)\nelse (window full)', act: 'refuse_data(data)' },
          { id: 'timeout', ev: 'timeout(n)', act: 'resend pkt n\nrestart timer(n)' },
          { id: 'ack', ev: 'ACK(n) received &&\nsend_base ≤ n < send_base+N',
            act: 'mark pkt n as received, turn off its timer\nif n == send_base:\n    advance send_base to next unACKed seq#' },
          { id: 'ignore', ev: 'ACK(n) outside window', act: 'ignore', note: true },
          { id: 'corrupt', ev: 'rdt_rcv(rcvpkt) && corrupt(rcvpkt)', act: 'ignore', note: true }
        ]
      },
      R: {
        kind: 'cards',
        init: 'rcv_base = 0',
        trans: [
          { id: 'inWin', ev: 'pkt n received &&\nrcv_base ≤ n < rcv_base+N',
            act: 'send ACK(n)\nout-of-order: buffer pkt\nin-order: deliver pkt and all buffered in-order pkts,\n    advance rcv_base to next not-yet-received seq#' },
          { id: 'old', ev: 'pkt n received &&\nrcv_base-N ≤ n < rcv_base', act: 'send ACK(n)' },
          { id: 'ignore', ev: 'else', act: 'ignore' },
          { id: 'corrupt', ev: 'rdt_rcv(rcvpkt) && corrupt(rcvpkt)', act: 'discard', note: true }
        ]
      }
    },
    createSender: createSender,
    createReceiver: createReceiver
  };
})(globalThis.RDT = globalThis.RDT || {});
