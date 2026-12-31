/**
 * Admin's spaces, tenants and agreements (Module 10, part 1, stage A1). Nothing is ever deleted: a space that is no longer let is made inactive, a
 * tenant who left is marked Ended, an agreement ended early keeps its reason, and every change goes to History. The first rent period of an agreement
 * is made with it; a revised rate is stage A2's (it goes through the approval table's row 21), so nothing here changes a rent. Kept free of Next.js imports.
 */
import { and, eq, sql } from "drizzle-orm";
import { ADM_LIMIT, cleanLine, cleanText, isIsoDay, parseArea, rangesOverlap } from "../lib/admin/rules";
import { parseRupees } from "../lib/money-input";
import { todayInIndia } from "../lib/tickets";
import { admLog, checkAdmFiles, needReason, nameOf, told, uuidLike } from "./admin-common";
import { followTenantGst } from "./admin-party-company";
import type { DB } from "./client";
import { UserFacingError } from "./quote-writer";
import { admAgreementPeriods, admAgreements, admElectricityTerms, admRateRequests, admSpaces, admTenantNotes, admTenants } from "./schema-admin";

/** The most one month's rent may be: 1 crore rupees, in paise. */
export const MAX_RENT_PAISE = 1_000_000_000;

const rs = (paise: number) => `Rs ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const lineOf = (v: unknown, max: number, what: string) => told(() => cleanLine(v, max, what));
const textOf = (v: unknown, max: number, what: string) => told(() => cleanText(v, max, what));

// ---- Spaces -------------------------------------------------------------------------------------------------------------------

export interface SpaceInput {
  id?: string;
  name: string;
  areaSqFt: string;
  location: string;
  notes: string;
  isActive: boolean;
}

export async function saveSpace(db: DB, userId: string, input: SpaceInput): Promise<{ id: string }> {
  const name = lineOf(input.name, ADM_LIMIT.name, "the name");
  if (!name) throw new UserFacingError("Please give the space a name, for example Shop 1 or Hall A.");
  const v = {
    name,
    areaSqFt: told(() => parseArea(input.areaSqFt)),
    location: lineOf(input.location, ADM_LIMIT.short, "the location"),
    notes: textOf(input.notes, ADM_LIMIT.text, "the notes"),
    isActive: !!input.isActive,
  };
  return db.transaction(async (tx) => {
    const same = await tx.select({ id: admSpaces.id }).from(admSpaces).where(sql`lower(${admSpaces.name}) = lower(${name})`);
    if (same.some((s) => s.id !== input.id)) throw new UserFacingError("There is already a space with this name. Please use a different name.");
    if (!input.id) {
      const [row] = await tx.insert(admSpaces).values({ ...v, createdBy: userId }).returning({ id: admSpaces.id });
      await admLog(tx, { kind: "space", id: row.id }, "added", `Added the space ${name}${v.areaSqFt ? ` (${v.areaSqFt} sq ft)` : ""}.`, userId);
      return { id: row.id };
    }
    const [cur] = await tx.select().from(admSpaces).where(eq(admSpaces.id, input.id)).for("update");
    if (!cur) throw new UserFacingError("This space could not be found.");
    if (cur.isActive && !v.isActive) {
      const today = todayInIndia();
      const [open] = await tx
        .select({ id: admAgreements.id })
        .from(admAgreements)
        .where(and(eq(admAgreements.spaceId, cur.id), eq(admAgreements.status, "ACTIVE"), sql`${admAgreements.endsOn} >= ${today}`))
        .limit(1);
      if (open) throw new UserFacingError("This space has an agreement that has not ended. End the agreement first, then make the space inactive.");
    }
    const changes: string[] = [];
    if (cur.name !== v.name) changes.push(`name ${v.name}`);
    if ((cur.areaSqFt ?? null) !== v.areaSqFt) changes.push(`area ${v.areaSqFt ?? "not given"}`);
    if (cur.location !== v.location) changes.push("location");
    if (cur.notes !== v.notes) changes.push("notes");
    if (cur.isActive !== v.isActive) changes.push(v.isActive ? "made active" : "made inactive");
    if (!changes.length) return { id: cur.id };
    await tx.update(admSpaces).set({ ...v, updatedAt: new Date() }).where(eq(admSpaces.id, cur.id));
    await admLog(tx, { kind: "space", id: cur.id }, "changed", `Changed the space ${v.name}: ${changes.join(", ")}.`, userId);
    return { id: cur.id };
  });
}

// ---- Tenants ------------------------------------------------------------------------------------------------------------------

export interface TenantInput {
  id?: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  pan: string;
  gstin: string;
  address: string;
}

const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PHONE_RE = /^[0-9+()\-\s/,.]{5,40}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanTenant(input: TenantInput) {
  const name = lineOf(input.name, ADM_LIMIT.name, "the company name");
  if (!name) throw new UserFacingError("Please enter the company's name.");
  const phone = lineOf(input.phone, ADM_LIMIT.contact, "the phone number");
  if (phone && !PHONE_RE.test(phone)) throw new UserFacingError("The phone number does not look right. Use digits, for example 98220 12345.");
  const email = lineOf(input.email, ADM_LIMIT.contact, "the email").toLowerCase();
  if (email && !EMAIL_RE.test(email)) throw new UserFacingError("This email address does not look right, for example name@company.com.");
  const pan = lineOf(input.pan, ADM_LIMIT.id, "the PAN").toUpperCase();
  if (pan && !PAN_RE.test(pan)) throw new UserFacingError("The PAN has 10 characters: 5 letters, 4 digits and a letter. Please check it.");
  const gstin = lineOf(input.gstin, ADM_LIMIT.id, "the GSTIN").toUpperCase();
  if (gstin && !GSTIN_RE.test(gstin)) throw new UserFacingError("The GSTIN has 15 characters, for example 27AAAAA0000A1Z5. Please check it.");
  return { name, contactName: lineOf(input.contactName, ADM_LIMIT.short, "the contact person"), phone, email, pan, gstin, address: textOf(input.address, ADM_LIMIT.text, "the address") };
}

export async function saveTenant(db: DB, userId: string, input: TenantInput): Promise<{ id: string }> {
  const v = cleanTenant(input);
  return db.transaction(async (tx) => {
    const same = await tx.select({ id: admTenants.id }).from(admTenants).where(sql`lower(${admTenants.name}) = lower(${v.name})`);
    if (same.some((s) => s.id !== input.id)) throw new UserFacingError("There is already a tenant with this name. Open it from the list, or use a different name.");
    if (!input.id) {
      const [row] = await tx.insert(admTenants).values({ ...v, createdBy: userId }).returning({ id: admTenants.id });
      await admLog(tx, { kind: "tenant", id: row.id }, "added", `Added the tenant ${v.name}.`, userId);
      return { id: row.id };
    }
    const [cur] = await tx.select().from(admTenants).where(eq(admTenants.id, input.id)).for("update");
    if (!cur) throw new UserFacingError("This tenant could not be found.");
    const labels: [keyof typeof v, string][] = [["name", "name"], ["contactName", "contact person"], ["phone", "phone"], ["email", "email"], ["pan", "PAN"], ["gstin", "GSTIN"], ["address", "address"]];
    const changes = labels.filter(([k]) => cur[k] !== v[k]).map(([, l]) => l);
    // A company made from this tenant follows its GST number (saving again also repairs one that has drifted); a linked, existing company is never written to.
    await followTenantGst(tx, cur, v.gstin, userId);
    if (!changes.length) return { id: cur.id };
    await tx.update(admTenants).set({ ...v, updatedAt: new Date() }).where(eq(admTenants.id, cur.id));
    await admLog(tx, { kind: "tenant", id: cur.id }, "changed", `Changed the details of ${v.name}: ${changes.join(", ")}.`, userId);
    return { id: cur.id };
  });
}

/** Mark a tenant Ended (they left) or Active again. Ending needs every agreement ended first, and a reason; both are kept in History. */
export async function setTenantStatus(db: DB, userId: string, tenantId: string, status: "ACTIVE" | "ENDED", reason: string): Promise<void> {
  if (!uuidLike(tenantId)) throw new UserFacingError("This tenant could not be found.");
  if (status !== "ACTIVE" && status !== "ENDED") throw new UserFacingError("Please choose Active or Ended.");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(admTenants).where(eq(admTenants.id, tenantId)).for("update");
    if (!cur) throw new UserFacingError("This tenant could not be found.");
    if (cur.status === status) throw new UserFacingError(status === "ENDED" ? "This tenant is already marked Ended." : "This tenant is already Active.");
    if (status === "ENDED") {
      const [open] = await tx.select({ id: admAgreements.id }).from(admAgreements).where(and(eq(admAgreements.tenantId, cur.id), eq(admAgreements.status, "ACTIVE"))).limit(1);
      if (open) throw new UserFacingError("This tenant still has an agreement that has not been ended. End the agreement first.");
    }
    await tx.update(admTenants).set({ status, updatedAt: new Date() }).where(eq(admTenants.id, cur.id));
    await admLog(tx, { kind: "tenant", id: cur.id }, status === "ENDED" ? "ended" : "reopened", status === "ENDED" ? `Marked ${cur.name} as Ended.` : `Marked ${cur.name} as Active again.`, userId, why);
  });
}

/** A note on a tenant (their feedback, how the stay went): kept with its date and author, and in History. */
export async function addTenantNote(db: DB, userId: string, tenantId: string, note: string): Promise<{ id: string }> {
  if (!uuidLike(tenantId)) throw new UserFacingError("This tenant could not be found.");
  const text = textOf(note, ADM_LIMIT.text, "the note");
  if (text.length < 3) throw new UserFacingError("Please write the note.");
  return db.transaction(async (tx) => {
    const [t] = await tx.select({ id: admTenants.id, name: admTenants.name }).from(admTenants).where(eq(admTenants.id, tenantId));
    if (!t) throw new UserFacingError("This tenant could not be found.");
    const [row] = await tx.insert(admTenantNotes).values({ tenantId, note: text, byUserId: userId, byName: await nameOf(tx, userId) }).returning({ id: admTenantNotes.id });
    await admLog(tx, { kind: "tenant", id: t.id }, "noted", `Added a note about ${t.name}.`, userId);
    return { id: row.id };
  });
}

// ---- Agreements ---------------------------------------------------------------------------------------------------------------

export interface AgreementInput {
  tenantId: string;
  spaceId: string;
  agreementNo: string;
  startsOn: string;
  endsOn: string;
  areaSqFt: string;
  /** The first monthly rent, in rupees as typed ("25,000"). */
  monthlyRent: string;
  fileId: string | null;
  notes: string;
}

/** The last day a space is taken by an agreement: its end date, or the day it was ended early. */
const lastDay = (a: { status: string; endsOn: string; endedOn: string | null }) => (a.status === "ENDED" && a.endedOn ? a.endedOn : a.endsOn);

export async function addAgreement(db: DB, userId: string, input: AgreementInput): Promise<{ id: string }> {
  if (!uuidLike(input.tenantId)) throw new UserFacingError("Please choose the tenant.");
  if (!uuidLike(input.spaceId)) throw new UserFacingError("Please choose the space.");
  if (!isIsoDay(input.startsOn) || !isIsoDay(input.endsOn)) throw new UserFacingError("Please choose the start and end dates of the agreement.");
  if (input.endsOn < input.startsOn) throw new UserFacingError("The agreement cannot end before it starts.");
  const paise = parseRupees(String(input.monthlyRent ?? ""));
  if (paise == null || paise <= 0) throw new UserFacingError("Please enter the monthly rent as a number above zero, for example 25000.");
  if (paise > MAX_RENT_PAISE) throw new UserFacingError("The monthly rent looks too large. Please check it (the most that can be saved is 1,00,00,000 rupees a month).");
  const v = {
    agreementNo: lineOf(input.agreementNo, ADM_LIMIT.id, "the agreement number"),
    areaSqFt: told(() => parseArea(input.areaSqFt)),
    notes: textOf(input.notes, ADM_LIMIT.text, "the notes"),
    fileId: input.fileId || null,
  };
  return db.transaction(async (tx) => {
    const [tenant] = await tx.select().from(admTenants).where(eq(admTenants.id, input.tenantId));
    if (!tenant) throw new UserFacingError("That tenant could not be found. Please choose it again.");
    if (tenant.status !== "ACTIVE") throw new UserFacingError("This tenant is marked Ended. Mark them Active again before adding an agreement.");
    // Lock the space, so two people adding an agreement for it at once cannot both pass the check below.
    const [space] = await tx.select().from(admSpaces).where(eq(admSpaces.id, input.spaceId)).for("update");
    if (!space) throw new UserFacingError("That space could not be found. Please choose it again.");
    if (!space.isActive) throw new UserFacingError("This space is inactive. Make it active before adding an agreement.");
    const others = await tx
      .select({ a: admAgreements, tenantName: admTenants.name })
      .from(admAgreements)
      .innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId))
      .where(eq(admAgreements.spaceId, space.id));
    const clash = others.find((o) => rangesOverlap(input.startsOn, input.endsOn, o.a.startsOn, lastDay(o.a)));
    if (clash) throw new UserFacingError(`${space.name} is already let to ${clash.tenantName} from ${clash.a.startsOn} to ${lastDay(clash.a)}. Choose other dates, or end that agreement first.`);
    if (v.fileId) {
      if (!uuidLike(v.fileId)) throw new UserFacingError("That file could not be found. Please upload the agreement again.");
      await checkAdmFiles(tx, [v.fileId], "That agreement file could not be found. Please upload it again.");
    }
    const [row] = await tx
      .insert(admAgreements)
      .values({ tenantId: tenant.id, spaceId: space.id, agreementNo: v.agreementNo, startsOn: input.startsOn, endsOn: input.endsOn, areaSqFt: v.areaSqFt ?? space.areaSqFt, fileId: v.fileId, notes: v.notes, createdBy: userId })
      .returning({ id: admAgreements.id });
    await tx.insert(admAgreementPeriods).values({ agreementId: row.id, fromDate: input.startsOn, toDate: input.endsOn, monthlyRentPaise: paise, reason: "First rent of the agreement", createdBy: userId });
    await admLog(tx, { kind: "agreement", id: row.id }, "added", `Agreement of ${tenant.name} for ${space.name}, ${input.startsOn} to ${input.endsOn}, rent ${rs(paise)} a month.`, userId);
    await admLog(tx, { kind: "tenant", id: tenant.id }, "agreement added", `New agreement for ${space.name}, ${input.startsOn} to ${input.endsOn}.`, userId);
    return { id: row.id };
  });
}

export interface AgreementChange {
  id: string;
  agreementNo: string;
  areaSqFt: string;
  fileId: string | null;
  notes: string;
}

/** Change what an agreement says about itself (its number, area, file and notes). Its dates, space and rent are not changed here. */
export async function updateAgreement(db: DB, userId: string, input: AgreementChange): Promise<{ id: string }> {
  if (!uuidLike(input.id)) throw new UserFacingError("This agreement could not be found.");
  const v = {
    agreementNo: lineOf(input.agreementNo, ADM_LIMIT.id, "the agreement number"),
    areaSqFt: told(() => parseArea(input.areaSqFt)),
    notes: textOf(input.notes, ADM_LIMIT.text, "the notes"),
    fileId: input.fileId || null,
  };
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(admAgreements).where(eq(admAgreements.id, input.id)).for("update");
    if (!cur) throw new UserFacingError("This agreement could not be found.");
    if (v.fileId && v.fileId !== cur.fileId) {
      if (!uuidLike(v.fileId)) throw new UserFacingError("That file could not be found. Please upload the agreement again.");
      await checkAdmFiles(tx, [v.fileId], "That agreement file could not be found. Please upload it again.");
    }
    const changes: string[] = [];
    if (cur.agreementNo !== v.agreementNo) changes.push("agreement number");
    if ((cur.areaSqFt ?? null) !== v.areaSqFt) changes.push(`area ${v.areaSqFt ?? "not given"}`);
    if ((cur.fileId ?? null) !== v.fileId) changes.push(v.fileId ? "agreement file" : "agreement file removed");
    if (cur.notes !== v.notes) changes.push("notes");
    if (!changes.length) return { id: cur.id };
    await tx.update(admAgreements).set({ ...v, updatedAt: new Date() }).where(eq(admAgreements.id, cur.id));
    await admLog(tx, { kind: "agreement", id: cur.id }, "changed", `Changed the agreement: ${changes.join(", ")}.`, userId);
    return { id: cur.id };
  });
}

/** End an agreement before its date (the tenant left early): the day and the reason are kept. The space is free again from the next day. */
export async function endAgreement(db: DB, userId: string, agreementId: string, endedOn: string, reason: string): Promise<void> {
  if (!uuidLike(agreementId)) throw new UserFacingError("This agreement could not be found.");
  if (!isIsoDay(endedOn)) throw new UserFacingError("Please choose the day the agreement ended.");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(admAgreements).where(eq(admAgreements.id, agreementId)).for("update");
    if (!cur) throw new UserFacingError("This agreement could not be found.");
    if (cur.status === "ENDED") throw new UserFacingError("This agreement has already been ended.");
    if (endedOn < cur.startsOn) throw new UserFacingError("The agreement cannot end before it starts.");
    if (endedOn > cur.endsOn) throw new UserFacingError("Choose a day on or before the agreement's end date.");
    const [waiting] = await tx.select({ id: admRateRequests.id }).from(admRateRequests).where(and(eq(admRateRequests.agreementId, cur.id), eq(admRateRequests.status, "WAITING"))).limit(1);
    if (waiting) throw new UserFacingError("A change of this agreement's rent or electricity is waiting for approval. Wait for the answer, or withdraw it, then end the agreement.");
    await tx.update(admAgreements).set({ status: "ENDED", endedOn, endReason: why, updatedAt: new Date() }).where(eq(admAgreements.id, cur.id));
    // The rent periods (and electricity terms) after that day no longer apply: the last one is cut at the day it ended (nothing is deleted from History).
    await tx.update(admAgreementPeriods).set({ toDate: endedOn }).where(and(eq(admAgreementPeriods.agreementId, cur.id), sql`${admAgreementPeriods.toDate} > ${endedOn}`, sql`${admAgreementPeriods.fromDate} <= ${endedOn}`));
    await tx.update(admElectricityTerms).set({ toDate: endedOn }).where(and(eq(admElectricityTerms.agreementId, cur.id), sql`${admElectricityTerms.toDate} > ${endedOn}`, sql`${admElectricityTerms.fromDate} <= ${endedOn}`));
    await admLog(tx, { kind: "agreement", id: cur.id }, "ended", `Ended the agreement on ${endedOn} (it was to run to ${cur.endsOn}).`, userId, why);
    await admLog(tx, { kind: "tenant", id: cur.tenantId }, "agreement ended", `An agreement ended on ${endedOn}.`, userId, why);
  });
}

/** Everything about one agreement's rent periods, newest last (used by the screens and the tests). */
export async function periodsOf(db: DB, agreementId: string) {
  return db.select().from(admAgreementPeriods).where(eq(admAgreementPeriods.agreementId, agreementId)).orderBy(admAgreementPeriods.fromDate);
}

