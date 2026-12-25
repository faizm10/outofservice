/**
 * Labelled scenarios for the decisions that matter: npm run eval
 * With AI_GATEWAY_API_KEY set, goals are also run through the model and compared with the same labels.
 */
import { groundedText } from "@/lib/agent/grounding";
import { intentFromModel, parseGoalByRules, resolveIntent, type GoalResult } from "@/lib/agent/goals";
import { llmEnabled } from "@/lib/agent/model";
import { evaluate } from "@/lib/match/evaluate";
import { commuteWatch, TUE_7AM } from "../tests/helpers";
import { GOALS, GROUNDING, MATCHING } from "./scenarios";

type Line = { name: string; pass: boolean; got: string };
const suites: { name: string; min: number; lines: Line[] }[] = [];

suites.push({ name: "Matching", min: 1, lines: MATCHING.map((s) => {
  const v = evaluate(s.event, commuteWatch, { now: TUE_7AM, cityId: "toronto", commute: s.commute, prefs: s.prefs });
  const got = v?.ceiling ?? null;
  const pass = got === s.expected && (!s.action || s.action.test(v?.action ?? ""));
  return { name: s.name, pass, got: `${got}${v?.action ? ` | ${v.action}` : ""}, expected ${s.expected}` };
}) });

const commute = MATCHING[0].commute;
function scoreGoal(g: (typeof GOALS)[number], r: GoalResult): Line {
  const bad: string[] = [];
  if (!r.ok) { if (g.scope !== null) bad.push(`refused: ${r.message}`); else if (g.need && r.need !== g.need) bad.push(`need ${r.need}`); }
  else {
    const s = r.spec, sc = s.scope;
    if (sc.type !== g.scope) bad.push(`scope ${sc.type}`);
    if (g.categories && g.categories.some((c) => !s.categories.includes(c)) || g.categories && s.categories.length > g.categories.length) bad.push(`categories ${s.categories}`);
    if (g.label && !(sc.type === "place" && g.label.test(sc.label))) bad.push(`place ${sc.type === "place" ? sc.label : "-"}`);
    if (g.routes && !(sc.type === "routes" && [...sc.routes].sort().join() === [...g.routes].sort().join())) bad.push(`routes ${sc.type === "routes" ? sc.routes : "-"}`);
    if (g.keyword && !s.keywords.some((k) => k.toLowerCase().includes(g.keyword!))) bad.push(`keywords ${s.keywords}`);
    if (g.minSeverity !== undefined && s.minSeverity !== g.minSeverity) bad.push(`minSeverity ${s.minSeverity}`);
    if (g.radiusM && !(sc.type === "place" && sc.radiusM === g.radiusM)) bad.push("radius");
  }
  return { name: g.text + (g.hasCommute ? " [has commute]" : ""), pass: !bad.length, got: bad.join("; ") };
}
const ctx = (g: (typeof GOALS)[number]) => ({ cityId: "toronto", commutes: g.hasCommute ? [commute] : [] });

async function main() {
  suites.push({ name: "Goals, rules", min: 0.9, lines: GOALS.map((g) => scoreGoal(g, resolveIntent(parseGoalByRules(g.text), ctx(g), "rules"))) });
  if (llmEnabled()) {
    const lines = await Promise.all(GOALS.map(async (g) => {
      try { return scoreGoal(g, resolveIntent((await intentFromModel(g.text)).intent, ctx(g), "model")); }
      catch (e) { return { name: g.text, pass: false, got: (e as Error).message }; }
    }));
    suites.push({ name: "Goals, model", min: 0.9, lines });
  } else console.log("(no model credentials: skipping model evals)\n");
  const facts = { event: { title: "504 detour", startsAt: "2027-01-12" }, draft: { headline: "504 detour on your trip", action: "Take 503 instead: about 6 minutes longer." } };
  suites.push({ name: "Grounding", min: 1, lines: GROUNDING.map((g) => { const r = groundedText(g.text, facts); return { name: g.name, pass: r.ok === g.ok, got: r.ok ? "accepted" : r.why }; }) });

  let failed = false;
  for (const s of suites) {
    const n = s.lines.filter((l) => l.pass).length;
    const okay = n / s.lines.length >= s.min;
    failed ||= !okay;
    console.log(`${okay ? "PASS" : "FAIL"}  ${s.name}: ${n}/${s.lines.length} (needs ${Math.round(s.min * 100)}%)`);
    for (const l of s.lines) if (!l.pass) console.log(`      ✗ ${l.name}\n        ${l.got}`);
  }
  process.exit(failed ? 1 : 0);
}
void main();
