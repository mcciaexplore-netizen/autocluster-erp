import { describe, expect, it } from "vitest";
import { defaultRulesFor } from "../attachments/document-rules";
import { buildRefundRequestSchema, refundAmounts, type RefundSchemaOptions } from "./refund-request";

const TODAY = "2026-10-16";
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MB = 1024 * 1024;

const options = (over: Partial<RefundSchemaOptions> = {}): RefundSchemaOptions => ({
  today: TODAY,
  branches: ["SB Road Office", "Tilak Road Office"],
  documentRules: defaultRulesFor("REFUND"),
  maxFileBytes: 10 * MB,
  refundTotalBytes: 25 * MB,
  orgId: ORG,
  ...over,
});

const valid = {
  submittedByName: "Test Submitter",
  submittedByEmail: "Submitter@Example.com",
  submittedByDepartment: "ADMIN",
  branch: "SB Road Office",
  recommendingAuthority: "Head Admin",
  payeeName: "Pune Expo Services Pvt. Ltd.",
  basicAmount: 1000.1,
  gstAmount: 180.2,
  natureOfExpenditure: "Refund of stall booking",
  fromDate: "2026-10-01",
  documents: [],
};
const parse = (overrides: Record<string, unknown>, opts: RefundSchemaOptions = options()) => buildRefundRequestSchema(opts).safeParse({ ...valid, ...overrides });
const firstError = (overrides: Record<string, unknown>, opts?: RefundSchemaOptions) => {
  const result = parse(overrides, opts);
  return result.success ? null : result.error.issues[0]?.message;
};
const doc = (type: string, n = 1, prefix = `pa/${ORG}/pending-uploads/`) => ({ type, fileName: `${type}-${n}.pdf`, blobPathname: `${prefix}batch/${type}-${n}.pdf`, blobUrl: "https://example.com/x", sizeBytes: 100 });

