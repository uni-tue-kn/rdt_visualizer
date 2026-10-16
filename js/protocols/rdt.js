/*
 * Incremental RDT protocols (slides 22-36):
 *   rdt1.0  reliable channel, no feedback
 *   rdt2.0  bit errors: checksum + ACK/NAK
 *   rdt2.1  corrupt ACK/NAK: seq# 0/1 in data packets
 *   rdt2.2  NAK-free: ACK carries seq#
 *   rdt3.0  loss: countdown timer (stop-and-wait / alternating bit)
 *
 * Each engine also reports the FSM transition that fired, so the FSM view can
 * highlight it. Transition ids and layouts mirror the FSM figures on the slides.
 */
(function (RDT) {
  'use strict';

  /* ---------- shared pieces ---------- */

  /** Stop-and-wait sender view: a "window" of size 1 over the data units. */
  function sawSenderView(me, S, numbered) {
    return {
      base: me.n, next: me.n + (me.busy() ? 1 : 0), N: 1,
      status: function (n) { return P_status(n, me.n, me.busy()); },
      labelOf: function (n) { return numbered ? String(S.wire(n)) : 'd' + n; },
      vars: numbered ? [['seq#', S.wire(me.n)]] : []
    };
  }

  function P_status(n, base, busy) {
    if (n < base) return 'acked';
    if (n === base) return busy ? 'sent' : 'usable';
    return 'unusable';
  }

  function sawReceiverView(me, S, numbered) {
    return {
      base: me.n, N: 1,
      status: function (n) { return n < me.n ? 'delivered' : n === me.n ? 'expected' : 'unusable'; },
      labelOf: function (n) { return numbered ? String(S.wire(n)) : 'd' + n; },
      vars: numbered ? [['expect seq#', S.wire(me.n)]] : []
    };
  }

  function data(S, n, payload, numbered, retx) {
    var label = numbered ? 'pkt' + S.wire(n) : 'pkt';
    return { kind: 'data', seq: numbered ? S.wire(n) : undefined, key: n, trueSeq: n,
      payload: payload, label: label, retx: !!retx };
  }

  function ctl(kind, num, key) {
    var label = kind === 'nak' ? 'NAK' : 'ACK' + (num !== undefined ? num : '');
    return { kind: kind, ack: num, key: key, trueSeq: key, label: label };
  }

  /* ---------- rdt1.0 ---------- */

  var rdt10 = {
    id: 'rdt10', family: 'rdt', slides: '23',
    channel: { loss: false, corrupt: false },
    settings: [],
    defaults: { app: 'auto', rate: 60 },
    createSender: function (ctx) {
      var me = {
        state: 'waitCall', n: 0,
        rdtSend: function (payload) {
          ctx.send(data(ctx.S, me.n, payload, false));
          me.n++;
          ctx.log([['send', { pkt: 'pkt' }]]);
          ctx.fire('send');
          return true;
        },
        onPacket: function () {},
        onTimeout: function () {},
        busy: function () { return false; },
        view: function () { return sawSenderView(me, ctx.S, false); }
      };
      return me;
    },
    createReceiver: function (ctx) {
      var me = {
        state: 'waitBelow', n: 0,
        onPacket: function (p) {
          ctx.deliver(Object.assign({}, p.payload, { corrupt: p.corrupt }));
          me.n = p.payload.id + 1;
          ctx.log([p.corrupt ? ['rcvCorruptUndetected', { pkt: 'pkt' }] : ['rcv', { pkt: 'pkt' }], ['deliver', {}]],
            p.corrupt ? 'error' : 'info');
          ctx.fire('rcv');
        },
        onTimeout: function () {},
        view: function () { return sawReceiverView(me, ctx.S, false); }
      };
      return me;
    },
    fsm: {
      S: { kind: 'graph', w: 300, h: 190,
        states: [{ id: 'waitCall', x: 150, y: 110, label: 'Wait for\ncall from\nabove', init: 'left' }],
        trans: [{ id: 'send', from: 'waitCall', to: 'waitCall', loop: 'top', short: 'rdt_send(data)',
          ev: 'rdt_send(data)', act: 'packet = make_pkt(data)\nudt_send(packet)' }] },
      R: { kind: 'graph', w: 300, h: 190,
        states: [{ id: 'waitBelow', x: 150, y: 110, label: 'Wait for\ncall from\nbelow', init: 'left' }],
        trans: [{ id: 'rcv', from: 'waitBelow', to: 'waitBelow', loop: 'top', short: 'rdt_rcv(packet)',
          ev: 'rdt_rcv(packet)', act: 'extract(packet, data)\ndeliver_data(data)' }] }
    }
  };

  /* ---------- rdt2.0 ---------- */

  var rdt20 = {
    id: 'rdt20', family: 'rdt', slides: '24–25',
    channel: { loss: false, corrupt: true, corruptAck: false },
    settings: [],
    defaults: { app: 'saturated' },
    createSender: function (ctx) {
      var me = {
        state: 'waitCall', n: 0, sndpkt: null,
        rdtSend: function (payload) {
          if (me.state !== 'waitCall') return false;
          me.sndpkt = data(ctx.S, me.n, payload, false);
          ctx.send(me.sndpkt);
          me.state = 'waitAckNak';
          ctx.log([['send', { pkt: 'pkt' }]]);
          ctx.fire('send');
          return true;
        },
        onPacket: function (p) {
          if (me.state !== 'waitAckNak') return;
          if (p.corrupt) {
            // Not covered by the rdt2.0 FSM: the naive fix (retransmit) is what
            // motivates rdt2.1 - the receiver cannot detect the duplicate.
            ctx.send(Object.assign({}, me.sndpkt, { retx: true }));
            ctx.log([['rcvCorrupt', { pkt: 'ACK/NAK' }], ['garbledNaive', {}], ['resend', { pkt: 'pkt' }]], 'warn');
            ctx.fire('garbled');
          } else if (p.kind === 'nak') {
            ctx.send(Object.assign({}, me.sndpkt, { retx: true }));
            ctx.log([['rcv', { pkt: 'NAK' }], ['resend', { pkt: 'pkt' }]], 'warn');
            ctx.fire('nak');
          } else {
            me.state = 'waitCall';
            me.n++;
            ctx.log([['rcv', { pkt: 'ACK' }]]);
            ctx.fire('ack');
          }
        },
        onTimeout: function () {},
        busy: function () { return me.state !== 'waitCall'; },
        view: function () { return sawSenderView(me, ctx.S, false); }
      };
      return me;
    },
    createReceiver: function (ctx) {
      var me = {
        state: 'waitBelow', n: 0,
        onPacket: function (p) {
          if (p.corrupt) {
            ctx.send(ctl('nak', undefined, me.n));
            ctx.log([['rcvCorrupt', { pkt: 'pkt' }], ['send', { pkt: 'NAK' }]], 'warn');
            ctx.fire('corrupt');
          } else {
            ctx.deliver(p.payload);
            me.n = p.payload.id + 1;
            ctx.send(ctl('ack', undefined, p.payload.id));
            ctx.log([['rcv', { pkt: 'pkt' }], ['deliver', {}], ['send', { pkt: 'ACK' }]]);
            ctx.fire('ok');
          }
        },
        onTimeout: function () {},
        view: function () { return sawReceiverView(me, ctx.S, false); }
      };
      return me;
    },
    fsm: {
      S: { kind: 'graph', w: 420, h: 220,
        states: [
          { id: 'waitCall', x: 110, y: 115, label: 'Wait for\ncall from\nabove', init: 'left' },
          { id: 'waitAckNak', x: 290, y: 115, label: 'Wait for\nACK or\nNAK' }],
        trans: [
          { id: 'send', from: 'waitCall', to: 'waitAckNak', bend: -45, short: 'rdt_send(data)',
            ev: 'rdt_send(data)', act: 'sndpkt = make_pkt(data, checksum)\nudt_send(sndpkt)' },
          { id: 'nak', from: 'waitAckNak', to: 'waitAckNak', loop: 'right', short: 'isNAK',
            ev: 'rdt_rcv(rcvpkt) && isNAK(rcvpkt)', act: 'udt_send(sndpkt)' },
          { id: 'ack', from: 'waitAckNak', to: 'waitCall', bend: -45, short: 'isACK',
            ev: 'rdt_rcv(rcvpkt) && isACK(rcvpkt)', act: 'Λ' },
          { id: 'garbled', from: 'waitAckNak', to: 'waitAckNak', loop: 'bottom', short: 'corrupt? (undefined!)', note: true,
            ev: 'rdt_rcv(rcvpkt) && corrupt(rcvpkt)', act: 'not specified in rdt2.0!\nnaive: udt_send(sndpkt)\n→ receiver cannot detect duplicates' }] },
      R: { kind: 'graph', w: 300, h: 220,
        states: [{ id: 'waitBelow', x: 150, y: 110, label: 'Wait for\ncall from\nbelow', init: 'left' }],
        trans: [
          { id: 'corrupt', from: 'waitBelow', to: 'waitBelow', loop: 'top', short: 'corrupt',
            ev: 'rdt_rcv(rcvpkt) && corrupt(rcvpkt)', act: 'udt_send(NAK)' },
          { id: 'ok', from: 'waitBelow', to: 'waitBelow', loop: 'bottom', short: 'notcorrupt',
            ev: 'rdt_rcv(rcvpkt) && notcorrupt(rcvpkt)', act: 'extract(rcvpkt, data)\ndeliver_data(data)\nudt_send(ACK)' }] }
    }
  };

  /* ---------- alternating-bit senders (rdt2.1 / 2.2 / 3.0) ---------- */

  /**
   * variant: '21' (ACK/NAK without seq#), '22' (ACK with seq#), '30' (2.2 + timer)
   */
  function abSender(variant) {
    return function (ctx) {
      var S = ctx.S;
      var me = {
        state: 'waitCall0', n: 0, sndpkt: null,
        bit: function () { return S.wire(me.n); },
        rdtSend: function (payload) {
          var b = me.bit();
          if (me.state !== 'waitCall' + b) return false;
          me.sndpkt = data(S, me.n, payload, true);
          ctx.send(me.sndpkt);
          if (variant === '30') ctx.startTimer('t', ctx.cfg.timeout, 'timer');
          me.state = 'waitAck' + b;
          ctx.log([['send', { pkt: 'pkt' + b }]]);
          ctx.fire('send' + b);
          return true;
        },
        onPacket: function (p) {
          var b = me.bit();
          var label = p.kind === 'nak' ? 'NAK' : 'ACK' + (p.ack !== undefined ? p.ack : '');
          if (me.state === 'waitCall' + b) {
            // rdt3.0: late/duplicate ACK while waiting for data from above
            ctx.log([['rcv', { pkt: label }], ['ignored', {}]], 'muted');
            ctx.fire('idle' + b);
            return;
          }
          var good;
          if (variant === '21') good = !p.corrupt && p.kind === 'ack';
          else good = !p.corrupt && p.ack === b;
          if (good) {
            if (variant === '30') ctx.stopTimer('t');
            me.n++;
            me.state = 'waitCall' + me.bit();
            ctx.log([['rcv', { pkt: label }]]);
            ctx.fire('ack' + b);
            return;
          }
          var what = p.corrupt ? ['rcvCorrupt', { pkt: variant === '21' ? 'ACK/NAK' : 'ACK' }] : ['rcv', { pkt: label }];
          if (variant === '30') {
            ctx.log([what, ['ignored', {}]], 'muted');
            ctx.fire('ign' + b);
          } else {
            ctx.send(Object.assign({}, me.sndpkt, { retx: true }));
            ctx.log([what, ['resend', { pkt: 'pkt' + b }]], 'warn');
            ctx.fire('retx' + b);
          }
        },
        onTimeout: function () {
          var b = me.bit();
          ctx.send(Object.assign({}, me.sndpkt, { retx: true }));
          ctx.startTimer('t', ctx.cfg.timeout, 'timer');
          ctx.log([['timeout', { what: 'pkt' + b }], ['resend', { pkt: 'pkt' + b }]], 'warn');
          ctx.fire('timeout' + b);
        },
        busy: function () { return me.state.indexOf('waitAck') === 0; },
        view: function () { return sawSenderView(me, S, true); }
      };
      return me;
    };
  }

  function abReceiver(variant) {
    return function (ctx) {
      var S = ctx.S;
      var me = {
        state: 'waitData0', n: 0,
        onPacket: function (p) {
          var e = S.wire(me.n);
          var label = 'pkt' + p.seq;
          if (!p.corrupt && p.seq === e) {
            ctx.deliver(p.payload);
            var ack = variant === '21' ? ctl('ack', undefined, me.n) : ctl('ack', e, me.n);
            ctx.send(ack);
            me.n++;
            me.state = 'waitData' + S.wire(me.n);
            ctx.log([['rcv', { pkt: label }], ['deliver', {}], ['send', { pkt: ack.label }]]);
            ctx.fire('ok' + e);
            return;
          }
          if (variant === '21') {
            if (p.corrupt) {
              ctx.send(ctl('nak', undefined, me.n));
              ctx.log([['rcvCorrupt', { pkt: 'pkt' }], ['send', { pkt: 'NAK' }]], 'warn');
              ctx.fire('corrupt' + e);
            } else {
              ctx.send(ctl('ack', undefined, me.n - 1));
              ctx.log([['rcv', { pkt: label }], ['detectDup', {}], ['send', { pkt: 'ACK' }]], 'muted');
              ctx.fire('dup' + e);
            }
            return;
          }
          // rdt2.2 / 3.0: re-send ACK for the last correctly received packet
          var last = ctl('ack', S.wire(me.n - 1), me.n - 1);
          ctx.send(last);
          ctx.log([p.corrupt ? ['rcvCorrupt', { pkt: 'pkt' }] : ['rcv', { pkt: label }],
            p.corrupt ? ['discard', {}] : ['detectDup', {}], ['send', { pkt: last.label }]], 'muted');
          ctx.fire('else' + e);
        },
        onTimeout: function () {},
        view: function () { return sawReceiverView(me, S, true); }
      };
      return me;
    };
  }

  /* ---------- FSM layouts ---------- */

  // Sender: four states in a square, as on slides 27 and 33.
  var abStates = [
    { id: 'waitCall0', x: 90, y: 70, label: 'Wait for\ncall 0\nfrom above', init: 'left' },
    { id: 'waitAck0', x: 330, y: 70, label: 'Wait for\nACK 0' },
    { id: 'waitCall1', x: 330, y: 260, label: 'Wait for\ncall 1\nfrom above' },
    { id: 'waitAck1', x: 90, y: 260, label: 'Wait for\nACK 1' }
  ];

  function abSenderFsm(variant) {
    var t = [];
    [0, 1].forEach(function (b) {
      var call = 'waitCall' + b, wack = 'waitAck' + b, nextCall = 'waitCall' + (1 - b);
      var timer = variant === '30' ? '\nstart_timer' : '';
      t.push({ id: 'send' + b, from: call, to: wack, short: 'rdt_send(data)',
        ev: 'rdt_send(data)', act: 'sndpkt = make_pkt(' + b + ', data, checksum)\nudt_send(sndpkt)' + timer });
      if (variant === '21') {
        t.push({ id: 'retx' + b, from: wack, to: wack, loop: b ? 'left' : 'right', short: 'corrupt ∨ NAK',
          ev: 'rdt_rcv(rcvpkt) &&\n(corrupt(rcvpkt) || isNAK(rcvpkt))', act: 'udt_send(sndpkt)' });
        t.push({ id: 'ack' + b, from: wack, to: nextCall, short: 'ACK',
          ev: 'rdt_rcv(rcvpkt) && notcorrupt(rcvpkt)\n&& isACK(rcvpkt)', act: 'Λ' });
      } else if (variant === '22') {
        t.push({ id: 'retx' + b, from: wack, to: wack, loop: b ? 'left' : 'right', short: 'corrupt ∨ ACK' + (1 - b),
          ev: 'rdt_rcv(rcvpkt) &&\n(corrupt(rcvpkt) || isACK(rcvpkt, ' + (1 - b) + '))', act: 'udt_send(sndpkt)' });
        t.push({ id: 'ack' + b, from: wack, to: nextCall, short: 'ACK' + b,
          ev: 'rdt_rcv(rcvpkt) && notcorrupt(rcvpkt)\n&& isACK(rcvpkt, ' + b + ')', act: 'Λ' });
      } else {
        t.push({ id: 'ign' + b, from: wack, to: wack, loop: b ? 'bottom' : 'top', short: 'corrupt ∨ ACK' + (1 - b),
          ev: 'rdt_rcv(rcvpkt) &&\n(corrupt(rcvpkt) || isACK(rcvpkt, ' + (1 - b) + '))', act: 'Λ' });
        t.push({ id: 'timeout' + b, from: wack, to: wack, loop: b ? 'left' : 'right', short: 'timeout',
          ev: 'timeout', act: 'udt_send(sndpkt)\nstart_timer' });
        t.push({ id: 'ack' + b, from: wack, to: nextCall, short: 'ACK' + b,
          ev: 'rdt_rcv(rcvpkt) && notcorrupt(rcvpkt)\n&& isACK(rcvpkt, ' + b + ')', act: 'stop_timer' });
        t.push({ id: 'idle' + b, from: call, to: call, loop: b ? 'bottom' : 'top', short: 'rdt_rcv',
          ev: 'rdt_rcv(rcvpkt)', act: 'Λ' });
      }
    });
    return { kind: 'graph', w: 420, h: 320, states: abStates, trans: t };
  }

  var rcvStates = [
    { id: 'waitData0', x: 110, y: 120, label: 'Wait for\n0 from\nbelow', init: 'top' },
    { id: 'waitData1', x: 310, y: 120, label: 'Wait for\n1 from\nbelow' }
  ];

  function abReceiverFsm(variant) {
    var t = [];
    [0, 1].forEach(function (b) {
      var st = 'waitData' + b, other = 'waitData' + (1 - b);
      var ackText = variant === '21' ? 'sndpkt = make_pkt(ACK, chksum)' : 'sndpkt = make_pkt(ACK, ' + b + ', chksum)';
      t.push({ id: 'ok' + b, from: st, to: other, bend: b ? -40 : -40, short: 'seq ' + b + ' ok',
        ev: 'rdt_rcv(rcvpkt) && notcorrupt(rcvpkt)\n&& has_seq' + b + '(rcvpkt)',
        act: 'extract(rcvpkt, data)\ndeliver_data(data)\n' + ackText + '\nudt_send(sndpkt)' });
      if (variant === '21') {
        t.push({ id: 'corrupt' + b, from: st, to: st, loop: b ? 'upright' : 'upleft', short: 'corrupt',
          ev: 'rdt_rcv(rcvpkt) && corrupt(rcvpkt)', act: 'sndpkt = make_pkt(NAK, chksum)\nudt_send(sndpkt)' });
        t.push({ id: 'dup' + b, from: st, to: st, loop: b ? 'downright' : 'downleft', short: 'seq ' + (1 - b) + ' (dup)',
          ev: 'rdt_rcv(rcvpkt) && notcorrupt(rcvpkt)\n&& has_seq' + (1 - b) + '(rcvpkt)', act: 'sndpkt = make_pkt(ACK, chksum)\nudt_send(sndpkt)' });
      } else {
        t.push({ id: 'else' + b, from: st, to: st, loop: b ? 'right' : 'left', short: 'corrupt ∨ seq ' + (1 - b),
          ev: 'rdt_rcv(rcvpkt) &&\n(corrupt(rcvpkt) || has_seq' + (1 - b) + '(rcvpkt))', act: 'udt_send(sndpkt)   // last ACK' });
      }
    });
    return { kind: 'graph', w: 420, h: 240, states: rcvStates, trans: t };
  }

  function abProtocol(variant, id, slides, channel, defaults) {
    return {
      id: id, family: 'rdt', slides: slides, fixedK: 1,
      channel: channel,
      settings: variant === '30' ? ['timeout'] : [],
      defaults: defaults,
      createSender: abSender(variant),
      createReceiver: abReceiver(variant),
      fsm: { S: abSenderFsm(variant), R: abReceiverFsm(variant) }
    };
  }

  RDT.protocols.rdt10 = rdt10;
  RDT.protocols.rdt20 = rdt20;
  RDT.protocols.rdt21 = abProtocol('21', 'rdt21', '26–28', { loss: false, corrupt: true }, { app: 'saturated' });
  RDT.protocols.rdt22 = abProtocol('22', 'rdt22', '29–30', { loss: false, corrupt: true }, { app: 'saturated' });
  RDT.protocols.rdt30 = abProtocol('30', 'rdt30', '32–36', { loss: true, corrupt: true }, { app: 'saturated', timeout: 3000 });
})(globalThis.RDT = globalThis.RDT || {});
