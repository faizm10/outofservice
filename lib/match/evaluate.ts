import { getCity } from "@/lib/cities";
import { distM, inRing, overlapM, pointToLineM, type LonLat } from "@/lib/geo";
import { hoodByName } from "@/lib/plan/network";
import { planStreet, planTransit } from "@/lib/plan";
import { addDays, clock, firstOverlap, fromLocal, local, mins } from "@/lib/time";
import type { CityEvent, Commute, Decision, Itinerary, Leg, Reason, TimeWindow, WatchSpec } from "@/lib/types";

/**
 * The deterministic core: does this event intersect this person's life, how strongly, and what can they do?
 * Pure given the network files, so every rule here is covered by tests and evals.
 */
export interface Verdict {
  score: number;
  /** The most intrusive treatment allowed. The language model may lower it, never raise it. */
  ceiling: Decision;
  headline: string;
  body: string;
  action: string | null;
  reasons: Reason[];
  evidence: Evidence;
  deliverAfter: Date | null;
}
export interface Evidence {
  direction?: "outbound" | "inbound" | "both";
  leg?: string;
  hitStops?: string[];
  delaySec?: number;
  extraMinutes?: number;
  alternative?: string;
  distanceM?: number;
  nextAt?: string;
}
export interface Prefs { stepFree?: boolean }
interface Ctx { now: Date; cityId: string; commute?: Commute | null; prefs?: Prefs }

const HORIZON_DAYS = 7;
const SEV = [0.1, 0.3, 0.55, 0.8, 1];
const NOTIFY_AT = 0.5;
const DIGEST_AT = 0.15;

export const ceilingFor = (score: number): Decision => (score >= NOTIFY_AT ? "notify" : score >= DIGEST_AT ? "digest" : "suppress");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const duration = (sec: number) => (sec < 60 ? `${sec} seconds` : plural(Math.round(sec / 60), "minute"));

function commuteWindow(c: Commute, dir: "outbound" | "inbound"): TimeWindow {
  const start = mins(dir === "outbound" ? c.departAt : c.returnAt);
  return { days: c.days, start: clock(start - 10), end: clock(start + c[dir].minutes + 20) };
}

type Hit = { directness: number; leg: Leg; stops?: string[]; reason: Reason };

function transitHit(ev: CityEvent, leg: Leg, prefs: Prefs): Hit | null {
  const t = ev.transit!;
  if (!leg.route || !leg.stops) return null;
  const ends = [leg.stops[0], leg.stops[leg.stops.length - 1]];
  if (t.accessibilityOnly) {
    if (!prefs.stepFree) return null;
    const s = ends.find((x) => t.stops.includes(x.id));
    return s ? { directness: 1.6, leg, stops: [s.name], reason: { code: "station_access", text: `You use ${s.name} and asked for step-free access` } } : null;
  }
  if (t.routes.length && !t.routes.includes(leg.route)) return null;
  if (t.dir !== undefined && t.dir !== leg.dir) return null;
  if (!t.stops.length) return t.routes.length ? { directness: 1, leg, reason: { code: "route", text: `You ride ${leg.routeName}` } } : null;
  const on = leg.stops.filter((s) => t.stops.includes(s.id));
  // A stretch only affects you if you travel along it, not if you merely board at one end of it.
  if (on.length < Math.min(2, t.stops.length)) return null;
  const names = on.map((s) => s.name);
  return { directness: 1, leg, stops: names, reason: { code: "segment", text: names.length > 1 ? `You ride ${leg.routeName} between ${names[0]} and ${names.at(-1)}` : `Your ${leg.routeName} trip uses ${names[0]}` } };
}

const lineOf = (ev: CityEvent): LonLat[] => {
  const g = ev.geometry;
  return !g ? [] : g.type === "Point" ? [g.coordinates as LonLat] : g.type === "LineString" ? (g.coordinates as LonLat[]) : [];
};

