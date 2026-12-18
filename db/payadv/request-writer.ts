/**
 * Submitting and resubmitting a request (Payment Advice, Cash Voucher, Staff Reimbursement), ported from the
 * original's `POST /api/submit` and `POST /api/edit/[token]` routes.
 *
 *  - ONE transaction per submission: the request, its expense rows, its files, the vendor request and the
 *    audit rows commit together, and the number is allocated inside it, so a failed submission never burns a
 *    number and two concurrent submissions never share one.
 *  - The form is validated here again with the same schema the browser used (built from the organisation's own
 *    branches, departments and limits). Nothing the browser sent is trusted: every id (vendor, authority) is
 *    re-checked as belonging to the organisation, the form date is today in India, and every uploaded file is
 *    looked at in storage (see attachments/verify-uploaded.ts) before it is recorded.
 *  - Emails are NOT sent here. The result carries everything the emails need; the route sends them after the
 *    commit (lib/payadv/form/emails.ts), so a mail problem can never undo a submission.
 *  - A resubmission keeps the request's number and its workflow snapshot (stage plan), clears the authority and
 *    Finance steps so the chain restarts, issues a new authority link and writes what changed to the audit trail.
 *    Earlier approvals (pa_request_approvals) are never deleted.
 *
 * Both functions answer `{ ok: false, status, error }` for anything the person must fix, using the original's
 * messages; unexpected failures are logged and answered as 500 together with the uploaded files to clean up.
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { paBlobPrefix, groupUploadedAttachments, parseUploadedAttachments, type UploadedAttachment } from "../../lib/payadv/attachments/client-upload";
import { validateCashVoucherBillUploads } from "../../lib/payadv/attachments/cash-voucher-bills";
import { countByDocType, validateAttachmentCounts, type DocumentRuleRow } from "../../lib/payadv/attachments/document-rules";
import { fileLimitsFrom } from "../../lib/payadv/attachments/limits";
import { verifyUploadedAttachments, type BlobInspector } from "../../lib/payadv/attachments/verify-uploaded";
import { todayInIst } from "../../lib/payadv/date-time";
import { documentLabelFor, displayNoFor, type PaymentMode, type RequestTypeLabels } from "../../lib/payadv/document-identity";
import { changedFieldLabels, itemsChanged } from "../../lib/payadv/form/diff";
import { natureOfExpenditureOf } from "../../lib/payadv/form/values";
import { newAccessToken } from "../../lib/payadv/server-links";
import { readOrgSettings, type OrgSettings } from "../../lib/payadv/org-settings";
import type { PaRequestType } from "../../lib/payadv/permissions";
import { buildPaymentAdviceSchema, maxExpensesFor, requestTypeOf, type PaymentAdviceFormValues } from "../../lib/payadv/validation/payment-advice";
import { parsePaymentAdviceFormData } from "../../lib/payadv/validation/form-data";
import type { DB, Tx } from "../client";
import {
  paAttachments,
  paAuthorities,
  paBranches,
  paCashVoucherItems,
  paDepartments,
  paDocumentRules,
  paOrganizations,
  paRequestTypes,
  paRequests,
  paVendorRequests,
  paVendors,
  type PaOrganization,
  type PaRequest,
} from "../schema-payadv";
import { writeAudit } from "./audit-writer";
import { allocateRequestSerial } from "./serial-writer";
import { captureVendorBankAccount, isActiveVendor } from "./vendor-writer";
import { correctVendorRequest, createVendorRequest, detachVendorRequest, type VendorRequestInput } from "./vendor-request-writer";
import { findDepartmentId, resolveStagePlan } from "./workflow-writer";

export interface RequestActor {
  name: string;
  memberId: string | null;
  userId: string | null;
}

/** The writer's answer: the data, or a sentence for the person with the HTTP status the route should use. */
export type WriterResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string; cleanupPathnames?: string[] };

const fail = (status: number, error: string): { ok: false; status: number; error: string } => ({ ok: false, status, error });

export const SELECT_VENDOR_MESSAGE = "Select a vendor from the list - free-text payee names are no longer accepted";
export const INVALID_AUTHORITY_MESSAGE = "Select a recommending authority";
export const SUBMIT_FAILED_MESSAGE = "Something went wrong while saving your submission. Please try again.";
export const RESUBMIT_FAILED_MESSAGE = "Something went wrong while saving your resubmission. Please try again.";
export const INVALID_EDIT_LINK_MESSAGE = "This edit link is no longer valid. Please contact Accounts.";
export const NOT_SENT_BACK_MESSAGE = "This request is not waiting for a correction. Only a request that was sent back can be corrected.";
export const REQUEST_NOT_FOUND_MESSAGE = "Request not found.";

