import { describe, expect, it } from "vitest";
import { type DayMark, dayItems, dayMarks, dayNote, markText, mayBookOn, type PanelBar, type PanelData } from "./day-panel";

const bar = (over: Partial<PanelBar> & { id: string }): PanelBar => ({
  bookingNo: `DEMO/${over.id}`,
  status: "CONFIRMED",
  via: null,
  companyName: "Demo Company",
  eventName: "Demo event",
  eventStart: "2027-03-10",
  eventEnd: "2027-03-10",
  blockedStart: "2027-03-10",
  blockedEnd: "2027-03-10",
  startTime: null,
  endTime: null,
  schedule: null,
  ...over,
});
const data = (bars: Record<string, PanelBar[]>, cells: PanelData["cells"] = {}): PanelData => ({
  halls: [
    { id: "a", name: "Demo Hall A" },
    { id: "b", name: "Demo Hall B" },
    { id: "c", name: "Demo Hall C" },
  ],
  bars,
  cells,
});

describe("dayItems: everything on one date", () => {
  it("lists a booking with its time, hall, title and status; a booking with no times takes the whole day", () => {
    const d = data({ a: [bar({ id: "1", status: "ADVANCE_PAID", eventName: "Demo workshop", startTime: "10:00", endTime: "14:00" })] });
    const [b] = dayItems(d, "2027-03-10").bookings;
    expect(b).toMatchObject({ id: "1", hall: "Demo Hall A", title: "Demo workshop", status: "ADVANCE_PAID", when: "10:00 am to 2:00 pm", part: "event" });
    expect(dayItems(data({ a: [bar({ id: "2" })] }), "2027-03-10").bookings[0].when).toBe("Whole day");
  });

  it("lists ALL the bookings of a date, earliest first, a whole-day booking before the timed ones", () => {
    const d = data({
      a: [bar({ id: "late", startTime: "14:00", endTime: "16:00" }), bar({ id: "early", startTime: "09:00", endTime: "11:30" }), bar({ id: "whole" })],
      b: [bar({ id: "other", startTime: "12:00", endTime: "13:00" })],
    });
    expect(dayItems(d, "2027-03-10").bookings.map((b) => b.id)).toEqual(["whole", "early", "other", "late"]);
  });

  it("a booking shown on several halls (halls sharing a floor) is listed once, under the hall it is booked for", () => {
    const own = bar({ id: "x" });
    const d = data({ a: [own], b: [{ ...own, via: "Demo Hall A" }], c: [{ ...own, via: "Demo Hall A" }] });
    const items = dayItems(d, "2027-03-10");
    expect(items.bookings).toHaveLength(1);
    expect(items.bookings[0].hall).toBe("Demo Hall A");
    // The halls that only share the floor are taken too, so they are not "free".
    expect(items.free).toEqual([]);
  });

  it("a booking over several dates is on each of them, with that day's time from its day-by-day schedule", () => {
    const multi = bar({ id: "m", eventStart: "2027-03-10", eventEnd: "2027-03-12", blockedStart: "2027-03-10", blockedEnd: "2027-03-12", schedule: [{ date: "2027-03-11", from: "15:00", to: "17:00" }], startTime: "09:00", endTime: "10:00" });
    const d = data({ a: [multi] });
    expect(dayItems(d, "2027-03-10").bookings[0].when).toBe("9:00 am to 10:00 am");
    expect(dayItems(d, "2027-03-11").bookings[0].when).toBe("3:00 pm to 5:00 pm");
    expect(dayItems(d, "2027-03-12").bookings).toHaveLength(1);
    expect(dayItems(d, "2027-03-09").bookings).toEqual([]);
    expect(dayItems(d, "2027-03-13").bookings).toEqual([]);
  });

  it("an exhibition hall's set-up and dismantling days are listed as such", () => {
    const ex = bar({ id: "e", blockedStart: "2027-03-09", eventStart: "2027-03-10", eventEnd: "2027-03-10", blockedEnd: "2027-03-11" });
    const d = data({ a: [ex] });
    expect(dayItems(d, "2027-03-09").bookings[0]).toMatchObject({ part: "setup", when: "Set-up day" });
    expect(dayItems(d, "2027-03-10").bookings[0]).toMatchObject({ part: "event", when: "Whole day" });
    expect(dayItems(d, "2027-03-11").bookings[0]).toMatchObject({ part: "dismantling", when: "Dismantling day" });
  });

  it("the title is the event's name, else the company", () => {
    expect(dayItems(data({ a: [bar({ id: "1", eventName: "", companyName: "Demo Works" })] }), "2027-03-10").bookings[0]).toMatchObject({ title: "Demo Works", company: "Demo Works" });
  });

  it("lists a blocked date and a staff hold with their reasons, and the halls with nothing on", () => {
    const d = data(
      { a: [bar({ id: "1" })] },
      { "b|2027-03-10": { status: "BLOCKED", reason: "AC maintenance", via: null }, "c|2027-03-10": { status: "OPEN", reason: null, via: null }, "a|2027-03-10": { status: "BOOKED", reason: null, via: null } },
    );
    const items = dayItems(d, "2027-03-10");
    expect(items.blocks).toEqual([{ hall: "Demo Hall B", kind: "BLOCKED", reason: "AC maintenance" }]);
    expect(items.free).toEqual(["Demo Hall C"]);
    const hold = dayItems(data({}, { "a|2027-03-10": { status: "STAFF_HOLD", reason: "Demo annual meet", via: null } }), "2027-03-10");
    expect(hold.blocks).toEqual([{ hall: "Demo Hall A", kind: "STAFF_HOLD", reason: "Demo annual meet" }]);
  });

  it("a date with nothing on has no bookings, no blocks, and every hall free", () => {
    expect(dayItems(data({}), "2027-03-10")).toEqual({ bookings: [], blocks: [], free: ["Demo Hall A", "Demo Hall B", "Demo Hall C"] });
  });
});

