import { z } from "zod";
import { getDb, json } from "@/lib/db";
import { body, ok, withUser } from "@/lib/session/http";

// Known push services only, so this cannot be used to make the server call arbitrary hosts.
const HOSTS = /(^|\.)(googleapis\.com|mozilla\.com|windows\.com|push\.apple\.com)$/;
const schema = z.object({
  endpoint: z.string().url().max(1000).refine((u) => { const x = new URL(u); return x.protocol === "https:" && HOSTS.test(x.hostname); }, "Unsupported push service"),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});
export const POST = (req: Request) => withUser(async (u) => {
  const s = await body(req, schema);
  await (await getDb()).query("insert into push_subscriptions (endpoint, user_id, keys) values ($1, $2, $3::text::jsonb) on conflict (endpoint) do update set user_id = excluded.user_id, keys = excluded.keys", [s.endpoint, u.id, json(s.keys)]);
  return ok({ on: true });
}, true);
export const DELETE = () => withUser(async (u) => {
  await (await getDb()).query("delete from push_subscriptions where user_id = $1", [u.id]);
  return ok({ on: false });
});
