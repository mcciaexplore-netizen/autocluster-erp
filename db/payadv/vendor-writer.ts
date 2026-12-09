/**
 * The vendor master of a Payment Desk organisation and the bank accounts saved for each vendor.
 * Writers take `DB | Tx`, never import Next.js, throw UserFacingError for anything a person can fix,
 * and every statement is limited to the organisation given.
 *
 * Vendors are never hard-deleted: "deleting" one is switching it off (soft delete), because requests
 * keep pointing at it. There is deliberately no delete function here.
 *
 * The request forms call: isActiveVendor (before saving a Payment Advice), captureVendorBankAccount
 * (after a successful NEFT Payment Advice) and listVisibleBankAccounts (the bank-accounts route).
 */
import { and, desc, eq, sql } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { paRequests, paVendorBankAccounts, paVendors } from "../schema-payadv";
import { restrictedEmailsSchema, vendorSchema, type VendorInput } from "../../lib/payadv/masters/validation";
import { parseOrFail } from "./structure-writer";

export type PaVendorRow = typeof paVendors.$inferSelect;
export type PaBankAccountRow = typeof paVendorBankAccounts.$inferSelect;

const vendorNotFound = () => new UserFacingError("This vendor could not be found. Please refresh the page.");

/** Adds (id = null) or changes a vendor. */
export async function saveVendor(db: DB | Tx, orgId: string, id: string | null, input: VendorInput): Promise<PaVendorRow> {
  const v = parseOrFail(vendorSchema, input);
  const values = {
    companyName: v.companyName.replace(/\s+/g, " "),
    contactPerson: v.contactPerson,
    contactPhone: v.contactPhone,
    address: v.address,
    email: v.email,
    gstin: v.gstin,
    udyamNumber: v.udyamNumber,
    isMsme: v.isMsme,
    isActive: v.isActive,
  };
  if (!id) {
    const [row] = await db.insert(paVendors).values({ orgId, ...values }).returning();
    return row;
  }
  const [row] = await db
    .update(paVendors)
    .set({ ...values, updatedAt: new Date() })
    .where(and(eq(paVendors.id, id), eq(paVendors.orgId, orgId)))
    .returning();
  if (!row) throw vendorNotFound();
  return row;
}

/** Activate / Deactivate (the only way a vendor goes away). */
export async function setVendorActive(db: DB | Tx, orgId: string, id: string, isActive: boolean): Promise<PaVendorRow> {
  const [row] = await db.update(paVendors).set({ isActive, updatedAt: new Date() }).where(and(eq(paVendors.id, id), eq(paVendors.orgId, orgId))).returning();
  if (!row) throw vendorNotFound();
  return row;
}

/**
 * True only for a real, currently active vendor of THIS organisation. A Payment Advice's vendorId must
 * pass this before anything is written (ported from the original lib/advice/vendor-check.ts): it
 * is false for a missing, switched-off or another organisation's vendor.
 */
export async function isActiveVendor(db: DB | Tx, orgId: string, vendorId: string): Promise<boolean> {
  const [vendor] = await db.select({ isActive: paVendors.isActive }).from(paVendors).where(and(eq(paVendors.id, vendorId), eq(paVendors.orgId, orgId)));
  return vendor?.isActive === true;
}

/**
 * Remembers (or refreshes) a vendor's bank details after a successful NEFT Payment Advice, so a later
 * submitter paying the same vendor can be offered it. Deduplicates on (vendor, account, IFSC). On a
 * repeat only `last_used_at` is touched: the beneficiary name from the first capture is never
 * overwritten (ported from the original lib/advice/vendor-bank-accounts.ts).
 */
export async function captureVendorBankAccount(
  db: DB | Tx,
  orgId: string,
  input: { vendorId: string; bankAccountNo: string; bankIfsc: string; beneficiaryName: string; sourceRequestId: string; usedAt: Date },
): Promise<void> {
  const [vendor] = await db.select({ id: paVendors.id }).from(paVendors).where(and(eq(paVendors.id, input.vendorId), eq(paVendors.orgId, orgId)));
  if (!vendor) throw vendorNotFound();
  await db
    .insert(paVendorBankAccounts)
    .values({
      orgId,
      vendorId: input.vendorId,
      bankAccountNo: input.bankAccountNo,
      bankIfsc: input.bankIfsc,
      beneficiaryName: input.beneficiaryName,
      sourceRequestId: input.sourceRequestId,
      lastUsedAt: input.usedAt,
    })
    .onConflictDoUpdate({ target: [paVendorBankAccounts.vendorId, paVendorBankAccounts.bankAccountNo, paVendorBankAccounts.bankIfsc], set: { lastUsedAt: input.usedAt } });
}

