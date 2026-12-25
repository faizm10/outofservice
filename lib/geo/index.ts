/** Small, dependency-free geometry helpers. Coordinates are always [lon, lat]. */
export type LonLat = [number, number];

const R = 6371008.8;
const rad = Math.PI / 180;

export function distM(a: LonLat, b: LonLat): number {
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Project to local metres around a reference latitude. Accurate enough at city scale. */
export function toXY(p: LonLat, refLat: number): [number, number] {
  return [p[0] * rad * R * Math.cos(refLat * rad), p[1] * rad * R];
}

export function pointToLineM(p: LonLat, line: LonLat[]): number {
  if (line.length === 1) return distM(p, line[0]);
  const [px, py] = toXY(p, p[1]);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = toXY(line[i - 1], p[1]);
    const [bx, by] = toXY(line[i], p[1]);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(px - ax - t * dx, py - ay - t * dy));
  }
  return best;
}

export function lineLengthM(line: LonLat[]): number {
  let d = 0;
  for (let i = 1; i < line.length; i++) d += distM(line[i - 1], line[i]);
  return d;
}

/** Insert points so that no gap exceeds `stepM`. */
export function densify(line: LonLat[], stepM: number): LonLat[] {
  const out: LonLat[] = [];
  for (let i = 0; i < line.length; i++) {
    if (i > 0) {
      const n = Math.floor(distM(line[i - 1], line[i]) / stepM);
      for (let k = 1; k <= n; k++) {
        const t = k / (n + 1);
        out.push([
          line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t,
          line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t,
        ]);
      }
    }
    out.push(line[i]);
  }
  return out;
}

/** Metres of `line` that lie within `tolM` of `other`. Tells "runs along" apart from "crosses". */
export function overlapM(line: LonLat[], other: LonLat[], tolM: number): number {
  const dense = densify(line, 10);
  let total = 0;
  for (let i = 1; i < dense.length; i++) {
    const mid: LonLat = [(dense[i - 1][0] + dense[i][0]) / 2, (dense[i - 1][1] + dense[i][1]) / 2];
    if (pointToLineM(mid, other) <= tolM) total += distM(dense[i - 1], dense[i]);
  }
  return total;
}

/** Ray casting. The ring may be open or closed. */
export function inRing(p: LonLat, ring: LonLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Douglas-Peucker. Returns kept indexes. */
export function simplifyIdx(line: LonLat[], tolM: number, keep = new Set<number>()): number[] {
  const mark = new Uint8Array(line.length);
  mark[0] = mark[line.length - 1] = 1;
  keep.forEach((k) => (mark[k] = 1));
  const fixed = [...mark.keys()].filter((i) => mark[i]);
  const stack: [number, number][] = [];
  for (let i = 1; i < fixed.length; i++) stack.push([fixed[i - 1], fixed[i]]);
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = pointToLineM(line[i], [line[a], line[b]]);
      if (d > worst) [worst, at] = [d, i];
    }
    if (at > 0 && worst > tolM) {
      mark[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return [...mark.keys()].filter((i) => mark[i]);
}
