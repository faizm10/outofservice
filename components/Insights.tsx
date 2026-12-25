"use client";
import { useState } from "react";
import { api, type Insight } from "./api";
import { Glyph, Icon, Problem } from "./icons";

const when = (iso: string) => {
  const d = new Date(iso), o = { timeZone: "America/Toronto" } as const;
  const day = (x: Date) => x.toLocaleDateString("en-CA", o);
  const now = new Date();
  const t = d.toLocaleTimeString("en-CA", { ...o, hour: "numeric", minute: "2-digit" });
  if (d.getTime() - now.getTime() < 60_000) return "Now";
  if (day(d) === day(now)) return `Today, ${t}`;
  if (day(d) === day(new Date(now.getTime() + 864e5))) return `Tomorrow, ${t}`;
  return d.toLocaleDateString("en-CA", { ...o, weekday: "long", month: "short", day: "numeric" });
};

export function InsightRow({ x, open, onToggle, onChanged }: { x: Insight; open: boolean; onToggle(): void; onChanged(): void }) {
  const [error, setError] = useState<string | null>(null);
  const send = (feedback: string) => api(`insights/${x.id}`, "POST", { feedback }).then(onChanged).catch((e: Error) => setError(e.message));
  return (
    <li className="border-t border-line first:border-t-0">
      <button className="flex w-full gap-3 py-3 text-left" aria-expanded={open} onClick={onToggle}>
        <span className="mt-0.5 shrink-0"><Icon c={x.category} size={20} /></span>
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] leading-snug ${x.decision === "notify" ? "font-bold" : "font-semibold"}`}>{x.headline}</span>
          {x.action ? <span className="mt-0.5 block text-sm">{x.action}</span> : <span className="mt-0.5 block truncate text-sm text-soft">{x.evidence.nextAt ? when(x.evidence.nextAt) : x.reasons[0]?.text}</span>}
        </span>
      </button>
      {open && (
        <div className="rise pb-4 pl-8 text-sm">
          {x.title !== x.headline && <p className="font-semibold">{x.title}</p>}
          {x.body && <p className="mt-1 whitespace-pre-line text-soft">{x.body.length > 420 ? `${x.body.slice(0, 420).replace(/\s+\S*$/, "")}…` : x.body}</p>}
          <p className="mt-3 font-semibold">Why you’re seeing this</p>
          <ul className="mt-0.5 list-disc pl-4 text-soft">{x.reasons.map((r, i) => <li key={i}>{r.text}</li>)}{x.evidence.nextAt && <li>First affects you: {when(x.evidence.nextAt)}</li>}</ul>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
            {x.url && <a className="link" href={x.url} target="_blank" rel="noreferrer">Official source</a>}
            {x.feedback === "useful" ? <span className="text-clear">Marked useful</span> : <button className="font-semibold" onClick={() => send("useful")}>Useful</button>}
            <button className="font-semibold" onClick={() => send("not_useful")}>Not useful</button>
          </div>
          {error && <Problem>{error}</Problem>}
        </div>
      )}
    </li>
  );
}

export function RuledOut({ items }: { items: Insight[] }) {
  if (!items.length) return null;
  return (
    <details className="border-t border-line py-3">
      <summary className="flex items-center gap-2 text-sm font-semibold text-soft"><Glyph i="chevron" size={14} className="chev" />{items.length} checked and ruled out</summary>
      <ul className="mt-2 space-y-2.5 pl-[22px] text-sm">
        {items.slice(0, 30).map((x) => <li key={x.id}><span className="block">{x.title}</span><span className="block text-soft">{(x.reasons.find((r) => ["muted", "time_miss", "delay"].includes(r.code)) ?? { text: "Too minor to change your trip" }).text}</span></li>)}
      </ul>
    </details>
  );
}
