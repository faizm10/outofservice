import type { Schedule, TimeWindow } from "@/lib/types";

const fmt = new Map<string, Intl.DateTimeFormat>();
function parts(d: Date, tz: string) {
  let f = fmt.get(tz);
  if (!f) fmt.set(tz, (f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })));
  return Object.fromEntries(f.formatToParts(d).map((p) => [p.type, +p.value])) as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
}

export function local(d: Date, tz: string) {
  const p = parts(d, tz);
  return {
    day: `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`,
    dow: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay(),
    minutes: p.hour * 60 + p.minute,
  };
}

/** Local wall-clock time to an instant, correct across DST. */
export function fromLocal(day: string, hhmm: string, tz: string): Date {
  const [y, mo, d] = day.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let t = want;
  for (let i = 0; i < 2; i++) {
    const p = parts(new Date(t), tz);
    t += want - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return new Date(t);
}

export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const mins = (hhmm: string) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);
export const clock = (m: number) => `${String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, "0")}:${String(((m % 1440) + 1440) % 60).padStart(2, "0")}`;

type Span = [number, number];
/** Expand local weekly windows into real intervals between two instants. */
export function expand(schedule: Schedule, from: Date, to: Date, tz: string): Span[] {
  const out: Span[] = [];
  let day = addDays(local(from, tz).day, -1);
  const last = local(to, tz).day;
  for (let i = 0; day <= last && i < 40; i++, day = addDays(day, 1)) {
    const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
    for (const w of schedule) {
      if (!w.days.includes(dow)) continue;
      const s = fromLocal(day, w.start, tz).getTime();
      const e = fromLocal(mins(w.end) <= mins(w.start) ? addDays(day, 1) : day, w.end, tz).getTime();
      if (e > from.getTime() && s < to.getTime()) out.push([Math.max(s, from.getTime()), Math.min(e, to.getTime())]);
    }
  }
  return out;
}

/** When an event is in effect on one local day, as [start, end] minutes after midnight. */
export function daySpans(ev: { startsAt: string | null; endsAt: string | null; schedule: Schedule | null }, day: string, tz: string, memo?: Map<string, Span[]>): Span[] {
  const a = fromLocal(day, "00:00", tz).getTime(), b = fromLocal(addDays(day, 1), "00:00", tz).getTime();
  const from = Math.max(a, ev.startsAt ? Date.parse(ev.startsAt) : a), to = Math.min(b, ev.endsAt ? Date.parse(ev.endsAt) : b);
  if (from >= to) return [];
  let windows: Span[] = [[a, b]];
  if (ev.schedule?.length) {
    const key = JSON.stringify(ev.schedule);
    windows = memo?.get(key) ?? expand(ev.schedule, new Date(a), new Date(b), tz);
    memo?.set(key, windows);
  }
  return windows.map(([s, e]): Span => [Math.round((Math.max(s, from) - a) / 60000), Math.round((Math.min(e, to) - a) / 60000)]).filter(([s, e]) => e > s);
}

/** First moment an event is in effect during any of the user's windows, within the horizon. */
export function firstOverlap(
  ev: { startsAt: string | null; endsAt: string | null; schedule: Schedule | null },
  windows: TimeWindow[], now: Date, horizonDays: number, tz: string,
): { at: Date; minutes: number } | null {
  const from = new Date(Math.max(now.getTime(), ev.startsAt ? Date.parse(ev.startsAt) : 0));
  const to = new Date(Math.min(now.getTime() + horizonDays * 864e5, ev.endsAt ? Date.parse(ev.endsAt) : Infinity));
  if (from >= to) return null;
  const mine: Span[] = windows.length ? expand(windows, from, to, tz) : [[from.getTime(), to.getTime()]];
  const theirs: Span[] = ev.schedule?.length ? expand(ev.schedule, from, to, tz) : [[from.getTime(), to.getTime()]];
  let best: { at: Date; minutes: number } | null = null;
  for (const [a, b] of mine) for (const [c, d] of theirs) {
    const s = Math.max(a, c), e = Math.min(b, d);
    if (e - s >= 60_000 && (!best || s < best.at.getTime())) best = { at: new Date(s), minutes: Math.round((e - s) / 60_000) };
  }
  return best;
}
