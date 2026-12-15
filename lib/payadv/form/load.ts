import "server-only";
import { and, asc, eq } from "drizzle-orm";
import type { DB, Tx } from "@/db/client";
import { loadDocumentRules, type FormSetup } from "@/db/payadv/request-writer";
import { paAuthorities } from "@/db/schema-payadv";
import { fileLimitsFrom } from "@/lib/payadv/attachments/limits";
import { blobConfigured } from "@/lib/blob";
import { todayInIst } from "@/lib/payadv/date-time";
import { documentLabelFor, requestTypeLabelFor } from "@/lib/payadv/document-identity";
import { emailBrandFor } from "@/lib/payadv/email/templates";
import { MSME_DOCUMENT_KINDS, MSME_DOCUMENTS, readMsmeDocuments } from "@/lib/payadv/msme-documents";
import { parseMsmeCc } from "@/lib/payadv/validation/vendor-requests";
import { documentSlots, type AfterSubmit, type FormEndpoints, type FormRequestType, type MsmeDocumentLink, type RequestFormConfig } from "./config";

/** The MSME reference documents for the vendor request panel: a download link for each one uploaded, the plain message otherwise. */
export function msmeDocumentLinks(settings: unknown, urlTemplate: string | null): MsmeDocumentLink[] {
  const docs = readMsmeDocuments(settings);
  return MSME_DOCUMENT_KINDS.map((kind) => ({
    kind,
    label: MSME_DOCUMENTS[kind].label,
    url: docs[kind] && urlTemplate ? urlTemplate.replace("{kind}", kind) : null,
    missing: docs[kind] ? null : MSME_DOCUMENTS[kind].missing,
  }));
}

/** The addresses the form talks to when the person is signed in. Invoice reading is offered only when the platform switched it on. */
export function signedInEndpoints(requestPath: string, invoiceAutofill: boolean): FormEndpoints {
  return {
    submit: requestPath,
    upload: "/api/payment-desk/attachments/upload",
    cleanup: "/api/payment-desk/attachments/cleanup",
    staffSearch: "/api/payment-desk/staff/search",
    vendorSearch: "/api/payment-desk/vendors/search",
    bankAccounts: "/api/payment-desk/vendors/{id}/bank-accounts",
    msmeEmail: "/api/payment-desk/vendor-requests/msme-email",
    msmeDocuments: "/api/payment-desk/msme-documents/{kind}",
    invoiceAutofill: invoiceAutofill ? "/api/payment-desk/invoice-autofill" : null,
  };
}

/** The addresses of the emailed-link page: every one of them checks the link's own token (invoice reading needs a sign-in, so it is not offered). */
export function tokenEndpoints(token: string): FormEndpoints {
  const base = `/api/pd-token/edit/${token}`;
  return {
    submit: base,
    upload: `${base}/upload`,
    cleanup: `${base}/cleanup`,
    staffSearch: `${base}/staff`,
    vendorSearch: `${base}/vendors`,
    bankAccounts: `${base}/vendors/{id}/bank-accounts`,
    msmeEmail: `${base}/msme-email`,
    msmeDocuments: null,
    invoiceAutofill: null,
  };
}

/** The title of a request type's form: the organisation's own wording (the formal "Cash Payment Voucher" unless it renamed it). */
export function formTitle(setup: Pick<FormSetup, "labels">, requestType: FormRequestType): string {
  if (requestType === "REIMBURSEMENT") return requestTypeLabelFor("REIMBURSEMENT", setup.labels);
  return documentLabelFor(requestType === "CASH_VOUCHER" ? "CASH" : "NEFT", setup.labels);
}

/** Everything a request form needs, read from the organisation's own tables (the form itself contains none of it). */
export async function buildFormConfig(
  db: DB | Tx,
  input: { setup: FormSetup; requestType: FormRequestType; endpoints: FormEndpoints; afterSubmit: AfterSubmit; isResubmission: boolean; now?: Date },
): Promise<RequestFormConfig> {
  const { setup, requestType } = input;
  const orgId = setup.org.id;
  const [authorities, rules] = await Promise.all([
    db.select({ id: paAuthorities.id, authorityName: paAuthorities.name }).from(paAuthorities).where(and(eq(paAuthorities.orgId, orgId), eq(paAuthorities.isActive, true))).orderBy(asc(paAuthorities.name)),
    loadDocumentRules(db, orgId, requestType, setup.settings),
  ]);
  const title = formTitle(setup, requestType);
  return {
    orgId,
    requestType,
    title,
    submitLabel: `Submit ${title}`,
    branches: setup.branches,
    departments: setup.departments,
    authorities,
    rules,
    slots: documentSlots(requestType, rules),
    maxFileBytes: fileLimitsFrom(setup.settings).maxFileBytes,
    limits: { maxCashVoucherRows: setup.settings.maxCashVoucherRows, maxReimbursementRows: setup.settings.maxReimbursementRows },
    today: todayInIst(input.now ?? new Date()),
    endpoints: input.endpoints,
    afterSubmit: input.afterSubmit,
    authorityPathTemplate: "/pd/authority/{token}",
    msme: { brand: emailBrandFor(setup.org, null), cc: parseMsmeCc(setup.settings.msmeCc), documents: msmeDocumentLinks(setup.org.settings, input.endpoints.msmeDocuments) },
    uploadsConfigured: blobConfigured(),
    isResubmission: input.isResubmission,
  };
}
