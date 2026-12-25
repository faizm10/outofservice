import proj4 from "proj4";
import { inBounds, type CityConfig } from "@/lib/cities";
import type { LonLat } from "@/lib/geo";
import type { CityEvent } from "@/lib/types";
import { clean, clip, get } from "./http";
import type { SourceAdapter } from "./types";

// X/Y are MTM zone 10 on the older NAD27 datum. Undocumented, but confirmed by comparing 1,312 rows with
// centreline address ranges: reading them as NAD83 puts every pin about 230 m too far south.
proj4.defs("MTM10", "+proj=tmerc +lat_0=0 +lon_0=-79.5 +k=0.9999 +x_0=304800 +y_0=0 +ellps=clrk66 +towgs84=-10,158,187 +units=m +no_defs");
const TYPE: Record<string, string> = { OZ: "Rezoning", SA: "Site plan", SB: "Subdivision", CD: "Condominium", PL: "Part lot control" };
const DONE = /closed|refused|inactive|dismissed|completed/i;
type Rec = Record<string, string | null>;

export function parseDevelopment(records: Rec[], city: CityConfig, now: Date): { events: CityEvent[]; rejected: number } {
  const out = new Map<string, CityEvent>();
  let rejected = 0;
  const today = now.toISOString().slice(0, 10);
  for (const r of records) {
    const status = clean(r.STATUS), type = r.APPLICATION_TYPE ?? "";
    // Condo registrations and lot-control paperwork change nothing on the ground.
    if (DONE.test(status) || type === "CD" || type === "PL") continue;
    const submitted = r.DATE_SUBMITTED?.slice(0, 10) ?? "";
    const meeting = r.COMMUNITY_MEETING_DATE?.slice(0, 10);
    const upcoming = meeting && meeting >= today ? meeting : null;
    const ageDays = (now.getTime() - Date.parse(submitted)) / 864e5;
    if (!(ageDays < 365) && !upcoming) continue;
    const at = r.X && r.Y ? (proj4("MTM10", "WGS84", [Number(r.X), Number(r.Y)]).map((n) => +n.toFixed(6)) as LonLat) : null;
    if (!at || !Number.isFinite(at[0]) || !inBounds(city, at) || !r["APPLICATION#"]) { rejected++; continue; }
    const cap = (s: string | null) => clean(s).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    const address = [r.STREET_NUM, cap(r.STREET_NAME), cap(r.STREET_TYPE), clean(r.STREET_DIRECTION)].filter(Boolean).join(" ");
    const storeys = clean(r.DESCRIPTION).match(/(\d{1,3})[- ]stor(?:e?y|ies)/i)?.[1];
    const id = `${city.id}:dev:${clean(r["APPLICATION#"])}`;
    if (out.has(id)) continue; // one row per address on multi-address sites
    out.set(id, {
      id, cityId: city.id, source: "toronto-development", category: "development", kind: upcoming ? "Public meeting" : TYPE[type] ?? "Application",
      severity: upcoming ? 2 : storeys && +storeys >= 12 ? 1 : 0,
      title: upcoming ? `Public meeting ${upcoming}: ${address}` : `${TYPE[type] ?? "Application"} at ${address}${storeys && +storeys > 2 ? ` (${storeys} storeys)` : ""}`,
      summary: clip([clean(r.DESCRIPTION), `Status: ${status}.`, upcoming ? `Meeting ${upcoming} ${clean(r.COMMUNITY_MEETING_TIME)} ${clean(r.COMMUNITY_MEETING_LOCATION)}`.trim() + "." : ""].filter(Boolean).join(" "), 900),
      startsAt: submitted ? `${submitted}T12:00:00.000Z` : null, endsAt: null, schedule: null,
      geometry: { type: "Point", coordinates: at }, transit: null,
      tags: [type, ...(upcoming ? ["meeting", `meeting:${upcoming}`] : []), ...(storeys ? [`storeys:${storeys}`] : [])],
      url: r.APPLICATION_URL?.replace(/^http:/, "https:") ?? "https://www.toronto.ca/city-government/planning-development/application-information-centre/",
    });
  }
  return { events: [...out.values()], rejected };
}

export const torontoDevelopment: SourceAdapter = {
  id: "toronto-development", label: "Development applications", homepage: "https://open.toronto.ca/dataset/development-applications/", everyMinutes: 720, minExpected: 50,
  async fetch({ city, now }) {
    const res = await get("https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/datastore_search?resource_id=8907d8ed-c515-4ce9-b674-9f8c6eefcf0d&limit=4000&sort=DATE_SUBMITTED%20desc", { timeoutMs: 60_000 });
    const body = await res.json();
    if (!body.success) throw new Error("Development applications query failed");
    return parseDevelopment(body.result.records, city, now);
  },
};
