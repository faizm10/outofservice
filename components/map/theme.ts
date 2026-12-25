import type { StyleSpecification } from "maplibre-gl";
import type { Category } from "@/lib/types";
import { early } from "../api";

export type Theme = "light" | "dark";
export const COLORS: Record<Theme, Record<Category, string>> = {
  light: { transit: "#c8201a", road: "#b45309", weather: "#1d5fc4", development: "#0f6e66", event: "#8a2a9b" },
  dark: { transit: "#ff6b5e", road: "#f2a33a", weather: "#74b4ff", development: "#3fcbb3", event: "#d792ea" },
};
export const INK: Record<Theme, { ink: string; halo: string; vehicle: string; onVehicle: string; trip: string }> = {
  light: { ink: "#13202b", halo: "#ffffff", vehicle: "#33475a", onVehicle: "#ffffff", trip: "#1769e8" },
  dark: { ink: "#eaf1f6", halo: "#0b1218", vehicle: "#9fb3c2", onVehicle: "#0b1218", trip: "#62b0ff" },
};
/** The lake and ground set the palette the panels sit on. */
const GROUND: Record<Theme, Record<string, [prop: string, value: string]>> = {
  light: { background: ["background-color", "#eef1f1"], water: ["fill-color", "#bfd5df"], landuse_residential: ["fill-color", "#e9edec"], park: ["fill-color", "#d9e6da"], landcover_wood: ["fill-color", "#d5e3d6"], building: ["fill-color", "#e0e5e6"] },
  dark: { background: ["background-color", "#0f161d"], water: ["fill-color", "#0b2130"], waterway: ["line-color", "#0b2130"], landuse_residential: ["fill-color", "#111920"], landuse_park: ["fill-color", "#10211f"], landcover_wood: ["fill-color", "#10201e"], building: ["fill-color", "#141d25"], highway_minor: ["line-color", "#19232c"], highway_major_casing: ["line-color", "#0f161d"], highway_major_inner: ["line-color", "#22303b"], highway_major_subtle: ["line-color", "#1d2933"], highway_motorway_casing: ["line-color", "#0f161d"], highway_motorway_inner: ["line-color", "#2c3d4a"], highway_motorway_subtle: ["line-color", "#24323e"], highway_path: ["line-color", "#152029"], railway: ["line-color", "#1b2630"], "aeroway-taxiway": ["line-color", "#1b2630"], "aeroway-runway-casing": ["line-color", "#1b2630"], "aeroway-area": ["fill-color", "#141d25"], "aeroway-runway": ["line-color", "#22303b"] },
};

/** Our layers go above every road and below the first street or place name. Some styles also label water early on. */
export const isLabel = (l: { id: string; type: string }) => l.type === "symbol" && /^(highway.name|place|label)/.test(l.id);

const cache = new Map<Theme, Promise<StyleSpecification>>();
/* eslint-disable @typescript-eslint/no-explicit-any */
export function loadStyle(theme: Theme): Promise<StyleSpecification> {
  if (!cache.has(theme)) {
    const url = `https://tiles.openfreemap.org/styles/${theme === "dark" ? "dark" : "positron"}`;
    const p = early(url).then(async (r) => {
      if (!r.ok) throw new Error("The base map isn't responding");
      const s = (await r.json()) as StyleSpecification;
      const source = (s.layers.find((l) => (l as any)["source-layer"] === "building") as any)?.source;
      for (const l of s.layers as any[]) {
        const o = GROUND[theme][l.id];
        if (o) { l.paint = { ...l.paint, [o[0]]: o[1] }; delete l.paint["fill-pattern"]; }
        if (theme === "dark" && l.type === "symbol" && l.paint) l.paint = { ...l.paint, "text-color": /^place/.test(l.id) ? "#9db0bf" : "#5d7284", "text-halo-color": "#0f161d" };
        // Street names only help once a person is close enough to read the streets.
        if (/^highway.name/.test(l.id)) l.minzoom = Math.max(l.minzoom ?? 0, 12.6);
      }
      if (source) {
        const at = s.layers.findIndex(isLabel);
        s.layers.splice(at < 0 ? s.layers.length : at, 0, {
          id: "buildings-3d", type: "fill-extrusion", source, "source-layer": "building", minzoom: 14,
          paint: {
            "fill-extrusion-color": theme === "dark" ? ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 5], 0, "#17222c", 80, "#203040", 250, "#31485b"] : ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 5], 0, "#e3e8e9", 80, "#d5dde0", 250, "#c2ced4"],
            "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, ["coalesce", ["get", "render_height"], 5]],
            "fill-extrusion-base": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, ["coalesce", ["get", "render_min_height"], 0]], "fill-extrusion-opacity": 0.82,
          },
        } as any);
      }
      return s;
    });
    p.catch(() => cache.delete(theme));
    cache.set(theme, p);
  }
  return cache.get(theme)!;
}
