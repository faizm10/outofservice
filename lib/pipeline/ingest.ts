import { createHash } from "node:crypto";
import { getCity } from "@/lib/cities";
import { getDb, json, type Db } from "@/lib/db";
import { ADAPTERS } from "@/lib/sources";
import type { SourceResult } from "@/lib/sources";
import type { CityEvent } from "@/lib/types";

export interface IngestStats { source: string; status: "ok" | "unchanged" | "partial" | "skipped"; total: number; created: number; updated: number; resolved: number; rejected: number; note?: string }

/** Semantic content only. Timestamps such as "last updated" would turn every poll into a change. */
export const contentHash = (e: CityEvent) =>
  createHash("sha256").update(JSON.stringify([e.kind, e.severity, e.title, e.summary, e.startsAt, e.endsAt, e.schedule, e.geometry, e.transit, e.url])).digest("hex").slice(0, 24);

export function validEvent(e: CityEvent): boolean {
  const ok = (d: string | null) => d === null || Number.isFinite(Date.parse(d));
  if (!e.id || !e.title.trim() || !ok(e.startsAt) || !ok(e.endsAt)) return false;
  if (e.startsAt && e.endsAt && Date.parse(e.endsAt) < Date.parse(e.startsAt)) return false;
  return !!(e.geometry || e.transit);
}

/** Whether events missing from this response can be considered over. */
export function canResolve(r: SourceResult, previous: number): boolean {
  if (r.partial || r.notModified) return false;
  return !(previous >= 50 && r.events.length < previous * 0.4);
}

export async function dueSources(cityId: string, now = new Date(), force = false): Promise<string[]> {
  const db = await getDb();
  const rows = await db.query<{ source: string; last_attempt_at: Date | null; failures: number }>("select source, last_attempt_at, failures from source_state where city_id = $1", [cityId]);
  const seen = new Map(rows.map((r) => [r.source, r]));
  return getCity(cityId).sources.filter((id) => {
    const s = seen.get(id);
    if (force || !s?.last_attempt_at) return true;
    // Back off on failing sources, but retry slow ones sooner than their normal cadence.
    const wait = s.failures ? Math.min(60, 2 ** s.failures) : ADAPTERS[id].everyMinutes;
    return now.getTime() - new Date(s.last_attempt_at).getTime() >= wait * 60_000 - 15_000;
  });
}

export async function ingestSource(cityId: string, sourceId: string, now = new Date()): Promise<IngestStats> {
  const db = await getDb();
  const adapter = ADAPTERS[sourceId];
  const [state] = await db.query<{ etag: string | null; last_success_at: Date | null; item_count: number }>("select etag, last_success_at, item_count from source_state where city_id = $1 and source = $2", [cityId, sourceId]);
  await db.query("insert into source_state (city_id, source, last_attempt_at) values ($1, $2, $3) on conflict (city_id, source) do update set last_attempt_at = excluded.last_attempt_at", [cityId, sourceId, now]);

  const r = await adapter.fetch({ city: getCity(cityId), now, etag: state?.etag ?? null });
  if (r.notModified) {
    await db.query("update source_state set last_success_at = $3, last_error = null, failures = 0 where city_id = $1 and source = $2", [cityId, sourceId, now]);
    return { source: sourceId, status: "unchanged", total: state?.item_count ?? 0, created: 0, updated: 0, resolved: 0, rejected: 0 };
  }
  const events = r.events.filter(validEvent);
  const rejected = (r.rejected ?? 0) + r.events.length - events.length;
  if (events.length < adapter.minExpected) throw new Error(`${adapter.label}: only ${events.length} usable items, expected at least ${adapter.minExpected}. Keeping previous data.`);

  const resolve = canResolve({ ...r, events }, state?.item_count ?? 0);
  const note = r.note ?? (resolve || r.partial ? undefined : `Item count fell from ${state?.item_count} to ${events.length}; keeping older items`);
  const stats = await db.tx((tx) => store(tx, cityId, sourceId, events, { baseline: !state?.last_success_at, resolve, now }));
  await db.query(
    `update source_state set last_success_at = $3, last_error = null, failures = 0, item_count = $4, rejected_count = $5, etag = $6, note = $7, meta = coalesce($8::text::jsonb, meta)
     where city_id = $1 and source = $2`,
    [cityId, sourceId, now, resolve ? events.length : Math.max(events.length, state?.item_count ?? 0), rejected, r.etag ?? null, note ?? null, r.meta ? json(r.meta) : null],
  );
  return { source: sourceId, status: r.partial || note ? "partial" : "ok", total: events.length, ...stats, rejected, note };
}

