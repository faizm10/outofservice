"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MapCommand } from "@/lib/agent/protocol";
import { inRing, type LonLat } from "@/lib/geo";
import type { Vehicle } from "@/lib/live/vehicles";
import type { Category, Commute, Itinerary } from "@/lib/types";
import { AgentInput, AgentLog, AgentStatus, useAgent } from "./Agent";
import { api, LABEL, type Insight, type Me } from "./api";
import { useLive, useMedia, useNow, usePoll, useTheme, useVehicles, useWide, type Change } from "./hooks";
import { Glyph, Icon } from "./icons";
import { Inspector, type RouteInfo } from "./Inspector";
import type { CityEngine, CityFeature, Hoods, Selection } from "./map/engine";
import { Panel, Sheet } from "./Panel";
import { Settings } from "./Settings";
import { Setup } from "./Setup";
import { Timeline } from "./Timeline";
import { JustIn, Today } from "./Today";

interface MapData { day: string; midnight: number; since: number | null; features: CityFeature[] }
interface Trip { trip: Itinerary | null; ends: Pick<Commute, "from" | "to"> | null }
const LAYERS: Category[] = ["transit", "road", "development", "event"];
const UNION: LonLat = [-79.3806, 43.6453];
const NO_FEATURES: CityFeature[] = [];
// Fetched as soon as this file runs rather than after the first render.
const engineCode = typeof window === "undefined" ? null : import("./map/engine");
engineCode?.catch(() => {});
// Draws nothing. Rendering it on the server lists the map code in the HTML, so it downloads alongside the app instead of after it.
const MapCode = dynamic(() => import("./map/engine").then(() => ({ default: () => null })));

const coords = (g: GeoJSON.Geometry): LonLat[] => (g.type === "GeometryCollection" ? g.geometries.flatMap(coords) : g.type === "Point" ? [g.coordinates as LonLat] : (g.coordinates.flat(g.type === "MultiPolygon" ? 2 : g.type === "Polygon" || g.type === "MultiLineString" ? 1 : 0) as LonLat[]));

/** What the server sends: the same frame for either screen size, so nothing jumps when the app takes over. */
const Shell = ({ brand }: { brand: React.ReactNode }) => <>
  <div className="glass absolute top-0 left-0 w-[348px] rounded-[22px] px-4 pt-[17px] pb-4 max-[899px]:hidden">{brand}<p className="mt-5 text-sm text-soft">Checking the city…</p></div>
  <div className="glass absolute right-0 bottom-[118px] h-28 w-[348px] rounded-[22px] min-[1200px]:bottom-4 px-4 py-2.5 text-sm font-bold max-[899px]:hidden">City agent</div>
  <div className="glass absolute inset-x-0 bottom-4 mx-auto h-[90px] max-w-[760px] rounded-[22px] px-4 py-2.5 min-[1200px]:inset-x-[364px] max-[899px]:hidden"><p className="py-6 text-sm text-soft">Loading today…</p></div>
  <div className="glass absolute -inset-x-3 -bottom-3 h-[43dvh] rounded-t-3xl px-5 pt-8 min-[900px]:hidden">{brand}<p className="mt-5 text-sm text-soft">Checking the city…</p></div>
