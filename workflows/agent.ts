import { WorkflowAgent } from "@ai-sdk/workflow";
import { hasToolCall, isStepCount, tool } from "ai";
import { getWorkflowMetadata } from "workflow";
import { z } from "zod";
import { triageSchema, type Triage } from "@/lib/agent/schemas";
import { acquireLease, beginRun, deliver, endRun, loadAgentContext, releaseLease, saveDecisions, toolForecast, toolNearby, toolRecentInsights, toolRemember, traceNote } from "./steps";

/**
 * One person's agent, woken only when rules found something that may matter to them.
 * If the model is off, slow or wrong, the policy decision and wording stand.
 */
export async function agentWorkflow(userId: string) {
  "use workflow";
  const { workflowRunId } = getWorkflowMetadata();
  // One agent per person at a time: a second wake-up would pay for the same reasoning twice.
  const lease = `agent:${userId}`;
  if (!(await acquireLease(lease, workflowRunId, 10))) return { skipped: "already running" };
  try {
    return await decide(userId, workflowRunId);
  } finally {
    await releaseLease(lease, workflowRunId);
  }
}

async function decide(userId: string, workflowRunId: string) {
  const ctx = await loadAgentContext(userId);
  if (!ctx.candidates.length) return { candidates: 0 };
  const runId = await beginRun(ctx.cityId, "agent", userId, workflowRunId);
  let triage: Triage | null = null;

  if (ctx.useModel) {
    try {
      const agent = new WorkflowAgent({
        model: ctx.model,
        instructions: ctx.instructions,
        stopWhen: [hasToolCall("submitDecisions"), isStepCount(8)],
        tools: {
          getForecast: tool({ description: "Current weather, short forecast and air quality.", inputSchema: z.object({}), execute: () => toolForecast({ cityId: ctx.cityId }) }),
          recentInsights: tool({ description: "What this person was already told recently, with their feedback. Use it to avoid repeating.", inputSchema: z.object({}), execute: () => toolRecentInsights({ userId }) }),
          nearbyEvents: tool({ description: "Other active events within 400 m of a candidate.", inputSchema: z.object({ insightId: z.string() }), execute: ({ insightId }) => toolNearby({ insightId, userId }) }),
          remember: tool({ description: "Save one durable fact about this person's preferences.", inputSchema: z.object({ content: z.string().max(200) }), execute: ({ content }) => toolRemember({ userId, content }) }),
          submitDecisions: tool({ description: "Submit the final decision for every candidate. Call once.", inputSchema: triageSchema, execute: async (t) => { triage = t; return { accepted: true }; } }),
        },
      });
      const result = await agent.generate({ prompt: JSON.stringify({ memories: ctx.memories, candidates: ctx.candidates }) });
      await traceNote(runId, "model", { model: ctx.model, steps: result.steps.length, tools: result.steps.flatMap((s) => s.toolCalls.map((c) => c.toolName)), submitted: !!triage });
    } catch (e) {
      await traceNote(runId, "model", { error: e instanceof Error ? e.message : String(e), fallback: "policy" });
    }
  }
  const stats = await saveDecisions(runId, ctx.candidates, triage);
  const sent = await deliver(runId, ctx.cityId);
  await endRun(runId, { ...stats, ...sent, candidates: ctx.candidates.length, model: ctx.useModel ? ctx.model : "off" }, null);
  return stats;
}
