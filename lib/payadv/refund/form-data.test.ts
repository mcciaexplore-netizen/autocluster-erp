import { describe, expect, it } from "vitest";
import { parseDocumentsField, parseJsonField, parseKeepIndexes, parseRecommendingAuthorityId, parseRefundEditableFields, parseRefundSubmitFields } from "./form-data";

const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};

describe("parseRefundEditableFields", () => {
  it("turns the amounts into numbers (blank = 0) and leaves the rest as text", () => {
    const r = parseRefundEditableFields(form({ payeeName: "Acme", basicAmount: "4000.50", gstAmount: "", natureOfExpenditure: "Refund", fromDate: "2026-11-01" }));
    expect(r).toMatchObject({ payeeName: "Acme", basicAmount: 4000.5, gstAmount: 0, natureOfExpenditure: "Refund", fromDate: "2026-11-01", payeeAddress: "", bankIfsc: "" });
  });

  it("a missing field is empty text, a non-number amount is NaN (the schema then refuses it)", () => {
    const r = parseRefundEditableFields(form({ basicAmount: "abc" }));
    expect(r.payeeName).toBe("");
    expect(Number.isNaN(r.basicAmount)).toBe(true);
  });

  it("ignores a file where text was expected", () => {
    const f = new FormData();
    f.set("payeeName", new File(["x"], "x.txt"));
    expect(parseRefundEditableFields(f).payeeName).toBe("");
  });
});

describe("parseRefundSubmitFields", () => {
  it("adds the submitter's details and the documents to the editable fields", () => {
    const r = parseRefundSubmitFields(form({ submittedByName: "A", submittedByEmail: "a@x.org", submittedByDepartment: "ADMIN", branch: "SB Road", recommendingAuthority: "Head", basicAmount: "1" }), [{ type: "OTHER" }]);
    expect(r).toMatchObject({ submittedByName: "A", submittedByEmail: "a@x.org", submittedByDepartment: "ADMIN", branch: "SB Road", recommendingAuthority: "Head", basicAmount: 1, documents: [{ type: "OTHER" }] });
  });
});

describe("JSON fields", () => {
  it("parses a list, with an empty field meaning the fallback", () => {
    expect(parseJsonField("[1,2]", [])).toEqual([1, 2]);
    expect(parseJsonField("", [])).toEqual([]);
  });

  it("answers undefined for invalid JSON, so the route can say 'Document details are invalid.'", () => {
    expect(parseJsonField("{nope", [])).toBeUndefined();
    expect(parseDocumentsField(form({ documents: "{nope" }))).toBeUndefined();
    expect(parseDocumentsField(form({}))).toEqual([]);
  });

  it("keepDocuments must be a list of whole numbers", () => {
    expect(parseKeepIndexes(form({ keepDocuments: "[0,2]" }))).toEqual([0, 2]);
    expect(parseKeepIndexes(form({}))).toEqual([]);
    expect(parseKeepIndexes(form({ keepDocuments: "[0,1.5]" }))).toBeUndefined();
    expect(parseKeepIndexes(form({ keepDocuments: '["0"]' }))).toBeUndefined();
    expect(parseKeepIndexes(form({ keepDocuments: '{"a":1}' }))).toBeUndefined();
    expect(parseKeepIndexes(form({ keepDocuments: "not json" }))).toBeUndefined();
  });

  it("reads the optional authority id", () => {
    expect(parseRecommendingAuthorityId(form({ recommendingAuthorityId: " abc " }))).toBe("abc");
    expect(parseRecommendingAuthorityId(form({}))).toBeNull();
  });
});
