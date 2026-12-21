/** The dashboard's card pieces drawn on the server: a figure, a breakdown with its numbers, the empty words, and a failed card. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardContents, CardFailed, CardFrame } from "@/components/dashboard/card-view";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("dashboard card pieces", () => {
  it("shows each figure with its label, its note and a link to the module's own page", () => {
    const out = html(createElement(CardContents, { body: { stats: [{ label: "Live jobs", value: "19", note: "2 outsourced", href: "/projects", tone: "late" }] } }));
    expect(out).toContain("Live jobs");
    expect(out).toContain(">19<");
    expect(out).toContain("2 outsourced");
    expect(out).toContain('href="/projects"');
    expect(out).toContain("text-red-700");
  });

  it("shows a breakdown as bars with the numbers in words beside them and the total beneath", () => {
    const out = html(createElement(CardContents, { body: { breakdown: { title: "Open by step", unit: "open enquiries", rows: [{ label: "Contacted", value: 3 }, { label: "Quotation", value: 0 }] } } }));
    expect(out).toContain("Open by step");
    expect(out).toContain("Contacted");
    expect(out).toContain(">3<");
    expect(out).toContain("3 open enquiries in all");
    expect(out).toContain("wrap-anywhere"); // long step names wrap, they never run sideways
  });

  it("writes a money breakdown in rupees with the total", () => {
    const out = html(createElement(CardContents, { body: { breakdown: { title: "Owed now, by how late", unit: "owed", fmt: "rupees", rows: [{ label: "Over 90 days", value: 125000 }, { label: "Not yet due", value: 75000.5 }] } } }));
    expect(out).toContain("₹1,25,000");
    expect(out).toContain("₹75,000.50");
    expect(out).toContain("₹2,00,000.50 owed in all");
  });

  it("says so in words when there is nothing, instead of drawing empty bars", () => {
    const empty = html(createElement(CardContents, { body: { breakdown: { title: "Open by step", unit: "open enquiries", rows: [{ label: "Contacted", value: 0 }] }, empty: "No enquiries yet." } }));
    expect(empty).toContain("No enquiries yet.");
    expect(empty).not.toContain("Open by step");
    expect(html(createElement(CardContents, { body: {} }))).toContain("No data yet.");
  });

  it("a failed card says so without any detail, in a card of its own", () => {
    const out = html(createElement(CardFailed, { title: "Lab work", description: "Reports.", message: "This card could not be loaded just now. The other cards are fine." }));
    expect(out).toContain("Lab work");
    expect(out).toContain("could not be loaded");
  });

  it("the frame carries the title and the sentence saying what the figures are", () => {
    const out = html(createElement(CardFrame, { title: "Enquiries", description: "Enquiries in CRM." }, createElement("p", null, "inside")));
    expect(out).toContain("Enquiries");
    expect(out).toContain("Enquiries in CRM.");
    expect(out).toContain("inside");
  });
});
