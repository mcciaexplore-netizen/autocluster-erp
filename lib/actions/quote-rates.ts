"use server";

/**
 * Customer rate cards, special rates and rate contracts (Module 4). A rate card line is authorised on its own (the person holds
 * "quotes.rates"); a special rate raises the approval table's row 1, a rate contract row 17. Every change or removal asks a reason.
 */
import "@/db/flow-hooks";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mayAsk, raiseFlow } from "@/db/flow-writer";
import { UserFacingError } from "@/db/quote-writer";
import { crmCompanies, quoteFacilities, quoteRateContracts, quoteRates } from "@/db/schema";
import { reportActivity } from "@/lib/auth/actor";
import { runAction, uuid, day } from "@/lib/actions/run-action";
import { cleanReason, withReason } from "@/lib/reason";
import { unitOf } from "@/lib/quotes/units";

const rateSchema = z.object({
  companyId: uuid,
  deptCode: z.string().max(10).nullish(),
  facility: z.string().trim().min(1, { message: "Please choose or write the facility." }).max(200),
  ratePaise: z.number().int().min(1, { message: "Please enter the rate." }).max(1_000_000_000),
  validFrom: day,
  validTo: day.nullish(),
  note: z.string().trim().max(500).nullish(),
});

const paise = (p: number) => (p / 100).toFixed(2);

/** "per hour", "per sample" ...: what the facility's rate is per (Issue #114), from the facility list; "per hour" for a facility that is not on it or has no unit. */
async function perOf(deptCode: string | null | undefined, facility: string): Promise<string> {
  const rows = await db.select({ name: quoteFacilities.name, dept: quoteFacilities.deptCode, unit: quoteFacilities.unitCode }).from(quoteFacilities);
  const same = rows.filter((f) => f.name.trim().toLowerCase() === facility.trim().toLowerCase());
  const own = deptCode ? same.filter((f) => f.dept === deptCode) : same;
  const f = (own.length ? own : same).find((x) => x.unit);
  return unitOf(f?.unit).per;
}

async function company(id: string) {
  const [c] = await db.select({ name: crmCompanies.name }).from(crmCompanies).where(eq(crmCompanies.id, id));
  if (!c) throw new UserFacingError("This company could not be found.");
  return c.name;
}

function period(v: { validFrom: string; validTo?: string | null }) {
  if (v.validTo && v.validTo < v.validFrom) throw new UserFacingError("“Valid to” must be on or after “valid from”.");
}

export async function addCardRateAction(input: z.input<typeof rateSchema>) {
  return runAction("quotes.rates", async (me) => {
    const v = rateSchema.parse(input);
    period(v);
    const name = await company(v.companyId);
    const [r] = await db.insert(quoteRates).values({ companyId: v.companyId, kind: "CARD", deptCode: v.deptCode || null, facility: v.facility, ratePerHour: paise(v.ratePaise), validFrom: v.validFrom, validTo: v.validTo || null, note: v.note || null, status: "ACTIVE", createdBy: me.id }).returning();
    await reportActivity(db, { area: "Quotations", action: "rate card", summary: `Rate card of ${name}: ${v.facility} at Rs ${paise(v.ratePaise)} ${await perOf(v.deptCode, v.facility)} from ${v.validFrom}.`, entityType: "crm_company", entityId: v.companyId });
    return { id: r.id };
  });
}

export async function updateCardRateAction(id: string, input: z.input<typeof rateSchema>, reason: string) {
  return runAction("quotes.rates", async () => {
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    const v = rateSchema.parse(input);
    period(v);
    const [old] = await db.select().from(quoteRates).where(and(eq(quoteRates.id, uuid.parse(id)), eq(quoteRates.kind, "CARD")));
    if (!old) throw new UserFacingError("This rate could not be found.");
    await db.update(quoteRates).set({ deptCode: v.deptCode || null, facility: v.facility, ratePerHour: paise(v.ratePaise), validFrom: v.validFrom, validTo: v.validTo || null, note: v.note || null }).where(eq(quoteRates.id, old.id));
    await reportActivity(db, { area: "Quotations", action: "rate card", summary: withReason(`Changed the rate card line for ${v.facility}: Rs ${old.ratePerHour} to Rs ${paise(v.ratePaise)} ${await perOf(v.deptCode, v.facility)}.`, why.reason), entityType: "crm_company", entityId: old.companyId });
    return {};
  });
}