type Conn = DB | Tx;

// ---- what the form needs from the organisation ---------------------------------------------------------

export interface FormSetup {
  org: PaOrganization;
  settings: OrgSettings;
  branches: string[];
  departments: string[];
  /** The request-type rows of the organisation (label, switched on or off). */
  types: { type: string; label: string; enabled: boolean }[];
  labels: RequestTypeLabels;
}

/**
 * The organisation's own lists the form is built from: its branches, departments (active ones, in their
 * order), request types and settings. The page and the writers read them through this one function, so
 * what the person sees and what the server accepts cannot differ.
 */
export async function loadFormSetup(db: Conn, orgId: string): Promise<FormSetup | null> {
  const [org] = await db.select().from(paOrganizations).where(eq(paOrganizations.id, orgId));
  if (!org) return null;
  const [branches, departments, types] = await Promise.all([
    db.select({ name: paBranches.name }).from(paBranches).where(and(eq(paBranches.orgId, orgId), eq(paBranches.isActive, true))).orderBy(asc(paBranches.sortOrder), asc(paBranches.name)),
    db.select({ name: paDepartments.name }).from(paDepartments).where(and(eq(paDepartments.orgId, orgId), eq(paDepartments.isActive, true))).orderBy(asc(paDepartments.sortOrder), asc(paDepartments.name)),
    db.select({ type: paRequestTypes.type, label: paRequestTypes.label, enabled: paRequestTypes.enabled }).from(paRequestTypes).where(eq(paRequestTypes.orgId, orgId)),
  ]);
  const labels: RequestTypeLabels = {};
  for (const t of types) labels[t.type as PaRequestType] = t.label;
  return { org, settings: readOrgSettings(org.settings), branches: branches.map((b) => b.name), departments: departments.map((d) => d.name), types, labels };
}

/** The document rules the server applies to a request type: the organisation's rows, with the per-expense bill limit following the organisation's expense-row setting (as in the original). */
export async function loadDocumentRules(db: Conn, orgId: string, requestType: PaRequestType, settings: OrgSettings): Promise<DocumentRuleRow[]> {
  const rows = await db
    .select({ docType: paDocumentRules.docType, label: paDocumentRules.label, minCount: paDocumentRules.minCount, maxCount: paDocumentRules.maxCount, requestType: paDocumentRules.requestType })
    .from(paDocumentRules)
    .where(and(eq(paDocumentRules.orgId, orgId), eq(paDocumentRules.requestType, requestType)))
    .orderBy(asc(paDocumentRules.sortOrder));
  return withBillRule(rows, requestType, settings);
}

/** Cash Voucher and Reimbursement carry one bill per expense row: the limit is the organisation's expense-row setting. */
export function withBillRule(rules: readonly DocumentRuleRow[], requestType: PaRequestType, settings: OrgSettings): DocumentRuleRow[] {
  if (requestType !== "CASH_VOUCHER" && requestType !== "REIMBURSEMENT") return rules.filter((rule) => rule.docType !== "CASH_VOUCHER_BILL");
  const max = maxExpensesFor(requestType === "REIMBURSEMENT", settings);
  const own = rules.find((rule) => rule.docType === "CASH_VOUCHER_BILL");
  const bill: DocumentRuleRow = { requestType, docType: "CASH_VOUCHER_BILL", label: own?.label ?? "Bill for each expense", minCount: 0, maxCount: max };
  return [...rules.filter((rule) => rule.docType !== "CASH_VOUCHER_BILL"), bill];
}

// ---- shared checks ---------------------------------------------------------------------------------------

const ZERO_ROW_MESSAGE = "Invalid form data";

function parseForm(setup: FormSetup, formData: FormData, now: Date) {
  const schema = buildPaymentAdviceSchema({ branches: setup.branches, departments: setup.departments, limits: setup.settings, today: todayInIst(now) });
  return schema.safeParse(parsePaymentAdviceFormData(formData));
}

