import { transitNet } from "@/lib/plan/network";
import type { LonLat } from "@/lib/geo";

/** One line per direction, using the pattern with the most trips. */
export function routeLines(cityId: string, route: string): { headsign: string; line: LonLat[] }[] {
  const best = new Map<number, ReturnType<typeof transitNet>["patterns"][number]>();
  for (const p of transitNet(cityId).patterns) if (p.route === route && p.trips > (best.get(p.dir)?.trips ?? -1)) best.set(p.dir, p);
  return [...best.values()].map((p) => {
    const line: LonLat[] = [];
    for (let i = 0; i < p.shape.length; i += 2) line.push([p.shape[i], p.shape[i + 1]]);
    return { headsign: p.headsign, line };
  });
}
export const RAPID = ["1", "2", "4", "5", "6"];
export const routeName = (cityId: string, id: string) => {
  const r = transitNet(cityId).routeById.get(id);
  const title = (r?.long ?? "").toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  return RAPID.includes(id) ? `Line ${id}` : `${id} ${title}`.trim();
};
