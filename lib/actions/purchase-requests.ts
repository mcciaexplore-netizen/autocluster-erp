"use server";

/**
 * Purchase, Requests (Module 8): write a request for the departments the person works in, send it for approval (row 12). A scoped
 * permission only works for the person's own departments (Admin and the Purchase team are not limited).
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { askRequest, isUrgentRaiser, requestDept, requestInfo, saveRequest } from "@/db/purchase-request-writer";
import { UserFacingError } from "@/db/quote-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { deptRefusal, writeRefusal } from "@/lib/purchase/access";
import type { RequestInput } from "@/lib/purchase/requests";

const text = z.string().max(4000);
const line = z.object({ itemId: uuid.nullable().optional(), description: z.string().max(1000), quantity: z.string().max(30), unit: z.string().max(100) });
const requestInput = z.object({
  deptCode: z.string().max(20),
  title: z.string().max(1000),
  reason: text,
  urgency: z.string().max(20),
  requiredBy: z.string().max(20),
  estimated: z.string().max(40),
  link: z.string().max(200),
  lines: z.array(line).max(300),
  fileIds: z.array(uuid).max(50),
  vendorIds: z.array(uuid).max(50).optional(),
});
const why = z.string().max(2000);

/** Writes a new request (id empty) or changes a draft. The head of that department writes one (Pratik's answer 5); Admin writes the urgent ones (issue #66). */
export async function saveRequestAction(id: string | null, input: z.input<typeof requestInput>) {
  return runAction(
    "purchase.request",
    async (me) => {
      const rid = id ? uuid.parse(id) : null;
      const data = requestInput.parse(input) as Partial<RequestInput>;
      const adminRaiser = await isUrgentRaiser(db, me.id);
      const was = rid ? await requestInfo(db, rid) : undefined;
      if (rid && !was) throw new UserFacingError("This purchase request could not be found.");
      // A change is checked against what is stored (an Admin changes only an urgent request they wrote) and against what is being saved (still urgent).
      const own = was ? was.requestedBy === me.id : undefined;
      const refusal = writeRefusal(me, String(data.deptCode ?? ""), { adminRaiser, urgency: String(data.urgency ?? ""), own });
      if (refusal) throw new UserFacingError(refusal);
      if (was) {
        const old = writeRefusal(me, was.deptCode, { adminRaiser, urgency: was.urgency, own });
        if (old) throw new UserFacingError(old);
      }
      return saveRequest(db, rid, data, me.id);
    },
    { module: "purchase" },
  );
}

/** Sends a draft request for approval (row 12). */
export async function askRequestAction(id: string, reason: string) {
  return runAction(
    "purchase.request",
    async (me) => {
      const rid = uuid.parse(id);
      const dept = await requestDept(db, rid);
      if (!dept) throw new UserFacingError("This purchase request could not be found.");
      const refusal = deptRefusal(me, dept);
      if (refusal) throw new UserFacingError(refusal);
      return askRequest(db, rid, me.id, why.parse(reason));
    },
    { module: "purchase" },
  );
}
