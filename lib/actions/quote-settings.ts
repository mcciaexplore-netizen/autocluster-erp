"use server";

/**
 * Settings > Quotations (Module 4): the sheet's header and footer, the number pattern, tax and lead time, discount values and the
 * maximum, terms per department, TRF settings, the facility lists, and the sign-off lines. Needs the same permission as the other
 * settings ("settings.edit"). Nothing here has a fixed number: a value left empty stays empty.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { ensureQuoteDefaults } from "@/db/quote-acdri-writer";
import { saveWitnessSettings } from "@/db/quote-witness";
import { UserFacingError } from "@/db/quote-writer";
import { MAKER_TOKEN, SIGNOFF_MODE_LABEL, SIGNOFF_MODES } from "@/lib/quotes/sign-lines";
import { files, quoteDeptSettings, quoteDiscountKinds, quoteFacilities, quoteSignoffs, settings } from "@/db/schema";
import { runAction, uuid } from "@/lib/actions/run-action";
import { logActivity } from "@/lib/activity";
import { isApproverToken } from "@/lib/org/approval-table";
import { DISCOUNT_KINDS } from "@/lib/quotes/rates";
import { facilityHistoryLine } from "@/lib/quotes/facility-history";
import { QUOTE_UNIT_CODES } from "@/lib/quotes/units";
import { counterPatternProblem, isCounterReset, isCounterScope, patternProblem } from "@/lib/quotes/number";
import { parseRupeesStrict, parseWholeStrict, strictDecimal } from "@/lib/quotes/strict-number";

const optNum = (max: number, what: string) =>
  z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : (strictDecimal(v, 2) ?? Number.NaN))) // typed text is read strictly: no "1e1", "0x10", signs or letters
    .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= max), { message: `${what} must be digits with up to two decimals, from 0 to ${max}, or empty.` });
const optInt = (max: number, what: string) =>
  z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : (parseWholeStrict(v, 6) ?? Number.NaN)))
    .refine((v) => v === null || (Number.isInteger(v) && v >= 0 && v <= max), { message: `${what} must be a whole number from 0 to ${max}, or empty.` });

/** A typed rate in rupees (digits, commas allowed, up to two decimals kept) as a number; NaN when it is not one, so the check below refuses it. */
const rupeesNumber = (x: string): number => {
  const paise = parseRupeesStrict(x);
  return paise == null ? Number.NaN : paise / 100;
};

const general = z.object({
  numberPattern: z.string().trim(),
  numberPrefix: z.string().trim().max(30),
  /** "" = not chosen yet. Nothing is chosen for ACDRI. */
  counterScope: z.string().max(20).refine((x) => x === "" || isCounterScope(x), { message: "Please choose how the running number counts." }),
  counterReset: z.string().max(20).refine((x) => x === "" || isCounterReset(x), { message: "Please choose when the running number starts again." }),
  isoLine: z.string().trim().max(300),
  letterhead: z.string().trim().max(500),
  website: z.string().trim().max(200),
  registeredOffice: z.string().trim().max(500),
  cin: z.string().trim().max(60),
  chequePayee: z.string().trim().max(200),
  sacCode: z.string().trim().max(40),
  taxRate: optNum(100, "The tax rate"),
  leadTimeDays: optInt(1000, "The lead time"),
  maxDiscountPct: optNum(100, "The maximum discount"),
  defaultTerms: z.string().max(6000),
  trfReminderDays: optInt(365, "The reminder days"),
  trfTerms: z.string().max(6000),
  discounts: z.array(z.object({ key: z.string().max(20), pct: optNum(100, "A discount percentage") })).max(10),
});