describe("the month grid's dots", () => {
  const d = data({ a: [bar({ id: "1" }), bar({ id: "2", startTime: "10:00", endTime: "11:00" })] }, { "b|2027-03-11": { status: "BLOCKED", reason: "x", via: null } });
  it("counts the bookings and the blocks of each date", () => {
    expect(dayMarks(d, ["2027-03-09", "2027-03-10", "2027-03-11"])).toEqual({ "2027-03-09": { bookings: 0, blocks: 0 }, "2027-03-10": { bookings: 2, blocks: 0 }, "2027-03-11": { bookings: 0, blocks: 1 } });
  });
  it("says it in words for a screen reader", () => {
    const m = (bookings: number, blocks: number): DayMark => ({ bookings, blocks });
    expect(markText(undefined)).toBe("nothing booked");
    expect(markText(m(0, 0))).toBe("nothing booked");
    expect(markText(m(1, 0))).toBe("1 booking");
    expect(markText(m(3, 0))).toBe("3 bookings");
    expect(markText(m(2, 1))).toBe("2 bookings, 1 block or hold");
    expect(markText(m(0, 2))).toBe("2 blocks or holds");
  });
});

describe("a past date, and who may make a booking", () => {
  it("a date before today says it has passed; today and later say nothing", () => {
    expect(dayNote("2027-03-09", "2027-03-10")).toEqual({ passed: true, text: "This date has passed." });
    expect(dayNote("2027-03-10", "2027-03-10")).toEqual({ passed: false, text: null });
    expect(dayNote("2027-03-11", "2027-03-10")).toEqual({ passed: false, text: null });
  });
  it("only a person who may book can start a booking, and only from today on", () => {
    expect(mayBookOn("2027-03-10", "2027-03-10", true)).toBe(true);
    expect(mayBookOn("2027-03-11", "2027-03-10", true)).toBe(true);
    expect(mayBookOn("2027-03-09", "2027-03-10", true)).toBe(false);
    expect(mayBookOn("2027-03-11", "2027-03-10", false)).toBe(false);
  });
});