/**
 * Restricts a saved bank account to the given submitter emails, or (an empty list) makes it visible
 * to everyone again. Same rule as the original PATCH /api/admin/vendor-bank-accounts/[id]: valid
 * emails, lower-cased, no duplicates, at most 20. The only place `restricted_to_emails` is written.
 */
export async function setBankAccountRestrictions(db: DB | Tx, orgId: string, accountId: string, emails: string[]): Promise<PaBankAccountRow> {
  const list = parseOrFail(restrictedEmailsSchema, emails);
  const [row] = await db
    .update(paVendorBankAccounts)
    .set({ restrictedToEmails: list.length > 0 ? list : null })
    .where(and(eq(paVendorBankAccounts.id, accountId), eq(paVendorBankAccounts.orgId, orgId)))
    .returning();
  if (!row) throw new UserFacingError("This bank account could not be found. Please refresh the page.");
  return row;
}

/**
 * The saved bank accounts of a vendor that the person with `viewerEmail` may be offered, most recently
 * used first. The `restricted_to_emails` rule is applied IN THE QUERY, so a restricted account is
 * never read from the database for someone it is not meant for (the original's rule: an account
 * with no list is visible to everyone; otherwise only to the listed emails, compared without regard
 * to case). The caller passes the SIGNED-IN person's email, never an email taken from the request.
 *
 * The bank name is recovered from the most recent request that used the same account and IFSC.
 */
export async function listVisibleBankAccounts(db: DB | Tx, orgId: string, vendorId: string, viewerEmail: string | null | undefined) {
  const email = (viewerEmail ?? "").trim().toLowerCase();
  const accounts = await db
    .select({
      id: paVendorBankAccounts.id,
      bankAccountNo: paVendorBankAccounts.bankAccountNo,
      bankIfsc: paVendorBankAccounts.bankIfsc,
      beneficiaryName: paVendorBankAccounts.beneficiaryName,
      lastUsedAt: paVendorBankAccounts.lastUsedAt,
    })
    .from(paVendorBankAccounts)
    .where(
      and(
        eq(paVendorBankAccounts.orgId, orgId),
        eq(paVendorBankAccounts.vendorId, vendorId),
        sql`(
          ${paVendorBankAccounts.restrictedToEmails} is null
          or cardinality(${paVendorBankAccounts.restrictedToEmails}) = 0
          or (${email} <> '' and exists (select 1 from unnest(${paVendorBankAccounts.restrictedToEmails}) as allowed(e) where lower(trim(allowed.e)) = ${email}))
        )`,
      ),
    )
    .orderBy(sql`${paVendorBankAccounts.lastUsedAt} desc nulls last`, desc(paVendorBankAccounts.createdAt));
  if (!accounts.length) return [];

  const history = await db
    .selectDistinctOn([paRequests.bankAccountNo, paRequests.bankIfsc], { bankAccountNo: paRequests.bankAccountNo, bankIfsc: paRequests.bankIfsc, bankName: paRequests.bankName })
    .from(paRequests)
    .where(and(eq(paRequests.orgId, orgId), eq(paRequests.vendorId, vendorId), sql`${paRequests.bankAccountNo} is not null and ${paRequests.bankIfsc} is not null and ${paRequests.bankName} is not null`))
    .orderBy(paRequests.bankAccountNo, paRequests.bankIfsc, desc(paRequests.submittedAt));
  const names = new Map<string, string>();
  for (const h of history) {
    const key = `${h.bankAccountNo?.trim()}:${h.bankIfsc?.trim().toUpperCase()}`;
    if (h.bankName && !names.has(key)) names.set(key, h.bankName);
  }
  return accounts.map((a) => ({ ...a, bankName: names.get(`${a.bankAccountNo.trim()}:${a.bankIfsc.trim().toUpperCase()}`) ?? null }));
}
