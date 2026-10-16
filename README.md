<p align="center">
  <img src="assets/kn-256.png" alt="Chair of Communication Networks logo" width="120">
</p>

<h1 align="center">RDT Visualizer</h1>

<p align="center">
  <em>Watch packets get lost, retransmitted and reordered, step by step.<br>
  rdt1.0 → rdt3.0, Go-Back-N and Selective Repeat in your browser.</em>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-663399" alt="AGPL-3.0-only license"></a>
  <img src="https://img.shields.io/badge/version-1.0.0-c2284a" alt="Version 1.0.0">
  <img src="https://img.shields.io/badge/JavaScript-vanilla-f7df1e?logo=javascript&logoColor=black" alt="Vanilla JavaScript">
  <img src="https://img.shields.io/badge/build%20step-none-3c474c" alt="No build step">
  <img src="https://img.shields.io/badge/tests-node%3Atest-339933?logo=nodedotjs&logoColor=white" alt="node:test">
  <img src="https://img.shields.io/badge/UI-English%20%7C%20Deutsch-44c7a4" alt="English and German">
</p>

<div align="center">

**[Open the hosted instance →](https://transport.gdi.kn-testbed.net)**

</div>

---

<p align="center">
  <img src="docs/screenshots/gbn-in-action.gif" alt="Go-Back-N in action: pkt2 is lost, the receiver discards pkt3–5 and the sender goes back on timeout" width="900">
</p>

The RDT Visualizer is an interactive teaching tool for reliable data transfer on the
transport layer, made at the Chair of Communication Networks, University of Tübingen.
It is a modern rewrite of the
[TKN Go-Back-N / Selective Repeat animation](https://www.tkn.tu-berlin.de/teaching/rn/animations/gbn_sr/),
extended from the simple rdt1.0 up to Selective Repeat. It uses the classic textbook
protocol variants and names (`rdt_send`, `udt_send`, `send_base`, `nextseqnum`,
`rcv_base`), so it fits the usual way the topic is taught.

Everything is deterministic. You can pause at any event, step forward, step *back*,
lose or corrupt any packet by clicking it, and share the exact situation as a link.

## Features

- **Sequence diagram**: sender left, receiver right, time downwards, every event
  annotated in textbook wording (*"rcv pkt3, discard, send ACK1"*),
  timers drawn as brackets, losses as ✕ and bit errors as ⚡.
- **Coloured window strips**. They show what is ACKed, sent, usable,
  buffered or expected, with `send_base` / `nextseqnum` / `rcv_base` markers, live in the
  lane headers and as snapshots next to each event.
- **Window view**: a modern take on the original animation, with sequence-number rows for
  sender and receiver, packets travelling between them and per-packet timer pies.
- **Live FSMs**: the state machines of rdt1.0–3.0 and the GBN/SR pseudocode, with
  every transition highlighted as it fires.
- **Interactive channel**: click a packet in flight to lose it, Shift+click
  (or right-click) to flip bits. You can also set random loss and bit-error rates with a seeded RNG.
- **Play, step, step back, jump**: the simulation is replayed from its inputs, so
  going back or clicking a log entry lands exactly on that event.
- **16 preset scenarios**, ready to present:
  - rdt1.0 with an unreliable channel
  - rdt2.0 NAK and its fatal flaw
  - rdt2.1 / rdt2.2
  - rdt3.0 cases (a)–(d)
  - stop-and-wait vs. pipelining
  - GBN in action
  - SR in action
  - SR with too few sequence numbers (the receiver accepts an old packet as new)
- **Protocol errors are detected**: with k-bit sequence numbers the app notices when
  an old packet is accepted as new data, or when data is delivered twice or out of order.
- **Performance panel**: measured sender utilisation next to
  U = N·(L/R) / (RTT + L/R), plus a throughput / utilisation calculator.
- **Made for the classroom**: presenter mode with larger fonts, light and dark
  theme, English / German, keyboard shortcuts, and a responsive layout down to phone size.
- **No build step**: plain HTML, CSS and JavaScript. It runs from `file://` (even
  from a USB stick) or any static web server.

<!-- TCP is disabled for now. To re-enable it, restore these sections together with the
     code (index.html, js/app.js, js/scenarios.js, tests).

- **TCP connection management**: listen() / connect() / send() /
  close(), three-way handshake, teardown, TIME_WAIT and connection refused (RST),
  with the client and server lifecycle FSMs.

### TCP congestion control page (`cc.html`)

- cwnd over transmission rounds: ssthresh (dashed),
  shaded slow start, ✕ timeout and ◆ 3 duplicate ACKs.
- Scripted congestion events or a bottleneck link where 1–3
  flows share capacity C and a drop-tail buffer B.
- Tahoe, Reno, CUBIC (RFC 9438) and BBR v1 with live FSMs, fairness phase plot
  Jain index, average throughput 0.75·W/RTT and flow control via rwnd.
-->

## Protocols

| Protocol | What it adds |
|---|---|
| rdt1.0 | reliable channel, no feedback |
| rdt2.0 | checksum, ACK / NAK |
| rdt2.1 | sequence numbers 0/1 against corrupt ACKs/NAKs |
| rdt2.2 | NAK-free: duplicate ACK instead of NAK |
| rdt3.0 | countdown timer against loss (stop-and-wait) |
| Go-Back-N | window of N, cumulative ACKs, single timer |
| Selective Repeat | individual ACKs, receiver buffer, one timer per packet |

## A look around

| | |
|:--:|:--:|
| <a href="docs/screenshots/sequence-diagram.png"><img src="docs/screenshots/sequence-diagram.png" alt="Sequence diagram"></a> | <a href="docs/screenshots/window-view.png"><img src="docs/screenshots/window-view.png" alt="Window view"></a> |
| **Sequence diagram:** GBN in action with coloured windows and the GBN pseudocode | **Window view:** Selective Repeat with per-packet timers and the receiver buffer |
| <a href="docs/screenshots/sr-sequence-numbers.png"><img src="docs/screenshots/sr-sequence-numbers.png" alt="SR with too few sequence numbers"></a> | <a href="docs/screenshots/fsm-dark.png"><img src="docs/screenshots/fsm-dark.png" alt="rdt3.0 FSM in dark mode"></a> |
| **Too few sequence numbers:** with N = 3 and seq# 0..3 an old pkt0 is accepted as new data | **Live FSM:** rdt3.0 premature timeout, dark mode, wide side panel |
| <a href="docs/screenshots/performance.png"><img src="docs/screenshots/performance.png" alt="Performance panel"></a> | <a href="docs/screenshots/phone.png"><img src="docs/screenshots/phone.png" alt="Phone layout" width="260"></a> |
| **Performance:** pipelining with N = 3 vs. U = N·(L/R)/(RTT + L/R) | **Phone layout** |

## How it works

```mermaid
flowchart LR
    CFG["config + recorded inputs<br/>(scenario, clicks, rdt_send, settings)"] --> SIM

    subgraph Core["js/core"]
        SIM["Simulator<br/>virtual clock, event queue,<br/>seeded RNG, replay"]
        CH["Channel<br/>delay, L/R, jitter,<br/>loss, bit errors"]
        SIM <--> CH
    end

    subgraph Protocols["js/protocols"]
        S["sender engine"]
        R["receiver engine"]
    end

    SIM -- "rdt_send, rdt_rcv, timeout" --> S & R
    S & R -- "udt_send, timers,<br/>deliver_data, log, FSM" --> SIM

    SIM --> V["Views<br/>sequence diagram · windows · FSM · log · stats"]
```

* **Simulator** (`js/core/sim.js`): a discrete-event simulation on a virtual clock. All
  randomness comes from a seeded RNG, and every user action is recorded together with the
  number of events processed before it. Replaying config + inputs reproduces any
  state, which is how *step back* and *jump to log entry* work.
* **Protocol engines** (`js/protocols/`) are small objects per side that react to
  `rdt_send`, `rdt_rcv` and `timeout` exactly like the textbook FSMs. They only see what is on
  the wire. A hidden payload id lets the simulator detect wrong deliveries without
  the engine knowing.
* **Views** (`js/views/`) render SVG from the simulator state each frame. Clicks on
  packets become recorded inputs.
* **Scenarios** (`js/scenarios.js`) are configs plus scripted fates such as *"lose the first
  copy of pkt2"*, so every example plays out the same way each time.

## Quick start

Use the hosted instance at **<https://transport.gdi.kn-testbed.net>**, or run it locally.
There are no dependencies and no build step:

```sh
git clone <this repository> && cd sr_gbn_visualizer
xdg-open index.html            # works straight from file://
# or serve it:
python3 -m http.server 8000    # http://localhost:8000
```

To deploy it to a static web server, use `deploy.sh`. It runs the tests first and then
copies only the files the app needs, never `.git`, tests or docs:

```sh
./deploy.sh -n user@host          # dry run: show what would change
./deploy.sh user@host             # → user@host:/srv/transport_gdi/
./deploy.sh user@host:/other/dir  # custom web root
```

Only the web fonts come from Google Fonts. Without network access the app falls back to
system fonts.

**Sharing:** *Copy link* puts the protocol, settings and scenario into the URL, e.g.
`…/#sc=gbn-action` opens the GBN example directly.

## Controls

| Input | Action |
|---|---|
| <kbd>Space</kbd> | play / pause |
| <kbd>→</kbd> / <kbd>←</kbd> | step to the next event / step back |
| <kbd>S</kbd> | `rdt_send()`: hand one data unit to the sender |
| <kbd>R</kbd> | reset |
| <kbd>1</kbd> / <kbd>2</kbd> | sequence diagram / window view |
| <kbd>+</kbd> / <kbd>−</kbd> | speed |
| <kbd>F</kbd> | fullscreen |
| click a packet in flight | lose it |
| <kbd>Shift</kbd>+click or right-click | corrupt it (bit error) |
| mouse wheel on the diagram | scroll through time (double-click to follow *now* again) |
| click a log entry | jump to that event |

## Development

```sh
node --test tests/*.test.js
```

The tests run the protocol engines headless in Node (≥ 18). They check that every
scenario produces its expected event sequence, for example *"rcv pkt3, discard,
send ACK1 … pkt2 timeout, resend pkt2, pkt3, pkt4, pkt5"* for Go-Back-N. They also check
that SR with too few sequence numbers fails as expected, and that the same seed and
inputs always give the same run, which step back relies on.

```
index.html            page shell
css/app.css           design tokens (light/dark), layout
js/core/              simulator (event queue, replay), channel, sequence-number space
js/protocols/         rdt1.0–3.0, GBN, SR engines + FSM definitions
js/scenarios.js       preset scenarios
js/i18n.js            English / German strings
js/views/             sequence diagram, window view, FSM, log, stats
js/ui/                settings panel, shared header logic (language, theme, presenter mode)
js/app.js             controller (animation loop, inputs, URL, keyboard)
tests/                node:test suites
docs/screenshots/     README images
```

To add a scenario, append an entry to `js/scenarios.js`: a protocol, a config and
optional `rules` that lose, corrupt or delay specific packets, e.g.
`{ dir: 'data', seq: 2, nth: 1, fate: 'lose' }`.

## Credits

- Inspired by the Go-Back-N / Selective Repeat animation of the TKN group,
  TU Berlin (Johannes Kessler, 2012).

## License

Copyright © 2026 Fabian Ihle, Chair of Communication Networks
(Lehrstuhl Kommunikationsnetze), University of Tübingen.

Licensed under the GNU Affero General Public License, version 3 only
(AGPL-3.0-only). See [LICENSE](LICENSE) and [COPYRIGHT](COPYRIGHT).
