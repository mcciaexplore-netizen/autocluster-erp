/**
 * The witness charge (Issue #112), the database side: the two Settings values, the tick box's first value from the enquiry's Test Request Form,
 * and the Admin's change of the settings, which always keeps a one-line reason in the History. Kept free of Next.js imports so scripts and tests can use it.
 */
import { desc, eq } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { cleanReason, withReason } from "@/lib/reason";
import { parsePercentStrict } from "@/lib/quotes/strict-number";
import { isWitnessBase, pctText, witnessPctProblem, WITNESS_BASE_LABEL, type WitnessBase } from "@/lib/quotes/witness";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { settings, trfForms } from "./schema";

export interface WitnessSettings {
  /** null = no percentage set: the witness charge cannot be added until an Admin sets one. */
  pct: number | null;
  base: WitnessBase;
}

/** The two Settings > Quotations values, as they are now. */
export async function readWitnessSettings(conn: DB | Tx): Promise<WitnessSettings> {
  const [row] = await conn.select({ pct: settings.quoteWitnessPct, base: settings.quoteWitnessBase }).from(settings).where(eq(settings.id, 1));
  return { pct: row?.pct != null ? Number(row.pct) : null, base: isWitnessBase(row?.base) ? row.base : "AFTER_DISCOUNT" };
}

/** Whether the enquiry's latest Test Request Form says the test is witnessed (the same reading as the Project page). No form, or "not answered yet" = no. */
export async function trfSaysWitnessed(conn: DB | Tx, leadId: string | null | undefined): Promise<boolean> {
  if (!leadId) return false;
  const [trf] = await conn.select({ data: trfForms.data }).from(trfForms).where(eq(trfForms.leadId, leadId)).orderBy(desc(trfForms.createdAt)).limit(1);
  return trf?.data?.witness === "YES";
}

const settingsWords = (s: WitnessSettings) => (s.pct == null ? "no witness charge" : `${pctText(s.pct)}% of the ${WITNESS_BASE_LABEL[s.base]}`);

/**
 * An Admin changes the percentage and what it is taken on. A reason is always needed; it is kept with what it was and what it is now.
 * Nothing is written when nothing changes, or when the values or the reason are not acceptable. (Who may do this is the action's check, quotes.witness;
 * the History line is the person signed in.)
 */
export async function saveWitnessSettings(db: DB, input: { pct: string; base: string; reason: string }) {
  const pctText0 = String(input.pct ?? "").trim();
  const problem = witnessPctProblem(pctText0);
  if (problem) throw new UserFacingError(problem);
  if (!isWitnessBase(input.base)) throw new UserFacingError("Please choose what the witness charge is taken on.");
  const why = cleanReason(input.reason);
  if (!why.ok) throw new UserFacingError(why.message);
  const to: WitnessSettings = { pct: pctText0 === "" ? null : parsePercentStrict(pctText0), base: input.base };
  return db.transaction(async (tx) => {
    const from = await readWitnessSettings(tx);
    if (from.pct === to.pct && from.base === to.base) throw new UserFacingError("Nothing was changed. The witness charge is already set like this.");
    await tx
      .update(settings)
      .set({ quoteWitnessPct: to.pct != null ? String(to.pct) : null, quoteWitnessBase: to.base })
      .where(eq(settings.id, 1));
    await reportActivity(tx, {
      area: "Settings",
      action: "changed",
      summary: withReason(`Changed the witness charge on quotations from ${settingsWords(from)} to ${settingsWords(to)}.`, why.reason),
      entityType: "settings",
      entityId: "",
      data: { from, to, reason: why.reason },
    });
    return { from, to };
  });
}
