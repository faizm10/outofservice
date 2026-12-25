import type { LonLat } from "@/lib/geo";

/** Everything that makes one city different from another. Add a city by adding an entry here. */
export interface CityConfig {
  id: string;
  name: string;
  timezone: string;
  center: LonLat;
  /** [west, south, east, north]. Events outside are rejected as bad data. */
  bbox: [number, number, number, number];
  /** Directory of files produced by scripts/build-network.ts. */
  networkDir: string;
  transitAgency: string;
  /** Source adapter ids, see lib/sources. */
  sources: string[];
}

export const TORONTO: CityConfig = {
  id: "toronto",
  name: "Toronto",
  timezone: "America/Toronto",
  center: [-79.3832, 43.6532],
  bbox: [-79.65, 43.56, -79.1, 43.87],
  networkDir: "data/toronto",
  transitAgency: "TTC",
  sources: ["ttc", "toronto-roads", "eccc-alerts", "eccc-conditions", "toronto-development", "toronto-events"],
};

const CITIES: Record<string, CityConfig> = { toronto: TORONTO };
export const DEFAULT_CITY = TORONTO.id;
export const cityIds = () => Object.keys(CITIES);

export function getCity(id: string): CityConfig {
  const c = CITIES[id];
  if (!c) throw new Error(`Unknown city: ${id}`);
  return c;
}

export const inBounds = (c: CityConfig, p: LonLat) =>
  p[0] >= c.bbox[0] && p[0] <= c.bbox[2] && p[1] >= c.bbox[1] && p[1] <= c.bbox[3];
