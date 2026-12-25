"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Vehicle } from "@/lib/live/vehicles";
import type { LonLat } from "@/lib/geo";
import type { Category } from "@/lib/types";
import { api } from "./api";
import type { Theme } from "./map/theme";

/** Null on the server and while the page starts up, when the screen size is not known yet. */
export function useWide(): boolean | null {
  return useSyncExternalStore((cb) => { const m = matchMedia("(min-width: 900px)"); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); }, () => matchMedia("(min-width: 900px)").matches, () => null);
}
export function useMedia(q: string) {
  return useSyncExternalStore((cb) => { const m = matchMedia(q); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); }, () => matchMedia(q).matches, () => false);
}
const themeSubs = new Set<() => void>();
export function useTheme(): [Theme, () => void] {
  const theme = useSyncExternalStore((cb) => { themeSubs.add(cb); return () => themeSubs.delete(cb); }, () => (document.documentElement.dataset.theme as Theme) || "light", () => "light" as Theme);
  const toggle = useCallback(() => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("cp-theme", next); } catch { /* private mode */ }
    themeSubs.forEach((f) => f());
  }, []);
  return [theme, toggle];
}

/** Re-render on a clock, for "3 min ago" and the timeline's now line. */
export function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}

/** Run now, then on an interval while the tab is visible, and again on return. */
export function usePoll(fn: () => void, ms: number, again?: unknown) {
  const saved = useRef(fn);
  useEffect(() => { saved.current = fn; });
  useEffect(() => {
    const run = () => { if (!document.hidden) saved.current(); };
    run();
    const t = setInterval(run, ms);
    document.addEventListener("visibilitychange", run);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", run); };
  }, [ms, again]);
}

export interface Change { n: string; change: "created" | "updated" | "resolved"; escalated: boolean; at: string; id: string; c: Category; k: string; s: number; t: string; p: LonLat | null }
export interface Pulse { checkedAt: string | null; failing: number; checking: boolean; thinking: boolean }

/** Changes as the server records them. Nothing is shown here that did not come from a feed. */
export function useLive(onChange: (fresh: Change[]) => void) {
  const [recent, setRecent] = useState<Change[]>([]);
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [lost, setLost] = useState(false);
  const cursor = useRef(0), seen = useRef(false);
  usePoll(() => {
    const first = !seen.current;
    api<Pulse & { changes: Change[]; cursor: number }>(`live?since=${cursor.current}`).then((r) => {
      setLost(false);
      setPulse({ checkedAt: r.checkedAt, failing: r.failing, checking: r.checking, thinking: r.thinking });
      seen.current = true;
      cursor.current = Math.max(cursor.current, r.cursor);
      if (!r.changes.length) return;
      setRecent((old) => [...r.changes, ...old.filter((o) => !r.changes.some((c) => c.n === o.n))].slice(0, 40));
      if (!first) onChange(r.changes);
    }).catch(() => setLost(true));
  }, 15_000);
  return { recent, pulse, lost };
}

export function useVehicles(on: boolean, take: (v: Vehicle[]) => void) {
  const [count, setCount] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  usePoll(() => {
    if (!on) return;
    api<{ at: number; vehicles: Vehicle[] }>("vehicles").then((r) => { take(r.vehicles); setCount(r.vehicles.length); setFailed(false); }).catch(() => setFailed(true));
  }, 12_000, on);
  return { count, failed };
}
