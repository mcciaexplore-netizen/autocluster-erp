/**
 * Approval System: what each form accepts (request schemas) and the file-name / mime helpers.
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 */
import { describe, expect, it } from "vitest";
import { budgetRequestInput, budgetRevisionInput, decisionInput, fileUploadStart, hrRequestInput, isAllowedFileName, largeExpenditureInput, mimeFor, safeFileName, smallExpenditureInput } from "@/lib/approvals/request-schemas";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

describe("approvals/request-schemas: the Budget form", () => {
  const ok = { eventName: " Annual Summit ", description: "Two days", departmentId: "11111111-1111-4111-8111-111111111111", financialYear: "2026-27", incomeLines: [{ name: " Sponsorship ", amountPaise: 500000 }], expenseLines: [{ name: "Venue", amountPaise: 0 }], vendors: [" A ", ""], budgetPaise: 1000000, approverUserId: "22222222-2222-4222-8222-222222222222" };
  const bad = (patch: object) => budgetRequestInput.safeParse({ ...ok, ...patch }).success;
  eq("budget form: names trimmed (event and rows), a zero expense allowed, blank vendors dropped", () => { const parsed = budgetRequestInput.safeParse(ok); return parsed.success ? [parsed.data.eventName, parsed.data.incomeLines, parsed.data.expenseLines, parsed.data.vendors] : parsed.error.issues; }, ["Annual Summit", [{ name: "Sponsorship", amountPaise: 500000 }], [{ name: "Venue", amountPaise: 0 }], ["A"]]);
  eq("budget form: event, description, department, year, budget and approver are required; a year like 2026-28, a negative amount and a row with no name are refused; no rows at all is fine", () => [bad({ eventName: " " }), bad({ description: "" }), bad({ departmentId: "x" }), bad({ financialYear: "2026-28" }), bad({ budgetPaise: 0 }), bad({ approverUserId: "" }), bad({ incomeLines: [{ name: "Stalls", amountPaise: -1 }] }), bad({ expenseLines: [{ name: " ", amountPaise: 100 }] }), bad({ incomeLines: [], expenseLines: [], vendors: [] })], [false, false, false, false, false, false, false, false, true]);
  eq("budget revision: the new amount and a reason are required; the rows and vendors may be left empty", () => [budgetRevisionInput.safeParse({ budgetPaise: 1500000, reason: "Venue cost increased", approverUserId: ok.approverUserId }).success, budgetRevisionInput.safeParse({ budgetPaise: 1500000, reason: " ", approverUserId: ok.approverUserId }).success], [true, false]);
});

describe("approvals/request-schemas: file rules", () => {
  eq("files: allowed and refused extensions", () => ["a.PDF", "b.jpeg", "c.docx", "d.xlsx", "e.exe", "f", "g.pdf.exe", "h.html"].map(isAllowedFileName), [true, true, true, true, false, false, false, false]);
  eq("files: type comes from the extension", () => [mimeFor("a.pdf"), mimeFor("b.PNG"), mimeFor("c.exe")], ["application/pdf", "image/png", "application/octet-stream"]);
  eq("files: names lose path and header characters", () => safeFileName('..\\x/"evil"\n.pdf'), "..xevil.pdf");
  eq("files: size limit and extension are checked on upload start", () => [fileUploadStart.safeParse({ fileName: "a.pdf", size: 10 * 1024 * 1024 }).success, fileUploadStart.safeParse({ fileName: "a.pdf", size: 10 * 1024 * 1024 + 1 }).success, fileUploadStart.safeParse({ fileName: "a.exe", size: 5 }).success, fileUploadStart.safeParse({ fileName: "a.pdf", size: 0 }).success], [true, false, false, false]);
});

describe("approvals/request-schemas: what each form accepts", () => {
  const uid = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
  const hrOk = { firstName: " Asha ", lastName: "Patil", hrCategoryId: uid };
  eq("hr form: minimum fields pass and are trimmed", () => { const r = hrRequestInput.safeParse(hrOk); return r.success ? [r.data.firstName, r.data.email, r.data.amountPaise, r.data.description] : r.error.issues[0].message; }, ["Asha", null, null, null]);
  eq("hr form: name and category are required, email must be valid, amount must be positive", () => [hrRequestInput.safeParse({ ...hrOk, firstName: " " }).success, hrRequestInput.safeParse({ ...hrOk, hrCategoryId: "x" }).success, hrRequestInput.safeParse({ ...hrOk, email: "nope" }).success, hrRequestInput.safeParse({ ...hrOk, amountPaise: 0 }).success, hrRequestInput.safeParse({ ...hrOk, amountPaise: 12.5 }).success], [false, false, false, false, false]);
  eq("hr form: a blank email is fine", () => hrRequestInput.safeParse({ ...hrOk, email: "" }).success, true);
  // One expense form for every amount: from the threshold up the same fields are asked (vendor name and email included).
  const lg = { employeeUserId: uid, categoryId: uid, branchId: uid, amountPaise: 1_500_000, budgetAllocatedPaise: 5_000_000, budgetUsedPaise: 0, email: "a@b.org", vendorName: "Vendor" };
  eq("large form: minimum fields pass, amount is required", () => [largeExpenditureInput.safeParse(lg).success, largeExpenditureInput.safeParse({ ...lg, amountPaise: undefined }).success], [true, false]);
  eq("large form: the same fields as below the threshold (vendor name and email required, expense fields kept)", () => [
    largeExpenditureInput.safeParse({ ...lg, vendorName: "" }).success, largeExpenditureInput.safeParse({ ...lg, email: "" }).success,
    largeExpenditureInput.safeParse({ ...lg, expenseDate: "2026-01-05", taxInvoiceDate: "2026-01-04" }).data?.expenseDate,
  ], [false, false, "2026-01-05"]);
  const sm = { ...lg, amountPaise: 500_000, email: "a@b.org", vendorName: "Vendor" };
  eq("small form: vendor name and email are required", () => [smallExpenditureInput.safeParse(sm).success, smallExpenditureInput.safeParse({ ...sm, vendorName: "" }).success, smallExpenditureInput.safeParse({ ...sm, email: "" }).success], [true, false, false]);
  eq("dates: the request date cannot be in the future, an ordinary past one is fine", () => [
    largeExpenditureInput.safeParse({ ...lg, requestedAt: new Date(Date.now() + 3 * 86400000).toISOString() }).success,
    largeExpenditureInput.safeParse({ ...lg, requestedAt: new Date(Date.now() - 86400000).toISOString() }).success,
  ], [false, true]);
  eq("decision: only approve or reject", () => [decisionInput.safeParse({ action: "approve" }).success, decisionInput.safeParse({ action: "maybe" }).success], [true, false]);
});
