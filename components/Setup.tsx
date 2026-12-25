"use client";
import { useEffect, useRef, useState } from "react";
import type { Commute, Itinerary, Mode } from "@/lib/types";
import { api, type Hit } from "./api";
import { Glyph, Problem } from "./icons";
import { PlaceInput } from "./PlaceInput";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MODES: [Mode, string][] = [["transit", "Transit"], ["drive", "Drive"], ["bike", "Bike"]];

export function Setup({ commute, stepFree: sf, onPreview, onSaved, onCancel }: { commute: Commute | null; stepFree: boolean; onPreview(i: Itinerary | null, ends: Pick<Commute, "from" | "to"> | null): void; onSaved(): void; onCancel?: () => void }) {
  const known = (p?: { label: string; at: [number, number] }) => (p ? { ...p, kind: "saved" } : null);
  const [from, setFrom] = useState<Hit | null>(known(commute?.from));
  const [to, setTo] = useState<Hit | null>(known(commute?.to));
  const [mode, setMode] = useState<Mode>(commute?.mode ?? "transit");
  const [days, setDays] = useState(commute?.days ?? [1, 2, 3, 4, 5]);
  const [departAt, setDepart] = useState(commute?.departAt ?? "08:15");
  const [returnAt, setReturn] = useState(commute?.returnAt ?? "17:30");
  const [stepFree, setStepFree] = useState(sf);
  const [options, setOptions] = useState<Itinerary[] | null>(null);
  const [pick, setPick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flips, setFlips] = useState(0);
  const latest = useRef(0);

  async function run(fn: () => Promise<void>) { setBusy(true); setError(null); try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  /** Look for routes as soon as both ends are known. Only the newest search may answer. */
  const plan = (a: Hit | null, b: Hit | null, m: Mode) => {
    const mine = ++latest.current;
    setOptions(null); setError(null);
    if (!a || !b) { setBusy(false); return; }
    setBusy(true);
    api<Itinerary[]>("plan", "POST", { from: a.at, to: b.at, mode: m }).then((list) => {
      if (mine !== latest.current) return;
      const keep = Math.max(0, list.findIndex((o) => o.label === commute?.outbound.label));
      setOptions(list); setPick(keep); onPreview(list[keep], { from: a, to: b });
    }).catch((e: Error) => { if (mine === latest.current) setError(e.message); }).finally(() => { if (mine === latest.current) setBusy(false); });
  };
  const start = useRef(() => plan(from, to, mode));
  useEffect(() => { const t = setTimeout(() => start.current(), 0); return () => clearTimeout(t); }, []);
  const save = () => run(async () => {
    await api("commute", "PUT", { from: { label: from!.label, at: from!.at }, to: { label: to!.label, at: to!.at }, mode, days, departAt, returnAt, option: options![pick].label, stepFree });
    onSaved();
  });

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (options) save(); else plan(from, to, mode); }} className="space-y-3">
      <div className="group-box relative">
        <span aria-hidden className="absolute top-[31px] left-[18px] h-3 w-3 rounded-full border-[3px] border-you" />
        <span aria-hidden className="absolute top-[48px] bottom-[43px] left-[23px] border-l-2 border-dotted border-field" />
        <span aria-hidden className="absolute bottom-[25px] left-[18px] h-3 w-3 rounded-full bg-you" />
        <PlaceInput key={`f${flips}`} label="From" value={from} onPick={(h) => { setFrom(h); plan(h, to, mode); }} placeholder="Address or station" />
        <div className="mr-14 ml-11 border-t border-line" />
        <PlaceInput key={`t${flips}`} label="To" value={to} onPick={(h) => { setTo(h); plan(from, h, mode); }} placeholder="Address or station" />
        <button type="button" aria-label="Swap start and destination" className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full bg-raised p-2 text-ink disabled:opacity-40" disabled={!from && !to} onClick={() => { setFrom(to); setTo(from); setFlips(flips + 1); plan(to, from, mode); }}><Glyph i="swap" size={16} /></button>
      </div>
      <div role="group" aria-label="How you travel" className="group-box grid grid-cols-3 p-1">{MODES.map(([m, l]) => <button type="button" key={m} aria-pressed={mode === m} className={`rounded-xl py-2 text-sm font-semibold transition-colors ${mode === m ? "bg-raised text-ink shadow-sm" : "text-soft hover:text-ink"}`} onClick={() => { setMode(m); plan(from, to, m); }}>{l}</button>)}</div>
      <div className="group-box">
        <div className="grid grid-cols-2 divide-x divide-line">
          <label className="px-3.5 py-2.5 text-xs text-soft">Leave at<input type="time" required className="time" value={departAt} onChange={(e) => setDepart(e.target.value)} /></label>
          <label className="px-3.5 py-2.5 text-xs text-soft">Head home at<input type="time" required className="time" value={returnAt} onChange={(e) => setReturn(e.target.value)} /></label>
        </div>
        <div role="group" aria-label="Days you travel" className="flex justify-between border-t border-line px-3 py-2.5">
          {DAYS.map((d, i) => { const on = days.includes(i); return <button type="button" key={d} aria-label={d} aria-pressed={on} className={`h-9 w-9 rounded-full text-sm font-semibold transition-colors ${on ? "bg-you/18 text-ink" : "text-faint hover:text-ink"}`} onClick={() => setDays(on && days.length > 1 ? days.filter((x) => x !== i) : [...new Set([...days, i])].sort())}>{d[0]}</button>; })}
        </div>
      </div>
      {mode === "transit" && <label className="flex items-center gap-2.5 px-1 py-1 text-sm text-soft"><input type="checkbox" className="h-4 w-4 accent-[var(--you)]" checked={stepFree} onChange={(e) => setStepFree(e.target.checked)} />I need elevators and step-free access</label>}

      {options && (
        <fieldset className="rise">
          <legend className="mb-1.5 px-1 text-xs text-soft">Which way do you go?</legend>
          <div className="group-box divide-y divide-line overflow-hidden">
            {options.map((o, i) => (
              <label key={o.label} className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 ${pick === i ? "bg-wash" : ""}`}>
                <input type="radio" name="option" className="h-4 w-4 accent-[var(--you)]" checked={pick === i} onChange={() => { setPick(i); onPreview(o, { from: from!, to: to! }); }} />
                <span className="flex-1 text-[15px] font-semibold">{o.label}</span><span className="text-sm text-soft">{o.minutes} min</span>
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-soft">{mode === "transit" ? "Typical weekday times from the TTC schedule." : "Typical times, without live traffic."}</p>
        </fieldset>
      )}
      {error && <Problem>{error}</Problem>}
      <div className="flex items-center gap-4">
        <button className="btn flex-1" disabled={busy || !from || !to}>{busy ? (options ? "Saving…" : "Finding routes…") : options || !from || !to ? (commute ? "Save commute" : "Watch this commute") : "Try again"}</button>
        {onCancel && <button type="button" className="text-sm font-semibold text-soft" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
