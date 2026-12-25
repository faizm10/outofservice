import { getDb } from "@/lib/db";
import { ok, uuid, withUser } from "@/lib/session/http";

export const DELETE = (_: Request, { params }: { params: Promise<{ id: string }> }) => withUser(async (u) => {
  await (await getDb()).query("delete from watches where id = $1 and user_id = $2", [uuid.parse((await params).id), u.id]);
  return ok({ deleted: true });
});
