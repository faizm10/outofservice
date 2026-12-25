import type { CityEvent, Commute, WatchSpec } from "@/lib/types";
import { planOptions } from "@/lib/plan";
import { searchPlaces } from "@/lib/plan/search";

export const place = (q: string) => { const p = searchPlaces("toronto", q, 1)[0]; if (!p) throw new Error(`no place ${q}`); return { label: p.label, at: p.at }; };
export function commute(from: string, to: string, mode: Commute["mode"] = "transit", departAt = "08:15", returnAt = "17:30"): Commute {
  const a = place(from), b = place(to);
  return { id: "c1", from: { ...a, label: "Home" }, to: { ...b, label: "Work" }, mode, days: [1, 2, 3, 4, 5], departAt, returnAt, outbound: planOptions("toronto", a.at, b.at, mode)[0], inbound: planOptions("toronto", b.at, a.at, mode)[0] };
}
export const event = (o: Partial<CityEvent>): CityEvent => ({
  id: "toronto:test:1", cityId: "toronto", source: "ttc", category: "transit", kind: "Delays", severity: 3, title: "Test", summary: "", startsAt: null, endsAt: null, schedule: null, geometry: null, transit: null, tags: [], url: null, ...o,
});
export const commuteWatch: WatchSpec = { title: "Commute", scope: { type: "commute", commuteId: "c1" }, categories: ["transit", "road", "weather"], keywords: [], minSeverity: 0 };
/** Tuesday 2027-01-12, 07:00 in Toronto. */
export const TUE_7AM = new Date("2027-01-12T12:00:00Z");
/** Station id by name, on a subway line. */
export { stationId } from "./stations";
