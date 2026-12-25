/**
 * Compiles a city's static open data into the compact files the app routes and geocodes with.
 *
 *   npm run build:network            # downloads sources to .cache/, writes data/toronto/*.json.gz
 *
 * Sources: TTC GTFS, Toronto Centreline, Centreline Intersections, Neighbourhoods
 * (Open Government Licence - Toronto).
 */
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { distM, simplifyIdx, type LonLat } from "../lib/geo";

const CKAN = "https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action";
const CACHE = process.env.NETWORK_CACHE ?? path.resolve(".cache/toronto");
const OUT = path.resolve("data/toronto");
mkdirSync(CACHE, { recursive: true });
mkdirSync(OUT, { recursive: true });

const RESOURCES = {
  "gtfs.zip": "c920e221-7a1c-488b-8c5b-6d8cd4e85eaf",
  "tcl.csv": "4dec5884-a5cf-49e7-b562-f835150dc0b1",
  "inter.csv": "eb42b978-02ad-4528-a033-8bebb9360c57",
  "hoods.geojson": "0719053b-28b7-48ea-b863-068823a93aaa",
};

async function download() {
  for (const [file, id] of Object.entries(RESOURCES)) {
    const dest = path.join(CACHE, file);
    if (existsSync(dest)) continue;
    const meta = await (await fetch(`${CKAN}/resource_show?id=${id}`)).json();
    const res = await fetch(meta.result.url);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    console.log("downloaded", file);
  }
}

function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

async function* rows(input: NodeJS.ReadableStream): AsyncGenerator<Record<string, string>> {
  let head: string[] | null = null;
  for await (const raw of createInterface({ input, crlfDelay: Infinity })) {
    if (!raw) continue;
    const cells = splitCsv(raw);
    if (!head) { head = cells.map((c) => c.replace(/^\uFEFF/, "").trim()); continue; }
    const r: Record<string, string> = {};
    for (let i = 0; i < head.length; i++) r[head[i]] = cells[i] ?? "";
    yield r;
  }
}
const gtfs = (name: string) => rows(spawn("unzip", ["-p", path.join(CACHE, "gtfs.zip"), name]).stdout);
const csv = (name: string) => rows(createReadStream(path.join(CACHE, name)));
const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
const secs = (t: string) => { const [h, m, s] = t.split(":").map(Number); return h * 3600 + m * 60 + s; };

function save(name: string, value: unknown) {
  const gz = gzipSync(JSON.stringify(value), { level: 9 });
  writeFileSync(path.join(OUT, name), gz);
  console.log(name, (gz.length / 1024).toFixed(0), "KB");
}

