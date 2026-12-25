import type { CityEvent } from "@/lib/types";

export interface MuteRule { eventId?: string; category?: string; kind?: string; route?: string; watchId?: string }
export interface Memory { id: string; kind: "mute" | "preference" | "fact"; content: string; rule: MuteRule; source: string }

/** Every field present in the rule must match. An empty rule mutes nothing. */
export function mutedBy(ev: CityEvent, watchId: string, memories: Memory[]): Memory | null {
  return memories.find((m) => {
    if (m.kind !== "mute") return false;
    const r = m.rule;
    const checks = [
      r.eventId && r.eventId === ev.id, r.category && r.category === ev.category, r.kind && r.kind === ev.kind,
      r.route && !!ev.transit?.routes.includes(r.route), r.watchId && r.watchId === watchId,
    ].filter((c) => c !== undefined && c !== "");
    return checks.length > 0 && checks.every(Boolean);
  }) ?? null;
}

/** What "not useful" should teach us: this kind of thing, on this route, for this watch. Never a whole category. */
export function ruleFromFeedback(ev: CityEvent, watchId: string): { rule: MuteRule; content: string } {
  const route = ev.transit?.routes.length === 1 ? ev.transit.routes[0] : undefined;
  if (ev.severity >= 3) return { rule: { eventId: ev.id }, content: `Skip “${ev.title}”` };
  return { rule: { watchId, kind: ev.kind, ...(route ? { route } : {}) }, content: `Skip “${ev.kind.toLowerCase()}”${route ? ` on ${route}` : ""} for this watch` };
}
