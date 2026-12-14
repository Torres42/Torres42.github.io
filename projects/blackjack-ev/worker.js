// Simulation worker: runs its share of rounds in chunks and posts cumulative stats after each,
// yielding between chunks so the page can stop it. The page runs several of these in parallel.
importScripts("engine.js");

self.onmessage = (ev) => {
  const { rules, rounds, seed, chunk } = ev.data;
  const sim = EdgeEngine.createSim(rules, seed);
  let done = 0;
  const step = () => {
    const n = Math.min(chunk || 500000, rounds - done);
    sim.run(n);
    done += n;
    self.postMessage({ type: "progress", done, stats: EdgeEngine.toPlain(sim.stats) });
    if (done < rounds) setTimeout(step, 0);
    else self.postMessage({ type: "done" });
  };
  step();
};
