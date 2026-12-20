import { describe, expect, it } from "vitest";
import { amendLabel, isRowKey, JOB_CARD_ROWS, noLinks, reworkLabel, viewRow, viewRows, type LinkedDates, type StoredRow } from "./jobcard";

const row = (key: string) => JOB_CARD_ROWS.find((r) => r.key === key)!;
const links = (patch: Partial<LinkedDates> = {}): LinkedDates => ({ ...noLinks(), ...patch });
const none = new Map<string, StoredRow>();

describe("job card rows (Contract Review / Job Card)", () => {
  it("are the eleven rows of the form: six before the testing and five after it, in ACDRI's order", () => {
    expect(JOB_CARD_ROWS.map((r) => r.label)).toEqual([
      "Testing requirement date", "Feasibility check", "Quotation date", "Customer PO date", "Material in date", "Testing start date",
      "Test witness by customer, if any", "Testing end date", "Material outward date", "Testing report", "Pending payment",
    ]);
    expect(JOB_CARD_ROWS.filter((r) => r.stage === "PRE")).toHaveLength(6);
    expect(JOB_CARD_ROWS.filter((r) => r.stage === "POST")).toHaveLength(5);
    expect(new Set(JOB_CARD_ROWS.map((r) => r.key)).size).toBe(JOB_CARD_ROWS.length);
    expect(isRowKey("testing_end_date")).toBe(true);
    expect(isRowKey("made_up")).toBe(false);
  });

  it("dates that another module knows are linked, never typed: the card shows them and ticks the row by itself", () => {
    const l = links({ feasibility: "2026-12-01", quotation: "2026-12-02", po: "2026-12-03", materialIn: "2026-12-04", testStart: "2026-12-05", testEnd: "2026-12-09", materialOut: "2026-12-10", report: "2026-12-11" });
    const v = viewRows(l, none);
    const by = (k: string) => v.find((x) => x.def.key === k)!;
    expect(by("feasibility_check")).toMatchObject({ date: "2026-12-01", linked: true, yes: true, ticked: "auto" });
    expect(by("customer_po_date")).toMatchObject({ date: "2026-12-03", linked: true });
    expect(by("testing_start_date")).toMatchObject({ date: "2026-12-05", linked: true });
    expect(by("testing_end_date")).toMatchObject({ date: "2026-12-09", linked: true });
    expect(by("testing_report")).toMatchObject({ date: "2026-12-11", linked: true });
    expect(v).toHaveLength(11);
  });

  it("a date that nothing is linked to yet is empty and not ticked", () => {
    const r = viewRow(row("testing_end_date"), links(), undefined);
    expect(r).toMatchObject({ date: null, yes: false, ticked: "auto", linked: true });
  });

  it("the testing requirement date is the one typed by hand", () => {
    const r = viewRow(row("testing_requirement_date"), links(), { yes: null, remark: "Asked by phone", manualDate: "2026-11-28" });
    expect(r).toMatchObject({ date: "2026-11-28", linked: false, yes: true, remark: "Asked by phone", note: "typed here" });
  });

  it("a tick set by hand wins over the automatic one, both ways", () => {
    const l = links({ testStart: "2026-12-05" });
    expect(viewRow(row("testing_start_date"), l, { yes: false, remark: "", manualDate: null })).toMatchObject({ yes: false, ticked: "hand", date: "2026-12-05" });
    expect(viewRow(row("testing_end_date"), links(), { yes: true, remark: "", manualDate: null })).toMatchObject({ yes: true, ticked: "hand", date: null });
  });

  it("the customer witness row comes from the Test Request Form answer and fills the remark when it is empty", () => {
    const l = links({ witness: { witnessed: true, by: "Mr Demo, Demo Customer" } });
    expect(viewRow(row("test_witness"), l, undefined)).toMatchObject({ yes: true, remark: "Mr Demo, Demo Customer", date: null, linked: false });
    expect(viewRow(row("test_witness"), l, { yes: null, remark: "Own remark", manualDate: null }).remark).toBe("Own remark");
    expect(viewRow(row("test_witness"), links({ witness: { witnessed: false, by: "" } }), undefined)).toMatchObject({ yes: false });
  });

  it("the pending payment row waits for Invoices (a later module): never ticked by itself, and marked as waiting", () => {
    const r = viewRow(row("pending_payment"), links(), undefined);
    expect(r).toMatchObject({ yes: false, placeholder: true, linked: false, date: null });
    expect(r.note).toMatch(/later module/);
    expect(viewRows(links(), none).filter((x) => x.placeholder)).toHaveLength(1);
  });

  it("amendments are A1, A2 and a rework is R1, R2", () => {
    expect([1, 2, 10].map(amendLabel)).toEqual(["A1", "A2", "A10"]);
    expect([1, 2].map(reworkLabel)).toEqual(["R1", "R2"]);
  });
});
