// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readSubmissionSummary, storeSubmissionSummary, submissionSummaryKey, type SubmissionSummary } from "./submission-summary";

const summary: SubmissionSummary = {
  id: "11111111-1111-4111-8111-111111111111",
  serialNo: "ACME/2026-27/0001",
  cashVoucherNo: null,
  requestType: "PAYMENT_ADVICE",
  payeeName: "Acme Supplies",
  amount: 1180,
  billNo: "INV-1",
  paymentMode: "NEFT",
  submittedByName: "Priya",
  submittedByDepartment: "ADMIN",
  branch: "SB Road Office",
  natureOfExpenditure: "Office supplies",
  authorityToken: "secret",
  authorityName: "Head",
};

/** A tiny sessionStorage stand-in. */
function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

describe("submission summary hand-off", () => {
  const original = (globalThis as { sessionStorage?: unknown }).sessionStorage;
  beforeEach(() => {
    (globalThis as { sessionStorage?: unknown }).sessionStorage = fakeStorage();
  });
  afterEach(() => {
    (globalThis as { sessionStorage?: unknown }).sessionStorage = original;
  });

  it("stores and reads the summary for the same organisation and number", () => {
    storeSubmissionSummary("org-a", summary);
    expect(readSubmissionSummary("org-a", summary.serialNo)).toEqual(summary);
  });

  it("returns the same object for repeated reads (stable for useSyncExternalStore)", () => {
    storeSubmissionSummary("org-a", summary);
    expect(readSubmissionSummary("org-a", summary.serialNo)).toBe(readSubmissionSummary("org-a", summary.serialNo));
  });

  it("does not offer one organisation's summary to another organisation with the same number", () => {
    storeSubmissionSummary("org-a", summary);
    expect(readSubmissionSummary("org-b", summary.serialNo)).toBeNull();
    expect(submissionSummaryKey("org-a", "X/1")).not.toBe(submissionSummaryKey("org-b", "X/1"));
  });

  it("degrades quietly when storage is unavailable", () => {
    (globalThis as { sessionStorage?: unknown }).sessionStorage = undefined;
    expect(() => storeSubmissionSummary("org-a", summary)).not.toThrow();
    expect(readSubmissionSummary("org-a", summary.serialNo)).toBeNull();
  });
});
