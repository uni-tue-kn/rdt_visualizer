/*
 * TCP connection management (slides 74-78): three-way handshake, data,
 * connection teardown with TIME_WAIT, and "connection refused" (RST) when the
 * server is not listening. The client is the "sender" side, the server the
 * "receiver" side of the simulator. Lost or corrupted segments are retransmitted
 * after a timeout, which shows why SYN_RCVD and TIME_WAIT exist.
 *
 * Segments carry flags {syn, ack, fin, rst}; seq/ack are byte sequence numbers
 * starting at a random initial sequence number (ISN) on each side.
 */
(function (RDT) {
  'use strict';

  var DATA_LEN = 100;

  function seg(flags, seq, ack, extra) {
    var names = [];
    if (flags.syn) names.push('SYN');
    if (flags.fin) names.push('FIN');
    if (flags.rst) names.push('RST');
    if (flags.data) names.push('data');
    if (flags.ack && (flags.syn || !names.length)) names.push('ACK');
    var name = names.join('');                       // SYN, SYNACK, ACK, FIN, data, RST
    var label = name;
    if (seq !== undefined && !(flags.ack && !flags.syn && !flags.fin && !flags.data)) label += ' seq=' + seq;
    if (flags.ack) label += ' ack=' + ack;
    return Object.assign({ seq: seq, ack: ack, flags: flags, key: name, label: label }, extra || {});
  }

  function isn(ctx) { return 1000 + Math.floor(ctx.rng() * 9000); }

  /* ---------- client ---------- */

  function createClient(ctx) {
    var me = {
      state: 'CLOSED',
      isn: isn(ctx),
      seq: 0,          // next sequence number to send
      rcvNext: 0,      // next byte expected from the server
      last: null,      // last segment sent that may need retransmission
      dataOut: null,

      send: function (flags, extra) {
        var p = seg(flags, me.seq, me.rcvNext, extra);
        p.kind = 'data';
        ctx.send(p);
        return p;
      },

      enter: function (s, parts, trans, level) {
        me.state = s;
        parts.push(['enter', { s: s }]);
        ctx.log(parts, level);
        ctx.fire(trans);
      },

      can: function (name) {
        if (name === 'connect') return me.state === 'CLOSED';
        if (name === 'send') return me.state === 'ESTABLISHED' && !me.dataOut;
        if (name === 'close') return me.state === 'ESTABLISHED' && !me.dataOut;
        return false;
      },

      action: function (name) {
        if (name === 'connect') {
          me.seq = me.isn;
          me.last = me.send({ syn: true });
          me.seq = me.isn + 1;
          ctx.startTimer('rtx', ctx.cfg.timeout, 'SYN');
          me.enter('SYN_SENT', [['app', { call: 'connect()' }], ['send', { pkt: me.last.label }]], 'connect');
        } else if (name === 'close') {
          me.last = me.send({ fin: true, ack: true });
          me.seq += 1;
          ctx.startTimer('rtx', ctx.cfg.timeout, 'FIN');
          me.enter('FIN_WAIT_1', [['app', { call: 'close()' }], ['send', { pkt: me.last.label }]], 'close');
        }
      },

      /* data from the application: one segment at a time, retransmitted on timeout */
      rdtSend: function (payload) {
        if (me.state !== 'ESTABLISHED' || me.dataOut) return false;
        var p = me.send({ ack: true, data: true }, { len: DATA_LEN, payload: payload, sub: DATA_LEN + ' B' });
        me.dataOut = { seq: me.seq, payload: payload };
        me.last = p;
        me.seq += DATA_LEN;
        ctx.startTimer('rtx', ctx.cfg.timeout, 'data');
        ctx.log([['app', { call: 'send()' }], ['send', { pkt: p.label }]]);
        ctx.fire('data');
        return true;
      },

      onPacket: function (p) {
        var f = p.flags;
        var name = seg(f, p.seq, p.ack).key;
        var rcv = ['rcv', { pkt: name }];
        if (p.corrupt) {
          ctx.log([['rcvCorrupt', { pkt: 'segment' }], ['discard', {}]], 'muted');
          return;
        }
        var s = me.state;
        if (s === 'SYN_SENT') {
          if (f.rst) {
            ctx.stopTimer('rtx');
            me.enter('CLOSED', [rcv, ['refused', {}]], 'rst', 'error');
          } else if (f.syn && f.ack && p.ack === me.isn + 1) {
            ctx.stopTimer('rtx');
            me.rcvNext = p.seq + 1;
            var a = me.send({ ack: true });
            me.enter('ESTABLISHED', [rcv, ['send', { pkt: a.label }]], 'synack');
          }
          return;
        }
        if (s === 'ESTABLISHED') {
          if (f.syn && f.ack) {           // our ACK of the handshake was lost
            var a2 = me.send({ ack: true });
            ctx.log([rcv, ['detectDup', {}], ['send', { pkt: a2.label }]], 'muted');
            ctx.fire('dupSynack');
          } else if (me.dataOut && f.ack && p.ack >= me.seq) {
            ctx.stopTimer('rtx');
            me.dataOut = null;
            ctx.log([['rcv', { pkt: 'ACK ack=' + p.ack }]]);
            ctx.fire('dataAck');
          } else {
            ctx.log([['rcv', { pkt: 'ACK ack=' + p.ack }], ['ignored', {}]], 'muted');
          }
          return;
        }
        if (s === 'FIN_WAIT_1') {
          if (f.fin) {                     // server's FIN also ACKs our FIN
            ctx.stopTimer('rtx');
            me.rcvNext = p.seq + 1;
            var a3 = me.send({ ack: true });
            ctx.startTimer('tw', ctx.cfg.timeWait, 'TIME_WAIT');
            me.enter('TIME_WAIT', [rcv, ['send', { pkt: a3.label }]], 'finack');
          } else if (f.ack && p.ack === me.seq) {
            ctx.stopTimer('rtx');
            me.enter('FIN_WAIT_2', [['rcv', { pkt: 'ACK ack=' + p.ack }]], 'ack');
          }
          return;
        }
        if (s === 'FIN_WAIT_2' && f.fin) {
          me.rcvNext = p.seq + 1;
          var a4 = me.send({ ack: true });
          ctx.startTimer('tw', ctx.cfg.timeWait, 'TIME_WAIT');
          me.enter('TIME_WAIT', [rcv, ['send', { pkt: a4.label }]], 'fin');
          return;
        }
        if (s === 'TIME_WAIT' && f.fin) {  // our last ACK was lost: ACK the FIN again
          var a5 = me.send({ ack: true });
          ctx.startTimer('tw', ctx.cfg.timeWait, 'TIME_WAIT');
          ctx.log([rcv, ['detectDup', {}], ['send', { pkt: a5.label }]], 'warn');
          ctx.fire('twFin');
          return;
        }
        ctx.log([rcv, ['ignored', {}]], 'muted');
      },

      onTimeout: function (key) {
        if (key === 'tw') {
          me.enter('CLOSED', [['twOver', {}]], 'twOver');
          return;
        }
        var p = Object.assign({}, me.last, { retx: true });
        ctx.send(p);
        ctx.startTimer('rtx', ctx.cfg.timeout, me.last.key);
        ctx.log([['timeout', { what: me.last.key }], ['resend', { pkt: me.last.label }]], 'warn');
        ctx.fire('rtx' + me.state);
      },

      view: function () {
        return { vars: [['state', me.state], ['seq', me.seq || '–'], ['ack', me.rcvNext || '–']] };
      },

      busy: function () { return false; }
    };
    return me;
  }

  /* ---------- server ---------- */

  function createServer(ctx) {
    var me = {
      state: 'CLOSED',
      isn: isn(ctx),
      seq: 0,
      rcvNext: 0,
      last: null,

      send: function (flags, extra) {
        var p = seg(flags, me.seq, me.rcvNext, extra);
        p.kind = 'ack';
        ctx.send(p);
        return p;
      },

      enter: function (s, parts, trans, level) {
        me.state = s;
        parts.push(['enter', { s: s }]);
        ctx.log(parts, level);
        ctx.fire(trans);
      },

      can: function (name) {
        if (name === 'listen') return me.state === 'CLOSED';
        if (name === 'close') return me.state === 'CLOSE_WAIT';
        return false;
      },

      action: function (name) {
        if (name === 'listen') {
          me.enter('LISTEN', [['app', { call: 'listen()' }]], 'listen');
        } else if (name === 'close') {
          ctx.stopTimer('app');
          me.last = me.send({ fin: true, ack: true });
          me.seq += 1;
          ctx.startTimer('rtx', ctx.cfg.timeout, 'FIN');
          me.enter('LAST_ACK', [['app', { call: 'close()' }], ['send', { pkt: me.last.label }]], 'close');
        }
      },

      onPacket: function (p) {
        var f = p.flags;
        var name = seg(f, p.seq, p.ack).key;
        var rcv = ['rcv', { pkt: name }];
        if (p.corrupt) {
          ctx.log([['rcvCorrupt', { pkt: 'segment' }], ['discard', {}]], 'muted');
          return;
        }
        var s = me.state;
        if (s === 'CLOSED') {
          if (f.syn) {                     // nobody listens on this port
            var r = me.send({ rst: true, ack: true }, {});
            r.label = 'RST';
            ctx.log([rcv, ['portClosed', {}], ['send', { pkt: 'RST' }]], 'warn');
            ctx.fire('rst');
          }
          return;
        }
        if (s === 'LISTEN' && f.syn) {
          me.rcvNext = p.seq + 1;
          me.seq = me.isn;
          me.last = me.send({ syn: true, ack: true });
          me.seq = me.isn + 1;
          ctx.startTimer('rtx', ctx.cfg.timeout, 'SYNACK');
          me.enter('SYN_RCVD', [rcv, ['send', { pkt: me.last.label }]], 'syn');
          return;
        }
        if (s === 'SYN_RCVD') {
          if (f.syn) {                     // client retransmitted its SYN
            ctx.send(Object.assign({}, me.last, { retx: true }));
            ctx.log([rcv, ['detectDup', {}], ['resend', { pkt: me.last.label }]], 'muted');
            ctx.fire('dupSyn');
            return;
          }
          if (f.ack && p.ack === me.seq) {
            ctx.stopTimer('rtx');
            me.state = 'ESTABLISHED';
            ctx.log([['rcv', { pkt: 'ACK ack=' + p.ack }], ['enter', { s: 'ESTABLISHED' }]]);
            ctx.fire('ack');
            if (!f.data) return;           // data may piggyback the handshake ACK
            s = 'ESTABLISHED';
          } else {
            return;
          }
        }
        if (s === 'ESTABLISHED') {
          if (f.data) {
            if (p.seq === me.rcvNext) {
              ctx.deliver(p.payload);
              me.rcvNext += p.len;
              var a = me.send({ ack: true });
              ctx.log([['rcv', { pkt: 'data seq=' + p.seq }], ['deliver', {}], ['send', { pkt: a.label }]]);
              ctx.fire('data');
            } else {
              var d = me.send({ ack: true });
              ctx.log([['rcv', { pkt: 'data seq=' + p.seq }], ['detectDup', {}], ['send', { pkt: d.label }]], 'muted');
              ctx.fire('data');
            }
          } else if (f.fin) {
            me.rcvNext = p.seq + 1;
            var a2 = me.send({ ack: true });
            if (ctx.cfg.serverAutoClose) ctx.startTimer('app', ctx.cfg.serverCloseDelay, 'close()');
            me.enter('CLOSE_WAIT', [rcv, ['send', { pkt: a2.label }]], 'fin');
          }
          return;
        }
        if ((s === 'CLOSE_WAIT' || s === 'LAST_ACK') && f.fin) {   // our ACK got lost
          var a3 = me.send({ ack: true });
          ctx.log([rcv, ['detectDup', {}], ['send', { pkt: a3.label }]], 'muted');
          ctx.fire('dupFin');
          return;
        }
        if (s === 'LAST_ACK' && f.ack && p.ack === me.seq) {
          ctx.stopTimer('rtx');
          me.enter('CLOSED', [['rcv', { pkt: 'ACK ack=' + p.ack }]], 'lastAck');
        }
      },

      onTimeout: function (key) {
        if (key === 'app') { me.action('close'); return; }
        var p = Object.assign({}, me.last, { retx: true });
        ctx.send(p);
        ctx.startTimer('rtx', ctx.cfg.timeout, me.last.key);
        ctx.log([['timeout', { what: me.last.key }], ['resend', { pkt: me.last.label }]], 'warn');
        ctx.fire('rtx' + me.state);
      },

      view: function () {
        return { vars: [['state', me.state], ['seq', me.seq || '–'], ['ack', me.rcvNext || '–']] };
      }
    };
    return me;
  }

  /* ---------- FSM layouts (slides 77 / 78) ---------- */

  function ring(names) {
    var pos = [[250, 40], [440, 130], [440, 250], [250, 340], [60, 250], [60, 130]];
    return names.map(function (n, i) { return { id: n, x: pos[i][0], y: pos[i][1], label: n, init: i === 0 ? 'left' : undefined }; });
  }

  var clientFsm = {
    kind: 'graph', shape: 'rect',
    states: ring(['CLOSED', 'SYN_SENT', 'ESTABLISHED', 'FIN_WAIT_1', 'FIN_WAIT_2', 'TIME_WAIT']),
    trans: [
      { id: 'connect', from: 'CLOSED', to: 'SYN_SENT', bend: -34, short: 'connect() / send SYN',
        ev: 'client application initiates a TCP connection', act: 'send SYN' },
      { id: 'synack', from: 'SYN_SENT', to: 'ESTABLISHED', side: 1, short: 'rcv SYNACK / send ACK',
        ev: 'receive SYN & ACK', act: 'send ACK' },
      { id: 'close', from: 'ESTABLISHED', to: 'FIN_WAIT_1', bend: -34, short: 'close() / send FIN',
        ev: 'client application initiates close connection', act: 'send FIN' },
      { id: 'ack', from: 'FIN_WAIT_1', to: 'FIN_WAIT_2', bend: -34, short: 'rcv ACK',
        ev: 'receive ACK', act: 'send nothing' },
      { id: 'fin', from: 'FIN_WAIT_2', to: 'TIME_WAIT', side: 1, short: 'rcv FIN / send ACK',
        ev: 'receive FIN', act: 'send ACK' },
      { id: 'twOver', from: 'TIME_WAIT', to: 'CLOSED', bend: -34, short: 'wait 30 s',
        ev: 'wait 30 seconds', act: '–' },
      { id: 'finack', from: 'FIN_WAIT_1', to: 'TIME_WAIT', short: 'FIN+ACK', note: true,
        ev: 'receive FIN that also ACKs our FIN (separate ACK lost)', act: 'send ACK' },
      { id: 'rst', from: 'SYN_SENT', to: 'CLOSED', bend: 55, side: 1, short: 'rcv RST', note: true,
        ev: 'receive RST (no server listening)', act: 'connection refused' },
      { id: 'rtxSYN_SENT', from: 'SYN_SENT', to: 'SYN_SENT', loop: 'right', short: 'timeout', note: true,
        ev: 'timeout', act: 'resend SYN' },
      { id: 'dupSynack', from: 'ESTABLISHED', to: 'ESTABLISHED', loop: 'right', short: 'dup SYNACK', note: true,
        ev: 'receive SYNACK again (our ACK was lost)', act: 'send ACK' },
      { id: 'rtxFIN_WAIT_1', from: 'FIN_WAIT_1', to: 'FIN_WAIT_1', loop: 'bottom', short: 'timeout', note: true,
        ev: 'timeout', act: 'resend FIN' },
      { id: 'twFin', from: 'TIME_WAIT', to: 'TIME_WAIT', loop: 'left', short: 'dup FIN', note: true,
        ev: 'receive FIN again (our last ACK was lost)', act: 'send ACK, restart TIME_WAIT' }
    ]
  };

  var serverFsm = {
    kind: 'graph', shape: 'rect',
    states: ring(['CLOSED', 'LISTEN', 'SYN_RCVD', 'ESTABLISHED', 'CLOSE_WAIT', 'LAST_ACK']),
    trans: [
      { id: 'listen', from: 'CLOSED', to: 'LISTEN', bend: -34, short: 'listen()',
        ev: 'server application creates a listen socket', act: '–' },
      { id: 'syn', from: 'LISTEN', to: 'SYN_RCVD', side: 1, short: 'rcv SYN / send SYNACK',
        ev: 'receive SYN', act: 'send SYN & ACK' },
      { id: 'ack', from: 'SYN_RCVD', to: 'ESTABLISHED', bend: -34, short: 'rcv ACK',
        ev: 'receive ACK', act: 'send nothing' },
      { id: 'fin', from: 'ESTABLISHED', to: 'CLOSE_WAIT', bend: -34, short: 'rcv FIN / send ACK',
        ev: 'receive FIN', act: 'send ACK' },
      { id: 'close', from: 'CLOSE_WAIT', to: 'LAST_ACK', side: 1, short: 'close() / send FIN',
        ev: 'server application closes', act: 'send FIN' },
      { id: 'lastAck', from: 'LAST_ACK', to: 'CLOSED', bend: -34, short: 'rcv ACK',
        ev: 'receive ACK', act: 'send nothing' },
      { id: 'rst', from: 'CLOSED', to: 'CLOSED', loop: 'top', short: 'SYN / RST', note: true,
        ev: 'receive SYN while not listening', act: 'send RST (port closed)' },
      { id: 'rtxSYN_RCVD', from: 'SYN_RCVD', to: 'SYN_RCVD', loop: 'downright', short: 'timeout', note: true,
        ev: 'timeout', act: 'resend SYNACK' },
      { id: 'dupSyn', from: 'SYN_RCVD', to: 'SYN_RCVD', loop: 'upright', short: 'dup SYN', note: true,
        ev: 'receive SYN again', act: 'resend SYNACK' },
      { id: 'data', from: 'ESTABLISHED', to: 'ESTABLISHED', loop: 'bottom', short: 'data', note: true,
        ev: 'receive data', act: 'deliver_data, send ACK' },
      { id: 'rtxLAST_ACK', from: 'LAST_ACK', to: 'LAST_ACK', loop: 'left', short: 'timeout', note: true,
        ev: 'timeout', act: 'resend FIN' },
      { id: 'dupFin', from: 'CLOSE_WAIT', to: 'CLOSE_WAIT', loop: 'left', short: 'dup FIN', note: true,
        ev: 'receive FIN again (our ACK was lost)', act: 'send ACK' }
    ]
  };

  RDT.protocols.tcpconn = {
    id: 'tcpconn', family: 'tcp', slides: '73–79',
    channel: { loss: true, corrupt: true },
    settings: ['timeout', 'tcpconn'],
    lanes: { S: 'ui.client', R: 'ui.server' },
    noWindowView: true,
    actions: [
      { side: 'R', name: 'listen', label: 'listen()' },
      { side: 'S', name: 'connect', label: 'connect()' },
      { side: 'S', name: 'send', label: 'send()', input: 'send' },
      { side: 'S', name: 'close', label: 'close()' },
      { side: 'R', name: 'close', label: 'close()' }
    ],
    defaults: { app: 'manual', dtrans: 0, timeout: 3000, timeWait: 8000, serverAutoClose: true, serverCloseDelay: 400,
      actions: [{ t: 0, side: 'R', name: 'listen' }, { t: 300, side: 'S', name: 'connect' }] },
    createSender: createClient,
    createReceiver: createServer,
    fsm: { S: clientFsm, R: serverFsm }
  };
})(globalThis.RDT = globalThis.RDT || {});
