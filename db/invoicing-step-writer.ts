/**
 * Ticking a Projects step from Invoicing (Module 7): Sales Order, Invoice and Payment Follow-up. Here a person presses a button
 * and confirms (a step also ticks itself: db/project-auto-steps.ts). The work behind the step is checked first (a confirmed sales order, a raised tax invoice, everything paid), then the step is
 * marked done exactly as the board does it (markStepDone), so the owner rules, the timeline and "who and when" are the same.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { eq } from "drizzle-orm";
import { isInvoicingStepKey, stepReadiness } from "@/lib/invoicing/steps";
import type { DB } from "./client";
import { projectInvoicingFacts } from "./invoicing-read";
import { moduleIsOn } from "./module-switch";
import { markStepDone, orderedStepsOf } from "./project-writer";
import { UserFacingError } from "./quote-writer";
import { projects } from "./schema";

/**
 * While Invoicing is switched on, Sales Order, Invoice and Payment Follow-up are ticked from the Invoicing side only (Pratik's answer 8),
 * where the work behind the step is checked. Returns the step's name when the board's own "Mark done" must refuse it, else null. With
 * Invoicing switched off the steps are ticked by hand on the board, as before.
 */
export async function stepTickedFromInvoicing(db: DB, projectId: string, stageId: string): Promise<string | null> {
  if (!(await moduleIsOn(db, "invoicing"))) return null;
  const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!p) return null;
  const step = (await orderedStepsOf(db, p)).find((s) => s.stageId === stageId);
  return step && step.key && isInvoicingStepKey(step.key) ? step.name : null;
}

export async function markInvoicingStep(db: DB, projectId: string, key: string, userId: string, note?: string | null): Promise<void> {
  if (!isInvoicingStepKey(key)) throw new UserFacingError("This step is not one that Invoicing can tick.");
  const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!p) throw new UserFacingError("This project could not be found.");
  const step = (await orderedStepsOf(db, p)).find((s) => s.key === key);
  if (!step) throw new UserFacingError("This project does not have that step.");
  if (step.status === "DONE") throw new UserFacingError("This step is already done.");
  const r = stepReadiness(key, await projectInvoicingFacts(db, projectId, p.quotationId));
  if (!r.ready) throw new UserFacingError(`The step cannot be ticked yet. ${r.why}`);
  await markStepDone(db, projectId, step.stageId, userId, note);
}