/** Ends a rate (card or special): it is kept in the list as cancelled, so old quotations still show where their rate came from. */
export async function endRateAction(id: string, reason: string) {
  return runAction("quotes.rates", async () => {
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    const [old] = await db.select().from(quoteRates).where(eq(quoteRates.id, uuid.parse(id)));
    if (!old) throw new UserFacingError("This rate could not be found.");
    await db.update(quoteRates).set({ status: "CANCELLED" }).where(eq(quoteRates.id, old.id));
    await reportActivity(db, { area: "Quotations", action: "rate card", summary: withReason(`Ended the ${old.kind === "SPECIAL" ? "special rate" : "rate card line"} for ${old.facility}.`, why.reason), entityType: "crm_company", entityId: old.companyId });
    return {};
  });
}

/** The approval table decides who may ask (rows 1 and 17): the permission alone is not enough. */
const NOT_LISTED = "The approval table does not list you as someone who may ask for this.";

export async function addSpecialRateAction(input: z.input<typeof rateSchema>, reason: string) {
  return runAction("quotes.rates", async (me) => {
    if (!(await mayAsk(db, "quote_special_rate", me.id))) throw new UserFacingError(NOT_LISTED);
    const v = rateSchema.parse(input);
    period(v);
    const name = await company(v.companyId);
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    const [r] = await db.insert(quoteRates).values({ companyId: v.companyId, kind: "SPECIAL", deptCode: v.deptCode || null, facility: v.facility, ratePerHour: paise(v.ratePaise), validFrom: v.validFrom, validTo: v.validTo || null, note: v.note || null, status: "WAITING", createdBy: me.id }).returning();
    try {
      const req = await raiseFlow(db, { ruleKey: "quote_special_rate", subjectKind: "quote_special", subjectId: r.id, subjectLabel: `Special rate for ${name}`, link: "/quotations/rates", deptCode: v.deptCode || null, summary: `Special rate for ${name}: ${v.facility} at Rs ${paise(v.ratePaise)} ${await perOf(v.deptCode, v.facility)} from ${v.validFrom}`, reason: why.reason, requestedBy: me.id });
      await db.update(quoteRates).set({ requestId: req.id }).where(eq(quoteRates.id, r.id));
      return { id: r.id, requestId: req.id };
    } catch (e) {
      await db.delete(quoteRates).where(eq(quoteRates.id, r.id));
      throw e;
    }
  });
}

const contractSchema = z.object({ companyId: uuid, title: z.string().trim().min(3, { message: "Please give the contract a title." }).max(200), validFrom: day, validTo: day.nullish(), note: z.string().trim().max(1000).nullish(), fileId: uuid.nullish() });

export async function addContractAction(input: z.input<typeof contractSchema>, reason: string) {
  return runAction("quotes.rates", async (me) => {
    if (!(await mayAsk(db, "rate_contract", me.id))) throw new UserFacingError(NOT_LISTED);
    const v = contractSchema.parse(input);
    period(v);
    const name = await company(v.companyId);
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    const [c] = await db.insert(quoteRateContracts).values({ companyId: v.companyId, title: v.title, validFrom: v.validFrom, validTo: v.validTo || null, note: v.note || null, fileId: v.fileId || null, status: "WAITING", createdBy: me.id }).returning();
    try {
      const req = await raiseFlow(db, { ruleKey: "rate_contract", subjectKind: "rate_contract", subjectId: c.id, subjectLabel: `Rate contract: ${v.title}`, link: "/quotations/rates", summary: `Rate contract "${v.title}" with ${name}, from ${v.validFrom}`, reason: why.reason, requestedBy: me.id });
      await db.update(quoteRateContracts).set({ requestId: req.id }).where(eq(quoteRateContracts.id, c.id));
      return { id: c.id, requestId: req.id };
    } catch (e) {
      await db.delete(quoteRateContracts).where(eq(quoteRateContracts.id, c.id));
      throw e;
    }
  });
}

export async function endContractAction(id: string, reason: string) {
  return runAction("quotes.rates", async () => {
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    const [c] = await db.select().from(quoteRateContracts).where(eq(quoteRateContracts.id, uuid.parse(id)));
    if (!c) throw new UserFacingError("This contract could not be found.");
    if (c.status === "WAITING") throw new UserFacingError("This contract is waiting for approval. Withdraw the request on My approvals instead.");
    await db.update(quoteRateContracts).set({ status: "CANCELLED" }).where(eq(quoteRateContracts.id, c.id));
    await reportActivity(db, { area: "Quotations", action: "rate contract", summary: withReason(`Ended the rate contract "${c.title}".`, why.reason), entityType: "crm_company", entityId: c.companyId });
    return {};
  });
}
