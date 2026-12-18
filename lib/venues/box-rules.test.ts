import { describe, expect, it } from "vitest";
import { boxRange, coveredMinutes, istMinutes, lanes, liveStatusOf, openSpan, partOn, takenSpans, timesOn, weekUse, type BarTimes } from "./box-rules";

const OPEN = openSpan({ openFrom: "08:00", openTo: "20:00" }); // 480-1200
// An exhibition booking: set-up 4 Jan, event 5-6 Jan, dismantling 7 Jan.
const expo: BarTimes & { status: "CONFIRMED"; companyName: string } = { eventStart: "2027-01-05", eventEnd: "2027-01-06", blockedStart: "2027-01-04", blockedEnd: "2027-01-07", startTime: null, endTime: null, schedule: null, status: "CONFIRMED", companyName: "Expo Ltd" };
// A meeting: one date, 10:00 to 14:00.
const meet: BarTimes & { status: "PENCIL"; companyName: string } = { eventStart: "2027-01-05", eventEnd: "2027-01-05", blockedStart: "2027-01-05", blockedEnd: "2027-01-05", startTime: "10:00", endTime: "14:00", schedule: null, status: "PENCIL", companyName: "Meet Co" };

describe("Venues hall boxes: what a booking takes of each day", () => {
  it("set-up and dismantling days take the whole opening time; an event day without times does too; outside the booking nothing", () => {
    expect([partOn(expo, "2027-01-03", OPEN), partOn(expo, "2027-01-08", OPEN)]).toEqual([null, null]);
    expect(partOn(expo, "2027-01-04", OPEN)).toEqual({ kind: "setup", from: 480, to: 1200 });
    expect(partOn(expo, "2027-01-07", OPEN)).toEqual({ kind: "setup", from: 480, to: 1200 });
    expect(partOn(expo, "2027-01-06", OPEN)).toEqual({ kind: "event", from: 480, to: 1200 });
  });

  it("a booking with times takes those times, a day's own schedule wins, and an end at or before the start runs to midnight", () => {
    expect(partOn(meet, "2027-01-05", OPEN)).toEqual({ kind: "event", from: 600, to: 840 });
    const sched = { ...meet, eventEnd: "2027-01-06", blockedEnd: "2027-01-06", schedule: [{ date: "2027-01-06", from: "09:00", to: "11:30" }] };
    expect([timesOn(sched, "2027-01-06"), timesOn(sched, "2027-01-05")]).toEqual([{ from: 540, to: 690 }, { from: 600, to: 840 }]);
    expect(partOn({ ...meet, endTime: "00:00" }, "2027-01-05", OPEN)).toEqual({ kind: "event", from: 600, to: 1440 });
  });
});

describe("Venues hall boxes: hours shown and how much is taken", () => {
  it("shows the opening hours plus an hour each side, widest across the halls, or the whole day", () => {
    expect(boxRange([{ openFrom: "08:00", openTo: "20:00" }], false)).toEqual({ from: 420, to: 1260 });
    expect(boxRange([{ openFrom: "08:00", openTo: "20:00" }, { openFrom: "06:30", openTo: "22:30" }], false)).toEqual({ from: 300, to: 1440 });
    expect(boxRange([{ openFrom: "00:00", openTo: "23:59" }], false)).toEqual({ from: 0, to: 1440 });
    expect(boxRange([{ openFrom: "08:00", openTo: "20:00" }], true)).toEqual({ from: 0, to: 1440 });
    expect(boxRange([], false)).toEqual({ from: 0, to: 1440 });
  });

  it("overlapping spans count once", () => {
    expect(coveredMinutes([{ from: 600, to: 720 }, { from: 660, to: 780 }, { from: 900, to: 960 }])).toBe(240);
    expect(coveredMinutes([])).toBe(0);
  });

  it("a day taken by staff takes the whole opening time; a booking's time outside opening hours is cut to them", () => {
    expect(takenSpans("2027-01-05", [], true, OPEN)).toEqual([OPEN]);
    expect(takenSpans("2027-01-05", [{ ...meet, startTime: "06:00", endTime: "09:00" }], false, OPEN)).toEqual([{ from: 480, to: 540 }]);
  });

  it("hours per day and the share of the week taken", () => {
    const dates = ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"];
    const u = weekUse(dates, [expo], () => false, OPEN);
    expect(u.hours).toEqual([12, 12, 12, 12, 0, 0, 0]);
    expect(Math.round(u.pct)).toBe(57); // 4 of 7 days
    const staff = weekUse(dates, [meet], (d) => d === "2027-01-08", OPEN);
    expect(staff.hours).toEqual([0, 4, 0, 0, 12, 0, 0]);
    expect(weekUse([], [], () => false, OPEN).pct).toBe(0);
  });
});

describe("Venues hall boxes: side by side, and what a hall is doing now", () => {
  it("bookings that overlap in time take lanes; one after another share a lane", () => {
    const l = lanes([{ key: "a", from: 600, to: 720 }, { key: "b", from: 660, to: 780 }, { key: "c", from: 780, to: 840 }]);
    expect([l.lane.get("a"), l.lane.get("b"), l.lane.get("c"), l.count]).toEqual([0, 1, 0, 2]);
    expect(lanes([]).count).toBe(1);
  });

  it("India minutes from an instant", () => {
    expect(istMinutes("2027-01-05T04:30:00.000Z")).toBe(600); // 10:00 in India
    expect(istMinutes("2027-01-05T19:00:00.000Z")).toBe(30); // just after midnight the next day
  });

  it("in use now (registered), held now (pencil), set-up, staff block or hold, booked later today, else free", () => {
    const live = (today: string, nowMin: number, bars: Parameters<typeof liveStatusOf>[2], staff: Parameters<typeof liveStatusOf>[3] = null) => liveStatusOf(today, nowMin, bars, staff, OPEN);
    expect(live("2027-01-06", 700, [expo])).toEqual({ kind: "running", label: "In use now: Expo Ltd" });
    expect(live("2027-01-05", 700, [meet])).toEqual({ kind: "booked", label: "Held now: Meet Co" });
    expect(live("2027-01-04", 700, [expo])).toEqual({ kind: "booked", label: "Set-up today: Expo Ltd" });
    expect(live("2027-01-07", 700, [expo])).toEqual({ kind: "booked", label: "Dismantling today: Expo Ltd" });
    expect(live("2027-01-05", 500, [meet])).toEqual({ kind: "booked", label: "Booked today 10:00: Meet Co" });
    expect(live("2027-01-05", 900, [meet])).toEqual({ kind: "free", label: "Free" }); // it ended at 14:00
    expect(live("2027-01-09", 700, [], "BLOCKED")).toEqual({ kind: "blocked", label: "Blocked today" });
    expect(live("2027-01-09", 700, [], "STAFF_HOLD")).toEqual({ kind: "booked", label: "Staff hold today" });
    expect(live("2027-01-09", 700, [])).toEqual({ kind: "free", label: "Free" });
  });
});
