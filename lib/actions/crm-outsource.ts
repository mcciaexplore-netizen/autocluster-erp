"use server";

/**
 * Move an enquiry to Outsource when it is not feasible in-house, and take it back. Whoever signs off the feasibility result in the enquiry's
 * department may do it (lib/crm/outsource-access.ts); the Purchase desk is told on the bell. Needs CRM to be on (a switched-off Lab has
 * already taken the Lab rights away).
 */
import { db } from "@/db";
import { moveBackInHouse, moveToOutsource } from "@/db/crm-outsource-writer";
import { leadParty } from "@/db/lab-links";
import { UserFacingError } from "@/db/quote-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { denyMessage } from "@/lib/auth/guard";
import { mayMoveToOutsource } from "@/lib/crm/outsource-access";
import type { CurrentUser } from "@/lib/auth/current-user";

async function guard(me: CurrentUser, leadId: string) {
  const party = await leadParty(db, leadId);
  if (!party) throw new UserFacingError("This enquiry could not be found. It may have been removed.");
  if (!mayMoveToOutsource(me, party.deptCodes)) throw new UserFacingError(denyMessage("lab.review", party.deptCodes[0]));
}

/** The reason is one value of the feasibility reason list, or "Other" with words. */
export async function moveToOutsourceAction(leadId: string, reason: string, note: string) {
  return runAction(
    ["lab.review", "lab.authorise"],
    async (me) => {
      const id = uuid.parse(leadId);
      await guard(me, id);
      return moveToOutsource(db, id, me.id, { reason: String(reason ?? ""), note: String(note ?? "") });
    },
    { module: "crm" },
  );
}

export async function moveBackInHouseAction(leadId: string, reason: string) {
  return runAction(
    ["lab.review", "lab.authorise"],
    async (me) => {
      const id = uuid.parse(leadId);
      await guard(me, id);
      return moveBackInHouse(db, id, me.id, String(reason ?? ""));
    },
    { module: "crm" },
  );
}