describe("buildRefundRequestSchema", () => {
  it("accepts a minimal valid request, trims and normalises", () => {
    const result = parse({ payeeGstin: "27aaacm1234a1z5", bankIfsc: "hdfc0001234", submittedByName: "  Test Submitter  " });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.submittedByEmail).toBe("submitter@example.com");
    expect(result.data.payeeGstin).toBe("27AAACM1234A1Z5");
    expect(result.data.bankIfsc).toBe("HDFC0001234");
    expect(result.data.submittedByName).toBe("Test Submitter");
    expect(result.data.payeeAddress).toBe("");
  });

  it.each([
    [{ payeeName: "   " }, "Payee / Company Name is required"],
    [{ submittedByEmail: "not-an-email" }, "Enter a valid email"],
    [{ branch: "Mars Office" }, "Select your branch"],
    [{ branch: undefined }, "Select your branch"],
    [{ basicAmount: 0, gstAmount: 0 }, "Enter a Basic Amount or GST Amount greater than zero."],
    [{ basicAmount: -5 }, "Basic Amount cannot be negative"],
    [{ gstAmount: 10.005 }, "GST Amount can have at most 2 decimals"],
    [{ basicAmount: 100_000_000 }, "Basic Amount exceeds the supported limit"],
    [{ fromDate: "2026-10-17" }, "From Date cannot be in the future"],
    [{ fromDate: "16-10-2026" }, "Enter a valid From Date"],
    [{ payeeGstin: "12345" }, "Enter a valid 15-character GSTIN"],
    [{ bankIfsc: "HDFC1234567" }, "Enter a valid IFSC code"],
    [{ payeeEmail: "nope" }, "Enter a valid payee email"],
  ])("rejects %o", (overrides, message) => {
    expect(firstError(overrides)).toBe(message);
  });

  it("treats a spaces-only GSTIN or IFSC as blank, and a missing one as blank", () => {
    const spaces = parse({ payeeGstin: "   ", bankIfsc: "  " });
    expect(spaces.success && [spaces.data.payeeGstin, spaces.data.bankIfsc]).toEqual(["", ""]);
    const missing = parse({});
    expect(missing.success && [missing.data.payeeGstin, missing.data.bankIfsc]).toEqual(["", ""]);
  });

  it("anything that passes validation also passes the DB format checks", () => {
    const result = parse({ payeeGstin: " 27aaacm1234a1z5 ", bankIfsc: " hdfc0001234 " });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.payeeGstin).toMatch(/^[0-9A-Z]{15}$/);
    expect(result.data.bankIfsc).toMatch(/^[A-Z]{4}0[A-Z0-9]{6}$/);
  });

  it("allows From Date equal to today (the stored request_date)", () => {
    expect(parse({ fromDate: TODAY }).success).toBe(true);
  });

  it("limits documents by the default rules: one Email copy, one Cancelled cheque, at most 3 Other, own pending folder only", () => {
    expect(parse({ documents: [doc("EMAIL_COPY"), doc("CANCELLED_CHEQUE"), doc("OTHER", 1), doc("OTHER", 2), doc("OTHER", 3)] }).success).toBe(true);
    expect(firstError({ documents: [doc("EMAIL_COPY", 1), doc("EMAIL_COPY", 2)] })).toBe("Only one file of each document type is allowed.");
    expect(parse({ documents: [doc("OTHER", 1), doc("OTHER", 2), doc("OTHER", 3), doc("OTHER", 4)] }).success).toBe(false);
    expect(parse({ documents: [{ ...doc("OTHER"), blobPathname: "attachments/final.pdf" }] }).success).toBe(false);
    const big = (type: string, n: number) => ({ ...doc(type, n), sizeBytes: 9 * MB });
    expect(firstError({ documents: [big("EMAIL_COPY", 1), big("CANCELLED_CHEQUE", 2), big("OTHER", 3)] })).toBe("Documents together must be 25 MB or less.");
  });

  it("refuses a document that points into another organisation's folder, or climbs out with ..", () => {
    expect(parse({ documents: [doc("OTHER", 1, `pa/${OTHER_ORG}/pending-uploads/`)] }).success).toBe(false);
    expect(parse({ documents: [{ ...doc("OTHER"), blobPathname: `pa/${ORG}/pending-uploads/../../${OTHER_ORG}/x.pdf` }] }).success).toBe(false);
  });

  it("follows the organisation's document rules and size limits", () => {
    // This organisation allows up to 2 cheque copies, no email copy, one "Other", and is stricter on size.
    const rules = [
      { docType: "CANCELLED_CHEQUE", label: "Cancelled cheque", minCount: 1, maxCount: 2 },
      { docType: "OTHER", label: "Other documents", minCount: 0, maxCount: 1 },
    ];
    const opts = options({ documentRules: rules, maxFileBytes: 2 * MB, refundTotalBytes: 3 * MB });
    expect(parse({ documents: [doc("CANCELLED_CHEQUE", 1), doc("CANCELLED_CHEQUE", 2)] }, opts).success).toBe(true);
    expect(firstError({ documents: [doc("CANCELLED_CHEQUE", 1), doc("CANCELLED_CHEQUE", 2), doc("CANCELLED_CHEQUE", 3)] }, opts)).toMatch(/at most 2|no more than|max/i);
    expect(parse({ documents: [doc("EMAIL_COPY"), doc("CANCELLED_CHEQUE")] }, opts).success).toBe(false);
    expect(firstError({ documents: [] }, opts)).toBe("Cancelled cheque is required.");
    expect(firstError({ documents: [{ ...doc("CANCELLED_CHEQUE"), sizeBytes: 3 * MB }] }, opts)).toBeTruthy();
    const heavy = (n: number) => ({ ...doc("CANCELLED_CHEQUE", n), sizeBytes: 2 * MB });
    expect(firstError({ documents: [heavy(1), heavy(2)] }, opts)).toBe("Documents together must be 3 MB or less.");
  });

  it("uses the organisation's own branch list; with no branches there is no branch question", () => {
    expect(parse({ branch: "Mumbai HQ" }, options({ branches: ["Mumbai HQ"] })).success).toBe(true);
    expect(firstError({ branch: "SB Road Office" }, options({ branches: ["Mumbai HQ"] }))).toBe("Select your branch");
    const none = parse({ branch: undefined }, options({ branches: [] }));
    expect(none.success && none.data.branch).toBe("");
  });

  it("judges From Date against the injected date (text or function)", () => {
    expect(parse({ fromDate: "2026-10-17" }, options({ today: "2026-10-17" })).success).toBe(true);
    expect(parse({ fromDate: "2026-10-17" }, options({ today: () => TODAY })).success).toBe(false);
  });
});

describe("refundAmounts", () => {
  it("adds in paise so the total always equals basic + gst exactly", () => {
    expect(refundAmounts({ basicAmount: 0.1, gstAmount: 0.2 })).toEqual({ basicAmount: "0.10", gstAmount: "0.20", totalAmount: "0.30" });
    expect(refundAmounts({ basicAmount: 1000.1, gstAmount: 180.2 })).toEqual({ basicAmount: "1000.10", gstAmount: "180.20", totalAmount: "1180.30" });
  });
});
