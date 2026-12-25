import type { Decision } from "@/lib/types";

const RANK: Record<Decision, number> = { suppress: 0, digest: 1, notify: 2 };
/** The model may lower urgency, never raise it above what the rules allow. */
export const clampDecision = (wanted: Decision, ceiling: Decision): Decision => (RANK[wanted] > RANK[ceiling] ? ceiling : wanted);

const numbers = (s: string) => s.match(/\d+(?:[.:]\d+)*/g) ?? [];

/** Numbers in `text` that appear nowhere in the facts. Times, routes, minutes and addresses must all be traceable. */
export function ungroundedNumbers(text: string, facts: unknown): string[] {
  const known = new Set(numbers(typeof facts === "string" ? facts : JSON.stringify(facts)));
  return numbers(text).filter((n) => !known.has(n));
}

export function groundedText(t: { headline: string; body: string; action?: string | null }, facts: unknown): { ok: true } | { ok: false; why: string } {
  const all = `${t.headline} ${t.body} ${t.action ?? ""}`;
  if (t.headline.length > 110 || t.body.length > 400) return { ok: false, why: "too long" };
  if (/https?:\/\//.test(all)) return { ok: false, why: "contains a link" };
  const bad = ungroundedNumbers(all, facts);
  return bad.length ? { ok: false, why: `numbers not in the facts: ${bad.join(", ")}` } : { ok: true };
}
