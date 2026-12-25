import { describe, expect, it } from "vitest";
import { planByRules, windowFor } from "@/lib/agent/city";
import { inRing } from "@/lib/geo";
import { evaluate } from "@/lib/match/evaluate";
import { hoodAt, hoodByName, hoodCentre, neighbourhoods } from "@/lib/plan/network";
import { daySpans } from "@/lib/time";
import type { CityEvent, WatchSpec } from "@/lib/types";

const TZ = "America/Toronto";
describe("timeline spans", () => {
  const day = "2026-12-23"; // a Wednesday
  it("covers the whole day without dates or hours", () => expect(daySpans({ startsAt: null, endsAt: null, schedule: null }, day, TZ)).toEqual([[0, 1440]]));
  it("uses work hours", () => expect(daySpans({ startsAt: null, endsAt: null, schedule: [{ days: [3], start: "07:00", end: "15:30" }] }, day, TZ)).toEqual([[420, 930]]));
  it("splits overnight work into both ends of the day", () => expect(daySpans({ startsAt: null, endsAt: null, schedule: [{ days: [0, 1, 2, 3, 4, 5, 6], start: "22:00", end: "05:00" }] }, day, TZ)).toEqual([[0, 300], [1320, 1440]]));
  it("stops when the event ends", () => expect(daySpans({ startsAt: null, endsAt: "2026-12-23T17:00:00Z", schedule: null }, day, TZ)).toEqual([[0, 720]]));
  it("is empty on other days", () => expect(daySpans({ startsAt: "2026-12-25T05:00:00Z", endsAt: null, schedule: null }, day, TZ)).toEqual([]));
});

describe("neighbourhoods", () => {
  it("has all 158 and finds the right one", () => {
    expect(neighbourhoods("toronto")).toHaveLength(158);
    expect(hoodAt("toronto", [-79.4005, 43.6545])).toMatch(/Kensington/);
    expect(hoodAt("toronto", [-79.2, 43.5])).toBeNull();
  });
  it("matches events by boundary, not distance", () => {
    const h = hoodByName("toronto", hoodAt("toronto", [-79.4005, 43.6545])!)!;
    const spec: WatchSpec = { title: "x", scope: { type: "place", label: h[0], at: hoodCentre(h), radiusM: 1500, area: h[0] }, categories: ["road"], keywords: [], minSeverity: 0 };
    const ev = (at: [number, number]): CityEvent => ({ id: "e", cityId: "toronto", source: "s", category: "road", kind: "k", severity: 2, title: "t", summary: "", startsAt: null, endsAt: null, schedule: null, geometry: { type: "Point", coordinates: at }, transit: null, tags: [], url: null });
    const ctx = { now: new Date("2026-12-23T15:00:00Z"), cityId: "toronto" };
    expect(evaluate(ev([-79.4005, 43.6545]), spec, ctx)?.reasons[0].text).toBe(`In ${h[0]}`);
    const outside: [number, number] = [-79.387, 43.6545];
    expect(h[1].some((r) => inRing(outside, r))).toBe(false);
    expect(evaluate(ev(outside), spec, ctx)).toBeNull();
  });
});

describe("agent without a model", () => {
  const cases: [string, object][] = [
    ["Watch the 504 for delays", { tool: "watch" }], ["Tell me when something closes near Union Station", { tool: "watch" }],
    ["How is the 504?", { tool: "route", route: "504" }], ["Is line 1 running?", { tool: "route", route: "1" }],
    ["from Union Station to High Park by bike", { tool: "trip", from: "Union Station", to: "High Park", mode: "bike" }],
    ["Is my commute ok?", { tool: "commute" }], ["Closures near Union Station", { tool: "near", place: "Union Station", categories: ["road"], when: "now" }],
    ["Events near Kensington Market tonight", { tool: "near", categories: ["event"], when: "tonight" }],
    ["What's happening in the city?", { tool: "city" }], ["What's happening here?", { tool: "near", place: null }], ["hello", { tool: "help" }],
  ];
  it.each(cases)("%s", (text, want) => expect(planByRules(text)).toMatchObject(want));
  it("bounds a weekend correctly", () => {
    const [a, b] = windowFor("weekend", new Date("2026-12-23T15:00:00Z"), TZ);
    expect([a.toISOString(), b.toISOString()]).toEqual(["2026-12-26T05:00:00.000Z", "2026-12-28T05:00:00.000Z"]);
  });
});
