import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TORONTO } from "@/lib/cities";
import { validEvent } from "@/lib/pipeline/ingest";
import { parseWeatherAlerts } from "@/lib/sources/eccc";
import { parseDevelopment } from "@/lib/sources/toronto-development";
import { streamArray } from "@/lib/sources/toronto-events";
import { parseRoads, parseSchedule } from "@/lib/sources/toronto-roads";
import { parseGtfsRt, parseLive } from "@/lib/sources/ttc";
import { geocodeAddress } from "@/lib/plan/search";
import { distM, type LonLat } from "@/lib/geo";

const file = (n: string) => readFileSync(`tests/fixtures/${n}`);
const now = new Date("2026-12-25T19:45:00Z");

describe("recorded feeds", () => {
  it("parses GTFS-RT alerts and repairs headers with no route name", () => {
    const { events } = parseGtfsRt(file("ttc-alerts.pb"), TORONTO);
    expect(events).toHaveLength(25);
    expect(events.every(validEvent)).toBe(true);
    expect(events.find((e) => e.transit?.routes.includes("504"))?.title).toMatch(/^503\/504/);
    expect(events.filter((e) => e.transit?.accessibilityOnly)).toHaveLength(9);
  });
  it("places subway slow zones between the right stations, in the right direction, with a computed delay", () => {
    const { events } = parseLive(JSON.parse(file("ttc-live.json").toString()), TORONTO);
    const z = events.filter((e) => e.kind === "Slow zone");
    expect(z).toHaveLength(15);
    expect(z.every((e) => e.geometry?.type === "LineString" && e.transit!.stops.length === 2)).toBe(true);
    const a = z.find((e) => e.title.includes("St Andrew to Osgoode"))!, b = z.find((e) => e.title.includes("Osgoode to St Andrew"))!;
    expect(a.transit!.dir).not.toBe(b.transit!.dir);
    expect(a.transit!.delaySec).toBe(26); // 165 m at 15 km/h instead of 44
  });
  it("normalizes road restrictions despite truncated JSON fields", () => {
    const { events, rejected } = parseRoads(JSON.parse(file("roads.json").toString()), TORONTO, now);
    expect(events.length + rejected).toBeGreaterThan(110);
    expect(events.every(validEvent)).toBe(true);
    expect(events.flatMap((e) => e.tags).some((t) => t.includes("{"))).toBe(false);
  });
  it("rejects a road feed whose shape has changed", () => { expect(() => parseRoads({}, TORONTO, now)).toThrow(); });
  it("keys weather alerts so a continued alert is a revision", () => {
    const { events } = parseWeatherAlerts(JSON.parse(file("eccc-alerts.json").toString()), TORONTO);
    expect(events.map((e) => e.id)).toContain("toronto:weather:SPS:fea1-1185");
  });
  it("puts development pins on the right block", () => {
    const { events } = parseDevelopment(JSON.parse(file("development.json").toString()), TORONTO, now);
    const off = events.flatMap((e) => { const a = geocodeAddress("toronto", e.title.replace(/^.* at /, "").replace(/ \(.*/, "")); return a && e.geometry?.type === "Point" ? [distM(a.at, e.geometry.coordinates as LonLat)] : []; }).sort((a, b) => a - b);
    expect(off.length).toBeGreaterThan(20);
    expect(off[off.length >> 1]).toBeLessThan(80); // was about 230 m with the wrong datum
  });
});

describe("parsing details", () => {
  it("reads per-day and everyday schedules, and treats 24/7 as no schedule", () => {
    expect(parseSchedule({ scheduleMonday: "09:00-15:00", scheduleTuesday: "09:00-15:00" })).toEqual([{ days: [1, 2], start: "09:00", end: "15:00" }]);
    expect(parseSchedule({ scheduleEveryday: "00:00-23:59" })).toBeNull();
  });
  it("streams objects from a huge array across arbitrary chunk boundaries", async () => {
    const items = [{ id: 1, t: 'brace } and "quote" \\' }, { id: 2, n: { deep: [{ x: "{" }] } }, { id: 3, t: "é漢" }];
    const bytes = new TextEncoder().encode(JSON.stringify({ value: items }));
    for (const size of [1, 7, 1000]) {
      const got: unknown[] = [];
      const chunks = (async function* () { for (let i = 0; i < bytes.length; i += size) yield bytes.slice(i, i + size); })();
      for await (const s of streamArray(chunks)) got.push(JSON.parse(s));
      expect(got).toEqual(items);
    }
  });
});
