/*
 * FSM layouts, equation cards and preset scenarios for the congestion control page.
 * Transition ids match the `fired` ids produced by js/cc/model.js.
 */
(function (RDT) {
  'use strict';
  var cc = RDT.cc = RDT.cc || {};

  /* ---------- FSMs ---------- */

  var lossStates = [
    { id: 'ss', x: 100, y: 150, label: 'slow\nstart', init: 'left' },
    { id: 'ca', x: 340, y: 150, label: 'congestion\navoidance' },
    { id: 'fr', x: 220, y: 300, label: 'fast\nrecovery' }
  ];

  function renoLike(caGrow, reduce, timeoutAct) {
    return {
      kind: 'graph', states: lossStates,
      trans: [
        { id: 'ssAck', from: 'ss', to: 'ss', loop: 'upright', short: 'new ACK',
          ev: 'new ACK', act: 'cwnd = cwnd + MSS\ndupACKcount = 0' },
        { id: 'ssDup', from: 'ss', to: 'ss', loop: 'upleft', short: 'dup ACK',
          ev: 'duplicate ACK', act: 'dupACKcount++' },
        { id: 'ssTimeout', from: 'ss', to: 'ss', loop: 'downleft', short: 'timeout',
          ev: 'timeout', act: timeoutAct + '\ndupACKcount = 0\nretransmit missing segment' },
        { id: 'ss2ca', from: 'ss', to: 'ca', bend: -18, short: 'cwnd ≥ ssthresh',
          ev: 'cwnd ≥ ssthresh', act: 'Λ' },
        { id: 'caTimeout', from: 'ca', to: 'ss', bend: -18, short: 'timeout',
          ev: 'timeout', act: timeoutAct + '\ndupACKcount = 0\nretransmit missing segment' },
        { id: 'caAck', from: 'ca', to: 'ca', loop: 'top', short: 'new ACK',
          ev: 'new ACK', act: caGrow + '\ndupACKcount = 0' },
        { id: 'caDup', from: 'ca', to: 'ca', loop: 'right', short: 'dup ACK',
          ev: 'duplicate ACK', act: 'dupACKcount++' },
        { id: 'ss2fr', from: 'ss', to: 'fr', bend: 22, short: '3 dup ACKs',
          ev: 'dupACKcount == 3', act: reduce + '\nretransmit missing segment' },
        { id: 'fr2ss', from: 'fr', to: 'ss', bend: 22, short: 'timeout', note: true,
          ev: 'timeout', act: timeoutAct + '\ndupACKcount = 0\nretransmit missing segment' },
        { id: 'ca2fr', from: 'ca', to: 'fr', bend: 22, short: '3 dup ACKs',
          ev: 'dupACKcount == 3', act: reduce + '\nretransmit missing segment' },
        { id: 'fr2ca', from: 'fr', to: 'ca', bend: 22, short: 'new ACK',
          ev: 'new ACK', act: 'cwnd = ssthresh\ndupACKcount = 0' },
        { id: 'frDup', from: 'fr', to: 'fr', loop: 'bottom', short: 'dup ACK',
          ev: 'duplicate ACK', act: 'cwnd = cwnd + MSS   (window inflation)' }
      ]
    };
  }

  cc.fsm = {
    reno: renoLike('cwnd = cwnd + MSS·(MSS/cwnd)', 'ssthresh = cwnd/2\ncwnd = ssthresh + 3 MSS', 'ssthresh = cwnd/2\ncwnd = 1 MSS'),
    cubic: renoLike('cwnd = W_cubic(t) = C·(t − K)³ + W_max\n(or W_est in the Reno-friendly region)',
      'W_max = cwnd\nssthresh = cwnd = β·cwnd  (β = 0.7)', 'W_max = cwnd, ssthresh = β·cwnd\ncwnd = 1 MSS'),
    tahoe: {
      kind: 'graph',
      states: [{ id: 'ss', x: 100, y: 150, label: 'slow\nstart', init: 'left' }, { id: 'ca', x: 340, y: 150, label: 'congestion\navoidance' }],
      trans: [
        { id: 'ssAck', from: 'ss', to: 'ss', loop: 'upright', short: 'new ACK', ev: 'new ACK', act: 'cwnd = cwnd + MSS' },
        { id: 'ssDup3', from: 'ss', to: 'ss', loop: 'upleft', short: '3 dup ACKs',
          ev: 'dupACKcount == 3', act: 'ssthresh = cwnd/2\ncwnd = 1 MSS\nretransmit missing segment' },
        { id: 'ssTimeout', from: 'ss', to: 'ss', loop: 'downleft', short: 'timeout',
          ev: 'timeout', act: 'ssthresh = cwnd/2\ncwnd = 1 MSS\nretransmit missing segment' },
        { id: 'ss2ca', from: 'ss', to: 'ca', bend: -18, short: 'cwnd ≥ ssthresh', ev: 'cwnd ≥ ssthresh', act: 'Λ' },
        { id: 'caAck', from: 'ca', to: 'ca', loop: 'top', short: 'new ACK', ev: 'new ACK', act: 'cwnd = cwnd + MSS·(MSS/cwnd)' },
        { id: 'caDup3', from: 'ca', to: 'ss', bend: -22, short: '3 dup ACKs',
          ev: 'dupACKcount == 3', act: 'ssthresh = cwnd/2\ncwnd = 1 MSS\nretransmit missing segment' },
        { id: 'caTimeout', from: 'ca', to: 'ss', bend: -60, short: 'timeout',
          ev: 'timeout', act: 'ssthresh = cwnd/2\ncwnd = 1 MSS\nretransmit missing segment' }
      ]
    },
    bbr: {
      kind: 'graph',
      states: [
        { id: 'startup', x: 110, y: 100, label: 'Startup', init: 'left' },
        { id: 'drain', x: 400, y: 100, label: 'Drain' },
        { id: 'probebw', x: 400, y: 280, label: 'ProbeBW' },
        { id: 'probertt', x: 110, y: 280, label: 'ProbeRTT' }
      ],
      trans: [
        { id: 'startupRound', from: 'startup', to: 'startup', loop: 'top', short: 'gain 2.89',
          ev: 'every round', act: 'pacing_gain = cwnd_gain = 2/ln 2 ≈ 2.89\n(delivery rate doubles per round)' },
        { id: 'startup2drain', from: 'startup', to: 'drain', short: 'BtlBw plateau',
          ev: 'BtlBw grew < 25 % in 3 rounds\n(pipe is full)', act: 'pacing_gain = 1/2.89' },
        { id: 'drainRound', from: 'drain', to: 'drain', loop: 'top', short: 'gain 0.35',
          ev: 'every round', act: 'drain the queue built in Startup' },
        { id: 'drain2probe', from: 'drain', to: 'probebw', short: 'inflight ≤ BDP',
          ev: 'inflight ≤ BtlBw · RTprop', act: 'cwnd_gain = 2' },
        { id: 'probeCycle', from: 'probebw', to: 'probebw', loop: 'right', short: 'gain cycle',
          ev: 'every round (RTprop)', act: 'pacing_gain: 1.25, 0.75, 1, 1, 1, 1, 1, 1\n(probe for more bandwidth, then drain)' },
        { id: 'toProbeRtt', from: 'probebw', to: 'probertt', bend: -24, short: 'RTprop > 10 s old',
          ev: 'no new RTprop minimum for 10 s', act: 'cwnd = 4 packets' },
        { id: 'probeRttRound', from: 'probertt', to: 'probertt', loop: 'left', short: 'cwnd = 4',
          ev: 'every round', act: 'keep only 4 packets in flight\nto measure the empty-queue RTT' },
        { id: 'probeRtt2bw', from: 'probertt', to: 'probebw', bend: -24, short: 'after 200 ms',
          ev: 'ProbeRTT lasted ≥ 200 ms', act: 'RTprop updated\nresume ProbeBW' }
      ]
    }
  };

  /* ---------- equation cards ---------- */

  cc.cards = {
    tahoe: 'Slow start: cwnd += 1 MSS per ACK (doubles per RTT)\nCongestion avoidance: cwnd += MSS·MSS/cwnd per ACK (+1 MSS per RTT)\nAny loss (3 dup ACKs or timeout): ssthresh = cwnd/2, cwnd = 1 MSS',
    reno: 'Slow start: cwnd += 1 MSS per ACK (doubles per RTT)\nCongestion avoidance: cwnd += MSS·MSS/cwnd per ACK (+1 MSS per RTT)\n3 dup ACKs: ssthresh = cwnd/2, cwnd = ssthresh + 3 (fast recovery),\n  new ACK: cwnd = ssthresh\nTimeout: ssthresh = cwnd/2, cwnd = 1 MSS',
    cubic: 'W_cubic(t) = C·(t − K)³ + W_max, C = 0.4, t = time since last reduction\nK = ∛(W_max·(1 − β)/C), β = 0.7\nLoss: W_max = cwnd, cwnd = β·cwnd (concave up to W_max, then convex probing)\nGrowth depends on time, not on the RTT; Reno-friendly region for small windows',
    bbr: 'Model, not loss: BtlBw = max delivery rate (10 rounds), RTprop = min RTT (10 s)\nBDP = BtlBw · RTprop\nPacing rate = pacing_gain · BtlBw, inflight ≤ cwnd_gain · BDP\nBBR v1 does not reduce its rate on packet loss'
  };

  /* ---------- scenarios ---------- */

  function sc(id, slide, title, desc, cfg, inputs) {
    return { id: id, slide: slide, title: title, desc: desc, cfg: cfg, inputs: inputs || [] };
  }

  cc.scenarios = [
    sc('slide', '90–96',
      { en: 'Slides: Reno with timeout and 3 dup ACKs', de: 'Folien: Reno mit Timeout und 3 doppelten ACKs' },
      { en: 'ssthresh = 16. Timeout in round 8 (strong congestion): cwnd = 1, ssthresh = 10. Three duplicate ACKs in round 21 (moderate congestion): cwnd = ssthresh = 9.',
        de: 'ssthresh = 16. Timeout in Runde 8 (starker Stau): cwnd = 1, ssthresh = 10. Drei doppelte ACKs in Runde 21 (moderater Stau): cwnd = ssthresh = 9.' },
      { mode: 'scripted', flows: [{ algo: 'reno' }], initSsthresh: 16, rounds: 31 },
      [{ round: 8, flow: 0, type: 'timeout' }, { round: 21, flow: 0, type: 'dup' }]),

    sc('tahoe-reno', '90–97',
      { en: 'Tahoe vs. Reno: same loss events', de: 'Tahoe vs. Reno: gleiche Verlustereignisse' },
      { en: 'Both see the timeout in round 8 and the 3 dup ACKs in round 21. Tahoe falls back to slow start every time, Reno only halves its window after 3 dup ACKs.',
        de: 'Beide erleben den Timeout in Runde 8 und die 3 doppelten ACKs in Runde 21. Tahoe beginnt jedes Mal mit Slow Start, Reno halbiert nach 3 doppelten ACKs nur sein Fenster.' },
      { mode: 'scripted', flows: [{ algo: 'tahoe' }, { algo: 'reno' }], initSsthresh: 16, rounds: 31 },
      [{ round: 8, flow: 0, type: 'timeout' }, { round: 8, flow: 1, type: 'timeout' },
        { round: 21, flow: 0, type: 'dup' }, { round: 21, flow: 1, type: 'dup' }]),

    sc('sawtooth', '101',
      { en: 'Reno on a bottleneck: the sawtooth', de: 'Reno am Engpass: das Sägezahnmuster' },
      { en: 'C = 20 MSS per RTT, buffer B = 10 MSS. cwnd oscillates between W/2 and W = C + B; the average is about 0.75·W.',
        de: 'C = 20 MSS pro RTT, Puffer B = 10 MSS. cwnd schwankt zwischen W/2 und W = C + B; im Mittel etwa 0,75·W.' },
      { mode: 'network', flows: [{ algo: 'reno' }], initSsthresh: 64, C: 20, B: 10, rttMs: 100, rounds: 80 }),

    sc('fairness', '104',
      { en: 'Fairness: two Reno flows (AIMD)', de: 'Fairness: zwei Reno-Flüsse (AIMD)' },
      { en: 'Flow 2 starts at round 30. Additive increase and multiplicative decrease move both flows towards the equal share (see the phase plot under Performance).',
        de: 'Fluss 2 startet in Runde 30. Additive Erhöhung und multiplikative Verringerung bringen beide Flüsse zum gleichen Anteil (Phasendiagramm unter Leistung).' },
      { mode: 'network', flows: [{ algo: 'reno' }, { algo: 'reno', start: 30 }], initSsthresh: 64, C: 40, B: 10, rttMs: 100, rounds: 200 }),

    sc('cubic', '–',
      { en: 'CUBIC on a bottleneck', de: 'CUBIC am Engpass' },
      { en: 'After a loss CUBIC reduces to 0.7·W_max, grows concavely back towards W_max, plateaus, and then probes convexly. Growth depends on time since the loss, not on the RTT.',
        de: 'Nach einem Verlust reduziert CUBIC auf 0,7·W_max, wächst konkav zurück zu W_max, verharrt dort und tastet dann konvex weiter. Das Wachstum hängt von der Zeit seit dem Verlust ab, nicht von der RTT.' },
      { mode: 'network', flows: [{ algo: 'cubic' }], initSsthresh: 64, C: 60, B: 20, rttMs: 100, rounds: 160 }),

    sc('reno-cubic', '–',
      { en: 'Reno vs. CUBIC sharing a bottleneck', de: 'Reno vs. CUBIC am gleichen Engpass' },
      { en: 'With a large BDP CUBIC regains its window faster than Reno after each loss and takes more than its fair share.',
        de: 'Bei großem BDP erreicht CUBIC nach jedem Verlust schneller wieder sein Fenster als Reno und bekommt mehr als seinen fairen Anteil.' },
      { mode: 'network', flows: [{ algo: 'reno' }, { algo: 'cubic' }], initSsthresh: 64, C: 80, B: 30, rttMs: 100, rounds: 250 }),

    sc('bbr', '–',
      { en: 'BBR: model-based congestion control', de: 'BBR: modellbasierte Staukontrolle' },
      { en: 'Startup doubles the rate until the bandwidth stops growing, Drain empties the queue, ProbeBW cycles its pacing gain 1.25 → 0.75 → 1. BBR keeps the queue short instead of filling the buffer.',
        de: 'Startup verdoppelt die Rate, bis die Bandbreite nicht mehr wächst, Drain leert die Warteschlange, ProbeBW variiert den Pacing-Gain 1,25 → 0,75 → 1. BBR hält die Warteschlange kurz, statt den Puffer zu füllen.' },
      { mode: 'network', flows: [{ algo: 'bbr' }], C: 40, B: 40, rttMs: 100, rounds: 60 }),

    sc('random-loss', '–',
      { en: 'Random (non-congestion) loss: Reno vs. BBR', de: 'Zufällige Verluste (kein Stau): Reno vs. BBR' },
      { en: 'Each segment is lost with 1 % probability, e.g. on a wireless link. Reno treats every loss as congestion and stays small; BBR ignores loss and keeps the link busy.',
        de: 'Jedes Segment geht mit 1 % Wahrscheinlichkeit verloren, z. B. auf einer Funkstrecke. Reno deutet jeden Verlust als Stau und bleibt klein; BBR ignoriert Verluste und lastet den Link aus.' },
      { mode: 'network', flows: [{ algo: 'reno' }, { algo: 'bbr' }], initSsthresh: 64, C: 60, B: 30, rttMs: 100, randomLoss: 0.01, rounds: 150 }),

    sc('cubic-bbr', '–',
      { en: 'CUBIC vs. BBR v1 with a shallow buffer', de: 'CUBIC vs. BBR v1 mit kleinem Puffer' },
      { en: 'With a small buffer the losses hit CUBIC, while BBR v1 ignores them: BBR takes most of the bandwidth – a known fairness problem of BBR v1.',
        de: 'Bei kleinem Puffer treffen die Verluste CUBIC, BBR v1 ignoriert sie: BBR bekommt den Großteil der Bandbreite – ein bekanntes Fairnessproblem von BBR v1.' },
      { mode: 'network', flows: [{ algo: 'cubic' }, { algo: 'bbr', start: 20 }], initSsthresh: 64, C: 40, B: 8, rttMs: 100, rounds: 200 }),

    sc('rwnd', '71–72',
      { en: 'Flow control: cwnd limited by rwnd', de: 'Flusskontrolle: cwnd durch rwnd begrenzt' },
      { en: 'The receiver advertises rwnd = 12 MSS: LastByteSent − SendBase < min(cwnd, rwnd). The link (C = 20) stays partly idle; once rwnd is the limit, cwnd stops growing.',
        de: 'Der Empfänger meldet rwnd = 12 MSS: LastByteSent − SendBase < min(cwnd, rwnd). Der Link (C = 20) bleibt teilweise ungenutzt; sobald rwnd begrenzt, wächst cwnd nicht weiter.' },
      { mode: 'network', flows: [{ algo: 'reno' }], initSsthresh: 64, rwnd: 12, C: 20, B: 10, rttMs: 100, rounds: 40 })
  ];

  cc.scenarioById = function (id) {
    for (var i = 0; i < cc.scenarios.length; i++) if (cc.scenarios[i].id === id) return cc.scenarios[i];
    return null;
  };
})(globalThis.RDT = globalThis.RDT || {});
