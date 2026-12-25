import type { SourceAdapter } from "./types";
import { ecccAlerts, ecccConditions } from "./eccc";
import { torontoDevelopment } from "./toronto-development";
import { torontoEvents } from "./toronto-events";
import { torontoRoads } from "./toronto-roads";
import { ttc } from "./ttc";

export const ADAPTERS: Record<string, SourceAdapter> = Object.fromEntries(
  [ttc, torontoRoads, ecccAlerts, ecccConditions, torontoDevelopment, torontoEvents].map((a) => [a.id, a]),
);
export type { SourceAdapter, SourceResult } from "./types";
