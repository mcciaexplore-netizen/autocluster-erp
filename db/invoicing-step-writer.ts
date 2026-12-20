/**
 * Ticking a Projects step from Invoicing (Module 7): Sales Order, Invoice and Payment Follow-up. Never automatic: a person presses a button
 * and confirms. The work behind the step is checked first (a confirmed sales order, a raised tax invoice, everything paid), then the step is
 * marked done exactly as the board does it (markStepDone), so the owner rules, the timeline and "who and when" are the same.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { eq } from "drizzle-orm";
import { isInvoicingStepKey, stepReadiness } from "@/lib/invoicing/steps";
import type { DB } from "./client";
import { projectInvoicingFacts } from "./invoicing-read";
import { markStepDone, orderedStepsOf } from "./project-writer";
import { UserFacingError } from "./quote-writer";
import { projects } from "./schema";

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
