// Builds the map's data files from the raw sources kept in /assets:
//   assets/ports.csv            NGA World Port Index (Pub. 150)      -> ports.json
//   assets/ne_50m_land.geojson  Natural Earth 1:50m land (public domain)  -> land.json
//   assets/ne_50m_lakes.geojson Natural Earth 1:50m lakes (public domain) -> lakes.json
// Run from the repo root or the project folder:  node projects/port-map/tools/build-data.js
const fs = require("fs");
const path = require("path");

const PROJECT = path.join(__dirname, "..");
const ASSETS = path.join(PROJECT, "..", "..", "assets");

/* ---------------- Ports ----------------
   Keeps every port but only the columns the estimator needs.
     numbers -> numbers (blank -> null)
     Yes/No  -> true/false (Unknown or blank -> null)
     unlocode -> spaces removed ("NL RTM" -> "NLRTM")
     text    -> trimmed string (blank -> null) */
const PORT_COLUMNS = {
  wpi_number: "number",
  port_name: "text",
  country: "text",
  unlocode: "code",
  latitude: "number",
  longitude: "number",
  world_water_body: "text",
  harbor_size: "text",
  channel_depth_m: "number",
  cargo_pier_depth_m: "number",
  oil_terminal_depth_m: "number",
  maximum_vessel_draft_m: "number",
  maximum_vessel_length_m: "number",
  facilities_container: "flag",
  facilities_liquid_bulk: "flag",
  facilities_solid_bulk: "flag",
  supplies_fuel_oil: "flag",
};

// Minimal RFC 4180 CSV parser (quoted fields, doubled quotes, CRLF).
function parseCsv(s) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  return rows;
}

function convert(value, type, column) {
  const v = value.trim();
  if (type === "number") {
    if (v === "") return null;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`${column}: not a number: "${v}"`);
    return n;
  }
  if (type === "flag") {
    if (v === "Yes") return true;
    if (v === "No") return false;
    if (v === "" || v === "Unknown") return null;
    throw new Error(`${column}: unexpected flag value "${v}"`);
  }
  if (type === "code") return v === "" ? null : v.replace(/\s+/g, "");
  return v === "" ? null : v;
}

function buildPorts() {
  const src = path.join(ASSETS, "ports.csv");
  const [header, ...rows] = parseCsv(fs.readFileSync(src, "utf8").replace(/^\uFEFF/, ""));
  const index = {};
  for (const name of Object.keys(PORT_COLUMNS)) {
    index[name] = header.indexOf(name);
    if (index[name] < 0) throw new Error(`Column missing from ports.csv: ${name}`);
  }
  const good = rows.filter((r) => r.length === header.length);
  if (good.length !== rows.length) console.warn(`ports: skipped ${rows.length - good.length} malformed rows`);
  const ports = good.map((r) => {
    const port = {};
    for (const [name, type] of Object.entries(PORT_COLUMNS)) port[name] = convert(r[index[name]], type, name);
    return port;
  });
  // One port per line: small diffs when the data changes, still easy to read.
  write("ports.json", "[\n" + ports.map((p) => JSON.stringify(p)).join(",\n") + "\n]\n", `${ports.length} ports`);
}

/* ---------------- Land and lakes ----------------
   Output: an array of rings, each a flat [lon, lat, lon, lat, ...] list rounded to 0.01°
   (about 1 km), with repeated points dropped. Holes are kept as rings too; the page fills
   with the even-odd rule, so an island in a lake (or a lake in an island) comes out right. */
function buildRings(sourceName, outName) {
  const src = path.join(ASSETS, sourceName);
  const geo = JSON.parse(fs.readFileSync(src, "utf8"));
  const rings = [];
  let pointsIn = 0;
  for (const feature of geo.features) {
    const g = feature.geometry;
    const polygons = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for (const polygon of polygons) {
      for (const ring of polygon) {
        pointsIn += ring.length;
        const flat = [];
        let px, py;
        for (const [lon, lat] of ring) {
          const x = Math.round(lon * 100) / 100;
          const y = Math.round(lat * 100) / 100;
          if (x === px && y === py) continue;
          flat.push(x, y);
          px = x; py = y;
        }
        if (flat.length >= 6) rings.push(flat); // three points or more
      }
    }
  }
  const points = rings.reduce((n, r) => n + r.length / 2, 0);
  write(outName, "[\n" + rings.map((r) => JSON.stringify(r)).join(",\n") + "\n]\n", `${rings.length} rings, ${points} of ${pointsIn} points`);
}

function write(name, text, what) {
  const out = path.join(PROJECT, name);
  fs.writeFileSync(out, text);
  console.log(`${name}: ${what} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
}

buildPorts();
buildRings("ne_50m_land.geojson", "land.json");
buildRings("ne_50m_lakes.geojson", "lakes.json");
