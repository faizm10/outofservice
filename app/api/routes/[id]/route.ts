import { DEFAULT_CITY } from "@/lib/cities";
import { getDb } from "@/lib/db";
import { RAPID, routeLines, routeName } from "@/lib/live/lines";
import { transitNet } from "@/lib/plan/network";
import { guard, HttpError, ok } from "@/lib/session/http";

export const GET = (_: Request, { params }: { params: Promise<{ id: string }> }) => guard(async () => {
  const id = (await params).id;
  if (!transitNet(DEFAULT_CITY).routeById.has(id)) throw new HttpError(404, `There is no TTC route ${id}`);
  const alerts = await (await getDb()).query("select id, kind, title, severity from events where city_id = $1 and status = 'active' and category = 'transit' and (ends_at is null or ends_at > now()) and $2 = any(tags) order by severity desc limit 12", [DEFAULT_CITY, `route:${id}`]);
  return ok({ id, name: routeName(DEFAULT_CITY, id), rapid: RAPID.includes(id), lines: routeLines(DEFAULT_CITY, id), alerts });
});
