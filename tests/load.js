// Loads the browser scripts into a Node vm context (they attach to globalThis.RDT).
'use strict';
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FILES = [
  'js/core/seqspace.js',
  'js/core/channel.js',
  'js/core/sim.js',
  'js/protocols/common.js',
  'js/protocols/rdt.js',
  'js/protocols/gbn.js',
  'js/protocols/sr.js',
  // 'js/protocols/tcpconn.js',   // TCP is disabled for now
  'js/scenarios.js',
  'js/i18n.js'
];

function load() {
  const context = vm.createContext({ console });
  for (const f of FILES) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), context, { filename: f });
  }
  return context.RDT;
}

const RDT = load();

/** Runs a config (or scenario id) until idle or `until` ms. */
function run(cfgOrId, opts) {
  opts = opts || {};
  let cfg = cfgOrId;
  if (typeof cfgOrId === 'string') cfg = RDT.scenarioById(cfgOrId).cfg;
  cfg = Object.assign({}, cfg, opts.cfg || {});
  const sim = new RDT.Simulator(cfg);
  const until = opts.until || 60000;
  while (sim.peekTime() <= until) sim.processNext();
  return sim;
}

/** Log as "S: send pkt0" lines. */
function lines(sim) {
  return sim.log.map((e) => e.side + ': ' + RDT.i18n.parts(e.parts));
}

/** Asserts that `expected` appears in `actual` as an ordered subsequence. */
function assertSubsequence(assert, actual, expected) {
  let i = 0;
  for (const line of actual) {
    if (i < expected.length && line === expected[i]) i++;
  }
  assert.ok(i === expected.length,
    'missing (in order): ' + JSON.stringify(expected[i]) + '\n--- actual log ---\n' + actual.join('\n'));
}

module.exports = { RDT, run, lines, assertSubsequence, FILES };
