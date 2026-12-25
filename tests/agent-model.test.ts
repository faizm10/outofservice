import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer } from "@/lib/agent/city";
import type { AgentEvent } from "@/lib/agent/protocol";

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const call = () => Response.json({ content: [{ type: "tool-call", toolCallId: "a", toolName: "showLayers", input: JSON.stringify({ categories: ["road"] }) }], finishReason: { unified: "tool-calls", raw: "x" }, usage, warnings: [] });
const say = (text: string) => () => Response.json({ content: [{ type: "text", text }], finishReason: { unified: "stop", raw: "x" }, usage, warnings: [] });
const fail = () => Response.json({ error: { message: "no", type: "invalid_request_error" } }, { status: 400 });

async function ask(...replies: (() => Response)[]) {
  let i = 0;
  vi.stubGlobal("fetch", async () => replies[Math.min(i++, replies.length - 1)]());
  const out: AgentEvent[] = [];
  const by = await answer({ userId: "u", cityId: "toronto", text: "show roads", center: [-79.38, 43.65], history: [] }, (e) => out.push(e));
  return { ...by, text: out.flatMap((e) => (e.t === "text" ? [e.text] : [])), maps: out.filter((e) => e.t === "map").length };
}

describe("agent with a model", () => {
  beforeEach(() => { vi.stubEnv("AI_GATEWAY_API_KEY", "test"); vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it("uses the model's wording when the facts support it", async () => expect(await ask(call, say("Roads are on the map now."))).toMatchObject({ by: "model", text: ["Roads are on the map now."], maps: 1 }));
  it("replaces an answer containing a number no tool returned", async () => expect((await ask(call, say("There are 4821 closures."))).text).toEqual(["Showing road closures and work zones."]));
  it("falls back to rules when the model is unreachable", async () => expect(await ask(fail)).toMatchObject({ by: "rules", tool: "layers", maps: 1 }));
  it("does not redo work after a failure partway through", async () => { const r = await ask(call, fail); expect(r).toMatchObject({ tool: "interrupted", maps: 1 }); expect(r.text[0]).toMatch(/lost my connection/); });
});
