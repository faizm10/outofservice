import type { Briefing } from "@/lib/agent/briefing";
import type { Evidence } from "@/lib/match/evaluate";
import type { Category, Commute, Reason, WatchSpec } from "@/lib/types";

export interface Insight {
  id: string; watch_id: string; event_id: string; score: number; decision: "pending" | "notify" | "digest" | "suppress"; decided_by: string; headline: string; body: string; action: string | null;
  reasons: Reason[]; evidence: Evidence; feedback: string | null; category: Category; kind: string; severity: number; title: string; url: string | null; source: string; at: [number, number] | null;
}
export interface Watch { id: string; goal: string; spec: WatchSpec }
export interface Me {
  commute: Commute | null; settings: { stepFree?: boolean }; memories: { id: string; kind: string; content: string; source: string }[];
  briefing: Briefing; watches: Watch[]; insights: Insight[]; push: { available: boolean; on: boolean };
}
export type Hit = { label: string; kind: string; at: [number, number] };

/** Requests the page's first script already sent (see app/layout.tsx). Each is used once. */
export function early(url: string, init?: RequestInit): Promise<Response> {
  const sent = typeof window === "undefined" || (init?.method ?? "GET") !== "GET" ? undefined : (window as { __early?: Record<string, Promise<Response> | undefined> }).__early;
  const p = sent?.[url];
  if (!p) return fetch(url, init);
  sent[url] = undefined;
  return p.catch(() => fetch(url, init));
}

export async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await early(`/api/${path}`, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
  } catch { throw new Error("You appear to be offline. Check your connection and try again."); }
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new Error(out?.error ?? "Something went wrong. Try again.");
  return out as T;
}
export const LABEL: Record<Category, string> = { transit: "Transit", road: "Roads", weather: "Weather", development: "Development", event: "Events" };
export const clock12 = (min: number) => { const m = ((Math.round(min) % 1440) + 1440) % 1440, h = Math.floor(m / 60); return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "a.m." : "p.m."}`; };
export const hhmm12 = (t: string) => clock12(+t.slice(0, 2) * 60 + +t.slice(3, 5));
export const ago = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 10 ? "just now" : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
