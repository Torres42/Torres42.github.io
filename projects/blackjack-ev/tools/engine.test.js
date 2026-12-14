// Engine tests. Run from the project folder:  node tools/engine.test.js
// The house-edge check deals 20 million rounds (about 15 seconds).
const assert = require("assert");
const path = require("path");
const E = require(path.join(__dirname, "..", "engine.js"));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("  ok  " + name); }
  catch (e) { console.log("  FAIL " + name + "\n       " + e.message); process.exitCode = 1; }
}

console.log("Basic strategy");
const s17 = E.buildStrategy(E.DEFAULT_RULES);
const h17 = E.buildStrategy(Object.assign({}, E.DEFAULT_RULES, { h17: true }));
test("hard 16 vs 10 hits (surrender handled separately)", () => assert.equal(s17.hard[16][10], "H"));
test("hard 12 vs 4 stands, vs 3 hits", () => { assert.equal(s17.hard[12][4], "S"); assert.equal(s17.hard[12][3], "H"); });
test("11 vs ace: hit in 6D S17, double in H17", () => { assert.equal(s17.hard[11][1], "H"); assert.equal(h17.hard[11][1], "D"); });
test("soft 18 vs 9 hits, vs 6 doubles", () => { assert.equal(s17.soft[18][9], "H"); assert.equal(s17.soft[18][6], "X"); });
test("always split aces and eights; never tens or fives", () => {
  for (let u = 1; u <= 10; u++) { assert.ok(s17.pair[1][u]); assert.ok(s17.pair[8][u]); assert.ok(!s17.pair[10][u]); assert.ok(!s17.pair[5][u]); }
});
test("late surrender 16 vs 9/10/A and 15 vs 10", () => {
  assert.ok(s17.surr[16][9] && s17.surr[16][10] && s17.surr[16][1] && s17.surr[15][10]);
  assert.ok(!s17.surr[15][9]);
});

console.log("Dealing and settlement (stacked shoes)");
function round(rules, cards) { const sim = E.createSim(rules, 1); sim.stack(cards); return sim.playRound(0); }
// Deal order: player, dealer up, player, dealer hole, then draws
test("player blackjack pays 3:2", () => assert.equal(round({ devs: "none" }, [1, 9, 10, 8]), 1.5));
test("player blackjack pays 6:5 when set", () => assert.equal(round({ devs: "none", bjPay: 1.2 }, [1, 9, 10, 8]), 1.2));
test("dealer blackjack beats 20", () => assert.equal(round({ devs: "none" }, [10, 1, 10, 10]), -1));
test("blackjack vs blackjack pushes", () => assert.equal(round({ devs: "none" }, [1, 1, 10, 10]), 0));
test("stand 20 vs dealer 19 wins", () => assert.equal(round({ devs: "none" }, [10, 10, 10, 9]), 1));
test("11 vs 6 doubles and wins 2", () => assert.equal(round({ devs: "none" }, [5, 6, 6, 10, 10, 10]), 2)); // dealer 16 draws 10
test("16 vs 10 surrenders for -0.5", () => assert.equal(round({ devs: "none" }, [10, 10, 6, 7]), -0.5));
test("no surrender: 16 vs 10 hits and busts", () => assert.equal(round({ devs: "none", surrender: "none" }, [10, 10, 6, 7, 10]), -1));
test("H17: dealer hits soft 17", () => {
  // player 18 stands vs 6; dealer A,6 soft 17 -> S17 stands (player wins), H17 draws a 2 -> 19 (player loses)
  assert.equal(round({ devs: "none" }, [10, 6, 8, 1, 2]), 1);
  assert.equal(round({ devs: "none", h17: true }, [10, 6, 8, 1, 2]), -1);
});
test("split 8s vs 6, each hand wins", () => {
  // P 8,8 vs 6; hand1 gets 10 (18), hand2 gets 10 (18); dealer 6,10 draws 10 -> bust
  assert.equal(round({ devs: "none" }, [8, 6, 8, 10, 10, 10, 10]), 2);
});
test("split aces get one card each", () => {
  // P A,A vs 6: hand1 gets 5 (16, no more cards), hand2 gets 10 (21); dealer 6,10 draws 7 -> 23 bust
  assert.equal(round({ devs: "none" }, [1, 6, 1, 10, 5, 10, 7]), 2);
});
test("double after split when DAS", () => {
  // 2,2 vs 5: hand1 2+9=11 double -> +10 = 21; hand2 2+10=12 stand vs 5; dealer 5,10 +10 bust => +2 +1
  assert.equal(round({ devs: "none" }, [2, 5, 2, 10, 9, 10, 10, 10]), 3);
});

