import { describe, expect, it } from "vitest";
import { EMPTY_EVENT_FORM, eventFormSchema, isRealDate, isWebAddress } from "@/lib/validation/events";
import { dateRangeLabel, eventColumns, eventSlugBase, freeSlug, isUpcoming, slugify, timeLabel, timeRangeLabel, timingOf, toPublicEvent, type EventLike } from "./rules";

const ev = (over: Partial<EventLike> = {}): EventLike => ({
  id: "11111111-1111-4111-8111-111111111111", slug: "design-expo-2027-2027-01-12", title: "Design Expo 2027", category: "Exhibition", summary: "Three days of design.", description: null,
  startDate: "2027-01-12", endDate: "2027-01-14", startTime: "10:00", endTime: "16:00", venue: "Exhibition Centre", address: "H-Block, Chinchwad", posterUrl: null, registrationUrl: "https://example.com/register", status: "SCHEDULED", ...over,
});

describe("event slugs", () => {
  it("makes a plain address from the name", () => {
    expect(slugify("Design Expo 2027!")).toBe("design-expo-2027");
    expect(slugify("  Café — Ünïcode & Co.  ")).toBe("cafe-unicode-co");
    expect(slugify("!!!")).toBe("event");
    expect(slugify("x".repeat(100)).length).toBeLessThanOrEqual(60);
  });
  it("adds the first day and picks the first free one", () => {
    const base = eventSlugBase("Design Expo", "2027-01-12");
    expect(base).toBe("design-expo-2027-01-12");
    expect(freeSlug(base, [])).toBe(base);
    expect(freeSlug(base, [base])).toBe(`${base}-2`);
    expect(freeSlug(base, [base, `${base}-2`, `${base}-4`])).toBe(`${base}-3`);
  });
});

describe("when an event is", () => {
  it("is upcoming until its last day is over, and going on during it", () => {
    expect(isUpcoming({ endDate: "2027-01-14" }, "2027-01-14")).toBe(true);
    expect(isUpcoming({ endDate: "2027-01-14" }, "2027-01-15")).toBe(false);
    expect(timingOf({ startDate: "2027-01-12", endDate: "2027-01-14" }, "2027-01-11")).toBe("upcoming");
    expect(timingOf({ startDate: "2027-01-12", endDate: "2027-01-14" }, "2027-01-13")).toBe("today");
    expect(timingOf({ startDate: "2027-01-12", endDate: "2027-01-14" }, "2027-01-15")).toBe("past");
  });
});

describe("how dates and times read", () => {
  it("writes the date range the short way", () => {
    expect(dateRangeLabel("2027-01-12", "2027-01-12")).toBe("12 Jan 2027");
    expect(dateRangeLabel("2027-01-12", "2027-01-14")).toBe("12–14 Jan 2027");
    expect(dateRangeLabel("2027-01-30", "2027-02-02")).toBe("30 Jan – 2 Feb 2027");
    expect(dateRangeLabel("2026-12-30", "2027-01-02")).toBe("30 Dec 2026 – 2 Jan 2027");
  });
  it("writes times in 12-hour form", () => {
    expect(timeLabel("10:00")).toBe("10:00 am");
    expect(timeLabel("00:05")).toBe("12:05 am");
    expect(timeLabel("12:00")).toBe("12:00 pm");
    expect(timeLabel("15:30")).toBe("3:30 pm");
    expect(timeLabel(null)).toBe("");
    expect(timeRangeLabel("10:00", "16:00")).toBe("10:00 am – 4:00 pm");
    expect(timeRangeLabel("10:00", null)).toBe("10:00 am");
    expect(timeRangeLabel(null, "16:00")).toBe("");
  });
});

describe("what the website is given", () => {
  it("carries the event, its timing and ready-to-show lines, and nothing internal", () => {
    const p = toPublicEvent(ev(), "2027-01-13");
    expect(p).toMatchObject({ slug: "design-expo-2027-2027-01-12", status: "scheduled", timing: "today", dateLabel: "12–14 Jan 2027", timeLabel: "10:00 am – 4:00 pm", placeLabel: "Exhibition Centre, H-Block, Chinchwad" });
    expect(Object.keys(p)).not.toContain("showOnWebsite");
    expect(Object.keys(p)).not.toContain("createdById");
  });
  it("marks a cancelled event as cancelled", () => {
    expect(toPublicEvent(ev({ status: "CANCELLED" }), "2027-01-01").status).toBe("cancelled");
  });
});

describe("storing the form", () => {
  it("trims, turns empty into nothing and makes a one-day event when there is no end date", () => {
    const c = eventColumns({ ...EMPTY_EVENT_FORM, title: "  Open house ", startDate: "2027-03-05", venue: " Hall A ", summary: "   " });
    expect(c).toMatchObject({ title: "Open house", startDate: "2027-03-05", endDate: "2027-03-05", venue: "Hall A", summary: null, category: null, showOnWebsite: true });
  });
});

describe("the event form", () => {
  const ok = { ...EMPTY_EVENT_FORM, title: "Design Expo 2027", startDate: "2027-01-12" };
  const bad = (over: object) => eventFormSchema.safeParse({ ...ok, ...over });
  const firstPath = (over: object) => {
    const r = bad(over);
    return r.success ? null : r.error.issues[0].path[0];
  };

  it("needs only a name and a start date", () => {
    expect(bad({}).success).toBe(true);
    expect(firstPath({ title: "ab" })).toBe("title");
    expect(firstPath({ startDate: "" })).toBe("startDate");
    expect(firstPath({ startDate: "2027-02-30" })).toBe("startDate");
  });
  it("refuses an end before the start, and times that don't fit", () => {
    expect(firstPath({ endDate: "2027-01-11" })).toBe("endDate");
    expect(bad({ endDate: "2027-01-14" }).success).toBe(true);
    expect(firstPath({ startTime: "25:00" })).toBe("startTime");
    expect(firstPath({ endTime: "16:00" })).toBe("startTime");
    expect(firstPath({ startTime: "16:00", endTime: "10:00" })).toBe("endTime");
    expect(bad({ startTime: "16:00", endTime: "10:00", endDate: "2027-01-13" }).success).toBe(true);
  });
  it("accepts web addresses only for the links", () => {
    expect(bad({ posterUrl: "https://example.com/poster.jpg", registrationUrl: "http://example.com/r" }).success).toBe(true);
    expect(firstPath({ posterUrl: "javascript:alert(1)" })).toBe("posterUrl");
    expect(firstPath({ registrationUrl: "example" })).toBe("registrationUrl");
    expect(isWebAddress("ftp://example.com/x")).toBe(false);
  });
  it("knows a real calendar day", () => {
    expect(isRealDate("2028-02-29")).toBe(true);
    expect(isRealDate("2027-02-29")).toBe(false);
    expect(isRealDate("12-01-2027")).toBe(false);
  });
});
