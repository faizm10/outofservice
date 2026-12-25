import { beforeEach, describe, expect, it, vi } from "vitest";
import { createECDH, randomBytes } from "node:crypto";
import https from "node:https";
import { EventEmitter } from "node:events";
import * as webpush from "web-push";
import { deliverDue } from "@/lib/agent/deliver";
import { useMemoryDb, type Db } from "@/lib/db";

// The real web-push library runs here. Only the network socket is replaced.
let status = 201;
const sent: { host: string; bytes: number }[] = [];
vi.spyOn(https, "request").mockImplementation(((o: { hostname: string }, cb: (r: unknown) => void) => {
  let bytes = 0;
  const req = Object.assign(new EventEmitter(), {
    write: (b: Buffer) => { bytes += b.length; }, setTimeout: () => {}, destroy: () => {},
    end: () => { sent.push({ host: o.hostname, bytes }); const res = Object.assign(new EventEmitter(), { statusCode: status, headers: {} }); setImmediate(() => { cb(res); res.emit("end"); }); },
  });
  return req;
}) as never);

let db: Db, user: string;
beforeEach(async () => {
  status = 201; sent.length = 0;
  const k = webpush.generateVAPIDKeys();
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = k.publicKey; process.env.VAPID_PRIVATE_KEY = k.privateKey;
  db = await useMemoryDb();
  user = (await db.query<{ id: string }>("insert into users (city_id, token_hash) values ('toronto', 'x') returning id"))[0].id;
  const w = (await db.query<{ id: string }>("insert into watches (user_id, goal, spec) values ($1, 'g', '{}') returning id", [user]))[0].id;
  await db.query("insert into events (id, city_id, source, category, kind, severity, title, content_hash) values ('e', 'toronto', 'ttc', 'transit', 'k', 3, 't', 'h')");
  await db.query("insert into insights (user_id, watch_id, event_id, revision, score, ceiling, decision, headline, body, reasons, evidence) values ($1, $2, 'e', 1, 1, 'notify', 'notify', 'Line 1 closed', 'b', '[]', '{}')", [user, w]);
  const ec = createECDH("prime256v1"); ec.generateKeys();
  await db.query("insert into push_subscriptions (endpoint, user_id, keys) values ('https://fcm.googleapis.com/x', $1, $2::text::jsonb)", [user, JSON.stringify({ p256dh: ec.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") })]);
});

describe("push delivery", () => {
  it("sends once, encrypted, and not again", async () => {
    expect(await deliverDue("toronto")).toMatchObject({ delivered: 1, pushed: 1 });
    expect(sent[0].host).toBe("fcm.googleapis.com");
    expect(sent[0].bytes).toBeGreaterThan(50);
    expect(await deliverDue("toronto")).toMatchObject({ delivered: 0, pushed: 0 });
  });
  it("keeps the alert when the push service is down and sends it later", async () => {
    status = 503;
    expect(await deliverDue("toronto")).toMatchObject({ delivered: 0, retrying: 1 });
    status = 201;
    expect(await deliverDue("toronto")).toMatchObject({ delivered: 1, pushed: 1 });
  });
  it("forgets a subscription the browser has dropped", async () => {
    status = 410;
    await deliverDue("toronto");
    expect(await db.query("select 1 from push_subscriptions")).toHaveLength(0);
  });
});
