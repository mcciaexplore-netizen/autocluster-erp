/** Settings > Quotations, "Facilities to complete": what the read-only panel says, drawn on the server from made-up facilities. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FacilitiesToComplete } from "@/components/quotations/settings-form";
import type { QuoteSettingsData } from "@/lib/quotes-data";

const html = (gaps: QuoteSettingsData["gaps"]) => renderToStaticMarkup(createElement(FacilitiesToComplete, { data: { gaps } as QuoteSettingsData }));
const row = (id: string, name: string, over: Partial<QuoteSettingsData["gaps"]["noMsme"][number]> = {}) => ({ id, deptCode: "ENV", deptName: "Environmental Testing", name, ownOemPaise: 14_700, suggestion: null, ...over });

describe("the Facilities to complete panel", () => {
  it("shows each count, and each facility with its department", () => {
    const out = html({ noMsme: [row("1", "Demo salt spray"), row("2", "Demo vibration table", { deptName: "Rubber and Polymer Lab" })], noUnit: [row("3", "Demo oven")] });
    expect(out).toContain("Facilities with no MSME rate");
    expect(out).toContain('data-testid="count-Facilities with no MSME rate">2<');
    expect(out).toContain('data-testid="count-Facilities with no unit">1<');
    for (const t of ["Demo salt spray", "Demo vibration table", "Demo oven", "(Environmental Testing)", "(Rubber and Polymer Lab)"]) expect(out, t).toContain(t);
  });

  it("shows the Rate Card suggestion in words, with its OEM rate beside the facility's own, and says plainly when there is none", () => {
    const out = html({
      noMsme: [row("1", "Demo with line", { suggestion: { rateMsmePaise: 11_100, rateOemPaise: 13_000, unitCode: "PER_SAMPLE" } }), row("2", "Demo without line")],
      noUnit: [],
    });
    expect(out).toContain("MSME rate ₹111.00, per sample");
    expect(out).toContain("Its OEM rate there is ₹130.00; this facility&#x27;s OEM rate is ₹147.00.");
    expect(out).toContain("No single Rate Card line has this department and name, so there is no suggestion.");
  });

  it("changes nothing: no button, no box, no form; and an empty list says so in words", () => {
    const out = html({ noMsme: [row("1", "Demo salt spray", { suggestion: { rateMsmePaise: 11_100, rateOemPaise: 13_000, unitCode: "PER_SAMPLE" } })], noUnit: [] });
    for (const tag of ["<button", "<input", "<select", "<form", "<textarea"]) expect(out, tag).not.toContain(tag);
    expect(html({ noMsme: [], noUnit: [] })).toContain("None. Every facility in use has an MSME rate.");
    expect(html({ noMsme: [], noUnit: [] })).toContain("None. Every facility in use has a unit.");
  });
});