console.log("Index plays");
test("insurance index list is active with I18 and off without", () => {
  assert.equal(E.buildIndex({ devs: "i18", surrender: "late" }).insurance, 3);
  assert.equal(E.buildIndex({ devs: "none" }).insurance, 99);
});
test("Fab 4 only present when surrender is offered", () => {
  assert.ok(E.buildIndex({ devs: "i18", surrender: "late" }).map.has("r14_10"));
  assert.ok(!E.buildIndex({ devs: "i18", surrender: "none" }).map.has("r14_10"));
});

console.log("Betting maths");
const fake = E.emptyStats();
// two-bin toy game: 50% at TC 0 (edge -1%), 50% at TC +3 (edge +2%), second moment 1.3
const i0 = 0 - E.TC_MIN, i3 = 3 - E.TC_MIN;
fake.n[i0] = 1e6; fake.s[i0] = -0.01e6; fake.s2[i0] = 1.3e6;
fake.n[i3] = 1e6; fake.s[i3] = 0.02e6; fake.s2[i3] = 1.3e6;
fake.rounds = 2e6;
test("EV = sum f*b*e", () => {
  const ramp = new Array(E.NBINS).fill(1); ramp[i3] = 4;
  const r = E.evaluate(fake, ramp, { unit: 10, rph: 100, bankroll: 10000 });
  assert.ok(Math.abs(r.ev - (0.5 * -0.01 + 0.5 * 4 * 0.02)) < 1e-12);
  const v = 0.5 * 1.3 + 0.5 * 16 * 1.3 - r.ev * r.ev;
  assert.ok(Math.abs(r.variance - v) < 1e-9);
  assert.ok(Math.abs(r.ror - Math.exp(-2 * r.ev * 1000 / v)) < 1e-12);
  assert.ok(Math.abs(r.n0 - v / (r.ev * r.ev)) < 1e-6);
  assert.ok(Math.abs(r.evHr - r.ev * 100 * 10) < 1e-9);
});
test("negative EV gives 100% risk of ruin", () => {
  const ramp = new Array(E.NBINS).fill(1); ramp[i3] = 0; // only play the -1% count
  const r = E.evaluate(fake, ramp, { unit: 10, rph: 100, bankroll: 10000 });
  assert.equal(r.ror, 1);
});
test("optimizer respects spread cap and risk target", () => {
  const o = E.optimize(fake, { unit: 10, bankroll: 20000, rph: 100, maxSpread: 8, ror: 0.05, wongIn: null });
  assert.ok(o.spread <= 8);
  assert.ok(o.meetsTarget && o.res.ror <= 0.05 + 1e-9);
});
test("trip outlook: mean and spread scale with hours", () => {
  const t = E.trip({ evHr: 10, sdHr: 100 }, 16, 500);
  assert.equal(t.mean, 160); assert.equal(t.sd, 400);
  assert.ok(Math.abs(E.phi(0) - 0.5) < 1e-7 && Math.abs(E.phi(1.96) - 0.975) < 1e-3);
});

console.log("Accuracy check: 6 decks, S17, DAS, late surrender, basic strategy");
{
  const rounds = 20e6, sim = E.createSim({ devs: "none" }, 42);
  const t = Date.now(); sim.run(rounds);
  const o = E.overall(sim.stats);
  const he = -o.edge * 100, ci = 2 * o.se * 100;
  console.log(`       house edge ${he.toFixed(3)}% ± ${ci.toFixed(3)}% (95%), ${rounds / 1e6}M rounds in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  test("house edge lands in the published 0.3%–0.5% range", () => assert.ok(he > 0.3 && he < 0.5, `got ${he.toFixed(3)}%`));
}
console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
