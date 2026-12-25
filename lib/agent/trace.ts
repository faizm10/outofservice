import { getDb, json } from "@/lib/db";

/** Run and step records behind /status. Separate from workflow logs so they survive any runtime. */
export async function startRun(cityId: string, kind: string, userId: string | null = null, workflowId: string | null = null): Promise<string> {
  const db = await getDb();
  const [r] = await db.query<{ id: string }>("insert into agent_runs (city_id, kind, user_id, workflow_id) values ($1, $2, $3, $4) returning id", [cityId, kind, userId, workflowId]);
  return r.id;
}
export async function step(runId: string, name: string, detail: unknown, ms?: number) {
  const db = await getDb();
  await db.query("insert into agent_steps (run_id, name, detail, ms) values ($1, $2, $3::text::jsonb, $4)", [runId, name, json(detail ?? {}), ms ?? null]);
}
export async function finishRun(runId: string, stats: unknown, error: string | null = null) {
  const db = await getDb();
  await db.query("update agent_runs set status = $2, stats = $3::text::jsonb, error = $4, finished_at = now() where id = $1", [runId, error ? "failed" : "done", json(stats ?? {}), error]);
}
