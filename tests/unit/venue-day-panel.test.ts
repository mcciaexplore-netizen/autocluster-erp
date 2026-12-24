/** The Venues phone month grid and its day panel: what a date shows, who sees the button, what a tap does. Drawn on the server. */
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DayPanelBody, type DayPanelProps } from "@/components/venues/day-panel";
import { MonthGrid, type MonthGridProps } from "@/components/venues/phone-month";
import { dayItems, dayMarks, type PanelBar, type PanelData } from "@/lib/venues/day-panel";
import { monthGrid } from "@/lib/venues/rules";

vi.mock("next/navigation", () => ({ usePathname: () => "/venues/calendar", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));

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
const panel: PanelData = {
  halls: [
    { id: "a", name: "Demo Hall A" },
    { id: "b", name: "Demo Auditorium" },
  ],
  bars: {
    a: [bar({ id: "1", status: "PENCIL", eventName: "Demo seminar", startTime: "09:00", endTime: "12:00" })],
    b: [bar({ id: "2", status: "ADVANCE_PAID", eventName: "Demo training", companyName: "Demo Works", startTime: "14:00", endTime: "17:00" })],
  },
  cells: { "a|2027-03-11": { status: "BLOCKED", reason: "AC maintenance", via: null } },
};
const props = (over: Partial<DayPanelProps> = {}): DayPanelProps => ({ date: "2027-03-10", today: "2027-03-10", items: dayItems(panel, "2027-03-10"), canBook: false, onOpenBooking: () => {}, onNew: () => {}, ...over });
const html = (over: Partial<DayPanelProps> = {}) => renderToStaticMarkup(createElement(DayPanelBody, props(over)));

/** Every element in a tree (the body uses no hooks, so calling it gives the tree itself). */
function walk(node: ReactNode, out: ReactElement<{ children?: ReactNode; onClick?: () => void }>[] = []) {
  if (Array.isArray(node)) node.forEach((n) => walk(n, out));
  else if (node && typeof node === "object" && "props" in node) {
    out.push(node as ReactElement<{ children?: ReactNode; onClick?: () => void }>);
    walk((node as ReactElement<{ children?: ReactNode }>).props.children, out);
  }
  return out;
}
const textOf = (node: ReactNode): string => (Array.isArray(node) ? node.map(textOf).join("") : typeof node === "string" || typeof node === "number" ? String(node) : node && typeof node === "object" && "props" in node ? textOf((node as ReactElement<{ children?: ReactNode }>).props.children) : "");

describe("the day panel", () => {
  it("lists every booking of the date with its time, hall, title and status", () => {
    const out = html();
    expect(out).toContain("2 bookings");
    expect(out).toContain("9:00 am to 12:00 pm");
    expect(out).toContain("Demo seminar");
    expect(out).toContain("Demo Hall A");
    expect(out).toContain("Pencil");
    expect(out).toContain("2:00 pm to 5:00 pm");
    expect(out).toContain("Demo training");
    expect(out).toContain("Demo Auditorium");
    expect(out).toContain("Demo Works");
    expect(out).toContain("DEMO/2");
  });

  it("a person who may not book still sees every booking, and no New booking button", () => {
    const out = html({ canBook: false });
    expect(out).toContain("Demo seminar");
    expect(out).toContain("Demo training");
    expect(out).not.toContain("New booking");
  });

  it("a person who may book gets New booking, with the date written on it", () => {
    expect(html({ canBook: true })).toContain("New booking on 10 Mar 2027");
    expect(html({ canBook: true, date: "2027-03-12", items: dayItems(panel, "2027-03-12") })).toContain("New booking on 12 Mar 2027");
  });

  it("a date that has passed says so, still lists what was booked, and offers no New booking", () => {
    const out = html({ canBook: true, today: "2027-03-11" });
    expect(out).toContain("This date has passed.");
    expect(out).toContain("Demo seminar");
    expect(out).toContain("Demo training");
    expect(out).not.toContain("New booking");
    expect(html({ today: "2027-03-10" })).not.toContain("This date has passed.");
  });

  it("a date with nothing on says so in a plain sentence, and a booking person can still start a booking", () => {
    const empty = html({ date: "2027-03-12", items: dayItems(panel, "2027-03-12"), canBook: true });
    expect(empty).toContain("Nothing is booked or blocked on this date.");
    expect(empty).toContain("New booking on 12 Mar 2027");
    expect(html({ date: "2027-03-12", items: dayItems(panel, "2027-03-12"), canBook: false })).not.toContain("<button");
  });

  it("lists a blocked date with its reason", () => {
    const out = html({ date: "2027-03-11", items: dayItems(panel, "2027-03-11") });
    expect(out).toContain("Blocked or held");
    expect(out).toContain("Demo Hall A: Blocked");
    expect(out).toContain("AC maintenance");
    expect(out).not.toContain("Nothing is booked or blocked");
  });

  it("names the halls with nothing on, for a date that is not past", () => {
    const out = html({ items: dayItems({ ...panel, bars: { a: panel.bars.a, b: [] } }, "2027-03-10") });
    expect(out).toContain("Nothing on: Demo Auditorium.");
    expect(html({ today: "2027-03-11", items: dayItems({ ...panel, bars: { a: panel.bars.a, b: [] } }, "2027-03-10") })).not.toContain("Nothing on:");
  });

  it("a tap on a booking opens that booking; New booking starts the form", () => {
    const onOpenBooking = vi.fn();
    const onNew = vi.fn();
    const tree = walk(DayPanelBody({ ...props({ canBook: true }), onOpenBooking, onNew }));
    const buttons = tree.filter((e) => typeof e.props.onClick === "function");
    expect(buttons).toHaveLength(3);
    const seminar = buttons.find((b) => textOf(b.props.children).includes("Demo seminar"));
    seminar?.props.onClick?.();
    expect(onOpenBooking).toHaveBeenCalledWith("1");
    buttons.find((b) => textOf(b.props.children).includes("New booking"))?.props.onClick?.();
    expect(onNew).toHaveBeenCalledTimes(1);
  });
});

describe("the month grid", () => {
  const g = monthGrid("2027-03-10");
  const mprops = (over: Partial<MonthGridProps> = {}): MonthGridProps => ({ month: "2027-03-01", days: g.days, today: "2027-03-10", marks: dayMarks(panel, g.days), holidays: [{ date: "2027-03-14", name: "Demo holiday", kind: "NATIONAL" }], onPick: () => {}, onStep: () => {}, onToday: () => {}, ...over });
  const out = renderToStaticMarkup(createElement(MonthGrid, mprops()));

  it("shows the month's whole weeks, Monday first, one button for each date", () => {
    expect(out).toContain("March 2027");
    expect(g.days.length % 7).toBe(0);
    expect((out.match(/aria-label="\d{1,2} \w{3} 2027:/g) ?? []).length).toBe(g.days.length);
    expect(out.indexOf("Mon")).toBeLessThan(out.indexOf("Sun"));
  });

  it("puts a dot on the dates with bookings and one on those with blocks, and says so in words", () => {
    expect(out).toContain('aria-label="10 Mar 2027: 2 bookings"');
    expect(out).toContain('aria-label="11 Mar 2027: 1 block or hold"');
    expect(out).toContain('aria-label="12 Mar 2027: nothing booked"');
    expect(out).toContain('aria-label="14 Mar 2027: nothing booked, Demo holiday"');
    expect(out).toContain("bg-primary\"></span>");
    expect(out).toContain("Blocked or held");
  });

  it("has month buttons and Today, and nothing wider than the phone: seven equal columns, no sideways scroll", () => {
    expect(out).toContain('aria-label="Previous month"');
    expect(out).toContain('aria-label="Next month"');
    expect(out).toContain("Today");
    expect(out).toContain("grid-cols-7");
    expect(out).not.toMatch(/overflow-x|min-w-\[|w-\[\d/);
  });

  it("a tap on a date and the month buttons call what they are given", () => {
    const onPick = vi.fn();
    const onStep = vi.fn();
    const tree = walk(MonthGrid(mprops({ onPick, onStep })));
    const clicks = tree.filter((e) => typeof e.props.onClick === "function");
    // Previous, Today, Next, then one for each date.
    expect(clicks).toHaveLength(3 + g.days.length);
    clicks[0].props.onClick?.();
    clicks[2].props.onClick?.();
    expect(onStep.mock.calls).toEqual([[-1], [1]]);
    clicks[3 + g.days.indexOf("2027-03-10")].props.onClick?.();
    expect(onPick).toHaveBeenCalledWith("2027-03-10");
  });
});
