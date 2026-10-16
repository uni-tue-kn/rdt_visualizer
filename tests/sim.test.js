'use strict';
// Simulator core: determinism, replay (step back), user inputs, stuck detection.
const test = require('node:test');
const assert = require('node:assert');
const { RDT, lines } = require('./load.js');

const cfg = { protocol: 'gbn', N: 4, lossData: 0.2, lossAck: 0.2, corruptData: 0.1, seed: 7, timeout: 3000 };

/** Runs cfg live; inputsAt[t] is tried from time t on until it returns an input. */
function live(inputsAt) {
  const sim = new RDT.Simulator(cfg);
  const inputs = [];
  const pending = Object.keys(inputsAt).map(Number).sort((a, b) => a - b);
  for (let t = 0; t <= 30000; t += 50) {
    sim.advanceTo(t);
    while (pending.length && pending[0] <= t) {
      const made = inputsAt[pending[0]](sim);
      if (!made) break;
      pending.shift();
      const inp = Object.assign({ t: sim.now, after: sim.processed }, made);
      inputs.push(inp);
      sim.applyInput(inp);
    }
  }
  assert.strictEqual(pending.length, 0, 'all inputs applied');
  return { sim, inputs };
}

function inFlightData(sim) {
  return sim.packets.find((p) => p.kind === 'data' && !p.arrived && p.fate === 'ok' && p.tStart <= sim.now && sim.now < p.tArrive);
}

function clickData(fate) {
  return (s) => {
    const p = inFlightData(s);
    return p ? { type: 'fate', pkt: p.id, fate: fate } : null;
  };
}

test('same seed gives the same run', () => {
  const a = live({}).sim;
  const b = live({}).sim;
  assert.deepStrictEqual(lines(a), lines(b));
  assert.ok(a.stats.lost > 0, 'random losses happened');
});

test('replay reproduces runs with user inputs', () => {
  const { sim, inputs } = live({
    1000: clickData('lose'),
    7000: clickData('corrupt'),
    9000: () => ({ type: 'send' })
  });
  assert.ok(lines(sim).some((l) => l.includes('(by click)')));
  const re = RDT.Simulator.replay(cfg, inputs, { time: sim.now });
  assert.deepStrictEqual(lines(re), lines(sim));
  assert.strictEqual(re.processed, sim.processed);
});

test('step back = replay to one event earlier', () => {
  const { sim, inputs } = live({ 2000: clickData('lose') });
  for (const c of [1, 5, 17, sim.processed - 1]) {
    const re = RDT.Simulator.replay(cfg, inputs, { count: c });
    assert.strictEqual(re.processed, c);
    assert.strictEqual(re.now, sim.eventTimes[c - 1]);
    const expected = sim.log.filter((e) => e.idx <= c).map((e) => e.side + RDT.i18n.parts(e.parts));
    assert.deepStrictEqual(re.log.map((e) => e.side + RDT.i18n.parts(e.parts)), expected);
  }
});

test('clicking a packet loses it at the clicked position', () => {
  const sim = new RDT.Simulator({ protocol: 'rdt30', app: 'saturated', limit: 1, delay: 1000, dtrans: 0 });
  sim.advanceTo(400);
  assert.ok(sim.forceFate(0, 'lose'));
  assert.strictEqual(sim.packets[0].fate, 'lost');
  assert.ok(Math.abs(sim.packets[0].frac - 0.4) < 1e-9);
  sim.advanceTo(20000);
  assert.ok(lines(sim).includes('S: pkt0 timeout, resend pkt0'));
});

test('rdt2.2 with loss deadlocks (no timer) and is reported as stuck', () => {
  const sim = new RDT.Simulator({ protocol: 'rdt22', limit: 2, rules: [{ dir: 'data', nth: 1, fate: 'lose' }] });
  sim.advanceTo(100000);
  assert.ok(sim.stuck());
  const ok = new RDT.Simulator({ protocol: 'rdt30', limit: 2, rules: [{ dir: 'data', nth: 1, fate: 'lose' }] });
  ok.advanceTo(100000);
  assert.ok(!ok.stuck());
});

test('window snapshot text like slide 48', () => {
  const v = { base: 2, N: 4, labelOf: (n) => String(n) };
  assert.strictEqual(RDT.windowText(v), '0 1 [2 3 4 5] 6 7');
});
