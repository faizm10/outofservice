import { backfillWatch } from "@/lib/agent/match";
import { getDb, json } from "@/lib/db";
import { hoodByName } from "@/lib/plan/network";
import { DEFAULT_CITY } from "@/lib/cities";
import type { Commute, WatchSpec } from "@/lib/types";

/** Create a watch and immediately evaluate what is already happening. */
export async function createWatch(userId: string, goal: string, spec: WatchSpec, commute?: Commute | null) {
  const db = await getDb();
  let geom: unknown = null, radius = 0;
  if (spec.scope.type === "place") { geom = { type: "Point", coordinates: spec.scope.at }; radius = spec.scope.radiusM; }
  const hood = spec.scope.type === "place" && spec.scope.area ? hoodByName(DEFAULT_CITY, spec.scope.area) : undefined;
  if (hood) { geom = { type: "MultiPolygon", coordinates: hood[1].map((r) => [[...r, r[0]]]) }; radius = 0; }
  if (spec.scope.type === "commute" && commute) {
    geom = { type: "MultiLineString", coordinates: [commute.outbound, commute.inbound].flatMap((i) => i.legs.map((l) => l.geometry)).filter((g) => g.length > 1) };
    radius = 60;
  }
  const [w] = await db.query<{ id: string }>(
    `insert into watches (user_id, goal, spec, geom, radius_m) values ($1, $2, $3::text::jsonb, case when $4::text is null then null else ST_SetSRID(ST_GeomFromGeoJSON($4::text), 4326) end, $5) returning id`,
    [userId, goal, json(spec), geom ? json(geom) : null, radius]);
  return { id: w.id, stats: await backfillWatch(w.id) };
}
