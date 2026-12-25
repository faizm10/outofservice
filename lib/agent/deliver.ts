import * as webpush from "web-push";
import { getCity } from "@/lib/cities";
import { getDb } from "@/lib/db";
import { fromLocal, local } from "@/lib/time";

/* eslint-disable @typescript-eslint/no-explicit-any */
export const DAILY_PUSH_LIMIT = 4;
export const pushConfigured = () => !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

/** Never throws. `retry` means nothing got through but a later attempt might. */
async function push(userId: string, payload: object): Promise<{ sent: number; retry: boolean }> {
  if (!pushConfigured()) return { sent: 0, retry: false };
  let sent = 0, failed = 0;
  try {
    const db = await getDb();
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "https://citypulse.invalid", process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
    for (const s of await db.query<any>("select endpoint, keys from push_subscriptions where user_id = $1", [userId])) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload), { TTL: 3600, timeout: 10_000 });
        sent++;
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) await db.query("delete from push_subscriptions where endpoint = $1", [s.endpoint]);
        else { failed++; console.error("push failed", e?.statusCode ?? e?.message); }
      }
    }
  } catch (e: any) {
    failed++;
    console.error("push failed", e?.message);
  }
  return { sent, retry: sent === 0 && failed > 0 };
}

/** Send what is due. Each alert is checked again at send time, so fixed problems never reach anyone. */
export async function deliverDue(cityId: string, now = new Date()): Promise<{ delivered: number; pushed: number; stale: number; heldForLimit: number; retrying: number }> {
  const db = await getDb();
  const tz = getCity(cityId).timezone;
  const midnight = fromLocal(local(now, tz).day, "00:00", tz);
  const stale = await db.query(
    `update insights i set cancelled_at = now() from events e, users u where e.id = i.event_id and u.id = i.user_id and u.city_id = $1 and i.decision = 'notify'
       and i.delivered_at is null and i.cancelled_at is null and (e.status = 'resolved' or e.ends_at <= $2) returning i.id`, [cityId, now]);
  const due = await db.query<any>(
    `select i.id, i.user_id, i.headline, i.body, i.action, e.severity, e.id as event_id,
       (select count(*)::int from insights d where d.user_id = i.user_id and d.decision = 'notify' and d.delivered_at >= $3) as today
     from insights i join events e on e.id = i.event_id join users u on u.id = i.user_id
     where u.city_id = $1 and i.decision = 'notify' and i.delivered_at is null and i.cancelled_at is null and coalesce(i.deliver_after, $2) <= $2
     order by e.severity desc, i.score desc limit 500`, [cityId, now, midnight]);
  const sentNow = new Map<string, number>();
  const out = { delivered: 0, pushed: 0, stale: stale.length, heldForLimit: 0, retrying: 0 };
  for (const i of due) {
    const count = i.today + (sentNow.get(i.user_id) ?? 0);
    if (count >= DAILY_PUSH_LIMIT && i.severity < 4) {
      await db.query("update insights set decision = 'digest', updated_at = now() where id = $1", [i.id]);
      out.heldForLimit++;
      continue;
    }
    // Claim before sending: a retried step must not push twice.
    const claimed = await db.query("update insights set delivered_at = $2 where id = $1 and delivered_at is null returning id", [i.id, now]);
    if (!claimed.length) continue;
    const r = await push(i.user_id, { title: i.headline, body: i.action ?? i.body.slice(0, 180), url: `/?insight=${i.id}`, tag: i.event_id });
    if (r.retry) {
      // Put it back for the next pulse. It is checked for relevance again then.
      await db.query("update insights set delivered_at = null where id = $1", [i.id]);
      out.retrying++;
      continue;
    }
    sentNow.set(i.user_id, (sentNow.get(i.user_id) ?? 0) + 1);
    out.delivered++;
    out.pushed += r.sent;
  }
  return out;
}
export { push as sendPush };
