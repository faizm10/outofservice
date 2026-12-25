import type { Category } from "@/lib/types";

export const ICON_PATH: Record<Category, string> = {
  transit: "M6 4h12v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM6 10h12M9 14h.01M15 14h.01M8 20l2-3M16 20l-2-3",
  road: "M12 4 21 19H3zM12 10v4M12 16.5h.01",
  weather: "M7 17a4 4 0 0 1 .5-8A5.5 5.5 0 0 1 18 10.5 3.3 3.3 0 0 1 17.5 17z",
  development: "M5 20V8l7-4v16M12 9h7v11M3 20h18M8 11h.01M8 15h.01M15.5 13h.01M15.5 16.5h.01",
  event: "M5 6h14v14H5zM5 10h14M9 4v4M15 4v4",
};
const UI = {
  close: "M6 6l12 12M18 6 6 18", chevron: "m9 5 7 7-7 7", down: "m5 9 7 7 7-7", up: "m5 15 7-7 7 7", plus: "M12 5v14M5 12h14", minus: "M5 12h14",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5", moon: "M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5",
  swap: "M8 4v15M8 4 4.5 7.5M8 4l3.5 3.5M16 20V5M16 20l3.5-3.5M16 20l-3.5-3.5", tilt: "M4 17 12 21l8-4M4 12l8 4 8-4M12 3l8 4.5-8 4.5-8-4.5z", gear: "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4", play: "M8 5v14l11-7z", pause: "M8 5v14M16 5v14",
  send: "M5 12h14M13 6l6 6-6 6", bus: "M5 5h14v12H5zM5 11h14M8 17v2M16 17v2M8.5 14h.01M15.5 14h.01", area: "M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14", check: "M5 12.5l4.5 4.5L19 7.5", eye: "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5",
};
export const Glyph = ({ i, size = 18, className = "" }: { i: keyof typeof UI; size?: number; className?: string }) => (
  <svg className={`shrink-0 ${className}`} width={size} height={size} viewBox="0 0 24 24" fill={i === "play" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={UI[i]} /></svg>
);
export const Icon = ({ c, size = 18 }: { c: Category; size?: number }) => (
  <svg className="shrink-0" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={`var(--${c})`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={ICON_PATH[c]} /></svg>
);
export const Problem = ({ children }: { children: React.ReactNode }) => <p role="alert" className="mt-2 text-sm text-transit">{children}</p>;
