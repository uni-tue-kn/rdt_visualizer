/*
 * Go-Back-N (slides 40-43).
 * Sender: window of up to N unACKed packets, single timer for send_base,
 *         timeout -> resend all packets in [send_base, nextseqnum).
 * Receiver: only accepts expectedseqnum, no buffering, cumulative
 *         ACK n = "all packets up to and including n received".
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
        if (me.base === me.next) ctx.startTimer('w', cfg.timeout, 'timer');
        me.next++;
        var parts = [['send', { pkt: P.pkt(S, n) }]];
        if (me.next === me.base + cfg.N) parts.push(['windowFull', {}]);
        ctx.log(parts);
        ctx.fire('send');
        return true;
      },

      onPacket: function (p) {
        if (p.corrupt) {
          ctx.log([['rcvCorrupt', { pkt: 'ACK' }], ['ignored', {}]], 'muted');
          ctx.fire('corrupt');
          return;
        }
        var d = S.fwd(p.ack, me.base);
        var outstanding = me.next - me.base;
        if (d >= 0 && d < outstanding) {
          me.base += d + 1;
          if (me.base === me.next) ctx.stopTimer('w');
          else ctx.startTimer('w', ctx.cfg.timeout, 'timer');
          ctx.log([['rcv', { pkt: 'ACK' + p.ack }], ['advance', { v: 'send_base', n: S.wire(me.base) }]]);
          ctx.fire('ack');
        } else {
          ctx.log([['rcv', { pkt: 'ACK' + p.ack }], ['dupAckIgnored', {}]], 'muted');
          ctx.fire('dup');
        }
      },

      onTimeout: function () {
        var cfg = ctx.cfg;
        ctx.startTimer('w', cfg.timeout, 'timer');
        var list = [];
        for (var i = me.base; i < me.next; i++) {
          ctx.send(P.dataPkt(S, i, me.sndpkt[i], true));
          list.push(P.pkt(S, i));
        }
        ctx.log([['timeout', { what: P.pkt(S, me.base) }], ['resend', { pkt: list.join(', ') }]], 'warn');
        ctx.fire('timeout');
      },

      view: function () {
        var N = ctx.cfg.N;
        return {
          base: me.base, next: me.next, N: N,
          status: function (n) { return P.senderStatus(n, me.base, me.next, N); },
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
      expected: 0,

      onPacket: function (p) {
        var label = 'pkt' + p.seq;
        if (!p.corrupt && p.seq === S.wire(me.expected)) {
          ctx.deliver(p.payload);
          ctx.send(P.ackPkt(S, me.expected));
          ctx.log([['rcv', { pkt: label }], ['deliver', {}], ['send', { pkt: P.ack(S, me.expected) }]]);
          me.expected++;
          ctx.fire('ok');
        } else {
          ctx.send(P.ackPkt(S, me.expected - 1));
          ctx.log([p.corrupt ? ['rcvCorrupt', { pkt: label }] : ['rcv', { pkt: label }],
            ['discard', {}], ['send', { pkt: P.ack(S, me.expected - 1) }]], 'muted');
          ctx.fire('default');
        }
      },

      onTimeout: function () {},

      view: function () {
        return {
          base: me.expected, N: 1,
          status: function (n) {
            if (n < me.expected) return 'delivered';
            if (n === me.expected) return 'expected';
            return 'unusable';
          },
          labelOf: function (n) { return String(S.wire(n)); },
          vars: [['expectedseqnum', S.wire(me.expected)]]
        };
      }
    };
    return me;
  }

  RDT.protocols.gbn = {
    id: 'gbn',
    family: 'pipelined',
    slides: '40–43',
    channel: { loss: true, corrupt: true },
    settings: ['N', 'k', 'timeout'],
    windowed: true,
    receiverWindow: false,
    timerMode: 'single',
    maxN: function (S) { return S.bounded() ? S.M - 1 : Infinity; },
    defaults: { N: 4, k: 0, timeout: 3000 },
    fsm: {
      S: {
        kind: 'cards',
        init: 'send_base = 0\nnextseqnum = 0',
        trans: [
          { id: 'send', ev: 'rdt_send(data)\nif (nextseqnum < send_base+N)',
            act: 'sndpkt[nextseqnum] = make_pkt(nextseqnum, data, checksum)\nudt_send(sndpkt[nextseqnum])\nif (send_base == nextseqnum) start_timer\nnextseqnum++' },
          { id: 'refuse', ev: 'rdt_send(data)\nelse (window full)', act: 'refuse_data(data)' },
          { id: 'timeout', ev: 'timeout',
            act: 'start_timer\nfor i = send_base … nextseqnum-1:\n    udt_send(sndpkt[i])' },
          { id: 'ack', ev: 'rdt_rcv(rcvpkt) && !corrupt(rcvpkt)\nif (send_base < getacknum(rcvpkt)+1)',
            act: 'send_base = getacknum(rcvpkt)+1\nif (send_base == nextseqnum) stop_timer\nelse start_timer' },
          { id: 'dup', ev: 'rdt_rcv(rcvpkt) && !corrupt(rcvpkt)\nelse (duplicate ACK)', act: 'Λ   // no retransmission on duplicate ACKs', note: true },
          { id: 'corrupt', ev: 'rdt_rcv(rcvpkt) && corrupt(rcvpkt)', act: 'Λ' }
        ]
      },
      R: {
        kind: 'cards',
        init: 'expectedseqnum = 0\nsndpkt = make_pkt(expectedseqnum-1, ACK, checksum)',
        trans: [
          { id: 'ok', ev: 'rdt_rcv(rcvpkt) && !corrupt(rcvpkt)\n&& has_seq(rcvpkt, expectedseqnum)',
            act: 'extract(rcvpkt, data)\ndeliver_data(data)\nsndpkt = make_pkt(expectedseqnum, ACK, checksum)\nudt_send(sndpkt)\nexpectedseqnum++' },
          { id: 'default', ev: 'rdt_rcv(rcvpkt) && (corrupt(rcvpkt)\n|| !has_seq(rcvpkt, expectedseqnum))',
            act: 'udt_send(sndpkt)   // re-send last ACK' }
        ]
      }
    },
    createSender: createSender,
    createReceiver: createReceiver
  };
})(globalThis.RDT = globalThis.RDT || {});
