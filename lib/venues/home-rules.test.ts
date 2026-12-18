import { describe, expect, it } from "vitest";
import { sniffImage, hallPhoto, HALL_PHOTO_BY_SLUG } from "./hall-photos";
import { holidayKind, holidaySchema } from "./holidays";
import { isPayFilter, isRecordTab, isTimelineView, paymentStatusOf, REGISTERED_STATUSES, stepDate, windowDays } from "./home-rules";

describe("Venues home: the calendar's windows", () => {
  it("a day is one date; a week runs Monday to Sunday; two weeks are two such weeks", () => {
    expect(windowDays("day", "2026-12-18")).toEqual(["2026-12-18"]);
    const week = windowDays("week", "2026-12-16"); // a Wednesday
    expect([week[0], week[6], week.length]).toEqual(["2026-12-14", "2026-12-20", 7]);
    const two = windowDays("2w", "2026-12-16");
    expect([two[0], two[13], two.length]).toEqual(["2026-12-14", "2026-12-27", 14]);
  });

  it("a month is the whole calendar month, leap February included", () => {
    expect(windowDays("month", "2027-01-17")).toHaveLength(31);
    expect(windowDays("month", "2027-02-10")).toHaveLength(28);
    const feb = windowDays("month", "2028-02-10");
    expect([feb[0], feb[28], feb.length]).toEqual(["2028-02-01", "2028-02-29", 29]);
  });

  it("stepping moves a day, a week, two weeks, or lands on the first of the next or earlier month", () => {
    expect(stepDate("day", "2026-12-31", 1)).toBe("2027-01-01");
    expect(stepDate("week", "2026-12-16", -1)).toBe("2026-12-09");
    expect(stepDate("2w", "2026-12-16", 1)).toBe("2026-12-30");
    expect(stepDate("month", "2026-12-16", 1)).toBe("2027-01-01");
    expect(stepDate("month", "2027-01-31", -1)).toBe("2026-12-01");
  });

  it("only known views, tabs and payment filters are accepted from the address", () => {
    expect([isTimelineView("week"), isTimelineView("year"), isTimelineView(null)]).toEqual([true, false, false]);
    expect([isRecordTab("registration"), isRecordTab("bookings"), isRecordTab("x")]).toEqual([true, true, false]);
    expect([isPayFilter("part"), isPayFilter("PART"), isPayFilter(undefined)]).toEqual([true, false, false]);
  });
});

describe("Venues home: registration and payment status", () => {
  it("registered means an advance or the full payment is in, or the event is done", () => {
    expect(REGISTERED_STATUSES).toEqual(["ADVANCE_PAID", "CONFIRMED", "COMPLETED"]);
  });

  it("payment status: nothing paid, part, in full, and an open refund wins over all of them", () => {
    const p = (totalPaise: number, paidPaise: number, refundOpen = false) => paymentStatusOf({ totalPaise, paidPaise, refundOpen });
    expect([p(1000, 0), p(1000, 1), p(1000, 999), p(1000, 1000), p(1000, 1200)]).toEqual(["unpaid", "part", "part", "paid", "paid"]);
    expect([p(1000, 0, true), p(1000, 500, true), p(1000, 1000, true)]).toEqual(["refund", "refund", "refund"]);
  });
});

describe("Venues holidays", () => {
  it("a chosen type wins; otherwise the national days are recognised by name and the rest are the institute's own", () => {
    expect(holidayKind({ kind: "AUTO_CLUSTER", name: "Republic Day" })).toBe("AUTO_CLUSTER");
    expect(holidayKind({ kind: "NATIONAL", name: "Annual maintenance" })).toBe("NATIONAL");
    expect(["Republic Day", "independence day (observed)", "Gandhi Jayanti", "Christmas"].map((name) => holidayKind({ kind: null, name }))).toEqual(["NATIONAL", "NATIONAL", "NATIONAL", "NATIONAL"]);
    expect(["Maharashtra Day", "Annual stock-taking", "Republic Dayton"].map((name) => holidayKind({ kind: null, name }))).toEqual(["AUTO_CLUSTER", "AUTO_CLUSTER", "AUTO_CLUSTER"]);
    expect(holidayKind({ kind: "junk", name: "Christmas" })).toBe("NATIONAL");
  });

  it("adding a holiday needs a date, a name under 80 characters and one of the two types", () => {
    const ok = { date: "2026-11-09", name: "  Diwali  ", kind: "NATIONAL" };
    expect(holidaySchema.parse(ok).name).toBe("Diwali");
    const msg = (o: object) => holidaySchema.safeParse({ ...ok, ...o }).error?.issues[0]?.message;
    expect(msg({ date: "" })).toBe("Please choose the date.");
    expect(msg({ name: "   " })).toBe("Please enter the holiday name, e.g. Diwali.");
    expect(msg({ name: "x".repeat(81) })).toBe("Keep the name under 80 characters.");
    expect(msg({ kind: "OTHER" })).toBe("Choose Auto Cluster holiday or National holiday.");
  });
});

describe("Venues hall photos", () => {
  it("an uploaded photo wins over the website's; a hall with neither has none", () => {
    expect(hallPhoto("auditorium", "/api/venues/halls/x/image?v=1")).toBe("/api/venues/halls/x/image?v=1");
    expect(hallPhoto("auditorium", null)).toBe(HALL_PHOTO_BY_SLUG.auditorium);
    expect(hallPhoto("open-space", null)).toBeNull();
    expect(hallPhoto("open-space", "")).toBeNull();
  });

  it("the type of an upload comes from its first bytes, not its name", () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
    expect([sniffImage(jpeg), sniffImage(png), sniffImage(webp)]).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
  });
});
