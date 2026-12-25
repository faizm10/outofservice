import type { Geometry } from "geojson";
import { inBounds, type CityConfig } from "@/lib/cities";
import type { LonLat } from "@/lib/geo";
import type { CityEvent, Schedule, Severity } from "@/lib/types";
import { clean, clip, get } from "./http";
import type { SourceAdapter } from "./types";

type Closure = Record<string, string | number | null>;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function parseSchedule(c: Closure): Schedule | null {
  const byTime = new Map<string, number[]>();
  DAYS.forEach((d, i) => {
    for (const m of String(c[`schedule${d}`] ?? c.scheduleEveryday ?? "").matchAll(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/g)) {
      const k = `${m[1]}-${m[2]}`;
      byTime.set(k, [...(byTime.get(k) ?? []), i]);
    }
  });
  const all = [...byTime].map(([k, days]) => ({ days, start: k.slice(0, 5), end: k.slice(6) }));
  if (!all.length || all.every((w) => w.days.length === 7 && w.start === "00:00" && w.end >= "23:58")) return null;
  return all;
}

export function severityOf(c: Closure): Severity {
  const closed = String(c.type).startsWith("ROAD_CLOSED");
  const arterial = /Arterial|Expressway/.test(String(c.roadClass));
  const high = c.maxImpact === "High";
  if (closed) return arterial ? 3 : 2;
  if (high) return arterial ? 2 : 1;
  return c.maxImpact === "Medium" && arterial ? 1 : 0;
}

/** Fields such as workEventType sometimes hold truncated JSON: {"tabledata":[{"Option":"Toronto Water" */
const option = (v: unknown) => String(v ?? "").match(/"Option":"([^"]+)"/)?.[1] ?? (String(v ?? "").startsWith("{") ? "" : String(v ?? ""));

export function parseRoads(raw: { Closure?: Closure[] }, city: CityConfig, now: Date): { events: CityEvent[]; rejected: number } {
  if (!Array.isArray(raw.Closure)) throw new Error("Road feed is missing its Closure list");
  const events = new Map<string, CityEvent>();
  let rejected = 0;
  for (const c of raw.Closure) {
    const start = Number(c.startTime), end = Number(c.endTime);
    if (c.expired === 1 || (end && end < now.getTime())) continue;
    const line = [...String(c.geoPolyline ?? "").matchAll(/\[(-?[\d.]+),\s*(-?[\d.]+)\]/g)]
      .map((m) => [+m[1], +m[2]] as LonLat)
      .filter((p, i, all) => inBounds(city, p) && (i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]));
    const pt: LonLat = [Number(c.longitude), Number(c.latitude)];
    const geometry: Geometry | null = line.length > 1 ? { type: "LineString", coordinates: line } : inBounds(city, pt) ? { type: "Point", coordinates: pt } : null;
    if (!c.id || !c.road || !geometry) { rejected++; continue; }
    const closed = String(c.type).startsWith("ROAD_CLOSED");
    const from = clean(c.fromRoad ?? c.atRoad), to = clean(c.toRoad);
    const special = /celebrat|parade|festival|marathon|new year/i.test(String(c.description)) || c.specialEvent === "Yes";
    const who = option(c.workEventType);
    events.set(String(c.id), {
      id: `${city.id}:road:${c.id}`, cityId: city.id, source: "toronto-roads", category: "road",
      kind: closed ? "Road closed" : special ? "Event restrictions" : "Lane restrictions",
      severity: severityOf(c),
      title: clip(`${clean(c.road)}${closed ? " closed" : ": lanes restricted"}${from && to && from !== to ? `, ${from} to ${to}` : from ? ` at ${from}` : ""}`, 140),
      summary: clip(clean(c.description).replace(/^Toronto-TMC:\s*/, ""), 700),
      startsAt: start ? new Date(start).toISOString() : null, endsAt: end ? new Date(end).toISOString() : null,
      schedule: parseSchedule(c), geometry, transit: null,
      tags: [closed ? "closed" : "lanes", ...(who ? [who] : []), ...(c.planned ? [] : ["unplanned"])],
      url: "https://www.toronto.ca/services-payments/streets-parking-transportation/road-restrictions-closures/restrictions-map/",
    });
  }
  return { events: [...events.values()], rejected };
}

export const torontoRoads: SourceAdapter = {
  id: "toronto-roads", label: "Road restrictions", homepage: "https://open.toronto.ca/dataset/road-restrictions/", everyMinutes: 5, minExpected: 100,
  async fetch({ city, now }) {
    const res = await get("https://secure.toronto.ca/opendata/cart/road_restrictions/v3?format=json");
    return parseRoads(await res.json(), city, now);
  },
};