function roadHit(ev: CityEvent, leg: Leg): Hit | null {
  const line = lineOf(ev);
  if (!line.length || leg.kind === "walk") return null;
  const surface = leg.kind === "transit" && leg.routeType !== 1;
  const closed = ev.tags.includes("closed");
  if (leg.kind === "transit" && !(surface && closed)) return null;
  if (line.length === 1) {
    if (pointToLineM(line[0], leg.geometry) > 18) return null;
  } else {
    const total = line.slice(1).reduce((s, p, i) => s + distM(line[i], p), 0);
    // Work on a cross street touches the route for a few metres. Require it to run along it.
    if (overlapM(line, leg.geometry, 18) < Math.min(45, total * 0.6)) return null;
  }
  return surface
    ? { directness: 0.35, leg, reason: { code: "road_on_route", text: `The ${leg.routeName} normally runs along this stretch` } }
    : { directness: closed ? 1 : 0.95, leg, reason: { code: "road_on_path", text: "It is on the streets you take" } };
}

function alternative(ev: CityEvent, c: Commute, dir: "outbound" | "inbound", hit: Hit, cityId: string): { text: string; extra: number; label: string } | null {
  const [a, b] = dir === "outbound" ? [c.from.at, c.to.at] : [c.to.at, c.from.at];
  const usual = c[dir];
  let alt: Itinerary | null = null;
  if (c.mode === "transit") {
    if (ev.category !== "transit" || ev.transit?.accessibilityOnly) return null;
    alt = planTransit(cityId, a, b, ev.transit!.stops.length > 1 ? { segment: { route: hit.leg.route!, stops: ev.transit!.stops, dir: ev.transit!.dir } } : { routes: [hit.leg.route!] });
  } else {
    const line = lineOf(ev);
    if (line.length) alt = planStreet(cityId, a, b, c.mode, [line]);
  }
  if (!alt || alt.label === usual.label && c.mode === "transit") return null;
  const extra = Math.max(0, alt.minutes - usual.minutes);
  if (extra > 40) return null;
  const how = c.mode === "transit" ? `Take ${alt.label}` : `Go ${alt.label}`;
  return { text: `${how} instead: ${extra ? `about ${plural(extra, "minute")} longer` : "about the same time"}.`, extra, label: alt.label };
}

function evaluateCommute(ev: CityEvent, c: Commute, ctx: Ctx): Verdict | null {
  const tz = getCity(ctx.cityId).timezone;
  const hits: { dir: "outbound" | "inbound"; hit: Hit; when: ReturnType<typeof firstOverlap> }[] = [];
  for (const dir of ["outbound", "inbound"] as const) {
    let best: Hit | null = null;
    if (ev.category === "weather") {
      const leg = c[dir].legs.reduce((a, b) => (b.minutes > a.minutes ? b : a));
      best = { directness: c.mode === "bike" ? 1.3 : 0.95, leg, reason: { code: "weather", text: c.mode === "bike" ? "You bike this trip" : "It covers your whole trip" } };
    } else
      for (const leg of c[dir].legs) {
        const h = ev.category === "transit" ? transitHit(ev, leg, ctx.prefs ?? {}) : ev.category === "road" ? roadHit(ev, leg) : null;
        if (h && (!best || h.directness > best.directness)) best = h;
      }
    if (best) hits.push({ dir, hit: best, when: firstOverlap(ev, [commuteWindow(c, dir)], ctx.now, HORIZON_DAYS, tz) });
  }
  if (!hits.length) return null;

  const live = hits.filter((h) => h.when).sort((a, b) => a.when!.at.getTime() - b.when!.at.getTime());
  const first = live[0] ?? hits[0];
  const reasons: Reason[] = [first.hit.reason];
  const direction = live.length === 2 ? "both" : first.dir;
  const evidence: Evidence = { direction, leg: first.hit.leg.routeName ?? first.hit.leg.streets?.[0], hitStops: first.hit.stops };
  const trip = direction === "both" ? "your commute" : direction === "outbound" ? `your trip to ${c.to.label}` : "your trip home";
  const base = { headline: headline(ev, trip), body: ev.summary, evidence, reasons };

  if (!live.length) {
    const s = ev.schedule?.[0];
    const starts = ev.startsAt && Date.parse(ev.startsAt) > ctx.now.getTime() + HORIZON_DAYS * 864e5;
    reasons.push({ code: "time_miss", text: starts ? `Starts ${ev.startsAt!.slice(0, 10)}, more than a week away` : s ? `Work hours are ${s.start} to ${s.end}, outside your travel times` : "Not in effect when you travel this week" });
    return { ...base, score: 0.05, ceiling: "suppress", action: null, deliverAfter: null };
  }
  const nextAt = first.when!.at;
  evidence.nextAt = nextAt.toISOString();
  reasons.push({ code: "time_hit", text: `In effect during your ${first.dir === "outbound" ? c.departAt : c.returnAt} trip` });

  const delay = ev.transit?.delaySec;
  if (delay !== undefined) {
    evidence.delaySec = delay;
    reasons.push({ code: "delay", text: `Adds about ${duration(delay)}, from the published zone length and speeds` });
    if (delay < 120) return { ...base, score: 0.08, ceiling: "suppress", action: null, deliverAfter: null };
  }
  const hoursAway = (nextAt.getTime() - ctx.now.getTime()) / 36e5;
  const score = Math.min(1, SEV[ev.severity] * first.hit.directness * (hoursAway <= 24 ? 1 : 0.92));
  const ceiling = ceilingFor(score);
  let action: string | null = null;
  if (ceiling !== "suppress") {
    const alt = ev.severity >= 2 ? alternative(ev, c, first.dir, first.hit, ctx.cityId) : null;
    if (alt) { action = alt.text; evidence.extraMinutes = alt.extra; evidence.alternative = alt.label; }
    else if (ev.category === "weather" && ev.severity >= 2) action = c.mode === "bike" ? "Consider leaving the bike at home for this trip." : "Allow extra time.";
    else if (ev.severity >= 3 && first.hit.directness >= 0.9) action = "No good way around it. Allow extra time.";
  }
  // Tell people when they can still act: an hour before leaving, not three days early.
  const lead = new Date(nextAt.getTime() - 50 * 60_000);
  return { ...base, score, ceiling, action, deliverAfter: ceiling === "notify" ? (lead > ctx.now ? lead : ctx.now) : null };
}

