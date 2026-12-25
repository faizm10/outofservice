import type { NextRequest } from "next/server";
import { DEFAULT_CITY } from "@/lib/cities";
import { getDb } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { guard, ok } from "@/lib/session/http";

export const dynamic = "force-dynamic";
/* eslint-disable @typescript-eslint/no-explicit-any */
/** What changed since the caller last looked, and whether anything is being checked right now. */
export const GET = (req: NextRequest) => guard(async () => {
  const since = Math.max(0, Math.trunc(Number(req.nextUrl.searchParams.get("since")) || 0));
  const db = await getDb();
  const [user, changes, [state]] = await Promise.all([
    currentUser(),
    db.query<any>(
      `select c.id::text as n, c.change, c.escalated, c.created_at as at, e.id, e.category as c, e.kind as k, e.severity as s, e.title as t, ST_AsGeoJSON(ST_PointOnSurface(e.geom), 5)::json -> 'coordinates' as p
       from event_changes c join events e on e.id = c.event_id where c.city_id = $1 and c.id > $2 and c.created_at > now() - interval '24 hours' and not (c.change = 'resolved' and e.severity = 0) order by c.id desc limit 40`, [DEFAULT_CITY, since]),
    db.query<any>(
      `select (select coalesce(max(id), 0)::text from event_changes where city_id = $1) as cursor,
         (select max(last_success_at) from source_state where city_id = $1) as checked_at,
         (select count(*)::int from source_state where city_id = $1 and failures > 0) as failing,
         exists (select 1 from leases where name = $2 and expires_at > now()) as checking`, [DEFAULT_CITY, `pulse:${DEFAULT_CITY}`]),
  ]);
  const thinking = user ? (await db.query("select 1 from agent_runs where user_id = $1 and kind = 'agent' and status = 'running' and started_at > now() - interval '5 minutes' limit 1", [user.id])).length > 0 : false;
  return ok({ changes, cursor: Number(state.cursor), checkedAt: state.checked_at, failing: state.failing, checking: state.checking, thinking });
});
