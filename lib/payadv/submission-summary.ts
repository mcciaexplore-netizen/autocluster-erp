import type { PaymentMode } from "./document-identity";
import type { PaRequestType } from "./permissions";

/**
 * The confirmation page must not re-fetch a request from the server by its number: numbers are
 * sequential and guessable ("MCCIA/2026-27/0001", "...0002"), so a public lookup would let anyone
 * enumerate other people's submissions, including bank details. Instead the just-submitted summary is
 * handed off through sessionStorage at redirect time and read back once, client-side.
 */
export type SubmissionSummary = {
  id: string;
  serialNo: string;
  cashVoucherNo: string | null;
  requestType: PaRequestType;
  payeeName: string;
  amount: number;
  billNo: string;
  paymentMode: PaymentMode;
  submittedByName: string;
  submittedByDepartment: string;
  branch: string;
  natureOfExpenditure: string;
  authorityToken: string;
  authorityName: string;
};

/** The storage key includes the organisation: two organisations may use the same prefix, so the number alone is not unique. */
export function submissionSummaryKey(orgId: string, serialNo: string): string {
  return `paydesk:submission:${orgId}:${serialNo}`;
}

export function storeSubmissionSummary(orgId: string, summary: SubmissionSummary) {
  try {
    sessionStorage.setItem(submissionSummaryKey(orgId, summary.serialNo), JSON.stringify(summary));
  } catch {
    // sessionStorage can be unavailable (private browsing, storage full): the confirmation page degrades to a minimal message.
  }
}

// Cache the last parsed result per raw string so repeated reads of an unchanged sessionStorage value
// return the same object reference, required for useSyncExternalStore's getSnapshot to be stable across renders.
const parsedCache = new Map<string, SubmissionSummary | null>();

export function readSubmissionSummary(orgId: string, serialNo: string): SubmissionSummary | null {
  try {
    const raw = sessionStorage.getItem(submissionSummaryKey(orgId, serialNo));
    if (!raw) return null;
    if (!parsedCache.has(raw)) {
      parsedCache.set(raw, JSON.parse(raw) as SubmissionSummary);
    }
    return parsedCache.get(raw) ?? null;
  } catch {
    return null;
  }
}

/** No-op subscription for useSyncExternalStore: the value is written once before navigation and never changes. */
export function subscribeToNothing() {
  return () => {};
}

export function getServerSnapshot() {
  return null;
}