function headline(ev: CityEvent, where: string): string {
  const routes = ev.transit?.routes.map((r) => (r.length === 1 ? `Line ${r}` : r)).join("/");
  if (ev.category === "transit") {
    const what = ev.kind.toLowerCase();
    return routes ? `${routes} ${what} on ${where}` : `${ev.kind} on ${where}`;
  }
  if (ev.category === "weather") return ev.title.replace(/ for .*$/, "") + ` for ${where}`;
  return `${ev.title.split(",")[0]} on ${where}`;
}

const nearestM = (ev: CityEvent, p: LonLat): number => {
  const g = ev.geometry;
  if (!g) return Infinity;
  if (g.type === "Polygon" || g.type === "MultiPolygon") return 0; // PostGIS already tested containment
  if (g.type === "Point") return distM(g.coordinates as LonLat, p);
  if (g.type === "LineString") return pointToLineM(p, g.coordinates as LonLat[]);
  if (g.type === "MultiLineString") return Math.min(...g.coordinates.map((l) => pointToLineM(p, l as LonLat[])));
  if (g.type === "MultiPoint") return Math.min(...g.coordinates.map((q) => distM(q as LonLat, p)));
  return Infinity;
};

/** Whether any part of an event lies in a neighbourhood. Lines are tested at every vertex and midpoint. */
function inArea(ev: CityEvent, rings: LonLat[][]): boolean {
  const g = ev.geometry;
  if (!g) return false;
  if (g.type === "Polygon" || g.type === "MultiPolygon") return true; // PostGIS already tested the intersection
  const lines = g.type === "Point" ? [[g.coordinates]] : g.type === "MultiPoint" ? g.coordinates.map((c) => [c]) : g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
  return (lines as LonLat[][]).some((l) => l.some((p, i) => rings.some((r) => inRing(p, r) || (i > 0 && inRing([(p[0] + l[i - 1][0]) / 2, (p[1] + l[i - 1][1]) / 2], r)))));
}