export async function saveQuoteSettingsAction(input: z.input<typeof general>) {
  return runAction("settings.edit", async () => {
    const v = general.parse(input);
    const problem = patternProblem(v.numberPattern);
    if (problem) throw new UserFacingError(problem);
    const counterProblem = counterPatternProblem(v.numberPattern, v.counterScope || null, v.counterReset || null);
    if (counterProblem) throw new UserFacingError(counterProblem);
    await ensureQuoteDefaults(db);
    await db.transaction(async (tx) => {
      await tx
        .update(settings)
        .set({
          quoteNumberPattern: v.numberPattern,
          quoteNumberPrefix: v.numberPrefix,
          quoteCounterScope: v.counterScope || null,
          quoteCounterReset: v.counterReset || null,
          quoteIsoLine: v.isoLine,
          quoteLetterhead: v.letterhead,
          quoteWebsite: v.website,
          quoteRegisteredOffice: v.registeredOffice,
          quoteCin: v.cin,
          quoteChequePayee: v.chequePayee,
          quoteSacCode: v.sacCode,
          quoteTaxRate: v.taxRate != null ? String(v.taxRate) : null,
          quoteLeadTimeDays: v.leadTimeDays,
          quoteMaxDiscountPct: v.maxDiscountPct != null ? String(v.maxDiscountPct) : null,
          quoteDefaultTerms: v.defaultTerms,
          trfReminderDays: v.trfReminderDays,
          trfTerms: v.trfTerms,
        })
        .where(eq(settings.id, 1));
      for (const d of v.discounts) {
        if (!DISCOUNT_KINDS.some((k) => k.key === d.key)) continue;
        await tx.update(quoteDiscountKinds).set({ pct: d.pct != null ? String(d.pct) : null }).where(eq(quoteDiscountKinds.key, d.key));
      }
    });
    await logActivity({ area: "Settings", action: "changed", summary: "Changed the quotation settings (sheet, numbers, tax, discounts, terms and the Test Request Form).", entityType: "settings", entityId: null });
    return {};
  }, { module: "quotations" });
}

const witnessInput = z.object({ pct: z.string().max(10), base: z.string().max(20), reason: z.string().max(600) });

/**
 * The witness charge (Issue #112): its percentage and what it is taken on. Its own permission (quotes.witness, the Admin role only), apart from
 * the other settings; a reason is always kept in the History with what it was and what it is now. Anyone else is refused and nothing is written.
 */
export async function saveWitnessSettingsAction(input: z.input<typeof witnessInput>) {
  return runAction("quotes.witness", async () => {
    await saveWitnessSettings(db, witnessInput.parse(input));
    return {};
  }, { module: "quotations" });
}

const dept = z.object({ deptCode: z.string().min(1).max(10), terms: z.string().max(6000), trfIntro: z.string().max(1000), trfExtraQuestions: z.string().max(3000) });

export async function saveDeptQuoteSettingsAction(input: z.input<typeof dept>) {
  return runAction("settings.edit", async () => {
    const v = dept.parse(input);
    await db
      .insert(quoteDeptSettings)
      .values({ deptCode: v.deptCode, terms: v.terms.trim() || null, trfIntro: v.trfIntro.trim() || null, trfExtraQuestions: v.trfExtraQuestions.trim() || null })
      .onConflictDoUpdate({ target: quoteDeptSettings.deptCode, set: { terms: v.terms.trim() || null, trfIntro: v.trfIntro.trim() || null, trfExtraQuestions: v.trfExtraQuestions.trim() || null } });
    await logActivity({ area: "Settings", action: "changed", summary: `Changed the terms and Test Request Form wording of ${v.deptCode}.`, entityType: "settings", entityId: null });
    return {};
  }, { module: "quotations" });
}

const facility = z.object({
  id: uuid.nullish(),
  deptCode: z.string().min(1).max(10),
  name: z.string().trim().min(2, { message: "Please write the facility name." }).max(200),
  rate: z.string().trim().transform((x) => (x === "" ? null : rupeesNumber(x))).refine((x) => x === null || (Number.isFinite(x) && x >= 0), { message: "The rate must be a number, or empty until ACDRI gives it." }),
  /** The MSME rate (Issue #113); `rate` above is the OEM rate (OEM, Tier 1 and Tier 2 customers). */
  /** Left out (not sent at all) = leave what is stored as it is; sent empty = empty it. */
  rateMsme: z.string().trim().optional().transform((x) => (x === undefined ? undefined : x === "" ? null : rupeesNumber(x))).refine((x) => x === undefined || x === null || (Number.isFinite(x) && x >= 0 && x <= 100_000_000), { message: "The MSME rate must be a number, or empty until ACDRI gives it." }),
  /** The unit both rates are per (Issue #114); empty is per hour. Left out (not sent at all) = leave what is stored as it is. */
  unitCode: z.string().trim().optional().refine((x) => x === undefined || x === "" || (QUOTE_UNIT_CODES as readonly string[]).includes(x), { message: "Please choose the unit from the list." }),
  active: z.boolean(),
});

