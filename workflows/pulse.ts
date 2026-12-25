import { getWorkflowMetadata } from "workflow";
import { start } from "workflow/api";
import { agentWorkflow } from "./agent";
import { acquireLease, beginRun, deliver, endRun, ingest, listDueSources, match, morningBriefings, noteFailure, releaseLease, usersWithPending } from "./steps";

const BULK = ["toronto-events", "toronto-development"];

/** The city's heartbeat: fetch what is due, find what changed, wake the agents it concerns. */
export async function pulseWorkflow(cityId: string, force = false) {
  "use workflow";
  const { workflowRunId } = getWorkflowMetadata();
  const lease = `pulse:${cityId}`;
  if (!(await acquireLease(lease, workflowRunId, 10))) return { skipped: "another pulse is running" };
  const runId = await beginRun(cityId, "pulse", null, workflowRunId);
  try {
    const due = await listDueSources(cityId, force);
    const total = { sources: due.length, failed: 0, changes: 0, insights: 0, agents: 0, delivered: 0, pushed: 0 };
    // Bulk downloads go last so they never hold up a service alert.
    for (const batch of [due.filter((s) => !BULK.includes(s)), due.filter((s) => BULK.includes(s))]) {
      if (!batch.length) continue;
      const results = await Promise.allSettled(batch.map((s) => ingest(runId, cityId, s)));
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (r.status === "rejected") { total.failed++; await noteFailure(runId, cityId, batch[i], r.reason instanceof Error ? r.reason.message : String(r.reason)); }
      }
      const matched = await match(runId, cityId);
      const users = await usersWithPending(cityId);
      for (const u of users) await start(agentWorkflow, [u]);
      const sent = await deliver(runId, cityId);
      total.changes += matched.changes; total.insights += matched.insights; total.agents += users.length;
      total.delivered += sent.delivered; total.pushed += sent.pushed;
    }
    const briefings = await morningBriefings(runId, cityId);
    const stats = { ...total, briefings };
    await endRun(runId, stats, null);
    return stats;
  } catch (e) {
    await endRun(runId, {}, e instanceof Error ? e.message : String(e));
    throw e;
  } finally {
    await releaseLease(lease, workflowRunId);
  }
}
