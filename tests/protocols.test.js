'use strict';
// Headless checks: each slide scenario must produce the event sequence of the slide figure.
const test = require('node:test');
const assert = require('node:assert');
const { RDT, run, lines, assertSubsequence } = require('./load.js');

test('every scenario runs without exceptions', () => {
  for (const sc of RDT.scenarios) run(sc.id, { until: 30000 });
});

test('rdt1.0: bit error and loss go undetected', () => {
  const sim = run('rdt10-error');
  assertSubsequence(assert, lines(sim), [
    'C: pkt lost',
    'R: rcv pkt with undetected bit error, deliver',
    'R: ERROR: corrupted data d1 delivered!',
    'R: ERROR: d4 delivered, but d3 is missing!'
  ]);
});

test('rdt2.0: NAK triggers retransmission', () => {
  const sim = run('rdt20-nak');
  assertSubsequence(assert, lines(sim), [
    'R: rcv corrupt pkt, send NAK', 'S: rcv NAK, resend pkt', 'R: rcv pkt, deliver, send ACK'
  ]);
  assert.strictEqual(sim.stats.failures, 0);
});

test('rdt2.0: corrupted ACK leads to an undetected duplicate (motivates rdt2.1)', () => {
  const sim = run('rdt20-fatal');
  assertSubsequence(assert, lines(sim), ['R: ERROR: data d0 delivered twice!']);
});

test('rdt2.1: duplicate detected via seq# 0/1', () => {
  const sim = run('rdt21-ack');
  assertSubsequence(assert, lines(sim), [
    'S: rcv corrupt ACK/NAK, resend pkt0', 'R: rcv pkt0, detect duplicate, send ACK'
  ]);
  assert.strictEqual(sim.stats.failures, 0);
  assert.strictEqual(sim.stats.delivered, 3);
});

test('rdt2.2: duplicate ACK acts as NAK', () => {
  const sim = run('rdt22');
  assertSubsequence(assert, lines(sim), [
    'R: rcv corrupt pkt, discard, send ACK0', 'S: rcv ACK0, resend pkt1', 'R: rcv pkt1, deliver, send ACK1'
  ]);
  assert.strictEqual(sim.stats.failures, 0);
});

test('rdt3.0 (a)-(d) as on slides 34/35', () => {
  assertSubsequence(assert, lines(run('rdt30-a')), [
    'S: send pkt0', 'R: rcv pkt0, deliver, send ACK0', 'S: rcv ACK0', 'S: send pkt1',
    'R: rcv pkt1, deliver, send ACK1', 'S: rcv ACK1', 'S: send pkt0'
  ]);
  assertSubsequence(assert, lines(run('rdt30-b')), [
    'S: send pkt1', 'C: pkt1 lost', 'S: pkt1 timeout, resend pkt1', 'R: rcv pkt1, deliver, send ACK1'
  ]);
  assertSubsequence(assert, lines(run('rdt30-c')), [
    'R: rcv pkt1, deliver, send ACK1', 'C: ACK1 lost', 'S: pkt1 timeout, resend pkt1',
    'R: rcv pkt1, detect duplicate, send ACK1', 'S: rcv ACK1', 'S: send pkt0'
  ]);
  const d = run('rdt30-d');
  assertSubsequence(assert, lines(d), [
    'S: pkt1 timeout, resend pkt1', 'S: rcv ACK1', 'S: send pkt0',
    'R: rcv pkt1, detect duplicate, send ACK1', 'R: rcv pkt0, deliver, send ACK0',
    'S: rcv ACK1, ignore', 'S: rcv ACK0'
  ]);
  assert.strictEqual(d.stats.failures, 0);
});

test('rdt3.0 with reordering: the alternating bit is not enough', () => {
  const d = run('rdt30-reorder-pkt');
  assertSubsequence(assert, lines(d), [
    'S: pkt0 timeout, resend pkt0', 'R: rcv pkt0, deliver, send ACK0', 'R: rcv pkt1, deliver, send ACK1',
    'R: rcv pkt0, deliver, send ACK0', 'R: ERROR: data d0 delivered twice!'
  ]);
  const a = run('rdt30-reorder-ack');
  assertSubsequence(assert, lines(a), [
    'S: pkt0 timeout, resend pkt0', 'S: send pkt0', 'C: pkt0 lost', 'S: rcv ACK0', 'S: send pkt1',
    'R: rcv pkt1, detect duplicate, send ACK1', 'R: ERROR: d4 delivered, but d2 is missing!'
  ]);
});

