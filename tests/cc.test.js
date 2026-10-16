'use strict';
// Congestion control model: slide figures and qualitative behaviour of each algorithm.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

/* TCP is disabled for now (congestion control page, cc.html):

const context = vm.createContext({ console });
for (const f of ['js/cc/model.js', 'js/cc/defs.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), context, { filename: f });
}
const cc = context.RDT.cc;

const SLIDE_EVENTS = [{ round: 8, flow: 0, type: 'timeout' }, { round: 21, flow: 0, type: 'dup' }];
const series = (m, i, key) => Array.from(m.rounds, (r) => r.flows[i][key]);

test('Reno reproduces the cwnd figure of slides 90-96', () => {
  const m = cc.run({ flows: [{ algo: 'reno' }], initSsthresh: 16 }, SLIDE_EVENTS, 31);
  assert.deepStrictEqual(series(m, 0, 'cwnd'),
    [1, 2, 4, 8, 16, 17, 18, 19, 20, 1, 2, 4, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.deepStrictEqual([...new Set(series(m, 0, 'ssthresh'))], [16, 10, 9]);
  assert.strictEqual(m.rounds[4].flows[0].phase, 'ca');
  assert.strictEqual(m.rounds[9].flows[0].phase, 'ss');
});

test('Reno fast recovery fires the slide-97 transitions in order', () => {
  const m = cc.run({ flows: [{ algo: 'reno' }], initSsthresh: 16 }, SLIDE_EVENTS, 31);
  assert.deepStrictEqual(Array.from(m.rounds[21].flows[0].fired), ['caDup', 'ca2fr', 'frDup', 'fr2ca']);
  assert.strictEqual(m.rounds[21].flows[0].inflated, 12);
  assert.deepStrictEqual(Array.from(m.rounds[8].flows[0].fired), ['caTimeout']);
});

test('Tahoe falls back to cwnd = 1 also on 3 dup ACKs', () => {
  const m = cc.run({ flows: [{ algo: 'tahoe' }], initSsthresh: 16 }, SLIDE_EVENTS, 31);
  assert.strictEqual(m.rounds[22].flows[0].cwnd, 1);
  assert.strictEqual(m.rounds[22].flows[0].ssthresh, 9);
});

test('Reno on a bottleneck: sawtooth with mean about 0.75 W (slide 101)', () => {
  const C = 20, B = 10;
  const m = cc.run({ mode: 'network', flows: [{ algo: 'reno' }], initSsthresh: 64, C, B }, [], 300);
  const tail = m.rounds.slice(100).map((r) => r.flows[0].cwnd);
  assert.ok(Math.max(...tail) <= C + B + 1, 'cwnd never exceeds C + B by more than one MSS');
  const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
  assert.ok(Math.abs(mean - 0.75 * (C + B)) < 0.12 * (C + B), 'mean ' + mean);
});

test('CUBIC reduces by beta = 0.7 and remembers W_max', () => {
  const m = cc.run({ flows: [{ algo: 'cubic' }], initSsthresh: 16 }, [{ round: 12, flow: 0, type: 'dup' }], 14);
  const before = m.rounds[12].flows[0].cwnd;
  const after = m.rounds[13].flows[0].cwnd;
  assert.ok(Math.abs(after - 0.7 * before) < 1e-9, before + ' -> ' + after);
  assert.strictEqual(m.flows[0].st.phase, 'ca');
});

test('BBR settles at the BDP with a short queue and ignores loss', () => {
  const C = 40;
  const m = cc.run({ mode: 'network', flows: [{ algo: 'bbr' }], C, B: 40 }, [], 120);
  const phases = new Set(m.rounds.map((r) => r.flows[0].phase));
  for (const p of ['startup', 'drain', 'probebw']) assert.ok(phases.has(p), 'reaches ' + p);
  const tail = m.rounds.slice(40);
  const inflight = tail.reduce((a, r) => a + r.flows[0].w, 0) / tail.length;
  const queue = tail.reduce((a, r) => a + r.q, 0) / tail.length;
  assert.ok(Math.abs(inflight - C) < 0.15 * C, 'inflight ' + inflight);
  assert.ok(queue < 5, 'queue ' + queue);
});

test('two Reno flows converge to a fair share', () => {
  const m = cc.run({ mode: 'network', flows: [{ algo: 'reno' }, { algo: 'reno', start: 30 }], initSsthresh: 64, C: 40, B: 10 }, [], 400);
  const tail = m.rounds.slice(150);
  const x = [0, 1].map((i) => tail.reduce((a, r) => a + r.flows[i].rate, 0) / tail.length);
  const jain = (x[0] + x[1]) ** 2 / (2 * (x[0] ** 2 + x[1] ** 2));
  assert.ok(jain > 0.97, 'Jain index ' + jain);
});

test('runs are deterministic and every scenario stays finite', () => {
  for (const sc of cc.scenarios) {
    const a = cc.run(sc.cfg, sc.inputs, 300);
    const b = cc.run(sc.cfg, sc.inputs, 300);
    assert.deepStrictEqual(JSON.stringify(a.rounds), JSON.stringify(b.rounds), sc.id);
    for (const r of a.rounds) {
      for (const f of r.flows) if (f) assert.ok(Number.isFinite(f.cwnd) && f.cwnd >= 0, sc.id + ' round ' + r.r);
    }
  }
});

test('FSM definitions contain every transition the model fires', () => {
  for (const sc of cc.scenarios) {
    const m = cc.run(sc.cfg, sc.inputs, 300);
    m.rounds.forEach((r) => r.flows.forEach((f, i) => {
      if (!f) return;
      const def = cc.fsm[sc.cfg.flows[i].algo];
      for (const id of f.fired) assert.ok(def.trans.some((t) => t.id === id), sc.id + ': ' + id);
    }));
  }
});
*/
void test; void assert; void vm; void fs; void path;
