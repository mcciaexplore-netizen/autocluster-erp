import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import { HISTORY_KINDS, isHistoryKind } from "./history";

describe("the History pop-up's kinds of record", () => {
  it("each needs a real permission, and a name for the title", () => {
    for (const [kind, k] of Object.entries(HISTORY_KINDS)) {
      expect(k.perms.length, kind).toBeGreaterThan(0);
      for (const p of k.perms) expect(ALL_PERMISSIONS, `${kind}: ${p}`).toContain(p);
      expect(k.label.length, kind).toBeGreaterThan(2);
    }
  });

  it("know the Organisation, CRM and Quotations kinds, and refuse any other (a module adds its own kind when it uses the pop-up)", () => {
    for (const k of ["approval_rule", "department", "org_leaders", "org_setting", "crm_company", "lead", "quotation", "flow_request"]) expect(isHistoryKind(k), k).toBe(true);
    for (const k of ["", "toString", "__proto__", "constructor", "invoice"]) expect(isHistoryKind(k), k).toBe(false);
  });

  it("a quotation needs the permission that shows quotations; an approval request needs the approval door", () => {
    expect(HISTORY_KINDS.quotation.perms).toEqual(["quotes.view"]);
    expect(HISTORY_KINDS.flow_request.perms).toEqual(["org.requests"]);
  });

  it("a sales order and an invoice need the permission that opens Invoicing (it is not limited to a department, so no record-level check)", () => {
    expect(isHistoryKind("sales_order")).toBe(true);
    expect(isHistoryKind("invoice_doc")).toBe(true);
    expect(HISTORY_KINDS.sales_order.perms).toEqual(["invoicing.view"]);
    expect(HISTORY_KINDS.invoice_doc.perms).toEqual(["invoicing.view"]);
  });

  it("the CRM kinds need the permission that shows the record (an enquiry is also limited to the person's departments in the action)", () => {
    expect(HISTORY_KINDS.crm_company.perms).toEqual(["crm.view"]);
    expect(HISTORY_KINDS.lead.perms).toEqual(["crm.view"]);
  });

  it("the kinds are the ones the Organisation actions write to the Activity log", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("lib/actions/org.ts", "utf8");
    for (const k of ["approval_rule", "department", "org_leaders", "org_setting"]) expect(src, k).toContain(`entityType: "${k}"`);
  });

  it("an enquiry's history is checked against the person's own departments before it is shown", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("lib/actions/history.ts", "utf8");
    expect(src).toContain("assertLeadsInScope");
  });
});
