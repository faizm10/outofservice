import { describe, expect, it } from "vitest";
import { firstOverlap, fromLocal, local } from "@/lib/time";
import { TUE_7AM } from "./helpers";
const tz = "America/Toronto";
const am = [{ days: [1, 2, 3, 4, 5], start: "08:05", end: "09:10" }];
const ev = (schedule: { days: number[]; start: string; end: string }[] | null, startsAt: string | null = null, endsAt: string | null = null) => ({ schedule, startsAt, endsAt });

describe("time", () => {
  it("round-trips local time on both sides of a DST change", () => {
    for (const d of ["2027-03-13", "2027-03-14", "2027-11-07", "2027-11-08"]) expect(local(fromLocal(d, "08:15", tz), tz)).toMatchObject({ day: d, minutes: 495 });
  });
  it("finds no overlap between midday work and a morning trip", () => {
    expect(firstOverlap(ev([{ days: [1, 2, 3, 4, 5], start: "09:30", end: "15:30" }]), am, TUE_7AM, 7, tz)).toBeNull();
  });
  it("handles overnight work that runs into the morning", () => {
    expect(firstOverlap(ev([{ days: [1], start: "21:00", end: "08:30" }]), am, TUE_7AM, 7, tz)).toMatchObject({ minutes: 25 });
  });
  it("respects start and end dates", () => {
    expect(firstOverlap(ev(null, null, "2027-01-12T12:30:00Z"), am, TUE_7AM, 7, tz)).toBeNull();
    expect(local(firstOverlap(ev(null, "2027-01-14T05:00:00Z"), am, TUE_7AM, 7, tz)!.at, tz).day).toBe("2027-01-14");
  });
});
