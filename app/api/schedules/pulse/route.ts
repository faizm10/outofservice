import { handleSchedule } from "@vercel/schedules";
import { start } from "workflow/api";
import { cityIds } from "@/lib/cities";
import { pulseWorkflow } from "@/workflows/pulse";

/** Private: only Vercel's scheduler can invoke this, see vercel.json. */
export const POST = handleSchedule(async () => {
  for (const id of cityIds()) await start(pulseWorkflow, [id]);
});
