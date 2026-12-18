import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import type { DB, Tx } from "@/db/client";
import { loadFormSetup } from "@/db/payadv/request-writer";
import { paAttachments, paCashVoucherItems, paRequests, paVendorRequests, type PaRequest } from "@/db/schema-payadv";
import { displayNoFor, documentLabelFor, requestTypeLabelFor } from "@/lib/payadv/document-identity";
import type { PaymentAdviceFormInput } from "@/lib/payadv/validation/payment-advice";
import type { AfterSubmit, FormEndpoints, FormRequestType, RequestFormConfig } from "./config";
import { buildFormConfig, tokenEndpoints } from "./load";
import { prefillFromRequest } from "./values";

/** Everything the "correct and resubmit" screen shows: the form's configuration, the saved values and what is already on file. */
export interface Correction {
  config: RequestFormConfig;
  prefill: Partial<PaymentAdviceFormInput>;
  /** File names already attached, by document type (a new file for a type replaces them). */
  existingAttachments: Record<string, string[]>;
  /** The bill already on each expense row, by row id. */
  existingItemAttachments: Record<string, string>;
  /** The number shown at the top of the screen, and the heading ("Correct and Resubmit ..."). */
  displayNo: string;
  internalRef: string | null;
  heading: string;
  /** What Finance or the authority wrote when it was sent back. */
  remarks: string | null;
  requestId: string;
}

/** Loads the screen for a request that is waiting for its submitter's correction. The caller has already decided the person may open it. */
export async function loadCorrection(conn: DB | Tx, row: PaRequest, options: { endpoints: FormEndpoints; afterSubmit: AfterSubmit }): Promise<Correction | null> {
  const setup = await loadFormSetup(conn, row.orgId);
  if (!setup) return null;
  const requestType = row.requestType as FormRequestType;
  const [attachments, items, vendorRequest] = await Promise.all([
    conn.select().from(paAttachments).where(and(eq(paAttachments.requestId, row.id), eq(paAttachments.orgId, row.orgId))),
    conn.select().from(paCashVoucherItems).where(and(eq(paCashVoucherItems.requestId, row.id), eq(paCashVoucherItems.orgId, row.orgId))).orderBy(asc(paCashVoucherItems.sortOrder)),
    row.pendingVendorRequestId && !row.vendorId
      ? conn
          .select({ requestedVendorEmail: paVendorRequests.requestedVendorEmail, msmeStatus: paVendorRequests.msmeStatus })
          .from(paVendorRequests)
          .where(and(eq(paVendorRequests.id, row.pendingVendorRequestId), eq(paVendorRequests.orgId, row.orgId)))
      : Promise.resolve([]),
  ]);
  const config = await buildFormConfig(conn, { setup, requestType, endpoints: options.endpoints, afterSubmit: options.afterSubmit, isResubmission: true });

  const existingAttachments: Record<string, string[]> = {};
  for (const a of attachments) (existingAttachments[a.docType] ??= []).push(a.fileName);
  const nameById = new Map(attachments.map((a) => [a.id, a.fileName]));
  const existingItemAttachments = Object.fromEntries(items.flatMap((item) => (item.attachmentId && nameById.has(item.attachmentId) ? [[item.id, nameById.get(item.attachmentId)!] as const] : [])));

  const paymentMode = row.paymentMode as "NEFT" | "CASH";
  const displayNo = displayNoFor(paymentMode, row.serialNo, row.cashVoucherNo);
  return {
    config,
    prefill: prefillFromRequest(row, items, { branches: setup.branches, vendorRequest: vendorRequest[0] ?? null }),
    existingAttachments,
    existingItemAttachments,
    displayNo,
    internalRef: displayNo !== row.serialNo ? row.serialNo : null,
    heading: `Correct and Resubmit ${requestType === "REIMBURSEMENT" ? requestTypeLabelFor("REIMBURSEMENT", setup.labels) : documentLabelFor(paymentMode, setup.labels)}`,
    remarks: row.adminRemarks,
    requestId: row.id,
  };
}

/** The request behind an emailed edit link, if the link still works: a request waiting for correction whose link has not expired. */
export async function findRequestByEditToken(token: string, now: Date = new Date()): Promise<PaRequest | null> {
  if (!token || token.length > 200) return null;
  const [row] = await db.select().from(paRequests).where(eq(paRequests.editToken, token));
  if (!row || row.status !== "SENT_BACK" || !row.editTokenExpiresAt || row.editTokenExpiresAt.getTime() < now.getTime()) return null;
  return row;
}

/** The correction screen for an emailed link, or null for an unknown, used or expired link (the page then shows one generic message). */
export async function loadEditByToken(token: string, now: Date = new Date()): Promise<Correction | null> {
  const row = await findRequestByEditToken(token, now);
  if (!row) return null;
  return loadCorrection(db, row, { endpoints: tokenEndpoints(token), afterSubmit: { kind: "inline", openPathTemplate: "/payment-desk/requests/{id}" } });
}