/** The vendor, authority and request-type checks of the original, against THIS organisation. */
async function checkReferences(db: Conn, orgId: string, setup: FormSetup, values: PaymentAdviceFormValues, requestType: PaRequestType, via: "submit" | "resubmit"): Promise<{ status: number; error: string } | null> {
  if (via === "submit") {
    // submit/route.ts:67-70 (the original switches only Reimbursement off, by an environment flag; here every kind is the organisation's own setting).
    const type = setup.types.find((t) => t.type === requestType);
    if (!type || !type.enabled) return { status: 404, error: `${type?.label ?? "This kind of request"} is not enabled yet.` };
    // submit/route.ts:71-73
    if (values.isReimbursement && values.isNewVendorRequest) return { status: 400, error: "Invalid reimbursement details." };
  } else if (values.isReimbursement && values.isNewVendorRequest) {
    // edit/[token]/route.ts:89-91
    return { status: 400, error: "Invalid form data" };
  }
  const neftVendorFlow = values.paymentMode === "NEFT" && !values.isReimbursement;
  if (neftVendorFlow && !values.isNewVendorRequest) {
    if (!values.vendorId || !(await isActiveVendor(db, orgId, values.vendorId))) return { status: 400, error: SELECT_VENDOR_MESSAGE };
  } else if (values.vendorId) {
    // Organisation isolation (no equivalent in the original, which had one organisation): a posted vendor id must be this organisation's.
    const [vendor] = await db.select({ id: paVendors.id }).from(paVendors).where(and(eq(paVendors.id, values.vendorId), eq(paVendors.orgId, orgId)));
    if (!vendor) return { status: 400, error: SELECT_VENDOR_MESSAGE };
  }
  const [authority] = await db
    .select({ id: paAuthorities.id })
    .from(paAuthorities)
    .where(and(eq(paAuthorities.id, values.recommendingAuthorityId), eq(paAuthorities.orgId, orgId)));
  if (!authority) return { status: 400, error: INVALID_AUTHORITY_MESSAGE };
  return null;
}

interface ExistingFiles {
  attachments: (typeof paAttachments.$inferSelect)[];
  items: (typeof paCashVoucherItems.$inferSelect)[];
}

interface CheckedFiles {
  newAttachments: UploadedAttachment[];
  msmeDocument: { fileName: string; blobPathname: string; blobUrl: string; sizeBytes: number } | null;
}

/**
 * Every rule about the files of a submission, in the original's order: the list the browser sent, how many of
 * each kind (against the organisation's rules), one bill per expense row, that none was already used by another
 * submission, and finally the stored files themselves.
 */
async function checkFiles(
  db: Conn,
  input: { orgId: string; setup: FormSetup; formData: FormData; values: PaymentAdviceFormValues; requestType: PaRequestType; existing?: ExistingFiles; inspector: BlobInspector | (() => Promise<BlobInspector>) },
): Promise<{ status: number; error: string } | { files: CheckedFiles }> {
  const { orgId, setup, formData, values, requestType } = input;
  const { maxFileBytes } = fileLimitsFrom(setup.settings);
  const parsed = parseUploadedAttachments(formData.get("uploadedAttachments"), { orgId, maxFileBytes });
  if (!parsed.attachments) return { status: 400, error: parsed.error ?? "Attachment metadata is invalid." };
  const newAttachments = parsed.attachments;
  const usesLineItems = values.paymentMode === "CASH" || values.isReimbursement;

  const rules = await loadDocumentRules(db, orgId, requestType, setup.settings);
  const counts = countByDocType(newAttachments);
  // Files a resubmission keeps (a type with no new file keeps its earlier one) count towards the minimum and the maximum.
  const existingCounts: Record<string, number> = {};
  for (const [docType, list] of Object.entries(groupExisting(input.existing?.attachments ?? []))) {
    if (docType !== "CASH_VOUCHER_BILL" && !counts[docType]) existingCounts[docType] = list.length;
  }
  const countError = validateAttachmentCounts({ rules, counts, existingCounts });
  if (countError) return { status: 400, error: countError };

  const existingItemIds = new Set((input.existing?.items ?? []).filter((item) => item.attachmentId).map((item) => item.id));
  const billError = usesLineItems ? validateCashVoucherBillUploads(values.cashVoucherItems, newAttachments, existingItemIds) : null;
  if (billError) return { status: 400, error: billError };

  const msmeDocument =
    values.isNewVendorRequest && values.vendorRequestMsmeDocumentUrl && values.vendorRequestMsmeDocumentPathname && values.vendorRequestMsmeDocumentFileName && values.vendorRequestMsmeDocumentSizeBytes
      ? { fileName: values.vendorRequestMsmeDocumentFileName, blobPathname: values.vendorRequestMsmeDocumentPathname, blobUrl: values.vendorRequestMsmeDocumentUrl, sizeBytes: values.vendorRequestMsmeDocumentSizeBytes }
      : null;

  const inspector = typeof input.inspector === "function" ? await input.inspector() : input.inspector;
  const verification = await verifyUploadedAttachments(newAttachments, inspector, { maxFileBytes, allowImages: true, pathPrefix: paBlobPrefix(orgId) });
  if (verification) return { status: 400, error: verification };
  if (msmeDocument) {
    const msmeVerification = await verifyUploadedAttachments([msmeDocument], inspector, { maxFileBytes, allowImages: true, pathPrefix: paBlobPrefix(orgId) });
    if (msmeVerification) return { status: 400, error: msmeVerification };
  }
  return { files: { newAttachments, msmeDocument } };
}

