import { DEFAULT_CITY } from "@/lib/cities";
import { neighbourhoods } from "@/lib/plan/network";

export const dynamic = "force-static";
export const GET = () => Response.json({
  type: "FeatureCollection",
  features: neighbourhoods(DEFAULT_CITY).map(([name, rings]) => ({ type: "Feature", properties: { name }, geometry: { type: "MultiPolygon", coordinates: rings.map((r) => [[...r, r[0]]]) } })),
}, { headers: { "cache-control": "public, max-age=86400" } });
