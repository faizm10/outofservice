import gtfsrt from "gtfs-realtime-bindings";
import { transitNet } from "@/lib/plan/network";
import { get } from "@/lib/sources/http";

const { transit_realtime: rt } = gtfsrt;
/** [id, route, lon, lat, bearing, crowding 0-6 or -1, reported at (epoch s), next stop] */
export type Vehicle = [string, string, number, number, number, number, number, string];
export interface VehicleFeed { at: number; vehicles: Vehicle[] }

const MAX_AGE_S = 180;

/** Buses and streetcars in service. The TTC does not publish train positions, so none are invented here. */
export function parseVehicles(buf: Uint8Array, cityId: string, nowS: number): Vehicle[] {
  const net = transitNet(cityId);
  const out: Vehicle[] = [];
  for (const { vehicle: v } of rt.FeedMessage.decode(buf).entity) {
    const route = v?.trip?.routeId, p = v?.position, id = v?.vehicle?.id, at = Number(v?.timestamp ?? 0);
    if (!v || !route || !p || !id || nowS - at > MAX_AGE_S || !net.routeById.has(route)) continue;
    if (p.longitude < -79.8 || p.longitude > -78.9 || p.latitude < 43.4 || p.latitude > 44.1) continue;
    const stop = v.stopId ? net.stopIdx.get(v.stopId) : undefined;
    const crowd = Object.hasOwn(v, "occupancyStatus") && v.occupancyStatus != null && v.occupancyStatus <= 6 ? v.occupancyStatus : -1;
    out.push([id, route, +p.longitude.toFixed(5), +p.latitude.toFixed(5), Math.round(p.bearing ?? 0), crowd, at, stop === undefined ? "" : net.stops[stop][1]]);
  }
  return out;
}

const g = globalThis as { __cpVehicles?: { until: number; p: Promise<VehicleFeed> } };
/** Shared by every request on this server, so one feed fetch serves everyone for ten seconds. */
export function liveVehicles(cityId: string): Promise<VehicleFeed> {
  if (!g.__cpVehicles || g.__cpVehicles.until < Date.now()) {
    const p = get("https://gtfsrt.ttc.ca/vehicles/position?format=binary").then(async (r) => {
      const at = Math.round(Date.now() / 1000);
      return { at, vehicles: parseVehicles(new Uint8Array(await r.arrayBuffer()), cityId, at) };
    });
    g.__cpVehicles = { until: Date.now() + 10_000, p };
    p.catch(() => { g.__cpVehicles = undefined; });
  }
  return g.__cpVehicles.p;
}