function groupExisting(rows: readonly { docType: string }[]): Record<string, { docType: string }[]> {
  const out: Record<string, { docType: string }[]> = {};
  for (const row of rows) (out[row.docType] ??= []).push(row);
  return out;
}

const defaultInspector = async (): Promise<BlobInspector> => (await import("../../lib/payadv/attachments/blob-inspector")).vercelBlobInspector();

/** The original's own formatting (value.toFixed(2)), so a stored amount is the same digits. */
const money = (value: number) => value.toFixed(2);
const days = (n: number) => n * 24 * 60 * 60 * 1000;

function vendorRequestInput(values: PaymentAdviceFormValues, msme: CheckedFiles["msmeDocument"]): VendorRequestInput {
  return {
    requestedName: values.payeeName,
    requestedAddress: values.payeeAddress ?? "",
    requestedGstin: values.payeeGstin ?? null,
    requestedVendorEmail: values.vendorRequestVendorEmail!,
    msmeStatus: values.vendorRequestMsmeStatus,
    // The storage PATH (pa/<orgId>/pending-uploads/...), not the raw link: the vendor-review route only serves a path inside the organisation folder.
    msmeDocumentUrl: msme?.blobPathname ?? null,
    msmeDocumentType: values.vendorRequestMsmeDocumentType ?? null,
    msmeEmailSentAt: values.vendorRequestMsmeEmailSentAt ?? null,
    msmeEmailMessageId: values.vendorRequestMsmeEmailMessageId ?? null,
  };
}

/** The columns of a request that come from the form (the same for a new request and a correction). */
function requestColumns(values: PaymentAdviceFormValues, formDate: string) {
  const usesLineItems = values.paymentMode === "CASH" || values.isReimbursement;
  const neftVendorFlow = values.paymentMode === "NEFT" && !values.isReimbursement;
  return {
    formDate,
    vendorId: values.vendorId ?? null,
    payeeName: values.payeeName,
    payeeAddress: values.payeeAddress ?? "",
    payeeEmail: values.payeeEmail ?? null,
    payeeContactPerson: values.payeeContactPerson ?? null,
    payeeContactPhone: values.payeeContactPhone ?? null,
    payeeGstin: values.payeeGstin ?? null,
    payeeUdyamNumber: values.payeeUdyamNumber ?? null,
    poNumber: values.poNumber ?? null,
    poDate: values.poDate ?? null,
    deliveryChallanNo: values.deliveryChallanNo ?? null,
    deliveryChallanDate: values.deliveryChallanDate ?? null,
    billNo: usesLineItems ? (values.billNo ?? "") : values.billNo!,
    billDate: usesLineItems ? (values.billDate ?? formDate) : values.billDate!,
    amount: money(values.amount),
    basicAmount: neftVendorFlow ? money(values.basicAmount!) : null,
    gstAmount: neftVendorFlow ? money(values.gstAmount!) : null,
    natureOfExpenditure: natureOfExpenditureOf(values),
    enclosures: values.enclosures ?? null,
    specialRemarks: values.specialRemarks ?? null,
    paymentMode: values.paymentMode,
    bankAccountNo: values.bankAccountNo ?? null,
    bankIfsc: values.bankIfsc ?? null,
    beneficiaryName: values.beneficiaryName ?? null,
    bankName: values.bankName ?? null,
    bankDetailsMismatch: values.bankDetailsMismatch,
    submittedByName: values.submittedByName,
    submittedByEmail: values.submittedByEmail,
    submittedByDepartment: values.submittedByDepartment,
    branch: values.branch ?? null,
    recommendingAuthorityId: values.recommendingAuthorityId,
  };
}

/** What the notification emails need about a saved or corrected request (the route sends them after the commit). */
export interface RequestMail {
  org: PaOrganization;
  requestId: string;
  requestType: PaRequestType;
  paymentMode: PaymentMode;
  displayNo: string;
  documentLabel: string;
  formDate: string;
  submittedByName: string;
  submittedByEmail: string;
  payeeName: string;
  amount: number;
  natureOfExpenditure: string;
  billNo: string;
  authorityName: string;
  authorityEmail: string | null;
  authorityToken: string;
  revisionCount: number;
  previousRemarks: string | null;
}

export interface SubmitResponse {
  /** Always null here: an Advance Payment is not part of this port; kept so the answer has the original's shape (submit/route.ts:416-423). */
  advanceNo: null;
  id: string;
  serialNo: string;
  cashVoucherNo: string | null;
  authorityToken: string;
  authorityName: string;
}

export interface SubmittedRequest {
  response: SubmitResponse;
  mail: RequestMail;
}

