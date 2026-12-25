import { after } from "next/server";
import { buildBriefing } from "@/lib/agent/briefing";
import { userContext } from "@/lib/agent/match";
import { pushConfigured } from "@/lib/agent/deliver";
import { getDb } from "@/lib/db";
import { currentUser, forgetUser } from "@/lib/session";
import { guard, ok, withUser } from "@/lib/session/http";

export const GET = () => guard(async () => {
  const u = await currentUser();
  if (!u) return ok(null);
  const db = await getDb();
  after(() => db.query("update users set last_seen_at = now() where id = $1", [u.id]).catch(() => {}));
  const context = userContext(u.id);
  const [ctx, briefing, watches, insights, push] = await Promise.all([
    context,
    buildBriefing(u.id, new Date(), false, { cityId: u.cityId, ctx: context }),
    db.query("select id, goal, spec, created_at from watches where user_id = $1 and active order by created_at", [u.id]),
    db.query(
      `select i.id, i.watch_id, i.event_id, i.score, i.decision, i.decided_by, i.headline, i.body, i.action, i.reasons, i.evidence, i.feedback, i.delivered_at, i.updated_at,
         e.category, e.kind, e.severity, e.title, e.url, e.source, ST_AsGeoJSON(ST_PointOnSurface(e.geom), 5)::json -> 'coordinates' as at
       from insights i join events e on e.id = i.event_id join watches w on w.id = i.watch_id
       where i.user_id = $1 and i.cancelled_at is null and w.active and e.status = 'active' and (e.ends_at is null or e.ends_at > now()) order by i.score desc limit 200`, [u.id]),
    db.query("select 1 from push_subscriptions where user_id = $1 limit 1", [u.id]),
  ]);
  return ok({
    commute: [...ctx.commutes.values()][0] ?? null, settings: ctx.prefs, memories: ctx.memories, briefing, watches, insights,
    push: { available: pushConfigured(), on: push.length > 0 },
  });
});

/** Deletes the account and, by cascade, everything attached to it. */
export const DELETE = () => withUser(async (u) => {
  const db = await getDb();
  await db.query("delete from users where id = $1", [u.id]);
  await forgetUser();
  return ok({ deleted: true });
});
