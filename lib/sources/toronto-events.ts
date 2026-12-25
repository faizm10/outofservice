import { inBounds, type CityConfig } from "@/lib/cities";
import type { LonLat } from "@/lib/geo";
import { geocodeAddress } from "@/lib/plan/search";
import type { CityEvent } from "@/lib/types";
import { clean, clip, get } from "./http";
import type { SourceAdapter } from "./types";

const PKG = "https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show?id=festivals-events";
const HORIZON_DAYS = 45;

/** Yields each object of the top-level `{"value":[...]}` array without holding the 260+ MB file in memory. */
export async function* streamArray(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const dec = new TextDecoder();
  let buf = "", depth = 0, inStr = false, esc = false, start = -1, i = 0;
  for await (const chunk of chunks) {
    buf += dec.decode(chunk, { stream: true });
    for (; i < buf.length; i++) {
      const c = buf.charCodeAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (c === 92) esc = true;
        else if (c === 34) inStr = false;
      } else if (c === 34) inStr = true;
      else if (c === 123) { if (++depth === 2) start = i; }
      else if (c === 125 && depth-- === 2) { yield buf.slice(start, i + 1); start = -1; }
    }
    const cut = start >= 0 ? start : buf.length;
    buf = buf.slice(cut); i -= cut; if (start >= 0) start = 0;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function locate(city: CityConfig, loc: any): LonLat | null {
  let gps: any;
  try { gps = JSON.parse(loc?.location_gps || "[]")[0]; } catch { /* malformed upstream */ }
  const p: LonLat = [Number(gps?.gps_lng ?? loc?.geo_long), Number(gps?.gps_lat ?? loc?.geo_lat)];
  if (p[0] && inBounds(city, p)) return p;
  return geocodeAddress(city.id, clean(loc?.location_address))?.at ?? null;
}

export function normalizeEvent(e: any, city: CityConfig, now: Date): CityEvent | "skip" | "reject" {
  if (e.event_status !== "Approved") return "skip";
  const dates: number[] = (e.event_dates ?? []).map((d: any) => Number(d.date)).filter(Boolean).sort((a: number, b: number) => a - b);
  const next = dates.find((d) => d > now.getTime() - 6 * 36e5);
  if (!next || next > now.getTime() + HORIZON_DAYS * 864e5) return "skip";
  const loc = e.event_locations?.[0];
  const at = locate(city, loc);
  if (!e.id || !e.event_name || !at) return "reject";
  const cats: string[] = Array.isArray(e.event_category) ? e.event_category : [];
  const last = Math.max(dates[dates.length - 1], Date.parse(e.event_enddate) || 0);
  return {
    id: `${city.id}:event:${e.submission_id ?? e.id}`, cityId: city.id, source: "toronto-events", category: "event", kind: cats[0] ?? "Event", severity: 0,
    title: clip(clean(e.event_name), 120), summary: clip(clean([loc?.location_name, e.short_description || e.event_description].filter(Boolean).join(". ")), 500),
    startsAt: new Date(dates[0]).toISOString(), endsAt: new Date(last + 6 * 36e5).toISOString(), schedule: null,
    geometry: { type: "Point", coordinates: at }, transit: null,
    tags: [...cats, ...(e.free_event === "Yes" ? ["free"] : []), ...(e.featured_event === "Yes" ? ["featured"] : []), ...(dates.length > 10 ? ["ongoing"] : [])],
    url: /^https?:\/\//.test(e.event_website ?? "") ? e.event_website : "https://www.toronto.ca/explore-enjoy/festivals-events/festivals-events-calendar/",
  };
}

export const torontoEvents: SourceAdapter = {
  id: "toronto-events", label: "Festivals and events", homepage: "https://open.toronto.ca/dataset/festivals-events/", everyMinutes: 360, minExpected: 50,
  async fetch({ city, now, etag }) {
    const pkg = await (await get(PKG)).json();
    const url = pkg.result.resources.find((r: any) => r.format === "JSON")?.url;
    if (!url) throw new Error("Events dataset no longer lists a JSON resource");
    const res = await get(url, { headers: etag ? { "if-none-match": etag } : {}, timeoutMs: 180_000 });
    const tag = res.headers.get("etag");
    if (res.status === 304 || (etag && tag === etag)) { await res.body?.cancel(); return { events: [], notModified: true, etag }; }
    const out = new Map<string, CityEvent>();
    const seen = new Set<string>();
    const done = new Set<string>();
    let rejected = 0;
    for await (const text of streamArray(res.body as unknown as AsyncIterable<Uint8Array>)) {
      // The file has a row per occurrence, each repeating the whole event, so key on the submission.
      const id = text.match(/"id":\s*"([0-9a-f-]{36})"/)?.[1];
      if (id && seen.has(id)) continue;
      let e: any;
      try { e = JSON.parse(text); } catch { rejected++; continue; }
      if (e.id) seen.add(e.id);
      const key = e.submission_id ?? e.id;
      if (key && done.has(key)) continue;
      const n = normalizeEvent(e, city, now);
      if (n === "reject") rejected++;
      else if (n !== "skip") { out.set(n.id, n); if (key) done.add(key); }
    }
    return { events: [...out.values()], rejected, etag: tag };
  },
};
