import type { Geometry } from "geojson";
import type { CityConfig } from "@/lib/cities";
import type { CityEvent, Severity } from "@/lib/types";
import { clean, clip, get } from "./http";
import type { SourceAdapter } from "./types";

const API = "https://api.weather.gc.ca/collections";
type Feature = { geometry: Geometry | null; properties: Record<string, string | null> };

export function parseWeatherAlerts(raw: { features?: Feature[] }, city: CityConfig): { events: CityEvent[]; rejected: number } {
  if (!Array.isArray(raw.features)) throw new Error("Weather feed is missing its feature list");
  const events = new Map<string, CityEvent>();
  let rejected = 0;
  for (const { geometry, properties: p } of raw.features) {
    if (!p.alert_code || !p.alert_name_en || !geometry) { rejected++; continue; }
    if (/ended|cancel/i.test(p.status_en ?? "")) continue;
    const colour = (p.risk_colour_en ?? "").toLowerCase();
    const severity: Severity = colour === "red" ? 4 : colour === "orange" ? 3 : colour === "yellow" ? 2 : p.alert_type === "warning" ? 3 : p.alert_type === "statement" ? 1 : 2;
    const name = p.alert_name_en.replace(/^\w/, (c) => c.toUpperCase());
    // Keyed by code and region: a "continued" alert is a revision, not a new event.
    const id = `${city.id}:weather:${p.alert_code}:${p.feature_id}`;
    events.set(id, {
      id, cityId: city.id, source: "eccc-alerts", category: "weather", kind: "Weather alert", severity,
      title: `${name} for ${p.feature_name_en}`, summary: clip(clean(p.alert_text_en), 1200),
      startsAt: p.validity_datetime ?? p.publication_datetime, endsAt: p.event_end_datetime ?? p.expiration_datetime,
      schedule: null, geometry, transit: null, tags: [p.alert_type ?? "alert"], url: "https://weather.gc.ca/?layers=alert&province=ON&zoom=9&center=43.65,-79.38",
    });
  }
  return { events: [...events.values()], rejected };
}

export const ecccAlerts: SourceAdapter = {
  id: "eccc-alerts", label: "Weather alerts", homepage: "https://weather.gc.ca/", everyMinutes: 5, minExpected: 0,
  async fetch({ city }) {
    // Ask only for the city core: the full bbox also returns neighbouring regions such as Vaughan.
    const [lon, lat] = city.center;
    const res = await get(`${API}/weather-alerts/items?f=json&limit=50&bbox=${lon - 0.02},${lat - 0.01},${lon + 0.02},${lat + 0.03}`);
    return parseWeatherAlerts(await res.json(), city);
  },
};

export interface Conditions {
  tempC: number | null; windKmh: number | null; gustKmh: number | null; condition: string | null; observedAt: string | null;
  forecast: { period: string; text: string; short: string }[];
  aqhi: number | null;
}
/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseConditions(raw: any, aq: any): Conditions {
  const c = raw?.properties?.currentConditions;
  const num = (v: any) => (typeof v?.value?.en === "number" ? v.value.en : null);
  return {
    tempC: num(c?.temperature), windKmh: num(c?.wind?.speed), gustKmh: num(c?.wind?.gust), condition: c?.condition?.en || null, observedAt: c?.timestamp?.en ?? null,
    forecast: (raw?.properties?.forecastGroup?.forecasts ?? []).slice(0, 4).map((f: any) => ({
      period: f.period?.textForecastName?.en ?? f.period?.value?.en ?? "", text: f.textSummary?.en ?? "", short: f.abbreviatedForecast?.textSummary?.en ?? "",
    })),
    aqhi: aq?.features?.[0]?.properties?.aqhi ?? null,
  };
}
export const ecccConditions: SourceAdapter = {
  id: "eccc-conditions", label: "Forecast and air quality", homepage: "https://weather.gc.ca/en/location/index.html?coords=43.65,-79.38", everyMinutes: 15, minExpected: 0,
  async fetch({ city }) {
    const b = city.bbox.join(",");
    const [wx, aq] = await Promise.all([
      get(`${API}/citypageweather-realtime/items/on-143?f=json`).then((r) => r.json()),
      get(`${API}/aqhi-observations-realtime/items?f=json&bbox=${b}&latest=true&limit=1`).then((r) => r.json()).catch(() => null),
    ]);
    return { events: [], meta: { conditions: parseConditions(wx, aq) } };
  },
};
