import { transitNet } from "@/lib/plan/network";
export function stationId(line: string, name: string): string {
  const n = transitNet("toronto");
  for (const p of n.patterns) if (p.route === line) for (const s of p.stops) if (n.stops[s][1] === name) return n.stops[s][0];
  throw new Error(`No ${name} on line ${line}`);
}
