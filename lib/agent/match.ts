import { getDb, json } from "@/lib/db";
import { EVENT_COLS, toEvent, type EventRow } from "@/lib/db/rows";
import { evaluate, type Prefs, type Verdict } from "@/lib/match/evaluate";
import { mutedBy, type Memory } from "@/lib/match/mute";
import type { Commute, WatchSpec } from "@/lib/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface WatchRow { id: string; user_id: string; goal: string; spec: WatchSpec; active: boolean }
export interface UserContext { userId: string; cityId: string; commutes: Map<string, Commute>; memories: Memory[]; prefs: Prefs }

export async function userContext(userId: string): Promise<UserContext> {
  const db = await getDb();
  const [[u], commutes, memories] = await Promise.all([
    db.query<any>("select city_id, settings from users where id = $1", [userId]),
    db.query<any>("select id, data from commutes where user_id = $1", [userId]),
    db.query<Memory>("select id, kind, content, rule, source from memories where user_id = $1 order by created_at desc", [userId]),
  ]);
  if (!u) throw new Error("Unknown user");
  return { userId, cityId: u.city_id, prefs: u.settings ?? {}, commutes: new Map(commutes.map((c: any) => [c.id, { ...c.data, id: c.id }])), memories };
}

/** Coarse spatial filter in SQL; exact rules in evaluate(). Transit is matched on network identity instead. */
const CANDIDATE = `e.status = 'active' and (e.ends_at is null or e.ends_at > now()) and w.active
  and jsonb_exists(w.spec -> 'categories', e.category)
  and (w.geom is null or e.category = 'transit' or e.geom is null or ST_DWithin(e.geom::geography, w.geom::geography, w.radius_m))`;

function judge(ev: EventRow, w: WatchRow, ctx: UserContext, now: Date): Verdict | null {
  const scope = w.spec.scope;
  const v = evaluate(ev, w.spec, { now, cityId: ctx.cityId, prefs: ctx.prefs, commute: scope.type === "commute" ? ctx.commutes.get(scope.commuteId) : null });
  const mute = v && mutedBy(ev, w.id, ctx.memories);
  if (v && mute) { v.ceiling = "suppress"; v.deliverAfter = null; v.reasons.push({ code: "muted", text: `You asked for this: ${mute.content}` }); }
  return v;
}

async function save(ev: EventRow, w: WatchRow, v: Verdict, quiet: boolean): Promise<"new" | "raised" | "kept"> {
  const db = await getDb();
  const [old] = await db.query<any>("select id, ceiling, decision, delivered_at, cancelled_at from insights where watch_id = $1 and event_id = $2", [w.id, ev.id]);
  // A quiet backfill describes the present. It goes to the inbox, never to a push.
  const ceiling = quiet && v.ceiling === "notify" ? "digest" : v.ceiling;
  const rank = { suppress: 0, digest: 1, notify: 2 } as const;
  const raised = !old || old.cancelled_at || rank[ceiling as keyof typeof rank] > rank[old.ceiling as keyof typeof rank];
  // Re-notify only when an event got worse for this person, not on every wording change upstream.
  const decision = ceiling === "suppress" ? "suppress" : raised ? (quiet ? ceiling : "pending") : old.decision;
  await db.query(
    `insert into insights (user_id, watch_id, event_id, revision, score, ceiling, decision, headline, body, action, reasons, evidence, deliver_after)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text::jsonb, $12::text::jsonb, $13)
     on conflict (watch_id, event_id) do update set revision = excluded.revision, score = excluded.score, ceiling = excluded.ceiling, decision = excluded.decision,
       headline = excluded.headline, body = excluded.body, action = excluded.action, reasons = excluded.reasons, evidence = excluded.evidence, deliver_after = excluded.deliver_after,
       cancelled_at = null, delivered_at = case when $14 then null else insights.delivered_at end, decided_by = 'policy', updated_at = now()`,
    [w.user_id, w.id, ev.id, ev.revision, v.score, ceiling, decision, v.headline, v.body, v.action, json(v.reasons), json(v.evidence), quiet ? null : v.deliverAfter, !!raised],
  );
  return !old ? "new" : raised ? "raised" : "kept";
}

/** Drain the outbox. Returns users who have something new for their agent to consider. */
export async function matchChanges(cityId: string, now = new Date()): Promise<{ changes: number; insights: number; cancelled: number; users: string[] }> {
  const db = await getDb();
  const changes = await db.query<any>("select id, event_id, change from event_changes where city_id = $1 and processed_at is null order by id limit 1000", [cityId]);
  if (!changes.length) return { changes: 0, insights: 0, cancelled: 0, users: [] };
  const ids = json([...new Set(changes.map((c: any) => c.event_id))]);
  const cancelled = await db.query(
    `update insights i set cancelled_at = now(), updated_at = now() from events e where e.id = i.event_id and e.status = 'resolved' and i.cancelled_at is null
       and i.event_id in (select jsonb_array_elements_text($1::text::jsonb)) returning i.id`, [ids]);
  const pairs = await db.query<any>(
    `select ${EVENT_COLS}, w.id as watch_id, w.user_id, w.goal, w.spec from events e join users u on u.city_id = e.city_id join watches w on w.user_id = u.id
     where e.id in (select jsonb_array_elements_text($1::text::jsonb)) and ${CANDIDATE}`, [ids]);
  const ctxs = new Map<string, UserContext>();
  const users = new Set<string>();
  let insights = 0;
  for (const p of pairs) {
    if (!ctxs.has(p.user_id)) ctxs.set(p.user_id, await userContext(p.user_id));
    const w: WatchRow = { id: p.watch_id, user_id: p.user_id, goal: p.goal, spec: p.spec, active: true };
    const ev = toEvent(p);
    const v = judge(ev, w, ctxs.get(p.user_id)!, now);
    if (!v) {
      // The event changed and no longer touches this person.
      await db.query("update insights set cancelled_at = now() where watch_id = $1 and event_id = $2 and cancelled_at is null", [w.id, ev.id]);
      continue;
    }
    const outcome = await save(ev, w, v, false);
    if (v.ceiling !== "suppress" && outcome !== "kept") { insights++; users.add(p.user_id); }
  }
  await db.query("update event_changes set processed_at = now() where id <= $2 and city_id = $1 and processed_at is null", [cityId, Number(changes.at(-1).id)]);
  return { changes: changes.length, insights, cancelled: cancelled.length, users: [...users] };
}

/** Evaluate everything active for one watch. Used when a watch is created or its commute changes. */
export async function backfillWatch(watchId: string, now = new Date()): Promise<{ considered: number; relevant: number; ruledOut: number }> {
  const db = await getDb();
  const rows = await db.query<any>(
    `select ${EVENT_COLS}, w.id as watch_id, w.user_id, w.goal, w.spec from watches w join users u on u.id = w.user_id join events e on e.city_id = u.city_id where w.id = $1 and ${CANDIDATE}`, [watchId]);
  if (!rows.length) return { considered: 0, relevant: 0, ruledOut: 0 };
  const ctx = await userContext(rows[0].user_id);
  let relevant = 0, ruledOut = 0;
  for (const p of rows) {
    const ev = toEvent(p);
    const w: WatchRow = { id: p.watch_id, user_id: p.user_id, goal: p.goal, spec: p.spec, active: true };
    const v = judge(ev, w, ctx, now);
    if (!v) continue;
    await save(ev, w, v, true);
    if (v.ceiling === "suppress") ruledOut++; else relevant++;
  }
  return { considered: rows.length, relevant, ruledOut };
}