export async function saveFacilityAction(input: z.input<typeof facility>) {
  return runAction("settings.edit", async () => {
    const v = facility.parse(input);
    const rate = v.rate != null ? v.rate.toFixed(2) : null;
    const rateMsme = v.rateMsme != null ? v.rateMsme.toFixed(2) : null;
    const unitCode = v.unitCode || null;
    let before: typeof quoteFacilities.$inferSelect | undefined;
    let now: typeof quoteFacilities.$inferSelect | undefined;
    if (v.id) {
      [before] = await db.select().from(quoteFacilities).where(eq(quoteFacilities.id, v.id));
      // A box that was not sent is not emptied: only what was sent is written.
      [now] = await db
        .update(quoteFacilities)
        .set({ name: v.name, ratePerHour: rate, isActive: v.active, ...(v.rateMsme !== undefined ? { rateMsme } : {}), ...(v.unitCode !== undefined ? { unitCode } : {}) })
        .where(eq(quoteFacilities.id, v.id))
        .returning();
    } else {
      const dup = await db.select({ id: quoteFacilities.id }).from(quoteFacilities).where(and(eq(quoteFacilities.deptCode, v.deptCode), eq(quoteFacilities.name, v.name)));
      if (dup.length) throw new UserFacingError("This facility is already on the list.");
      [now] = await db.insert(quoteFacilities).values({ deptCode: v.deptCode, name: v.name, ratePerHour: rate, rateMsme, unitCode, isActive: v.active }).returning();
    }
    // The History line says what the rates and the unit are now and what they were (the values after the save, so a box that was left out shows as it is).
    if (now) await logActivity({ area: "Settings", action: "changed", summary: facilityHistoryLine(now.deptCode, before ?? null, now), entityType: "settings", entityId: null });
    return {};
  }, { module: "quotations" });
}

const signoffModeInput = z.object({ mode: z.enum(SIGNOFF_MODES) });

/** Who is printed at the foot of a quotation: the people who really approved it (the default), or the role holders chosen for each line. */
export async function saveSignoffModeAction(input: z.input<typeof signoffModeInput>) {
  return runAction("settings.edit", async () => {
    const v = signoffModeInput.parse(input);
    await db.update(settings).set({ quoteSignoffMode: v.mode }).where(eq(settings.id, 1));
    await logActivity({ area: "Settings", action: "changed", summary: `Names at the foot of a quotation: ${SIGNOFF_MODE_LABEL[v.mode]}.`, entityType: "settings", entityId: null });
    return {};
  }, { module: "quotations" });
}

const signoff = z.object({ position: z.number().int().min(1).max(3), label: z.string().trim().min(2).max(60), token: z.string().trim().min(1).max(60), signatureFileId: uuid.nullable() });

export async function saveSignoffAction(input: z.input<typeof signoff>) {
  return runAction("settings.edit", async () => {
    const v = signoff.parse(input);
    if (v.token !== MAKER_TOKEN && !isApproverToken(v.token)) throw new UserFacingError("Please choose a role from the list.");
    if (v.signatureFileId) {
      const [f] = await db.select({ mime: files.mime }).from(files).where(eq(files.id, v.signatureFileId));
      if (!f || !/^image\/(png|jpeg)$/.test(f.mime)) throw new UserFacingError("The signature must be a PNG or JPG picture.");
    }
    await ensureQuoteDefaults(db);
    await db.update(quoteSignoffs).set({ label: v.label, token: v.token, signatureFileId: v.signatureFileId }).where(eq(quoteSignoffs.position, v.position));
    await logActivity({ area: "Settings", action: "changed", summary: `Changed the quotation sign-off line "${v.label}".`, entityType: "settings", entityId: null });
    return {};
  }, { module: "quotations" });
}
