"use client";
import { useEffect, useMemo } from "react";
import { clock12, hhmm12 } from "./api";
import { Glyph } from "./icons";
import type { CityFeature } from "./map/engine";

const BINS = 96;
/** The day as the feeds publish it: how much is in effect every 15 minutes, from start and end times and work hours. */
export function Timeline({ features, now, at, onAt, playing, onPlay, trips, recordedFrom }: {
  features: CityFeature[]; now: number; at: number | null; onAt(m: number | null): void; playing: boolean; onPlay(p: boolean): void; trips: string[]; recordedFrom: number;
}) {
  const bins = useMemo(() => {
    const d = new Array<number>(BINS + 1).fill(0);
    for (const f of features) for (const [s, e] of f.properties.x) { d[Math.floor(s / 15)]++; d[Math.min(BINS, Math.ceil(e / 15))]--; }
    for (let i = 1; i < BINS; i++) d[i] += d[i - 1];
    return d.slice(0, BINS);
  }, [features]);
  const max = Math.max(1, ...bins), t = at ?? now;
  const count = useMemo(() => features.filter((f) => f.properties.x.some(([s, e]) => t >= s && t < e)).length, [features, t]);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => { const n = Math.floor(t / 15) * 15 + 15; if (n >= 1440) { onPlay(false); onAt(null); } else onAt(n); }, 260);
    return () => clearInterval(id);
  }, [playing, t, onAt, onPlay]);

  const state = at === null ? "Live" : at > now ? "Scheduled for later today" : at < recordedFrom ? `Earlier today. Recording began at ${clock12(recordedFrom)}, so anything that ended before then is missing` : "Earlier today";
  return (
    <div className="flex items-center gap-3">
      <button className="shrink-0 rounded-full bg-raised p-3 text-ink" aria-label={playing ? "Pause" : "Play the day"} onClick={() => { if (!playing && at === null) onAt(0); onPlay(!playing); }}><Glyph i={playing ? "pause" : "play"} size={16} /></button>
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-baseline gap-2 text-sm">
          <strong className="shrink-0 text-[15px]">{clock12(t)}</strong>
          <span title={state} className={`flex min-w-0 items-center gap-1.5 ${at === null ? "text-clear" : "text-soft"}`}>{at === null && <span className="beat inline-block h-1.5 w-1.5 rounded-full bg-current" />}<span className="truncate">{state}</span></span>
          <span className="ml-auto shrink-0 text-soft">{count.toLocaleString("en-CA")} in effect</span>
          {at !== null && <button className="shrink-0 font-bold" onClick={() => { onPlay(false); onAt(null); }}>Back to live</button>}
        </div>
        <div className="relative h-7">
          <div className="absolute inset-0 flex items-end gap-[2px]" aria-hidden>{bins.filter((_, i) => i % 2 === 0).map((_, i) => <span key={i} className={`flex-1 rounded-[2px] bg-ink transition-opacity ${(i + 0.5) * 30 < t ? "opacity-55" : "opacity-[.17]"}`} style={{ height: `${Math.max(4, (Math.max(bins[i * 2], bins[i * 2 + 1]) / max) * 100)}%` }} />)}</div>
          {trips.map((h) => <span key={h} title={`You travel at ${hhmm12(h)}`} className="absolute -top-1 h-2 w-2 -translate-x-1/2 rounded-full bg-you" style={{ left: `${((+h.slice(0, 2) * 60 + +h.slice(3)) / 1440) * 100}%` }} />)}
          {at !== null && <span className="absolute top-0 h-full border-l border-dashed border-clear" style={{ left: `${(now / 1440) * 100}%` }} />}
          <span className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-[3px] -translate-x-1/2 rounded-full bg-you shadow-[0_0_10px_var(--you)]" style={{ left: `${(t / 1440) * 100}%` }} />
          <input type="range" min={0} max={1435} step={5} value={Math.round(t)} aria-label="Time of day" aria-valuetext={`${clock12(t)}, ${state}, ${count} in effect`} className="scrub absolute inset-0 h-full w-full" onChange={(e) => { onPlay(false); onAt(+e.target.value); }} />
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-faint"><span>12 a.m.</span><span>6</span><span>Noon</span><span>6</span><span>12 a.m.</span></div>
      </div>
    </div>
  );
}
