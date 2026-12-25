import { DEFAULT_CITY } from "@/lib/cities";
import { RAPID, routeLines } from "@/lib/live/lines";
import { transitNet } from "@/lib/plan/network";

export const dynamic = "force-static";
/** Subway and light rail, drawn faintly so the map reads as Toronto. */
export const GET = () => Response.json({
  type: "FeatureCollection",
  features: RAPID.flatMap((id) => {
    const l = routeLines(DEFAULT_CITY, id)[0];
    return l ? [{ type: "Feature", properties: { id, color: `#${transitNet(DEFAULT_CITY).routeById.get(id)!.color}` }, geometry: { type: "LineString", coordinates: l.line } }] : [];
  }),
}, { headers: { "cache-control": "public, max-age=86400" } });