test('channel stays FIFO unless a delay rule allows overtaking', () => {
  const sim = run('rdt30-d');
  const acks = sim.packets.filter((p) => p.kind !== 'data').map((p) => p.tArrive);
  const sorted = (xs) => JSON.stringify([...xs].sort((x, y) => x - y));
  assert.strictEqual(JSON.stringify([...acks]), sorted(acks));
  const r = run('rdt30-reorder-pkt');
  const data = r.packets.filter((p) => p.kind === 'data').map((p) => p.tArrive);
  assert.notStrictEqual(JSON.stringify([...data]), sorted(data));
});

test('GBN in action (slide 43)', () => {
  const sim = run('gbn-action');
  assertSubsequence(assert, lines(sim), [
    'S: send pkt0', 'S: send pkt1', 'S: send pkt2', 'S: send pkt3, window full',
    'R: rcv pkt0, deliver, send ACK0', 'R: rcv pkt1, deliver, send ACK1',
    'R: rcv pkt3, discard, send ACK1',
    'S: rcv ACK0, send_base=1', 'S: send pkt4, window full',
    'S: rcv ACK1, send_base=2', 'S: send pkt5, window full',
    'R: rcv pkt4, discard, send ACK1', 'R: rcv pkt5, discard, send ACK1',
    'S: pkt2 timeout, resend pkt2, pkt3, pkt4, pkt5',
    'R: rcv pkt2, deliver, send ACK2', 'R: rcv pkt3, deliver, send ACK3'
  ]);
  assert.strictEqual(sim.stats.delivered, 6);
  assert.strictEqual(sim.stats.failures, 0);
});

test('GBN: the single timer restarts on every new ACK (slide 41), not when pkt2 is sent', () => {
  // The figure on slide 43 draws the pkt2 timeout from "send pkt2". Per the FSM, the timer is
  // restarted on "rcv ACK1" (send_base=2 != nextseqnum), so the timeout fires `timeout` ms later.
  const sim = run('gbn-action');
  const at = (txt) => sim.log.find((e) => e.side + ': ' + RDT.i18n.parts(e.parts) === txt).t;
  const sendPkt2 = at('S: send pkt2');
  const rcvAck1 = at('S: rcv ACK1, send_base=2');
  const fired = sim.timerSpans.find((sp) => sp.fired);
  assert.strictEqual(fired.t0, rcvAck1);
  assert.strictEqual(fired.tStop, rcvAck1 + sim.cfg.timeout);
  assert.ok(fired.tStop > sendPkt2 + sim.cfg.timeout);
  assert.strictEqual(at('S: pkt2 timeout, resend pkt2, pkt3, pkt4, pkt5'), rcvAck1 + sim.cfg.timeout);
});

test('GBN: duplicate ACKs do not trigger a retransmission (slide 41)', () => {
  // N=3, pkt1+pkt2 lost: ACK0 slides the window, new pkt3 is discarded and re-ACKed with ACK0.
  // The duplicate ACK0 is ignored; pkt1 is only resent on timeout.
  const sim = run({ protocol: 'gbn', N: 3, timeout: 3000,
    rules: [1, 2].map((s) => ({ dir: 'data', seq: s, nth: 1, fate: 'lose' })) }, { until: 5200 });
  assertSubsequence(assert, lines(sim), [
    'S: rcv ACK0, send_base=1', 'S: send pkt3, window full',
    'R: rcv pkt3, discard, send ACK0', 'S: rcv ACK0, duplicate ACK, no reaction',
    'S: pkt1 timeout, resend pkt1, pkt2, pkt3'
  ]);
});

test('Selective Repeat in action (slide 48)', () => {
  const sim = run('sr-action');
  assertSubsequence(assert, lines(sim), [
    'S: send pkt3, window full',
    'R: rcv pkt0, deliver pkt0, send ACK0', 'R: rcv pkt1, deliver pkt1, send ACK1',
    'R: rcv pkt3, buffer, send ACK3',
    'S: rcv ACK0, mark pkt0 as ACKed, send_base=1', 'S: send pkt4, window full',
    'S: rcv ACK1, mark pkt1 as ACKed, send_base=2', 'S: send pkt5, window full',
    'S: pkt2 timeout, resend pkt2',
    'S: rcv ACK3, mark pkt3 as ACKed',
    'R: rcv pkt4, buffer, send ACK4', 'R: rcv pkt5, buffer, send ACK5',
    'R: rcv pkt2, deliver pkt2,pkt3,pkt4,pkt5, send ACK2'
  ]);
  // only pkt2 is retransmitted
  assert.strictEqual(sim.stats.retx, 1);
  assert.strictEqual(sim.stats.failures, 0);
});

