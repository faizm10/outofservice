import type { Category, CityEvent, Commute, Decision } from "@/lib/types";
import type { LonLat } from "@/lib/geo";
import { commute, event, stationId } from "../tests/helpers";

const line1 = commute("Sheppard West", "King Station");
const streetcar = commute("Dufferin and King St W", "King Station");
const drive = commute("Dufferin and St Clair", "Union Station", "drive");
const bike = commute("Bathurst and King", "Yonge and Eglinton", "bike");
const st = (l: string, ...n: string[]) => n.map((x) => stationId(l, x));
/** A stretch lying on the commute's own path. */
const onPath = (c: Commute, a = 0.45, b = 0.55): LonLat[] => { const g = c.outbound.legs[0].geometry; return g.slice(Math.floor(g.length * a), Math.ceil(g.length * b) + 1); };
const crossing = (c: Commute): LonLat[] => { const g = c.outbound.legs[0].geometry; const p = g[Math.floor(g.length / 2)], q = g[Math.floor(g.length / 2) + 1]; const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy); return [[p[0] - (dy / l) * 0.002, p[1] + (dx / l) * 0.002], [p[0] + (dy / l) * 0.002, p[1] - (dx / l) * 0.002]]; };
const road = (coords: LonLat[], o: Partial<CityEvent>) => event({ source: "toronto-roads", category: "road", kind: "Road closed", severity: 3, title: "Test St closed", tags: ["closed"], geometry: { type: "LineString", coordinates: coords }, ...o });
const weekdays = [1, 2, 3, 4, 5];

/** `expected: null` means the event must not even be considered relevant. */
export const MATCHING: { name: string; commute: Commute; event: CityEvent; expected: Decision | null; action?: RegExp; prefs?: { stepFree: boolean } }[] = [
  { name: "subway shutdown on the ridden stretch", commute: line1, event: event({ severity: 4, transit: { routes: ["1"], stops: st("1", "Dupont", "St George") } }), expected: "notify", action: /instead|Allow extra time/ },
  { name: "subway shutdown beyond where they board", commute: line1, event: event({ severity: 4, transit: { routes: ["1"], stops: st("1", "Finch West", "York University") } }), expected: null },
  { name: "shutdown on the other branch of the same line", commute: line1, event: event({ severity: 4, transit: { routes: ["1"], stops: st("1", "Eglinton", "Davisville") } }), expected: null },
  { name: "shutdown that starts where they get off", commute: line1, event: event({ severity: 4, transit: { routes: ["1"], stops: st("1", "King", "Queen") } }), expected: null },
  { name: "delay on a different line", commute: line1, event: event({ severity: 4, transit: { routes: ["2"], stops: [] } }), expected: null },
  { name: "26-second slow zone on their stretch", commute: line1, event: event({ kind: "Slow zone", severity: 1, transit: { routes: ["1"], stops: st("1", "St Clair West", "Dupont"), delaySec: 26 } }), expected: "suppress" },
  { name: "escalator out, no step-free need", commute: line1, event: event({ kind: "Accessibility", severity: 1, transit: { routes: ["1"], stops: st("1", "King"), accessibilityOnly: true } }), expected: null },
  { name: "elevator out at their station, step-free need", commute: line1, prefs: { stepFree: true }, event: event({ kind: "Accessibility", severity: 1, transit: { routes: [], stops: st("1", "King"), accessibilityOnly: true } }), expected: "digest" },
  { name: "streetcar route change", commute: streetcar, event: event({ kind: "Detour", severity: 2, transit: { routes: ["504"], stops: [] } }), expected: "notify", action: /instead/ },
  { name: "streetcar route change that ended yesterday", commute: streetcar, event: event({ severity: 2, endsAt: "2027-01-11T12:00:00Z", transit: { routes: ["504"], stops: [] } }), expected: null },
  { name: "service change starting in three weeks", commute: streetcar, event: event({ severity: 2, startsAt: "2027-02-02T05:00:00Z", transit: { routes: ["504"], stops: [] } }), expected: "suppress" },
  { name: "weekend-only closure", commute: streetcar, event: event({ severity: 3, startsAt: "2027-01-16T06:00:00Z", endsAt: "2027-01-18T04:00:00Z", transit: { routes: ["504"], stops: [] } }), expected: "suppress" },
  { name: "full closure on the driving route", commute: drive, event: road(onPath(drive), {}), expected: "notify", action: /longer|same time/ },
  { name: "closure on a cross street", commute: drive, event: road(crossing(drive), {}), expected: null },
  { name: "closure on the path, midday work only", commute: drive, event: road(onPath(drive), { schedule: [{ days: weekdays, start: "10:00", end: "15:00" }] }), expected: "suppress" },
  { name: "low-impact lane work on the path", commute: drive, event: road(onPath(drive), { kind: "Lane restrictions", severity: 0, tags: ["lanes"] }), expected: "suppress" },
  { name: "arterial lane work on the path at rush hour", commute: drive, event: road(onPath(drive), { kind: "Lane restrictions", severity: 2, tags: ["lanes"], schedule: [{ days: weekdays, start: "07:00", end: "19:00" }] }), expected: "notify" },
  { name: "road closure somewhere else", commute: drive, event: road([[-79.2, 43.78], [-79.201, 43.782]], {}), expected: null },
  { name: "road closure while they are underground", commute: line1, event: road(onPath(line1, 0.4, 0.6), {}), expected: null },
  { name: "snowfall warning, transit", commute: line1, event: event({ source: "eccc-alerts", category: "weather", kind: "Weather alert", severity: 3, title: "Snowfall warning for City of Toronto" }), expected: "notify" },
  { name: "weather statement, transit", commute: line1, event: event({ source: "eccc-alerts", category: "weather", kind: "Weather alert", severity: 1, title: "Special weather statement for City of Toronto" }), expected: "digest" },
  { name: "wind advisory, cyclist", commute: bike, event: event({ source: "eccc-alerts", category: "weather", kind: "Weather alert", severity: 2, title: "Wind advisory for City of Toronto" }), expected: "notify", action: /bike/ },
  { name: "development near the path is not a commute matter", commute: line1, event: event({ source: "toronto-development", category: "development", severity: 1, geometry: { type: "Point", coordinates: [-79.38, 43.65] } }), expected: null },
];

