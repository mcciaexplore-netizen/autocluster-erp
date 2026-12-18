/**
 * Finance's vendor request handling, as transactions: approve a new-vendor request, send it back to the
 * submitter, and review a Payment Advice whose typed vendor name did not match the vendor master (link it
 * to an existing vendor, or create the canonical vendor).
 *
 * Ports of the original's `approveVendorRequest` (lib/advice/vendor-requests.ts), `performVendorReviewAction`
 * (lib/advice/vendor-review.ts) and the send-back route (app/api/admin/vendor-requests/[id]/send-back).
 * Same checks, same words, same audit rows, in the same order; every statement is limited to the
 * organisation given, and a record of another organisation is "not found".
 *
 * Each function runs ONE transaction and answers `{ ok: false, status, error }` for anything a person can
 * fix (the status is the code the original's route returned: 400, 404, 409), or `{ ok: true, ... }`.
 * The caller (an action or a route) decides who may call; the CALLER sends the e-mail after the commit.
 *
 * Locks, always in this order so two people (or a person and the submitter's resubmission) never wait on
 * each other in a circle: the Payment Advice row, then the vendor request row, then the vendor name
 * (a transaction-scoped advisory lock on the organisation and the lower-cased name, so two Finance users
 * creating the same vendor at once cannot both do it).
 *
 * Out of scope here: the creation of vendor requests (the request form's writer) and the vendor master
 * itself (vendor-writer.ts).
 */
