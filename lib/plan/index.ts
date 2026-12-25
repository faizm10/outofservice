import type { LonLat } from "@/lib/geo";
import type { Itinerary, Mode } from "@/lib/types";
import { planStreet } from "./street";
import { transitOptions } from "./transit";

export function planOptions(cityId: string, from: LonLat, to: LonLat, mode: Mode): Itinerary[] {
  if (mode === "transit") return transitOptions(cityId, from, to);
  const it = planStreet(cityId, from, to, mode);
  if (!it) return [];
  // One alternative that avoids the street carrying most of the first option.
  const g = it.legs[0].geometry;
  const mid = g.slice(Math.floor(g.length * 0.35), Math.ceil(g.length * 0.65));
  const alt = planStreet(cityId, from, to, mode, [mid]);
  return alt && alt.label !== it.label && alt.minutes <= it.minutes * 1.5 + 4 ? [it, alt] : [it];
}
export { planTransit } from "./transit";
export { planStreet } from "./street";