async function transit() {
  const weekday = new Map<string, number>();
  for await (const c of gtfs("calendar.txt")) {
    const n = ["monday", "tuesday", "wednesday", "thursday", "friday"].filter((d) => c[d] === "1").length;
    if (n) weekday.set(c.service_id, n / 5);
  }
  const routes = [];
  for await (const r of gtfs("routes.txt"))
    routes.push({ id: r.route_id, short: r.route_short_name, long: r.route_long_name, type: +r.route_type, color: r.route_color || "DA251D" });

  const parent: Record<string, string> = {};
  const stopInfo = new Map<string, { name: string; at: LonLat }>();
  for await (const s of gtfs("stops.txt")) {
    stopInfo.set(s.stop_id, { name: s.stop_name, at: [r5(+s.stop_lon), r5(+s.stop_lat)] });
    if (s.parent_station) parent[s.stop_id] = s.parent_station;
  }

  // Group weekday trips by shape; one representative trip stands for the pattern.
  type P = { route: string; dir: number; headsign: string; shape: string; rep: string; trips: number };
  const patterns = new Map<string, P>();
  const tripWeight = new Map<string, { p: P; w: number }>();
  for await (const t of gtfs("trips.txt")) {
    const w = weekday.get(t.service_id);
    if (!w) continue;
    const key = `${t.route_id}|${t.direction_id}|${t.shape_id}`;
    let p = patterns.get(key);
    if (!p) patterns.set(key, (p = { route: t.route_id, dir: +t.direction_id, headsign: t.trip_headsign, shape: t.shape_id, rep: t.trip_id, trips: 0 }));
    p.trips += w;
    tripWeight.set(t.trip_id, { p, w });
  }

  const repStops = new Map<string, { seq: number; stop: string; t: number }[]>();
  const reps = new Set([...patterns.values()].map((p) => p.rep));
  const peak = new Map<P, number>(); // weekday departures 07:00-10:00
  const daytime = new Set<P>();
  for await (const st of gtfs("stop_times.txt")) {
    const tw = tripWeight.get(st.trip_id);
    if (!tw) continue;
    if (st.stop_sequence === "1") {
      const t = secs(st.departure_time);
      if (t >= 6 * 3600 && t < 21 * 3600) daytime.add(tw.p);
      if (t >= 7 * 3600 && t < 10 * 3600) peak.set(tw.p, (peak.get(tw.p) ?? 0) + tw.w);
    }
    if (!reps.has(st.trip_id)) continue;
    let list = repStops.get(st.trip_id);
    if (!list) repStops.set(st.trip_id, (list = []));
    list.push({ seq: +st.stop_sequence, stop: st.stop_id, t: secs(st.departure_time) });
  }

  const shapes = new Map<string, [number, LonLat][]>();
  const wanted = new Set([...patterns.values()].map((p) => p.shape));
  for await (const s of gtfs("shapes.txt")) {
    if (!wanted.has(s.shape_id)) continue;
    let l = shapes.get(s.shape_id);
    if (!l) shapes.set(s.shape_id, (l = []));
    l.push([+s.shape_pt_sequence, [+s.shape_pt_lon, +s.shape_pt_lat]]);
  }

  const stops: [string, string, number, number][] = [];
  const stopIdx = new Map<string, number>();
  const idx = (raw: string) => {
    const id = parent[raw] ?? raw;
    let i = stopIdx.get(id);
    if (i === undefined) {
      const s = stopInfo.get(id)!;
      stopIdx.set(id, (i = stops.length));
      stops.push([id, s.name, s.at[0], s.at[1]]);
    }
    return i;
  };

  const out = [];
  for (const p of patterns.values()) {
    if (p.trips < 4 || !daytime.has(p)) continue; // school specials and overnight routes mislead the planner
    const st = (repStops.get(p.rep) ?? []).sort((a, b) => a.seq - b.seq);
    if (st.length < 2) continue;
    const full = (shapes.get(p.shape) ?? []).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    // Snap each stop to a shape vertex, moving forward only so loops stay ordered.
    const at: number[] = [];
    let from = 0;
    for (const s of st) {
      const q = stopInfo.get(s.stop)!.at;
      let best = Infinity, bi = from;
      for (let i = from; i < full.length; i++) {
        const d = distM(q, full[i]);
        if (d < best) { best = d; bi = i; }
        else if (best < 60 && d > best + 400) break;
      }
      at.push(bi); from = bi;
    }
    const kept = full.length ? simplifyIdx(full, 6, new Set(at)) : [];
    const pos = new Map(kept.map((k, i) => [k, i]));
    const peakTrips = peak.get(p) ?? 0;
    out.push({
      route: p.route, dir: p.dir, headsign: p.headsign,
      stops: st.map((s) => idx(s.stop)),
      t: st.map((s) => s.t - st[0].t),
      at: at.map((a) => pos.get(a) ?? 0),
      shape: kept.flatMap((k) => [r5(full[k][0]), r5(full[k][1])]),
      trips: Math.round(p.trips),
      headway: Math.round(peakTrips >= 1 ? 180 / peakTrips : Math.min(60, 1080 / p.trips)),
    });
  }
  const used = new Set(stopIdx.keys());
  const parents = Object.fromEntries(Object.entries(parent).filter(([, v]) => used.has(v)));
  save("transit.json.gz", { routes, stops, patterns: out, parents });
  console.log({ routes: routes.length, stops: stops.length, patterns: out.length });
  const rail = new Set<number>();
  for (const p of out) if (routes.find((r) => r.id === p.route)?.type === 1) p.stops.forEach((s) => rail.add(s));
  return [...rail].map((i) => stops[i]);
}

const CLASS: Record<string, number> = {
  Expressway: 0, "Expressway Ramp": 1, "Major Arterial": 2, "Major Arterial Ramp": 2,
  "Minor Arterial": 3, "Minor Arterial Ramp": 3, Collector: 4, "Collector Ramp": 4, Local: 5, "Other Ramp": 5,
};

