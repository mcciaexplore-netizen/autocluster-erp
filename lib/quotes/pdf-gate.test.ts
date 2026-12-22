import { describe, expect, it } from "vitest";
import { quotationPdfBlock } from "./pdf-gate";

describe("no PDF before the rate or discount is approved (Issue #101)", () => {
  it("a quotation waiting for, refused or not yet asked for approval has no PDF, each with its own plain sentence", () => {
    expect(quotationPdfBlock({ approvalState: "TO_ASK" })).toMatch(/needs approval first/);
    expect(quotationPdfBlock({ approvalState: "WAITING" })).toMatch(/waiting for the approval/);
    expect(quotationPdfBlock({ approvalState: "REJECTED" })).toMatch(/was not given/);
  });

  it("a quotation that needs no approval, or has it, has its PDF", () => {
    expect(quotationPdfBlock({ approvalState: "NONE" })).toBeNull();
    expect(quotationPdfBlock({ approvalState: "APPROVED" })).toBeNull();
  });

  it("a version is judged by its own status: only an applied one is given, and the first issue follows the quotation's approval", () => {
    expect(quotationPdfBlock({ approvalState: "APPROVED", version: { kind: "REVISION", status: "WAITING" } })).toMatch(/revision is waiting for approval/);
    expect(quotationPdfBlock({ approvalState: "APPROVED", version: { kind: "REVISION", status: "TO_ASK" } })).toMatch(/revision is waiting for approval/);
    expect(quotationPdfBlock({ approvalState: "APPROVED", version: { kind: "REVISION", status: "REJECTED" } })).toMatch(/not approved/);
    expect(quotationPdfBlock({ approvalState: "APPROVED", version: { kind: "AMENDMENT", status: "CANCELLED" } })).toMatch(/not approved/);
    expect(quotationPdfBlock({ approvalState: "APPROVED", version: { kind: "REVISION", status: "APPLIED" } })).toBeNull();
    expect(quotationPdfBlock({ approvalState: "WAITING", version: { kind: "ORIGINAL", status: "APPLIED" } })).toMatch(/waiting for the approval/);
    expect(quotationPdfBlock({ approvalState: "NONE", version: { kind: "ORIGINAL", status: "APPLIED" } })).toBeNull();
  });
});
