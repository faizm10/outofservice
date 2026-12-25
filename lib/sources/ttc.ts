import gtfsrt from "gtfs-realtime-bindings";
import type { Geometry } from "geojson";
import type { CityConfig } from "@/lib/cities";
import { stationOf, transitNet } from "@/lib/plan/network";
import type { CityEvent, Severity } from "@/lib/types";
import { clean, clip, get } from "./http";
import type { SourceAdapter } from "./types";

const { transit_realtime: rt } = gtfsrt;
type Effect = keyof typeof rt.Alert.Effect;

const SEVERITY: Partial<Record<Effect, Severity>> = {
  NO_SERVICE: 4, SIGNIFICANT_DELAYS: 3, REDUCED_SERVICE: 2, DETOUR: 2, MODIFIED_SERVICE: 2, STOP_MOVED: 1,
  ADDITIONAL_SERVICE: 0, ACCESSIBILITY_ISSUE: 1, NO_EFFECT: 0, OTHER_EFFECT: 1, UNKNOWN_EFFECT: 1,
};
const KIND: Partial<Record<Effect, string>> = {
  NO_SERVICE: "No service", SIGNIFICANT_DELAYS: "Delays", REDUCED_SERVICE: "Reduced service", DETOUR: "Detour",
  MODIFIED_SERVICE: "Service change", STOP_MOVED: "Stop moved", ACCESSIBILITY_ISSUE: "Accessibility",
};

/** Put the alert on the map: stations if named, otherwise the route's own line. */
export function transitGeometry(cityId: string, routes: string[], stops: string[]): Geometry | null {
  const net = transitNet(cityId);
  const pts = stops.map((s) => net.stopIdx.get(s)).filter((i) => i !== undefined).map((i) => [net.stops[i][2], net.stops[i][3]]);
  if (pts.length === 1) return { type: "Point", coordinates: pts[0] };
  if (pts.length > 1) {
    // Follow the track between the first and last named station when one pattern serves both.
    for (const p of net.patterns) {
      if (routes.length && !routes.includes(p.route)) continue;
      const ks = stops.map((s) => p.stops.indexOf(net.stopIdx.get(s) ?? -1));
      if (ks.some((k) => k < 0)) continue;
      const a = p.at[Math.min(...ks)], b = p.at[Math.max(...ks)];
      const line = [];
      for (let v = a; v <= b; v++) line.push([p.shape[v * 2], p.shape[v * 2 + 1]]);
      if (line.length > 1) return { type: "LineString", coordinates: line };
    }
    return { type: "MultiPoint", coordinates: pts };
  }
  const lines = routes.slice(0, 6).flatMap((r) => {
    const p = net.patterns.filter((x) => x.route === r).sort((x, y) => y.trips - x.trips)[0];
    if (!p) return [];
    const line = [];
    for (let v = 0; v < p.shape.length; v += 2) line.push([p.shape[v], p.shape[v + 1]]);
    return [line];
  });
  return lines.length ? { type: "MultiLineString", coordinates: lines } : null;
}

const iso = (sec: unknown) => { const n = Number(sec ?? 0); return n > 0 ? new Date(n * 1000).toISOString() : null; };
const stationName = (cityId: string, id: string) => { const n = transitNet(cityId); const i = n.stopIdx.get(id); return i === undefined ? null : n.stops[i][1]; };

export function parseGtfsRt(buf: Uint8Array, city: CityConfig): { events: CityEvent[]; rejected: number } {
  const net = transitNet(city.id);
  const feed = rt.FeedMessage.decode(buf);
  const events: CityEvent[] = [];
  let rejected = 0;
  for (const e of feed.entity) {
    const a = e.alert;
    if (!a) continue;
    const effect = (rt.Alert.Effect[a.effect ?? 8] ?? "UNKNOWN_EFFECT") as Effect;
    const informed = a.informedEntity ?? [];
    const routes = [...new Set(informed.map((i) => i.routeId || i.trip?.routeId).filter(Boolean) as string[])];
    const stops = [...new Set(informed.map((i) => i.stopId).filter(Boolean).map((s) => stationOf(net, s!)))];
    const text = (t: typeof a.headerText) => clean(t?.translation?.find((x) => !x.language || x.language === "en")?.text);
    let title = text(a.headerText);
    const body = text(a.descriptionText);
    if (!title && !body) { rejected++; continue; }
    const accessibility = effect === "ACCESSIBILITY_ISSUE";
    if (!title) title = clip(body, 110);
    // Some headers arrive with the route name missing: "– Route change, due to construction".
    if (/^[–-]/.test(title)) title = `${routes.join("/")} ${title}`;
    if (accessibility && stops[0]) title = `${stationName(city.id, stops[0]) ?? "Station"}: ${title}`;
    const dirs = [...new Set(informed.map((i) => (i.trip?.directionId ?? null)))];
    const suspended = /service suspended/i.test(title) && !/partial/i.test(title);
    events.push({
      id: `${city.id}:ttc:${e.id}`, cityId: city.id, source: "ttc", category: "transit",
      kind: suspended ? "No service" : KIND[effect] ?? "Service notice",
      severity: suspended ? 3 : SEVERITY[effect] ?? 1,
      title: clip(title, 160), summary: body === title ? "" : body,
      startsAt: iso(a.activePeriod?.[0]?.start), endsAt: iso(a.activePeriod?.[0]?.end), schedule: null,
      geometry: transitGeometry(city.id, routes, stops),
      transit: { routes, stops, dir: dirs.length === 1 && dirs[0] !== null ? dirs[0] : undefined, accessibilityOnly: accessibility || undefined },
      tags: routes.map((r) => `route:${r}`), url: text(a.url as never) || "https://www.ttc.ca/service-alerts",
    });
  }
  return { events, rejected };
}

