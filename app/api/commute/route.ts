import { z } from "zod";
import { createWatch } from "@/lib/watches";
import { getDb, json } from "@/lib/db";
import { planOptions } from "@/lib/plan";
import { body, HttpError, ok, withUser } from "@/lib/session/http";
import { pointSchema, type Commute } from "@/lib/types";

const place = z.object({ label: z.string().min(1).max(80), at: pointSchema });
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const schema = z.object({ from: place, to: place, mode: z.enum(["transit", "drive", "bike"]), days: z.array(z.number().int().min(0).max(6)).min(1), departAt: time, returnAt: time, option: z.string().max(200), stepFree: z.boolean().default(false) });

export const PUT = (req: Request) => withUser(async (u) => {
  const b = await body(req, schema);
  // Plan again on the server: the client chooses which option, not what is in it.
  const out = planOptions(u.cityId, b.from.at, b.to.at, b.mode);
  const back = planOptions(u.cityId, b.to.at, b.from.at, b.mode);
  const outbound = out.find((o) => o.label === b.option) ?? out[0];
  if (!outbound || !back.length) throw new HttpError(404, "No route found between these places");
  const routes = (o: (typeof back)[number]) => o.legs.map((l) => l.route ?? "").filter(Boolean).sort().join();
  const inbound = back.find((o) => routes(o) === routes(outbound)) ?? back[0];
  const data: Omit<Commute, "id"> = { from: b.from, to: b.to, mode: b.mode, days: b.days, departAt: b.departAt, returnAt: b.returnAt, outbound, inbound };

  const db = await getDb();
  const id = await db.tx(async (tx) => {
    await tx.query("update users set settings = settings || $2::text::jsonb where id = $1", [u.id, json({ stepFree: b.stepFree })]);
    await tx.query("delete from watches where user_id = $1 and spec -> 'scope' ->> 'type' = 'commute'", [u.id]);
    await tx.query("delete from commutes where user_id = $1", [u.id]);
    const [c] = await tx.query<{ id: string }>("insert into commutes (user_id, data) values ($1, $2::text::jsonb) returning id", [u.id, json(data)]);
    return c.id;
  });
  const w = await createWatch(u.id, "Anything that affects my commute", { title: `Commute to ${b.to.label}`.slice(0, 80), scope: { type: "commute", commuteId: id }, categories: ["transit", "road", "weather"], keywords: [], minSeverity: 0 }, { ...data, id });
  return ok({ commuteId: id, watch: w });
}, true);
