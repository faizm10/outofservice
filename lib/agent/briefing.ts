import { getCity } from "@/lib/cities";
import { getDb, json } from "@/lib/db";
import type { Conditions } from "@/lib/sources/eccc";
import { duration } from "@/lib/match/evaluate";
import { fromLocal, local, mins } from "@/lib/time";
import type { Commute } from "@/lib/types";
import { userContext } from "./match";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Briefing {
  day: string;
  tone: "clear" | "heads_up" | "disrupted";
  headline: string;
  detail: string;
  commute: { label: string; minutes: number; route: string; when: string; slowZones: number; slowSec: number } | null;
  weather: { tempC: number | null; gustKmh: number | null; text: string; aqhi: number | null } | null;
  topInsightIds: string[];
  checked: number;
  ruledOut: number;
  sourcesDown: string[];
}

export async function conditions(cityId: string): Promise<Conditions | null> {
  const db = await getDb();
  const [r] = await db.query<any>("select meta from source_state where city_id = $1 and source = 'eccc-conditions'", [cityId]);
  return r?.meta?.conditions ?? null;
}

export function composeBriefing(i: {
  day: string; dow: number; nowMin: number; commute: Commute | null; insights: { id: string; severity: number; score: number; category: string; headline: string; action: string | null; decision: string; evidence: any; watchScope: string }[];
  weather: Conditions | null; checked: number; sourcesDown: string[];
}): Briefing {
  const kept = i.insights.filter((x) => x.decision !== "suppress").sort((a, b) => b.score - a.score);
  const c = i.commute;
  const today = !!c?.days.includes(i.dow);
  const heading = c && i.nowMin > mins(c.departAt) + c.outbound.minutes ? "inbound" : "outbound";
  const onTrip = kept.filter((x) => x.watchScope === "commute" && (!x.evidence?.nextAt || x.evidence.nextAt.slice(0, 10) <= `${i.day}T99`));
  const slow = i.insights.filter((x) => x.evidence?.delaySec !== undefined && x.evidence.delaySec < 120 && [heading, "both"].includes(x.evidence.direction));
  const slowSec = slow.reduce((s, x) => s + x.evidence.delaySec, 0);
  const major = onTrip.filter((x) => x.severity >= 3);

  let tone: Briefing["tone"] = "clear", headline: string, detail: string;
  if (!c) {
    headline = kept.length ? kept[0].headline : "Nothing needs your attention";
    detail = kept.length > 1 ? `${kept.length - 1} more below.` : "Add your commute to get trip-specific answers.";
    if (kept.length) tone = "heads_up";
  } else if (onTrip.length) {
    tone = major.length ? "disrupted" : "heads_up";
    headline = onTrip[0].headline;
    detail = onTrip[0].action ?? (onTrip.length > 1 ? `${onTrip.length - 1} more on your trip.` : "Your usual route still works.");
  } else {
    headline = today ? "Your commute looks clear" : "No commute today";
    detail = slowSec >= 60 ? `Slow zones add about ${duration(slowSec)}.` : today ? "Nothing in the feeds affects your trip." : kept.length ? "A few things nearby, below." : "Nothing needs your attention.";
  }
  // If we cannot see, say so rather than claim that all is well.
  if (i.sourcesDown.length && tone === "clear") { tone = "heads_up"; detail = `We can't reach ${i.sourcesDown.join(" and ")} right now, so check before you leave.`; headline = "Can't confirm your commute"; }

  const f = i.weather?.forecast?.[0];
  return {
    day: i.day, tone, headline, detail,
    commute: c ? { label: heading === "outbound" ? `To ${c.to.label}` : `To ${c.from.label}`, minutes: c[heading].minutes + Math.round(slowSec / 60), route: c[heading].label, when: heading === "outbound" ? c.departAt : c.returnAt, slowZones: slow.length, slowSec } : null,
    weather: i.weather ? { tempC: i.weather.tempC, gustKmh: i.weather.gustKmh, text: f?.short || i.weather.condition || "", aqhi: i.weather.aqhi } : null,
    topInsightIds: kept.slice(0, 3).map((x) => x.id), checked: i.checked, ruledOut: i.insights.length - kept.length, sourcesDown: i.sourcesDown,
  };
}

const ESSENTIAL = ["ttc", "toronto-roads"];
export async function buildBriefing(userId: string, now = new Date(), persist = false, known?: { cityId: string; ctx: ReturnType<typeof userContext> }): Promise<Briefing> {
  const db = await getDb();
  const loading = known?.ctx ?? userContext(userId);
  const cityId = known?.cityId ?? (await loading).cityId;
  const l = local(now, getCity(cityId).timezone);
  const [ctx, rows, [{ n }], sources, weather] = await Promise.all([
    loading,
    db.query<any>(`select i.id, i.score, i.headline, i.action, i.decision, i.evidence, e.severity, e.category, w.spec -> 'scope' ->> 'type' as "watchScope"
      from insights i join events e on e.id = i.event_id join watches w on w.id = i.watch_id
      where i.user_id = $1 and i.cancelled_at is null and w.active and e.status = 'active' and (e.ends_at is null or e.ends_at > $2) and i.feedback is distinct from 'not_useful'`, [userId, now]),
    db.query<any>("select count(*)::int as n from events where city_id = $1 and status = 'active'", [cityId]),
    db.query<any>("select source, last_success_at from source_state where city_id = $1", [cityId]),
    conditions(cityId),
  ]);
  const names: Record<string, string> = { ttc: "TTC alerts", "toronto-roads": "road closures" };
  const sourcesDown = ESSENTIAL.filter((id) => {
    const s = sources.find((x: any) => x.source === id);
    return !s?.last_success_at || now.getTime() - new Date(s.last_success_at).getTime() > 60 * 60_000;
  }).map((id) => names[id]);
  const b = composeBriefing({ day: l.day, dow: l.dow, nowMin: l.minutes, commute: [...ctx.commutes.values()][0] ?? null, insights: rows, weather, checked: n, sourcesDown });
  if (persist) await db.query("insert into briefings (user_id, day, content) values ($1, $2, $3::text::jsonb) on conflict (user_id, day) do nothing", [userId, l.day, json(b)]);
  return b;
}

/** Users whose morning briefing is due: 45 minutes before they leave, or 07:30 without a commute. */
export async function dueBriefings(cityId: string, now = new Date()): Promise<string[]> {
  const db = await getDb();
  const tz = getCity(cityId).timezone;
  const l = local(now, tz);
  const rows = await db.query<any>(
    `select u.id, (select c.data from commutes c where c.user_id = u.id limit 1) as commute from users u
     where u.city_id = $1 and exists (select 1 from push_subscriptions p where p.user_id = u.id) and exists (select 1 from watches w where w.user_id = u.id and w.active)
       and not exists (select 1 from briefings b where b.user_id = u.id and b.day = $2::date)`, [cityId, l.day]);
  return rows.filter((r: any) => {
    const at = r.commute?.days?.includes(l.dow) ? mins(r.commute.departAt) - 45 : 450;
    return l.minutes >= at && now.getTime() < fromLocal(l.day, "12:00", tz).getTime();
  }).map((r: any) => r.id);
}
