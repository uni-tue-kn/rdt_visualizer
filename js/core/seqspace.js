/*
 * Sequence number space: either unbounded (k = 0) or k-bit (modulo 2^k).
 *
 * Protocol engines keep "true" (unbounded) counters for their own bookkeeping
 * but only ever put wire(n) on the wire, and interpret received numbers relative
 * to their own base. With too few sequence numbers this reproduces exactly the
 * ambiguity shown on slide 49 (SR: caution with cycling sequence numbers).
 */
(function (RDT) {
  'use strict';

  function SeqSpace(k) {
    this.k = k > 0 ? k : 0;
    this.M = this.k ? Math.pow(2, this.k) : Infinity;
  }

  SeqSpace.prototype.bounded = function () {
    return this.M !== Infinity;
  };

  /** Number that goes on the wire for true sequence number n. */
  SeqSpace.prototype.wire = function (n) {
    if (!this.bounded()) return n;
    return ((n % this.M) + this.M) % this.M;
  };

  /** Forward distance from true base to wire number w: [0, M) when bounded. */
  SeqSpace.prototype.fwd = function (w, base) {
    if (!this.bounded()) return w - base;
    return (((w - base) % this.M) + this.M) % this.M;
  };

  /** Backward distance from true base to wire number w: [0, M) when bounded. */
  SeqSpace.prototype.back = function (w, base) {
    if (!this.bounded()) return base - w;
    return (((base - w) % this.M) + this.M) % this.M;
  };

  /** Human readable list of all sequence numbers, e.g. "0..7" or "0, 1, 2, ...". */
  SeqSpace.prototype.describe = function () {
    return this.bounded() ? '0…' + (this.M - 1) : '0, 1, 2, …';
  };

  RDT.SeqSpace = SeqSpace;
})(globalThis.RDT = globalThis.RDT || {});
