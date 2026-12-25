import type { Metadata } from "next";
import Link from "next/link";
import { DEFAULT_CITY, getCity } from "@/lib/cities";
import { getDb } from "@/lib/db";
import { ADAPTERS } from "@/lib/sources";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Status · CityPulse" };

/* eslint-disable @typescript-eslint/no-explicit-any */
const ago = (now: number, d: string | null) => { if (!d) return "never"; const m = Math.round((now - new Date(d).getTime()) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

export default async function Status() {
  const db = await getDb();
  const [[{ t }], src, runs] = await Promise.all([
    db.query<any>("select now() as t"),
    db.query<any>("select * from source_state where city_id = $1", [DEFAULT_CITY]),
    // System-level activity only. Nothing here identifies a person or repeats what they asked for.
    db.query<any>(`select r.id, r.kind, r.status, r.stats, r.started_at, extract(epoch from r.finished_at - r.started_at)::float as s, r.error from agent_runs r where city_id = $1 and kind not in ('goal', 'chat') order by started_at desc limit 25`, [DEFAULT_CITY]),
  ]);
  const now = new Date(t).getTime();
  const by = new Map(src.map((s: any) => [s.source, s]));
  return (
    <main className="mx-auto max-w-4xl px-5 py-8">
      <Link className="link text-sm" href="/">Back to the map</Link>
      <h1 className="mt-3 text-3xl font-extrabold tracking-tight">Data sources and status</h1>
      <p className="mt-2 max-w-prose text-soft">Everything CityPulse tells you comes from these public feeds. If one stops working we keep its last good data and say so. Bus and streetcar positions are read live from the TTC and never stored.</p>
      <div className="mt-6 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
        <thead className="border-b border-ink"><tr>{["Source", "State", "Last updated", "Items", "Rejected"].map((h) => <th key={h} className="py-2 pr-4 font-bold">{h}</th>)}</tr></thead>
        <tbody>{getCity(DEFAULT_CITY).sources.map((id) => { const s: any = by.get(id), a = ADAPTERS[id]; const bad = !s || s.failures > 0; return (
          <tr key={id} className="border-b border-line align-top"><td className="py-2.5 pr-4"><a className="link" href={a.homepage}>{a.label}</a></td>
            <td className={`py-2.5 pr-4 font-semibold ${bad ? "text-transit" : s.note ? "text-road" : "text-clear"}`}>{!s ? "Not loaded yet" : s.failures ? "Failing" : s.note ? "Degraded" : "Working"}{(s?.last_error || s?.note) && <span className="block max-w-xs font-normal text-soft">{s.last_error ?? s.note}</span>}</td>
            <td className="py-2.5 pr-4">{ago(now, s?.last_success_at)}</td><td className="py-2.5 pr-4">{id === "eccc-conditions" ? "–" : s?.item_count ?? 0}</td><td className="py-2.5">{s?.rejected_count ?? 0}</td></tr>); })}</tbody>
      </table></div>
      <h2 className="mt-10 text-xl font-bold">Recent activity</h2>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
        <thead className="border-b border-ink"><tr>{["Run", "When", "Took", "Result"].map((h) => <th key={h} className="py-2 pr-4 font-bold">{h}</th>)}</tr></thead>
        <tbody>{runs.map((r: any) => <tr key={r.id} className="border-b border-line align-top"><td className="py-2 pr-4 font-semibold">{r.kind}</td><td className="py-2 pr-4 whitespace-nowrap">{ago(now, r.started_at)}</td><td className="py-2 pr-4">{r.s == null ? "running" : `${r.s.toFixed(1)} s`}</td><td className="py-2 text-soft">{r.error ? "Failed" : Object.entries(r.stats).filter(([, v]) => v !== 0 && v !== null).map(([k, v]) => `${k} ${v}`).join(", ") || "no changes"}</td></tr>)}</tbody>
      </table></div>
    </main>
  );
}
