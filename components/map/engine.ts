import * as gl from "maplibre-gl";
import { distM, inRing, lineLengthM, type LonLat } from "@/lib/geo";
import type { Vehicle } from "@/lib/live/vehicles";
import type { Category, Itinerary, Place } from "@/lib/types";
import { ICON_PATH } from "../icons";
import { COLORS, INK, isLabel, loadStyle, type Theme } from "./theme";

// Bundlers cannot follow the library's own worker lookup, so it is served as a static file (scripts/sync-map-worker.mjs).
if (typeof window !== "undefined") gl.setWorkerUrl(`/maplibre-gl-worker.mjs?v=${gl.getVersion()}`);

export interface CityFeature { type: "Feature"; geometry: GeoJSON.Geometry; properties: { id: string; c: Category; k: string; s: number; t: string; x: [number, number][]; r: 0 | 1; p: LonLat } }
export type Selection = { type: "event"; id: string } | { type: "vehicle"; id: string; route: string } | { type: "route"; id: string } | { type: "hood"; name: string } | null;
export interface Hoods { features: { properties: { name: string }; geometry: { coordinates: LonLat[][][] } }[] }

type FC = GeoJSON.FeatureCollection;
const EMPTY: FC = { type: "FeatureCollection", features: [] };
const point = (at: LonLat, properties: object = {}): GeoJSON.Feature => ({ type: "Feature", properties: { ...properties }, geometry: { type: "Point", coordinates: at } });
const line = (l: LonLat[], properties: object = {}): GeoJSON.Feature => ({ type: "Feature", properties: { ...properties }, geometry: { type: "LineString", coordinates: l } });
const fc = (features: GeoJSON.Feature[]): FC => ({ type: "FeatureCollection", features });
const circle = ([lon, lat]: LonLat, r: number): LonLat[] => Array.from({ length: 65 }, (_, i) => { const a = (i / 64) * 2 * Math.PI; return [lon + (r * Math.cos(a)) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (r * Math.sin(a)) / 110540]; });
const SOURCES = ["hoods", "areas", "rapid", "line", "trip", "flow", "lines", "vehicles", "pulse", "points", "ends"];
const DETAIL_ZOOM = 13.4;

interface Moving { v: Vehicle; from: LonLat; to: LonLat; t0: number; ms: number }

/** Owns the map. React hands it state; it decides what to redraw and when. */
export class CityEngine {
  readonly map: gl.Map;
  private ready = false;
  private dead = false;
  private raf = 0;
  private last = { pulse: 0, vehicles: 0, flow: 0 };
  private features: CityFeature[] = [];
  private byId = new Map<string, CityFeature>();
  private shown = new Map<string, 1 | 2>();
  private applied = new Map<string, 1 | 2>();
  private fresh = new Set<string>();
  private selected: Selection = null;
  private moving = new Map<string, Moving>();
  private vehicleRoutes: string[] | null | "none" = "none";
  private hoods: Hoods | null = null;
  private data: Record<string, FC> = {};
  private hover: string | null = null;
  private hoodsOn = false;
  private followed: string[] = [];
  private tripAnim: { legs: { l: LonLat[]; walk: boolean }[]; start: number; len: number } | null = null;

