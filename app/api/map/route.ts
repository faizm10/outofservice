import { after, type NextRequest } from "next/server";
import { DEFAULT_CITY, getCity } from "@/lib/cities";
import { getDb } from "@/lib/db";
import { daySpans, fromLocal, local } from "@/lib/time";
import { guard } from "@/lib/session/http";

export const dynamic = "force-dynamic";
/* eslint-disable @typescript-eslint/no-explicit-any */
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

/** Today in the city as compact GeoJSON, including what has already ended, so the timeline can replay it. Details load on click. */
async function build(): Promise<string> {
  const db = await getDb();
  const now = new Date(), tz = getCity(DEFAULT_CITY).timezone, day = local(now, tz).day, midnight = fromLocal(day, "00:00", tz);
  const [rows, [{ since }]] = await Promise.all([
    db.query<any>(
      `select id, category, kind, severity, title, starts_at, ends_at, resolved_at, status, schedule, updated_at, revision, first_seen_at, ST_AsGeoJSON(geom, 5)::json as g, ST_AsGeoJSON(ST_PointOnSurface(geom), 5)::json as p
       from events where city_id = $1 and geom is not null and category <> 'weather' and (ends_at is null or ends_at > $2) and (starts_at is null or starts_at < $2 + interval '1 day')
         and (status = 'active' or resolved_at > $2)`, [DEFAULT_CITY, midnight]),
    db.query<any>("select min(first_seen_at) as since from events where city_id = $1", [DEFAULT_CITY]),
  ]);
  const memo = new Map();
  const features = rows.flatMap((r) => {
    const gone = r.status === "resolved" ? iso(r.resolved_at) : null, ends = iso(r.ends_at);
    const x = daySpans({ startsAt: iso(r.starts_at), endsAt: gone && (!ends || gone < ends) ? gone : ends, schedule: r.schedule }, day, tz, memo);
    return x.length ? [{ type: "Feature", geometry: r.g, properties: { id: r.id, c: r.category, k: r.kind, s: r.severity, t: r.title, x, r: gone ? 1 : 0, p: r.p.coordinates } }] : [];
  });
  return JSON.stringify({ type: "FeatureCollection", day, midnight: midnight.getTime(), since: since && new Date(since).getTime(), features });
}

const today = () => local(new Date(), getCity(DEFAULT_CITY).timezone).day;
let kept: { v: string; day: string; at: number; body: Promise<string>; renewing?: boolean } | null = null;
function renew(v: string) {
  const mine: NonNullable<typeof kept> = { v, day: today(), at: Date.now(), body: build() };
  mine.body.catch(() => { if (kept === mine) kept = null; });
  return (kept = mine);
}

/** The map is the same for everyone, so each server keeps one copy. Past 15 seconds a visitor still gets it at once and it is renewed behind them; past a minute they wait for a new one. `v` names the latest change a page has seen and skips any older copy. */
export const GET = (req: NextRequest) => guard(async () => {
  const v = req.nextUrl.searchParams.get("v")?.replace(/\D/g, "").slice(0, 18) ?? "";
  const old = kept, age = old ? Date.now() - old.at : Infinity;
  const usable = old && old.day === today() && age < 60_000 && Number(v || 0) <= Number(old.v || 0);
  if (usable && age > 15_000 && !old.renewing) {
    old.renewing = true;
    const at = Date.now(), next = build().then((s) => { if (kept === old) kept = { v: old.v, day: today(), at, body: Promise.resolve(s) }; }, () => { old.renewing = false; });
    after(() => next);
  }
  const body = await (usable ? old : renew(v || old?.v || "")).body;
  return new Response(body, { headers: { "content-type": "application/json", "cache-control": "public, max-age=15, s-maxage=20, stale-while-revalidate=60" } });
});