/** Do not wake people for things that can wait until morning. */
export function afterQuietHours(now: Date, tz: string, severity: number): Date {
  const l = local(now, tz);
  if (severity >= 4 || (l.minutes >= 7 * 60 && l.minutes < 22 * 60)) return now;
  return fromLocal(l.minutes >= 22 * 60 ? addDays(l.day, 1) : l.day, "07:00", tz);
}

export function matchesKeywords(ev: CityEvent, keywords: string[]): string | null {
  const hay = `${ev.title} ${ev.summary} ${ev.kind} ${ev.tags.join(" ")}`.toLowerCase();
  return keywords.find((k) => hay.includes(k.toLowerCase())) ?? null;
}

export function evaluate(ev: CityEvent, spec: WatchSpec, ctx: Ctx): Verdict | null {
  if (!spec.categories.includes(ev.category) || ev.severity < spec.minSeverity) return null;
  if (ev.endsAt && Date.parse(ev.endsAt) <= ctx.now.getTime()) return null;
  const word = spec.keywords.length ? matchesKeywords(ev, spec.keywords) : null;
  if (spec.keywords.length && !word) return null;
  if (spec.scope.type === "commute") return ctx.commute ? evaluateCommute(ev, ctx.commute, ctx) : null;

  const tz = getCity(ctx.cityId).timezone;
  const reasons: Reason[] = [];
  const evidence: Evidence = {};
  let score = SEV[ev.severity];
  let head = ev.title;
  if (ev.transit?.accessibilityOnly && !ctx.prefs?.stepFree && !word) return null;

  if (spec.scope.type === "place") {
    const hood = spec.scope.area ? hoodByName(ctx.cityId, spec.scope.area) : undefined;
    if (hood && !inArea(ev, hood[1])) return null;
    const d = hood ? 0 : nearestM(ev, spec.scope.at);
    if (d > spec.scope.radiusM) return null;
    if (!hood) evidence.distanceM = Math.round(d / 10) * 10;
    reasons.push({ code: "near", text: hood ? `In ${spec.scope.label}` : evidence.distanceM === 0 ? `Covers ${spec.scope.label}` : `${evidence.distanceM! < 1000 ? `${evidence.distanceM} m` : `${(d / 1000).toFixed(1)} km`} from ${spec.scope.label}` });
    // Planning files and events are quiet by nature; asking to watch a place is what makes them matter.
    if (ev.category === "development") score = Math.max(score, ev.tags.includes("meeting") ? 0.7 : 0.3);
    if (ev.category === "event") score = Math.max(score, 0.25);
    score *= 1 - 0.4 * (d / spec.scope.radiusM);
    if (ev.category === "road" && ev.severity >= 2 && !hood && d <= 150) score = Math.max(score, 0.5);
  } else if (spec.scope.type === "routes") {
    const mine = spec.scope.routes;
    const r = ev.transit?.routes.find((x) => mine.includes(x));
    if (!r) return null;
    reasons.push({ code: "route", text: `You follow ${r.length === 1 ? `Line ${r}` : `the ${r}`}` });
    if (ev.transit?.delaySec !== undefined && ev.transit.delaySec < 120) {
      reasons.push({ code: "delay", text: `Adds about ${duration(ev.transit.delaySec)}` });
      return { score: 0.08, ceiling: "suppress", headline: head, body: ev.summary, action: null, reasons, evidence, deliverAfter: null };
    }
  } else if (!word && ev.severity < 3) return null;
  else reasons.push({ code: "city", text: "Affects much of the city" });

  if (word) { reasons.push({ code: "keyword", text: `Mentions “${word}”` }); score = Math.max(score, 0.35); }
  const starts = ev.startsAt ? Date.parse(ev.startsAt) : 0;
  if (starts > ctx.now.getTime() + 21 * 864e5) score *= 0.5;
  const meeting = ev.tags.find((t) => t.startsWith("meeting:"))?.slice(8);
  if (meeting) head = ev.title;
  score = Math.min(1, score);
  const ceiling = ceilingFor(score);
  return {
    score, ceiling, headline: head, body: ev.summary, reasons, evidence,
    action: meeting ? `You can attend and comment on ${meeting}. Check the application page for how to join.` : null,
    deliverAfter: ceiling === "notify" ? afterQuietHours(ctx.now, tz, ev.severity) : null,
  };
}
