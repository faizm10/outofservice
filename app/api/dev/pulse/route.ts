import type { NextRequest } from "next/server";
import { start } from "workflow/api";
import { DEFAULT_CITY } from "@/lib/cities";
import { pulseWorkflow } from "@/workflows/pulse";

/** Local stand-in for the scheduler. Does not exist in production. */
export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === "production") return new Response(null, { status: 404 });
  const run = await start(pulseWorkflow, [DEFAULT_CITY, req.nextUrl.searchParams.has("force")]);
  return Response.json(req.nextUrl.searchParams.has("wait") ? await run.returnValue : { runId: run.runId });
}
