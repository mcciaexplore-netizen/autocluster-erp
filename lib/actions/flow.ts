"use server";

/**
 * My approvals (Module 4): ask for one of the approval table's actions, approve or reject a step with a reason, withdraw a request.
 * Every action needs "org.requests" (My approvals); who may approve what is decided by the approval table, not by the permission.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { cancelFlow, decideFlow, raiseFlow } from "@/db/flow-writer";
import { runAction, uuid } from "@/lib/actions/run-action";

const ask = z.object({
  ruleKey: z.string().min(1).max(60),
  deptCode: z.string().max(10).nullish(),
  summary: z.string().trim().min(5, { message: "Please say what you are asking for, in a few words." }).max(300),
  reason: z.string().max(600),
});

/** Ask for an approval the approval table lets this person ask for (the general form on My approvals). */
export async function askApprovalAction(input: z.input<typeof ask>) {
  return runAction("org.requests", async (me) => {
    const v = ask.parse(input);
    const req = await raiseFlow(db, { ruleKey: v.ruleKey, subjectKind: "general", subjectLabel: v.summary, link: "/my-approvals", deptCode: v.deptCode || null, summary: v.summary, reason: v.reason, requestedBy: me.id });
    return { id: req.id };
  });
}

export async function decideApprovalAction(id: string, decision: "APPROVE" | "REJECT", reason: string) {
  return runAction("org.requests", async (me) => {
    const req = await decideFlow(db, uuid.parse(id), me.id, z.enum(["APPROVE", "REJECT"]).parse(decision), reason);
    return { status: req.status, stage: req.stage };
  });
}

export async function withdrawApprovalAction(id: string, reason: string) {
  return runAction("org.requests", async (me) => {
    await cancelFlow(db, uuid.parse(id), me.id, reason);
    return {};
  });
}
