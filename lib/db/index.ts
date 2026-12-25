import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

type Row = Record<string, unknown>;
export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

/** jsonb params are passed as JSON strings and cast in SQL, so both drivers behave the same. */
export const json = (v: unknown) => JSON.stringify(v);

async function hosted(url: string): Promise<Db> {
  const { default: postgres } = await import("postgres");
  // prepare:false is required by Supabase's transaction pooler.
  // max_pipeline:1 too: its pooler hangs for good when several queries are sent down one connection at once.
  const sql = postgres(url, { prepare: false, max_pipeline: 1, max: 8, idle_timeout: 300, onnotice: () => {} });
  const wrap = (s: { unsafe: typeof sql.unsafe }): Db => ({
    query: async <T,>(text: string, params: unknown[] = []) => [...(await s.unsafe(text, params as never[]))] as T[],
    tx: (fn) => (s === sql ? (sql.begin((t) => fn(wrap(t as never))) as unknown as Promise<never>) : fn(wrap(s))),
  });
  return wrap(sql);
}

async function embedded(dir: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { postgis } = await import("@electric-sql/pglite-postgis");
  if (dir !== "memory://") (await import("node:fs")).mkdirSync(path.dirname(dir), { recursive: true });
  const pg = await PGlite.create(dir, { extensions: { postgis } });
  const wrap = (s: Pick<typeof pg, "query">): Db => ({
    query: async <T,>(text: string, params: unknown[] = []) => (await s.query<T>(text, params)).rows,
    tx: (fn) => (s === pg ? (pg.transaction((t) => fn(wrap(t as never))) as unknown as Promise<never>) : fn(wrap(s))),
  });
  const db = wrap(pg);
  await db.query("create table if not exists _migrations (name text primary key)");
  const folder = path.join(process.cwd(), "supabase/migrations");
  for (const f of readdirSync(folder).sort()) {
    if ((await db.query("select 1 from _migrations where name = $1", [f])).length) continue;
    await pg.exec(readFileSync(path.join(folder, f), "utf8"));
    await db.query("insert into _migrations values ($1)", [f]);
  }
  return db;
}

const g = globalThis as { __citypulseDb?: Promise<Db> };

/** Hosted Postgres when DATABASE_URL is set, otherwise an embedded database in .data/. */
export function getDb(): Promise<Db> {
  if (!g.__citypulseDb) {
    const url = process.env.DATABASE_URL;
    if (!url && process.env.VERCEL) throw new Error("DATABASE_URL is required when deployed");
    g.__citypulseDb = url ? hosted(url) : embedded(process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data/pg"));
    g.__citypulseDb.catch(() => { g.__citypulseDb = undefined; });
  }
  return g.__citypulseDb;
}

/** Test helper: a fresh in-memory database. */
export async function useMemoryDb(): Promise<Db> {
  g.__citypulseDb = embedded("memory://");
  return g.__citypulseDb;
}
