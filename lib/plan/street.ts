import { distM, overlapM, type LonLat } from "@/lib/geo";
import type { Itinerary } from "@/lib/types";
import { Heap } from "./heap";
import { nearCells, streetNet, type StreetNet } from "./network";

/** km/h by street class (expressway, ramp, major, minor, collector, local). No live traffic. */
const SPEED = { drive: [75, 38, 34, 31, 26, 20], bike: [0, 0, 15, 16, 16, 15] } as const;
const JUNCTION_S = { drive: 7, bike: 6 } as const;

function nearestNode(net: StreetNet, p: LonLat, mode: "drive" | "bike"): number {
  for (const r of [300, 900, 2500]) {
    let best = -1, bd = Infinity;
    for (const k of nearCells(p, r))
      for (const n of net.grid.get(k) ?? []) {
        if (!net.out[n].some((e) => net.edges[e][2] >= 2 && SPEED[mode][net.edges[e][2]] > 0)) continue;
        const d = distM(p, [net.nodes[n * 2], net.nodes[n * 2 + 1]]);
        if (d < bd) { bd = d; best = n; }
      }
    if (best >= 0) return best;
  }
  return -1;
}

export function edgeLine(net: StreetNet, ei: number, forward = true): LonLat[] {
  const [a, b, , , , mid] = net.edges[ei];
  const pts: LonLat[] = [[net.nodes[a * 2], net.nodes[a * 2 + 1]]];
  for (let i = 0; i < mid.length; i += 2) pts.push([mid[i], mid[i + 1]]);
  pts.push([net.nodes[b * 2], net.nodes[b * 2 + 1]]);
  return forward ? pts : pts.reverse();
}

const lengths = new WeakMap<StreetNet, Float32Array>();
function edgeLengths(net: StreetNet) {
  let l = lengths.get(net);
  if (!l) {
    l = new Float32Array(net.edges.length);
    for (let i = 0; i < l.length; i++) {
      const line = edgeLine(net, i);
      for (let k = 1; k < line.length; k++) l[i] += distM(line[k - 1], line[k]);
    }
    lengths.set(net, l);
  }
  return l;
}

export function planStreet(cityId: string, from: LonLat, to: LonLat, mode: "drive" | "bike", avoid: LonLat[][] = []): Itinerary | null {
  const net = streetNet(cityId);
  const len = edgeLengths(net);
  const start = nearestNode(net, from, mode), goal = nearestNode(net, to, mode);
  if (start < 0 || goal < 0 || start === goal) return null;

  const blocked = new Set<number>();
  for (const line of avoid)
    for (const p of line)
      for (const k of nearCells(p, 250))
        for (const n of net.grid.get(k) ?? [])
          for (const e of net.out[n])
            if (!blocked.has(e) && overlapM(edgeLine(net, e), line, 18) > Math.min(25, len[e] * 0.6)) blocked.add(e);

  const N = net.nodes.length / 2;
  const cost = new Float64Array(N).fill(Infinity);
  const prevEdge = new Int32Array(N).fill(-1);
  const goalAt: LonLat = [net.nodes[goal * 2], net.nodes[goal * 2 + 1]];
  const vmax = Math.max(...SPEED[mode]) / 3.6;
  const h = (n: number) => distM([net.nodes[n * 2], net.nodes[n * 2 + 1]], goalAt) / vmax;
  const heap = new Heap();
  const done = new Uint8Array(N);
  cost[start] = 0;
  heap.push(h(start), start);
  while (heap.size) {
    const [, n] = heap.pop();
    if (done[n]) continue;
    done[n] = 1;
    if (n === goal) break;
    for (const ei of net.out[n]) {
      if (blocked.has(ei)) continue;
      const [a, b, cls, oneway] = net.edges[ei];
      const v = SPEED[mode][cls];
      if (!v || (oneway === 1 && n !== a) || (oneway === -1 && n !== b)) continue;
      const m = n === a ? b : a;
      const turn = prevEdge[n] >= 0 && net.edges[prevEdge[n]][4] !== net.edges[ei][4] ? 12 : 0;
      const c = cost[n] + len[ei] / (v / 3.6) + (cls < 2 ? 0 : JUNCTION_S[mode]) + turn;
      if (c < cost[m]) { cost[m] = c; prevEdge[m] = ei; heap.push(c + h(m), m); }
    }
  }
  if (cost[goal] === Infinity) return null;

  const parts: LonLat[][] = [];
  const byStreet = new Map<string, number>();
  for (let n = goal; n !== start; ) {
    const ei = prevEdge[n];
    const fwd = net.edges[ei][1] === n;
    parts.push(edgeLine(net, ei, fwd));
    const name = net.names[net.edges[ei][4]];
    byStreet.set(name, (byStreet.get(name) ?? 0) + len[ei]);
    n = fwd ? net.edges[ei][0] : net.edges[ei][1];
  }
  parts.reverse();
  const geometry = parts.flatMap((p, i) => (i ? p.slice(1) : p));
  const streets = [...byStreet].sort((a, b) => b[1] - a[1]).slice(0, 4).map((s) => s[0]);
  const minutes = Math.max(1, Math.round(cost[goal] / 60));
  return { mode, minutes, label: `via ${streets.slice(0, 2).join(" and ")}`, legs: [{ kind: "street", minutes, geometry, streets }] };
}
