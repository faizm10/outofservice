import { z } from "zod";
import { getDb, json } from "@/lib/db";
import { EVENT_COLS, toEvent } from "@/lib/db/rows";
import { ruleFromFeedback } from "@/lib/match/mute";
import { body, HttpError, ok, uuid, withUser } from "@/lib/session/http";

const schema = z.object({ feedback: z.enum(["useful", "not_useful"]) });
/* eslint-disable @typescript-eslint/no-explicit-any */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => withUser(async (u) => {
  const id = uuid.parse((await params).id);
  const { feedback } = await body(req, schema);
  const db = await getDb();
  const [r] = await db.query<any>(`update insights i set feedback = $3, updated_at = now() from events e where e.id = i.event_id and i.id = $1 and i.user_id = $2 returning i.watch_id, ${EVENT_COLS}`, [id, u.id, feedback]);
  if (!r) throw new HttpError(404, "Not found");
  if (feedback === "useful") return ok({ saved: true });
  const { rule, content } = ruleFromFeedback(toEvent(r), r.watch_id);
  const [m] = await db.query<any>("insert into memories (user_id, kind, content, rule, source) values ($1, 'mute', $2, $3::text::jsonb, 'feedback') on conflict (user_id, kind, content) do update set rule = excluded.rule returning id, content", [u.id, content, json(rule)]);
  // Apply it to what is already in the inbox too.
  await db.query(
    `update insights i set decision = 'suppress', updated_at = now() from events e where e.id = i.event_id and i.user_id = $1
       and ($2::text is null or i.watch_id::text = $2) and ($3::text is null or e.kind = $3) and ($4::text is null or e.id = $4) and ($5::text is null or jsonb_exists(e.transit -> 'routes', $5))`,
    [u.id, rule.watchId ?? null, rule.kind ?? null, rule.eventId ?? null, rule.route ?? null]);
  return ok({ saved: true, memory: m });
});