</>;

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [data, setData] = useState<MapData | null>(null);
  const [hoods, setHoods] = useState<Hoods | null>(null);
  const [offline, setOffline] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [view, setView] = useState<"home" | "commute" | "settings">("home");
  const [layers, setLayers] = useState<Category[]>(["transit", "road"]);
  const [vehiclesOn, setVehiclesOn] = useState(true);
  const [hoodsOn, setHoodsOn] = useState(false);
  const [sel, setSel] = useState<Selection>(null);
  const [byAgent, setByAgent] = useState(false);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [route, setRoute] = useState<{ id: string; info?: RouteInfo; error?: string } | null>(null);
  const [marked, setMarked] = useState<string[]>([]);
  const [preview, setPreview] = useState<Trip | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [toasts, setToasts] = useState<Change[]>([]);
  const [open, setOpen] = useState({ today: true, agent: false, detail: true });
  const [tab, setTab] = useState<"today" | "ask" | "day">("today");
  const [stop, setStop] = useState<0 | 1 | 2>(1);

  const [theme, toggleTheme] = useTheme();
  const still = useMedia("(prefers-reduced-motion: reduce)"), wide = useWide();
  const now = useNow(20_000);
  const box = useRef<HTMLDivElement>(null), bounds = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<CityEngine | null>(null);

  // ── Data ────────────────────────────────────────────────────────────
  const refresh = useCallback(() => api<Me | null>("me").then((m) => { setMe(m); setOffline(false); return m; }).catch(() => { setOffline(true); return null; }), []);
  const loadMap = useCallback((v = "") => api<MapData>(`map${v && `?v=${v}`}`).then(setData).catch(() => setOffline(true)), []);
  usePoll(() => void refresh(), 60_000);
  usePoll(() => void loadMap(), 120_000);
  const { recent, pulse, lost } = useLive((fresh) => {
    void loadMap(fresh[0].n);
    void refresh();
    setToasts((t) => [...fresh.filter((c) => (c.change === "created" && c.s >= 1) || c.escalated), ...t].slice(0, 3));
  });
  useEffect(() => { if (!toasts.length) return; const t = setTimeout(() => setToasts((x) => x.slice(0, -1)), 9000); return () => clearTimeout(t); }, [toasts]);

  // ── Selection and camera ────────────────────────────────────────────
  const features = data?.features ?? NO_FEATURES;
  const select = (s: Selection, p?: LonLat) => {
    setSel(s);
    setByAgent(false);
    setOpen((o) => ({ ...o, detail: true }));
    if (s && stop === 0) setStop(1);
    if (s?.type === "vehicle") setVehicle(engine?.vehicle(s.id) ?? null);
    if (s?.type === "hood") engine?.fitHood(s.name);
    const to = p ?? (s?.type === "event" ? features.find((f) => f.properties.id === s.id)?.properties.p : undefined);
    if (to && s?.type !== "hood") engine?.fly(to);
  };
  const onPick = useRef(select);
  useEffect(() => { onPick.current = select; });

  useEffect(() => {
    let dead = false, made: CityEngine | null = null;
    // Starting the map holds the browser for a moment, so let it draw the panels first.
    const painted = new Promise<void>((k) => {
      setTimeout(k, 600);
      try { new PerformanceObserver((l, o) => { if (l.getEntriesByName("first-contentful-paint").length) { o.disconnect(); k(); } }).observe({ type: "paint", buffered: true }); } catch { k(); }
    });
    void Promise.all([engineCode!, painted]).then(([{ CityEngine }]) => {
      if (dead || !box.current) return;
      made = new CityEngine(box.current, (document.documentElement.dataset.theme as "light" | "dark") || "light", matchMedia("(prefers-reduced-motion: reduce)").matches, {
        select: (s) => onPick.current(s), ready: () => { performance.mark("map-ready"); setMapError(null); }, fail: setMapError,
      });
      setEngine(made);
    }).catch(() => setMapError("The map couldn’t start. Your browser may have WebGL turned off."));
    return () => { dead = true; made?.destroy(); setEngine(null); };
  }, []);
  useEffect(() => {
    if (!engine) return;
    void api<Hoods>("neighbourhoods").then((h) => { setHoods(h); engine.setHoods(h); }).catch(() => {});
    void api<GeoJSON.FeatureCollection>("lines").then((l) => engine.setRapid(l)).catch(() => {});
  }, [engine]);

  const live = at === null;
  const nowMin = data ? Math.min(1439, Math.max(0, (now - data.midnight) / 60_000)) : 0, t = at ?? nowMin;
  const kept = useMemo(() => (me?.insights ?? []).filter((x) => x.decision !== "suppress"), [me]);
  const inEffect = useMemo(() => features.filter((f) => f.properties.x.some(([a, b]) => t >= a && t < b)), [features, t]);
  const nowCount = useMemo(() => features.filter((f) => f.properties.x.some(([a, b]) => nowMin >= a && nowMin < b)).length, [features, nowMin]);
  const shown = useMemo(() => {
    const m = new Map<string, 1 | 2>();
    const mine = new Set(kept.map((x) => x.event_id));
    for (const { properties: p } of inEffect) if (mine.has(p.id)) m.set(p.id, 2); else if (layers.includes(p.c)) m.set(p.id, 1);
    for (const id of marked) m.set(id, 2);
    if (sel?.type === "event") m.set(sel.id, 2);
    return m;
  }, [inEffect, kept, layers, marked, sel]);
  // Only what is genuinely new or serious pulses, and only while the map shows the present.
  const fresh = useMemo(() => new Set(live ? [...recent.filter((c) => c.change !== "resolved" && (c.change === "created" || c.escalated) && c.s >= 1 && now - Date.parse(c.at) < 30 * 60_000).map((c) => c.id), ...inEffect.filter((f) => f.properties.s >= 4).map((f) => f.properties.id), ...marked.slice(0, 12)] : []), [live, recent, inEffect, marked, now]);
  const selRoute = sel?.type === "route" ? sel.id : sel?.type === "vehicle" ? sel.route : null;

  const { count: vehicleCount, failed: vehiclesFailed } = useVehicles(live && !!engine && (vehiclesOn || !!selRoute), (list) => {
    engine?.setVehicles(list);
    if (sel?.type === "vehicle") { const v = list.find((x) => x[0] === sel.id); if (v) setVehicle(v); }
  });

  useEffect(() => engine?.setFeatures(features), [engine, features]);
  useEffect(() => engine?.setShown(shown, fresh), [engine, shown, fresh]);
  useEffect(() => engine?.setSelected(sel), [engine, sel]);
  useEffect(() => engine?.setFocus(!!selRoute || (!!(preview?.trip ?? me?.commute) && !marked.length && sel?.type !== "hood")), [engine, selRoute, preview, me, marked, sel]);
  useEffect(() => void engine?.setTheme(theme), [engine, theme]);
  useEffect(() => engine?.setVehicleFilter(!live ? "none" : selRoute ? [selRoute] : vehiclesOn ? null : "none"), [engine, live, selRoute, vehiclesOn]);
  useEffect(() => {
    const places = (me?.watches ?? []).flatMap((w) => (w.spec.scope.type === "place" ? [w.spec.scope] : []));
    engine?.setAreas(places.filter((s) => !s.area));
    engine?.setHoodStyle(hoodsOn, places.flatMap((s) => (s.area ? [s.area] : [])));
  }, [engine, me, hoodsOn, hoods]);
  useEffect(() => {
    const right = (sel && open.detail) || open.agent;
    engine?.setInsets(wide ? { top: 80, bottom: 170, left: open.today ? 430 : 60, right: right ? 420 : 80 } : { top: 80, bottom: Math.round(window.innerHeight * 0.45), left: 28, right: 28 });
  }, [engine, wide, open, sel]);

  useEffect(() => {
    if (!selRoute || !engine) { engine?.setLine([]); return; }
    let on = true;
    api<RouteInfo>(`routes/${selRoute}`).then((info) => {
      if (!on) return;
      setRoute({ id: selRoute, info });
      engine.setLine(info.lines.map((l) => l.line));
    }, (e: Error) => on && setRoute({ id: selRoute, error: e.message }));
    return () => { on = false; };
  }, [engine, selRoute]);
  const routeLine = sel?.type === "route" && route?.id === sel.id ? route.info : undefined;
  useEffect(() => { if (routeLine) engine?.fit(routeLine.lines.flatMap((l) => l.line)); }, [engine, routeLine]);

  // ── Your trip ───────────────────────────────────────────────────────
  const commute = me?.commute ?? null;
  const heading = me?.briefing.commute && commute && me.briefing.commute.label === `To ${commute.from.label}` && commute.from.label !== commute.to.label ? "inbound" : "outbound";
  const trip = commute?.[heading] ?? null;
  const tripShown = useMemo<Trip>(() => preview ?? { trip, ends: commute }, [preview, trip, commute]);
  const drawn = useRef<{ engine: CityEngine | null; key: string }>({ engine: null, key: "" });
  const fitTrip = useCallback((x: Trip, jump = false) => { const pts = x.trip?.legs.flatMap((l) => l.geometry) ?? []; if (pts.length) engine?.fit(pts, undefined, jump); else engine?.overview(jump); }, [engine]);
  useEffect(() => {
    if (!engine || me === undefined) return;
    const { trip: i, ends } = tripShown, key = i && ends ? `${ends.from.at}|${ends.to.at}|${i.label}|${i.minutes}` : "";
    if (drawn.current.engine === engine && drawn.current.key === key) return;
    const start = drawn.current.engine !== engine;
    drawn.current = { engine, key };
    engine.setTrip(i, ends, true);
    if (key || start) fitTrip(tripShown, start);
  }, [engine, me, tripShown, fitTrip]);

  // ── Agent ───────────────────────────────────────────────────────────
  // Layers the agent changes to show an answer go back to the person's own choice when the answer is dismissed.
  const own = useRef<Category[] | null>(null);
  const restore = () => { if (own.current) setLayers(own.current); own.current = null; };
  const pickLayers = (l: Category[]) => { own.current = null; setLayers(l); };
  const unmark = () => { setMarked([]); restore(); };
  const obey = (c: MapCommand) => {
    if (c.do === "fly") { setSel(null); engine?.fly(c.at, c.zoom); }
    if (c.do === "highlight") { setMarked(c.ids); if (c.at.length) engine?.fit(c.at); }
    if (c.do === "trip") { setSel(null); setPreview({ trip: c.trip, ends: c.ends }); }
    if (c.do === "route") { select({ type: "route", id: c.id }); setByAgent(true); }
    if (c.do === "area") { select({ type: "hood", name: c.name }); setByAgent(true); }
    if (c.do === "layers") { if (c.keep) own.current = null; else own.current ??= layers; setLayers(LAYERS.filter((l) => c.on.includes(l))); }
    if (c.do === "home") { setSel(null); unmark(); if (preview) setPreview(null); else fitTrip(tripShown); }
  };
  const agent = useAgent({
    centre: () => engine?.centre() ?? UNION, onMap: obey, onWatch: () => void refresh(),
    onNeedCommute: () => { setView("commute"); setOpen((o) => ({ ...o, today: true })); if (!wide) { setTab("today"); setStop(2); } },
  });
  const ask = (q: string) => { setOpen((o) => ({ ...o, agent: true })); setMarked([]); if (own.current) setLayers(own.current); if (!wide) { setTab("ask"); setStop(1); } void agent.ask(q); };
  const step = agent.turns.at(-1)?.steps.findLast((s) => s.state === "run")?.label;
  const status = <AgentStatus busy={agent.busy} step={step} pulse={pulse} watches={me?.watches.length ?? 0} lost={lost || offline} />;

  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") setSel(null); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);
  const openInsight = (x: Insight) => { const next = openId === x.id ? null : x.id; setOpenId(next); if (next) select(x.category === "weather" ? null : { type: "event", id: x.event_id }, x.at ?? undefined); };
  const linked = useRef(false);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("insight");
    if (linked.current || !id || !me || !engine) return;
    linked.current = true;
    const x = me.insights.find((i) => i.id === id);
    if (x) setTimeout(() => { setOpenId(x.id); if (x.category !== "weather") onPick.current({ type: "event", id: x.event_id }, x.at ?? undefined); }, 0);
  }, [me, engine]);

  // ── Views ───────────────────────────────────────────────────────────
  const editing = view === "commute" || (!!me === false && me !== undefined && view === "home") || (!!me && !me.watches.length && view === "home");
  const onSelect = select, onRefresh = () => void refresh();
  const today = me === undefined ? <p className="text-sm text-soft">{offline ? "Can’t reach the server. Trying again." : "Checking the city…"}</p>
    : view === "settings" && me ? <Settings me={me} onChanged={onRefresh} onClose={() => setView("home")} />
    : editing ? <>
        <h2 className="text-[25px] leading-[1.15] font-extrabold tracking-tight text-balance">{commute ? "Change your commute" : "What’s in your way today?"}</h2>
        {!commute && <p className="mt-2 text-[15px] text-soft">{data ? `${nowCount.toLocaleString("en-CA")} things are in effect across Toronto right now. ` : ""}Tell me your trip and I’ll watch for the few that matter to you.</p>}
        <div className="mt-4"><Setup commute={commute} stepFree={!!me?.settings.stepFree} onPreview={(i, ends) => setPreview({ trip: i, ends })} onSaved={() => { setPreview(null); setView("home"); void refresh(); }} onCancel={commute || me?.watches.length ? () => { setPreview(null); setView("home"); } : undefined} /></div>
        {!commute && <JustIn recent={recent} onSelect={onSelect} />}
      </>
    : me && <Today me={me} trip={trip} heading={heading} openId={openId} onOpen={openInsight} recent={recent} onSelect={onSelect} onEdit={() => setView("commute")} onChanged={onRefresh} />;

  const inside = useMemo(() => {
    const h = sel?.type === "hood" ? hoods?.features.find((f) => f.properties.name === sel.name) : undefined;
    return h ? inEffect.filter((f) => coords(f.geometry).some((p) => h.geometry.coordinates.some((r) => inRing(p, r[0])))) : NO_FEATURES;
  }, [sel, hoods, inEffect]);
  const detail = sel && <Inspector sel={sel} route={route && route.id === selRoute ? route.info ?? null : null} routeError={route && route.id === selRoute ? route.error : undefined} vehicle={vehicle} inside={inside} me={me ?? null} onSelect={onSelect} onRefresh={onRefresh} onLayers={pickLayers} />;
  // On a phone there is one sheet, and the agent's answer matters more than the details of what it pointed at.
  const detailed = sel && !(byAgent && tab === "ask");
  const close = <button aria-label="Close details" className="rounded-lg p-2 text-soft hover:text-ink" onClick={() => { setSel(null); if (!marked.length) restore(); }}><Glyph i="close" size={16} /></button>;

  const dow = data ? new Date(`${data.day}T12:00:00Z`).getUTCDay() : -1;
  const timeline = data && <Timeline features={features} now={nowMin} at={at} onAt={setAt} playing={playing} onPlay={setPlaying} trips={commute?.days.includes(dow) ? [commute.departAt, commute.returnAt] : []} recordedFrom={data.since ? (data.since - data.midnight) / 60_000 : 0} />;

  const counts = useMemo(() => { const c: Partial<Record<Category, number>> = {}; for (const f of inEffect) c[f.properties.c] = (c[f.properties.c] ?? 0) + 1; return c; }, [inEffect]);
  const chip = (on: boolean) => `flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm max-[1360px]:px-2 font-semibold transition-colors ${on ? "bg-raised text-ink" : "text-faint hover:text-ink"}`;
  const layerBar = (
    <div role="group" aria-label="Map layers" className="glass pointer-events-auto flex max-w-full gap-0.5 overflow-x-auto rounded-full p-1 [scrollbar-width:none]">
      {LAYERS.map((l) => { const on = layers.includes(l); return <button key={l} aria-pressed={on} className={chip(on)} onClick={() => pickLayers(on ? layers.filter((x) => x !== l) : [...layers, l])}><span className={on ? "" : "opacity-45 grayscale"}><Icon c={l} size={16} /></span>{LABEL[l]}<span className="font-normal text-soft">{counts[l] ?? 0}</span></button>; })}
      <button aria-pressed={vehiclesOn} title="Buses and streetcars, as reported by the TTC. Train positions aren’t published." className={chip(vehiclesOn)} onClick={() => setVehiclesOn(!vehiclesOn)}><Glyph i="bus" size={16} />Vehicles<span className="font-normal text-soft">{!live ? "live only" : vehiclesFailed ? "no signal" : vehiclesOn ? vehicleCount?.toLocaleString("en-CA") ?? "" : ""}</span></button>
      <button aria-pressed={hoodsOn} className={chip(hoodsOn)} onClick={() => setHoodsOn(!hoodsOn)}><Glyph i="area" size={16} />Areas</button>
    </div>
  );
  const tool = "rounded-full p-2 text-soft hover:text-ink";
  const tools = (
    <div className="glass pointer-events-auto flex shrink-0 rounded-full p-1">
      {wide && <><button aria-label="Zoom in" className={tool} onClick={() => engine?.zoom(1)}><Glyph i="plus" /></button><button aria-label="Zoom out" className={tool} onClick={() => engine?.zoom(-1)}><Glyph i="minus" /></button><button aria-label="Tilt the map" className={tool} onClick={() => engine?.tilt()}><Glyph i="tilt" /></button></>}
      <button aria-label={theme === "dark" ? "Use light mode" : "Use dark mode"} className={tool} onClick={toggleTheme}><Glyph i={theme === "dark" ? "sun" : "moon"} /></button>
      {me && <button aria-label="Settings" className={tool} onClick={() => { setView(view === "settings" ? "home" : "settings"); setOpen((o) => ({ ...o, today: true })); setTab("today"); setSel(null); if (stop === 0) setStop(1); }}><Glyph i="gear" /></button>}
    </div>
  );
  const notes = (
    <div className="flex flex-col items-center gap-2">
      {(mapError || offline) && <p role="alert" className="glass pointer-events-auto rounded-full px-4 py-2 text-sm">{mapError ?? "Can’t reach the server. What you see may be out of date."}</p>}
      {!!marked.length && <button className="glass pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold" onClick={unmark}>{marked.length} highlighted by the agent<Glyph i="close" size={14} /></button>}
      {preview && !editing && <button className="glass pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold" onClick={() => setPreview(null)}>Showing {preview.trip?.label ?? "a trip"}<Glyph i="close" size={14} /></button>}
      <div aria-live="polite" className="flex w-full flex-col items-center gap-2"><AnimatePresence initial={false}>{toasts.map((c) => (
        <motion.button key={c.n} layout initial={{ opacity: 0, y: -14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.25 }} className="glass pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-2xl px-4 py-3 text-left text-sm" onClick={() => { setAt(null); setToasts((x) => x.filter((y) => y.n !== c.n)); select({ type: "event", id: c.id }, c.p ?? undefined); }}>
          <Icon c={c.c} /><span className="min-w-0"><span className="block font-bold">{c.escalated ? "Got worse" : `New: ${c.k}`}</span><span className="line-clamp-2">{c.t}</span></span>
        </motion.button>))}</AnimatePresence></div>
    </div>
  );
  const brand = <h1 className="shrink-0 text-[15px] font-extrabold tracking-tight whitespace-nowrap"><svg className="mr-1.5 inline -translate-y-px text-you" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2 12h4l3-8 5 16 3-8h5" /></svg>CityPulse <span className="font-normal text-soft">Toronto</span></h1>;

  return (
    <MotionConfig reducedMotion={still ? "always" : "user"}>
      <div className="fixed inset-0 overflow-hidden">
        <MapCode />
        <main aria-label="Live map of Toronto" className="absolute inset-0 bg-ground"><div ref={box} className="h-full w-full" /></main>
        <div ref={bounds} className="pointer-events-none absolute inset-3 z-10">
          {wide === null ? <Shell brand={brand} /> : wide ? <>
            <Panel title={brand} label="Your day" bounds={bounds} open={open.today} onOpen={(o) => setOpen({ ...open, today: o })} className="top-0 left-0 max-h-[calc(100dvh-150px)] w-[348px] min-[1200px]:max-h-[calc(100dvh-40px)]" page={editing ? "edit" : view}>{today}</Panel>
            <div className="absolute top-0 right-0 left-[364px] flex items-start justify-between gap-3">{layerBar}{tools}</div>
            <div className="absolute top-14 right-[364px] left-[364px]">{notes}</div>
            {sel && <Panel key="detail" title={<span className="text-sm font-bold">Details</span>} label="Details" bounds={bounds} open={open.detail} onOpen={(o) => setOpen({ ...open, detail: o })} actions={close} className={`top-14 right-0 w-[348px] ${open.agent ? "max-h-[calc(50dvh-112px)]" : "max-h-[calc(100dvh-336px)]"}`} page={JSON.stringify(sel)}><div className="rise">{detail}</div></Panel>}
            <Panel title={<><span className="block text-sm font-bold">City agent</span>{status}</>} label="City agent" bounds={bounds} open={open.agent} onOpen={(o) => setOpen({ ...open, agent: o })} className={`right-0 bottom-[118px] w-[348px] min-[1200px]:bottom-4 ${sel ? "max-h-[calc(50dvh-112px)]" : "max-h-[calc(100dvh-224px)]"}`} footer={<AgentInput busy={agent.busy} ask={ask} />}><AgentLog {...agent} ask={ask} /></Panel>
            <section aria-label="Timeline" className="glass pointer-events-auto absolute inset-x-0 bottom-4 mx-auto max-w-[760px] rounded-[22px] py-2.5 pr-5 pl-3 min-[1200px]:inset-x-[364px]">{timeline ?? <p className="py-6 text-sm text-soft">Loading today…</p>}</section>
          </> : <>
            <div className="flex items-start justify-between gap-2"><div className="min-w-0 flex-1">{layerBar}</div>{tools}</div>
            <div className="mt-2">{notes}</div>
          </>}
        </div>
        {wide === false && <div className="pointer-events-none absolute inset-0 z-20"><Sheet label="CityPulse" page={detailed ? JSON.stringify(sel) : tab + (editing ? "edit" : view)} stop={stop} onStop={setStop} header={detailed
          ? <div className="flex items-center justify-between pb-1"><span className="text-sm font-bold">Details</span>{close}</div>
          : <><div className="flex items-center gap-3">{brand}<div className="ml-auto min-w-0">{status}</div></div>
              <div role="tablist" aria-label="Panels" className="mt-1.5 mb-3 flex rounded-full bg-wash p-1 text-sm font-semibold">{([["today", "Today"], ["ask", "Ask"], ["day", "Timeline"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`flex-1 rounded-full py-1.5 ${tab === k ? "bg-ink text-onink" : "text-soft"}`} onClick={() => { setTab(k); if (stop === 0) setStop(1); }}>{l}</button>)}</div></>}>
          <div>{detailed ? detail : tab === "today" ? today : tab === "ask" ? <><AgentInput busy={agent.busy} ask={ask} onFocus={() => setStop(2)} /><div className="mt-3"><AgentLog {...agent} ask={ask} /></div></> : timeline}</div>
        </Sheet></div>}
      </div>
    </MotionConfig>
  );
}
