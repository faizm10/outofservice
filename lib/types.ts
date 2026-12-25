import { z } from "zod";
import type { Geometry } from "geojson";
import type { LonLat } from "@/lib/geo";

export const CATEGORIES = ["transit", "road", "weather", "development", "event"] as const;
export type Category = (typeof CATEGORIES)[number];

/** 0 = informational, 1 = minor, 2 = moderate, 3 = major, 4 = severe. */
export type Severity = 0 | 1 | 2 | 3 | 4;

/** Local-time weekly windows, 0 = Sunday. An overnight window has end < start. */
export type Schedule = { days: number[]; start: string; end: string }[];

export interface TransitScope {
  routes: string[];
  /** Station-level stop ids (platforms are mapped to their parent). Empty = the whole route. */
  stops: string[];
  /** GTFS direction_id when the alert is one-directional. */
  dir?: number;
  /** Lifts, escalators and washrooms do not delay trains. */
  accessibilityOnly?: boolean;
  /** Computed from published zone length and speeds, when the source provides them. */
  delaySec?: number;
}

/** The one shape every source is normalized into. */
export interface CityEvent {
  id: string;
  cityId: string;
  source: string;
  category: Category;
  kind: string;
  severity: Severity;
  title: string;
  summary: string;
  startsAt: string | null;
  endsAt: string | null;
  schedule: Schedule | null;
  geometry: Geometry | null;
  transit: TransitScope | null;
  tags: string[];
  url: string | null;
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const pointSchema = z.tuple([z.number(), z.number()]);
export const windowSchema = z.object({ days: z.array(z.number().int().min(0).max(6)).min(1), start: hhmm, end: hhmm });
export type TimeWindow = z.infer<typeof windowSchema>;

/** A validated, executable subscription. Goals in plain language compile to this. */
export const watchSpecSchema = z.object({
  title: z.string().min(1).max(80),
  scope: z.discriminatedUnion("type", [
    z.object({ type: z.literal("commute"), commuteId: z.string() }),
    z.object({ type: z.literal("place"), label: z.string(), at: pointSchema, radiusM: z.number().min(100).max(5000), area: z.string().optional().describe("Neighbourhood name. Its boundary replaces the radius") }),
    z.object({ type: z.literal("routes"), routes: z.array(z.string()).min(1).max(12) }),
    z.object({ type: z.literal("city") }),
  ]),
  categories: z.array(z.enum(CATEGORIES)).min(1),
  keywords: z.array(z.string().min(2).max(40)).max(10).default([]),
  minSeverity: z.number().int().min(0).max(4).default(0),
});
export type WatchSpec = z.infer<typeof watchSpecSchema>;

export type Mode = "transit" | "drive" | "bike";

export interface Leg {
  kind: "walk" | "transit" | "street";
  minutes: number;
  geometry: LonLat[];
  /** transit */
  route?: string;
  routeName?: string;
  routeType?: number;
  color?: string;
  dir?: number;
  headsign?: string;
  stops?: { id: string; name: string; at: LonLat }[];
  /** street */
  streets?: string[];
}
export interface Itinerary {
  mode: Mode;
  minutes: number;
  label: string;
  legs: Leg[];
}
export interface Place { label: string; at: LonLat }
export interface Commute {
  id: string;
  from: Place;
  to: Place;
  mode: Mode;
  days: number[];
  departAt: string;
  returnAt: string;
  outbound: Itinerary;
  inbound: Itinerary;
}

export type Decision = "notify" | "digest" | "suppress";
export interface Reason { code: string; text: string }