function mailFor(input: {
  org: PaOrganization;
  labels: RequestTypeLabels;
  row: Pick<PaRequest, "id" | "serialNo" | "cashVoucherNo" | "requestType" | "revisionCount"> & { adminRemarks?: string | null };
  values: PaymentAdviceFormValues;
  formDate: string;
  authority: { name: string; email: string | null };
  authorityToken: string;
  previousRemarks: string | null;
}): RequestMail {
  const { row, values } = input;
  return {
    org: input.org,
    requestId: row.id,
    requestType: row.requestType as PaRequestType,
    paymentMode: values.paymentMode,
    displayNo: displayNoFor(values.paymentMode, row.serialNo, row.cashVoucherNo),
    documentLabel: documentLabelFor(values.paymentMode, input.labels),
    formDate: input.formDate,
    submittedByName: values.submittedByName,
    submittedByEmail: values.submittedByEmail,
    payeeName: values.payeeName,
    amount: values.amount,
    natureOfExpenditure: natureOfExpenditureOf(values),
    billNo: requestColumns(values, input.formDate).billNo,
    authorityName: input.authority.name,
    authorityEmail: input.authority.email,
    authorityToken: input.authorityToken,
    revisionCount: row.revisionCount,
    previousRemarks: input.previousRemarks,
  };
}

async function authorityOf(db: Conn, orgId: string, id: string) {
  const [authority] = await db.select({ name: paAuthorities.name, email: paAuthorities.email }).from(paAuthorities).where(and(eq(paAuthorities.id, id), eq(paAuthorities.orgId, orgId)));
  return authority ?? { name: "Finance & Accounts", email: null };
}

// ---- a new request ----------------------------------------------------------------------------------------

export interface SubmitInput {
  orgId: string;
  actor: RequestActor;
  formData: FormData;
  ip?: string | null;
  now?: Date;
  /** Reads the stored files for verification; tests pass a fake, the real one is Vercel Blob (attachments/blob-inspector.ts). */
  inspector?: BlobInspector;
}

export async function submitRequest(db: DB, input: SubmitInput): Promise<WriterResult<SubmittedRequest>> {
  const now = input.now ?? new Date();
  const { orgId, actor, formData } = input;
  const setup = await loadFormSetup(db, orgId);
  if (!setup) return fail(404, "Organisation not found.");

  const parsed = parseForm(setup, formData, now);
  if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? ZERO_ROW_MESSAGE);
  const values = parsed.data;
  const requestType = requestTypeOf(values);

  const refusal = await checkReferences(db, orgId, setup, values, requestType, "submit");
  if (refusal) return fail(refusal.status, refusal.error);

  const checked = await checkFiles(db, { orgId, setup, formData, values, requestType, inspector: input.inspector ?? defaultInspector });
  if ("error" in checked) return fail(checked.status, checked.error);
  const { newAttachments, msmeDocument } = checked.files;
  const uploadedPathnames = [...newAttachments.map((a) => a.blobPathname), ...(msmeDocument ? [msmeDocument.blobPathname] : [])];

  // Never trust a client value for this system-owned business date: it is today's calendar date in India.
  const formDate = todayInIst(now);
  const authorityToken = newAccessToken();
  const authorityTokenExpiresAt = new Date(now.getTime() + days(setup.settings.authorityLinkDays));
  const neftVendorFlow = values.paymentMode === "NEFT" && !values.isReimbursement;
  const usesLineItems = values.paymentMode === "CASH" || values.isReimbursement;
  const records = newAttachments.map((attachment) => ({ ...attachment, id: randomUUID() }));
  const billIdByItemKey = new Map(records.filter((r) => r.docType === "CASH_VOUCHER_BILL").map((r) => [r.cashVoucherItemKey!, r.id]));

  try {
    const row = await db.transaction(async (tx) => {
      // The workflow is chosen for the submitter's department; its steps are copied onto the request and never change for it afterwards.
      const departmentId = await findDepartmentId(tx, orgId, values.submittedByDepartment);
      const plan = await resolveStagePlan(tx, orgId, requestType, departmentId);
      // Allocation and row creation deliberately share this transaction: if any insert fails, the counter rolls back too.
      const { serialNo, financialYear } = await allocateRequestSerial(tx, { orgId, requestType, paymentMode: values.paymentMode, date: now });
      const [created] = await tx
        .insert(paRequests)
        .values({
          orgId,
          requestType,
          serialNo,
          financialYear,
          cashVoucherNo: values.paymentMode === "CASH" ? serialNo : null,
          status: "SUBMITTED",
          ...requestColumns(values, formDate),
          submittedByMemberId: actor.memberId,
          submittedAt: now,
          authorityToken,
          authorityTokenExpiresAt,
          workflowId: plan.workflowId,
          stagePlan: plan.stagePlan,
        })
        .returning();

      if (neftVendorFlow && !values.isNewVendorRequest) {
        await captureVendorBankAccount(tx, orgId, {
          vendorId: values.vendorId!,
          bankAccountNo: values.bankAccountNo!,
          bankIfsc: values.bankIfsc!,
          beneficiaryName: values.beneficiaryName!,
          sourceRequestId: created.id,
          usedAt: now,
        });
      }
      if (records.length) {
        await tx.insert(paAttachments).values(
          records.map((a) => ({ id: a.id, orgId, requestId: created.id, docType: a.docType, fileName: a.fileName, blobPathname: a.blobPathname, blobUrl: a.blobUrl, sizeBytes: a.sizeBytes })),
        );
      }
      if (usesLineItems) {
        await tx.insert(paCashVoucherItems).values(
          values.cashVoucherItems.map((item, sortOrder) => ({
            orgId,
            requestId: created.id,
            billNo: item.billNo ?? null,
            billDate: item.billDate ?? null,
            attachmentId: billIdByItemKey.get(item.clientKey) ?? null,
            description: item.description,
            amount: money(item.amount),
            sortOrder,
          })),
        );
      }
      await writeAudit(tx, { orgId, requestId: created.id, action: "SUBMITTED", actor: values.submittedByName, actorUserId: actor.userId, ip: input.ip, details: { serialNo } });
      if (values.isNewVendorRequest) {
        await createVendorRequest(tx, orgId, created.id, vendorRequestInput(values, msmeDocument), { name: values.submittedByName, email: values.submittedByEmail, userId: actor.userId, ip: input.ip ?? null });
      }
      return created;
    });

    const authority = await authorityOf(db, orgId, values.recommendingAuthorityId);
    return {
      ok: true,
      value: {
        response: { advanceNo: null, id: row.id, serialNo: row.serialNo, cashVoucherNo: row.cashVoucherNo, authorityToken, authorityName: authority.name },
        mail: mailFor({ org: setup.org, labels: setup.labels, row, values, formDate, authority, authorityToken, previousRemarks: null }),
      },
    };
  } catch (error) {
    console.error("[Payment Desk] submit failed after upload", error);
    return { ok: false, status: 500, error: SUBMIT_FAILED_MESSAGE, cleanupPathnames: uploadedPathnames };
  }
}

