/* =====================================================================
   EdgePlan engine: Monte Carlo blackjack simulator + betting maths.
   Plain JavaScript, no dependencies. Runs in a Web Worker (importScripts),
   on the page (<script>), and in Node (require) for the tests.

   Simulation: real shoes (Fisher-Yates shuffle, cut card), basic strategy
   built from the rules, Hi-Lo true count, optional index plays. For every
   round it records the result (in units of the initial bet) under the true
   count the bet was placed at. Betting maths then turns that per-count
   table into EV, SD, risk of ruin, N0, SCORE and an optimal ramp.
   ===================================================================== */
(function (root) {
  "use strict";

  const TC_MIN = -10, TC_MAX = 12;           // true-count bins; counts beyond are clamped in
  const NBINS = TC_MAX - TC_MIN + 1;

  const DEFAULT_RULES = {
    decks: 6, h17: false, bjPay: 1.5, das: true, surrender: "late", rsa: false,
    doubleOn: "any", pen: 0.75, maxHands: 4, devs: "i18", tcMethod: "floor-half", errorRate: 0
  };

  // ---------- Random numbers: sfc32 (128-bit state, fast, long period) ----------
  function makeRng(seed) {
    let a = 0x9e3779b9, b = 0x243f6a88, c = 0xb7e15162, d = seed >>> 0;
    const next = () => {
      a |= 0; b |= 0; c |= 0; d |= 0;
      const t = (((a + b) | 0) + d) | 0;
      d = (d + 1) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11); c = (c + t) | 0;
      return (t >>> 0) / 4294967296;
    };
    for (let i = 0; i < 15; i++) next();
    return next;
  }

  // Card values 1..10 (1 = ace, 10 = any ten-value card). Hi-Lo tags.
  const HILO = [0, -1, 1, 1, 1, 1, 1, 0, 0, 0, -1];

  // ---------- Basic strategy, built from the rules ----------
  // Actions: H hit, S stand, D double (else hit), X double (else stand), P split, R surrender.
  function buildStrategy(r) {
    const H17 = r.h17, few = r.decks <= 2;
    const hard = [], soft = [], pair = [], surr = [];
    for (let t = 0; t <= 21; t++) { hard[t] = []; soft[t] = []; surr[t] = []; }
    for (let v = 0; v <= 10; v++) pair[v] = [];
    const ups = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const in_ = (u, lo, hi) => u >= lo && u <= hi;
    for (const u of ups) {
      // Hard totals
      for (let t = 4; t <= 21; t++) {
        let a = "H";
        if (t >= 17) a = "S";
        else if (t >= 13) a = in_(u, 2, 6) ? "S" : "H";
        else if (t === 12) a = in_(u, 4, 6) ? "S" : "H";
        else if (t === 11) a = (u !== 1 || H17 || few) ? "D" : "H";
        else if (t === 10) a = in_(u, 2, 9) ? "D" : "H";
        else if (t === 9) a = (in_(u, 3, 6) || (few && u === 2)) ? "D" : "H";
        else if (t === 8) a = (r.decks === 1 && in_(u, 5, 6)) ? "D" : "H";
        hard[t][u] = a;
      }
      // Soft totals (ace counted as 11)
      for (let t = 12; t <= 21; t++) {
        let a = "S";
        if (t === 12) a = "H"; // A,A when not splitting
        else if (t <= 14) a = in_(u, 5, 6) ? "D" : "H";
        else if (t <= 16) a = in_(u, 4, 6) ? "D" : "H";
        else if (t === 17) a = in_(u, 3, 6) ? "D" : "H";
        else if (t === 18) a = (in_(u, 3, 6) || (H17 && u === 2)) ? "X" : (in_(u, 7, 8) || u === 2) ? "S" : "H";
        else if (t === 19) a = (H17 && u === 6) ? "X" : "S";
        soft[t][u] = a;
      }
      // Pairs: true = split
      const das = r.das;
      pair[1][u] = true;
      pair[2][u] = das ? in_(u, 2, 7) : in_(u, 4, 7);
      pair[3][u] = das ? in_(u, 2, 7) : in_(u, 4, 7);
      pair[4][u] = das ? in_(u, 5, 6) : false;
      pair[5][u] = false;
      pair[6][u] = das ? in_(u, 2, 6) : in_(u, 3, 6);
      pair[7][u] = in_(u, 2, 7);
      pair[8][u] = true;
      pair[9][u] = in_(u, 2, 6) || in_(u, 8, 9);
      pair[10][u] = false;
      // Surrender (hard totals, first two cards)
      for (let t = 4; t <= 21; t++) surr[t][u] = false;
      if (r.surrender === "late") {
        surr[16][u] = in_(u, 9, 10) || u === 1;
        surr[15][u] = u === 10 || (H17 && u === 1);
        if (H17 && u === 1) surr[17][u] = true;
      } else if (r.surrender === "early") {
        // Early surrender (before the dealer checks): wider against ten and ace
        if (u === 1) { for (const t of [5, 6, 7, 12, 13, 14, 15, 16, 17]) surr[t][u] = true; }
        if (u === 10) { for (const t of [14, 15, 16]) surr[t][u] = true; }
        if (u === 9) surr[16][u] = true;
      }
    }
    // 8,8 vs ace under H17 late surrender: surrender instead of split
    const surr88 = r.surrender !== "none" && H17;
    return { hard, soft, pair, surr, surr88 };
  }

  // ---------- Index plays (Hi-Lo) ----------
  // kind: h hard, s soft, p pair (value), r surrender. ge: act when TC >= n. lt: act when TC < n.
  const I18 = [
    { k: "h", t: 16, u: 10, a: "S", ge: 0 }, { k: "h", t: 15, u: 10, a: "S", ge: 4 },
    { k: "p", t: 10, u: 5, a: "P", ge: 5 }, { k: "p", t: 10, u: 6, a: "P", ge: 4 },
    { k: "h", t: 10, u: 10, a: "D", ge: 4 }, { k: "h", t: 12, u: 3, a: "S", ge: 2 },
    { k: "h", t: 12, u: 2, a: "S", ge: 3 }, { k: "h", t: 11, u: 1, a: "D", ge: 1 },
    { k: "h", t: 9, u: 2, a: "D", ge: 1 }, { k: "h", t: 10, u: 1, a: "D", ge: 4 },
    { k: "h", t: 9, u: 7, a: "D", ge: 3 }, { k: "h", t: 16, u: 9, a: "S", ge: 5 },
    { k: "h", t: 13, u: 2, a: "H", lt: -1 }, { k: "h", t: 12, u: 4, a: "H", lt: 0 },
    { k: "h", t: 12, u: 5, a: "H", lt: -2 }, { k: "h", t: 12, u: 6, a: "H", lt: -1 },
    { k: "h", t: 13, u: 3, a: "H", lt: -2 }
  ];
  // Fab 4 surrenders: surrender when TC >= ge (overrides basic surrender both ways)
  const FAB4 = [
    { k: "r", t: 14, u: 10, ge: 3 }, { k: "r", t: 15, u: 10, ge: 0 },
    { k: "r", t: 15, u: 9, ge: 2 }, { k: "r", t: 15, u: 1, ge: 1 }
  ];
  const EXTRA = [
    { k: "h", t: 8, u: 6, a: "D", ge: 2 }, { k: "s", t: 19, u: 4, a: "X", ge: 3 },
    { k: "s", t: 19, u: 5, a: "X", ge: 1 }, { k: "s", t: 19, u: 6, a: "X", ge: 1 },
    { k: "p", t: 10, u: 4, a: "P", ge: 6 }
  ];
  function buildIndex(r) {
    const map = new Map();
    if (r.devs === "none") return { map, insurance: 99 };
    const list = I18.concat(r.surrender === "none" ? [] : FAB4, r.devs === "full" ? EXTRA : []);
    for (const d of list) map.set(d.k + d.t + "_" + d.u, d);
    return { map, insurance: 3 };
  }

  // ---------- Simulator ----------
  function createSim(rulesIn, seed) {
    const r = Object.assign({}, DEFAULT_RULES, rulesIn);
    const rand = makeRng(seed || 1);
    const strat = buildStrategy(r);
    const idx = buildIndex(r);
    const nCards = 52 * r.decks;
    const shoe = new Int8Array(nCards);
    const cut = Math.max(1, Math.min(nCards - 10, Math.round(nCards * r.pen)));
    const half = r.tcMethod.endsWith("half"), full = r.tcMethod.endsWith("full");
    const trunc = r.tcMethod.startsWith("trunc");
    const err = r.errorRate || 0;
    let pos = 0, rc = 0;

    const stats = { n: new Float64Array(NBINS), s: new Float64Array(NBINS), s2: new Float64Array(NBINS), rounds: 0 };

    function shuffle() {
      let i = 0;
      for (let d = 0; d < r.decks; d++) for (let v = 1; v <= 13; v++) for (let k = 0; k < 4; k++) shoe[i++] = v > 10 ? 10 : v;
      for (let j = nCards - 1; j > 0; j--) {
        const k = (rand() * (j + 1)) | 0; const t = shoe[j]; shoe[j] = shoe[k]; shoe[k] = t;
      }
      pos = 0; rc = 0;
    }
    function see(c) {
      rc += HILO[c];
      if (err > 0 && rand() < err) rc += rand() < 0.5 ? 1 : -1;
    }
    function drawHidden() {
      if (pos >= nCards) { // ran out mid-round (rare, small shoes): continue from a fresh shoe
        const keep = rc; shuffle(); rc = keep;
      }
      return shoe[pos++];
    }
    function draw() { const c = drawHidden(); see(c); return c; }
    function trueCount() {
      const left = nCards - pos;
      let d;
      if (half) d = Math.max(0.5, Math.round(left / 26) / 2);
      else if (full) d = Math.max(1, Math.round(left / 52));
      else d = Math.max(0.25, left / 52);
      const t = rc / d;
      return trunc ? Math.trunc(t) : Math.floor(t);
    }

    // Per-round hand storage (up to maxHands after splits)
    const MAXH = Math.max(1, r.maxHands);
    const hHard = new Int32Array(MAXH), hAce = new Uint8Array(MAXH), hN = new Int32Array(MAXH);
    const hBet = new Float64Array(MAXH), hState = new Uint8Array(MAXH); // 0 live, 1 stood, 2 bust, 3 surrendered
    const hSplitAce = new Uint8Array(MAXH), hFirst = new Int8Array(MAXH);
    let nh = 0, splitDone = false;

    const tot = (i) => (hAce[i] && hHard[i] + 10 <= 21) ? hHard[i] + 10 : hHard[i];
    const isSoft = (i) => hAce[i] && hHard[i] + 10 <= 21;
    function add(i, c) { hHard[i] += c; if (c === 1) hAce[i] = 1; hN[i]++; }

    function canDoubleHand(i) {
      if (hN[i] !== 2 || hSplitAce[i]) return false;
      if (splitDone && !r.das) return false;
      if (r.doubleOn === "any") return true;
      if (isSoft(i)) return false;
      const t = hHard[i];
      return r.doubleOn === "9-11" ? (t >= 9 && t <= 11) : (t >= 10 && t <= 11);
    }

    // Decide one action for hand i against upcard u at true count tc.
    function decide(i, u, tc) {
      const t = tot(i), soft = isSoft(i);
      const two = hN[i] === 2;
      const pairV = (two && hFirst[i] !== 0 && hHard[i] === 2 * hFirst[i]) ? hFirst[i] : 0;
      const canSplit = pairV && nh < MAXH && (!hSplitAce[i] || (r.rsa && pairV === 1));
      const canSurr = two && !splitDone && r.surrender === "late";
      const canDbl = canDoubleHand(i);
      const map = idx.map;

      if (hSplitAce[i]) {
        if (canSplit) return "P";
        return "S";
      }
      // Surrender
      if (canSurr && !soft) {
        if (pairV === 8 && u === 1 && strat.surr88) return "R";
        const d = map.get("r" + t + "_" + u);
        if (d) { if (tc >= d.ge) return "R"; }
        else if (pairV !== 8 && strat.surr[t][u]) return "R";
      }
      // Split
      if (canSplit) {
        const d = map.get("p" + pairV + "_" + u);
        if (d && tc >= d.ge) return "P";
        if (strat.pair[pairV][u]) return "P";
      }
      // Hit / stand / double
      let a;
      if (soft) {
        a = strat.soft[t][u];
        const d = map.get("s" + t + "_" + u);
        if (d && ((d.ge !== undefined && tc >= d.ge) || (d.lt !== undefined && tc < d.lt))) a = d.a;
      } else {
        a = t >= 4 ? strat.hard[t][u] : "H";
        const d = map.get("h" + t + "_" + u);
        if (d && ((d.ge !== undefined && tc >= d.ge) || (d.lt !== undefined && tc < d.lt))) a = d.a;
      }
      if (a === "D") return canDbl ? "D" : "H";
      if (a === "X") return canDbl ? "D" : "S";
      return a;
    }

    // Early-surrender decision (before the peek), hard totals and pairs only
    function earlySurrender(u, tc) {
      const t = tot(0);
      if (isSoft(0)) return false;
      if (hHard[0] === 16 && hFirst[0] === 8) return u === 1;
      return !!strat.surr[t][u];
    }

    function dealerPlay(up, hole) {
      let hard = up + hole, ace = (up === 1 || hole === 1);
      for (;;) {
        const t = (ace && hard + 10 <= 21) ? hard + 10 : hard;
        const soft = ace && hard + 10 <= 21;
        if (t > 21) return 22;
        if (t > 17 || (t === 17 && !(soft && r.h17))) return t;
        const c = draw(); hard += c; if (c === 1) ace = true;
      }
    }

    // Play one round; returns the net result in units of the initial bet.
    function playRound(tc) {
      nh = 1; splitDone = false;
      hHard[0] = 0; hAce[0] = 0; hN[0] = 0; hBet[0] = 1; hState[0] = 0; hSplitAce[0] = 0;
      const p1 = draw(), up = draw(), p2 = draw(), hole = drawHidden();
      add(0, p1); add(0, p2); hFirst[0] = p1 === p2 ? p1 : 0;
      let res = 0;
      const pBJ = tot(0) === 21;
      const dBJ = (up === 1 && hole === 10) || (up === 10 && hole === 1);
      let tcNow = trueCount();

      // Insurance (count-based)
      if (up === 1 && !pBJ && tcNow >= idx.insurance) res += dBJ ? 1 : -0.5;
      // Early surrender
      if (r.surrender === "early" && !pBJ && (up === 1 || up === 10) && earlySurrender(up, tcNow)) {
        see(hole); return res - 0.5;
      }
      if (dBJ) { see(hole); return res + (pBJ ? 0 : -1); }
      if (pBJ) { see(hole); return res + r.bjPay; }

      // Player hands
      for (let i = 0; i < nh; i++) {
        if (hN[i] === 1) { // a split hand waiting for its second card
          add(i, draw());
          if (hSplitAce[i]) {
            const pv = hFirst[i];
            hFirst[i] = (hHard[i] === 2 * pv) ? pv : 0;
          }
        }
        while (hState[i] === 0) {
          const t = tot(i);
          if (t > 21) { hState[i] = 2; break; }
          if (t === 21) { hState[i] = 1; break; }
          tcNow = trueCount();
          const a = decide(i, up, tcNow);
          if (a === "S") hState[i] = 1;
          else if (a === "H") add(i, draw());
          else if (a === "D") { hBet[i] *= 2; add(i, draw()); hState[i] = tot(i) > 21 ? 2 : 1; }
          else if (a === "R") hState[i] = 3;
          else if (a === "P") {
            const v = hFirst[i], j = nh++;
            splitDone = true;
            hHard[i] = v; hAce[i] = v === 1 ? 1 : 0; hN[i] = 1;
            hHard[j] = v; hAce[j] = v === 1 ? 1 : 0; hN[j] = 1; hBet[j] = hBet[i]; hState[j] = 0;
            hFirst[j] = v; hFirst[i] = v;
            hSplitAce[i] = hSplitAce[j] = v === 1 ? 1 : 0;
            add(i, draw());
            hFirst[i] = (hHard[i] === 2 * v) ? v : 0;
            if (v === 1 && !(r.rsa && hFirst[i] === 1 && nh < MAXH)) hState[i] = 1;
          }
          if (hSplitAce[i] && hState[i] === 0 && !(r.rsa && hFirst[i] === 1 && nh < MAXH)) hState[i] = 1;
        }
      }

      let live = false;
      for (let i = 0; i < nh; i++) if (hState[i] === 1) { live = true; break; }
      see(hole);
      const d = live ? dealerPlay(up, hole) : 0;
      for (let i = 0; i < nh; i++) {
        const b = hBet[i];
        if (hState[i] === 3) res -= 0.5 * b;
        else if (hState[i] === 2) res -= b;
        else {
          const t = tot(i);
          if (d > 21 || t > d) res += b; else if (t < d) res -= b;
        }
      }
      return res;
    }

    // Run n rounds, accumulating into stats.
    function run(n) {
      const N = stats.n, S = stats.s, S2 = stats.s2;
      for (let k = 0; k < n; k++) {
        if (pos >= cut) shuffle();
        let tc = trueCount();
        if (tc < TC_MIN) tc = TC_MIN; else if (tc > TC_MAX) tc = TC_MAX;
        const x = playRound(tc);
        const b = tc - TC_MIN;
        N[b]++; S[b] += x; S2[b] += x * x;
      }
      stats.rounds += n;
      return stats;
    }

    shuffle();
    // Exposed for tests: play with a stacked shoe
    function stack(cards) { shuffle(); for (let i = 0; i < cards.length; i++) shoe[i] = cards[i]; pos = 0; rc = 0; }
    return { run, stats, rules: r, playRound, stack };
  }

  // ---------- Stats helpers ----------
  function emptyStats() { return { n: new Array(NBINS).fill(0), s: new Array(NBINS).fill(0), s2: new Array(NBINS).fill(0), rounds: 0 }; }
  function mergeStats(into, add) {
    for (let i = 0; i < NBINS; i++) { into.n[i] += add.n[i]; into.s[i] += add.s[i]; into.s2[i] += add.s2[i]; }
    into.rounds += add.rounds;
    return into;
  }
  function toPlain(st) { return { n: Array.from(st.n), s: Array.from(st.s), s2: Array.from(st.s2), rounds: st.rounds }; }
  function overall(st) {
    let n = 0, s = 0, s2 = 0;
    for (let i = 0; i < NBINS; i++) { n += st.n[i]; s += st.s[i]; s2 += st.s2[i]; }
    return { n, edge: s / n, m2: s2 / n, se: Math.sqrt((s2 / n - (s / n) ** 2) / n) };
  }
  // Per-count table: frequency, edge, second moment (smoothed for thin bins)
  function table(st) {
    let total = 0; for (let i = 0; i < NBINS; i++) total += st.n[i];
    const rows = [];
    for (let i = 0; i < NBINS; i++) {
      const n = st.n[i];
      rows.push({ tc: i + TC_MIN, n, f: total ? n / total : 0, e: n ? st.s[i] / n : 0, m2: n ? st.s2[i] / n : 1.3 });
    }
    return rows;
  }

  // ---------- Betting maths ----------
  // ramp: units to bet at each bin (index = tc - TC_MIN); 0 = sit out (wonging).
  function evaluate(st, ramp, opts) {
    const rows = table(st);
    let ev = 0, m2 = 0, avg = 0, played = 0;
    for (let i = 0; i < NBINS; i++) {
      const b = ramp[i], f = rows[i].f;
      ev += f * b * rows[i].e; m2 += f * b * b * rows[i].m2; avg += f * b; if (b > 0) played += f;
    }
    const v = Math.max(1e-12, m2 - ev * ev);
    const unit = opts.unit, rph = opts.rph, B = opts.bankroll / unit;
    const ror = ev <= 0 ? 1 : Math.min(1, Math.exp(-2 * ev * B / v));
    const n0 = ev > 0 ? v / (ev * ev) : Infinity;
    const evHr = ev * rph * unit, sdHr = Math.sqrt(v * rph) * unit;
    const ceHr = (ev * unit - v * unit * unit / (2 * opts.bankroll)) * rph; // log-utility certainty equivalent
    const di = ev > 0 ? ev / Math.sqrt(v) : 0;
    return {
      ev, variance: v, avgBet: avg, played,
      winRate: avg > 0 ? ev / avg : 0,
      evHr, sdHr, ror, n0, n0Hours: n0 / rph, ceHr,
      // SCORE: EV per hour for a $10,000 bankroll at optimal (Kelly) betting with this ramp shape
      score: di * di * 10000 * rph,
      di
    };
  }

  // Optimal ramp: Kelly-proportional bets (B * e / m2), rounded to whole units,
  // capped by max spread and table max, kept non-decreasing in count, then scaled
  // to the largest EV whose risk of ruin meets the target.
  function optimize(st, opts) {
    const rows = table(st);
    const unit = opts.unit, B = opts.bankroll / unit;
    const cap = Math.max(1, Math.min(opts.maxSpread || 12, opts.tableMax ? Math.floor(opts.tableMax / unit) : 1e9));
    const wong = opts.wongIn; // number or null
    const minN = Math.max(2000, st.rounds * 1e-5);
    // Edge used for sizing: pool thin bins with neighbours so noise doesn't drive bets
    const e = rows.map((r, i) => {
      if (r.n >= minN) return r;
      let n = 0, s = 0, m = 0;
      for (let j = i; j >= 0 && j < NBINS && n < minN; j += (r.tc > 0 ? -1 : 1)) { n += rows[j].n; s += rows[j].e * rows[j].n; m += rows[j].m2 * rows[j].n; }
      return { tc: r.tc, n: r.n, f: r.f, e: n ? s / n : 0, m2: n ? m / n : 1.3 };
    });
    const target = opts.ror;
    let best = null, safest = null;
    for (let g = 0; g <= 120; g++) {
      const k = Math.pow(10, -3 + g * 3.5 / 120); // 0.001 .. ~3 Kelly
      const ramp = new Array(NBINS);
      let prev = 1;
      for (let i = 0; i < NBINS; i++) {
        const kelly = B * Math.max(0, e[i].e) / Math.max(0.5, e[i].m2);
        let b = Math.round(k * kelly);
        b = Math.max(prev, Math.max(1, Math.min(cap, b)));
        prev = b;
        ramp[i] = b;
      }
      if (wong !== null && wong !== undefined) for (let i = 0; i < NBINS; i++) if (i + TC_MIN < wong) ramp[i] = 0;
      const res = evaluate(st, ramp, opts);
      if (!safest || res.ror < safest.res.ror) safest = { ramp, res };
      if (res.ev > 0 && res.ror <= target + 1e-9 && (!best || res.evHr > best.res.evHr + 1e-9)) best = { ramp, res };
    }
    const pick = best || safest;
    return { ramp: pick.ramp, res: pick.res, meetsTarget: !!best, spread: Math.max(...pick.ramp) };
  }

  // Normal CDF (Abramowitz-Stegun 7.1.26 via erf)
  function phi(x) {
    const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
    return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
  }
  function trip(res, hours, lossAmount) {
    const mean = res.evHr * hours, sd = res.sdHr * Math.sqrt(hours);
    return {
      mean, sd,
      lo68: mean - sd, hi68: mean + sd, lo95: mean - 1.96 * sd, hi95: mean + 1.96 * sd,
      pLoss: phi((0 - mean) / Math.max(sd, 1e-9)),
      pLoseAmount: phi((-lossAmount - mean) / Math.max(sd, 1e-9))
    };
  }

  const api = {
    TC_MIN, TC_MAX, NBINS, DEFAULT_RULES, makeRng, buildStrategy, buildIndex,
    createSim, emptyStats, mergeStats, toPlain, overall, table, evaluate, optimize, trip, phi
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.EdgeEngine = api;
})(typeof self !== "undefined" ? self : this);
