/**
 * Where things live: every link the Payment Desk puts in an email, a redirect or a button is built here,
 * so the workers that write emails and the workers that write the pages can't disagree.
 * Paths are relative; `absoluteLink` adds the site address (needed in emails).
 */
import { randomBytes } from "node:crypto";
import { headers } from "next/headers";

/** A long random secret for an emailed link (authority link, edit link). 256 bits, URL-safe. */
export const newAccessToken = () => randomBytes(32).toString("base64url");

/** Public pages (no sign-in; the token is the key). */
export const authorityLinkPath = (token: string) => `/pd/authority/${token}`;
export const editLinkPath = (token: string) => `/pd/edit/${token}`;

/** Signed-in pages. */
export const newRequestPath = (type: "payment_advice" | "cash_voucher" | "reimbursement" | "refund") => `/payment-desk/new/${type}`;
export const myRequestsPath = "/payment-desk/requests";
export const requestPath = (id: string) => `/payment-desk/requests/${id}`;
export const requestEditPath = (id: string) => `/payment-desk/requests/${id}/edit`;
export const approvalsPath = "/payment-desk/approvals";
export const approvalPath = (id: string) => `/payment-desk/approvals/${id}`;
export const refundReviewPath = (id: string) => `/payment-desk/approvals/refund/${id}`;
export const myRefundsPath = "/payment-desk/refunds";
export const refundPath = (id: string) => `/payment-desk/refunds/${id}`;
export const refundEditPath = (id: string) => `/payment-desk/refunds/${id}/edit`;
export const financePath = "/payment-desk/finance";
export const financeRequestPath = (id: string) => `/payment-desk/finance/${id}`;
export const teamPath = "/payment-desk/team";

/** Files (permission-checked, streamed; never a raw storage address). */
export const requestPdfPath = (id: string) => `/api/payment-desk/requests/${id}/pdf`;
export const refundPdfPath = (id: string) => `/api/payment-desk/refunds/${id}/pdf`;
export const attachmentPath = (id: string) => `/api/payment-desk/attachments/${id}`;

/**
 * The site address for links in emails: APP_URL (or NEXT_PUBLIC_APP_URL) when set, otherwise the address
 * of the request being served, otherwise http://localhost:3000. Never ends with a slash.
 */
export async function appOrigin(): Promise<string> {
  const fixed = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (fixed) return fixed.replace(/\/+$/, "");
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (host) return `${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}`;
  } catch {
    // outside a request (a script or a test)
  }
  return "http://localhost:3000";
}

export async function absoluteLink(path: string): Promise<string> {
  return `${await appOrigin()}${path}`;
}

/** Finance-side lists. */
export const reimbursementsPath = "/payment-desk/finance/reimbursements";
export const financeRefundsPath = "/payment-desk/finance/refunds";
export const vendorRequestsPath = "/payment-desk/vendor-requests";
