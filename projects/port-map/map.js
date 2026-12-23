// Port Map: the world map.
// Plain canvas, no libraries. Land comes from land.json (Natural Earth 1:50m), ports from
// ports.json (NGA World Port Index); both are built by tools/build-data.js.
//
// Coordinates:
//   lon/lat (degrees) --project()--> world units (Web Mercator, a WORLD x WORLD square)
//   world units --view--> screen pixels: screenX = (worldX - view.x) * view.s + width / 2
// The map wraps east-west, so the Pacific can be shown in one piece.
(() => {
  "use strict";

  const WORLD = 1000;                 // world square size in world units
  const MAX_LAT = 85.05112878;        // Web Mercator's cut-off; the square ends here
  const MAX_ZOOM = 160;               // past this the 1:50m coastline looks blocky
  const DEG = Math.PI / 180;

  const frame = document.getElementById("map");
  const canvas = document.getElementById("map-canvas");
  const ctx = canvas.getContext("2d");
  const statusEl = document.getElementById("map-status");
  const readout = document.getElementById("readout");
  const tip = document.getElementById("tip");
  const legendEl = document.getElementById("legend");
  const portEl = document.getElementById("port");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(name).trim();
  const C = {
    sea: color("--sea"),
    grid: color("--sea-grid"),
    gridStrong: color("--sea-grid-strong"),
    land: color("--land"),
    coast: color("--coast"),
    port: color("--color-accent"),
    text: color("--color-text"),
    start: color("--start"),
    end: color("--end"),
    route: color("--route"),
  };

  /* ---------------- Projection ---------------- */
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function project(lon, lat) {
    const phi = clamp(lat, -MAX_LAT, MAX_LAT) * DEG;
    return [
      ((lon + 180) / 360) * WORLD,
      ((1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2) * WORLD,
    ];
  }

  function unproject(x, y) {
    const lon = (x / WORLD) * 360 - 180;
    const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) / DEG;
    return [((((lon + 180) % 360) + 360) % 360) - 180, lat];
  }

  /* ---------------- Harbor size classes ---------------- */
  // r: dot radius in pixels at the whole-world view; dotScale() grows it as you zoom in.
  // minZoom: how far in (relative to the whole-world view) before the class is drawn.
  // heat: how much one port of this size adds to the density map. A large harbor counts for
  //   about three very small ones: busier, but not so much that it drowns out a coast of small ports.
  // group: which legend checkbox controls it. Ports with no size recorded go with "Very small".
  const SIZES = [
    { key: "Large", label: "Large", r: 4.8, minZoom: 1, heat: 3 },
    { key: "Medium", label: "Medium", r: 3.9, minZoom: 1, heat: 2 },
    { key: "Small", label: "Small", r: 2.9, minZoom: 3, heat: 1.4 },
    { key: "Very Small", label: "Very small", r: 2.3, minZoom: 6, heat: 1 },
    { key: null, label: "Not recorded", r: 2.3, minZoom: 6, heat: 1, group: "Very Small" },
  ];
  const sizeClass = (p) => sizeOf.get(p.harbor_size) || sizeOf.get(null);
  const shown = (size) => !hidden.has(size.group || size.key);
  const sizeOf = new Map(SIZES.map((s) => [s.key, s]));

  /* ---------------- State ---------------- */
  let width = 0, height = 0, dpr = 1;
  const view = { x: WORLD / 2, y: WORLD / 2, s: 1 };
  let land = null, lakes = null;   // { fill, line } Path2D pairs in world units
  let ports = [];
  let hover = null, selected = null;
  const hidden = new Set();
  let heatOn = false;
  let needsDraw = false;

  const minScale = () => Math.max(width, height) / WORLD;  // one world fills the frame
  const zoomLevel = () => view.s / minScale();
  // Dots stay small over the whole world (where ports crowd together) and grow as you zoom in:
  // +30% for each doubling of zoom, topping out at 1.8x around 8x zoom.
  const dotScale = () => clamp(1 + 0.3 * Math.log2(zoomLevel()), 1, 1.8);
  const dotR = (p) => (sizeOf.get(p.harbor_size) || sizeOf.get(null)).r * dotScale();

  function clampView() {
    view.s = clamp(view.s, minScale(), minScale() * MAX_ZOOM);
    const halfH = height / 2 / view.s;
    view.y = clamp(view.y, halfH, WORLD - halfH);
    view.x = ((view.x % WORLD) + WORLD) % WORLD;
  }

  const toScreenX = (wx) => (wx - view.x) * view.s + width / 2;
  const toScreenY = (wy) => (wy - view.y) * view.s + height / 2;
  const toWorld = (sx, sy) => [view.x + (sx - width / 2) / view.s, view.y + (sy - height / 2) / view.s];

  // Which copies of the wrapped world are on screen: offsets in whole worlds.
  function worldCopies() {
    const left = view.x - width / 2 / view.s;
    const right = view.x + width / 2 / view.s;
    const out = [];
    for (let k = Math.floor(left / WORLD); k <= Math.floor(right / WORLD); k++) out.push(k);
    return out;
  }

  function requestDraw() {
    if (needsDraw) return;
    needsDraw = true;
    requestAnimationFrame(draw);
  }

  /* ---------------- Building paths ---------------- */
  // Land is filled from every ring. The coastline skips the edges Natural Earth adds where it cuts
  // polygons at the 180° meridian and along the bottom of Antarctica; those aren't real coast.
  function buildShape(rings) {
    const fill = new Path2D();
    const line = new Path2D();
    for (const ring of rings) {
      let prevLon = null, prevLat = null;
      for (let i = 0; i < ring.length; i += 2) {
        const lon = ring[i], lat = ring[i + 1];
        const [x, y] = project(lon, lat);
        if (i === 0) fill.moveTo(x, y); else fill.lineTo(x, y);
        const seam = prevLon !== null && (
          (Math.abs(lon) === 180 && Math.abs(prevLon) === 180) ||
          (lat <= -85 && prevLat <= -85));
        if (i === 0 || seam) line.moveTo(x, y); else line.lineTo(x, y);
        prevLon = lon; prevLat = lat;
      }
      fill.closePath();
    }
    return { fill, line };
  }

  /* ---------------- Drawing ---------------- */
  function niceStep(spanDegrees) {
    for (const step of [1, 2, 5, 10, 15, 30]) if (spanDegrees / step <= 10) return step;
    return 30;
  }

  function drawGraticule() {
    const [lonL, latT] = unprojectRaw(0, 0);
    const [lonR, latB] = unprojectRaw(width, height);
    const step = niceStep(lonR - lonL);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let lon = Math.ceil(lonL / step) * step; lon <= lonR; lon += step) {
      const x = Math.round(toScreenX(((lon + 180) / 360) * WORLD)) + 0.5;
      ctx.moveTo(x, 0); ctx.lineTo(x, height);
    }
    for (let lat = Math.ceil(latB / step) * step; lat <= latT; lat += step) {
      if (lat === 0) continue;
      const y = Math.round(toScreenY(project(0, lat)[1])) + 0.5;
      ctx.moveTo(0, y); ctx.lineTo(width, y);
    }
    ctx.strokeStyle = C.grid;
    ctx.stroke();
    // Equator a little stronger.
    const eq = Math.round(toScreenY(WORLD / 2)) + 0.5;
    ctx.beginPath(); ctx.moveTo(0, eq); ctx.lineTo(width, eq);
    ctx.strokeStyle = C.gridStrong;
    ctx.stroke();
  }

  // Screen point -> lon/lat without wrapping the longitude (for the graticule's range).
  function unprojectRaw(sx, sy) {
    const [x, y] = toWorld(sx, sy);
    const lon = (x / WORLD) * 360 - 180;
    const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) / DEG;
    return [lon, lat];
  }

  function visible(port) {
    const size = sizeClass(port);
    return shown(size) && zoomLevel() >= size.minZoom;
  }

  // Calls fn(port, screenX, screenY) for each visible port, once per world copy it appears in.
  function eachVisiblePort(fn) {
    const copies = worldCopies();
    for (const p of ports) {
      if (!visible(p)) continue;
      const sy = toScreenY(p.wy);
      if (sy < -10 || sy > height + 10) continue;
      for (const k of copies) {
        const sx = toScreenX(p.wx + k * WORLD);
        if (sx < -10 || sx > width + 10) continue;
        fn(p, sx, sy);
      }
    }
  }

  /* ---------------- Density map ----------------
     Each shown port, at every zoom (small harbors count even before their dots appear), adds a
     soft Gaussian bump to a grid at a quarter of screen resolution, weighted by harbor size.
     The bump is a fixed size on screen, so zoomed out it shows busy coastlines and regions,
     zoomed in it shows clusters inside them.
     Mixed amounts: values are read on a log curve against the busiest 2% of the current view,
     so Northern Europe doesn't wash everything else out, and a floor stops a single lonely port
     from reading as busy as Rotterdam.
     It's drawn as contour lines in the site's maroon at low strength, like a topographic map:
     no fill, so sea and land stay readable underneath. */
  const HEAT_CELL = 4;                  // screen pixels per grid cell
  const HEAT_RADIUS = 10;               // bump radius in cells (40 px on screen)
  const HEAT_FLOOR = 7;                 // "busy" is never less than about two large ports overlapping
  const HEAT_KERNEL = (() => {          // bump height by squared distance (in cells)
    const sigma = HEAT_RADIUS / 2.6, n = HEAT_RADIUS * HEAT_RADIUS;
    const k = new Float32Array(n + 1);
    for (let d2 = 0; d2 <= n; d2++) k[d2] = Math.exp(-d2 / (2 * sigma * sigma));
    return k;
  })();
  const INK = "80, 0, 0";               // site maroon as an rgb triple, for rgba()
  let heatGrid = null, heatW = 0, heatH = 0;

  // Fills heatGrid with the density field for the current view; returns the reference level.
  function computeDensity() {
    const gw = Math.ceil(width / HEAT_CELL) + 1, gh = Math.ceil(height / HEAT_CELL) + 1;
    if (gw !== heatW || gh !== heatH) { heatW = gw; heatH = gh; heatGrid = new Float32Array(gw * gh); }
    const grid = heatGrid;
    grid.fill(0);
    const R = HEAT_RADIUS, R2 = R * R, margin = R * HEAT_CELL;
    eachShownPort(margin, (p, sx, sy, size) => {
      const cx = sx / HEAT_CELL, cy = sy / HEAT_CELL;
      const x0 = Math.max(0, Math.ceil(cx - R)), x1 = Math.min(gw - 1, Math.floor(cx + R));
      const y0 = Math.max(0, Math.ceil(cy - R)), y1 = Math.min(gh - 1, Math.floor(cy + R));
      for (let y = y0; y <= y1; y++) {
        const dy2 = (y - cy) * (y - cy), row = y * gw;
        for (let x = x0; x <= x1; x++) {
          const d2 = (x - cx) * (x - cx) + dy2;
          if (d2 < R2) grid[row + x] += size.heat * HEAT_KERNEL[d2 | 0];
        }
      }
    });
    return referenceLevel(grid, 3);
  }

  // Every shown port (any zoom) on screen or within margin px of it, once per world copy.
  function eachShownPort(margin, fn) {
    const copies = worldCopies();
    for (const p of ports) {
      const size = sizeClass(p);
      if (!shown(size)) continue;
      const sy = toScreenY(p.wy);
      if (sy < -margin || sy > height + margin) continue;
      for (const k of copies) {
        const sx = toScreenX(p.wx + k * WORLD);
        if (sx < -margin || sx > width + margin) continue;
        fn(p, sx, sy, size);
      }
    }
  }

  // The 98th percentile of the non-empty values (sampled every step-th), never below the floor.
  function referenceLevel(values, step, floor = HEAT_FLOOR) {
    const sample = [];
    for (let i = 0; i < values.length; i += step) if (values[i] > 0.05) sample.push(values[i]);
    sample.sort((x, y) => x - y);
    return Math.max(floor, sample.length ? sample[Math.floor(sample.length * 0.98)] : 0);
  }

  /* Marching squares over the grid at four levels. Outer lines are faint and thin, inner ones
     darker and a little heavier, so nested rings read as "busier toward the middle." */
  const CONTOUR_LEVELS = [0.3, 0.5, 0.7, 0.88];
  function drawHeat() {
    const ref = computeDensity(), logRef = Math.log1p(ref);
    const grid = heatGrid, gw = heatW, gh = heatH, c = HEAT_CELL;
    CONTOUR_LEVELS.forEach((t, li) => {
      const iso = Math.expm1(t * logRef);   // grid value at this level
      ctx.beginPath();
      for (let y = 0; y < gh - 1; y++) {
        for (let x = 0; x < gw - 1; x++) {
          const i = y * gw + x;
          const a = grid[i], b = grid[i + 1], d = grid[i + gw], e = grid[i + gw + 1];
          const idx = (a > iso ? 8 : 0) | (b > iso ? 4 : 0) | (e > iso ? 2 : 0) | (d > iso ? 1 : 0);
          if (idx === 0 || idx === 15) continue;
          // Edge crossing points, interpolated: top, right, bottom, left.
          const top = () => [(x + (iso - a) / (b - a)) * c, y * c];
          const right = () => [(x + 1) * c, (y + (iso - b) / (e - b)) * c];
          const bottom = () => [(x + (iso - d) / (e - d)) * c, (y + 1) * c];
          const left = () => [x * c, (y + (iso - a) / (d - a)) * c];
          const seg = (p, q) => { const P = p(), Q = q(); ctx.moveTo(P[0], P[1]); ctx.lineTo(Q[0], Q[1]); };
          switch (idx) {
            case 1: case 14: seg(left, bottom); break;
            case 2: case 13: seg(bottom, right); break;
            case 3: case 12: seg(left, right); break;
            case 4: case 11: seg(top, right); break;
            case 6: case 9: seg(top, bottom); break;
            case 7: case 8: seg(left, top); break;
            case 5: seg(left, top); seg(bottom, right); break;
            case 10: seg(top, right); seg(left, bottom); break;
          }
        }
      }
      ctx.lineWidth = 0.75 + li * 0.25;
      ctx.lineJoin = ctx.lineCap = "round";
      ctx.strokeStyle = `rgba(${INK}, ${0.22 + li * 0.16})`;
      ctx.stroke();
    });
  }

  function draw() {
    needsDraw = false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.sea;
    ctx.fillRect(0, 0, width, height);
    drawGraticule();

    if (land) {
      for (const k of worldCopies()) {
        ctx.setTransform(dpr * view.s, 0, 0, dpr * view.s,
          dpr * toScreenX(k * WORLD), dpr * toScreenY(0));
        ctx.lineWidth = 0.8 / view.s;     // 0.8 screen pixels at any zoom
        ctx.lineJoin = "round";
        ctx.strokeStyle = C.coast;
        // Land first, then lakes cut back to sea color on top of it.
        for (const [shape, fillColor] of [[land, C.land], [lakes, C.sea]]) {
          ctx.fillStyle = fillColor;
          ctx.fill(shape.fill, "evenodd");
          ctx.stroke(shape.line);
        }
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    if (heatOn) drawHeat();
    drawClosures();

    // Ports: smallest first so big harbors sit on top. With the density map on they fade back,
    // still there to hover and click; with a route plotted they fade further, so it stands out.
    const dotAlpha = trip.path ? 0.22 : heatOn ? 0.55 : 1;
    for (let i = SIZES.length - 1; i >= 0; i--) {
      const size = SIZES[i];
      const r = size.r * dotScale();
      ctx.beginPath();
      eachVisiblePort((p, sx, sy) => {
        if ((sizeOf.get(p.harbor_size) || sizeOf.get(null)) !== size) return;
        ctx.moveTo(sx + r, sy);
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      });
      ctx.fillStyle = C.port;
      ctx.globalAlpha = (size.minZoom > 1 ? 0.75 : 1) * dotAlpha;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    drawRouteLine();
    drawRouteMarkers();

    for (const [p, gap] of [[hover, 3], [selected, 5]]) {
      if (!p) continue;
      const sy = toScreenY(p.wy);
      for (const k of worldCopies()) {
        const sx = toScreenX(p.wx + k * WORLD);
        ctx.beginPath();
        ctx.arc(sx, sy, dotR(p) + gap, 0, Math.PI * 2);
        ctx.lineWidth = p === selected ? 2.5 : 1.5;
        ctx.strokeStyle = C.text;
        ctx.stroke();
      }
    }
    positionTip();
  }

  /* ---------------- Sizing ---------------- */
  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const first = width === 0;
    const oldMin = first ? 0 : minScale();
    width = rect.width; height = rect.height;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (first) resetView(); else { view.s *= minScale() / oldMin; clampView(); }
    requestDraw();
  }

  function resetView() {
    cancelAnimationFrame(animation);      // stop any slide or zoom still in progress
    view.s = minScale();
    [view.x, view.y] = project(10, 22);   // Atlantic-centered, tropics in the middle
    clampView();
  }

  /* ---------------- Zoom and pan ---------------- */
  function zoomAt(sx, sy, factor) {
    const [wx, wy] = toWorld(sx, sy);
    view.s = clamp(view.s * factor, minScale(), minScale() * MAX_ZOOM);
    view.x = wx - (sx - width / 2) / view.s;
    view.y = wy - (sy - height / 2) / view.s;
    clampView();
    requestDraw();
  }

  function panBy(dx, dy) {
    view.x -= dx / view.s;
    view.y -= dy / view.s;
    clampView();
    requestDraw();
  }

  let animation = 0;
  function animateZoom(sx, sy, factor) {
    cancelAnimationFrame(animation);
    if (reduceMotion.matches) { zoomAt(sx, sy, factor); return; }
    const start = performance.now(), duration = 220;
    let applied = 0;   // fraction of the zoom (in log terms) already applied
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      zoomAt(sx, sy, Math.pow(factor, eased - applied));
      applied = eased;
      if (t < 1) animation = requestAnimationFrame(step);
    };
    animation = requestAnimationFrame(step);
  }

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    cancelAnimationFrame(animation);
    const rect = canvas.getBoundingClientRect();
    const lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? height : 1;
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * lines * 0.0018));
  }, { passive: false });

  // Pointer input: one pointer drags, two pinch. A press that barely moves counts as a click.
  const pointers = new Map();
  let pinch = null, moved = 0;

  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cancelAnimationFrame(animation);
    if (pointers.size === 1) moved = 0;
    if (pointers.size === 2) pinch = pinchState();
    canvas.classList.add("is-dragging");
  });

  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (pointers.has(e.pointerId)) {
      const prev = pointers.get(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        moved += Math.abs(e.clientX - prev.x) + Math.abs(e.clientY - prev.y);
        panBy(e.clientX - prev.x, e.clientY - prev.y);
      } else if (pointers.size === 2 && pinch) {
        const next = pinchState();
        moved = Infinity;
        panBy(next.x - pinch.x, next.y - pinch.y);
        zoomAt(next.x - rect.left, next.y - rect.top, next.d / pinch.d);
        pinch = next;
      }
      setHover(null);
    } else if (e.pointerType === "mouse") {
      setHover(portAt(sx, sy));
    }
    updateReadout(sx, sy);
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      canvas.classList.remove("is-dragging");
      if (e.type === "pointerup" && moved < 5) {
        const rect = canvas.getBoundingClientRect();
        const p = portAt(e.clientX - rect.left, e.clientY - rect.top, e.pointerType === "mouse" ? 12 : 20);
        select(p);
      }
    }
  }
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("pointerleave", () => { setHover(null); readout.textContent = ""; });

  function pinchState() {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }

  canvas.addEventListener("dblclick", (e) => {
    const rect = canvas.getBoundingClientRect();
    animateZoom(e.clientX - rect.left, e.clientY - rect.top, e.shiftKey ? 0.5 : 2);
  });

  canvas.addEventListener("keydown", (e) => {
    const pan = 100;
    const actions = {
      ArrowLeft: () => panBy(pan, 0), ArrowRight: () => panBy(-pan, 0),
      ArrowUp: () => panBy(0, pan), ArrowDown: () => panBy(0, -pan),
      "+": () => animateZoom(width / 2, height / 2, 2), "=": () => animateZoom(width / 2, height / 2, 2),
      "-": () => animateZoom(width / 2, height / 2, 0.5), "_": () => animateZoom(width / 2, height / 2, 0.5),
      "0": () => { resetView(); requestDraw(); },
      f: toggleFull, F: toggleFull,
      Escape: () => select(null),
    };
    if (actions[e.key]) { e.preventDefault(); actions[e.key](); }
  });

  document.getElementById("zoom-in").addEventListener("click", () => animateZoom(width / 2, height / 2, 2));
  document.getElementById("zoom-out").addEventListener("click", () => animateZoom(width / 2, height / 2, 0.5));
  document.getElementById("zoom-reset").addEventListener("click", () => { resetView(); requestDraw(); });

  /* ---------------- Full screen ----------------
     Uses the browser's Fullscreen API on the map frame. Where it doesn't exist (iPhone Safari) or
     the browser refuses, the frame is pinned over the whole window instead. Esc, F or the button
     toggles it. */
  const fsButton = document.getElementById("fullscreen");
  const nativeFs = !!(frame.requestFullscreen || frame.webkitRequestFullscreen);
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  const isFull = () => frame.classList.contains("is-fullscreen");

  function setFull(on) {
    frame.classList.toggle("is-fullscreen", on);
    fsButton.setAttribute("aria-pressed", String(on));
    fsButton.setAttribute("aria-label", on ? "Exit full screen" : "Full screen");
    fsButton.title = on ? "Exit full screen (F)" : "Full screen (F)";
  }

  function toggleFull() {
    if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    if (isFull()) { setFull(false); return; }   // leaving the pinned fallback
    if (!nativeFs) { setFull(true); return; }
    // If the browser refuses (some embedded views and kiosk modes do), pin the frame instead.
    const request = (frame.requestFullscreen || frame.webkitRequestFullscreen).call(frame);
    if (request && request.catch) request.catch(() => setFull(true));
  }

  // The browser's own exits (Esc, the system gesture) arrive here too.
  for (const type of ["fullscreenchange", "webkitfullscreenchange"]) {
    document.addEventListener(type, () => setFull(fsElement() === frame));
  }
  fsButton.addEventListener("click", toggleFull);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isFull() && !fsElement()) setFull(false);
  });

  function updateReadout(sx, sy) {
    const [lon, lat] = unproject(...toWorld(sx, sy));
    readout.textContent = `${formatCoord(lat, "N", "S")}  ${formatCoord(lon, "E", "W")}  ·  zoom ${zoomLevel().toFixed(1)}×`;
  }

  /* ---------------- Ports: hit testing, tooltip, details ---------------- */
  function portAt(sx, sy, radius = 12) {
    let best = null, bestD = radius * radius;
    eachVisiblePort((p, px, py) => {
      const d = (px - sx) ** 2 + (py - sy) ** 2;
      // Ties go to the bigger harbor (it's drawn on top).
      if (d < bestD || (best && d === bestD && rank(p) < rank(best))) { best = p; bestD = d; }
    });
    return best;
  }
  const rank = (p) => SIZES.indexOf(sizeOf.get(p.harbor_size) || sizeOf.get(null));

  function setHover(p) {
    if (p === hover) return;
    hover = p;
    canvas.classList.toggle("is-over-port", !!p);
    requestDraw();
  }

  // The tooltip follows the hovered port (in the world copy nearest the frame's center).
  function positionTip() {
    if (!hover) { tip.hidden = true; return; }
    const wx = hover.wx + Math.round((view.x - hover.wx) / WORLD) * WORLD;
    tip.innerHTML = `${escapeHtml(hover.port_name)} <span>${escapeHtml(hover.country || "")}</span>`;
    tip.style.left = `${clamp(toScreenX(wx), 60, width - 60)}px`;
    const sy = toScreenY(hover.wy);
    tip.style.top = `${sy}px`;
    tip.classList.toggle("is-below", sy < 40);   // near the top edge, show it under the dot
    tip.hidden = false;
  }

  function select(p) {
    selected = p;
    requestDraw();
    renderPort();
    if (p) keepClearOfCard(p);
  }

  function formatCoord(value, pos, neg) {
    const abs = Math.abs(value);
    const d = Math.floor(abs);
    const m = Math.round((abs - d) * 60);
    return `${m === 60 ? d + 1 : d}°${String(m === 60 ? 0 : m).padStart(2, "0")}′${value >= 0 ? pos : neg}`;
  }

  // "A, B and C"
  function listText(items) {
    return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }

  const FACILITIES = [
    ["facilities_container", "Container terminal", "containers"],
    ["facilities_liquid_bulk", "Liquid bulk", "liquid bulk"],
    ["facilities_solid_bulk", "Solid bulk", "dry bulk"],
    ["supplies_fuel_oil", "Fuel oil", null],
  ];

  // A short description written from the port's own data; anything the index leaves blank is left out.
  function describe(p) {
    const size = p.harbor_size ? `${p.harbor_size.toLowerCase()} harbor` : "harbor";
    const waters = (p.world_water_body || "").split(";").map((w) => w.trim()).filter(Boolean);
    const lines = [`A ${size}${waters.length ? ` on the ${listText(waters)}` : ""}.`];

    const limits = [];
    if (p.maximum_vessel_length_m != null) limits.push(`${p.maximum_vessel_length_m} m long`);
    if (p.maximum_vessel_draft_m != null) limits.push(`${p.maximum_vessel_draft_m} m deep in the water`);
    if (limits.length) lines.push(`It takes ships up to ${listText(limits)}.`);
    else if (p.channel_depth_m != null) lines.push(`Its approach channel is charted at about ${p.channel_depth_m} m.`);

    const handles = FACILITIES.filter(([key, , word]) => word && p[key] === true).map(([, , word]) => word);
    const fuel = p.supplies_fuel_oil === true;
    if (handles.length && fuel) lines.push(`It handles ${listText(handles)} cargo and sells fuel oil to ships.`);
    else if (handles.length) lines.push(`It handles ${listText(handles)} cargo.`);
    else if (fuel) lines.push("Ships can refuel here with fuel oil.");
    return lines.join(" ");
  }

  const CLOSE_ICON = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>';

  function renderPort() {
    const p = selected;
    if (!p) { portEl.hidden = true; portEl.innerHTML = ""; return; }

    const facts = [
      ["Position", `${formatCoord(p.latitude, "N", "S")} ${formatCoord(p.longitude, "E", "W")}`],
      ["Harbor size", p.harbor_size],
      ["Channel depth", p.channel_depth_m],
      ["Cargo pier depth", p.cargo_pier_depth_m],
      ["Oil terminal depth", p.oil_terminal_depth_m],
      ["Max vessel draft", p.maximum_vessel_draft_m],
      ["Max vessel length", p.maximum_vessel_length_m],
    ].filter(([, v]) => v != null)
     .map(([k, v]) => [k, typeof v === "number" ? `${v} m` : v]);

    const has = FACILITIES.filter(([key]) => p[key] === true).map(([, label]) => label);
    const unknown = FACILITIES.filter(([key]) => p[key] == null).map(([, label]) => label.toLowerCase());
    const hasDepth = [p.channel_depth_m, p.cargo_pier_depth_m, p.oil_terminal_depth_m].some((v) => v != null);

    portEl.innerHTML = `
      <button type="button" class="ve-card__close" aria-label="Close port details">${CLOSE_ICON}</button>
      <p class="project__date">${escapeHtml([p.country, p.unlocode].filter(Boolean).join(" · "))}</p>
      <h2 class="project__title" id="port-title">${escapeHtml(p.port_name)}</h2>
      <p class="project__summary">${escapeHtml(describe(p))}</p>
      <dl class="project-facts ve-facts">${facts.map(([k, v]) => `<div${k === "Position" ? ' class="is-wide"' : ""}><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join("")}</dl>
      ${has.length ? `<ul class="project__tags" aria-label="Facilities">${has.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>` : ""}
      <p class="ve-card__note">${[
        unknown.length ? `Not recorded: ${listText(unknown)}.` : "",
        hasDepth ? "Depths are charted ranges, converted from feet." : "",
      ].filter(Boolean).join(" ")}</p>
      <div class="ve-ends" role="group" aria-label="Use this port in a trip">
        ${["start", "end"].map((which) => {
          const on = trip[which] === p;
          return `<button type="button" class="ve-end ve-end--${which}" data-end="${which}" aria-pressed="${on}">${on ? CHECK_ICON : ""}${which === "start" ? "Start point" : "End point"}</button>`;
        }).join("")}
      </div>`;
    portEl.hidden = false;
    portEl.scrollTop = 0;
    portEl.querySelector(".ve-card__close").addEventListener("click", () => { select(null); canvas.focus(); });
    for (const btn of portEl.querySelectorAll(".ve-end")) {
      btn.addEventListener("click", () => setEnd(btn.dataset.end, p));
    }
  }

  portEl.addEventListener("keydown", (e) => { if (e.key === "Escape") { select(null); canvas.focus(); } });

  // If the card would cover the port just picked, slide the map so the port sits in the open part.
  function keepClearOfCard(p) {
    const frameRect = frame.getBoundingClientRect();
    const card = portEl.getBoundingClientRect();
    const wx = p.wx + Math.round((view.x - p.wx) / WORLD) * WORLD;
    const sx = toScreenX(wx), sy = toScreenY(p.wy);
    const left = card.left - frameRect.left, top = card.top - frameRect.top;
    const sideways = card.width < width * 0.8;   // desktop: card on the right; phones: along the bottom
    const margin = 24;
    let dx = 0, dy = 0;
    if (sideways && sx > left - margin) dx = left / 2 - sx;
    if (!sideways && sy > top - margin) dy = top / 2 - sy;
    if (dx || dy) animatePan(dx, dy);
  }

  function animatePan(dx, dy) {
    cancelAnimationFrame(animation);
    if (reduceMotion.matches) { panBy(dx, dy); return; }
    const start = performance.now(), duration = 320;
    let done = 0;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      panBy(dx * (eased - done), dy * (eased - done));
      done = eased;
      if (t < 1) animation = requestAnimationFrame(step);
    };
    animation = requestAnimationFrame(step);
  }

  function escapeHtml(value) {
    return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /* ---------------- Legend ---------------- */
  function renderLegend() {
    const counts = new Map();
    for (const p of ports) {
      const key = (sizeOf.get(p.harbor_size) || sizeOf.get(null)).key;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const unrated = counts.get(null) || 0;
    legendEl.innerHTML = SIZES.filter((s) => !s.group).map((s) => {
      const extra = s.key === "Very Small" && unrated
        ? ` title="Also shows the ${unrated} ports with no harbor size recorded"` : "";
      return `
      <li><label${extra}>
        <input type="checkbox" data-size="${escapeHtml(s.key)}" checked>
        <span class="dot" style="width:${s.r * 2}px;height:${s.r * 2}px"></span>
        ${s.label}
        <span class="count">${(counts.get(s.key) || 0).toLocaleString()}</span>
      </label></li>`;
    }).join("") + `
      <li class="ve-legend__heat"><label>
        <input type="checkbox" data-heat>
        <svg class="contour-icon" viewBox="0 0 28 14" aria-hidden="true"><g fill="none" stroke="rgb(80,0,0)" stroke-linecap="round"><ellipse cx="14" cy="7" rx="12.5" ry="5.8" stroke-opacity="0.3" stroke-width="0.9"/><ellipse cx="14.5" cy="7" rx="8" ry="3.8" stroke-opacity="0.55" stroke-width="1.1"/><ellipse cx="15" cy="7" rx="3.6" ry="1.9" stroke-opacity="0.85" stroke-width="1.4"/></g></svg>
        Density
      </label></li>`;
    legendEl.addEventListener("change", (e) => {
      if ("heat" in e.target.dataset) {
        heatOn = e.target.checked;
      } else {
        const key = e.target.dataset.size;
        if (e.target.checked) hidden.delete(key); else hidden.add(key);
        if (selected && !visible(selected)) select(null);
      }
      requestDraw();
    });
  }

  /* ---------------- Trip: start point, end point, and the sea route between them ----------------
     route.js does the routing (a 0.25° sea grid, hand-placed canals and straits, A*). This part
     keeps the trip state, plans fuel stops, draws the route on the map, and fills in the panel. */
  const CHECK_ICON = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 7.5l3 3 6-7" stroke="currentColor" stroke-width="1.8" fill="none"/></svg>';
  const tripEl = document.getElementById("trip");
  const chipEl = document.getElementById("trip-chip");

  /* Three ship types. Figures are typical for each class, not one real ship.
     burn: tonnes of fuel a day at the service speed. Fuel per day rises with the cube of speed
     (the usual rule of thumb for displacement hulls), so slowing down saves fuel fast.
     portBurn: tonnes a day for the generators while stopped. hire: a typical daily charter rate
     in US dollars, the cost of the ship's time when weighing a detour against cheaper fuel.
     blocked: passages the ship is too big for (Seaway locks: 225.5 m long, 8.08 m draft;
     Panama's new locks: 366 m, 15.2 m; Suez: 20.1 m draft fully loaded). */
  const SEAWAY = ["stlawrence", "welland", "detroit", "stmarys"];
  const VESSELS = [
    { id: "bulk", name: "Seawaymax bulk carrier", cargo: "28,000 t of grain or ore",
      length: 225, draft: 8.0, speed: 13.5, maxSpeed: 15, burn: 22, portBurn: 2, bunkers: 1000, hire: 13000, blocked: [] },
    { id: "container", name: "Neo-Panamax container ship", cargo: "13,000 containers (TEU)",
      length: 366, draft: 14.5, speed: 20, maxSpeed: 24, burn: 150, portBurn: 6, bunkers: 9000, hire: 55000, blocked: SEAWAY },
    { id: "vlcc", name: "VLCC oil tanker", cargo: "2 million barrels of crude",
      length: 330, draft: 22.5, speed: 15, maxSpeed: 16.5, burn: 75, portBurn: 5, bunkers: 7000, hire: 45000, blocked: [...SEAWAY, "panama", "suez"] },
  ];

  /* Bunkering hubs: the ports where ships routinely take on fuel, each tied to its World Port
     Index entry. price: a rough 2025 average for very low sulfur fuel oil (VLSFO), US dollars a
     tonne. Real prices move daily; what matters here is the spread, with the big hubs
     (Rotterdam, Houston, Singapore) cheapest and remote islands dearest. */
  const HUBS = [
    { wpi: 50000, name: "Singapore", price: 560 }, { wpi: 49930, name: "Port Klang", price: 580 },
    { wpi: 31140, name: "Rotterdam", price: 520 }, { wpi: 31250, name: "Antwerp", price: 525 },
    { wpi: 30780, name: "Hamburg", price: 540 }, { wpi: 24020, name: "Gothenburg", price: 555 },
    { wpi: 48262, name: "Fujairah", price: 570 }, { wpi: 48230, name: "Salalah", price: 640 },
    { wpi: 48140, name: "Jeddah", price: 620 }, { wpi: 45140, name: "Port Said", price: 630 },
    { wpi: 57840, name: "Hong Kong", price: 575 }, { wpi: 59960, name: "Zhoushan", price: 565 },
    { wpi: 59970, name: "Shanghai", price: 580 }, { wpi: 60390, name: "Busan", price: 590 },
    { wpi: 57920, name: "Kaohsiung", price: 600 }, { wpi: 61390, name: "Yokohama", price: 650 },
    { wpi: 38310, name: "Algeciras", price: 585 }, { wpi: 38330, name: "Gibraltar", price: 590 },
    { wpi: 40330, name: "Malta", price: 605 }, { wpi: 42230, name: "Piraeus", price: 600 },
    { wpi: 43420, name: "Istanbul", price: 620 }, { wpi: 38170, name: "Las Palmas", price: 600 },
    { wpi: 46090, name: "Lomé", price: 640 }, { wpi: 49240, name: "Colombo", price: 640 },
    { wpi: 47720, name: "Port Louis", price: 660 }, { wpi: 46850, name: "Durban", price: 650 },
    { wpi: 46770, name: "Cape Town", price: 670 }, { wpi: 7640, name: "New York", price: 590 },
    { wpi: 9240, name: "Houston", price: 540 }, { wpi: 11810, name: "Curaçao", price: 620 },
    { wpi: 15410, name: "Balboa (Panama)", price: 590 }, { wpi: 9860, name: "Cristóbal (Panama)", price: 590 },
    { wpi: 16080, name: "Los Angeles", price: 610 }, { wpi: 18150, name: "Vancouver", price: 640 },
    { wpi: 56280, name: "Honolulu", price: 760 }, { wpi: 56550, name: "Guam", price: 760 },
    { wpi: 20120, name: "Dutch Harbor", price: 780 }, { wpi: 12970, name: "Santos", price: 610 },
    { wpi: 13120, name: "Montevideo", price: 650 }, { wpi: 14950, name: "Callao", price: 650 },
    { wpi: 53650, name: "Sydney", price: 720 }, { wpi: 54520, name: "Fremantle", price: 700 },
  ];

  const RESERVE = 0.15;       // share of the tanks still aboard on arrival, as a safety margin
  // Weather margin: extra fuel for wind, waves and currents. Voyage estimates commonly allow about
  // 5% in fair seasons and 15% or more for winter crossings of the North Atlantic or North Pacific.
  const WEATHER_LABELS = [[0, "calm seas"], [0.04, "typical"], [0.09, "rough"], [0.15, "winter storms"]];
  const weatherText = () => {
    const label = WEATHER_LABELS.filter(([min]) => trip.weather >= min - 1e-9).pop()[1];
    return `${fmtPct(trip.weather)} · ${label}`;
  };
  const BUNKER_HOURS = 12;    // a bunkering call: slowing down, anchoring, the barge alongside
  const CORRIDOR_NM = 500;    // hubs farther than this from the direct route aren't considered
  const CO2_PER_T = 3.114;    // tonnes of CO₂ per tonne of fuel oil (IMO factor)
  const MIN_SPEED = 8;
  const trip = {
    start: null, end: null, vessel: VESSELS[1], speed: VESSELS[1].speed, fuelStart: 0.6, weather: 0.05,
    closed: new Set(), result: null, plan: null, path: null,
  };
  const passageName = (id) => (router && router.allPassages.find((p) => p.id === id) || { name: id }).name;
  let router = null;
  let hubs = [];              // HUBS joined to their port records once ports.json loads
  const legCache = new Map(); // exact sea routes to and from hubs, reused as speed and fuel change

  // Choosing a port for one end. Choosing the port already there clears it; choosing the other
  // end's port moves it to this end.
  function setEnd(which, p) {
    const other = which === "start" ? "end" : "start";
    if (trip[which] === p) trip[which] = null;
    else {
      if (trip[other] === p) trip[other] = null;
      trip[which] = p;
    }
    planRoute(true);
    renderPort();
  }

  const closedList = () => [...trip.closed, ...trip.vessel.blocked];
  const lonLat = (p) => [p.longitude, p.latitude];

  function planRoute(fit) {
    trip.result = null; trip.plan = null; trip.path = null;
    if (trip.start && trip.end && router) {
      trip.result = router.route(lonLat(trip.start), lonLat(trip.end), { closed: closedList() });
      if (trip.result.ok) {
        planFuel();
        if (fit) fitRoute();
      }
    }
    renderTrip();
    requestDraw();
  }

  /* ---------------- Fuel planning ----------------
     Fuel per nautical mile comes from the ship's daily burn at this speed plus the weather margin.
     If the fuel aboard at departure can't cover the trip and still land the reserve, look at the
     hubs near the direct route, try every order of up to three stops on estimated distances
     (along the route to the point nearest the hub, plus out and back), and cost each plan:
     fuel bought times each hub's price, plus the ship's time at its charter rate. The cheapest
     few are then routed exactly, and the cheapest that still works is kept. */
  const R_EARTH_NM = 3440.065;
  function hav(lon1, lat1, lon2, lat2) {
    const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R_EARTH_NM * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  const burnPerDay = () => trip.vessel.burn * (trip.speed / trip.vessel.speed) ** 3 * (1 + trip.weather);
  const perNm = () => burnPerDay() / (trip.speed * 24);

  function exactLeg(a, b) {
    if (a === b) return { ok: true, points: [lonLat(a)], nm: 0, via: [] };
    // Keyed by position, not wpi_number: a few WPI numbers are shared by different ports.
    const key = `${lonLat(a)}>${lonLat(b)}|${closedList().sort().join(",")}`;
    if (!legCache.has(key)) legCache.set(key, router.route(lonLat(a), lonLat(b), { closed: closedList() }));
    return legCache.get(key);
  }

  // Walk a plan leg by leg; stops[i] sits between legs i and i+1. Each stop buys enough to finish
  // the trip with the reserve, or fills the tanks if that isn't enough.
  function simulate(stops, legNm) {
    const v = trip.vessel, cap = v.bunkers, reserve = cap * RESERVE, rate = perNm();
    let fuel = cap * trip.fuelStart, nm = 0, portDays = 0, bought = 0, spend = 0, burned = 0;
    const out = [];
    for (let i = 0; i < legNm.length; i++) {
      const use = legNm[i] * rate;
      fuel -= use; burned += use; nm += legNm[i];
      if (fuel < reserve - 1e-6) return null;
      if (i < stops.length) {
        const h = stops[i];
        const stay = h.atStart ? 0 : BUNKER_HOURS / 24;
        const idle = v.portBurn * stay;
        fuel -= idle; burned += idle;
        const ahead = legNm.slice(i + 1).reduce((s, x) => s + x, 0) * rate;
        const buy = Math.max(0, Math.min(cap, ahead + reserve) - fuel);
        out.push({ hub: h, atNm: nm, atDay: nm / (trip.speed * 24) + portDays, arrive: fuel, buy, cost: buy * h.price, stay });
        portDays += stay;
        fuel += buy; bought += buy; spend += buy * h.price;
      }
    }
    const seaDays = nm / (trip.speed * 24);
    const days = seaDays + portDays;
    return { stops: out, nm, seaDays, portDays, days, arrive: fuel, burned, bought, spend, score: spend + days * v.hire };
  }

  function planFuel() {
    const r = trip.result;
    const direct = simulate([], [r.nm]);
    if (direct) return usePlan({ ...direct, legs: [r] });

    // Points every ~40 nm along the direct route, with their distance from the start.
    const pts = [[r.points[0][0], r.points[0][1], 0]];
    let s = 0;
    for (let k = 1; k < r.points.length; k++) {
      const [plon, plat] = r.points[k - 1], [lon, lat] = r.points[k];
      const seg = hav(plon, plat, lon, lat), n = Math.max(1, Math.ceil(seg / 40));
      for (let j = 1; j <= n; j++) pts.push([plon + ((lon - plon) * j) / n, plat + ((lat - plat) * j) / n, s + (seg * j) / n]);
      s += seg;
    }

    // Hubs near the route, with their distance along it (s) and off it (d).
    const near = [];
    for (const h of hubs) {
      if (h.port === trip.end) continue;
      const atStart = h.port === trip.start || hav(...lonLat(h.port), ...lonLat(trip.start)) < 30;
      let best = Infinity, at = 0;
      for (const [lon, lat, ps] of pts) {
        const d = hav(h.port.longitude, h.port.latitude, lon, lat);
        if (d < best) { best = d; at = ps; }
      }
      if (atStart) near.push({ ...h, s: 0, d: 0, atStart });
      else if (best <= CORRIDOR_NM) near.push({ ...h, s: at, d: best, atStart });
    }
    near.sort((a, b) => a.s - b.s);

    // Every increasing sequence of up to three hubs, costed on estimated leg lengths.
    const est = (a, b) => Math.max(0, b.s - a.s) + a.d + b.d;
    const START = { s: 0, d: 0 }, END = { s: r.nm, d: 0 };
    const candidates = [];
    const tryPlan = (seq) => {
      const nodes = [START, ...seq, END];
      const legs = nodes.slice(1).map((node, i) => (node.atStart ? 0 : est(nodes[i], node)));
      const sim = simulate(seq, legs);
      if (sim) candidates.push({ seq, score: sim.score });
    };
    const n = near.length;
    for (let i = 0; i < n; i++) {
      tryPlan([near[i]]);
      for (let j = i + 1; j < n; j++) {
        tryPlan([near[i], near[j]]);
        for (let k = j + 1; k < n; k++) tryPlan([near[i], near[j], near[k]]);
      }
    }
    candidates.sort((a, b) => a.score - b.score);

    // Route the most promising plans exactly and keep the cheapest that still works.
    const exact = [];
    for (const c of candidates.slice(0, 8)) {
      const nodes = [trip.start, ...c.seq.map((h) => h.port), trip.end];
      const legs = nodes.slice(1).map((p, i) => exactLeg(nodes[i], p));
      if (legs.some((l) => !l.ok)) continue;
      const sim = simulate(c.seq, legs.map((l) => l.nm));
      if (sim) exact.push({ ...sim, legs });
      if (exact.length >= 4) break;
    }
    if (!exact.length) return usePlan({ fail: true, stops: [], legs: [r] });
    exact.sort((a, b) => a.score - b.score);
    // Runners-up, so the panel can say what the choice beat and by how much.
    const best = exact[0], names = (p) => p.stops.map((x) => x.hub.name).join(" and ");
    best.alternatives = exact.slice(1).filter((p) => names(p) !== names(best)).slice(0, 2);
    return usePlan(best);
  }

  // Store a plan and join its legs into one continuous line for the map.
  function usePlan(plan) {
    const points = [], via = [];
    for (const leg of plan.legs) {
      let shift = 0;
      if (points.length) shift = Math.round((points[points.length - 1][0] - leg.points[0][0]) / 360) * 360;
      for (const [lon, lat] of leg.points) points.push([lon + shift, lat]);
      for (const name of leg.via) if (!via.includes(name)) via.push(name);
    }
    trip.plan = Object.assign(plan, { points, via });
    trip.path = points.map(([lon, lat]) => project(lon, lat));
  }

  // Speed and departure fuel change the plan; replanning waits for the slider to rest a moment.
  let replanTimer = 0;
  function replanSoon() {
    clearTimeout(replanTimer);
    replanTimer = setTimeout(() => {
      if (!trip.result || !trip.result.ok) return;
      planFuel();
      renderResults();
      requestDraw();
    }, 120);
  }

  // Frame the whole route, leaving room for the port card on wide screens.
  function fitRoute() {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of trip.path) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const card = !portEl.hidden && width > 700 ? portEl.getBoundingClientRect().width + 32 : 0;
    const padX = 70, padY = 70, usable = Math.max(200, width - card);
    view.s = Math.min((usable - 2 * padX) / Math.max(x1 - x0, 1e-3), (height - 2 * padY) / Math.max(y1 - y0, 1e-3));
    view.s = clamp(view.s, minScale(), minScale() * 24);
    view.x = (x0 + x1) / 2 + card / 2 / view.s;
    view.y = (y0 + y1) / 2;
    clampView();
  }

  /* Closed passages: a soft red glow over each one, whether the user shut it or the chosen ship
     is too big for it. Sized from the passage's own radius, but never smaller than a thumbprint
     on screen, so it still reads at world zoom. */
  function drawClosures() {
    if (!router) return;
    for (const p of router.passages) {
      if (!trip.closed.has(p.id) && !trip.vessel.blocked.includes(p.id)) continue;
      const [lon, lat, radiusNm] = p.via;
      const [wx, wy] = project(lon, lat);
      // Nautical miles to world units: 60 nm a degree, stretched by Mercator at this latitude.
      const worldR = (radiusNm * 1.6 / 60) * (WORLD / 360) / Math.cos(lat * Math.PI / 180);
      const r = Math.max(26, worldR * view.s);
      const sy = toScreenY(wy);
      for (const k of worldCopies()) {
        const sx = toScreenX(wx + k * WORLD);
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
        g.addColorStop(0, "rgba(200, 30, 30, 0.42)");
        g.addColorStop(0.55, "rgba(200, 30, 30, 0.22)");
        g.addColorStop(1, "rgba(200, 30, 30, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawRouteLine() {
    if (!trip.path) return;
    for (const k of worldCopies()) {
      ctx.beginPath();
      trip.path.forEach(([x, y], i) => {
        const sx = toScreenX(x + k * WORLD), sy = toScreenY(y);
        if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      });
      ctx.lineJoin = ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = C.route;
      ctx.lineWidth = 2.25;
      ctx.stroke();
    }
  }

  function drawRouteMarkers() {
    // Fuel stops: ink diamonds with a white rim.
    for (const st of (trip.plan && trip.plan.stops) || []) {
      if (st.hub.atStart) continue;
      const p = st.hub.port, sy = toScreenY(p.wy);
      for (const k of worldCopies()) {
        const sx = toScreenX(p.wx + k * WORLD);
        ctx.beginPath();
        ctx.moveTo(sx, sy - 8); ctx.lineTo(sx + 8, sy); ctx.lineTo(sx, sy + 8); ctx.lineTo(sx - 8, sy); ctx.closePath();
        ctx.fillStyle = C.route;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#fff";
        ctx.stroke();
      }
    }
    for (const [p, fill] of [[trip.start, C.start], [trip.end, C.end]]) {
      if (!p) continue;
      const sy = toScreenY(p.wy);
      for (const k of worldCopies()) {
        const sx = toScreenX(p.wx + k * WORLD);
        ctx.beginPath();
        ctx.arc(sx, sy, 8, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#fff";
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sx, sy, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = "#fff";
        ctx.fill();
      }
    }
  }

  const fmtInt = (n) => Math.round(n).toLocaleString();
  const fmtSpeed = (v) => `${Number.isInteger(v) ? v : v.toFixed(1)} knots`;
  const fmtPct = (x) => `${Math.round(x * 100)}%`;
  function fmtDays(d) {
    if (d < 1) return `${Math.round(d * 24)} hours`;
    return `${d < 10 ? d.toFixed(1) : Math.round(d)} days`;
  }
  function fmtMoney(x) {
    if (x >= 1e6) return `$${(x / 1e6).toFixed(2)} million`;
    if (x >= 1e3) return `$${fmtInt(Math.round(x / 1e3) * 1e3)}`;
    return `$${fmtInt(x)}`;
  }

  function stopHtml(which, p) {
    const label = which === "start" ? "Start point" : "End point";
    if (!p) {
      return `<div class="ve-stop ve-stop--${which} is-empty">
        <span class="ve-stop__tag">${label}</span>
        <p class="ve-stop__hint">Click a port on the map, then <strong>${label}</strong>.</p>
      </div>`;
    }
    return `<div class="ve-stop ve-stop--${which}">
      <span class="ve-stop__tag">${label}</span>
      <p class="ve-stop__name">${escapeHtml(p.port_name)}</p>
      <p class="ve-stop__meta">${escapeHtml([p.country, p.unlocode].filter(Boolean).join(" · "))}</p>
      <p class="ve-stop__meta">${escapeHtml(p.harbor_size ? `${p.harbor_size} harbor` : "Harbor size not recorded")}</p>
      ${portLimitHtml(p)}
    </div>`;
  }

  // The index lists a maximum vessel draft or length for about a quarter of ports; flag a ship that exceeds it.
  function portLimitHtml(p) {
    const v = trip.vessel, over = [];
    if (p.maximum_vessel_draft_m != null && v.draft > p.maximum_vessel_draft_m) over.push(`draft ${p.maximum_vessel_draft_m} m (this ship draws ${v.draft} m)`);
    if (p.maximum_vessel_length_m != null && v.length > p.maximum_vessel_length_m) over.push(`length ${p.maximum_vessel_length_m} m (this ship is ${v.length} m)`);
    return over.length ? `<p class="ve-stop__warn">Too big for this port: the index lists a maximum ${over.join(" and ")}.</p>` : "";
  }

  const FAIL_TEXT = {
    "start-inland": (t) => `${t.start.port_name} isn't within reach of open sea on this map. It may sit up a river, on a canal, in ice, or on an inland sea the map doesn't connect.`,
    "end-inland": (t) => `${t.end.port_name} isn't within reach of open sea on this map. It may sit up a river, on a canal, in ice, or on an inland sea the map doesn't connect.`,
    "closed": (t) => {
      const cant = t.vessel.blocked.filter((id) => !t.closed.has(id));
      return cant.length
        ? `No sea route connects these ports for a ${t.vessel.name}${t.closed.size ? " with the passages you've closed" : ""}. It's too big for: ${listText(cant.map(passageName))}.`
        : "No sea route connects these ports with the passages you've closed.";
    },
  };

  const DIAMOND = '<svg class="ve-diamond" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1l5 5-5 5-5-5z"/></svg>';
  const fuelStartText = () => `${fmtPct(trip.fuelStart)} · ${fmtInt(trip.fuelStart * trip.vessel.bunkers)} t`;

  // The trip panel: the results (which change with the route) above the controls. Speed and
  // departure-fuel changes re-render only the results, so the sliders aren't rebuilt mid-drag.
  function renderTrip() {
    const vessels = VESSELS.map((v) => `
      <label class="ve-vessel">
        <input type="radio" name="vessel" value="${v.id}" ${v === trip.vessel ? "checked" : ""}>
        <span class="ve-vessel__name">${escapeHtml(v.name)}</span>
        <span class="ve-vessel__cargo">${escapeHtml(v.cargo)}</span>
        <span class="ve-vessel__specs">${v.length} m long · ${v.draft} m draft · ${fmtSpeed(v.speed)}</span>
        <span class="ve-vessel__specs">${fmtInt(v.burn)} t fuel a day · ${fmtInt(v.bunkers)} t tanks</span>
      </label>`).join("");

    tripEl.innerHTML = `
      <div class="ve-trip__head">
        <h2 class="ve-label">Trip</h2>
        <div class="ve-trip__actions">
          <button type="button" class="btn ve-small-btn" data-act="swap" ${trip.start || trip.end ? "" : "disabled"}>Swap</button>
          <button type="button" class="btn ve-small-btn" data-act="clear" ${trip.start || trip.end ? "" : "disabled"}>Clear</button>
        </div>
      </div>
      <div data-slot="results"></div>
      <fieldset class="ve-vessels">
        <legend class="ve-label">Ship</legend>
        ${vessels}
      </fieldset>
      <div class="ve-trip__controls">
        <label class="ve-speed">
          <span class="ve-label">Ship speed</span>
          <input type="range" min="${MIN_SPEED}" max="${trip.vessel.maxSpeed}" step="0.5" value="${trip.speed}" data-speed aria-describedby="speed-out">
          <output id="speed-out" data-out="speed">${fmtSpeed(trip.speed)}</output>
        </label>
        <label class="ve-speed">
          <span class="ve-label">Fuel at departure</span>
          <input type="range" min="20" max="100" step="5" value="${Math.round(trip.fuelStart * 100)}" data-fuel aria-describedby="fuel-out">
          <output id="fuel-out" data-out="fuel">${fuelStartText()}</output>
        </label>
        <label class="ve-speed">
          <span class="ve-label">Weather margin</span>
          <input type="range" min="0" max="20" step="1" value="${Math.round(trip.weather * 100)}" data-weather aria-describedby="weather-out">
          <output id="weather-out" data-out="weather">${weatherText()}</output>
        </label>
      </div>`;
    renderResults();
    renderPassages();
  }

  /* ...and live on the map: a small "Passages" toggle in the bottom-right corner that opens a
     checklist upward. Passages the chosen ship is too big for show as shut and locked. */
  const passagesEl = document.getElementById("passages");
  function renderPassages() {
    if (!router) return;
    const list = router.passages.map((p) => {
      const tooBig = trip.vessel.blocked.includes(p.id);
      return `<label class="${tooBig ? "is-locked" : ""}"><input type="checkbox" data-close="${p.id}" ${trip.closed.has(p.id) || tooBig ? "checked" : ""} ${tooBig ? "disabled" : ""}> ${escapeHtml(p.name)}${tooBig ? ' <span class="ve-passages__why">too big</span>' : ""}</label>`;
    }).join("");
    passagesEl.querySelector("[data-list]").innerHTML = list;
    const shut = router.passages.filter((p) => trip.closed.has(p.id) || trip.vessel.blocked.includes(p.id)).length;
    passagesEl.querySelector("[data-count]").textContent = shut ? `${shut} closed` : "";
    passagesEl.hidden = false;
  }
  passagesEl.addEventListener("change", (e) => {
    const id = e.target.dataset.close;
    if (!id) return;
    if (e.target.checked) trip.closed.add(id); else trip.closed.delete(id);
    planRoute(true);
    passagesEl.querySelector(`[data-close="${id}"]`).focus();
  });
  // Close the checklist on Escape or a click elsewhere.
  document.addEventListener("pointerdown", (e) => { if (passagesEl.open && !passagesEl.contains(e.target)) passagesEl.open = false; });
  passagesEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && passagesEl.open) { e.stopPropagation(); passagesEl.open = false; passagesEl.querySelector("summary").focus(); }
  });

  function renderResults() {
    const slot = tripEl.querySelector('[data-slot="results"]');
    if (!slot) return;
    const r = trip.result, ok = r && r.ok, plan = ok ? trip.plan : null, v = trip.vessel;
    const live = plan && !plan.fail;
    const nm = live ? plan.nm : ok ? r.nm : 0;
    const nStops = live ? plan.stops.filter((st) => !st.hub.atStart).length : 0;
    const stopsText = nStops ? ` · ${nStops} fuel stop${nStops > 1 ? "s" : ""}` : "";

    const track = ok
      ? `<span class="ve-track__value">${fmtInt(nm)} nm</span><span class="ve-track__sub">${live ? `${fmtDays(plan.days)} at ${fmtSpeed(trip.speed)}` : fmtSpeed(trip.speed)}${stopsText}</span>`
      : `<span class="ve-track__sub">${trip.start && trip.end ? "No route" : "Route appears here"}</span>`;

    let details = "";
    if (live) {
      const ratio = nm / Math.max(r.directNm, 1), extra = nm - r.nm;
      details = `<dl class="ve-trip__stats">
        <div><dt>Sea distance</dt><dd>${fmtInt(nm)} nm<span>${fmtInt(nm * 1.852)} km${extra > 1 ? `, ${fmtInt(extra)} nm of it to reach fuel` : ""}</span></dd></div>
        <div><dt>Voyage time</dt><dd>${fmtDays(plan.days)}<span>${fmtDays(plan.seaDays)} at ${fmtSpeed(trip.speed)}${plan.portDays ? ` + ${fmtInt(plan.portDays * 24)} h refueling` : ""}, not counting cargo or canal time</span></dd></div>
        <div><dt>Fuel burned</dt><dd>${fmtInt(plan.burned)} t<span>${fmtInt(burnPerDay())} t a day with ${fmtPct(trip.weather)} for weather · ${fmtInt(plan.burned * CO2_PER_T)} t of CO₂</span></dd></div>
        <div><dt>Straight line</dt><dd>${fmtInt(r.directNm)} nm<span>${ratio < 1.05 ? "the sea route is nearly direct" : `the sea route is ${Math.round((ratio - 1) * 100)}% longer`}</span></dd></div>
        <div class="ve-trip__via"><dt>Passes through</dt><dd>${plan.via.length ? plan.via.map((x) => `<span class="ve-pill">${escapeHtml(x)}</span>`).join("") : "Open ocean only"}</dd></div>
      </dl>
      ${fuelPlanHtml(plan)}`;
    } else if (ok && plan && plan.fail) {
      details = `<p class="ve-trip__fail">No refueling plan works for this trip: with ${fuelStartText()} aboard, the ${escapeHtml(v.name.toLowerCase())} can't reach a bunkering port near the route and still keep its ${RESERVE * 100}% reserve. Load more fuel at departure or slow down.</p>`;
    } else if (r && !r.ok) {
      details = `<p class="ve-trip__fail">${escapeHtml(FAIL_TEXT[r.reason](trip))}</p>`;
    }

    slot.innerHTML = `
      <div class="ve-voyage">
        ${stopHtml("start", trip.start)}
        <div class="ve-track${ok ? " is-set" : ""}" aria-hidden="${ok ? "false" : "true"}">
          <span class="ve-track__line"></span>
          <img class="ve-track__ship" src="/assets/project-logos/port-map.png" alt="" width="379" height="200">
          <span class="ve-track__line"></span>
          <p class="ve-track__label">${track}</p>
        </div>
        ${stopHtml("end", trip.end)}
      </div>
      ${details}`;

    // The chip on the map: a one-line summary that jumps to this panel.
    chipEl.hidden = !live;
    if (live) chipEl.innerHTML = `<strong>${fmtInt(nm)} nm</strong> · ${fmtDays(plan.days)}${stopsText} <span aria-hidden="true">↓</span><span class="sr-only">, see trip details</span>`;
  }

  function fuelPlanHtml(plan) {
    const v = trip.vessel, cap = v.bunkers, aboard = trip.fuelStart * cap;
    const arriveLine = `Arrives at ${escapeHtml(trip.end.port_name)} with ${fmtInt(plan.arrive)} t (${fmtPct(plan.arrive / cap)} of the tanks).`;
    if (!plan.stops.length) {
      return `<section class="ve-fuel">
        <h3 class="ve-label">Fuel plan</h3>
        <p class="ve-fuel__lead">No refueling needed. Leaves with ${fmtInt(aboard)} t (${fmtPct(trip.fuelStart)} of the tanks) and burns ${fmtInt(plan.burned)} t. ${arriveLine}</p>
      </section>`;
    }
    const items = plan.stops.map((st) => {
      const where = st.hub.atStart
        ? `Before leaving ${escapeHtml(trip.start.port_name)}, during loading`
        : `Day ${Math.max(1, Math.round(st.atDay))} · ${fmtInt(st.atNm)} nm in · arrives with ${fmtInt(st.arrive)} t (${fmtPct(st.arrive / cap)})`;
      return `<li class="ve-fuel__stop">
        ${DIAMOND}
        <div>
          <p class="ve-fuel__name">${escapeHtml(st.hub.name)} <span>${escapeHtml(st.hub.port.country)}</span></p>
          <p class="ve-fuel__meta">${where}</p>
          <p class="ve-fuel__meta">Takes on <strong>${fmtInt(st.buy)} t</strong> at about $${st.hub.price}/t, ${fmtMoney(st.cost)}${st.stay ? ` · ${BUNKER_HOURS} h stop` : ""}</p>
        </div>
      </li>`;
    }).join("");
    const extraNm = Math.max(0, plan.nm - trip.result.nm);
    const addTime = extraNm / (trip.speed * 24) + plan.portDays;
    const alt = (plan.alternatives || []).map((a) =>
      `${escapeHtml(a.stops.map((st) => st.hub.name).join(" and "))} (${fmtMoney(Math.max(0, a.score - plan.score))} more)`);
    return `<section class="ve-fuel">
      <h3 class="ve-label">Fuel plan</h3>
      <p class="ve-fuel__lead">Has ${fmtInt(aboard)} t aboard at ${escapeHtml(trip.start.port_name)} (${fmtPct(trip.fuelStart)} of the tanks), not enough to finish with the ${RESERVE * 100}% reserve.</p>
      <ol class="ve-fuel__stops">${items}</ol>
      <p class="ve-fuel__lead">${arriveLine} Fuel bought: ${fmtInt(plan.bought)} t, about ${fmtMoney(plan.spend)}.${addTime > 0.01 ? ` Refueling adds ${extraNm >= 1 ? `${fmtInt(extraNm)} nm and ` : ""}${fmtDays(addTime)}.` : ""}</p>
      ${alt.length ? `<p class="ve-fuel__alt">Cheaper overall than ${listText(alt)}, counting fuel and the ship's time at about ${fmtMoney(v.hire)} a day.</p>` : ""}
    </section>`;
  }

  tripEl.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]");
    if (!act) return;
    if (act.dataset.act === "swap") [trip.start, trip.end] = [trip.end, trip.start];
    else { trip.start = trip.end = null; }
    planRoute(false);
    if (selected) renderPort();
  });
  tripEl.addEventListener("input", (e) => {
    const d = e.target.dataset;
    if ("speed" in d) {
      trip.speed = Number(e.target.value);
      tripEl.querySelector('[data-out="speed"]').textContent = fmtSpeed(trip.speed);
      replanSoon();
    } else if ("fuel" in d) {
      trip.fuelStart = Number(e.target.value) / 100;
      tripEl.querySelector('[data-out="fuel"]').textContent = fuelStartText();
      replanSoon();
    } else if ("weather" in d) {
      trip.weather = Number(e.target.value) / 100;
      tripEl.querySelector('[data-out="weather"]').textContent = weatherText();
      replanSoon();
    }
  });
  tripEl.addEventListener("change", (e) => {
    if (e.target.name === "vessel") {
      trip.vessel = VESSELS.find((v) => v.id === e.target.value);
      trip.speed = trip.vessel.speed;
      planRoute(trip.start && trip.end);
      tripEl.querySelector(`input[name="vessel"][value="${trip.vessel.id}"]`).focus();
      return;
    }
  });
  chipEl.addEventListener("click", () => {
    if (fsElement() || isFull()) toggleFull();
    tripEl.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
  });

  /* ---------------- About ----------------
     The button toggles the card; ×, Escape, or a click anywhere outside closes it. */
  const aboutBtn = document.getElementById("about-btn");
  const aboutCard = document.getElementById("about");
  function setAbout(open) {
    if (open && selected) select(null);   // one card at a time: About replaces the port card
    aboutCard.hidden = !open;
    aboutBtn.setAttribute("aria-expanded", String(open));
  }
  aboutBtn.addEventListener("click", () => setAbout(aboutCard.hidden));
  document.getElementById("about-close").addEventListener("click", () => { setAbout(false); aboutBtn.focus(); });
  document.addEventListener("pointerdown", (e) => {
    if (!aboutCard.hidden && !aboutCard.contains(e.target) && !aboutBtn.contains(e.target)) setAbout(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !aboutCard.hidden) { setAbout(false); aboutBtn.focus(); }
  });

  /* ---------------- Start ---------------- */
  const loadJson = (name) => fetch(name).then((r) => {
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    return r.json();
  });

  // The map fills the window under the top bar; the bar's height changes as it wraps.
  const bar = document.querySelector(".ve-bar");
  new ResizeObserver(() => document.documentElement.style.setProperty("--bar-h", `${bar.offsetHeight}px`)).observe(bar);
  new ResizeObserver(resize).observe(frame);
  resize();

  Promise.all([
    loadJson("land.json"), loadJson("lakes.json"), loadJson("ports.json"),
  ]).then(([landRings, lakeRings, portList]) => {
    land = buildShape(landRings);
    lakes = buildShape(lakeRings);
    ports = portList.map((p) => {
      const [wx, wy] = project(p.longitude, p.latitude);
      return Object.assign(p, { wx, wy });
    });
    renderLegend();
    router = SeaRoute.build(landRings, lakeRings);
    const byWpi = new Map(ports.map((p) => [p.wpi_number, p]));
    hubs = HUBS.map((h) => ({ ...h, port: byWpi.get(h.wpi) })).filter((h) => h.port);
    renderTrip();
    statusEl.remove();
    requestDraw();
  }).catch((err) => {
    console.error(err);
    statusEl.dataset.error = "";
    statusEl.textContent = location.protocol === "file:"
      ? "The map loads its data with fetch, which browsers block for files opened straight from disk. Open it through a local server (for example VS Code's Live Server) or the live site."
      : "The map data didn't load. Try refreshing the page.";
  });
})();
