import type { Geometry } from "geojson";
import type { CityEvent, Severity, TransitScope, Schedule } from "@/lib/types";

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
export const EVENT_COLS = `e.id, e.city_id, e.source, e.category, e.kind, e.severity, e.title, e.summary, e.starts_at, e.ends_at, e.schedule,
  ST_AsGeoJSON(e.geom, 5)::json as geometry, e.transit, to_json(e.tags) as tags, e.url, e.revision, e.status, e.updated_at`;

export type EventRow = CityEvent & { revision: number; status: string; updatedAt: string };
/* eslint-disable @typescript-eslint/no-explicit-any */
export const toEvent = (r: any): EventRow => ({
  id: r.id, cityId: r.city_id, source: r.source, category: r.category, kind: r.kind, severity: r.severity as Severity, title: r.title, summary: r.summary,
  startsAt: iso(r.starts_at), endsAt: iso(r.ends_at), schedule: r.schedule as Schedule | null, geometry: r.geometry as Geometry | null,
  transit: r.transit as TransitScope | null, tags: r.tags ?? [], url: r.url, revision: r.revision, status: r.status, updatedAt: iso(r.updated_at)!,
});