export const GOALS: { text: string; hasCommute?: boolean; scope: string | null; need?: string; categories?: Category[]; label?: RegExp; routes?: string[]; keyword?: string; minSeverity?: number; radiusM?: number }[] = [
  { text: "monitor anything that could affect my commute downtown", hasCommute: true, scope: "commute", categories: ["transit", "road", "weather"] },
  { text: "monitor anything that could affect my commute downtown", scope: null, need: "commute" },
  { text: "Tell me if my way to work is going to be slow", hasCommute: true, scope: "commute" },
  { text: "tell me about new condos near King and Bathurst", scope: "place", categories: ["development"], label: /Bathurst St & King/ },
  { text: "Any development applications around Yonge and Eglinton", scope: "place", categories: ["development"], label: /Yonge/ },
  { text: "is the 504 running", scope: "routes", routes: ["504"] },
  { text: "let me know about delays on Line 1 and Line 2", scope: "routes", routes: ["1", "2"] },
  { text: "watch the 29 bus and the 512", scope: "routes", routes: ["29", "512"] },
  { text: "alert me about 501, 504 and 510", scope: "routes", routes: ["501", "504", "510"] },
  { text: "only major road closures around 100 Queen St W", scope: "place", categories: ["road"], label: /100 Queen St W/, minSeverity: 2 },
  { text: "road work within 500 m of Dufferin Station", scope: "place", categories: ["road"], label: /Dufferin/, radiusM: 500 },
  { text: "free music events near Trinity Bellwoods", scope: "place", categories: ["event"], label: /Trinity/, keyword: "music" },
  { text: "jazz concerts in the city", scope: "city", categories: ["event"], keyword: "jazz" },
  { text: "storm warnings", scope: "city", categories: ["weather"] },
  { text: "everything happening near Dundas West Station", scope: "place", label: /Dundas West/ },
  { text: "watch things near Narnia", scope: null, need: "place" },
  { text: "the 9999 bus", scope: null },
];

export const GROUNDING: { name: string; text: { headline: string; body: string }; ok: boolean }[] = [
  { name: "faithful rewrite", text: { headline: "Your 504 is on detour", body: "The 503 takes about 6 minutes longer." }, ok: true },
  { name: "no numbers at all", text: { headline: "Your streetcar is on detour", body: "Check the stop before you leave." }, ok: true },
  { name: "invented delay", text: { headline: "504 delays of 25 minutes", body: "" }, ok: false },
  { name: "invented route", text: { headline: "504 detour", body: "Try the 511." }, ok: false },
  { name: "injected link", text: { headline: "504 detour", body: "Details at https://example.com" }, ok: false },
  { name: "runaway length", text: { headline: "504 detour", body: "x ".repeat(300) }, ok: false },
];
