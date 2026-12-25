import { beforeEach, describe, expect, it, vi } from "vitest";
import { backfillWatch, matchChanges } from "@/lib/agent/match";
import { deliverDue } from "@/lib/agent/deliver";
import { applyTriage, loadCandidates } from "@/lib/agent/triage";
import { startRun } from "@/lib/agent/trace";
import { json, useMemoryDb, type Db } from "@/lib/db";
import { canResolve, ingestSource, store } from "@/lib/pipeline/ingest";
import { ADAPTERS } from "@/lib/sources";
import { createWatch } from "@/lib/watches";
import type { CityEvent } from "@/lib/types";
import { commuteWatch, commute, event, stationId } from "./helpers";

let db: Db, userId: string;
const c = commute("Sheppard West", "King Station");
// Relative to the real clock, because SQL filters use now().
const now = new Date();
const away = { ...c, days: [0, 1, 2, 3, 4, 5, 6] };
const NONE = { baseline: false, resolve: true, now };
const shutdown = (o: Partial<CityEvent> = {}) => event({ id: "toronto:ttc:shut", kind: "No service", severity: 4, title: "Line 1: No service between St Clair West and St George", transit: { routes: ["1"], stops: [stationId("1", "St Clair West"), stationId("1", "St George")] }, geometry: { type: "Point", coordinates: [-79.4, 43.68] }, ...o });

beforeEach(async () => {
  db = await useMemoryDb();
  [{ id: userId }] = await db.query<{ id: string }>("insert into users (city_id, token_hash) values ('toronto', 'x') returning id");
  const [{ id }] = await db.query<{ id: string }>("insert into commutes (user_id, data) values ($1, $2::text::jsonb) returning id", [userId, json(away)]);
  await createWatch(userId, "commute", { ...commuteWatch, scope: { type: "commute", commuteId: id } }, { ...away, id });
});

describe("ingestion", () => {
  it("records created, updated and resolved exactly once each", async () => {
    expect(await store(db, "toronto", "ttc", [shutdown()], NONE)).toEqual({ created: 1, updated: 0, resolved: 0 });
    expect(await store(db, "toronto", "ttc", [shutdown()], NONE)).toEqual({ created: 0, updated: 0, resolved: 0 });
    expect(await store(db, "toronto", "ttc", [shutdown({ summary: "Shuttle buses running" })], NONE)).toEqual({ created: 0, updated: 1, resolved: 0 });
    expect(await store(db, "toronto", "ttc", [], NONE)).toEqual({ created: 0, updated: 0, resolved: 1 });
    expect(await store(db, "toronto", "ttc", [shutdown()], NONE)).toEqual({ created: 1, updated: 0, resolved: 0 });
  });
  it("does not announce the first load as news", async () => {
    await store(db, "toronto", "ttc", [shutdown()], { ...NONE, baseline: true });
    expect((await matchChanges("toronto", now)).changes).toBe(0);
  });
  it("never treats a truncated or partial feed as everything being fixed", () => {
    const events = Array.from({ length: 30 }, () => shutdown());
    expect(canResolve({ events }, 1400)).toBe(false);
    expect(canResolve({ events, partial: true }, 30)).toBe(false);
    expect(canResolve({ events }, 40)).toBe(true);
  });
  it("keeps existing data when a feed comes back nearly empty", async () => {
    const spy = vi.spyOn(ADAPTERS["toronto-roads"], "fetch").mockResolvedValue({ events: [] });
    await expect(ingestSource("toronto", "toronto-roads")).rejects.toThrow(/Keeping previous data/);
    spy.mockRestore();
  });
});

describe("change to delivery", () => {
  const run = async () => { const id = await startRun("toronto", "agent", userId); return applyTriage(id, await loadCandidates(userId), null); };
  const row = async () => (await db.query<{ decision: string; delivered_at: Date | null; cancelled_at: Date | null; deliver_after: Date }>("select decision, delivered_at, cancelled_at, deliver_after from insights"))[0];

  it("takes a shutdown on the user's path from feed to one delivery", async () => {
    await store(db, "toronto", "ttc", [shutdown()], NONE);
    const m = await matchChanges("toronto", now);
    expect(m).toMatchObject({ insights: 1, users: [userId] });
    expect(await run()).toMatchObject({ notify: 1 });
    const due = new Date((await row()).deliver_after.getTime() + 1000);
    expect((await deliverDue("toronto", due)).delivered).toBe(1);
    expect((await deliverDue("toronto", due)).delivered).toBe(0);
  });
  it("cancels an alert that is fixed before it was due", async () => {
    await store(db, "toronto", "ttc", [shutdown()], NONE);
    await matchChanges("toronto", now);
    await run();
    await store(db, "toronto", "ttc", [], NONE);
    await matchChanges("toronto", now);
    expect((await row()).cancelled_at).not.toBeNull();
    expect((await deliverDue("toronto", new Date(now.getTime() + 5 * 864e5))).delivered).toBe(0);
  });
  it("does not notify again when only the wording changes", async () => {
    await store(db, "toronto", "ttc", [shutdown()], NONE);
    await matchChanges("toronto", now);
    await run();
    await store(db, "toronto", "ttc", [shutdown({ summary: "Edited" })], NONE);
    expect((await matchChanges("toronto", now)).users).toEqual([]);
    expect((await row()).decision).toBe("notify");
  });
  it("ignores the same shutdown on a stretch the user does not ride", async () => {
    await store(db, "toronto", "ttc", [shutdown({ transit: { routes: ["1"], stops: [stationId("1", "Finch"), stationId("1", "North York Centre")] } })], NONE);
    expect((await matchChanges("toronto", now)).insights).toBe(0);
  });
  it("puts current conditions in the inbox, not in a push, when a watch is new", async () => {
    await store(db, "toronto", "ttc", [shutdown()], { ...NONE, baseline: true });
    const [{ id }] = await db.query<{ id: string }>("select id from watches");
    expect(await backfillWatch(id, now)).toMatchObject({ relevant: 1 });
    expect((await row()).decision).toBe("digest");
  });
  it("does not let the model raise urgency or invent numbers", async () => {
    await store(db, "toronto", "ttc", [shutdown({ severity: 2, kind: "Service change", transit: { routes: ["1"], stops: [] } })], NONE);
    await matchChanges("toronto", now);
    await db.query("update insights set ceiling = 'digest'");
    const [cand] = await loadCandidates(userId);
    const id = await startRun("toronto", "agent", userId);
    const r = await applyTriage(id, [cand], { decisions: [{ insightId: cand.insightId, decision: "notify", headline: "Expect 45 minute delays", body: "Leave early.", why: "x" }] });
    expect(r).toMatchObject({ notify: 0, digest: 1, rejected: 1 });
    expect((await db.query<{ headline: string }>("select headline from insights"))[0].headline).toBe(cand.draft.headline);
  });
});
