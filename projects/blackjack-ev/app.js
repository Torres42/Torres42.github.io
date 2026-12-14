/* EdgePlan page logic: Quick mode, Advanced mode (live simulation in Web Workers),
   charts, Learn panel, and the saved-game library. Engine maths live in engine.js. */
(function () {
  "use strict";
  const E = window.EdgeEngine;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  document.getElementById("year").textContent = new Date().getFullYear();

  // ---------- Storage (wrapped: private windows can throw) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };

  // ---------- Formatting ----------
  const money = (x, dp) => {
    if (!isFinite(x)) return "—";
    const d = dp !== undefined ? dp : (Math.abs(x) < 100 ? 2 : 0);
    const s = Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
    return (x < 0 ? "−$" : "$") + s;
  };
  const signedMoney = (x, dp) => (x > 0 ? "+" : "") + money(x, dp);
  const pct = (x, dp = 1) => {
    if (!isFinite(x)) return "—";
    if (x >= 0.9995) return "100%";
    if (x > 0 && x < 0.001) return "<0.1%";
    return (x * 100).toFixed(dp).replace(/\.0+$/, "").replace("-", "−") + "%";
  };
  const big = (x) => !isFinite(x) ? "∞" : x >= 1e6 ? (x / 1e6).toFixed(1) + "M" : x >= 1e4 ? Math.round(x / 1e3) + "k" : Math.round(x).toLocaleString("en-US");
  const tcLabel = (t) => (t > 0 ? "+" : t < 0 ? "−" : "") + Math.abs(t);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // ---------- Glossary: hover text (short) and Learn panel (long) ----------
  const G = {
    winRate: ["Win rate", "Your edge over the house: average profit as a percent of your average initial bet.", "Average profit per round divided by your average initial bet. A basic-strategy player sits around −0.4% in a good shoe game; a counter with a decent spread is usually +0.5% to +1.5%."],
    evHr: ["EV per hour", "Average profit per hour over the long run.", "Expected value per hour: average profit per round × hands per hour × unit size. You won't see this number in any single session; it is what thousands of hours average out to."],
    sdHr: ["Standard deviation per hour", "Size of a typical hourly swing. About two hours in three land within one SD of the average.", "How far one hour's result typically strays from the average. For counters it is many times larger than EV per hour, which is why results look random for a long time."],
    ror: ["Risk of ruin", "Chance of losing the whole bankroll if you keep playing this way.", "Probability of losing your entire bankroll before it grows, assuming you never resize bets. Computed as e^(−2 · EV · B / variance), with B the bankroll in units. Most counters aim for 2% to 10%; full Kelly betting is about 13.5%."],
    n0: ["N0", "How long until skill outweighs luck.", "N-zero is the number of hands after which your expected win equals one standard deviation (variance ÷ EV²). Past N0 you are more likely than not to be ahead by skill, not luck. Shown in hands and in hours."],
    score: ["SCORE", "EV per hour for a $10,000 bankroll at optimal betting. Use it to compare games: higher is better.", "Standardized Comparison Of Risk and Expectation. It rescales any game and spread to the same $10,000 bankroll at Kelly-optimal bet sizing, so a deep-dealt H17 game and a shallow S17 game can be compared on one number. Here it is quoted per hour at your hands per hour."],
    ce: ["Certainty equivalent", "EV adjusted for how much risk you're taking.", "The guaranteed hourly amount that would feel as good as this risky game to a bettor with this bankroll (log utility): EV − variance ÷ (2 × bankroll). If it is negative, the ramp is too aggressive for the bankroll even though EV is positive."],
    ramp: ["Bet ramp", "Units to bet at each true count.", "A unit is the table minimum. The ramp says how many units to put out at each true count: flat at low counts, rising as the count climbs. Auto builds a Kelly-proportional ramp (bet ∝ edge ÷ variance), rounded to whole units, capped by your spread and table max, and scaled to your risk tolerance."],
    trip: ["Trip outlook", "Range of likely results for the hours planned.", "Over a short trip, luck dominates. The 68% range is where about two trips in three end; the 95% range covers about 19 in 20. Uses a normal approximation from EV and SD per hour."],
    tc: ["True count", "Running count divided by the decks left to play.", "Hi-Lo counts 2–6 as +1, 7–9 as 0 and tens and aces as −1. Dividing by decks remaining gives the true count, which tracks your edge: each +1 is worth roughly +0.5%. Floor rounds down (−0.5 becomes −1); truncate rounds toward zero. Half-deck estimation means you eyeball the discard tray to the nearest half deck."],
    pen: ["Penetration", "How far into the shoe the dealer deals before shuffling.", "75% penetration in a 6-deck shoe means 1.5 decks are cut off. Deeper penetration produces more high counts and is one of the biggest drivers of a counter's win rate."],
    spread: ["Bet spread", "Your biggest bet divided by your smallest.", "A 1–8 spread bets 1 unit at low counts and up to 8 at high ones. Wider spreads earn more but swing harder and draw more attention."],
    wong: ["Wonging", "Back-counting and only sitting down when the count is good.", "Named after Stanford Wong. You watch the table and play only when the true count is at or above your entry count, skipping the negative hands entirely. Hands per hour then means rounds dealt at the table you're watching."],
    devs: ["Deviations", "Changing basic strategy when the count says to.", "Index plays: for example, standing on 16 against a 10 when the true count is 0 or higher, or taking insurance at +3. The Illustrious 18 and Fab 4 (surrenders) capture most of the value. Full set adds a few soft doubles, 8 vs 6, and splitting tens against a 4."],
    bankroll: ["Bankroll", "Money set aside for counting only.", "Your total playing bankroll, separate from money you need. Risk of ruin is measured against it, so it should be money you can actually afford to lose."],
    h17: ["Soft 17", "Whether the dealer hits ace-six.", "H17 (dealer hits soft 17) costs the player about 0.2%. Prefer S17 tables when you can find them."],
    payout: ["Blackjack payout", "3:2 versus 6:5.", "A 6:5 payout takes about 1.4% from the player, more than a counter can win back. Treat 6:5 tables as unbeatable."],
    das: ["Double after split", "Whether you may double down on hands made by splitting.", "Worth about +0.14% to the player and changes which pairs basic strategy splits."],
    surrender: ["Surrender", "Giving up half your bet instead of playing the hand.", "Late surrender is offered after the dealer checks for blackjack (worth about +0.07%). Early surrender is before that check and is worth much more, but is rare."],
    error: ["Counting error rate", "Models your own mistakes.", "The share of cards you miscount by one point. Even small error rates shave EV, because they blur exactly the high counts where you bet big."],
    kelly: ["Kelly betting", "Betting in proportion to your edge.", "The Kelly criterion maximizes long-run bankroll growth by betting bankroll × edge ÷ variance. Full Kelly has about a 13.5% risk of ruin; most counters bet a fraction of it.", "https://en.wikipedia.org/wiki/Kelly_criterion"],
    sim: ["How it's calculated", "Monte Carlo simulation of real shoes.", "Every result comes from dealing real shuffled shoes, playing each hand by basic strategy plus your chosen deviations, and recording the result at each true count. That builds a table of frequency, edge and variance per count. EV = Σ f·b·e and variance = Σ f·b²·v − EV², where f is how often a count occurs, b is your bet there, e the edge and v the second moment of a hand. Quick mode reads tables simulated ahead of time (40 million rounds per game); Advanced runs a fresh one."]
  };
  (function buildLearn() {
    const body = $("#learn-body");
    // Optional 4th field: a link for further reading, put on the term's name
    const term = (t, url) => url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(t)}</a>` : esc(t);
    body.innerHTML = Object.entries(G).map(([k, [t, , long, url]]) => `<dt id="learn-${k}">${term(t, url)}</dt><dd>${esc(long)}</dd>`).join("");
    // Learn tab: the same entries as a page to read through
    $("#glossary").innerHTML = Object.values(G).map(([t, , long, url]) => `<dt>${term(t, url)}</dt><dd>${esc(long)}</dd>`).join("");
  })();
  const learn = $("#learn");
  function openLearn(term) {
    let found = false;
    $$("#learn dt").forEach((d) => { const on = d.id === "learn-" + term; d.classList.toggle("is-target", on); found = found || on; });
    learn.classList.toggle("has-target", found);
    if (typeof learn.showModal === "function") learn.showModal(); else learn.setAttribute("open", "");
    const t = document.getElementById("learn-" + term);
    if (t) t.scrollIntoView({ block: "start" });
  }
  document.addEventListener("click", (e) => {
    const q = e.target.closest(".q");
    if (q) { e.preventDefault(); openLearn(q.dataset.term); }
  });
  $("#learn-close").addEventListener("click", () => learn.close ? learn.close() : learn.removeAttribute("open"));
  learn.addEventListener("click", (e) => { if (e.target === learn && learn.close) learn.close(); });
  const q = (term) => `<button type="button" class="q" data-term="${term}" aria-label="What is ${esc(G[term][0])}?">?</button>`;

  // ---------- Tooltip: one floating box for [data-tip] elements and charts ----------
  const tip = $("#tip");
  function showTip(html, x, y) {
    tip.innerHTML = html; tip.classList.add("is-on");
    const w = tip.offsetWidth, h = tip.offsetHeight, pad = 12;
    let left = Math.min(Math.max(8, x - w / 2), window.innerWidth - w - 8);
    let top = y - h - pad; if (top < 8) top = y + pad + 8;
    tip.style.left = left + "px"; tip.style.top = top + "px";
  }
  const hideTip = () => tip.classList.remove("is-on");
  function tipFor(el) { const r = el.getBoundingClientRect(); showTip(esc(el.dataset.tip), r.left + r.width / 2, r.top); }
  document.addEventListener("mouseover", (e) => { const el = e.target.closest("[data-tip]"); if (el) tipFor(el); });
  document.addEventListener("mouseout", (e) => { const el = e.target.closest("[data-tip]"); if (el && !el.contains(e.relatedTarget)) hideTip(); });
  document.addEventListener("focusin", (e) => { const el = e.target.closest("[data-tip]"); if (el) tipFor(el); });
  document.addEventListener("focusout", hideTip);
  window.addEventListener("scroll", hideTip, { passive: true });

  // ---------- Tabs ----------
  const tabs = $$(".tab");
  function selectTab(id) {
    tabs.forEach((t) => {
      const on = t.id === id;
      t.setAttribute("aria-selected", on); t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    if (id === "tab-adv") onAdvChange();
    if (id === "tab-lib") renderLibrary();
    store.set("edgeplan:tab", id);
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => selectTab(t.id));
    t.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const n = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      n.focus(); selectTab(n.id);
    });
  });

  // Range outputs
  function syncOutputs(form) {
    $$(".range-row", form).forEach((r) => { const i = $("input", r), o = $("output", r); o.textContent = i.value + "%"; });
  }

  // ---------- Simulation keys and cache ----------
  const STANDARD = { bjPay: 1.5, das: true, surrender: "late", rsa: false, doubleOn: "any", pen: 0.75, devs: "i18", tcMethod: "floor-half", errorRate: 0 };
  function simRules(s) {
    return { decks: s.decks, h17: s.h17, bjPay: s.bjPay, das: s.das, surrender: s.surrender, rsa: s.rsa, doubleOn: s.doubleOn, pen: s.pen, devs: s.devs, tcMethod: s.tcMethod, errorRate: s.errorRate };
  }
  const keyOf = (r) => JSON.stringify(simRules(r));
  const cache = new Map();
  for (const [k, st] of Object.entries(window.EDGE_TABLES || {})) {
    const [d, s] = k.split("-");
    cache.set(keyOf(Object.assign({ decks: +d, h17: s === "H17" }, STANDARD)), st);
  }
  function quickStats(decks, h17) { return cache.get(keyOf(Object.assign({ decks, h17 }, STANDARD))); }

  // ---------- Shared result pieces ----------
  const SPREADS = [4, 6, 8, 12, 16];
  function spreadOptions(st, base) {
    const seen = new Set(), out = [];
    for (const cap of SPREADS) {
      const o = E.optimize(st, Object.assign({}, base, { maxSpread: cap }));
      if (seen.has(o.spread)) continue;
      seen.add(o.spread); out.push(o);
    }
    return out;
  }
  function rampText(ramp) {
    const parts = [];
    let prev = null;
    for (let t = -1; t <= 8; t++) {
      const b = ramp[t - E.TC_MIN];
      if (b !== prev) parts.push(t <= -1 ? `${b === 0 ? "sit out" : b + "u"} at ≤ −1` : `${b === 0 ? "sit out" : b + "u"} at ${tcLabel(t)}`);
      prev = b;
    }
    return parts.join(", ");
  }
  // Small number line of the ramp: true counts along the bottom, units bet above each, joined by a step line.
  function rampLine(ramp) {
    const at = (t) => ramp[t - E.TC_MIN];
    let maxU = 0; for (let t = -1; t <= 8; t++) maxU = Math.max(maxU, at(t));
    let tEnd = 8; for (let t = -1; t <= 8; t++) if (at(t) === maxU) { tEnd = t; break; }
    tEnd = Math.min(8, Math.max(3, tEnd + 1)); // one step past the top bet, at least to +3
    const ts = []; for (let t = -1; t <= tEnd; t++) ts.push(t);
    const step = 30, W = ts.length * step, top = 16, base = 48, H = 66;
    const y = (b) => base - (maxU ? b / maxU : 0) * (base - top);
    let d = "", g = "";
    ts.forEach((t, i) => {
      const b = at(t), x0 = i * step, x1 = x0 + step, cx = x0 + step / 2;
      d += (i ? `V${y(b)}` : `M${x0} ${y(b)}`) + `H${x1}`;
      g += `<text x="${cx}" y="${y(b) - 5}" text-anchor="middle" class="rl__u">${b === 0 ? "out" : b}</text>`;
      g += `<line x1="${cx}" x2="${cx}" y1="${base + 2}" y2="${base + 6}" class="rl__tick"/>`;
      g += `<text x="${cx}" y="${H - 1}" text-anchor="middle" class="rl__tc">${t === -1 ? "≤−1" : tcLabel(t)}</text>`;
    });
    return `<svg class="rampline" viewBox="-2 0 ${W + 4} ${H}" width="${W + 4}" height="${H}" role="img" aria-label="Bet ramp: ${esc(rampText(ramp))}">
      <line x1="0" x2="${W}" y1="${base + 2}" y2="${base + 2}" class="rl__axis"/>
      <path d="${d}" class="rl__step"/>${g}</svg>`;
  }
  function bannerHtml(list) {
    return list.map((w) => `<div class="banner" role="alert"><span class="banner__icon" aria-hidden="true">!</span><div><strong>${esc(w[0])}</strong><p>${esc(w[1])}</p></div></div>`).join("");
  }
  function gameWarnings(s, res) {
    const w = [];
    if (s.bjPay < 1.5) w.push(["6:5 blackjack: this game is unbeatable", "A 6:5 payout costs about 1.4%, more than counting wins back at any normal spread. Walk past this table."]);
    if (s.decks >= 4 && s.pen < 0.66) w.push(["Poor penetration", `Only ${Math.round(s.pen * 100)}% of the shoe is dealt, so high counts are rare. Look for 75% or deeper.`]);
    if (res && res.ev <= 0) w.push(["Negative EV at this spread", "With these rules and this bet ramp you lose money on average. Widen the spread, wong out of negative counts, or find a better table."]);
    return w;
  }

  // ---------- Charts (inline SVG, site tokens) ----------
  const NS = "http://www.w3.org/2000/svg";
  function niceTicks(lo, hi, n) {
    const span = hi - lo || 1, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) || 10 * mag;
    // Ticks always enclose [lo, hi] so nothing is drawn outside the axis
    const out = []; for (let v = Math.floor(lo / step) * step; v < hi + step - 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }
  const axisMoney = (v) => Math.abs(v) >= 1000 ? (v < 0 ? "−$" : "$") + (Math.abs(v) / 1000).toFixed(Math.abs(v) % 1000 ? 1 : 0) + "k" : money(v, 0);

  // Risk vs reward: each spread option by EV/hr (y) and risk of ruin (x)
  function drawRiskReward(el, opts, chosen) {
    const W = Math.max(300, el.clientWidth || 600), H = 290, m = { l: 56, r: 24, t: 30, b: 42 };
    const pts = opts.map((o) => ({ x: o.res.ror * 100, y: o.res.evHr, label: `1–${o.spread}`, o }));
    if (chosen) pts.push({ x: chosen.res.ror * 100, y: chosen.res.evHr, label: `Your plan (1–${chosen.spread})`, o: chosen, mine: true });
    const xMax = Math.max(5, ...pts.map((p) => Math.min(100, p.x))) * 1.15;
    const yTicks = niceTicks(Math.min(0, ...pts.map((p) => p.y)), Math.max(1, ...pts.map((p) => p.y)) * 1.08, 5);
    const yLo = yTicks[0], yHi = yTicks[yTicks.length - 1];
    const X = (v) => m.l + (Math.min(v, xMax) / xMax) * (W - m.l - m.r), Y = (v) => H - m.b - ((v - yLo) / (yHi - yLo)) * (H - m.t - m.b);
    let g = "";
    for (const t of yTicks) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="${t === 0 ? "var(--color-rule-strong)" : "var(--color-rule)"}"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end" font-size="12" fill="var(--color-text-muted)">${axisMoney(t)}</text>`;
    for (const t of niceTicks(0, xMax, 5)) g += `<text x="${X(t)}" y="${H - m.b + 18}" text-anchor="middle" font-size="12" fill="var(--color-text-muted)">${t}%</text>`;
    g += `<text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle" font-size="12" fill="var(--color-text-muted)">Risk of ruin</text>`;
    g += `<text x="${m.l - 8}" y="12" text-anchor="end" font-size="12" fill="var(--color-text-muted)">EV/hr</text>`;
    const placed = []; // label boxes already drawn, to nudge collisions apart
    pts.forEach((p, i) => {
      const cx = X(p.x), cy = Y(p.y);
      let ly = cy - 9;
      while (placed.some((b) => Math.abs(b.x - cx) < 48 && Math.abs(b.y - ly) < 14)) ly += 14;
      placed.push({ x: cx, y: ly });
      g += `<g class="pt" data-i="${i}"><circle cx="${cx}" cy="${cy}" r="16" fill="transparent"/>` +
        (p.mine ? `<circle cx="${cx}" cy="${cy}" r="7" fill="var(--color-surface)" stroke="var(--color-accent)" stroke-width="3"/>`
                : `<circle cx="${cx}" cy="${cy}" r="6" fill="var(--color-accent)" stroke="var(--color-surface)" stroke-width="2"/>`) +
        (p.mine ? "" : `<text x="${cx + 10}" y="${ly}" font-size="12" font-weight="700" fill="var(--color-text)">${esc(p.label)}</text>`) + `</g>`;
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Risk of ruin versus EV per hour for each spread">${g}</svg>
      <ul class="legend"><li><i style="--swatch: var(--color-accent); border-radius: 50%; width: .75rem"></i>Spread option (best EV inside your tolerance)</li>${chosen ? '<li><i style="--swatch: var(--color-surface); border: 3px solid var(--color-accent); border-radius: 50%; width: .75rem"></i>Your plan</li>' : ""}</ul>`;
    $$(".pt", el).forEach((n) => {
      const p = pts[+n.dataset.i];
      const h = `<b>${esc(p.label)}</b><br>${money(p.y)}/hr · RoR ${pct(p.o.res.ror)}<br>N0 ${big(p.o.res.n0Hours)} hours`;
      n.addEventListener("mousemove", (e) => showTip(h, e.clientX, e.clientY));
      n.addEventListener("mouseleave", hideTip);
    });
  }

  // Bankroll paths: 20 simulated runs (normal hourly steps), expected line, ±1 and ±2 SD bands
  let pathSeed = 1;
  function drawPaths(el, res, bankroll, hours) {
    const W = Math.max(300, el.clientWidth || 700), H = 320, m = { l: 60, r: 16, t: 16, b: 36 };
    const steps = Math.min(400, hours), dt = hours / steps;
    const rng = E.makeRng(pathSeed);
    const gauss = () => { let u = 0; while (u === 0) u = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng()); };
    const paths = [];
    for (let p = 0; p < 20; p++) {
      const pts = [bankroll]; let b = bankroll;
      for (let s = 1; s <= steps; s++) {
        if (b > 0) { b += res.evHr * dt + res.sdHr * Math.sqrt(dt) * gauss(); if (b < 0) b = 0; }
        pts.push(b);
      }
      paths.push(pts);
    }
    const band = (k, s) => bankroll + res.evHr * s * dt + k * res.sdHr * Math.sqrt(s * dt);
    const yMaxRaw = Math.max(band(2, steps), ...paths.map((p) => Math.max(...p)));
    const yMinRaw = Math.max(0, Math.min(band(-2, steps), ...paths.map((p) => Math.min(...p))));
    const yt = niceTicks(Math.min(0, yMinRaw), yMaxRaw, 5), yLo = yt[0], yHi = yt[yt.length - 1];
    const X = (s) => m.l + (s / steps) * (W - m.l - m.r), Y = (v) => H - m.b - ((v - yLo) / (yHi - yLo)) * (H - m.t - m.b);
    const area = (k) => { let d = ""; for (let s = 0; s <= steps; s++) d += (s ? "L" : "M") + X(s).toFixed(1) + "," + Y(Math.max(yLo, band(k, s))).toFixed(1); for (let s = steps; s >= 0; s--) d += "L" + X(s).toFixed(1) + "," + Y(Math.max(yLo, band(-k, s))).toFixed(1); return d + "Z"; };
    let g = `<path d="${area(2)}" fill="var(--color-depth-1)"/><path d="${area(1)}" fill="var(--color-depth-2)"/>`;
    for (const t of yt) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--color-rule)"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end" font-size="12" fill="var(--color-text-muted)">${axisMoney(t)}</text>`;
    for (const t of niceTicks(0, hours, 6)) g += `<text x="${X(t / dt)}" y="${H - m.b + 18}" text-anchor="middle" font-size="12" fill="var(--color-text-muted)">${t}h</text>`;
    for (const p of paths) g += `<polyline points="${p.map((v, s) => X(s).toFixed(1) + "," + Y(v).toFixed(1)).join(" ")}" fill="none" stroke="var(--ink-400)" stroke-opacity="0.55" stroke-width="1.25"/>`;
    g += `<line x1="${X(0)}" y1="${Y(bankroll)}" x2="${X(steps)}" y2="${Y(band(0, steps))}" stroke="var(--color-accent)" stroke-width="2.5"/>`;
    g += `<line class="xh" y1="${m.t}" y2="${H - m.b}" stroke="var(--color-text)" stroke-width="1" visibility="hidden"/><rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>`;
    const ruined = paths.filter((p) => p[p.length - 1] <= 0).length;
    el.innerHTML = `<div class="chart__head"><h2 class="sub">Bankroll paths</h2></div>
      <p class="note paths-note" style="margin-top: var(--space-2)">Twenty simulated runs from ${money(bankroll, 0)}. ${ruined ? `${ruined} of 20 went broke.` : "None went broke."} <button type="button" class="linkbtn" id="path-redo">Deal 20 new runs</button></p>
      <label class="field" style="width: 11rem; margin-block: var(--space-3)"><span class="field__label">Horizon</span><span class="select-wrap"><select class="select" id="path-h">${[["trip", "Trip hours"], ["100", "100 hours"], ["500", "500 hours"], ["2000", "2,000 hours"]].map(([v, t]) => `<option value="${v}" ${String(pathHorizon) === v ? "selected" : ""}>${t}</option>`).join("")}</select></span></label>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Twenty simulated bankroll paths with expected line and standard deviation bands">${g}</svg>
      <ul class="legend"><li><i class="line" style="--swatch: var(--color-accent)"></i>Expected</li><li><i style="--swatch: var(--color-depth-2)"></i>±1 SD</li><li><i style="--swatch: var(--color-depth-1)"></i>±2 SD</li><li><i class="line" style="--swatch: var(--ink-400)"></i>Simulated runs</li></ul>`;
    const svg = $("svg", el), xh = $(".xh", el);
    $(".hit", el).addEventListener("mousemove", (e) => {
      const r = svg.getBoundingClientRect(), sx = (e.clientX - r.left) * (W / r.width);
      const s = Math.max(0, Math.min(steps, Math.round(((sx - m.l) / (W - m.l - m.r)) * steps)));
      xh.setAttribute("x1", X(s)); xh.setAttribute("x2", X(s)); xh.setAttribute("visibility", "visible");
      showTip(`<b>Hour ${Math.round(s * dt).toLocaleString("en-US")}</b><br>Expected ${money(band(0, s), 0)}<br>±1 SD: ${money(Math.max(0, band(-1, s)), 0)} to ${money(band(1, s), 0)}`, e.clientX, e.clientY);
    });
    $(".hit", el).addEventListener("mouseleave", () => { xh.setAttribute("visibility", "hidden"); hideTip(); });
    $("#path-h", el).addEventListener("change", (e) => { pathHorizon = e.target.value; store.set("edgeplan:horizon", pathHorizon); renderAdv(); });
    $("#path-redo", el).addEventListener("click", () => { pathSeed++; renderAdv(); });
  }
  let pathHorizon = store.get("edgeplan:horizon", "100");

  // Horizontal bars for the compare view
  function drawBars(el, rows, key, fmt, title) {
    const W = Math.max(300, el.clientWidth || 600), rowH = 34, m = { l: Math.min(200, W * 0.38), r: 70, t: 8 };
    const H = m.t + rows.length * rowH + 8, max = Math.max(1e-9, ...rows.map((r) => r[key]));
    let g = "";
    rows.forEach((r, i) => {
      const y = m.t + i * rowH, w = Math.max(0, r[key]) / max * (W - m.l - m.r);
      g += `<text x="${m.l - 10}" y="${y + rowH / 2 + 4}" text-anchor="end" font-size="13" fill="var(--color-text)">${esc(r.name.length > 26 ? r.name.slice(0, 25) + "…" : r.name)}</text>
        <rect x="${m.l}" y="${y + 6}" width="${w}" height="${rowH - 12}" fill="var(--color-accent)"/>
        <text x="${m.l + w + 8}" y="${y + rowH / 2 + 4}" font-size="13" font-weight="700" fill="var(--color-text)">${fmt(r[key])}</text>`;
    });
    el.innerHTML = `<p class="chart__title">${esc(title)}</p><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${g}</svg>`;
  }

  // ======================================================================
  // Quick mode
  // ======================================================================
  const qf = $("#quick-form");
  let quickState = null;
  function readQuick() {
    const f = new FormData(qf);
    return { bankroll: Math.max(100, +f.get("bankroll") || 0), unit: Math.max(1, +f.get("unit") || 15), ror: (+f.get("ror")) / 100, decks: +f.get("decks"), h17: f.get("h17") === "h17" };
  }
  function runQuick() {
    const s = readQuick();
    store.set("edgeplan:quick", s);
    const st = quickStats(s.decks, s.h17);
    if (!st) return;
    const base = { unit: s.unit, bankroll: s.bankroll, rph: 80, ror: s.ror, wongIn: null };
    const opts = spreadOptions(st, base);
    const ok = opts.filter((o) => o.meetsTarget);
    const best = ok.length ? ok.reduce((a, b) => (b.res.evHr > a.res.evHr ? b : a)) : null;
    quickState = { s, opts, best };

    $("#quick-options").innerHTML = opts.map((o) => {
      const isBest = o === best, risky = !o.meetsTarget;
      return `<article class="option${isBest ? " is-best" : ""}${risky ? " is-risky" : ""}">
        ${isBest ? '<p class="option__flag">Recommended</p>' : risky ? `<p class="option__flag">Over your ${pct(s.ror)} tolerance</p>` : ""}
        <div class="option__spread">1–${o.spread}</div>
        <div class="option__stats">
        <div><span class="kv__label">EV / hr ${q("evHr")}</span><span class="kv__value" tabindex="0" data-tip="${esc(G.evHr[1])}">${money(o.res.evHr)}</span></div>
        <div><span class="kv__label">Risk of ruin ${q("ror")}</span><span class="kv__value option__ror" tabindex="0" data-tip="${esc(G.ror[1])}">${pct(o.res.ror)}</span></div>
        <div><span class="kv__label">N0 ${q("n0")}</span><span class="kv__value" tabindex="0" data-tip="${esc(G.n0[1])}">${big(o.res.n0Hours)} hr</span></div>
        </div>
        <div class="option__ramp">${rampLine(o.ramp)}</div>
      </article>`;
    }).join("");

    // Plain-words recommendation, plus what doubling the bankroll would buy
    let v;
    if (best) {
      const dbl = spreadOptions(st, Object.assign({}, base, { bankroll: s.bankroll * 2 })).filter((o) => o.meetsTarget);
      const dbest = dbl.length ? dbl.reduce((a, b) => (b.res.evHr > a.res.evHr ? b : a)) : null;
      v = `With ${money(s.bankroll, 0)}, a 1–${best.spread} spread earns about ${money(best.res.evHr, 0)}/hr at ${pct(best.res.ror)} risk of ruin.`;
      if (dbest && dbest.res.evHr > best.res.evHr * 1.05) v += dbest.spread !== best.spread
        ? ` Doubling your bankroll would let you use 1–${dbest.spread} at the same risk for about ${money(dbest.res.evHr, 0)}/hr.`
        : ` Doubling your bankroll would let you ramp harder at the same risk for about ${money(dbest.res.evHr, 0)}/hr.`;
    } else {
      const safest = opts.reduce((a, b) => (b.res.ror < a.res.ror ? b : a));
      v = `No spread keeps risk of ruin under ${pct(s.ror)} at ${money(s.unit, 0)} tables with ${money(s.bankroll, 0)}. The safest option, 1–${safest.spread}, still carries ${pct(safest.res.ror)}. Play lower minimums, raise your bankroll, or accept more risk.`;
    }
    $("#quick-verdict").textContent = v;
    const warn = gameWarnings(Object.assign({}, STANDARD, s), best ? best.res : null);
    if (!best) warn.unshift(["Bankroll too small for this table", `Your risk tolerance can't be met at ${money(s.unit, 0)} minimums.`]);
    $("#quick-warn").innerHTML = bannerHtml(warn);
    $("#quick-results").hidden = false;
    drawRiskReward($("#quick-rr"), opts, null);
  }
  qf.addEventListener("submit", (e) => { e.preventDefault(); runQuick(); $("#quick-results").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); });
  qf.addEventListener("input", (e) => { syncOutputs(qf); if (quickState) runQuick(); });
  $("#open-adv").addEventListener("click", () => {
    const s = readQuick();
    setAdv(Object.assign({}, ADV_DEFAULTS, { bankroll: s.bankroll, unit: s.unit, ror: s.ror, decks: s.decks, h17: s.h17, maxSpread: quickState && quickState.best ? nearestSpread(quickState.best.spread) : 12 }));
    selectTab("tab-adv");
    document.getElementById("tab-adv").focus();
  });
  const nearestSpread = (n) => [4, 6, 8, 12, 16, 20].find((x) => x >= n) || 20;

  // ======================================================================
  // Advanced mode
  // ======================================================================
  const af = $("#adv-form");
  const RAMP_COLS = [-1, 0, 1, 2, 3, 4, 5, 6]; // ≤−1 ... ≥+6
  const ADV_DEFAULTS = {
    bankroll: 5000, unit: 15, tableMax: 0, ror: 0.05, decks: 6, h17: false, bjPay: 1.5, das: true, surrender: "late", rsa: false,
    doubleOn: "any", pen: 0.75, rph: 80, devs: "i18", tcMethod: "floor-half", errorRate: 0, rampMode: "auto", maxSpread: 12,
    wong: false, wongIn: 1, hours: 10, tripLoss: 1000, precision: 100000000, ramp: [1, 1, 1, 2, 4, 6, 8, 10]
  };
  // Build ramp editor
  (function () {
    const head = $(".ramp thead tr"), row = $(".ramp tbody tr");
    RAMP_COLS.forEach((t, i) => {
      head.insertAdjacentHTML("beforeend", `<th scope="col">${i === 0 ? "≤ −1" : i === RAMP_COLS.length - 1 ? "+6 and up" : tcLabel(t)}</th>`);
      row.insertAdjacentHTML("beforeend", `<td><input class="input" type="number" min="0" max="100" step="1" data-ramp="${i}" aria-label="Units at true count ${i === 0 ? "−1 or lower" : tcLabel(t)}"></td>`);
    });
  })();
  function readAdv() {
    const f = new FormData(af), n = (k, d) => { const v = parseFloat(f.get(k)); return isFinite(v) ? v : d; };
    return {
      bankroll: Math.max(100, n("bankroll", 5000)), unit: Math.max(1, n("unit", 15)), tableMax: Math.max(0, n("tableMax", 0)), ror: n("ror", 5) / 100,
      decks: +f.get("decks"), h17: f.get("h17") === "h17", bjPay: +f.get("bjPay"), das: f.get("das") === "yes", surrender: f.get("surrender"),
      rsa: f.get("rsa") === "yes", doubleOn: f.get("doubleOn"), pen: n("pen", 75) / 100, rph: Math.max(10, n("rph", 80)), devs: f.get("devs"),
      tcMethod: f.get("tcMethod"), errorRate: n("errorRate", 0) / 100, rampMode: f.get("rampMode"), maxSpread: +f.get("maxSpread"),
      wong: f.get("wong") === "on", wongIn: +f.get("wongIn"), hours: Math.max(1, n("hours", 10)), tripLoss: Math.max(0, n("tripLoss", 1000)),
      precision: +f.get("precision"), ramp: $$("[data-ramp]").map((i) => Math.max(0, Math.round(+i.value || 0)))
    };
  }
  function setAdv(s) {
    const set = (name, v) => { const el = af.elements[name]; if (el) el.value = v; };
    set("bankroll", s.bankroll); set("unit", s.unit); set("tableMax", s.tableMax || ""); set("ror", +(s.ror * 100).toFixed(1));
    set("decks", s.decks); set("h17", s.h17 ? "h17" : "s17"); set("bjPay", s.bjPay); set("das", s.das ? "yes" : "no"); set("surrender", s.surrender);
    set("rsa", s.rsa ? "yes" : "no"); set("doubleOn", s.doubleOn); set("pen", Math.round(s.pen * 100)); set("rph", s.rph); set("devs", s.devs);
    set("tcMethod", s.tcMethod); set("errorRate", +(s.errorRate * 100).toFixed(1)); set("rampMode", s.rampMode); set("maxSpread", s.maxSpread);
    set("wong", s.wong ? "on" : "off"); set("wongIn", s.wongIn); set("hours", s.hours); set("tripLoss", s.tripLoss); set("precision", s.precision);
    $$("[data-ramp]").forEach((i, k) => { i.value = (s.ramp || ADV_DEFAULTS.ramp)[k]; });
    onAdvChange();
  }
  // Expand the 8 ramp columns to one bet per engine bin, applying wonging, table max
  function customRamp(s) {
    const capU = s.tableMax ? Math.max(1, Math.floor(s.tableMax / s.unit)) : Infinity;
    const ramp = [];
    for (let i = 0; i < E.NBINS; i++) {
      const tc = i + E.TC_MIN, col = Math.max(0, Math.min(RAMP_COLS.length - 1, tc + 1));
      let b = Math.min(capU, s.ramp[col]);
      if (s.wong && tc < s.wongIn) b = 0;
      ramp.push(b);
    }
    return ramp;
  }
  function betOpts(s, bankroll) {
    return { unit: s.unit, bankroll: bankroll || s.bankroll, rph: s.rph, ror: s.ror, maxSpread: s.maxSpread, tableMax: s.tableMax, wongIn: s.wong ? s.wongIn : null };
  }
  function planFor(s, st) {
    const base = betOpts(s);
    const opt = E.optimize(st, base);
    let plan;
    if (s.rampMode === "custom") { const ramp = customRamp(s); plan = { ramp, res: E.evaluate(st, ramp, base), spread: Math.max(...ramp), meetsTarget: null }; plan.meetsTarget = plan.res.ror <= s.ror; }
    else plan = opt;
    return { plan, opt, score: opt.res.score };
  }

  // --- Live simulation across workers ---
  let current = null;  // { key, stats, rounds, precise }
  let run = null;
  const workerCount = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
  function stopSim(keep) {
    if (!run) return;
    run.workers.forEach((w) => w.terminate && w.terminate());
    run.stopped = true;
    if (keep && run.merged && run.merged.rounds > 0) cache.set(run.key, run.merged);
    run = null;
    $("#sim-stop").hidden = true; $("#sim-run").hidden = false;
  }
  function startSim(s) {
    stopSim(false);
    const key = keyOf(s), target = s.precision, per = Math.ceil(target / workerCount);
    let W = workerCount;
    const r = { key, target, parts: new Array(W).fill(null), workers: [], doneCount: 0, merged: null, t0: performance.now(), lastPaint: 0 };
    run = r;
    $("#sim-stop").hidden = false; $("#sim-run").hidden = true;
    const onStats = (i, st, finished) => {
      if (run !== r) return;
      r.parts[i] = st;
      const merged = E.emptyStats();
      r.parts.forEach((p) => p && E.mergeStats(merged, p));
      r.merged = merged;
      if (finished) r.doneCount++;
      const done = r.doneCount === W;
      current = { key, stats: merged };
      const now = performance.now();
      if (done || now - r.lastPaint > 700) { r.lastPaint = now; simStatus(); renderAdv(true); }
      if (done) { cache.set(key, merged); run = null; $("#sim-stop").hidden = true; $("#sim-run").hidden = false; simStatus(); renderAdv(); }
    };
    let useWorkers = true;
    try { for (let i = 0; i < W; i++) { const w = new Worker("worker.js"); r.workers.push(w); } }
    catch (e) { useWorkers = false; r.workers.forEach((w) => w.terminate()); r.workers = []; }
    const seedBase = (Math.random() * 1e9) | 0;
    if (useWorkers) {
      r.workers.forEach((w, i) => {
        w.onmessage = (ev) => { if (ev.data.type === "progress") onStats(i, ev.data.stats, ev.data.done >= per); };
        w.onerror = (ev) => {
          if (ev.preventDefault) ev.preventDefault();
          if (run === r && !r.fellBack) { r.fellBack = true; r.workers.forEach((x) => x.terminate()); fallback(); }
        };
        w.postMessage({ rules: simRules(s), rounds: per, seed: seedBase + i * 7919, chunk: 400000 });
      });
    } else fallback();
    function fallback() {
      // No Worker support (e.g. the page opened from disk): run on the page in small slices, capped at 20M rounds.
      run = r; r.stopped = false;
      r.target = Math.min(target, 20000000);
      r.parts = [null]; r.doneCount = 0;
      r.workers = [{ terminate() { r.stopped = true; } }];
      const sim = E.createSim(simRules(s), seedBase);
      W = 1;
      $("#sim-stop").hidden = false; $("#sim-run").hidden = true;
      (function slice() {
        if (r.stopped || run !== r) return;
        sim.run(200000);
        const fin = sim.stats.rounds >= r.target;
        onStats(0, E.toPlain(sim.stats), fin);
        if (!fin) setTimeout(slice, 0);
      })();
    }
    simStatus();
  }
  function simStatus() {
    const s = readAdv(), key = keyOf(s);
    const st = current && current.key === key ? current.stats : cache.get(key);
    let txt, frac = 0;
    if (run) {
      const n = run.merged ? run.merged.rounds : 0; frac = n / run.target;
      const secs = (performance.now() - run.t0) / 1000;
      txt = `<strong>Simulating</strong> ${big(n)} of ${big(run.target)} rounds on ${run.workers.length} ${run.workers.length === 1 ? "thread" : "threads"} (${secs.toFixed(0)}s). Results update as it runs.`;
    } else if (st) {
      frac = 1;
      const o = E.overall(st);
      txt = `<strong>${big(st.rounds)} rounds simulated.</strong> Edge off the top with your play: ${pct(o.edge, 2)} ± ${(200 * o.se).toFixed(2)}%. ${q("sim")}`;
    } else txt = "Rules changed. Simulation starts in a moment…";
    $("#sim-text").innerHTML = txt;
    $("#sim-bar").style.width = Math.min(100, frac * 100) + "%";
  }
  $("#sim-run").addEventListener("click", () => startSim(readAdv()));
  $("#sim-stop").addEventListener("click", () => { stopSim(true); simStatus(); renderAdv(); });

  let autoTimer = 0;
  function onAdvChange() {
    const s = readAdv();
    syncOutputs(af);
    store.set("edgeplan:adv", s);
    $("#wong-field").hidden = !s.wong;
    const cut = (s.decks * (1 - s.pen));
    $("#pen-hint").textContent = `${cut.toFixed(cut % 1 ? 2 : 0).replace(/0$/, "")} of ${s.decks} ${s.decks === 1 ? "deck" : "decks"} cut off`;
    $$("[data-ramp]").forEach((i) => { i.disabled = s.rampMode !== "custom"; });
    $("#optimize").textContent = s.rampMode === "custom" ? "Optimize" : "Edit ramp";
    // Group summaries
    const sums = {
      bank: `${money(s.bankroll, 0)} · ${money(s.unit, 0)} unit · ${pct(s.ror)} risk`,
      game: `${s.decks}D ${s.h17 ? "H17" : "S17"} ${s.bjPay < 1.5 ? "6:5" : "3:2"}${s.das ? " DAS" : ""}${s.surrender === "late" ? " LS" : s.surrender === "early" ? " ES" : ""} · ${Math.round(s.pen * 100)}%`,
      play: `${s.rph}/hr · ${s.devs === "none" ? "basic only" : s.devs === "i18" ? "I18 + Fab 4" : "full set"}${s.errorRate ? ` · ${pct(s.errorRate)} errors` : ""}`,
      bet: `${s.rampMode === "auto" ? "Auto" : "Custom"} · up to 1–${s.maxSpread}${s.wong ? ` · wong at ${tcLabel(s.wongIn)}` : ""}`,
      trip: `${s.hours} hours`
    };
    $$("[data-sum]").forEach((el) => { el.textContent = sums[el.dataset.sum]; });
    const key = keyOf(s);
    if (run && run.key !== key) stopSim(false);
    if (!run && !$("#panel-adv").hidden && !cache.has(key) && !(current && current.key === key)) {
      clearTimeout(autoTimer);
      autoTimer = setTimeout(() => { if (!cache.has(keyOf(readAdv()))) startSim(readAdv()); }, 700);
    }
    simStatus();
    renderAdv();
  }
  af.addEventListener("input", onAdvChange);
  af.addEventListener("change", onAdvChange);
  af.addEventListener("submit", (e) => e.preventDefault());
  $$("[data-rph]").forEach((b) => b.addEventListener("click", () => { af.elements.rph.value = b.dataset.rph; onAdvChange(); }));
  $("#optimize").addEventListener("click", () => {
    const s = readAdv(), st = advStats(s);
    if (st) {
      const o = E.optimize(st, betOpts(s));
      $$("[data-ramp]").forEach((i, k) => { i.value = o.ramp[Math.max(0, Math.min(E.NBINS - 1, RAMP_COLS[k] - E.TC_MIN))]; });
      // ≤−1 column: use the bet at −1; wonged-out cells read 0
    }
    af.elements.rampMode.value = "custom";
    onAdvChange();
  });

  function advStats(s) {
    const key = keyOf(s);
    if (current && current.key === key) return current.stats;
    return cache.get(key) || null;
  }

  function tile(label, value, term, sub, cls) {
    return `<div class="tile${cls ? " " + cls : ""}"><div class="tile__label">${esc(label)} ${q(term)}</div><div class="tile__value${value.bad ? " is-bad" : ""}" tabindex="0" data-tip="${esc(G[term][1])}">${value.text}</div>${sub ? `<div class="tile__sub">${sub}</div>` : ""}</div>`;
  }

  let lastAdv = null;
  function renderAdv(live) {
    if ($("#panel-adv").hidden) return;
    const s = readAdv(), st = advStats(s);
    const box = $("#adv-results");
    if (!st || st.rounds < 100000) { box.style.opacity = 0.35; return; }
    box.style.opacity = "";
    const { plan, opt, score } = planFor(s, st);
    const res = plan.res;
    lastAdv = { s, st, plan, score };
    if (s.rampMode === "auto") $$("[data-ramp]").forEach((i, k) => { i.value = plan.ramp[Math.max(0, Math.min(E.NBINS - 1, RAMP_COLS[k] - E.TC_MIN))]; });
    $("#ramp-note").textContent = s.rampMode === "auto"
      ? `Auto ramp: Kelly-proportional, capped at 1–${s.maxSpread}${s.tableMax ? ` and the ${money(s.tableMax, 0)} max` : ""}, scaled to your ${pct(s.ror)} risk tolerance.`
      : `Custom ramp. Optimize fills it with the best ramp for your settings.`;

    const warn = gameWarnings(s, res);
    if (s.rampMode === "auto" && !plan.meetsTarget && res.ev > 0) warn.push(["Bankroll too small for your risk tolerance", `The safest ramp available still carries ${pct(res.ror)} risk of ruin. Lower the table minimum or raise the bankroll.`]);
    if (s.rampMode === "custom" && res.ev > 0 && res.ror > s.ror) warn.push(["Above your risk tolerance", `This ramp carries ${pct(res.ror)} risk of ruin against your ${pct(s.ror)} limit.`]);
    $("#adv-warn").innerHTML = bannerHtml(warn);

    $("#adv-tiles").innerHTML =
      tile("EV per hour", { text: money(res.evHr), bad: res.evHr <= 0 }, "evHr", `${money(res.ev * s.unit)} per round`, "tile--hero") +
      tile("Risk of ruin", { text: pct(res.ror), bad: res.ror > s.ror }, "ror", `your limit ${pct(s.ror)}`, "tile--hero") +
      tile("Win rate", { text: pct(res.winRate, 2), bad: res.winRate <= 0 }, "winRate", `avg bet ${money(res.avgBet * s.unit)}`) +
      tile("SD per hour", { text: money(res.sdHr, 0) }, "sdHr", `${(res.sdHr / Math.max(1e-9, Math.abs(res.evHr))).toFixed(0)}× EV per hour`) +
      tile("N0", { text: big(res.n0) }, "n0", `hands · ${big(res.n0Hours)} hours`) +
      tile("SCORE", { text: money(score) }, "score", "per hour, $10k bankroll") +
      tile("Certainty equiv.", { text: money(res.ceHr), bad: res.ceHr < 0 }, "ce", "per hour") +
      tile("Top bet", { text: `1–${plan.spread}` }, "spread", `${money(plan.spread * s.unit, 0)} max bet${s.wong ? ` · plays ${pct(res.played, 0)} of rounds` : ""}`);

    const v = $("#adv-verdict");
    if (res.ev > 0) {
      const dbl = E.optimize(st, betOpts(s, s.bankroll * 2));
      v.hidden = false;
      v.textContent = `With ${money(s.bankroll, 0)} at this table, a 1–${plan.spread} ramp earns about ${money(res.evHr, 0)}/hr at ${pct(res.ror)} risk of ruin; it takes about ${big(res.n0Hours)} hours for skill to outweigh luck.` +
        (dbl.meetsTarget && dbl.res.evHr > res.evHr * 1.05 ? ` Doubling your bankroll would support about ${money(dbl.res.evHr, 0)}/hr at the same risk.` : "");
    } else v.hidden = true;

    // Per-count table
    const rows = E.table(st);
    $("#adv-table").innerHTML = `<table class="dtable"><thead><tr><th>True count</th><th>How often</th><th>Edge</th><th>Bet</th><th>Rounds</th></tr></thead><tbody>${
      rows.filter((r) => r.tc >= -6 && r.tc <= 10).map((r) => `<tr><td>${r.tc === E.TC_MIN ? "≤ " : ""}${tcLabel(r.tc)}</td><td>${pct(r.f, 2)}</td><td>${pct(r.e, 2)}</td><td>${plan.ramp[r.tc - E.TC_MIN] ? plan.ramp[r.tc - E.TC_MIN] + "u" : "sit out"}</td><td>${big(r.n)}</td></tr>`).join("")
    }</tbody></table>`;

    // Trip outlook
    const t = E.trip(res, s.hours, s.tripLoss);
    const lo = Math.min(t.lo95, -s.tripLoss * 0.2, 0), hi = Math.max(t.hi95, 0), span = hi - lo || 1, P = (x) => ((x - lo) / span * 100).toFixed(2) + "%";
    $("#adv-trip").innerHTML = `<div class="trip">
        <div><span class="kv__label">Average result ${q("trip")}</span><span class="kv__value">${signedMoney(t.mean, 0)}</span><p class="note">over ${s.hours} hours</p></div>
        <div><span class="kv__label">Two trips in three</span><span class="kv__value">${signedMoney(t.lo68, 0)} to ${signedMoney(t.hi68, 0)}</span></div>
        <div><span class="kv__label">19 trips in 20</span><span class="kv__value">${signedMoney(t.lo95, 0)} to ${signedMoney(t.hi95, 0)}</span></div>
        <div><span class="kv__label">Chance of finishing behind</span><span class="kv__value">${pct(t.pLoss, 0)}</span></div>
        <div><span class="kv__label">Chance of losing ${money(s.tripLoss, 0)}+</span><span class="kv__value">${pct(t.pLoseAmount, 1)}</span></div>
      </div>
      <div class="trip__range" role="img" aria-label="Trip result ranges: 95% from ${money(t.lo95, 0)} to ${money(t.hi95, 0)}, average ${money(t.mean, 0)}">
        <div class="trip__axis"></div>
        <div class="trip__b95" style="left:${P(t.lo95)}; width:calc(${P(t.hi95)} - ${P(t.lo95)})"></div>
        <div class="trip__b68" style="left:${P(t.lo68)}; width:calc(${P(t.hi68)} - ${P(t.lo68)})"></div>
        <div class="trip__zero" style="left:${P(0)}" title="Break even"></div>
        <div class="trip__mean" style="left:${P(t.mean)}" title="Average"></div>
      </div>
      <div class="trip__ticks"><span>${money(lo, 0)}</span><span>break even marked in black, average in red</span><span>${money(hi, 0)}</span></div>
      <ul class="legend"><li><i style="--swatch: var(--color-depth-4)"></i>68% of trips</li><li><i style="--swatch: var(--color-depth-2)"></i>95% of trips</li></ul>`;

    // Charts (skip the heavy ones on every live tick)
    if (!live || !lastPathsAt || performance.now() - lastPathsAt > 2500) {
      lastPathsAt = performance.now();
      const hrs = pathHorizon === "trip" ? s.hours : +pathHorizon;
      drawPaths($("#adv-paths"), res, s.bankroll, Math.max(2, hrs));
      const opts = spreadOptions(st, betOpts(s));
      drawRiskReward($("#adv-rr"), opts, plan);
    }
  }
  let lastPathsAt = 0;

  // ======================================================================
  // Library and compare
  // ======================================================================
  const LIB = "edgeplan:games";
  const games = () => store.get(LIB, []);
  function gameSummary(g) {
    const s = g.settings;
    return `${s.decks}D ${s.h17 ? "H17" : "S17"} ${s.bjPay < 1.5 ? "6:5" : "3:2"}${s.das ? " DAS" : ""}${s.surrender === "late" ? " LS" : s.surrender === "early" ? " ES" : ""}, ${Math.round(s.pen * 100)}% pen, ${money(s.unit, 0)} min`;
  }
  function gameResults(g) { const { plan, score } = planFor(g.settings, g.stats); return { plan, res: plan.res, score }; }
  $("#save-game").addEventListener("click", () => {
    if (!lastAdv) return;
    const name = $("#save-name").value.trim() || `${lastAdv.s.decks}D ${lastAdv.s.h17 ? "H17" : "S17"}, ${Math.round(lastAdv.s.pen * 100)}% pen`;
    const list = games();
    list.push({ id: Date.now().toString(36), name, created: Date.now(), settings: lastAdv.s, stats: E.toPlain(lastAdv.st) });
    const ok = store.set(LIB, list);
    $("#save-toast").textContent = ok ? `Saved “${name}” to your library.` : "Couldn't save: this browser is blocking storage.";
    $("#save-name").value = "";
    updateLibCount();
  });
  function updateLibCount() { const n = games().length; $("#lib-count").textContent = n ? n : ""; }
  const picked = new Set();
  function renderLibrary() {
    const list = games().map((g) => Object.assign({ r: gameResults(g) }, g));
    const by = $("#lib-sort").value;
    list.sort((a, b) => by === "name" ? a.name.localeCompare(b.name) : by === "created" ? b.created - a.created : by === "ror" ? a.r.res.ror - b.r.res.ror : by === "evHr" ? b.r.res.evHr - a.r.res.evHr : b.r.score - a.r.score);
    $("#games-empty").hidden = list.length > 0;
    $("#games").innerHTML = list.map((g) => `<div class="game">
        <input type="checkbox" data-pick="${g.id}" ${picked.has(g.id) ? "checked" : ""} aria-label="Compare ${esc(g.name)}">
        <div><div class="game__name">${esc(g.name)}</div><div class="game__meta">${esc(gameSummary(g))} · <span style="white-space:nowrap">1–${g.r.plan.spread}</span> · ${money(g.r.res.evHr)}/hr · RoR ${pct(g.r.res.ror)}</div></div>
        <div class="game__score" tabindex="0" data-tip="${esc(G.score[1])}"><b>${money(g.r.score)}</b><span>SCORE / hr</span></div>
        <div class="game__actions"><button type="button" class="linkbtn" data-load="${g.id}">Open</button><button type="button" class="linkbtn" data-del="${g.id}">Delete</button></div>
      </div>`).join("");
    const chosen = list.filter((g) => picked.has(g.id));
    $("#compare").hidden = chosen.length < 2;
    if (chosen.length >= 2) {
      const metrics = [
        ["Rules", (g) => esc(gameSummary(g))], ["Spread", (g) => `1–${g.r.plan.spread}`], ["EV per hour", (g) => money(g.r.res.evHr), (g) => g.r.res.evHr, 1],
        ["Win rate", (g) => pct(g.r.res.winRate, 2), (g) => g.r.res.winRate, 1], ["SD per hour", (g) => money(g.r.res.sdHr, 0)],
        ["Risk of ruin", (g) => pct(g.r.res.ror), (g) => g.r.res.ror, -1], ["N0 (hours)", (g) => big(g.r.res.n0Hours), (g) => g.r.res.n0Hours, -1],
        ["SCORE", (g) => money(g.r.score), (g) => g.r.score, 1], ["Certainty equiv.", (g) => money(g.r.res.ceHr), (g) => g.r.res.ceHr, 1],
        ["Hands per hour", (g) => g.settings.rph], ["Bankroll", (g) => money(g.settings.bankroll, 0)]
      ];
      $("#compare-table").innerHTML = `<table class="dtable"><thead><tr><th></th>${chosen.map((g) => `<th scope="col">${esc(g.name)}</th>`).join("")}</tr></thead><tbody>${
        metrics.map(([label, f, val, dir]) => {
          let bestId = null;
          if (val) { const sorted = chosen.slice().sort((a, b) => dir * (val(b) - val(a))); bestId = sorted[0].id; }
          return `<tr><th scope="row">${label}</th>${chosen.map((g) => `<td class="${g.id === bestId ? "best" : ""}">${f(g)}</td>`).join("")}</tr>`;
        }).join("")}</tbody></table><p class="note" style="margin-top: var(--space-3)">Best in each row is in red.</p>`;
      drawBars($("#compare-chart"), chosen.map((g) => ({ name: g.name, score: g.r.score })), "score", (v) => money(v), "SCORE per hour ($10,000 bankroll, optimal betting)");
    }
  }
  $("#lib-sort").addEventListener("change", renderLibrary);
  $("#games").addEventListener("change", (e) => {
    const id = e.target.dataset.pick; if (!id) return;
    if (e.target.checked) { if (picked.size >= 4) { e.target.checked = false; return; } picked.add(id); } else picked.delete(id);
    renderLibrary();
  });
  $("#games").addEventListener("click", (e) => {
    const del = e.target.dataset.del, load = e.target.dataset.load;
    if (del) { const g = games().find((x) => x.id === del); if (g && confirm(`Delete “${g.name}”?`)) { store.set(LIB, games().filter((x) => x.id !== del)); picked.delete(del); updateLibCount(); renderLibrary(); } }
    if (load) {
      const g = games().find((x) => x.id === load); if (!g) return;
      cache.set(keyOf(g.settings), g.stats); current = { key: keyOf(g.settings), stats: g.stats };
      setAdv(g.settings); selectTab("tab-adv");
    }
  });

  // ---------- Resize: redraw charts at the new width ----------
  let rz = 0;
  window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (quickState) drawRiskReward($("#quick-rr"), quickState.opts, null); lastPathsAt = 0; renderAdv(); if (!$("#panel-lib").hidden) renderLibrary(); }, 200); });

  // ---------- Start ----------
  const savedQ = store.get("edgeplan:quick", null);
  if (savedQ) { qf.elements.bankroll.value = savedQ.bankroll; qf.elements.unit.value = savedQ.unit; qf.elements.ror.value = +(savedQ.ror * 100).toFixed(1); qf.elements.decks.value = savedQ.decks; qf.elements.h17.value = savedQ.h17 ? "h17" : "s17"; }
  syncOutputs(qf);
  setAdv(Object.assign({}, ADV_DEFAULTS, store.get("edgeplan:adv", {})));
  updateLibCount();
  const startTab = store.get("edgeplan:tab", "tab-quick");
  selectTab(document.getElementById(startTab) ? startTab : "tab-quick");
})();
