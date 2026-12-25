import type { Itinerary } from "@/lib/types";
import type { Insight } from "./api";

/** The trip as a line diagram, with the affected stretch marked in place. */
export function CommuteStrip({ trip, insights, from, to }: { trip: Itinerary; insights: Insight[]; from: string; to: string }) {
  const legs = trip.legs.filter((l) => l.kind !== "walk" || l.minutes >= 3);
  const total = legs.reduce((s, l) => s + Math.max(l.minutes, 4), 0);
  return (
    <div className="mt-4" role="img" aria-label={`Trip from ${from} to ${to}: ${trip.label}, about ${trip.minutes} minutes`}>
      <div className="flex items-end">
        {legs.map((l, i) => {
          const name = l.routeName ?? l.streets?.[0];
          const hits = insights.filter((x) => l.kind !== "walk" && x.category !== "weather" && x.evidence.leg === name);
          const real = hits.filter((x) => x.decision !== "suppress");
          const names = l.stops?.map((s) => s.name) ?? [];
          const walk = l.kind === "walk";
          return (
            <div key={i} style={{ flexGrow: Math.max(l.minutes, 4) / total, flexBasis: 0 }} className="min-w-0">
              <div className="mb-1.5 truncate pr-2 text-xs font-semibold">{walk ? <span className="font-normal text-soft">Walk {l.minutes}</span> : l.kind === "street" ? trip.label.replace("via ", "") : name!.startsWith("Line") ? name : l.route}</div>
              <div className="relative h-4">
                <div className={`absolute top-[5px] right-0 left-0 h-[6px] ${walk ? "border-t-[3px] border-dotted border-you/50 top-[7px]" : "rounded-full bg-you"}`} />
                {hits.map((x) => {
                  const ks = (x.evidence.hitStops ?? []).map((s) => names.indexOf(s)).filter((k) => k >= 0);
                  const n = Math.max(1, names.length - 1);
                  const a = ks.length > 1 ? Math.min(...ks) / n : 0, b = ks.length > 1 ? Math.max(...ks) / n : 1;
                  const minor = x.decision === "suppress";
                  if (minor && ks.length < 2) return null;
                  return <div key={x.id} className={`absolute top-[5px] h-[6px] ${minor ? "bg-road" : "bg-transit"}`} style={{ left: `${a * 100}%`, width: `${Math.max(3, (b - a) * 100)}%` }} title={x.title} />;
                })}
                {!walk && <span className={`absolute top-0 -left-px h-4 w-4 rounded-full border-[4px] bg-solid ${real.length ? "border-transit" : "border-you"}`} />}
              </div>
            </div>
          );
        })}
        <span className="mb-0 h-4 w-4 shrink-0 rounded-full border-[4px] border-you bg-solid" />
      </div>
      <div className="mt-1.5 flex justify-between text-xs text-soft"><span>{from}</span><span>{to}</span></div>
    </div>
  );
}
