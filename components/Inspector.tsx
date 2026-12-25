"use client";
import { useEffect, useState } from "react";
import type { LonLat } from "@/lib/geo";
import type { Vehicle } from "@/lib/live/vehicles";
import type { Category, Schedule } from "@/lib/types";
import { ago, api, clock12, hhmm12, LABEL, type Insight, type Me } from "./api";
import { useNow } from "./hooks";
import { Glyph, Icon, Problem } from "./icons";
import type { CityFeature, Selection } from "./map/engine";

interface Detail { id: string; category: Category; kind: string; title: string; summary: string; startsAt: string | null; endsAt: string | null; schedule: Schedule | null; url: string | null; sourceLabel: string; updatedAt: string; status: string; p: LonLat | null; hood: string | null; tags: string[]; today: [number, number][]; nearby: { id: string; category: Category; kind: string; title: string; m: number; p: LonLat }[] }
export interface RouteInfo { id: string; name: string; rapid: boolean; lines: { headsign: string; line: LonLat[] }[]; alerts: { id: string; kind: string; title: string; severity: number }[] }

const D = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const date = (s: string) => new Date(s).toLocaleDateString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", year: "numeric" });
const days = (d: number[]) => (d.length === 7 ? "Every day" : d.join() === "1,2,3,4,5" ? "Weekdays" : d.map((x) => D[x]).join(", "));
const CROWD = ["Reported as not busy", "Reported as not busy", "A few seats", "Standing room only", "Packed", "Full", "Not picking up"];

function useFetched<T>(path: string) {
  const [got, setGot] = useState<{ path: string; data?: T; error?: string } | null>(null);
  useEffect(() => { let on = true; api<T>(path).then((data) => on && setGot({ path, data }), (e: Error) => on && setGot({ path, error: e.message })); return () => { on = false; }; }, [path]);
  return got?.path === path ? got : null;
}

