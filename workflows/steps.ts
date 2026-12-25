/** Durable steps. Each is retried on its own and its result is checkpointed, so a crash resumes here, not at the start. */
import type { Candidate, Triage } from "@/lib/agent/triage";
import type { IngestStats } from "@/lib/pipeline/ingest";

export async function acquireLease(name: string, holder: string, minutes: number): Promise<boolean> {
  "use step";
  const { getDb } = await import("@/lib/db");
  const db = await getDb();
  const rows = await db.query(
    `insert into leases (name, holder, expires_at) values ($1, $2, now() + make_interval(mins => $3)) on conflict (name) do update set holder = excluded.holder, expires_at = excluded.expires_at
     where leases.expires_at < now() or leases.holder = excluded.holder returning name`, [name, holder, minutes]);
  return rows.length > 0;
}
export async function releaseLease(name: string, holder: string) {
  "use step";
  const { getDb } = await import("@/lib/db");
  await (await getDb()).query("delete from leases where name = $1 and holder = $2", [name, holder]);
}

export async function beginRun(cityId: string, kind: string, userId: string | null, workflowId: string): Promise<string> {
  "use step";
  return (await import("@/lib/agent/trace")).startRun(cityId, kind, userId, workflowId);
}
export async function endRun(runId: string, stats: unknown, error: string | null) {
  "use step";
  await (await import("@/lib/agent/trace")).finishRun(runId, stats, error);
}

export async function listDueSources(cityId: string, force: boolean): Promise<string[]> {
  "use step";
  return (await import("@/lib/pipeline/ingest")).dueSources(cityId, new Date(), force);
}
export async function ingest(runId: string, cityId: string, sourceId: string): Promise<IngestStats> {
  "use step";
  const t = Date.now();
  const stats = await (await import("@/lib/pipeline/ingest")).ingestSource(cityId, sourceId);
  await (await import("@/lib/agent/trace")).step(runId, `ingest ${sourceId}`, stats, Date.now() - t);
  return stats;
}
ingest.maxRetries = 2;

export async function noteFailure(runId: string, cityId: string, sourceId: string, message: string) {
  "use step";
  await (await import("@/lib/pipeline/ingest")).recordFailure(cityId, sourceId, message);
  await (await import("@/lib/agent/trace")).step(runId, `ingest ${sourceId}`, { error: message });
}
export async function match(runId: string, cityId: string) {
  "use step";
  const t = Date.now();
  const r = await (await import("@/lib/agent/match")).matchChanges(cityId);
  await (await import("@/lib/agent/trace")).step(runId, "match", { ...r, users: r.users.length }, Date.now() - t);
  return r;
}
/** Everyone with undecided insights, so work left by a crashed agent run is picked up again. */
export async function usersWithPending(cityId: string): Promise<string[]> {
  "use step";
  const db = await (await import("@/lib/db")).getDb();
  return (await db.query<{ user_id: string }>("select distinct i.user_id from insights i join users u on u.id = i.user_id where u.city_id = $1 and i.decision = 'pending' and i.cancelled_at is null limit 500", [cityId])).map((r) => r.user_id);
}
export async function deliver(runId: string, cityId: string) {
  "use step";
  const r = await (await import("@/lib/agent/deliver")).deliverDue(cityId);
  await (await import("@/lib/agent/trace")).step(runId, "deliver", r);
  return r;
}
export async function morningBriefings(runId: string, cityId: string): Promise<number> {
  "use step";
  const { dueBriefings, buildBriefing } = await import("@/lib/agent/briefing");
  const { sendPush } = await import("@/lib/agent/deliver");
  const users = await dueBriefings(cityId);
  for (const u of users) {
    const b = await buildBriefing(u, new Date(), true);
    // A clear day is not worth an interruption.
    if (b.tone !== "clear") await sendPush(u, { title: b.headline, body: b.detail, url: "/", tag: `briefing-${b.day}` });
  }
  if (users.length) await (await import("@/lib/agent/trace")).step(runId, "briefings", { users: users.length });
  return users.length;
}

// ── Agent ───────────────────────────────────────────────────────────────

export async function loadAgentContext(userId: string): Promise<{ useModel: boolean; model: string; instructions: string; candidates: Candidate[]; memories: string[]; cityId: string }> {
  "use step";
  const { loadCandidates, TRIAGE_INSTRUCTIONS } = await import("@/lib/agent/triage");
  const { userContext } = await import("@/lib/agent/match");
  const { llmEnabled, REASONING_MODEL } = await import("@/lib/agent/model");
  const ctx = await userContext(userId);
  return { useModel: llmEnabled(), model: REASONING_MODEL, instructions: TRIAGE_INSTRUCTIONS, candidates: await loadCandidates(userId), memories: ctx.memories.map((m) => m.content), cityId: ctx.cityId };
}
export async function saveDecisions(runId: string, candidates: Candidate[], triage: Triage | null) {
  "use step";
  return (await import("@/lib/agent/triage")).applyTriage(runId, candidates, triage);
}
export async function traceNote(runId: string, name: string, detail: unknown) {
  "use step";
  await (await import("@/lib/agent/trace")).step(runId, name, detail);
}

export async function toolForecast({ cityId }: { cityId: string }) {
  "use step";
  return (await (await import("@/lib/agent/briefing")).conditions(cityId)) ?? { note: "Forecast unavailable" };
}
export async function toolRecentInsights({ userId }: { userId: string }) {
  "use step";
  const db = await (await import("@/lib/db")).getDb();
  return db.query("select headline, decision, feedback, created_at from insights where user_id = $1 and decision <> 'pending' and decision <> 'suppress' order by created_at desc limit 15", [userId]);
}
export async function toolNearby({ insightId, userId }: { insightId: string; userId: string }) {
  "use step";
  const db = await (await import("@/lib/db")).getDb();
  // Scoped to this user's own insight, whatever id the model supplies.
  return db.query(
    `select n.title, n.kind, n.severity, n.starts_at, n.ends_at from insights i join events e on e.id = i.event_id join events n on n.city_id = e.city_id and n.id <> e.id
     where i.id::text = $1 and i.user_id = $2 and n.status = 'active' and n.severity >= 1 and ST_DWithin(n.geom::geography, e.geom::geography, 400) order by n.severity desc limit 8`, [insightId, userId]);
}
export async function toolRemember({ userId, content }: { userId: string; content: string }) {
  "use step";
  await (await import("@/lib/agent/triage")).rememberFact(userId, content);
  return { saved: true };
}
