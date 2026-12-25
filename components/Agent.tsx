"use client";
import { useEffect, useRef, useState } from "react";
import type { AgentEvent, MapCommand } from "@/lib/agent/protocol";
import type { LonLat } from "@/lib/geo";
import { ago } from "./api";
import { useNow, type Pulse } from "./hooks";
import { Glyph } from "./icons";

interface Step { id: number; label: string; state: "run" | "done" | "fail"; note?: string }
export interface Turn { id: number; ask: string; steps: Step[]; text: string | null; suggest: string[]; failed?: boolean }

/** Conversation state lives above the panel, so collapsing it or changing screens never loses an answer in progress. */
export function useAgent(o: { centre(): LonLat; onMap(c: MapCommand): void; onWatch(id: string): void; onNeedCommute(): void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const next = useRef(1);
  async function ask(text: string) {
    const q = text.trim();
    if (q.length < 2 || busy) return;
    const id = next.current++;
    const patch = (f: (t: Turn) => Turn) => setTurns((all) => all.map((t) => (t.id === id ? f(t) : t)));
    const history = turns.slice(-4).flatMap((t) => [{ role: "user", text: t.ask }, ...(t.text ? [{ role: "assistant", text: t.text.slice(0, 1200) }] : [])]);
    setTurns((t) => [...t, { id, ask: q, steps: [], text: null, suggest: [] }]);
    setBusy(true);
    const take = (e: AgentEvent) => {
      if (e.t === "step") patch((t) => ({ ...t, steps: [...t.steps.filter((s) => s.id !== e.id), e].sort((a, b) => a.id - b.id) }));
      if (e.t === "map") o.onMap(e.cmd);
      if (e.t === "text") patch((t) => ({ ...t, text: e.text }));
      if (e.t === "suggest") patch((t) => ({ ...t, suggest: e.say }));
      if (e.t === "watch") o.onWatch(e.id);
      if (e.t === "need") o.onNeedCommute();
    };
    try {
      const res = await fetch("/api/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: q, center: o.centre(), history }) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? "Something went wrong. Try again.");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        buf += value ?? "";
        const lines = buf.split("\n");
        buf = lines.pop()!;
        for (const l of lines) if (l) take(JSON.parse(l));
        if (done) break;
      }
      patch((t) => (t.text ? t : { ...t, text: "I lost the connection before I finished. Try again.", failed: true }));
    } catch (e) {
      const m = e instanceof TypeError ? "Can’t reach the server. Check your connection and try again." : (e as Error).message;
      patch((t) => ({ ...t, text: m, failed: true }));
    } finally { setBusy(false); }
  }
  return { turns, busy, ask };
}

/** What the agent is doing right now, from the server's own run records. */
export function AgentStatus({ busy, step, pulse, watches, lost }: { busy: boolean; step?: string; pulse: Pulse | null; watches: number; lost: boolean }) {
  const now = useNow(5000);
  const live = busy || pulse?.thinking || pulse?.checking;
  const text = lost ? "Offline. Showing the last data received" : busy ? step ?? "Thinking" : pulse?.thinking ? "Weighing up a change for you" : pulse?.checking ? "Checking the city’s feeds" : pulse?.checkedAt ? `${watches ? `Monitoring ${watches} ${watches === 1 ? "thing" : "things"}. ` : ""}Feeds checked ${ago(now - Date.parse(pulse.checkedAt))}` : "Connecting";
  return <span className="flex min-w-0 items-center gap-1.5 text-xs text-soft"><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? "beat bg-weather" : lost || pulse?.failing ? "bg-road" : "bg-clear"}`} /><span className="truncate">{text}</span></span>;
}

const START = ["What’s happening in the city?", "Closures near Union Station", "How is the 504?", "Watch for new condos near King and Bathurst"];
export function AgentLog({ turns, busy, ask }: { turns: Turn[]; busy: boolean; ask(t: string): void }) {
  const end = useRef<HTMLDivElement>(null);
  const last = turns.at(-1);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [last?.steps.length, last?.text, turns.length]);
  const chips = (say: string[]) => <div className="mt-2 flex flex-col items-start gap-1.5">{say.map((s) => <button key={s} disabled={busy} className="rounded-xl border border-field px-3 py-1.5 text-left text-sm font-semibold hover:bg-wash" onClick={() => ask(s)}>{s}</button>)}</div>;
  if (!turns.length) return <div className="pt-1 text-[15px]"><p>Ask about anywhere in Toronto, or tell me what to keep watch on. I’ll show you on the map.</p>{chips(START)}</div>;
  return (
    <div role="log" aria-live="polite" className="space-y-5 pt-1">
      {turns.map((t) => (
        <article key={t.id} className="rise">
          <p className="ml-8 w-fit justify-self-end rounded-2xl rounded-br-md bg-ink px-3 py-1.5 text-[15px] text-onink">{t.ask}</p>
          <ul className="mt-2.5 space-y-1 text-sm text-soft">{t.steps.map((s) => <li key={s.id} className="flex items-start gap-2">{s.state === "run" ? <span className="beat mt-1.5 ml-1 mr-1 h-1.5 w-1.5 shrink-0 rounded-full bg-weather" /> : <Glyph i={s.state === "done" ? "check" : "close"} size={14} className={`mt-0.5 ${s.state === "done" ? "text-clear" : "text-transit"}`} />}<span>{s.label}{s.note ? `: ${s.note}` : ""}</span></li>)}{!t.text && !t.steps.length && <li className="beat">Working out what you need</li>}</ul>
          {t.text && <p className={`mt-2 text-[15px] leading-relaxed whitespace-pre-line ${t.failed ? "text-transit" : ""}`}>{t.text}</p>}
          {t === last && !!t.suggest.length && chips(t.suggest)}
        </article>
      ))}
      <div ref={end} />
    </div>
  );
}
export function AgentInput({ busy, ask, onFocus }: { busy: boolean; ask(t: string): void; onFocus?(): void }) {
  const [text, setText] = useState("");
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (busy || text.trim().length < 2) return; ask(text); setText(""); }}>
      <input className="field !rounded-full !py-2.5 !pl-4" aria-label="Ask CityPulse" placeholder="Ask, or say what to watch" maxLength={300} value={text} onFocus={onFocus} onChange={(e) => setText(e.target.value)} />
      <button aria-label="Send" disabled={busy || text.trim().length < 2} className="shrink-0 rounded-full bg-you p-3 text-onyou disabled:opacity-40"><Glyph i="send" /></button>
    </form>
  );
}