function Follow({ body, on, label, onDone }: { body: object; on: boolean; label: string; onDone(): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  if (on) return <p className="flex items-center gap-1.5 text-sm font-semibold text-clear"><Glyph i="check" size={16} />You’re following {label}</p>;
  return <div><button className="btn w-full" disabled={busy} onClick={() => { setBusy(true); setError(null); api("follow", "POST", body).then(onDone).catch((e: Error) => setError(e.message)).finally(() => setBusy(false)); }}>{busy ? "Checking what’s active…" : `Follow ${label}`}</button>{error && <Problem>{error}</Problem>}</div>;
}

function Row({ c, title, note, onClick }: { c: Category; title: string; note?: string; onClick(): void }) {
  return <li><button className="flex w-full items-start gap-2.5 rounded-lg py-1.5 text-left text-sm hover:underline" onClick={onClick}><Icon c={c} size={16} /><span className="min-w-0 flex-1 leading-snug">{title}</span>{note && <span className="shrink-0 text-soft">{note}</span>}</button></li>;
}

function EventView({ id, me, onSelect, onRefresh }: Common & { id: string }) {
  const got = useFetched<Detail>(`events/${encodeURIComponent(id)}`), now = useNow(30_000), e = got?.data;
  if (!e) return <p className="text-sm text-soft">{got?.error ?? "Loading…"}</p>;
  const mine: Insight | undefined = me?.insights.find((x) => x.event_id === id);
  const routes = e.tags.filter((t) => t.startsWith("route:")).map((t) => t.slice(6));
  const label = e.title.split(/[,:–]/)[0].slice(0, 56).trim();
  return (
    <>
      <p className="flex items-center gap-1.5 text-sm font-semibold"><Icon c={e.category} />{e.kind}{e.hood && <button className="font-normal text-soft underline decoration-line underline-offset-4" onClick={() => onSelect({ type: "hood", name: e.hood! })}>{e.hood}</button>}</p>
      <h2 className="mt-1.5 text-lg leading-snug font-bold text-balance">{e.title}</h2>
      {mine && <p className="mt-2 border-l-[3px] border-weather pl-2.5 text-sm"><strong>{mine.decision === "suppress" ? "Checked for you:" : "Affects you:"}</strong> {mine.reasons.map((r) => r.text).join(". ")}.{mine.action ? ` ${mine.action}` : ""}</p>}
      <div className="mt-3 text-sm">
        <p>{e.category === "development" ? e.startsAt && `Submitted ${date(e.startsAt)}` : [e.startsAt && date(e.startsAt), e.endsAt ? `to ${date(e.endsAt)}` : "no end date published"].filter(Boolean).join(" ")}</p>
        {e.schedule?.map((w, i) => <p key={i}>{days(w.days)}, {hhmm12(w.start)} to {hhmm12(w.end)}</p>)}
        {!!e.schedule?.length && <div className="relative mt-2 h-1.5 rounded-full bg-wash" role="img" aria-label={e.today.length ? `Today: ${e.today.map(([a, b]) => `${clock12(a)} to ${clock12(b)}`).join(", ")}` : "Not in effect today"}>{e.today.map(([a, b]) => <span key={a} className="absolute h-full rounded-full" style={{ left: `${a / 14.4}%`, width: `${(b - a) / 14.4}%`, background: `var(--${e.category})` }} />)}</div>}
      </div>
      {e.summary && <p className="mt-3 text-sm whitespace-pre-line text-soft">{e.summary.length > 500 ? `${e.summary.slice(0, 500).replace(/\s+\S*$/, "")}…` : e.summary}</p>}
      {!!routes.length && <div className="mt-3 flex flex-wrap gap-2">{routes.slice(0, 6).map((r) => <button key={r} className="flex items-center gap-1 rounded-lg border border-field px-2 py-1 text-sm font-semibold hover:bg-wash" onClick={() => onSelect({ type: "route", id: r })}><Glyph i="bus" size={14} />{r.length === 1 ? `Line ${r}` : r}</button>)}</div>}
      {!!e.nearby.length && <><h3 className="mt-4 text-sm font-bold">Within 500 m</h3><ul className="mt-0.5">{e.nearby.map((n) => <Row key={n.id} c={n.category} title={n.title} note={`${n.m} m`} onClick={() => onSelect({ type: "event", id: n.id }, n.p)} />)}</ul></>}
      {e.p && e.category !== "weather" && <div className="mt-4"><Follow body={{ at: e.p, label }} on={!!me?.watches.some((w) => w.spec.scope.type === "place" && w.spec.scope.label === label)} label="this spot" onDone={onRefresh} /></div>}
      <p className="mt-3 text-xs text-soft">{e.url ? <a className="link" href={e.url} target="_blank" rel="noreferrer">{e.sourceLabel}</a> : e.sourceLabel}. {e.status === "resolved" ? "No longer listed." : `Last changed ${ago(now - Date.parse(e.updatedAt))}.`}</p>
    </>
  );
}

function RouteView({ info, error, vehicle, me, onSelect, onRefresh }: Common & { info: RouteInfo | null; error?: string; vehicle: Vehicle | null }) {
  const now = useNow(1000);
  if (!info) return <p className="text-sm text-soft">{error ?? "Loading…"}</p>;
  const short = info.rapid ? `Line ${info.id}` : `the ${info.id}`;
  return (
    <>
      <p className="flex items-center gap-1.5 text-sm font-semibold"><Glyph i="bus" />{vehicle ? `Vehicle ${vehicle[0]}` : "TTC route"}</p>
      <h2 className="mt-1.5 text-lg leading-snug font-bold">{info.name}</h2>
      {vehicle && <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {vehicle[7] && <><dt className="text-soft">Next stop</dt><dd>{vehicle[7]}</dd></>}
        {vehicle[5] >= 0 && <><dt className="text-soft">Crowding</dt><dd>{CROWD[vehicle[5]]}</dd></>}
        <dt className="text-soft">Reported</dt><dd>{ago(now - vehicle[6] * 1000)}</dd>
      </dl>}
      {info.rapid && <p className="mt-2 text-sm text-soft">The TTC doesn’t publish live train positions, so none are shown.</p>}
      <h3 className="mt-4 text-sm font-bold">{info.alerts.length ? "Service alerts" : "No service alerts"}</h3>
      <ul className="mt-0.5">{info.alerts.map((a) => <Row key={a.id} c="transit" title={a.title} onClick={() => onSelect({ type: "event", id: a.id })} />)}</ul>
      <div className="mt-4"><Follow body={{ route: info.id }} on={!!me?.watches.some((w) => w.spec.scope.type === "routes" && w.spec.scope.routes.includes(info.id))} label={short} onDone={onRefresh} /></div>
    </>
  );
}

function HoodView({ name, inside, me, onSelect, onRefresh, onLayers }: Common & { name: string; inside: CityFeature[]; onLayers(c: Category[]): void }) {
  const cats = (["transit", "road", "development", "event"] as const).map((c) => [c, inside.filter((f) => f.properties.c === c)] as const);
  const top = [...inside].sort((a, b) => b.properties.s - a.properties.s).slice(0, 6);
  return (
    <>
      <p className="flex items-center gap-1.5 text-sm font-semibold"><Glyph i="area" />Neighbourhood</p>
      <h2 className="mt-1.5 text-lg leading-snug font-bold">{name}</h2>
      <ul className="mt-3 divide-y divide-line">{cats.map(([c, l]) => <li key={c}><button className="flex w-full items-center gap-2.5 py-2 text-left text-sm hover:underline disabled:no-underline disabled:opacity-60" disabled={!l.length} onClick={() => onLayers([c])}><Icon c={c} size={16} /><span className="flex-1">{LABEL[c]}</span><strong>{l.length}</strong></button></li>)}</ul>
      {!!top.length && <><h3 className="mt-4 text-sm font-bold">Most serious</h3><ul className="mt-0.5">{top.map((f) => <Row key={f.properties.id} c={f.properties.c} title={f.properties.t} onClick={() => onSelect({ type: "event", id: f.properties.id }, f.properties.p)} />)}</ul></>}
      <div className="mt-4"><Follow body={{ area: name }} on={!!me?.watches.some((w) => w.spec.scope.type === "place" && w.spec.scope.area === name)} label={name} onDone={onRefresh} /></div>
    </>
  );
}

interface Common { me: Me | null; onSelect(s: Selection, at?: LonLat): void; onRefresh(): void }
export function Inspector({ sel, route, routeError, vehicle, inside, onLayers, ...rest }: Common & { sel: NonNullable<Selection>; route: RouteInfo | null; routeError?: string; vehicle: Vehicle | null; inside: CityFeature[]; onLayers(c: Category[]): void }) {
  if (sel.type === "event") return <EventView id={sel.id} {...rest} />;
  if (sel.type === "hood") return <HoodView name={sel.name} inside={inside} onLayers={onLayers} {...rest} />;
  return <RouteView info={route} error={routeError} vehicle={sel.type === "vehicle" ? vehicle : null} {...rest} />;
}
