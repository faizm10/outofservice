"use client";
import { animate, motion, useDragControls, useMotionValue, type PanInfo } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Glyph } from "./icons";

/** A floating glass panel. Drag it by its header, nudge it with arrow keys, double-click to send it home. */
export function Panel({ title, label, children, bounds, className = "", actions, footer, open, onOpen, page }: {
  title: React.ReactNode; label: string; children: React.ReactNode; bounds: React.RefObject<HTMLElement | null>; className?: string; actions?: React.ReactNode; footer?: React.ReactNode; open: boolean; onOpen(open: boolean): void; /** Changing it starts the content again from the top. */ page?: string;
}) {
  const drag = useDragControls(), x = useMotionValue(0), y = useMotionValue(0);
  const home = () => { animate(x, 0, { duration: 0.3 }); animate(y, 0, { duration: 0.3 }); };
  return (
    <motion.section aria-label={label} drag dragControls={drag} dragListener={false} dragMomentum={false} dragElastic={0.04} dragConstraints={bounds} style={{ x, y }} className={`glass pointer-events-auto absolute flex flex-col overflow-hidden rounded-[22px] ${className}`}>
      <header className="flex shrink-0 cursor-grab touch-none items-center gap-2 py-2.5 pr-2 pl-4 select-none active:cursor-grabbing" onPointerDown={(e) => { if (!(e.target as HTMLElement).closest("button, a, input")) drag.start(e); }} onDoubleClick={home}>
        <button aria-label={`Move ${label}. Use the arrow keys, or Home to reset.`} className="sr-only focus:not-sr-only focus:rounded focus:px-1 focus:text-xs"
          onKeyDown={(e) => { const d = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[e.key]; if (e.key === "Home") home(); if (d) { e.preventDefault(); x.set(x.get() + d[0]); y.set(y.get() + d[1]); } }}>Move</button>
        <div className="min-w-0 flex-1">{title}</div>
        {actions}
        <button aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${label}`} className="rounded-lg p-2 text-soft hover:text-ink" onClick={() => onOpen(!open)}><Glyph i={open ? "up" : "down"} size={16} /></button>
      </header>
      {open && <div key={page} className="scroll min-h-0 flex-1 px-4 pb-4">{children}</div>}
      {footer && <div className="shrink-0 px-3 pb-3">{footer}</div>}
    </motion.section>
  );
}

/** The phone version: a sheet with three stops. The handle drags; the content scrolls. */
export function Sheet({ label, header, children, stop, onStop, page }: { label: string; page: string; header: React.ReactNode; children: React.ReactNode; stop: 0 | 1 | 2; onStop(s: 0 | 1 | 2): void }) {
  const drag = useDragControls(), y = useMotionValue(400), box = useRef<HTMLElement>(null);
  const [h, setH] = useState(0);
  const first = useRef(true);
  useEffect(() => { const el = box.current!; const o = new ResizeObserver(() => setH(el.offsetHeight)); o.observe(el); return () => o.disconnect(); }, []);
  const at = (s: number) => (s === 0 ? h - 128 : s === 1 ? h * 0.54 : 0);
  useEffect(() => { if (!h) return; const to = stop === 0 ? h - 128 : stop === 1 ? h * 0.54 : 0; if (first.current) { y.set(to); first.current = false; } else { const a = animate(y, to, { type: "spring", stiffness: 380, damping: 38 }); return () => a.stop(); } }, [stop, h, y]);
  const end = (_: unknown, i: PanInfo) => {
    const want = y.get() + i.velocity.y * 0.15;
    const s = ([0, 1, 2] as const).reduce((a, b) => (Math.abs(at(b) - want) < Math.abs(at(a) - want) ? b : a));
    if (s === stop) animate(y, at(s), { type: "spring", stiffness: 380, damping: 38 }); else onStop(s);
  };
  return (
    <motion.section ref={box} aria-label={label} drag="y" dragControls={drag} dragListener={false} dragMomentum={false} dragElastic={0.05} dragConstraints={{ top: 0, bottom: Math.max(0, h - 128) }} onDragEnd={end} style={{ y }} className="glass pointer-events-auto absolute inset-x-0 bottom-0 flex h-[calc(100dvh-64px)] flex-col rounded-t-3xl">
      <div className="shrink-0 touch-none px-5 pt-2" onPointerDown={(e) => { if (!(e.target as HTMLElement).closest("button:not([data-grip]), a, input")) drag.start(e); }}>
        <button data-grip aria-label={stop === 2 ? "Shrink panel" : "Expand panel"} className="mx-auto block px-6 py-1.5" onClick={() => onStop(stop === 2 ? 0 : ((stop + 1) as 1 | 2))}><span className="block h-1 w-10 rounded-full bg-field" /></button>
        {header}
      </div>
      <div key={page} className="scroll min-h-0 flex-1 px-5" style={{ paddingBottom: 24 + (stop === 1 ? h * 0.54 : 0) }}>{children}</div>
    </motion.section>
  );
}
