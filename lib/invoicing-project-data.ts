import "server-only";
import { db } from "@/db";
import { projectInvoicingFacts } from "@/db/invoicing-read";
import { formatINR } from "@/lib/pricing";
import { isInvoicingStepKey, stepConfirmText, stepReadiness } from "@/lib/invoicing/steps";

export interface ProjectInvoicingPanel {
  orders: { id: string; number: string | null; status: string; grandTotal: string }[];
  docs: { id: string; kind: string; number: string | null; status: string; grandTotal: string }[];
  owed: string;
  /** True for a person who may tick a step here but may not open Invoicing: the orders, invoices and amounts are left out. */
  limited: boolean;
  /** The steps Invoicing can help to tick that this project has, and whether the work behind each is done. */
  steps: { key: string; stageId: string; name: string; done: boolean; mayAct: boolean; ready: boolean; why: string; confirm: string }[];
}

/** The Invoicing panel of a project page. The caller has checked the module is on and the person may see Invoicing. */
export async function getProjectInvoicingPanel(project: { id: string; quotationId: string | null }, steps: { key: string | null; stageId: string; name: string; status: string; mayAct: boolean }[], opts: { limited?: boolean } = {}): Promise<ProjectInvoicingPanel> {
  const facts = await projectInvoicingFacts(db, project.id, project.quotationId);
  const limited = !!opts.limited;
  return {
    orders: limited ? [] : facts.orders,
    docs: limited ? [] : facts.docs,
    owed: limited ? "" : formatINR(Math.max(0, facts.owedPaise)),
    limited,
    steps: steps
      .filter((s) => s.key && isInvoicingStepKey(s.key))
      .map((s) => {
        const r = stepReadiness(s.key as Parameters<typeof stepReadiness>[0], facts);
        return { key: s.key!, stageId: s.stageId, name: s.name, done: s.status === "DONE", mayAct: s.mayAct, ready: r.ready, why: r.why, confirm: stepConfirmText(s.name) };
      }),
  };
}
