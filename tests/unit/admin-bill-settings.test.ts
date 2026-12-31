import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Issue #165 (Low): Settings > Admin > Rent bills must say that the HSN / SAC codes are needed to RAISE a bill (a draft can be made without them), and
// must name the codes that are still missing. Made-up values only.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {}, replace() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/actions/admin-bills", () => ({ saveRentBillSettingsAction: async () => ({ ok: true }) }));

const view = (over: Partial<import("@/lib/admin/bill-views").BillSettingsView> = {}) => ({
  deptCode: "ADM",
  placeOfSupplyCode: "27",
  rentHsnSac: "",
  rentGstPct: "18",
  electricityHsnSac: "",
  electricityGstPct: "0",
  creditDays: "",
  departments: [{ code: "ADM", name: "Demo Admin" }],
  states: [{ code: "27", name: "Demo State" }],
  ...over,
});

describe("Settings > Admin > Rent bills: the codes", () => {
  it("says the codes are needed to raise a bill and names both missing codes", async () => {
    const { BillSettings } = await import("@/components/admin/bill-settings");
    const html = renderToStaticMarkup(createElement(BillSettings, { v: view() }));
    expect(html).toMatch(/codes are needed to RAISE a bill/);
    expect(html).toContain("Still missing: the rent code and the electricity code.");
  }, 30_000);

  it("names only the code that is still missing, and says so when both are filled in", async () => {
    const { BillSettings } = await import("@/components/admin/bill-settings");
    expect(renderToStaticMarkup(createElement(BillSettings, { v: view({ rentHsnSac: "99900001" }) }))).toContain("Still missing: the electricity code.");
    const full = renderToStaticMarkup(createElement(BillSettings, { v: view({ rentHsnSac: "99900001", electricityHsnSac: "99900002" }) }));
    expect(full).toContain("Both codes are filled in");
    expect(full).not.toContain("Still missing");
  }, 30_000);
});
