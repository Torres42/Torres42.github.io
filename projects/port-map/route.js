// Sea routing for the Port Map.
//
// 1. Rasterize Natural Earth land (and lakes, as water) onto a 0.25° grid: 1440 x 720 cells, each
//    about 28 km north-south. A cell is land if its center is inside a land outline.
// 2. Carve the canals and narrow straits that are thinner than a cell (Suez, Panama, the Bosporus,
//    the St. Lawrence Seaway...) back into water, from hand-placed coordinates (PASSAGES below).
// 3. Find the shortest sea path between two ports with A*, stepping to the 8 neighboring cells.
//    Cells right next to land cost a little more, so routes keep offshore the way ships do.
// 4. Pull the zigzag grid path tight into straight legs wherever the straight line stays at sea:
//    clear of land cells on the grid and clear of the real coastline as drawn on the map.
//
// Distances are summed as great-circle legs in nautical miles, so they are estimates: real routes
// follow traffic lanes, pilot stations and weather, and a 28 km grid can't see every channel.
//
// Works in the browser (window.SeaRoute) and in Node (require) for testing.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SeaRoute = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const RES = 0.25;                       // degrees per cell
  const W = 360 / RES, H = 180 / RES;     // 1440 x 720
  const NM_PER_DEG = 60;
  const EARTH_NM = 3440.065;
  const DEG = Math.PI / 180;
  const NEAR_LAND_COST = 1.3;             // a step into a cell touching land costs 30% more
  const SNAP_CELLS = 7;                   // a port may sit up to ~7 cells (about 190 km) from open sea
  // Sea ice: the Arctic Ocean, the Northwest Passage and the Northern Sea Route are frozen or
  // seasonal, so no routing north of 70°N, except the Norwegian and Barents Seas, which the
  // Gulf Stream keeps open year-round (northern Norway, Murmansk, Svalbard) up to 81°N.
  const ICE_LAT = 70, OPEN_NORTH = { lonMin: -30, lonMax: 60, lat: 81 };
  const ICE_SOUTH_LAT = -66;              // the Antarctic coast is iced in too

  const lonToX = (lon) => (lon + 180) / RES;          // continuous grid coordinates
  const latToY = (lat) => (90 - lat) / RES;
  const xToLon = (x) => x * RES - 180;
  const yToLat = (y) => 90 - y * RES;

  function haversineNm(lon1, lat1, lon2, lat2) {
    const p1 = lat1 * DEG, p2 = lat2 * DEG;
    const dp = p2 - p1, dl = (lon2 - lon1) * DEG;
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * EARTH_NM * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  /* ---------------- Passages ----------------
     Water the grid is too coarse to see, as [lon, lat] polylines from one open sea to the other.
     closable: the page lets you shut it. via: [lon, lat, radius nm] marks the route as passing it.
     block (instead of carve): a line drawn as land across the strait when it is closed. */
  const PASSAGES = [
    { id: "suez", name: "Suez Canal", closable: true, via: [32.45, 30.4, 45],
      // The canal, then on down the Gulf of Suez, which the grid only joins corner to corner.
      carve: [[32.30, 31.32], [32.32, 31.0], [32.31, 30.65], [32.37, 30.35], [32.48, 30.12], [32.56, 29.92],
        [32.70, 29.55], [32.95, 29.15], [33.25, 28.75], [33.55, 28.30], [33.85, 27.90], [34.05, 27.65]] },
    { id: "panama", name: "Panama Canal", closable: true, via: [-79.7, 9.1, 40],
      carve: [[-79.92, 9.42], [-79.91, 9.27], [-79.80, 9.15], [-79.66, 9.05], [-79.57, 8.93], [-79.52, 8.82]] },
    { id: "redsea", name: "Bab-el-Mandeb (Red Sea)", closable: true, via: [43.4, 12.6, 40],
      block: [[43.05, 12.30], [43.75, 12.95]] },
    // The next three chokepoints by trade: Hormuz (about a fifth of the world's oil), Malacca (the
    // main lane between the Indian Ocean and East Asia), and the Bosporus (the Black Sea's only exit).
    { id: "hormuz", name: "Strait of Hormuz", closable: true, via: [56.4, 26.5, 50],
      block: [[56.20, 27.25], [56.42, 26.15]] },
    { id: "malacca", name: "Strait of Malacca", closable: true, via: [101.2, 2.5, 120],
      block: [[101.60, 3.00], [100.90, 1.90]] },
    { id: "gibraltar", name: "Strait of Gibraltar", via: [-5.6, 35.95, 35],
      carve: [[-6.2, 35.92], [-5.75, 35.94], [-5.4, 35.97], [-5.05, 36.05]] },
    { id: "bosporus", name: "Bosporus", closable: true, via: [29.05, 41.1, 25],
      carve: [[29.15, 41.30], [29.08, 41.18], [29.04, 41.08], [28.99, 41.00], [28.95, 40.92]] },
    { id: "dardanelles", name: "Dardanelles", via: [26.45, 40.2, 30],
      carve: [[26.10, 40.00], [26.30, 40.10], [26.45, 40.22], [26.65, 40.38], [26.85, 40.50]] },
    { id: "oresund", name: "Øresund", via: [12.7, 55.9, 25],
      carve: [[12.55, 56.20], [12.62, 56.03], [12.72, 55.80], [12.80, 55.55], [12.85, 55.30]] },
    { id: "singapore", name: "Singapore Strait", via: [103.85, 1.2, 35],
      carve: [[103.30, 1.15], [103.60, 1.15], [103.85, 1.18], [104.10, 1.25], [104.45, 1.32]] },
    { id: "messina", name: "Strait of Messina", via: [15.62, 38.15, 15],
      carve: [[15.65, 38.30], [15.62, 38.15], [15.58, 38.00]] },
    { id: "kerch", name: "Kerch Strait", via: [36.55, 45.3, 20],
      carve: [[36.65, 45.55], [36.58, 45.35], [36.55, 45.15]] },
    // The St. Lawrence Seaway and the channels between the Great Lakes.
    { id: "stlawrence", name: "St. Lawrence Seaway", via: [-73.6, 45.5, 60],
      carve: [[-68.8, 48.6], [-69.6, 47.95], [-70.5, 47.25], [-71.2, 46.82], [-72.4, 46.3], [-73.5, 45.55],
        [-74.4, 45.15], [-75.2, 44.8], [-75.9, 44.35], [-76.35, 44.1]] },
    { id: "welland", name: "Welland Canal", via: [-79.22, 43.05, 25],
      carve: [[-79.22, 43.30], [-79.22, 43.05], [-79.24, 42.85]] },
    { id: "detroit", name: "Detroit and St. Clair Rivers", via: [-82.9, 42.4, 30],
      carve: [[-83.15, 41.90], [-83.12, 42.25], [-82.85, 42.45], [-82.55, 42.60], [-82.45, 42.85], [-82.42, 43.15]] },
    { id: "mackinac", name: "Straits of Mackinac", via: [-84.7, 45.82, 20],
      carve: [[-85.05, 45.80], [-84.70, 45.82], [-84.35, 45.85]] },
    { id: "stmarys", name: "St. Marys River", via: [-84.3, 46.3, 20],
      carve: [[-83.95, 45.98], [-84.15, 46.20], [-84.40, 46.45], [-84.65, 46.55]] },
  ];

  // Open-water waypoints that are worth naming when a route passes them.
  const LANDMARKS = [
    { name: "Cape of Good Hope", via: [19.0, -35.3, 260] },
    { name: "Cape Horn", via: [-66.5, -56.8, 260] },
    { name: "English Channel", via: [-1.0, 50.2, 70] },
    { name: "Taiwan Strait", via: [119.8, 24.2, 80] },
  ];

  /* ---------------- Building the grid ---------------- */

  // Even-odd scanline fill: a cell gets `value` when its center is inside the rings.
  function fillRings(grid, rings, value) {
    const rows = Array.from({ length: H }, () => []);
    for (const ring of rings) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x1 = lonToX(ring[2 * i]), y1 = latToY(ring[2 * i + 1]);
        const x2 = lonToX(ring[2 * j]), y2 = latToY(ring[2 * j + 1]);
        if (y1 === y2) continue;
        const ymin = Math.min(y1, y2), ymax = Math.max(y1, y2);
        for (let row = Math.max(0, Math.ceil(ymin - 0.5)); row <= Math.min(H - 1, Math.floor(ymax - 0.5)); row++) {
          const c = row + 0.5;
          if (c < ymin || c >= ymax) continue;   // half-open, so shared vertices count once
          rows[row].push(x1 + ((c - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
    }
    for (let row = 0; row < H; row++) {
      const xs = rows[row].sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
        for (let x = a; x <= b; x++) grid[row * W + x] = value;
      }
    }
  }

  /* Coastline index for line-of-sight checks against the real outlines, not the grid.
     Coordinates are (longitude, Mercator y in degree units), so a straight test line is the same
     straight line the map draws between two route points. Edges are filed in 1-unit buckets. */
  const MAX_LAT = 85.0511;
  const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * DEG) / 2)) / DEG;

  function buildCoastIndex(ringSets) {
    const xs1 = [], ys1 = [], xs2 = [], ys2 = [];
    const buckets = new Map();
    const key = (bx, by) => (bx + 200) * 1000 + (by + 400);
    for (const rings of ringSets) {
      for (const ring of rings) {
        const n = ring.length / 2;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const lon1 = ring[2 * i], lon2 = ring[2 * j];
          // Seams where Natural Earth cuts polygons at the date line aren't coastline.
          if (Math.abs(lon1) > 179.99 && Math.abs(lon2) > 179.99) continue;
          const y1 = mercY(ring[2 * i + 1]), y2 = mercY(ring[2 * j + 1]);
          const e = xs1.length;
          xs1.push(lon1); ys1.push(y1); xs2.push(lon2); ys2.push(y2);
          for (let bx = Math.floor(Math.min(lon1, lon2)); bx <= Math.floor(Math.max(lon1, lon2)); bx++) {
            for (let by = Math.floor(Math.min(y1, y2)); by <= Math.floor(Math.max(y1, y2)); by++) {
              const k = key(bx, by);
              let list = buckets.get(k);
              if (!list) buckets.set(k, (list = []));
              list.push(e);
            }
          }
        }
      }
    }
    const ex1 = Float64Array.from(xs1), ey1 = Float64Array.from(ys1), ex2 = Float64Array.from(xs2), ey2 = Float64Array.from(ys2);
    const seen = new Uint32Array(ex1.length);
    let stamp = 0;

    // Do segments p1-p2 and q1-q2 cross? (Touching at an end counts.)
    const orient = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    function crosses(x1, y1, x2, y2, e) {
      const d1 = orient(x1, y1, x2, y2, ex1[e], ey1[e]), d2 = orient(x1, y1, x2, y2, ex2[e], ey2[e]);
      if ((d1 > 0 && d2 > 0) || (d1 < 0 && d2 < 0)) return false;
      const d3 = orient(ex1[e], ey1[e], ex2[e], ey2[e], x1, y1), d4 = orient(ex1[e], ey1[e], ex2[e], ey2[e], x2, y2);
      return !((d3 > 0 && d4 > 0) || (d3 < 0 && d4 < 0));
    }

    function segmentClear(x1, y1, x2, y2) {
      if (++stamp === 0xffffffff) { seen.fill(0); stamp = 1; }
      const len = Math.hypot(x2 - x1, y2 - y1), n = Math.ceil(len / 0.25) + 1;
      let lastKey = -1;
      for (let k = 0; k <= n; k++) {
        const x = x1 + ((x2 - x1) * k) / n, y = y1 + ((y2 - y1) * k) / n;
        const bk = key(Math.floor(x), Math.floor(y));
        if (bk === lastKey) continue;
        lastKey = bk;
        const list = buckets.get(bk);
        if (!list) continue;
        for (const e of list) {
          if (seen[e] === stamp) continue;
          seen[e] = stamp;
          if (crosses(x1, y1, x2, y2, e)) return false;
        }
      }
      return true;
    }

    // Line of sight between two lon/lat points; longitudes may run past ±180 (unwrapped paths).
    return function coastClear(lon1, lat1, lon2, lat2) {
      const shift = Math.floor((lon1 + 180) / 360) * 360;
      const x1 = lon1 - shift, x2 = lon2 - shift, y1 = mercY(lat1), y2 = mercY(lat2);
      if (!segmentClear(x1, y1, x2, y2)) return false;
      if (Math.max(x1, x2) > 180 && !segmentClear(x1 - 360, y1, x2 - 360, y2)) return false;
      if (Math.min(x1, x2) < -180 && !segmentClear(x1 + 360, y1, x2 + 360, y2)) return false;
      return true;
    };
  }

  // Cells under a polyline, drawn with a 2x2 brush so it stays connected through 4-way steps.
  function lineCells(points) {
    const cells = new Set();
    for (let i = 0; i + 1 < points.length; i++) {
      const [x1, y1] = [lonToX(points[i][0]), latToY(points[i][1])];
      const [x2, y2] = [lonToX(points[i + 1][0]), latToY(points[i + 1][1])];
      const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 4) + 1;
      for (let s = 0; s <= steps; s++) {
        const x = x1 + ((x2 - x1) * s) / steps, y = y1 + ((y2 - y1) * s) / steps;
        const cx = Math.floor(x - 0.5), cy = Math.floor(y - 0.5);
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const yy = cy + dy;
          if (yy < 0 || yy >= H) continue;
          cells.add(yy * W + (((cx + dx) % W) + W) % W);
        }
      }
    }
    return [...cells];
  }

  function build(landRings, lakeRings) {
    const land = new Uint8Array(W * H);          // 1 = land
    fillRings(land, landRings, 1);
    fillRings(land, lakeRings, 0);               // lakes are water (the Great Lakes matter)
    const coastClear = buildCoastIndex([landRings, lakeRings]);
    for (let y = 0; y < H; y++) {                // sea ice counts as land for routing
      const lat = yToLat(y + 0.5);
      for (let x = 0; x < W; x++) {
        const lon = xToLon(x + 0.5);
        const openNorth = lon >= OPEN_NORTH.lonMin && lon <= OPEN_NORTH.lonMax && lat <= OPEN_NORTH.lat;
        if ((lat > ICE_LAT && !openNorth) || lat < ICE_SOUTH_LAT) land[y * W + x] = 1;
      }
    }

    // Carve passages; remember which cells were land so a closure can put them back.
    const passageCells = {};
    for (const p of PASSAGES) {
      if (p.carve) {
        const cells = lineCells(p.carve).filter((i) => land[i] === 1);
        for (const i of cells) land[i] = 0;
        passageCells[p.id] = cells;
      } else if (p.block) {
        passageCells[p.id] = lineCells(p.block).filter((i) => land[i] === 0);
      }
    }

    // Cost multiplier: water next to land costs a bit more.
    const cost = new Float32Array(W * H).fill(1);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (land[i]) continue;
        search: for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const yy = y + dy;
            if (yy < 0 || yy >= H) continue;
            if (land[yy * W + ((x + dx + W) % W)]) { cost[i] = NEAR_LAND_COST; break search; }
          }
        }
      }
    }

    // The connected world ocean (flood fill from the mid-Pacific). Ports snap only to these cells,
    // so a port on the Caspian Sea or deep up a river reports "no sea route" instead of a wrong one.
    const ocean = new Uint8Array(W * H);
    const seed = Math.floor(latToY(0)) * W + Math.floor(lonToX(-140));
    const stack = [seed];
    ocean[seed] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % W, y = (i - x) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        const j = yy * W + ((x + dx + W) % W);
        if (!land[j] && !ocean[j]) { ocean[j] = 1; stack.push(j); }
      }
    }

    // Per-row step lengths in nautical miles.
    const ewNm = new Float32Array(H), diagNm = new Float32Array(H);
    const nsNm = RES * NM_PER_DEG;
    for (let y = 0; y < H; y++) {
      ewNm[y] = RES * NM_PER_DEG * Math.cos(yToLat(y + 0.5) * DEG);
      diagNm[y] = Math.hypot(ewNm[y], nsNm);
    }

    const blockedCache = new Map();
    function blockedFor(closed) {
      const key = [...closed].sort().join(",");
      if (blockedCache.has(key)) return blockedCache.get(key);
      const blocked = land.slice();
      for (const id of closed) for (const i of passageCells[id] || []) blocked[i] = 1;
      blockedCache.set(key, blocked);
      return blocked;
    }

    // Nearest open-ocean cell to a port, within SNAP_CELLS; -1 if there is none.
    function snap(lon, lat) {
      const cx = Math.floor(lonToX(lon)), cy = Math.floor(latToY(lat));
      let best = -1, bestD = Infinity;
      for (let dy = -SNAP_CELLS; dy <= SNAP_CELLS; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= H) continue;
        for (let dx = -SNAP_CELLS; dx <= SNAP_CELLS; dx++) {
          const x = (((cx + dx) % W) + W) % W, i = y * W + x;
          if (!ocean[i]) continue;
          const d = haversineNm(lon, lat, xToLon(x + 0.5), yToLat(y + 0.5));
          if (d < bestD) { bestD = d; best = i; }
        }
      }
      return best;
    }

    // A* over the grid. Returns cell indices from start to goal, or null.
    function astar(blocked, start, goal) {
      const N = W * H;
      const g = new Float32Array(N).fill(Infinity);
      const came = new Int32Array(N).fill(-1);
      const done = new Uint8Array(N);
      const gx = goal % W, gy = (goal - gx) / W;
      const goalLon = xToLon(gx + 0.5), goalLat = yToLat(gy + 0.5);
      const h = (i) => { const x = i % W, y = (i - x) / W; return haversineNm(xToLon(x + 0.5), yToLat(y + 0.5), goalLon, goalLat); };

      // Binary min-heap of (f, index).
      let hf = new Float64Array(1 << 16), hi = new Int32Array(1 << 16), size = 0;
      const push = (f, i) => {
        if (size === hf.length) { const nf = new Float64Array(size * 2); nf.set(hf); hf = nf; const ni = new Int32Array(size * 2); ni.set(hi); hi = ni; }
        let k = size++;
        while (k > 0) { const p = (k - 1) >> 1; if (hf[p] <= f) break; hf[k] = hf[p]; hi[k] = hi[p]; k = p; }
        hf[k] = f; hi[k] = i;
      };
      const pop = () => {
        const top = hi[0], lf = hf[--size], li = hi[size];
        let k = 0;
        for (;;) {
          let c = 2 * k + 1;
          if (c >= size) break;
          if (c + 1 < size && hf[c + 1] < hf[c]) c++;
          if (hf[c] >= lf) break;
          hf[k] = hf[c]; hi[k] = hi[c]; k = c;
        }
        hf[k] = lf; hi[k] = li;
        return top;
      };

      g[start] = 0;
      push(h(start), start);
      while (size) {
        const i = pop();
        if (done[i]) continue;
        if (i === goal) break;
        done[i] = 1;
        const x = i % W, y = (i - x) / W;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const xx = (x + dx + W) % W, j = yy * W + xx;
            if (blocked[j] || done[j]) continue;
            // No squeezing diagonally between two land cells.
            if (dx && dy && (blocked[y * W + xx] || blocked[yy * W + x])) continue;
            const step = dx && dy ? diagNm[y] : dx ? ewNm[y] : nsNm;
            const ng = g[i] + step * cost[j];
            if (ng < g[j]) { g[j] = ng; came[j] = i; push(ng + h(j), j); }
          }
        }
      }
      if (g[goal] === Infinity) return null;
      const path = [];
      for (let i = goal; i !== -1; i = came[i]) path.push(i);
      return path.reverse();
    }

    // Straight-line check between two points in continuous grid coordinates (x may run past the
    // date line; it wraps).
    function clear(blocked, ax, ay, bx, by) {
      const n = Math.ceil(Math.hypot(bx - ax, by - ay) * 3) + 1;
      for (let k = 0; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n, y = ay + ((by - ay) * k) / n;
        const yi = Math.floor(y);
        if (yi < 0 || yi >= H) return false;
        if (blocked[yi * W + ((Math.floor(x) % W) + W) % W]) return false;
      }
      return true;
    }

    /* Route between two lon/lat points. options.closed: ids of passages to shut.
       Returns { ok, points: [[lon, lat]...], nm, directNm, via: [names] } or { ok: false, reason }. */
    function route(from, to, options = {}) {
      const closed = new Set(options.closed || []);
      const startCell = snap(from[0], from[1]);
      if (startCell < 0) return { ok: false, reason: "start-inland" };
      const goalCell = snap(to[0], to[1]);
      if (goalCell < 0) return { ok: false, reason: "end-inland" };
      const blocked = blockedFor(closed);
      if (blocked[startCell] || blocked[goalCell]) return { ok: false, reason: "closed" };
      const cells = astar(blocked, startCell, goalCell);
      if (!cells) return { ok: false, reason: "closed" };

      // Cell centers with x unwrapped, so a path across the date line stays continuous.
      const pts = [];
      let prevX = null;
      for (const i of cells) {
        let x = (i % W) + 0.5;
        const y = Math.floor(i / W) + 0.5;
        if (prevX !== null) { while (x - prevX > W / 2) x -= W; while (x - prevX < -W / 2) x += W; }
        pts.push([x, y]);
        prevX = x;
      }

      // Pull tight: from each kept point, jump to the farthest point still in clear view, both on
      // the grid and against the real coastline (so a shortcut never cuts across a cape or island
      // the grid is too coarse to see). Neighboring cells always connect, so hand-carved canals
      // still work.
      const inView = (p, q) => clear(blocked, p[0], p[1], q[0], q[1]) &&
        coastClear(xToLon(p[0]), yToLat(p[1]), xToLon(q[0]), yToLat(q[1]));
      const tight = [pts[0]];
      let a = 0;
      while (a < pts.length - 1) {
        let b = a + 1;
        while (b + 1 < pts.length && inView(pts[a], pts[b + 1])) b++;
        tight.push(pts[b]);
        a = b;
      }

      // To lon/lat, with the ports themselves at both ends (their approach leg may cross a
      // little land: harbors up a river or behind a breakwater).
      const sea = tight.map(([x, y]) => [xToLon(x), yToLat(y)]);
      const near = (lon, ref) => { while (lon - ref > 180) lon -= 360; while (lon - ref < -180) lon += 360; return lon; };
      const points = [[near(from[0], sea[0][0]), from[1]], ...sea];
      const last = sea[sea.length - 1];
      points.push([near(to[0], last[0]), to[1]]);

      let nm = 0;
      for (let k = 1; k < points.length; k++) nm += haversineNm(points[k - 1][0], points[k - 1][1], points[k][0], points[k][1]);

      return {
        ok: true,
        points,
        nm,
        directNm: haversineNm(from[0], from[1], to[0], to[1]),
        via: passedBy(points, closed),
      };
    }

    return { route, passages: PASSAGES.filter((p) => p.closable).map(({ id, name, via }) => ({ id, name, via })),
      allPassages: PASSAGES.map(({ id, name }) => ({ id, name })), land, W, H };
  }

  // Named passages and landmarks the route comes within range of, in the order it reaches them.
  function passedBy(points, closed) {
    const marks = [...PASSAGES.filter((p) => !closed.has(p.id)), ...LANDMARKS];
    const found = new Map();
    let along = 0;
    for (let k = 1; k < points.length; k++) {
      const [lon1, lat1] = points[k - 1], [lon2, lat2] = points[k];
      const legNm = haversineNm(lon1, lat1, lon2, lat2);
      const n = Math.max(1, Math.ceil(legNm / 8));
      for (let s = 0; s <= n; s++) {
        const lon = lon1 + ((lon2 - lon1) * s) / n, lat = lat1 + ((lat2 - lat1) * s) / n;
        for (const m of marks) {
          if (found.has(m.name)) continue;
          const [mlon, mlat, r] = m.via;
          if (haversineNm(lon, lat, mlon, mlat) <= r) found.set(m.name, along + (legNm * s) / n);
        }
      }
      along += legNm;
    }
    return [...found.entries()].sort((a, b) => a[1] - b[1]).map(([name]) => name);
  }

  return { build, haversineNm };
});
