import { backfillWatch } from "@/lib/agent/match";
import { getDb } from "@/lib/db";
import { ok, uuid, withUser } from "@/lib/session/http";

export const DELETE = (_: Request, { params }: { params: Promise<{ id: string }> }) => withUser(async (u) => {
  const db = await getDb();
  await db.query("delete from memories where id = $1 and user_id = $2", [uuid.parse((await params).id), u.id]);
  // Bring back whatever the memory was hiding.
  await db.query("update insights set feedback = null where user_id = $1 and feedback = 'not_useful'", [u.id]);
  for (const w of await db.query<{ id: string }>("select id from watches where user_id = $1", [u.id])) await backfillWatch(w.id);
  return ok({ deleted: true });
});
