import { connection } from "next/server";
import { db } from "@/db";
import { nextOfFeasibility, nextOfJobCard, nextOfPcs, nextOfQuotation, nextOfReport, nextOfRequest, nextOfSheet } from "@/db/next-step";
import { NextStepLine } from "./next-step-line";

const READ = { feasibility: nextOfFeasibility, job_card: nextOfJobCard, sheet: nextOfSheet, report: nextOfReport, pcs: nextOfPcs, quotation: nextOfQuotation } as const;

/** The "Next step" line of a page. Shown only after the page itself has checked that the person may see the record. */
export async function NextStepOf({ kind, id }: { kind: keyof typeof READ; id: string }) {
  await connection();
  return <NextStepLine next={await READ[kind](db, id)} />;
}

/** The same for a page where only a request for approval may be waiting (a project, an invoice, a sales order). */
export async function NextApproval({ kinds, id }: { kinds: readonly string[]; id: string }) {
  await connection();
  return <NextStepLine next={await nextOfRequest(db, kinds, id)} />;
}
