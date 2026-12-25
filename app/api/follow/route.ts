import { z } from "zod";
import { CATEGORIES, pointSchema, type WatchSpec } from "@/lib/types";
import { routeName } from "@/lib/live/lines";
import { hoodByName, hoodCentre, transitNet } from "@/lib/plan/network";
import { getDb, json } from "@/lib/db";
import { body, HttpError, ok, withUser } from "@/lib/session/http";
import { createWatch } from "@/lib/watches";

const schema = z.union([z.object({ area: z.string().max(80) }), z.object({ route: z.string().max(6) }), z.object({ at: pointSchema, label: z.string().min(1).max(60) })]);
/** One-tap following from the map. Sentences go through the agent instead. */
export const POST = (req: Request) => withUser(async (u) => {
  const b = await body(req, schema);
  let spec: WatchSpec;
  if ("area" in b) {
    const h = hoodByName(u.cityId, b.area);
    if (!h) throw new HttpError(404, "I don't know that neighbourhood");
    spec = { title: h[0], scope: { type: "place", label: h[0], at: hoodCentre(h), radiusM: 1500, area: h[0] }, categories: ["transit", "road", "development", "event"], keywords: [], minSeverity: 0 };
  } else if ("route" in b) {
    if (!transitNet(u.cityId).routeById.has(b.route)) throw new HttpError(404, "I don't know that route");
    spec = { title: routeName(u.cityId, b.route).slice(0, 80), scope: { type: "routes", routes: [b.route] }, categories: ["transit"], keywords: [], minSeverity: 0 };
  } else spec = { title: `Near ${b.label}`, scope: { type: "place", label: b.label, at: b.at, radiusM: 500 }, categories: [...CATEGORIES], keywords: [], minSeverity: 0 };
  const db = await getDb();
  const [old] = await db.query<{ id: string }>("select id from watches where user_id = $1 and active and spec -> 'scope' = $2::text::jsonb", [u.id, json(spec.scope)]);
  if (old) return ok({ id: old.id, existing: true });
  const [{ n }] = await db.query<{ n: number }>("select count(*)::int as n from watches where user_id = $1", [u.id]);
  if (n >= 25) throw new HttpError(409, "You have 25 watches. Remove one first.");
  return ok(await createWatch(u.id, `Follow ${spec.title}`, spec));
}, true);