// ---- a correction after a send-back -----------------------------------------------------------------------

/** Who is correcting the request: the submitter (signed in) or whoever holds the emailed edit link. */
export type ResubmitTarget =
  | { kind: "member"; orgId: string; requestId: string; email: string; memberId: string | null }
  | { kind: "token"; token: string };

export interface ResubmitInput {
  target: ResubmitTarget;
  actor: RequestActor;
  formData: FormData;
  ip?: string | null;
  now?: Date;
  inspector?: BlobInspector;
}

export interface ResubmittedRequest extends SubmittedRequest {
  /** Stored files the correction replaced: delete them after the commit (best effort). */
  replacedPathnames: string[];
}

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Finds the request a correction is for and checks the person may correct it now. */
async function findForCorrection(db: Conn, target: ResubmitTarget, now: Date, lock: boolean): Promise<{ row: PaRequest } | { status: number; error: string }> {
  if (target.kind === "token") {
    const query = db.select().from(paRequests).where(eq(paRequests.editToken, target.token));
    const [row] = lock ? await query.for("update") : await query;
    if (!row || row.status !== "SENT_BACK" || !row.editTokenExpiresAt || row.editTokenExpiresAt.getTime() < now.getTime()) return { status: 410, error: INVALID_EDIT_LINK_MESSAGE };
    return { row };
  }
  const query = db.select().from(paRequests).where(and(eq(paRequests.id, target.requestId), eq(paRequests.orgId, target.orgId)));
  const [row] = lock ? await query.for("update") : await query;
  // Only the person who submitted it may correct it; anyone else is told it does not exist (so ids cannot be probed).
  if (!row || !(same(row.submittedByEmail, target.email) || (target.memberId && row.submittedByMemberId === target.memberId))) return { status: 404, error: REQUEST_NOT_FOUND_MESSAGE };
  if (row.status !== "SENT_BACK") return { status: 409, error: NOT_SENT_BACK_MESSAGE };
  return { row };
}

