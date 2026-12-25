import { DEFAULT_CITY, getCity } from "@/lib/cities";
import { getDb } from "@/lib/db";
import { EVENT_COLS, toEvent } from "@/lib/db/rows";
import { hoodAt } from "@/lib/plan/network";
import { ADAPTERS } from "@/lib/sources";
import { guard, HttpError, ok } from "@/lib/session/http";
import { daySpans, local } from "@/lib/time";

/* eslint-disable @typescript-eslint/no-explicit-any */
/** One event with its surroundings: what else is within 500 m, and which neighbourhood it is in. */
export const GET = (_: Request, { params }: { params: Promise<{ id: string }> }) => guard(async () => {
  const db = await getDb();
  const id = decodeURIComponent((await params).id);
  const [[r], nearby] = await Promise.all([
    db.query<any>(`select ${EVENT_COLS}, ST_AsGeoJSON(ST_PointOnSurface(e.geom), 5)::json -> 'coordinates' as p from events e where e.id = $1`, [id]),
    db.query<any>(
      `select n.id, n.category, n.kind, n.title, n.severity, ST_AsGeoJSON(ST_PointOnSurface(n.geom), 5)::json -> 'coordinates' as p, round(ST_Distance(n.geom::geography, ST_PointOnSurface(e.geom)::geography))::int as m
       from events e join events n on n.city_id = e.city_id and n.id <> e.id and n.status = 'active' and n.category <> 'weather' and (n.ends_at is null or n.ends_at > now()) and (n.starts_at is null or n.starts_at < now() + interval '1 day')
         and ST_DWithin(n.geom::geography, ST_PointOnSurface(e.geom)::geography, 500)
       where e.id = $1 order by m limit 6`, [id]),
  ]);
  if (!r) throw new HttpError(404, "This event is no longer listed");
  const { geometry: _g, ...e } = toEvent(r);
  void _g;
  const tz = getCity(DEFAULT_CITY).timezone;
  return ok({ ...e, sourceLabel: ADAPTERS[e.source]?.label ?? e.source, p: r.p, hood: r.p && hoodAt(DEFAULT_CITY, r.p), today: daySpans(e, local(new Date(), tz).day, tz), nearby });
});