import { and, count, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { paRequests, paVendorRequests, paVendors, type PaRequest } from "../schema-payadv";
import { documentLabelFor, type PaymentMode } from "../../lib/payadv/document-identity";
import type { OrgSettings } from "../../lib/payadv/org-settings";
import { sendBackSchema } from "../../lib/payadv/validation/finance-actions";
import type { VendorReviewAction } from "../../lib/payadv/validation/vendor-requests";
import {
  VENDOR_REQUEST_MESSAGES as M,
  approvedBlockedByStatus,
  isMsmeFromStatus,
  trimmedOrNull,
} from "../../lib/payadv/vendor-review/vendor-requests";
import { writeAudit } from "./audit-writer";
import { RequestActionError, loadRequestTypeLabels, sendBackRequest, type PaActor } from "./request-state-writer";
import { captureVendorBankAccount } from "./vendor-writer";

export type { PaActor };

export type Failure = { ok: false; status: 400 | 404 | 409; error: string };
const fail = (status: Failure["status"], error: string): Failure => ({ ok: false, status, error });

/** What the request form's person fields give to "may this person see this request" (see lib/payadv/access/request-scope.ts). */
export type VisibleRequestRow = Pick<PaRequest, "submittedByEmail" | "submittedByMemberId" | "branch" | "submittedByDepartment" | "recommendingAuthorityId">;

/**
 * Two Finance users resolving the same spelling at the same moment must not create two vendors (vendors
 * have no unique name constraint). Same lock the original used, now per organisation.
 */
async function lockVendorName(tx: Tx, orgId: string, name: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}), hashtext(lower(trim(${name}))))`);
}

/** The id of a vendor of this organisation with exactly this name (ignoring case and edge spaces), switched on or off. */
async function vendorWithExactName(tx: Tx, orgId: string, name: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: paVendors.id })
    .from(paVendors)
    .where(and(eq(paVendors.orgId, orgId), sql`lower(trim(${paVendors.companyName})) = lower(trim(${name}))`))
    .limit(1);
  return row?.id ?? null;
}

// ---------------------------------------------------------------------------------------------
// Counts (the Finance menu's badge and the dashboard's Vendor Review card)
// ---------------------------------------------------------------------------------------------

/** Requests nobody has approved or sent back yet: the badge on the Vendors menu. A cheap count, not the full list. */
export async function pendingVendorRequestCount(db: DB | Tx, orgId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(paVendorRequests)
    .where(and(eq(paVendorRequests.orgId, orgId), isNull(paVendorRequests.approvedAt), isNull(paVendorRequests.sentBackAt)));
  return row?.n ?? 0;
}

/**
 * The Historical Review queue: regular Payment Advices (NEFT, never a Reimbursement, whose payee is a staff
 * member) with no vendor link. One predicate shared by the list, its tab label, the dashboard card and the
 * action, so the numbers can never disagree. `scope` is the caller's own visibility condition for requests
 * (`requestScopeWhere(ctx)`); it is ANDed on top of the organisation.
 */
export function vendorReviewQueueWhere(orgId: string, scope?: SQL): SQL {
  return and(
    eq(paRequests.orgId, orgId),
    scope,
    eq(paRequests.requestType, "PAYMENT_ADVICE"),
    eq(paRequests.paymentMode, "NEFT"),
    isNull(paRequests.vendorId),
  )!;
}

export async function vendorReviewCount(db: DB | Tx, orgId: string, scope?: SQL): Promise<number> {
  const [row] = await db.select({ n: count() }).from(paRequests).where(vendorReviewQueueWhere(orgId, scope));
  return row?.n ?? 0;
}

// ---------------------------------------------------------------------------------------------
// Approve
// ---------------------------------------------------------------------------------------------

export type ApproveResult = Failure | { ok: true; vendorId: string; companyName: string; address: string };

export interface ApproveInput {
  orgId: string;
  requestId: string;
  /** The (possibly corrected) name, address and GSTIN from the approval form. */
  editedName: string;
  editedAddress: string;
  editedGstin?: string | null;
  actor: PaActor;
  ip: string | null;
  now?: Date;
}

/**
 * Approves a vendor request: creates the real vendor from the (possibly Finance-edited) name and address,
 * links it, and fills in the waiting Payment Advice, all in one transaction. A request that was sent back,
 * already approved, or whose Payment Advice no longer points at it (the submitter picked another vendor on
 * resubmission) is refused. An exact-name duplicate in the organisation's vendors is a HARD block (the
 * fuzzy "possible match" warning on the screen is advisory only).
 */
export async function approveVendorRequest(db: DB, input: ApproveInput): Promise<ApproveResult> {
  const { orgId } = input;
  return db.transaction(async (tx): Promise<ApproveResult> => {
    const [probe] = await tx
      .select({ requestId: paVendorRequests.requestId })
      .from(paVendorRequests)
      .where(and(eq(paVendorRequests.id, input.requestId), eq(paVendorRequests.orgId, orgId)));
    if (!probe) return fail(404, M.requestNotFound);

    // The Payment Advice first, then the request (the order every writer uses).
    const [advice] = await tx
      .select({
        id: paRequests.id,
        pendingVendorRequestId: paRequests.pendingVendorRequestId,
        paymentMode: paRequests.paymentMode,
        bankAccountNo: paRequests.bankAccountNo,
        bankIfsc: paRequests.bankIfsc,
        beneficiaryName: paRequests.beneficiaryName,
      })
      .from(paRequests)
      .where(and(eq(paRequests.id, probe.requestId), eq(paRequests.orgId, orgId)))
      .for("update");
    const [request] = await tx
      .select()
      .from(paVendorRequests)
      .where(and(eq(paVendorRequests.id, input.requestId), eq(paVendorRequests.orgId, orgId)))
      .for("update");
    if (!request) return fail(404, M.requestNotFound);
    if (request.approvedAt) return fail(409, M.alreadyApproved);
    if (request.sentBackAt) return fail(409, M.sentBackMustResubmit);
    // The submitter can detach a request from its Payment Advice on resubmission (picking a real vendor):
    // refuse, so this can't silently overwrite the vendor the Payment Advice now uses.
    if (!advice || advice.pendingVendorRequestId !== request.id) return fail(409, M.detached);

    const companyName = input.editedName.trim();
    const address = input.editedAddress.trim();
    if (!companyName || !address) return fail(400, M.nameAndAddressRequired);

    await lockVendorName(tx, orgId, companyName);
    if (await vendorWithExactName(tx, orgId, companyName)) return fail(409, M.exactDuplicate);

    const now = input.now ?? new Date();
    const [vendor] = await tx
      .insert(paVendors)
      .values({
        orgId,
        companyName,
        address,
        gstin: trimmedOrNull(input.editedGstin ?? request.requestedGstin),
        // The vendor's own email is mandatory on a request: carried onto the new vendor, same as the GSTIN.
        email: trimmedOrNull(request.requestedVendorEmail),
        isMsme: isMsmeFromStatus(request.msmeStatus),
        isActive: true,
      })
      .returning({ id: paVendors.id, companyName: paVendors.companyName, address: paVendors.address });

    await tx
      .update(paVendorRequests)
      .set({ approvedAt: now, approvedBy: input.actor.name, approvedVendorId: vendor.id })
      .where(and(eq(paVendorRequests.id, request.id), eq(paVendorRequests.orgId, orgId)));

    await tx
      .update(paRequests)
      .set({
        vendorId: vendor.id,
        pendingVendorRequestId: null,
        payeeName: vendor.companyName,
        payeeAddress: vendor.address ?? address,
      })
      .where(and(eq(paRequests.id, advice.id), eq(paRequests.orgId, orgId)));

    // This vendor's very first payment never went through the normal vendor-at-submission path, so it also
    // missed the automatic bank-account capture every other NEFT submission gets: do it now so the next
    // payment to this vendor can offer it back.
    if (advice.paymentMode === "NEFT" && advice.bankAccountNo && advice.bankIfsc && advice.beneficiaryName) {
      await captureVendorBankAccount(tx, orgId, {
        vendorId: vendor.id,
        bankAccountNo: advice.bankAccountNo,
        bankIfsc: advice.bankIfsc,
        beneficiaryName: advice.beneficiaryName,
        sourceRequestId: advice.id,
        usedAt: now,
      });
    }

    await writeAudit(tx, {
      orgId,
      requestId: advice.id,
      vendorRequestId: request.id,
      action: "VENDOR_REQUEST_APPROVED",
      actor: input.actor.name,
      actorUserId: input.actor.userId,
      ip: input.ip,
      details: {
        vendorId: vendor.id,
        companyName: vendor.companyName,
        requestedName: request.requestedName,
        edited: request.requestedName.trim() !== companyName,
      },
    });

    return { ok: true, vendorId: vendor.id, companyName: vendor.companyName, address: vendor.address ?? address };
  });
}

// ---------------------------------------------------------------------------------------------
// Send back
// ---------------------------------------------------------------------------------------------

export type SendBackVendorResult =
  | Failure
  | {
      ok: true;
      /** The Payment Advice after it was sent back (its number, payee, amount, submitter: what the e-mail needs). */
      request: PaRequest;
      editToken: string;
      editTokenExpiresAt: Date;
      /** The organisation's own names for its request types, for the e-mail wording. */
      documentLabel: string;
    };

export interface SendBackVendorInput {
  orgId: string;
  requestId: string;
  /** What the submitter should fix (required). */
  remarks: string;
  actor: PaActor;
  settings: Pick<OrgSettings, "editLinkDays">;
  ip: string | null;
  now?: Date;
}

/**
 * Sends the Payment Advice that waits on this vendor request back to its submitter (the same mechanism as
 * Finance's own Send Back: status, remarks, a fresh one-time edit link, the SENT_BACK audit row) and marks
 * the vendor request sent back, atomically. The submitter corrects the vendor details and the rest of the
 * submission in one go. The caller e-mails the submitter AFTER the commit.
 */
export async function sendBackVendorRequest(db: DB, input: SendBackVendorInput): Promise<SendBackVendorResult> {
  const { orgId } = input;
  try {
    return await db.transaction(async (tx): Promise<SendBackVendorResult> => {
      const [probe] = await tx
        .select({ requestId: paVendorRequests.requestId })
        .from(paVendorRequests)
        .where(and(eq(paVendorRequests.id, input.requestId), eq(paVendorRequests.orgId, orgId)));
      if (!probe) return fail(404, M.requestNotFound);

      const [advice] = await tx
        .select()
        .from(paRequests)
        .where(and(eq(paRequests.id, probe.requestId), eq(paRequests.orgId, orgId)))
        .for("update");
      const [request] = await tx
        .select()
        .from(paVendorRequests)
        .where(and(eq(paVendorRequests.id, input.requestId), eq(paVendorRequests.orgId, orgId)))
        .for("update");
      if (!request) return fail(404, M.requestNotFound);
      if (request.approvedAt) return fail(409, M.alreadyApproved);
      if (request.sentBackAt) return fail(409, M.alreadySentBack);
      if (!advice) return fail(404, M.adviceNotFound);
      if (advice.pendingVendorRequestId !== request.id) return fail(409, M.detached);

      const labels = await loadRequestTypeLabels(tx, orgId);
      const documentLabel = documentLabelFor(advice.paymentMode as PaymentMode, labels);
      if (advice.status === "APPROVED") return fail(409, approvedBlockedByStatus(documentLabel));
      if (advice.status === "REJECTED") return fail(409, M.rejectedClosed);

      const parsed = sendBackSchema.safeParse({ adminRemarks: input.remarks });
      if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? "Remarks are required");
      const remarks = parsed.data.adminRemarks;

      const now = input.now ?? new Date();
      const sent = await sendBackRequest(tx, { orgId, requestId: advice.id, actor: input.actor, remarks, settings: input.settings, now });

      await tx
        .update(paVendorRequests)
        .set({ sentBackAt: now, sentBackBy: input.actor.name, sentBackRemarks: remarks })
        .where(and(eq(paVendorRequests.id, request.id), eq(paVendorRequests.orgId, orgId)));
      await writeAudit(tx, {
        orgId,
        requestId: advice.id,
        vendorRequestId: request.id,
        action: "VENDOR_REQUEST_SENT_BACK",
        actor: input.actor.name,
        actorUserId: input.actor.userId,
        ip: input.ip,
        details: { remarks },
      });
      return { ok: true, request: sent.request, editToken: sent.editToken, editTokenExpiresAt: sent.editTokenExpiresAt, documentLabel };
    });
  } catch (e) {
    // The shared send-back refuses with the original's words and codes (e.g. a payment is already recorded).
    if (e instanceof RequestActionError && (e.status === 400 || e.status === 404 || e.status === 409)) return fail(e.status, e.message);
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Historical Review (link / create)
// ---------------------------------------------------------------------------------------------

export type ReviewResult = Failure | { ok: true; vendorId: string; companyName: string; payeeAddress: string; vendorCreated: boolean };

export interface ReviewInput {
  orgId: string;
  /** The Payment Advice (pa_requests id). */
  adviceId: string;
  action: VendorReviewAction;
  actor: PaActor;
  ip: string | null;
  /** The caller's own "may this person see this request" rule; a request it refuses is "not found". */
  canView?: (row: VisibleRequestRow) => boolean;
}

/**
 * Resolves a Payment Advice whose payee has no vendor link: links it to an existing ACTIVE vendor of the
 * organisation, or creates the canonical vendor (refused when one with the same name exists) and links
 * that. The advice's payee name is rewritten to the vendor's exact spelling and its address to the vendor's
 * address when one is on file (the approved correction exception: nothing else on the request changes),
 * the bank account on the advice is saved against the vendor, and the audit row records old and new values.
 */
export async function performVendorReviewAction(db: DB, input: ReviewInput): Promise<ReviewResult> {
  const { orgId } = input;
  return db.transaction(async (tx): Promise<ReviewResult> => {
    const [advice] = await tx
      .select()
      .from(paRequests)
      .where(and(eq(paRequests.id, input.adviceId), eq(paRequests.orgId, orgId)))
      .for("update");
    if (!advice || (input.canView && !input.canView(advice))) return fail(404, M.submissionNotFound);
    if (advice.requestType !== "PAYMENT_ADVICE" || advice.paymentMode !== "NEFT") return fail(409, M.onlyRegularAdvice);
    if (advice.vendorId) return fail(409, M.alreadyLinked);

    let vendor: { id: string; companyName: string; address: string | null };
    let vendorCreated = false;

    if (input.action.action === "link") {
      const [existing] = await tx
        .select({ id: paVendors.id, companyName: paVendors.companyName, address: paVendors.address })
        .from(paVendors)
        .where(and(eq(paVendors.id, input.action.vendorId), eq(paVendors.orgId, orgId), eq(paVendors.isActive, true)))
        .limit(1);
      if (!existing) return fail(404, M.activeVendorNotFound);
      vendor = existing;
    } else {
      const name = input.action.companyName;
      await lockVendorName(tx, orgId, name);
      if (await vendorWithExactName(tx, orgId, name)) return fail(409, M.sameNameExists);
      const [created] = await tx
        .insert(paVendors)
        .values({ orgId, companyName: name, address: input.action.address ?? advice.payeeAddress, isMsme: false, isActive: true })
        .returning({ id: paVendors.id, companyName: paVendors.companyName, address: paVendors.address });
      vendor = created;
      vendorCreated = true;
    }

    const canonicalAddress = trimmedOrNull(vendor.address) ?? advice.payeeAddress;
    await tx
      .update(paRequests)
      .set({ vendorId: vendor.id, payeeName: vendor.companyName, payeeAddress: canonicalAddress })
      .where(and(eq(paRequests.id, advice.id), eq(paRequests.orgId, orgId)));

    const bankAccountNo = trimmedOrNull(advice.bankAccountNo);
    const bankIfsc = trimmedOrNull(advice.bankIfsc);
    const beneficiaryName = trimmedOrNull(advice.beneficiaryName);
    if (bankAccountNo && bankIfsc && beneficiaryName) {
      await captureVendorBankAccount(tx, orgId, { vendorId: vendor.id, bankAccountNo, bankIfsc, beneficiaryName, sourceRequestId: advice.id, usedAt: advice.submittedAt });
    }

    await writeAudit(tx, {
      orgId,
      requestId: advice.id,
      action: vendorCreated ? "VENDOR_CREATED_AND_LINKED" : "VENDOR_LINKED",
      actor: input.actor.name,
      actorUserId: input.actor.userId,
      ip: input.ip,
      details: {
        oldPayeeName: advice.payeeName,
        newPayeeName: vendor.companyName,
        oldPayeeAddress: advice.payeeAddress,
        newPayeeAddress: canonicalAddress,
        vendorId: vendor.id,
        vendorCreated,
        correctionPolicy: "approved-canonical-vendor-snapshot-exception",
      },
    });

    return { ok: true, vendorId: vendor.id, companyName: vendor.companyName, payeeAddress: canonicalAddress, vendorCreated };
  });
}