interface LiveAlert {
  id: string; route: string; routeType: string; effect: string; effectDesc: string; severity: string; direction: string | null;
  stopStart: string | null; stopEnd: string | null; stops: string[] | null; title: string; headerText: string; description: string; url: string;
  activePeriod: { start: string; end: string }; rszLength?: string | null; reducedSpeed?: string | null; averageSpeed?: string | null; targetRemoval?: string | null;
}

/** "Northbound To Vaughan" -> GTFS direction_id, by comparing the terminal with pattern headsigns. */
function directionOf(cityId: string, route: string, stops: string[], text: string | null): number | undefined {
  if (!text || stops.length < 2) return undefined;
  const m = text.match(/(to|from|towards)\s+(.+)$/i);
  if (!m) return undefined;
  const away = m[1].toLowerCase() === "from";
  const word = m[2].toLowerCase().split(/\s/)[0];
  const net = transitNet(cityId);
  const p = net.patterns.filter((x) => x.route === route && net.stops[x.stops.at(-1)!][1].toLowerCase().includes(word)).sort((a, b) => b.trips - a.trips)[0];
  if (!p) return undefined;
  return away ? 1 - p.dir : p.dir;
}

/** Slow zones sometimes name platform ids missing from GTFS, so prefer the station names. */
function stationsByName(cityId: string, route: string, names: (string | null)[]): string[] {
  const net = transitNet(cityId);
  const onRoute = new Set(net.patterns.filter((p) => p.route === route).flatMap((p) => p.stops));
  const key = (s: string) => s.toLowerCase().replace(/\bstation\b/g, "").replace(/[^a-z0-9]/g, "");
  return names.flatMap((n) => {
    const hit = n && [...onRoute].find((i) => key(net.stops[i][1]) === key(n));
    return hit === null || hit === undefined || hit === "" ? [] : [net.stops[hit][0]];
  });
}

export function parseLive(raw: { routes?: LiveAlert[] }, city: CityConfig): { events: CityEvent[]; rejected: number } {
  const net = transitNet(city.id);
  const events: CityEvent[] = [];
  let rejected = 0;
  for (const a of raw.routes ?? []) {
    if (!a?.id || !(a.title || a.headerText)) { rejected++; continue; }
    const routes = a.route.split(",").map((r) => r.trim()).filter(Boolean);
    const named = a.routeType === "Subway" ? stationsByName(city.id, routes[0], [a.stopStart, a.stopEnd]) : [];
    const stops = named.length === 2 ? named : [...new Set((a.stops ?? []).map((s) => stationOf(net, s)))];
    const slow = a.effectDesc === "Reduced Speed Zone";
    const [len, slowKmh, usualKmh] = [a.rszLength, a.reducedSpeed, a.averageSpeed].map(Number);
    const delaySec = slow && len > 0 && slowKmh > 0 && usualKmh > slowKmh ? Math.round(len / (slowKmh / 3.6) - len / (usualKmh / 3.6)) : undefined;
    const line = net.routeById.get(routes[0])?.type === 1 ? `Line ${routes[0]}` : routes.join("/");
    const end = a.activePeriod?.end?.startsWith("0001") ? null : a.activePeriod?.end ?? null;
    events.push({
      id: `${city.id}:ttc:${a.id}`, cityId: city.id, source: "ttc", category: "transit",
      kind: slow ? "Slow zone" : KIND[a.effect as Effect] ?? "Service notice",
      severity: slow ? 1 : a.severity === "Minor" ? 1 : SEVERITY[a.effect as Effect] ?? 2,
      title: slow ? `${line}: trains slower ${a.direction?.split(" ")[0]?.toLowerCase() ?? ""} from ${a.stopStart} to ${a.stopEnd}` : clip(clean(a.headerText || a.title), 160),
      summary: [clean(a.description || (slow ? a.title.replace(/\s*Thank you.*$/, ".") : "")), slow && a.targetRemoval ? `Expected to be fixed: ${a.targetRemoval}.` : ""].filter(Boolean).join(" "),
      startsAt: a.activePeriod?.start ? new Date(a.activePeriod.start).toISOString() : null,
      endsAt: end ? new Date(end).toISOString() : null, schedule: null,
      geometry: transitGeometry(city.id, routes, stops),
      transit: { routes, stops, dir: directionOf(city.id, routes[0], stops, a.direction), delaySec },
      tags: routes.map((r) => `route:${r}`), url: a.url || "https://www.ttc.ca/service-alerts",
    });
  }
  return { events, rejected };
}

export const ttc: SourceAdapter = {
  id: "ttc", label: "TTC service alerts", homepage: "https://www.ttc.ca/service-alerts", everyMinutes: 1, minExpected: 0,
  async fetch({ city }) {
    const [official, live] = await Promise.allSettled([
      get("https://gtfsrt.ttc.ca/alerts/all?format=binary").then(async (r) => parseGtfsRt(new Uint8Array(await r.arrayBuffer()), city)),
      get("https://alerts.ttc.ca/api/alerts/live-alerts").then(async (r) => parseLive(await r.json(), city)),
    ]);
    if (official.status === "rejected" && live.status === "rejected") throw official.reason;
    // Same alert ids in both feeds; the live feed carries station pairs, so it wins.
    const byId = new Map<string, CityEvent>();
    let rejected = 0;
    for (const r of [official, live]) if (r.status === "fulfilled") { rejected += r.value.rejected; r.value.events.forEach((e) => byId.set(e.id, e)); }
    const failed = official.status === "rejected" ? "GTFS-RT" : live.status === "rejected" ? "live alerts" : null;
    return { events: [...byId.values()], rejected, partial: !!failed, note: failed ? `${failed} feed unavailable; using the other` : undefined };
  },
};
