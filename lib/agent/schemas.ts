import { z } from "zod";

export const triageSchema = z.object({
  decisions: z.array(z.object({
    insightId: z.string(),
    decision: z.enum(["notify", "digest", "suppress"]),
    headline: z.string().describe("Under 90 characters. What changed, for this person."),
    body: z.string().describe("One or two short sentences. Only facts from the candidate."),
    why: z.string().describe("Why you chose this decision, for the audit log."),
  })),
});
export type Triage = z.infer<typeof triageSchema>;
