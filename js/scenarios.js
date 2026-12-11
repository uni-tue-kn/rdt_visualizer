/*
 * Preset scenarios reproducing the figures of the lecture slides.
 * cfg overrides RDT.defaultConfig; rules script the channel (see channel.js).
 */
(function (RDT) {
  'use strict';

  var base = { delay: 1000, dtrans: 250, dtransAck: 0, jitter: 0, seed: 1,
    lossData: 0, lossAck: 0, corruptData: 0, corruptAck: 0, app: 'saturated' };

  function sc(id, protocol, slide, title, desc, cfg) {
    return { id: id, protocol: protocol, slide: slide, title: title, desc: desc,
      cfg: Object.assign({}, base, { protocol: protocol }, cfg) };
  }

  RDT.scenarios = [
    sc('rdt10-error', 'rdt10', 23,
      { en: 'rdt1.0: what if the channel is not reliable?', de: 'rdt1.0: Was, wenn der Kanal unzuverlässig ist?' },
      { en: 'rdt1.0 assumes a perfect channel. A bit error in the 2nd packet and a loss of the 4th are delivered/missed silently.',
        de: 'rdt1.0 setzt einen perfekten Kanal voraus. Ein Bitfehler im 2. Paket und der Verlust des 4. bleiben unbemerkt.' },
      { limit: 5, rules: [{ dir: 'data', nth: 2, fate: 'corrupt' }, { dir: 'data', nth: 4, fate: 'lose' }] }),

    sc('rdt20-nak', 'rdt20', 25,
      { en: 'rdt2.0: corrupted packet → NAK', de: 'rdt2.0: Fehlerhaftes Paket → NAK' },
      { en: 'The 2nd data packet arrives with a bit error. The receiver answers with a NAK and the sender retransmits.',
        de: 'Das 2. Datenpaket kommt mit Bitfehler an. Der Empfänger antwortet mit NAK, der Sender überträgt erneut.' },
      { limit: 3, rules: [{ dir: 'data', nth: 2, fate: 'corrupt' }] }),

    sc('rdt20-fatal', 'rdt20', 26,
      { en: 'rdt2.0: fatal flaw – corrupted ACK', de: 'rdt2.0: Schwachstelle – fehlerhaftes ACK' },
      { en: 'The first ACK is corrupted. The sender cannot tell ACK from NAK; retransmitting creates a duplicate the receiver cannot detect.',
        de: 'Das erste ACK wird verfälscht. Der Sender kann ACK und NAK nicht unterscheiden; eine Wiederholung erzeugt ein Duplikat, das der Empfänger nicht erkennt.' },
      { limit: 3, rules: [{ dir: 'ack', nth: 1, fate: 'corrupt' }] }),

    sc('rdt21-ack', 'rdt21', 26,
      { en: 'rdt2.1: corrupted ACK → duplicate detected', de: 'rdt2.1: Fehlerhaftes ACK → Duplikat erkannt' },
      { en: 'Sequence numbers 0/1 let the receiver discard the retransmitted duplicate.',
        de: 'Sequenznummern 0/1 erlauben dem Empfänger, das wiederholte Duplikat zu verwerfen.' },
      { limit: 3, rules: [{ dir: 'ack', nth: 1, fate: 'corrupt' }, { dir: 'data', nth: 4, fate: 'corrupt' }] }),

    sc('rdt22', 'rdt22', 29,
      { en: 'rdt2.2: NAK-free – duplicate ACK instead of NAK', de: 'rdt2.2: Ohne NAK – doppeltes ACK statt NAK' },
      { en: 'The 2nd packet (pkt1) is corrupted; the receiver re-sends ACK0, which the sender treats like a NAK.',
        de: 'Das 2. Paket (pkt1) wird verfälscht; der Empfänger wiederholt ACK0, was der Sender wie ein NAK behandelt.' },
      { limit: 3, rules: [{ dir: 'data', nth: 2, fate: 'corrupt' }, { dir: 'ack', nth: 3, fate: 'corrupt' }] }),

    sc('rdt30-a', 'rdt30', 34,
      { en: 'rdt3.0 (a): operation with no loss', de: 'rdt3.0 (a): Betrieb ohne Verlust' },
      { en: 'Alternating-bit protocol: pkt0, ACK0, pkt1, ACK1, pkt0, …', de: 'Alternating-Bit-Protokoll: pkt0, ACK0, pkt1, ACK1, pkt0, …' },
      { limit: 3 }),

    sc('rdt30-b', 'rdt30', 34,
      { en: 'rdt3.0 (b): lost packet', de: 'rdt3.0 (b): Paketverlust' },
      { en: 'pkt1 is lost; the sender\'s timer expires and pkt1 is resent.', de: 'pkt1 geht verloren; der Timer läuft ab und pkt1 wird wiederholt.' },
      { limit: 3, rules: [{ dir: 'data', nth: 2, fate: 'lose' }] }),

    sc('rdt30-c', 'rdt30', 35,
      { en: 'rdt3.0 (c): lost ACK', de: 'rdt3.0 (c): ACK-Verlust' },
      { en: 'ACK1 is lost; after the timeout the receiver detects the duplicate pkt1 and re-ACKs it.',
        de: 'ACK1 geht verloren; nach dem Timeout erkennt der Empfänger das Duplikat pkt1 und bestätigt es erneut.' },
      { limit: 3, rules: [{ dir: 'ack', nth: 2, fate: 'lose' }] }),

    sc('rdt30-d', 'rdt30', 35,
      { en: 'rdt3.0 (d): premature timeout / delayed ACK', de: 'rdt3.0 (d): Verfrühter Timeout / verzögertes ACK' },
      { en: 'ACK1 is delayed beyond the timeout. The sender resends pkt1; the late ACK1 is accepted, the duplicate ACK1 later ignored.',
        de: 'ACK1 wird über den Timeout hinaus verzögert. Der Sender wiederholt pkt1; das späte ACK1 wird akzeptiert, das doppelte ACK1 später ignoriert.' },
      { limit: 3, timeout: 2800, rules: [{ dir: 'ack', nth: 2, fate: 'delay', extra: 1200 }] }),

    sc('rdt30-reorder-pkt', 'rdt30', 35,
      { en: 'rdt3.0 (e): reordering – old pkt0 accepted as new', de: 'rdt3.0 (e): Vertauschung – altes pkt0 als neu angenommen' },
      { en: 'The channel may now reorder: the first pkt0 is delayed and overtaken by its retransmission and pkt1. When it finally arrives the receiver expects seq 0 again and accepts the old copy as new data. One bit of sequence number is not enough.',
        de: 'Der Kanal darf jetzt vertauschen: Das erste pkt0 wird verzögert und von seiner Wiederholung und pkt1 überholt. Als es ankommt, erwartet der Empfänger wieder Seq 0 und nimmt die alte Kopie als neue Daten an. Ein Bit Sequenznummer reicht nicht.' },
      { limit: 5, timeout: 2800, rules: [{ dir: 'data', nth: 1, fate: 'delay', extra: 6000, overtake: true }] }),

    sc('rdt30-reorder-ack', 'rdt30', 35,
      { en: 'rdt3.0 (f): reordering – old ACK0 confirms a lost pkt0', de: 'rdt3.0 (f): Vertauschung – altes ACK0 bestätigt verlorenes pkt0' },
      { en: 'The first ACK0 is delayed and overtaken. The next pkt0 is lost, but the late old ACK0 arrives just then: the sender takes it as confirmation and the data unit is never resent.',
        de: 'Das erste ACK0 wird verzögert und überholt. Das nächste pkt0 geht verloren, doch genau dann kommt das alte ACK0 an: Der Sender hält es für die Bestätigung, die Daten werden nie wiederholt.' },
      { limit: 5, timeout: 2800, rules: [{ dir: 'ack', nth: 1, fate: 'delay', extra: 6000, overtake: true },
        { dir: 'data', nth: 4, fate: 'lose' }] }),

    sc('util-saw', 'rdt30', 36,
      { en: 'Performance: stop-and-wait', de: 'Leistung: Stop-and-Wait' },
      { en: 'Only one packet per RTT + L/R. Compare the measured utilization with the pipelined scenario.',
        de: 'Nur ein Paket pro RTT + L/R. Vergleichen Sie die gemessene Auslastung mit dem Pipelining-Szenario.' },
      { limit: 0 }),

    sc('util-pipe', 'gbn', 38,
      { en: 'Performance: pipelining with 3 packets', de: 'Leistung: Pipelining mit 3 Paketen' },
      { en: 'Up to three packets in flight: throughput and utilization increase by a factor of 3.',
        de: 'Bis zu drei Pakete unterwegs: Durchsatz und Auslastung steigen um den Faktor 3.' },
      { N: 3, k: 0, timeout: 3000, limit: 0 }),

    sc('gbn-action', 'gbn', 43,
      { en: 'GBN in action (N=4, pkt2 lost)', de: 'GBN in Aktion (N=4, pkt2 verloren)' },
      { en: 'The receiver discards pkt3–5 and re-ACKs pkt1. On timeout the sender goes back and resends pkt2–5.',
        de: 'Der Empfänger verwirft pkt3–5 und bestätigt wiederholt pkt1. Beim Timeout geht der Sender zurück und sendet pkt2–5 erneut.' },
      { N: 4, k: 0, timeout: 3000, limit: 6, rules: [{ dir: 'data', seq: 2, nth: 1, fate: 'lose' }] }),

    sc('gbn-seq', 'gbn', 40,
      { en: 'GBN with too few sequence numbers (N = 2^k)', de: 'GBN mit zu wenigen Sequenznummern (N = 2^k)' },
      { en: 'k=2 (seq# 0..3) but N=4. The first four ACKs are lost; the retransmitted pkt0 is accepted as new data.',
        de: 'k=2 (Seq# 0..3), aber N=4. Die ersten vier ACKs gehen verloren; das wiederholte pkt0 wird als neue Daten akzeptiert.' },
      { N: 4, k: 2, timeout: 3000, limit: 6, rules: [1, 2, 3, 4].map(function (n) { return { dir: 'ack', nth: n, fate: 'lose' }; }) }),

    sc('sr-action', 'sr', 48,
      { en: 'Selective Repeat in action (N=4, pkt2 lost)', de: 'Selective Repeat in Aktion (N=4, pkt2 verloren)' },
      { en: 'pkt3–5 are buffered and individually ACKed. Only pkt2 is resent; then pkt2–5 are delivered at once.',
        de: 'pkt3–5 werden gepuffert und einzeln bestätigt. Nur pkt2 wird wiederholt; danach werden pkt2–5 gemeinsam ausgeliefert.' },
      { N: 4, k: 0, timeout: 2400, limit: 6, rules: [{ dir: 'data', seq: 2, nth: 1, fate: 'lose' }] }),

    sc('sr-cycle-ok', 'sr', 49,
      { en: 'SR cycling seq#s, N=3, seq# 0..3 – case 1', de: 'SR zyklische Seq#, N=3, Seq# 0..3 – Fall 1' },
      { en: 'All ACKs arrive, pkt3 is lost. The new pkt0 is correctly received as new data.',
        de: 'Alle ACKs kommen an, pkt3 geht verloren. Das neue pkt0 wird korrekt als neue Daten empfangen.' },
      { N: 3, k: 2, timeout: 3000, limit: 5, rules: [{ dir: 'data', seq: 3, nth: 1, fate: 'lose' }] }),

    sc('sr-cycle-bad', 'sr', 49,
      { en: 'SR cycling seq#s, N=3, seq# 0..3 – case 2 (failure)', de: 'SR zyklische Seq#, N=3, Seq# 0..3 – Fall 2 (Fehler)' },
      { en: 'The ACKs of pkt0–2 are lost. The retransmitted old pkt0 falls into the receiver window and is accepted as new data: at least 2·N seq#s are needed.',
        de: 'Die ACKs von pkt0–2 gehen verloren. Das wiederholte alte pkt0 fällt ins Empfangsfenster und wird als neue Daten akzeptiert: mindestens 2·N Seq# nötig.' },
      { N: 3, k: 2, timeout: 3000, limit: 6, rules: [1, 2, 3].map(function (n) { return { dir: 'ack', nth: n, fate: 'lose' }; }) })

    /* TCP is disabled for now. To re-enable, remove this comment (keep the comma):
    ,
    sc('conn-normal', 'tcpconn', '75–76',
      { en: 'TCP: three-way handshake, data, teardown', de: 'TCP: Drei-Wege-Handshake, Daten, Abbau' },
      { en: 'listen(), connect(): SYN, SYNACK, ACK. One data segment. close(): FIN/ACK in both directions, then the client waits in TIME_WAIT.',
        de: 'listen(), connect(): SYN, SYNACK, ACK. Ein Datensegment. close(): FIN/ACK in beide Richtungen, danach wartet der Client in TIME_WAIT.' },
      { app: 'manual', dtrans: 0, timeout: 3000, timeWait: 8000, serverAutoClose: true, serverCloseDelay: 400,
        actions: [{ t: 0, side: 'R', name: 'listen' }, { t: 300, side: 'S', name: 'connect' },
          { t: 3000, side: 'S', name: 'send' }, { t: 6000, side: 'S', name: 'close' }] }),

    sc('conn-lost-syn', 'tcpconn', 75,
      { en: 'TCP: lost SYN', de: 'TCP: Verlorenes SYN' },
      { en: 'The first SYN is lost. The client stays in SYN_SENT until its timer expires and resends the SYN.',
        de: 'Das erste SYN geht verloren. Der Client bleibt in SYN_SENT, bis sein Timer abläuft, und sendet das SYN erneut.' },
      { app: 'manual', dtrans: 0, timeout: 3000, rules: [{ dir: 'data', seq: 'SYN', nth: 1, fate: 'lose' }],
        actions: [{ t: 0, side: 'R', name: 'listen' }, { t: 300, side: 'S', name: 'connect' }] }),

    sc('conn-lost-ack', 'tcpconn', 75,
      { en: 'TCP: lost handshake ACK', de: 'TCP: Verlorenes Handshake-ACK' },
      { en: 'The client is ESTABLISHED, but its ACK is lost: the server stays in SYN_RCVD, resends the SYNACK and the client ACKs again.',
        de: 'Der Client ist ESTABLISHED, aber sein ACK geht verloren: Der Server bleibt in SYN_RCVD, sendet das SYNACK erneut, der Client bestätigt nochmals.' },
      { app: 'manual', dtrans: 0, timeout: 3000, rules: [{ dir: 'data', seq: 'ACK', nth: 1, fate: 'lose' }],
        actions: [{ t: 0, side: 'R', name: 'listen' }, { t: 300, side: 'S', name: 'connect' }] }),

    sc('conn-timewait', 'tcpconn', 77,
      { en: 'TCP: why TIME_WAIT? (last ACK lost)', de: 'TCP: Wozu TIME_WAIT? (letztes ACK verloren)' },
      { en: 'The client\'s final ACK is lost. The server resends its FIN, and only because the client is still in TIME_WAIT can it ACK again.',
        de: 'Das letzte ACK des Clients geht verloren. Der Server wiederholt sein FIN – nur weil der Client noch in TIME_WAIT ist, kann er erneut bestätigen.' },
      { app: 'manual', dtrans: 0, timeout: 3000, timeWait: 8000, serverAutoClose: true, serverCloseDelay: 400,
        rules: [{ dir: 'data', seq: 'ACK', nth: 2, fate: 'lose' }],
        actions: [{ t: 0, side: 'R', name: 'listen' }, { t: 300, side: 'S', name: 'connect' }, { t: 3500, side: 'S', name: 'close' }] }),

    sc('conn-refused', 'tcpconn', 79,
      { en: 'TCP: connection refused (port not listening)', de: 'TCP: Verbindung abgelehnt (Port lauscht nicht)' },
      { en: 'No server application listens on the port: the SYN is answered with RST (this is what port scanners look for).',
        de: 'Keine Server-Anwendung lauscht auf dem Port: Das SYN wird mit RST beantwortet (darauf achten Portscanner).' },
      { app: 'manual', dtrans: 0, timeout: 3000, actions: [{ t: 300, side: 'S', name: 'connect' }] })
    */
  ];

  RDT.scenarioById = function (id) {
    for (var i = 0; i < RDT.scenarios.length; i++) if (RDT.scenarios[i].id === id) return RDT.scenarios[i];
    return null;
  };
})(globalThis.RDT = globalThis.RDT || {});
