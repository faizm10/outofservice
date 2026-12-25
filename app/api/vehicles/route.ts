import { DEFAULT_CITY } from "@/lib/cities";
import { liveVehicles } from "@/lib/live/vehicles";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    return Response.json(await liveVehicles(DEFAULT_CITY), { headers: { "cache-control": "public, max-age=5, s-maxage=10" } });
  } catch {
    return Response.json({ error: "The TTC vehicle feed isn't responding" }, { status: 503 });
  }
}
