import { z } from "zod";
import { answer } from "@/lib/agent/city";
import type { AgentEvent } from "@/lib/agent/protocol";
import { finishRun, startRun } from "@/lib/agent/trace";
import { getDb } from "@/lib/db";
import { body, HttpError, withUser } from "@/lib/session/http";
import { pointSchema } from "@/lib/types";

export const maxDuration = 60;
const schema = z.object({
  text: z.string().trim().min(2).max(300), center: pointSchema,
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(1200) })).max(12).default([]),
});

/** Streams newline-delimited JSON: tool progress and map commands as they happen, then the answer. */
export const POST = (req: Request) => withUser(async (u) => {
  const b = await body(req, schema);
  const [{ mine, all }] = await (await getDb()).query<{ mine: number; all: number }>(
    `select (select count(*)::int from agent_runs where user_id = $1 and kind in ('goal', 'chat') and started_at > now() - interval '1 hour') as mine,
            (select count(*)::int from agent_runs where kind in ('goal', 'chat') and started_at > now() - interval '1 day') as all`, [u.id]);
  if (mine >= 60 || all >= 4000) throw new HttpError(429, "That's a lot of requests. Try again in a while.");
  const run = await startRun(u.cityId, "chat", u.id);
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(c) {
      let open = true;
      const emit = (e: AgentEvent) => { if (open) try { c.enqueue(enc.encode(`${JSON.stringify(e)}\n`)); } catch { open = false; } };
      try {
        // Only which tool ran is recorded, never the sentence: people write addresses here.
        await finishRun(run, await answer({ userId: u.id, cityId: u.cityId, ...b }, emit));
      } catch (e) {
        console.error("agent failed", e);
        emit({ t: "text", text: "Something went wrong while I was checking. Try again.", by: "rules" });
        await finishRun(run, {}, "failed").catch(() => {});
      }
      if (open) c.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}, true);
