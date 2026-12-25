import { lineLengthM, distM, type LonLat } from "@/lib/geo";
import { gazetteer, streetNet } from "./network";
import { edgeLine } from "./street";
import type { Place } from "@/lib/types";

const ALIAS: [RegExp, string][] = [
  [/\bstreet\b/g, "st"], [/\bavenue\b/g, "ave"], [/\broad\b/g, "rd"], [/\bdrive\b/g, "dr"], [/\bboulevard\b/g, "blvd"],
  [/\bwest\b/g, "w"], [/\beast\b/g, "e"], [/\bnorth\b/g, "n"], [/\bsouth\b/g, "s"], [/\band\b|\bat\b|[@+/,]/g, "&"],
  [/\bdowntown\b/g, "king station"], [/\buniversity of toronto\b|\bu of t\b|\buoft\b/g, "st george station"],
  [/['’.]/g, ""],
];
const norm = (s: string) => ALIAS.reduce((t, [re, to]) => t.replace(re, to), s.toLowerCase()).replace(/[^a-z0-9& ]/g, " ").replace(/\s+/g, " ").trim();
const KIND_BONUS: Record<string, number> = { station: 3, neighbourhood: 2, major: 1.5, intersection: 0 };

const index = new Map<string, { name: string; kind: string; n: string; words: string[]; at: [number, number] }[]>();
function rows(cityId: string) {
  if (!index.has(cityId))
    index.set(cityId, gazetteer(cityId).map(([name, kind, lon, lat]) => {
      const n = norm(name);
      return { name, kind, n, words: n.split(/[ &]+/), at: [lon, lat] as [number, number] };
    }));
  return index.get(cityId)!;
}

const byStreet = new Map<string, Map<string, number[]>>();

/** "225 King St W Ste 100, Toronto" -> a point interpolated along that block. */
export function geocodeAddress(cityId: string, address: string): Place | null {
  const m = address.trim().match(/^(\d{1,5})[a-z]?\s+([^,]+)/i);
  if (!m) return null;
  const net = streetNet(cityId);
  if (!byStreet.has(cityId)) {
    const idx = new Map<string, number[]>();
    net.edges.forEach((e, i) => {
      if (!net.addr[i]) return;
      const n = norm(net.names[e[4]]);
      idx.set(n, [...(idx.get(n) ?? []), i]);
    });
    byStreet.set(cityId, idx);
  }
  const num = +m[1];
  const words = norm(m[2]).split(" ");
  for (let k = words.length; k >= 1; k--) {
    const edges = byStreet.get(cityId)!.get(words.slice(0, k).join(" "));
    if (!edges) continue;
    let best = -1, gap = Infinity;
    for (const e of edges) {
      const [lo, hi] = net.addr[e] as [number, number];
      const g = num < lo ? lo - num : num > hi ? num - hi : 0;
      if (g < gap) { gap = g; best = e; }
    }
    if (gap > 40) return null;
    const [lo, hi] = net.addr[best] as [number, number];
    const line = edgeLine(net, best);
    let left = lineLengthM(line) * (hi > lo ? Math.min(1, Math.max(0, (num - lo) / (hi - lo))) : 0.5);
    let at: LonLat = line[line.length - 1];
    for (let i = 1; i < line.length; i++) {
      const d = distM(line[i - 1], line[i]);
      if (left <= d && d > 0) {
        const t = left / d;
        at = [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
        break;
      }
      left -= d;
    }
    return { label: `${num} ${net.names[net.edges[best][4]]}`, at: [+at[0].toFixed(5), +at[1].toFixed(5)] };
  }
  return null;
}

/** Stations, intersections and neighbourhoods. Runs in-process, so addresses are never sent anywhere. */
export function searchPlaces(cityId: string, q: string, limit = 7): (Place & { kind: string })[] {
  const address = geocodeAddress(cityId, q);
  if (address) return [{ ...address, kind: "address" }];
  const nq = norm(q);
  const words = nq.split(/[ &]+/).filter(Boolean);
  if (!words.length) return [];
  const scored: [number, ReturnType<typeof rows>[number]][] = [];
  for (const r of rows(cityId)) {
    let s = 0;
    for (const w of words) {
      const hit = r.words.includes(w) ? 3 : r.words.some((x) => x.startsWith(w)) ? 2 : 0;
      if (!hit) { s = -1; break; }
      s += hit;
    }
    if (s < 0) continue;
    if (r.n.startsWith(nq)) s += 2;
    s += (KIND_BONUS[r.kind] ?? 0) - r.words.length * 0.25;
    scored.push([s, r]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].name.length - b[1].name.length).slice(0, limit)
    .map(([, r]) => ({ label: r.name, kind: r.kind, at: r.at }));
}