async function streets() {
  const nodes: number[] = [];
  const nodeIdx = new Map<string, number>();
  const node = (id: string, p: LonLat) => {
    let i = nodeIdx.get(id);
    if (i === undefined) { nodeIdx.set(id, (i = nodes.length / 2)); nodes.push(r5(p[0]), r5(p[1])); }
    return i;
  };
  const names: string[] = [];
  const nameIdx = new Map<string, number>();
  const edges: (number | number[])[][] = [];
  const connected = new Set<string>();
  const addr: (0 | [number, number])[] = []; // civic number range per edge, for address lookup
  for await (const e of csv("tcl.csv")) {
    const cls = CLASS[e.FEATURE_CODE_DESC];
    if (cls === undefined) continue;
    const g = JSON.parse(e.geometry);
    const line: LonLat[] = g.type === "MultiLineString" ? g.coordinates.flat() : g.coordinates;
    const kept = simplifyIdx(line, 4).map((i) => line[i]);
    const a = node(e.FROM_INTERSECTION_ID, line[0]);
    const b = node(e.TO_INTERSECTION_ID, line[line.length - 1]);
    connected.add(e.FROM_INTERSECTION_ID).add(e.TO_INTERSECTION_ID);
    let n = nameIdx.get(e.LINEAR_NAME_FULL);
    if (n === undefined) { nameIdx.set(e.LINEAR_NAME_FULL, (n = names.length)); names.push(e.LINEAR_NAME_FULL); }
    const oneway = e.ONEWAY_DIR_CODE_DESC === "Follow-Digitization" ? 1 : e.ONEWAY_DIR_CODE_DESC === "Against-Digitization" ? -1 : 0;
    const nums = [e.LO_NUM_L, e.HI_NUM_L, e.LO_NUM_R, e.HI_NUM_R].map(Number).filter((x) => x > 0);
    addr.push(nums.length ? [Math.min(...nums), Math.max(...nums)] : 0);
    edges.push([a, b, cls, oneway, n, kept.slice(1, -1).flatMap((p) => [r5(p[0]), r5(p[1])])]);
  }
  save("streets.json.gz", { nodes, names, edges, addr });
  console.log({ nodes: nodes.length / 2, edges: edges.length });
  return connected;
}

async function main() {
  await download();
  const stations = await transit();
  const connected = await streets();
  // Gazetteer rows: [name, kind, lon, lat]
  const gaz: [string, string, number, number][] = stations.map((s) => [`${s[1]} Station`.replace(/Station Station$/, "Station"), "station", s[2], s[3]]);
  const seen = new Set<string>();
  for await (const r of csv("inter.csv")) {
    if (!connected.has(r.INTERSECTION_ID) || !r.INTERSECTION_DESC.includes(" / ")) continue;
    if (/\b(Ln|Hepc|Trl|Ramp|Crk)\b/.test(r.INTERSECTION_DESC.split(" / ").slice(0, 2).join(" "))) continue;
    if (/Pseudo|Statistical|Cul de Sac/.test(r.CLASSIFICATION_DESC)) continue;
    const name = r.INTERSECTION_DESC.split(" / ").slice(0, 2).join(" & ");
    if (seen.has(name)) continue;
    seen.add(name);
    const g = JSON.parse(r.geometry);
    const p = (g.type === "MultiPoint" ? g.coordinates[0] : g.coordinates) as LonLat;
    gaz.push([name, /Major|Expressway/.test(r.CLASSIFICATION_DESC) ? "major" : "intersection", r5(p[0]), r5(p[1])]);
  }
  const hoods = JSON.parse(readFileSync(path.join(CACHE, "hoods.geojson"), "utf8"));
  for (const f of hoods.features) {
    const ring: LonLat[] = f.geometry.type === "MultiPolygon" ? f.geometry.coordinates[0][0] : f.geometry.coordinates[0];
    const n = ring.length;
    gaz.push([f.properties.AREA_NAME, "neighbourhood", r5(ring.reduce((s, p) => s + p[0], 0) / n), r5(ring.reduce((s, p) => s + p[1], 0) / n)]);
  }
  save("gazetteer.json.gz", gaz);
  console.log({ gazetteer: gaz.length });
}
main().catch((e) => { console.error(e); process.exit(1); });
