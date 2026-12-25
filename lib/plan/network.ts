import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { getCity } from "@/lib/cities";
import { inRing, type LonLat } from "@/lib/geo";

export interface Pattern {
  route: string; dir: number; headsign: string;
  stops: number[]; t: number[]; at: number[]; shape: number[]; trips: number; headway: number;
}
export interface TransitNet {
  routes: { id: string; short: string; long: string; type: number; color: string }[];
  stops: [string, string, number, number][];
  patterns: Pattern[];
  parents: Record<string, string>;
  routeById: Map<string, TransitNet["routes"][number]>;
  stopIdx: Map<string, number>;
  /** stop index -> [pattern index, position] */
  boardings: [number, number][][];
  grid: Map<string, number[]>;
}
export interface StreetNet {
  nodes: number[]; names: string[];
  edges: [number, number, number, number, number, number[]][];
  addr: (0 | [number, number])[];
  out: number[][];
  grid: Map<string, number[]>;
}
export type GazRow = [name: string, kind: string, lon: number, lat: number];

const CELL = 0.004;
export const cellKey = (lon: number, lat: number) => `${Math.floor(lon / CELL)}|${Math.floor(lat / CELL)}`;
export function nearCells(p: LonLat, radiusM: number): string[] {
  const n = Math.ceil(radiusM / 300);
  const x = Math.floor(p[0] / CELL), y = Math.floor(p[1] / CELL);
  const keys: string[] = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) keys.push(`${x + i}|${y + j}`);
  return keys;
}

const cache = new Map<string, unknown>();
function load<T>(cityId: string, file: string, prepare: (raw: never) => T): T {
  const key = `${cityId}/${file}`;
  if (!cache.has(key)) {
    const buf = readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(), getCity(cityId).networkDir, file));
    cache.set(key, prepare(JSON.parse(gunzipSync(buf).toString()) as never));
  }
  return cache.get(key) as T;
}

export const transitNet = (cityId: string) =>
  load<TransitNet>(cityId, "transit.json.gz", (raw: TransitNet) => {
    const boardings: [number, number][][] = raw.stops.map(() => []);
    raw.patterns.forEach((p, pi) => p.stops.forEach((s, k) => boardings[s].push([pi, k])));
    const grid = new Map<string, number[]>();
    raw.stops.forEach((s, i) => {
      const k = cellKey(s[2], s[3]);
      grid.set(k, [...(grid.get(k) ?? []), i]);
    });
    return { ...raw, boardings, grid, routeById: new Map(raw.routes.map((r) => [r.id, r])), stopIdx: new Map(raw.stops.map((s, i) => [s[0], i])) };
  });

export const streetNet = (cityId: string) =>
  load<StreetNet>(cityId, "streets.json.gz", (raw: StreetNet) => {
    const out: number[][] = Array.from({ length: raw.nodes.length / 2 }, () => []);
    raw.edges.forEach((e, i) => { out[e[0]].push(i); if (e[1] !== e[0]) out[e[1]].push(i); });
    const grid = new Map<string, number[]>();
    for (let i = 0; i < out.length; i++) {
      const k = cellKey(raw.nodes[i * 2], raw.nodes[i * 2 + 1]);
      grid.set(k, [...(grid.get(k) ?? []), i]);
    }
    return { ...raw, out, grid };
  });

export const gazetteer = (cityId: string) => load<GazRow[]>(cityId, "gazetteer.json.gz", (raw: GazRow[]) => raw);

export type Hood = [name: string, rings: LonLat[][]];
export const neighbourhoods = (cityId: string) => load<Hood[]>(cityId, "neighbourhoods.json.gz", (raw: Hood[]) => raw);
export const hoodByName = (cityId: string, name: string) => neighbourhoods(cityId).find((h) => h[0].toLowerCase() === name.toLowerCase());
export const hoodAt = (cityId: string, p: LonLat) => neighbourhoods(cityId).find((h) => h[1].some((r) => inRing(p, r)))?.[0] ?? null;
export function hoodCentre([, rings]: Hood): LonLat {
  const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** Station id for any stop or platform id. */
export const stationOf = (net: TransitNet, stopId: string) => net.parents[stopId] ?? stopId;