export async function recordFailure(cityId: string, sourceId: string, message: string) {
  const db = await getDb();
  await db.query("update source_state set failures = failures + 1, last_error = $3 where city_id = $1 and source = $2", [cityId, sourceId, message.slice(0, 500)]);
}

export async function store(db: Db, cityId: string, source: string, events: CityEvent[], o: { baseline: boolean; resolve: boolean; now: Date }) {
  const existing = new Map((await db.query<{ id: string; content_hash: string; severity: number; status: string }>(
    "select id, content_hash, severity, status from events where city_id = $1 and source = $2", [cityId, source])).map((e) => [e.id, e]));
  const changed: (Record<string, unknown> & { id: string })[] = [];
  const log: { event_id: string; change: string; escalated: boolean }[] = [];
  for (const e of events) {
    const hash = contentHash(e);
    const old = existing.get(e.id);
    if (old && old.content_hash === hash && old.status === "active") continue;
    const created = !old || old.status === "resolved";
    log.push({ event_id: e.id, change: created ? "created" : "updated", escalated: !created && e.severity > old!.severity });
    changed.push({ ...e, hash });
  }
  // Chunked so a large first load does not send one enormous statement.
  for (let i = 0; i < changed.length; i += 400) {
    await db.query(
      `insert into events (id, city_id, source, category, kind, severity, title, summary, starts_at, ends_at, schedule, geom, transit, tags, url, content_hash, first_seen_at, updated_at, last_seen_at)
       select x.id, x."cityId", x.source, x.category, x.kind, x.severity, x.title, x.summary, x."startsAt", x."endsAt", nullif(x.schedule, 'null'::jsonb),
              case when x.geometry is null or x.geometry = 'null'::jsonb then null else ST_SetSRID(ST_GeomFromGeoJSON(x.geometry::text), 4326) end,
              nullif(x.transit, 'null'::jsonb), array(select jsonb_array_elements_text(x.tags)), x.url, x.hash, $2::timestamptz, $2::timestamptz, $2::timestamptz
       from jsonb_to_recordset($1::text::jsonb) as x(id text, "cityId" text, source text, category text, kind text, severity smallint, title text, summary text,
              "startsAt" timestamptz, "endsAt" timestamptz, schedule jsonb, geometry jsonb, transit jsonb, tags jsonb, url text, hash text)
       on conflict (id) do update set kind = excluded.kind, severity = excluded.severity, title = excluded.title, summary = excluded.summary, starts_at = excluded.starts_at,
              ends_at = excluded.ends_at, schedule = excluded.schedule, geom = excluded.geom, transit = excluded.transit, tags = excluded.tags, url = excluded.url,
              content_hash = excluded.content_hash, revision = events.revision + 1, status = 'active', resolved_at = null, updated_at = excluded.updated_at`,
      [json(changed.slice(i, i + 400)), o.now],
    );
  }
  await db.query("update events set last_seen_at = $2 where id in (select jsonb_array_elements_text($1::text::jsonb))", [json(events.map((e) => e.id)), o.now]);

  let resolved = 0;
  if (o.resolve) {
    const live = new Set(events.map((e) => e.id));
    const gone = [...existing.values()].filter((e) => e.status === "active" && !live.has(e.id)).map((e) => e.id);
    resolved = gone.length;
    if (gone.length) await db.query("update events set status = 'resolved', resolved_at = $2, updated_at = $2 where id in (select jsonb_array_elements_text($1::text::jsonb))", [json(gone), o.now]);
    gone.forEach((id) => log.push({ event_id: id, change: "resolved", escalated: false }));
  }
  // The very first load is the city's normal state, not 1,400 pieces of news.
  if (!o.baseline && log.length)
    await db.query(
      `insert into event_changes (city_id, event_id, revision, change, escalated)
       select $1, e.id, e.revision, x.change, x.escalated from jsonb_to_recordset($2::text::jsonb) as x(event_id text, change text, escalated boolean) join events e on e.id = x.event_id`,
      [cityId, json(log)]);
  return { created: log.filter((l) => l.change === "created").length, updated: log.filter((l) => l.change === "updated").length, resolved };
}
