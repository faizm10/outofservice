import { distM, type LonLat } from "@/lib/geo";
import type { Itinerary, Leg } from "@/lib/types";
import { Heap } from "./heap";
import { nearCells, transitNet, type TransitNet } from "./network";

/** Walking metres per second, with a detour factor for the street grid. */
const WALK = 1.3 / 1.25;
const MAX_ACCESS_M = 1200;
const MAX_TRANSFER_M = 220;
const TRANSFER_PENALTY = 240;

export interface Avoid {
  routes?: string[];
  /** Block riding between these stations on the given route. */
  segment?: { route: string; stops: string[]; dir?: number };
}

function stopsNear(net: TransitNet, p: LonLat, r: number): [number, number][] {
  const found: [number, number][] = [];
  for (const k of nearCells(p, r))
    for (const s of net.grid.get(k) ?? []) {
      const d = distM(p, [net.stops[s][2], net.stops[s][3]]);
      if (d <= r) found.push([s, d]);
    }
  return found;
}

/** Fastest typical weekday-peak trip: scheduled run times plus half-headway waits. */
export function planTransit(cityId: string, from: LonLat, to: LonLat, avoid: Avoid = {}): Itinerary | null {
  const net = transitNet(cityId);
  const S = net.stops.length;
  const offsets: number[] = [];
  let total = S;
  for (const p of net.patterns) { offsets.push(total); total += p.stops.length; }

  const banned = new Set(avoid.routes ?? []);
  const seg = avoid.segment;
  const segStops = new Set(seg?.stops ?? []);
  const cost = new Float64Array(total + 1).fill(Infinity);
  const prev = new Int32Array(total + 1).fill(-1);
  const DEST = total;
  const egress = new Map(stopsNear(net, to, MAX_ACCESS_M));
  const heap = new Heap();
  const relax = (node: number, c: number, via: number) => {
    if (c < cost[node]) { cost[node] = c; prev[node] = via; heap.push(c, node); }
  };
  for (const [s, d] of stopsNear(net, from, MAX_ACCESS_M)) relax(s, d / WALK, -2);

  while (heap.size) {
    const [c, n] = heap.pop();
    if (c > cost[n]) continue;
    if (n === DEST) break;
    if (n < S) {
      const here: LonLat = [net.stops[n][2], net.stops[n][3]];
      const out = egress.get(n);
      if (out !== undefined) relax(DEST, c + out / WALK, n);
      const first = prev[n] === -2;
      for (const [pi, k] of net.boardings[n]) {
        const p = net.patterns[pi];
        if (k === p.stops.length - 1 || banned.has(p.route)) continue;
        relax(offsets[pi] + k, c + Math.min(p.headway * 30, 900) + (first ? 0 : TRANSFER_PENALTY), n);
      }
      // One walking transfer at a time: do not chain walks.
      if (!first && prev[n] >= S)
        for (const [m, d] of stopsNear(net, here, MAX_TRANSFER_M)) if (m !== n) relax(m, c + d / WALK, n);
    } else {
      // binary search for the pattern this onboard node belongs to
      let lo = 0, hi = offsets.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (offsets[mid] <= n) lo = mid; else hi = mid - 1; }
      const p = net.patterns[lo];
      const k = n - offsets[lo];
      relax(p.stops[k], c, n);
      if (k + 1 < p.stops.length) {
        const blocked = seg && seg.route === p.route && (seg.dir === undefined || seg.dir === p.dir) &&
          segStops.has(net.stops[p.stops[k]][0]) && segStops.has(net.stops[p.stops[k + 1]][0]);
        if (!blocked) relax(n + 1, c + Math.max(20, p.t[k + 1] - p.t[k]), n);
      }
    }
  }
  if (cost[DEST] === Infinity) return null;

  const pathNodes: number[] = [];
  for (let n = prev[DEST]; n >= 0; n = prev[n]) pathNodes.push(n);
  pathNodes.reverse();

  const at = (s: number): LonLat => [net.stops[s][2], net.stops[s][3]];
  const legs: Leg[] = [];
  const walk = (a: LonLat, b: LonLat) => {
    const m = distM(a, b);
    if (m > 40) legs.push({ kind: "walk", minutes: Math.max(1, Math.round(m / WALK / 60)), geometry: [a, b] });
  };
  walk(from, at(pathNodes[0]));
  for (let i = 0; i < pathNodes.length; ) {
    if (pathNodes[i] < S) {
      if (i > 0 && pathNodes[i - 1] < S) walk(at(pathNodes[i - 1]), at(pathNodes[i]));
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < pathNodes.length && pathNodes[j + 1] >= S) j++;
    const pi = offsets.findLastIndex((o) => o <= pathNodes[i]);
    const p = net.patterns[pi];
    const a = pathNodes[i] - offsets[pi], b = pathNodes[j] - offsets[pi];
    const r = net.routeById.get(p.route)!;
    const geometry: LonLat[] = [];
    for (let v = p.at[a]; v <= p.at[b]; v++) geometry.push([p.shape[v * 2], p.shape[v * 2 + 1]]);
    legs.push({
      kind: "transit",
      minutes: Math.max(1, Math.round((p.t[b] - p.t[a] + Math.min(p.headway * 30, 900)) / 60)),
      geometry: geometry.length > 1 ? geometry : [at(p.stops[a]), at(p.stops[b])],
      route: r.id, routeName: r.type === 1 || r.id.length === 1 ? `Line ${r.short}` : `${r.short} ${r.long}`, routeType: r.type,
      color: r.color, dir: p.dir, headsign: p.headsign,
      stops: p.stops.slice(a, b + 1).map((s) => ({ id: net.stops[s][0], name: net.stops[s][1], at: at(s) })),
    });
    i = j + 1;
  }
  walk(at(pathNodes.findLast((n) => n < S)!), to);

  const rides = legs.filter((l) => l.kind === "transit");
  if (!rides.length) return null;
  return {
    mode: "transit",
    minutes: legs.reduce((s, l) => s + l.minutes, 0),
    label: rides.map((l) => (l.routeName!.startsWith("Line") ? l.routeName : l.route)).join(" → "),
    legs,
  };
}

/** Distinct options, best first. */
export function transitOptions(cityId: string, from: LonLat, to: LonLat, n = 3): Itinerary[] {
  const best = planTransit(cityId, from, to);
  if (!best) return [];
  const out = [best];
  const rides = best.legs.filter((l) => l.kind === "transit").sort((a, b) => b.minutes - a.minutes);
  const banSets = [...rides.map((r) => [r.route!]), rides.slice(0, 2).map((r) => r.route!)];
  for (const routes of banSets) {
    const alt = planTransit(cityId, from, to, { routes });
    if (alt && alt.minutes <= best.minutes * 1.6 + 5 && !out.some((o) => o.label === alt.label)) out.push(alt);
  }
  return out.sort((a, b) => a.minutes - b.minutes).slice(0, n);
}
