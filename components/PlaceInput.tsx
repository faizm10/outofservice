"use client";
import { useEffect, useId, useState } from "react";
import { api, type Hit } from "./api";

export function PlaceInput({ label, value, onPick, placeholder }: { label: string; value: Hit | null; onPick(h: Hit | null): void; placeholder: string }) {
  const id = useId();
  const [text, setText] = useState(value?.label ?? "");
  const [res, setRes] = useState<{ q: string; hits: Hit[] }>({ q: "", hits: [] });
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const q = text.trim();
  useEffect(() => {
    if (q.length < 2 || value) return;
    const t = setTimeout(() => { api<Hit[]>(`search?q=${encodeURIComponent(q)}`).then((hits) => setRes({ q, hits })).catch(() => {}); }, 140);
    return () => clearTimeout(t);
  }, [q, value]);
  const hits = open && q.length >= 2 ? res.hits : [];
  const pick = (h: Hit) => { onPick(h); setText(h.label); setOpen(false); };
  return (
    <div className="relative rounded-2xl py-2.5 pr-3 pl-11 focus-within:bg-wash focus-within:shadow-[inset_0_0_0_2px_var(--you)]">
      <label htmlFor={id} className="block text-xs text-soft">{label}</label>
      <input id={id} className="w-full bg-transparent text-base font-semibold text-ink outline-none! placeholder:font-normal placeholder:text-faint" value={text} placeholder={placeholder} autoComplete="off" role="combobox" aria-expanded={hits.length > 0} aria-controls={`${id}-l`} aria-activedescendant={hits.length ? `${id}-${at}` : undefined}
        onChange={(e) => { setText(e.target.value); onPick(null); setOpen(true); setAt(0); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!hits.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setAt((at + 1) % hits.length); }
          if (e.key === "ArrowUp") { e.preventDefault(); setAt((at + hits.length - 1) % hits.length); }
          if (e.key === "Enter") { e.preventDefault(); pick(hits[at]); }
          if (e.key === "Escape") setOpen(false);
        }} />
      {hits.length > 0 && (
        <ul id={`${id}-l`} role="listbox" className="absolute left-0 z-30 mt-2 max-h-72 w-full overflow-auto rounded-xl border border-line bg-solid py-1 shadow-lg">
          {hits.map((h, i) => (
            <li key={h.label + i} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); pick(h); }} onMouseEnter={() => setAt(i)} className={`flex cursor-pointer justify-between gap-3 px-3 py-2 text-[15px] ${i === at ? "bg-wash" : ""}`}>
              <span>{h.label}</span><span className="shrink-0 text-xs text-soft">{h.kind === "major" ? "intersection" : h.kind}</span>
            </li>
          ))}
        </ul>
      )}
      {open && q.length >= 3 && !value && res.q === q && !res.hits.length && <p className="mt-1 text-sm text-soft">No match in Toronto. Try an intersection such as King and Bathurst.</p>}
    </div>
  );
}