test('SR cycling sequence numbers (slide 49)', () => {
  const ok = run('sr-cycle-ok');
  assert.strictEqual(ok.stats.failures, 0);
  assert.strictEqual(ok.stats.delivered, 5);
  const bad = run('sr-cycle-bad');
  assertSubsequence(assert, lines(bad), [
    'S: pkt0 timeout, resend pkt0',
    'R: rcv pkt0, buffer, send ACK0',
    'R: ERROR: pkt0 carrying data d0 accepted as d4!'
  ]);
  // with 2N sequence numbers the same scenario works
  const fixed = run('sr-cycle-bad', { cfg: { k: 3 } });
  assert.strictEqual(fixed.stats.failures, 0);
});

test('GBN with N = 2^k accepts an old packet as new', () => {
  const sim = run('gbn-seq');
  assertSubsequence(assert, lines(sim), ['R: rcv pkt0, deliver, send ACK0', 'R: ERROR: data d0 delivered twice!']);
  assert.strictEqual(run('gbn-seq', { cfg: { N: 3 } }).stats.failures, 0);
});

test('SR sender ignores ACKs outside its window', () => {
  const sim = run({ protocol: 'sr', N: 2, timeout: 2100, limit: 2, delay: 1000, dtrans: 250 });
  assertSubsequence(assert, lines(sim), [
    'S: pkt0 timeout, resend pkt0', 'S: rcv ACK0, mark pkt0 as ACKed, send_base=1',
    'R: rcv pkt0, already delivered, send ACK0', 'S: rcv ACK0, outside window, ignore'
  ]);
});

/* TCP is disabled for now:

test('TCP connection: handshake, data and teardown (slides 75-77)', () => {
  const sim = run('conn-normal');
  const l = lines(sim);
  assertSubsequence(assert, l, [
    'R: listen(), → LISTEN',
    'S: connect(), send SYN seq=6643, → SYN_SENT',
    'R: rcv SYN, send SYNACK seq=1024 ack=6644, → SYN_RCVD',
    'S: rcv SYNACK, send ACK ack=1025, → ESTABLISHED',
    'R: rcv ACK ack=1025, → ESTABLISHED',
    'R: rcv data seq=6644, deliver, send ACK ack=6744',
    'S: close(), send FIN seq=6744 ack=1025, → FIN_WAIT_1',
    'R: rcv FIN, send ACK ack=6745, → CLOSE_WAIT',
    'R: close(), send FIN seq=1025 ack=6745, → LAST_ACK',
    'S: rcv ACK ack=6745, → FIN_WAIT_2',
    'S: rcv FIN, send ACK ack=1026, → TIME_WAIT',
    'R: rcv ACK ack=1026, → CLOSED',
    'S: TIME_WAIT expired, → CLOSED'
  ]);
  assert.strictEqual(sim.sender.state, 'CLOSED');
  assert.strictEqual(sim.receiver.state, 'CLOSED');
  assert.strictEqual(sim.stats.failures, 0);
});

test('TCP connection: TIME_WAIT re-ACKs a retransmitted FIN', () => {
  const l = lines(run('conn-timewait'));
  assertSubsequence(assert, l, [
    'S: rcv FIN, send ACK ack=1026, → TIME_WAIT', 'C: ACK ack=1026 lost',
    'R: FIN timeout, resend FIN seq=1025 ack=6645', 'S: rcv FIN, detect duplicate, send ACK ack=1026',
    'R: rcv ACK ack=1026, → CLOSED'
  ]);
});

test('TCP connection: lost SYN, lost handshake ACK, refused', () => {
  assertSubsequence(assert, lines(run('conn-lost-syn')), ['C: SYN seq=6643 lost', 'S: SYN timeout, resend SYN seq=6643',
    'R: rcv SYN, send SYNACK seq=1024 ack=6644, → SYN_RCVD']);
  assertSubsequence(assert, lines(run('conn-lost-ack')), ['R: SYNACK timeout, resend SYNACK seq=1024 ack=6644',
    'S: rcv SYNACK, detect duplicate, send ACK ack=1025', 'R: rcv ACK ack=1025, → ESTABLISHED']);
  const r = run('conn-refused');
  assertSubsequence(assert, lines(r), ['R: rcv SYN, port closed, send RST', 'S: rcv RST, connection refused, → CLOSED']);
});
*/
