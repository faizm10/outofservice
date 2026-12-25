import type { LonLat } from "@/lib/geo";
import type { Category, Commute, Itinerary } from "@/lib/types";

export type MapCommand =
  | { do: "fly"; at: LonLat; zoom?: number }
  | { do: "highlight"; ids: string[]; at: LonLat[] }
  | { do: "trip"; trip: Itinerary; ends: Pick<Commute, "from" | "to"> }
  | { do: "route"; id: string }
  | { do: "area"; name: string }
  | { do: "layers"; on: Category[]; keep?: boolean }
  | { do: "home" };

/** One line of the agent's response stream. Steps are sent when a tool really starts and finishes. */
export type AgentEvent =
  | { t: "step"; id: number; label: string; state: "run" | "done" | "fail"; note?: string }
  | { t: "map"; cmd: MapCommand }
  | { t: "text"; text: string; by: "model" | "rules" }
  | { t: "suggest"; say: string[] }
  | { t: "watch"; id: string }
  | { t: "need"; need: "commute" };
