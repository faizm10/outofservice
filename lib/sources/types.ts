import type { CityConfig } from "@/lib/cities";
import type { CityEvent } from "@/lib/types";

export interface FetchContext { city: CityConfig; now: Date; etag: string | null }
export interface SourceResult {
  events: CityEvent[];
  /** The source confirmed nothing changed. Existing events are left alone. */
  notModified?: boolean;
  /** Part of the source failed. Upsert what we have but do not resolve missing events. */
  partial?: boolean;
  rejected?: number;
  etag?: string | null;
  note?: string;
  /** Non-event data to keep, such as current weather. */
  meta?: Record<string, unknown>;
}
export interface SourceAdapter {
  id: string;
  label: string;
  homepage: string;
  everyMinutes: number;
  /** Fewer items than this is treated as a broken feed, not as good news. */
  minExpected: number;
  fetch(ctx: FetchContext): Promise<SourceResult>;
}