  constructor(private box: HTMLElement, private theme: Theme, private still: boolean, private on: { select(s: Selection, at?: { x: number; y: number }): void; ready(): void; fail(m: string): void }) {
    this.map = new gl.Map({
      container: box, style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": theme === "dark" ? "#131d26" : "#eef1f1" } }] },
      center: [-79.385, 43.68], zoom: 10.8, minZoom: 9.2, maxZoom: 18, maxPitch: 65, maxBounds: [[-80.3, 43.2], [-78.5, 44.25]], fadeDuration: 150,
      attributionControl: false,
    });
    this.map.addControl(new gl.AttributionControl({ compact: true, customAttribution: "Contains information licensed under the Open Government Licence – Toronto, and data from the TTC and Environment and Climate Change Canada" }), "bottom-right");
    // Credits show first, then fold into their button.
    setTimeout(() => { const c = box.querySelector(".maplibregl-ctrl-attrib"); c?.classList.remove("maplibregl-compact-show"); c?.removeAttribute("open"); }, 8000);
    this.map.on("style.load", () => this.build());
    this.map.on("click", (e) => this.click(e));
    this.map.on("mousemove", (e) => this.move(e));
    this.map.on("moveend", () => { this.last.vehicles = 0; this.applyFocus(); });
    void this.setTheme(theme);
    const loop = (t: number) => { if (this.dead) return; if (!document.hidden) this.tick(t); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  destroy() { this.dead = true; cancelAnimationFrame(this.raf); this.map.remove(); }

  private asked: Theme | null = null;
  async setTheme(theme: Theme) {
    if (this.asked === theme) return;
    this.asked = this.theme = theme;
    try {
      const style = await loadStyle(theme);
      if (this.dead || this.theme !== theme) return;
      this.ready = false;
      this.map.setStyle(style, { diff: false });
    } catch (e) { this.asked = null; this.on.fail((e as Error).message); }
  }

  // ── Layers ────────────────────────────────────────────────────────────

  private build() {
    const m = this.map;
    if (!m.getLayer("water")) return; // the placeholder style
    const C = COLORS[this.theme], K = INK[this.theme];
    const cat: gl.ExpressionSpecification = ["match", ["get", "c"], "transit", C.transit, "road", C.road, "development", C.development, "event", C.event, C.weather];
    const v: gl.ExpressionSpecification = ["coalesce", ["feature-state", "v"], 0];
    // Zoomed out, only what matters most. Layers a person turns on for browsing always show.
    const vis = (min: number, o: number) => ["case", ["==", v, 2], 1, ["all", ["==", v, 1], ["any", [">=", ["get", "s"], min], ["in", ["get", "c"], ["literal", ["development", "event"]]]]], o, 0];
    const fade = (o: number) => ["step", ["zoom"], vis(2, o), 12, vis(1, o), 13.2, vis(0, o)] as unknown as gl.ExpressionSpecification;
    const is2: gl.ExpressionSpecification = ["==", v, 2];
    this.quiet = [["lines", "line-opacity", fade, 0.5], ["points", "circle-opacity", fade, 0.95], ["points", "circle-stroke-opacity", fade, 0.95], ["icons", "icon-opacity", fade, 1]];
    const round = { "line-cap": "round", "line-join": "round" } as const;

    for (const id of SOURCES) m.addSource(id, { type: "geojson", data: this.data[id] ?? EMPTY, ...(id === "points" || id === "lines" ? { promoteId: "id" } : {}), ...(id === "hoods" ? { promoteId: "name" } : {}) });
    this.images();
    const below = m.getStyle().layers.find(isLabel)?.id;
    m.addLayer({ id: "hood-fill", type: "fill", source: "hoods", paint: { "fill-color": K.ink, "fill-opacity": ["case", ["boolean", ["feature-state", "sel"], false], 0.09, ["boolean", ["feature-state", "hover"], false], 0.06, 0] } }, below);
    m.addLayer({ id: "hood-line", type: "line", source: "hoods", paint: { "line-color": K.ink, "line-width": ["case", ["boolean", ["feature-state", "sel"], false], 2.2, ["boolean", ["feature-state", "own"], false], 1.6, 0.8], "line-opacity": ["case", ["boolean", ["feature-state", "sel"], false], 0.9, ["boolean", ["feature-state", "own"], false], 0.55, ["boolean", ["feature-state", "hover"], false], 0.45, ["boolean", ["feature-state", "all"], false], 0.2, 0] } }, below);
    m.addLayer({ id: "rapid", type: "line", source: "rapid", layout: round, paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.4, 15, 4], "line-opacity": this.theme === "dark" ? 0.85 : 0.6 } }, below);
    m.addLayer({ id: "areas", type: "line", source: "areas", paint: { "line-color": K.ink, "line-width": 1.4, "line-dasharray": [2, 2], "line-opacity": 0.6 } }, below);
    m.addLayer({ id: "lines", type: "line", source: "lines", layout: round, paint: { "line-color": cat, "line-opacity": fade(0.5), "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.4, 13, 2.4, 15, 5] } });
    m.addLayer({ id: "line", type: "line", source: "line", layout: round, paint: { "line-color": K.trip, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3, 15, 6], "line-opacity": 0.75 } });
    m.addLayer({ id: "trip-glow", type: "line", source: "trip", layout: round, paint: { "line-color": K.trip, "line-width": 18, "line-blur": 14, "line-opacity": 0.5 } });
    m.addLayer({ id: "trip", type: "line", source: "trip", layout: round, filter: ["!", ["get", "walk"]], paint: { "line-color": K.trip, "line-width": 5.5 } });
    m.addLayer({ id: "trip-walk", type: "line", source: "trip", filter: ["get", "walk"], paint: { "line-color": K.trip, "line-width": 3.2, "line-dasharray": [0.7, 1.3] } });
    m.addLayer({ id: "lines-yours", type: "line", source: "lines", layout: round, paint: { "line-color": cat, "line-opacity": ["case", is2, 0.95, 0], "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2.6, 15, 7] } });
    m.addLayer({ id: "flow", type: "circle", source: "flow", paint: { "circle-color": "#ffffff", "circle-radius": 1.9, "circle-pitch-alignment": "map" } });
    m.addLayer({ id: "heading", type: "symbol", source: "vehicles", minzoom: DETAIL_ZOOM, layout: { "icon-image": "heading", "icon-rotate": ["get", "b"], "icon-rotation-alignment": "map", "icon-pitch-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": 0.5 } });
    m.addLayer({ id: "vehicles", type: "circle", source: "vehicles", paint: { "circle-color": K.vehicle, "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, ["case", ["get", "big"], 4.5, 1], DETAIL_ZOOM - 0.1, ["case", ["get", "big"], 7, 2.4], DETAIL_ZOOM, 9.5, 16, 12], "circle-opacity": ["interpolate", ["linear"], ["zoom"], 10, ["case", ["get", "big"], 1, 0.4], 13, ["case", ["get", "big"], 1, 0.6], DETAIL_ZOOM, 1], "circle-stroke-color": ["case", ["get", "sel"], C.transit, K.halo], "circle-stroke-width": ["step", ["zoom"], ["case", ["get", "sel"], 3, ["get", "big"], 1.6, 0], DETAIL_ZOOM, ["case", ["get", "sel"], 3, 1.2]] } });
    m.addLayer({ id: "vehicle-route", type: "symbol", source: "vehicles", minzoom: DETAIL_ZOOM, layout: { "text-field": ["get", "route"], "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], DETAIL_ZOOM, 9, 16, 11], "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": K.onVehicle } });
    m.addLayer({ id: "pulse", type: "circle", source: "pulse", paint: { "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": cat, "circle-stroke-width": 2, "circle-radius": 12, "circle-stroke-opacity": this.still ? 0.7 : 0 } });
    m.addLayer({ id: "glow", type: "circle", source: "points", maxzoom: 13.6, paint: { "circle-color": cat, "circle-blur": 1, "circle-radius": ["+", 8, ["*", 3, ["get", "s"]]], "circle-opacity": ["case", is2, 0.5, 0] } });
    m.addLayer({ id: "points", type: "circle", source: "points", paint: { "circle-color": cat, "circle-opacity": fade(0.95), "circle-stroke-opacity": fade(0.95), "circle-stroke-color": ["case", ["boolean", ["feature-state", "sel"], false], K.ink, K.halo], "circle-stroke-width": ["case", ["boolean", ["feature-state", "sel"], false], 3, 1.2], "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, ["+", 1.6, ["*", 0.7, ["get", "s"]]], 13, ["+", 2.6, ["get", "s"]], 13.6, 9, 14, 11, 17, 14] } });
    m.addLayer({ id: "icons", type: "symbol", source: "points", minzoom: 13.6, layout: { "icon-image": ["concat", "cat-", ["get", "c"]], "icon-size": 0.29, "icon-allow-overlap": true, "icon-ignore-placement": true }, paint: { "icon-opacity": fade(1) } });
    m.addLayer({ id: "ends", type: "circle", source: "ends", paint: { "circle-color": "#ffffff", "circle-radius": 4.5, "circle-stroke-width": 4.5, "circle-stroke-color": K.trip } });
    m.addLayer({ id: "end-names", type: "symbol", source: "ends", layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, 1.2], "text-anchor": "top", "text-max-width": 9 }, paint: { "text-color": K.ink, "text-halo-color": K.halo, "text-halo-width": 2 } });

    this.ready = true;
    this.applied.clear();
    this.applyShown();
    this.applyHoods();
    this.markSelected(null, this.selected);
    this.applyFocus();
    this.on.ready();
    const drawn = () => { if (!m.isSourceLoaded("openmaptiles")) return; m.off("render", drawn); performance.mark("map-drawn"); };
    m.on("render", drawn);
  }

  private images() {
    const draw = (id: string, size: number, fn: (c: CanvasRenderingContext2D) => void) => {
      const el = document.createElement("canvas"); el.width = el.height = size;
      const c = el.getContext("2d")!; fn(c);
      if (!this.map.hasImage(id)) this.map.addImage(id, c.getImageData(0, 0, size, size));
    };
    for (const [c, d] of Object.entries(ICON_PATH)) draw(`cat-${c}`, 48, (x) => { x.scale(2, 2); x.strokeStyle = INK[this.theme].halo; x.lineWidth = 2.2; x.lineCap = x.lineJoin = "round"; x.stroke(new Path2D(d)); });
    draw("heading", 96, (x) => { x.fillStyle = INK[this.theme].vehicle; x.beginPath(); x.moveTo(48, 6); x.lineTo(62, 30); x.lineTo(34, 30); x.closePath(); x.fill(); });
  }

  private set(id: string, data: FC) {
    this.data[id] = data;
    if (this.ready) (this.map.getSource(id) as gl.GeoJSONSource | undefined)?.setData(data);
  }

  // ── State from React ──────────────────────────────────────────────────

  setFeatures(features: CityFeature[]) {
    this.features = features;
    this.byId = new Map(features.map((f) => [f.properties.id, f]));
    const props = (f: CityFeature) => ({ id: f.properties.id, c: f.properties.c, s: f.properties.s });
    this.set("points", fc(features.map((f) => point(f.properties.p, props(f)))));
    this.set("lines", fc(features.filter((f) => f.geometry.type !== "Point" && f.geometry.type !== "MultiPoint").map((f) => ({ type: "Feature", properties: props(f), geometry: f.geometry }))));
    this.applyShown();
  }
  /** 1 = on, 2 = always visible (yours, selected or highlighted by the agent). Only differences reach the GPU. */
  setShown(shown: Map<string, 1 | 2>, fresh: Set<string>) { this.shown = shown; this.fresh = fresh; this.applyShown(); }
  private applyShown() {
    if (!this.ready) return;
    const put = (id: string, v: number) => { this.map.setFeatureState({ source: "points", id }, { v }); this.map.setFeatureState({ source: "lines", id }, { v }); };
    for (const id of this.applied.keys()) if (!this.shown.has(id)) { put(id, 0); this.applied.delete(id); }
    for (const [id, v] of this.shown) if (this.applied.get(id) !== v) { put(id, v); this.applied.set(id, v); }
    this.set("pulse", fc([...this.fresh].flatMap((id) => { const f = this.byId.get(id); return f && this.shown.has(id) ? [point(f.properties.p, { c: f.properties.c })] : []; })));
  }
  setSelected(s: Selection) { const old = this.selected; this.selected = s; if (this.ready) this.markSelected(old, s); this.last.vehicles = 0; }
  private markSelected(a: Selection, b: Selection) {
    for (const [s, sel] of [[a, false], [b, true]] as const) {
      if (s?.type === "event") this.map.setFeatureState({ source: "points", id: s.id }, { sel });
      if (s?.type === "hood") this.map.setFeatureState({ source: "hoods", id: s.name }, { sel });
    }
  }
  private quiet: [layer: string, prop: "line-opacity" | "circle-opacity" | "circle-stroke-opacity" | "icon-opacity", fade: (o: number) => gl.ExpressionSpecification, full: number][] = [];
  private focus = false;
  /** While a trip or route is on show, everything that isn't about it steps back. */
  setFocus(on: boolean) { if (on !== this.focus) { this.focus = on; this.applyFocus(); } }
  private applyFocus() { if (this.ready) for (const [l, p, fade, o] of this.quiet) this.map.setPaintProperty(l, p, fade(this.focus && this.map.getZoom() < 14 ? (p === "circle-stroke-opacity" ? 0 : o * 0.5) : o)); }
  setHoods(h: Hoods) { this.hoods = h; this.set("hoods", h as unknown as FC); this.applyHoods(); }
  setHoodStyle(all: boolean, followed: string[]) { this.hoodsOn = all; this.followed = followed; this.applyHoods(); }
  private applyHoods() { if (this.ready && this.hoods) for (const { properties: { name } } of this.hoods.features) this.map.setFeatureState({ source: "hoods", id: name }, { all: this.hoodsOn, own: this.followed.includes(name) }); }
  setRapid(d: FC) { this.set("rapid", d); }
  setAreas(a: { at: LonLat; radiusM: number }[]) { this.set("areas", fc(a.map((x) => line(circle(x.at, x.radiusM))))); }
  setLine(lines: LonLat[][]) { this.set("line", fc(lines.map((l) => line(l)))); }

  setTrip(trip: Itinerary | null, ends: { from: Place; to: Place } | null, reveal: boolean) {
    const legs = (trip?.legs ?? []).filter((l) => l.geometry.length > 1).map((l) => ({ l: l.geometry, walk: l.kind === "walk" }));
    this.set("ends", ends ? fc([point(ends.from.at, { label: ends.from.label }), point(ends.to.at, { label: ends.to.label })]) : EMPTY);
    this.tripAnim = legs.length ? { legs, start: reveal && !this.still ? performance.now() : -1e9, len: legs.reduce((s, x) => s + lineLengthM(x.l), 0) } : null;
    this.set("flow", EMPTY);
    this.set("trip", legs.length ? fc((reveal && !this.still ? [] : legs).map((x) => line(x.l, { walk: x.walk }))) : EMPTY);
    this.last.flow = 0;
  }

  /** null = every vehicle, a list = only those routes, "none" = hidden (nothing is live in the past or future). */
  setVehicleFilter(routes: string[] | null | "none") { this.vehicleRoutes = routes; this.last.vehicles = 0; }
  setVehicles(list: Vehicle[]) {
    const now = performance.now(), next = new Map<string, Moving>();
    for (const v of list) {
      const old = this.moving.get(v[0]), to: LonLat = [v[2], v[3]];
      if (!old || old.v[1] !== v[1]) { next.set(v[0], { v, from: to, to, t0: now, ms: 1 }); continue; }
      if (old.v[6] === v[6]) { next.set(v[0], { ...old, v }); continue; }
      const from = this.at(old, now);
      // Glide between two reported positions over the time that really passed. A large gap is a jump, not a journey.
      const far = distM(from, to) > 1200 || this.still;
      next.set(v[0], { v, from: far ? to : from, to, t0: now, ms: Math.min(30_000, Math.max(3000, (v[6] - old.v[6]) * 1000)) });
    }
    this.moving = next;
    this.last.vehicles = 0;
  }
  vehicle(id: string) { return this.moving.get(id)?.v ?? null; }
  private at(m: Moving, now: number): LonLat { const k = Math.min(1, (now - m.t0) / m.ms); return [m.from[0] + (m.to[0] - m.from[0]) * k, m.from[1] + (m.to[1] - m.from[1]) * k]; }

  // ── Frame loop ────────────────────────────────────────────────────────

  private tick(t: number) {
    if (!this.ready) return;
    const m = this.map, zoom = m.getZoom();
    // Zoomed out, a bus moves a fraction of a pixel per second, so once a second is plenty.
    if (t - this.last.vehicles > (this.last.vehicles === 0 ? 0 : this.still ? 5000 : zoom < 13 ? 1000 : 80)) { this.last.vehicles = t; this.drawVehicles(t); }
    if (!this.still && this.data.pulse?.features.length && t - this.last.pulse > 50) {
      this.last.pulse = t;
      const k = (t % 2400) / 2400;
      m.setPaintProperty("pulse", "circle-radius", 8 + 20 * (1 - (1 - k) ** 3));
      m.setPaintProperty("pulse", "circle-stroke-opacity", 0.75 * (1 - k));
    }
    if (this.tripAnim && !this.still && t - this.last.flow > 33) { this.last.flow = t; this.drawTrip(t); }
  }
  private drawVehicles(now: number) {
    const f = this.vehicleRoutes;
    if (f === "none") { if (this.data.vehicles?.features.length) this.set("vehicles", EMPTY); return; }
    const b = this.map.getBounds(), w = (b.getEast() - b.getWest()) * 0.1, h = (b.getNorth() - b.getSouth()) * 0.1;
    const out: GeoJSON.Feature[] = [], sel = this.selected?.type === "vehicle" ? this.selected.id : null;
    for (const mv of this.moving.values()) {
      if (f && !f.includes(mv.v[1])) continue;
      const p = this.at(mv, now);
      if (p[0] < b.getWest() - w || p[0] > b.getEast() + w || p[1] < b.getSouth() - h || p[1] > b.getNorth() + h) continue;
      out.push(point(p, { id: mv.v[0], route: mv.v[1], b: mv.v[4], sel: mv.v[0] === sel, big: !!f }));
    }
    this.set("vehicles", fc(out));
  }
  /** Draw the trip in once, then run dots along it in the direction of travel. */
  private drawTrip(t: number) {
    const a = this.tripAnim!, k = (t - a.start) / 1100;
    if (k < 1.1) {
      let left = a.len * Math.min(1, 1 - (1 - Math.min(1, k)) ** 3);
      const out: GeoJSON.Feature[] = [];
      for (const { l, walk } of a.legs) {
        if (left <= 0) break;
        const n = lineLengthM(l);
        const part = left >= n ? l : cut(l, left);
        if (part.length > 1) out.push(line(part, { walk }));
        left -= n;
      }
      this.set("trip", fc(out));
      return;
    }
    // Spacing follows zoom so the motion reads the same at any scale.
    const gap = Math.max(160, (40075016 * 0.723) / (512 * 2 ** this.map.getZoom()) * 90), shift = ((t / 1000) * gap * 0.35) % gap;
    const dots: GeoJSON.Feature[] = [];
    let base = 0;
    for (const { l, walk } of a.legs) {
      const n = lineLengthM(l);
      if (!walk) walkLine(l, Math.ceil((base - shift) / gap) * gap + shift - base, gap, (p) => dots.push(point(p)));
      base += n;
      if (dots.length > 160) break;
    }
    this.set("flow", fc(dots));
  }

  // ── Camera ────────────────────────────────────────────────────────────

  private insets: Required<gl.PaddingOptions> = { top: 70, bottom: 150, left: 40, right: 40 };
  /** How much of the map the panels cover, so flights land in the part a person can see. */
  setInsets(p: Required<gl.PaddingOptions>) { this.insets = p; }
  private pad(): Required<gl.PaddingOptions> {
    const w = this.box.clientWidth, h = this.box.clientHeight, p = this.insets;
    const x = Math.min(1, (w * 0.7) / (p.left + p.right)), y = Math.min(1, (h * 0.7) / (p.top + p.bottom));
    return { top: p.top * y, bottom: p.bottom * y, left: p.left * x, right: p.right * x };
  }
  fly(at: LonLat, zoom?: number) {
    const z = Math.max(zoom ?? 14.6, Math.min(this.map.getZoom(), 16.5));
    this.map.flyTo({ center: at, zoom: z, pitch: z >= 14.5 ? 48 : 0, padding: this.pad(), duration: 1600, curve: 1.3 });
  }
  fit(pts: LonLat[], maxZoom = 14.4, jump = false) {
    if (!pts.length) return;
    const b = new gl.LngLatBounds();
    pts.forEach((p) => b.extend(p));
    // Padding is applied by the fit itself; clear what an earlier flight left on the camera.
    this.map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    this.map.fitBounds(b, { padding: this.pad(), maxZoom, pitch: 0, bearing: 0, duration: jump ? 0 : 1400 });
  }
  fitHood(name: string) { const h = this.hoods?.features.find((f) => f.properties.name === name); if (h) this.fit(h.geometry.coordinates.flat(2) as LonLat[], 15); }
  overview(jump = false) { this.fit([[-79.62, 43.59], [-79.13, 43.84]], 14.4, jump); }
  zoom(d: 1 | -1) { if (d > 0) this.map.zoomIn(); else this.map.zoomOut(); }
  tilt() { this.map.easeTo({ pitch: this.map.getPitch() > 10 ? 0 : 55, bearing: 0, duration: 700 }); }
  centre(): LonLat {
    // The middle of the uncovered part of the map, which is what a person means by "here".
    const p = this.pad(), w = this.box.clientWidth, h = this.box.clientHeight, c = this.map.unproject([(p.left + w - p.right) / 2, (p.top + h - p.bottom) / 2]);
    return [+c.lng.toFixed(5), +c.lat.toFixed(5)];
  }
  hoodAt(p: LonLat) { return this.hoods?.features.find((f) => f.geometry.coordinates.some((r) => inRing(p, r[0])))?.properties.name ?? null; }

  // ── Pointer ───────────────────────────────────────────────────────────

  private visible(id: string) {
    const v = this.shown.get(id), f = this.byId.get(id);
    if (!v || !f) return false;
    const z = this.map.getZoom(), { s, c } = f.properties;
    return v === 2 || c === "development" || c === "event" || s >= (z < 12 ? 2 : z < 13.2 ? 1 : 0);
  }
  private hit(p: gl.Point, layers: string[], r: number) { return this.map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers }).find((f) => f.source === "vehicles" || this.visible(String(f.properties.id))); }
  private click(e: gl.MapMouseEvent) {
    if (!this.ready) return;
    const xy = { x: e.point.x, y: e.point.y };
    const f = this.hit(e.point, ["points"], 8) ?? this.hit(e.point, ["vehicles"], 8) ?? this.hit(e.point, ["lines"], 6);
    if (f?.source === "vehicles") return this.on.select({ type: "vehicle", id: String(f.properties.id), route: String(f.properties.route) }, xy);
    if (f) return this.on.select({ type: "event", id: String(f.properties.id) }, xy);
    const name = this.hoodAt([e.lngLat.lng, e.lngLat.lat]);
    this.on.select(name && !(this.selected?.type === "hood" && this.selected.name === name) && (this.hoodsOn || this.map.getZoom() < 14.5) ? { type: "hood", name } : null, xy);
  }
  private move(e: gl.MapMouseEvent) {
    if (!this.ready) return;
    const f = this.hit(e.point, ["points", "vehicles", "lines"], 5);
    const name = f ? null : String(this.map.queryRenderedFeatures(e.point, { layers: ["hood-fill"] })[0]?.properties.name ?? "") || null;
    if (name !== this.hover) {
      if (this.hover) this.map.setFeatureState({ source: "hoods", id: this.hover }, { hover: false });
      if (name) this.map.setFeatureState({ source: "hoods", id: name }, { hover: true });
      this.hover = name;
    }
    this.map.getCanvas().style.cursor = f || name ? "pointer" : "";
  }
}

function walkLine(l: LonLat[], first: number, gap: number, put: (p: LonLat) => void) {
  let next = first < 0 ? first + gap : first, done = 0;
  for (let i = 1; i < l.length; i++) {
    const d = distM(l[i - 1], l[i]);
    while (d > 0 && next <= done + d) { const k = (next - done) / d; put([l[i - 1][0] + (l[i][0] - l[i - 1][0]) * k, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * k]); next += gap; }
    done += d;
  }
}
function cut(l: LonLat[], metres: number): LonLat[] {
  const out: LonLat[] = [l[0]];
  for (let i = 1; i < l.length; i++) {
    const d = distM(l[i - 1], l[i]);
    if (metres <= d) { const k = d ? metres / d : 0; out.push([l[i - 1][0] + (l[i][0] - l[i - 1][0]) * k, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * k]); return out; }
    out.push(l[i]);
    metres -= d;
  }
  return out;
}