export async function resubmitRequest(db: DB, input: ResubmitInput): Promise<WriterResult<ResubmittedRequest>> {
  const now = input.now ?? new Date();
  const { actor, formData } = input;

  const found = await findForCorrection(db, input.target, now, false);
  if ("error" in found) return fail(found.status, found.error);
  const before = found.row;
  const orgId = before.orgId;

  const setup = await loadFormSetup(db, orgId);
  if (!setup) return fail(404, "Organisation not found.");
  const parsed = parseForm(setup, formData, now);
  if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? ZERO_ROW_MESSAGE);
  const values = parsed.data;

  // The kind of request is fixed at submission (its number and its workflow belong to it); the form can't turn it into another.
  const requestType = before.requestType as PaRequestType;
  if (requestTypeOf(values) !== requestType) return fail(400, ZERO_ROW_MESSAGE);
  // The Cash or Online choice of a reimbursement is fixed too: changing it would move the number to the other series.
  if (requestType === "REIMBURSEMENT" && values.paymentMode !== before.paymentMode) return fail(400, "The payment mode of a reimbursement cannot be changed.");

  const refusal = await checkReferences(db, orgId, setup, values, requestType, "resubmit");
  if (refusal) return fail(refusal.status, refusal.error);

  const [existingAttachments, existingItems] = await Promise.all([
    db.select().from(paAttachments).where(and(eq(paAttachments.requestId, before.id), eq(paAttachments.orgId, orgId))),
    db.select().from(paCashVoucherItems).where(and(eq(paCashVoucherItems.requestId, before.id), eq(paCashVoucherItems.orgId, orgId))).orderBy(asc(paCashVoucherItems.sortOrder)),
  ]);
  const checked = await checkFiles(db, { orgId, setup, formData, values, requestType, existing: { attachments: existingAttachments, items: existingItems }, inspector: input.inspector ?? defaultInspector });
  if ("error" in checked) return fail(checked.status, checked.error);
  const { newAttachments, msmeDocument } = checked.files;
  const uploadedPathnames = [...newAttachments.map((a) => a.blobPathname), ...(msmeDocument ? [msmeDocument.blobPathname] : [])];

  const usesLineItems = values.paymentMode === "CASH" || values.isReimbursement;
  const neftVendorFlow = values.paymentMode === "NEFT" && !values.isReimbursement;
  const formDate = todayInIst(now);
  const authorityToken = newAccessToken();
  const authorityTokenExpiresAt = new Date(now.getTime() + days(setup.settings.authorityLinkDays));
  const newRecords = newAttachments.map((attachment) => ({ ...attachment, id: randomUUID() }));
  const newBillIdByItemKey = new Map(newRecords.filter((r) => r.docType === "CASH_VOUCHER_BILL").map((r) => [r.cashVoucherItemKey!, r.id]));
  const oldBillIdByItemId = new Map(existingItems.flatMap((item) => (item.attachmentId ? [[item.id, item.attachmentId] as const] : [])));
  const retainedBillIds = new Set(
    usesLineItems ? values.cashVoucherItems.flatMap((item) => (!newBillIdByItemKey.has(item.clientKey) && item.id && oldBillIdByItemId.has(item.id) ? [oldBillIdByItemId.get(item.id)!] : [])) : [],
  );
  const columns = requestColumns(values, formDate);
  const replacedPathnames: string[] = [];
  const replacedDocTypes: string[] = [];

  try {
    const result = await db.transaction(async (tx) => {
      // Lock the request and decide again: two clicks, or the link used twice, must not both go through.
      const locked = await findForCorrection(tx, input.target, now, true);
      if ("error" in locked) throw new CorrectionRefused(locked.status, locked.error);
      const current = locked.row;
      if (current.revisionCount !== before.revisionCount) throw new CorrectionRefused(409, "This request has already been resubmitted.");

      const revisionCount = current.revisionCount + 1;
      const changed = changedFieldLabels(current, columns as unknown as Record<string, unknown>);
      const rowsChanged = usesLineItems && itemsChanged(existingItems, values.cashVoucherItems);

      await tx
        .update(paRequests)
        .set({
          ...columns,
          // The earlier decisions no longer apply to the corrected content: the chain starts again, with a fresh authority link
          // (an already used link cannot reopen the old decision). The workflow and its stage plan stay as they were at submission.
          authorityApprovedAt: null,
          authorityRejectedAt: null,
          authorityRemarks: null,
          authorityToken,
          authorityTokenExpiresAt,
          financeReceivedAt: null,
          verifiedAt: null,
          verifiedBy: null,
          status: "SUBMITTED",
          revisionCount,
          editToken: null,
          editTokenExpiresAt: null,
          updatedAt: now,
        })
        .where(and(eq(paRequests.id, current.id), eq(paRequests.orgId, orgId)));

      if (neftVendorFlow && !values.isNewVendorRequest) {
        await captureVendorBankAccount(tx, orgId, { vendorId: values.vendorId!, bankAccountNo: values.bankAccountNo!, bankIfsc: values.bankIfsc!, beneficiaryName: values.beneficiaryName!, sourceRequestId: current.id, usedAt: now });
      }

      // A document type with a new file replaces the old one; types with no new file keep theirs.
      const newTypes = new Set(newRecords.map((r) => r.docType));
      for (const attachment of existingAttachments) {
        if (attachment.docType === "CASH_VOUCHER_BILL") continue;
        if (!newTypes.has(attachment.docType)) continue;
        replacedPathnames.push(attachment.blobPathname);
        if (!replacedDocTypes.includes(attachment.docType)) replacedDocTypes.push(attachment.docType);
        await tx.delete(paAttachments).where(and(eq(paAttachments.id, attachment.id), eq(paAttachments.orgId, orgId)));
      }
      // The expense rows are written again; a row keeps its earlier bill unless it got a new one.
      await tx.delete(paCashVoucherItems).where(and(eq(paCashVoucherItems.requestId, current.id), eq(paCashVoucherItems.orgId, orgId)));
      for (const attachment of existingAttachments) {
        if (attachment.docType !== "CASH_VOUCHER_BILL" || retainedBillIds.has(attachment.id)) continue;
        replacedPathnames.push(attachment.blobPathname);
        await tx.delete(paAttachments).where(and(eq(paAttachments.id, attachment.id), eq(paAttachments.orgId, orgId)));
      }
      if (newRecords.length) {
        await tx.insert(paAttachments).values(
          newRecords.map((a) => ({ id: a.id, orgId, requestId: current.id, docType: a.docType, fileName: a.fileName, blobPathname: a.blobPathname, blobUrl: a.blobUrl, sizeBytes: a.sizeBytes })),
        );
      }
      if (usesLineItems) {
        await tx.insert(paCashVoucherItems).values(
          values.cashVoucherItems.map((item, sortOrder) => ({
            orgId,
            requestId: current.id,
            billNo: item.billNo ?? null,
            billDate: item.billDate ?? null,
            attachmentId: newBillIdByItemKey.get(item.clientKey) ?? (item.id ? (oldBillIdByItemId.get(item.id) ?? null) : null),
            description: item.description,
            amount: money(item.amount),
            sortOrder,
          })),
        );
      }

      const vendorActor = { name: values.submittedByName, email: values.submittedByEmail, userId: actor.userId, ip: input.ip ?? null };
      if (values.isNewVendorRequest) {
        const input2 = vendorRequestInput(values, msmeDocument);
        if (current.pendingVendorRequestId) {
          const [own] = await tx.select({ id: paVendorRequests.id }).from(paVendorRequests).where(and(eq(paVendorRequests.id, current.pendingVendorRequestId), eq(paVendorRequests.orgId, orgId)));
          if (own) await correctVendorRequest(tx, orgId, current.id, own.id, input2, vendorActor);
          else await createVendorRequest(tx, orgId, current.id, input2, vendorActor);
        } else {
          await createVendorRequest(tx, orgId, current.id, input2, vendorActor);
        }
      } else if (current.pendingVendorRequestId) {
        await detachVendorRequest(tx, orgId, current.id);
      }

      await writeAudit(tx, {
        orgId,
        requestId: current.id,
        action: "RESUBMITTED",
        actor: values.submittedByName,
        actorUserId: actor.userId,
        ip: input.ip,
        details: {
          serialNo: current.serialNo,
          revisionCount,
          via: input.target.kind === "token" ? "edit link" : "signed in",
          changed: [...changed, ...(rowsChanged ? ["Expense rows"] : [])],
          documentsReplaced: [...replacedDocTypes, ...(newRecords.some((r) => r.docType === "CASH_VOUCHER_BILL") ? ["CASH_VOUCHER_BILL"] : [])],
          previousRemarks: current.adminRemarks,
        },
      });
      return { current, revisionCount };
    });

    const authority = await authorityOf(db, orgId, values.recommendingAuthorityId);
    const afterRow = { id: result.current.id, serialNo: result.current.serialNo, cashVoucherNo: result.current.cashVoucherNo, requestType, revisionCount: result.revisionCount };
    return {
      ok: true,
      value: {
        response: { advanceNo: null, id: afterRow.id, serialNo: afterRow.serialNo, cashVoucherNo: afterRow.cashVoucherNo, authorityToken, authorityName: authority.name },
        mail: mailFor({ org: setup.org, labels: setup.labels, row: afterRow, values, formDate, authority, authorityToken, previousRemarks: result.current.adminRemarks }),
        replacedPathnames,
      },
    };
  } catch (error) {
    if (error instanceof CorrectionRefused) return fail(error.status, error.message);
    console.error("[Payment Desk] resubmit failed after upload", error);
    return { ok: false, status: 500, error: RESUBMIT_FAILED_MESSAGE, cleanupPathnames: uploadedPathnames };
  }
}

class CorrectionRefused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
