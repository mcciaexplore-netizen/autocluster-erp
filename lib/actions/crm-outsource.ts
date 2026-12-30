"use server";

/**
 * Every vendor asked has said no: the enquiry is marked Lost (Not feasible). Whoever signs off the feasibility result in the enquiry's
 * department may do it (lib/crm/outsource-access.ts). Whether a vendor is needed at all is decided on the feasibility form, not here.
 */
import { db } from "@/db";
import { loseWithoutVendor } from "@/db/crm-outsource-writer";
import { leadParty } from "@/db/lab-links";
import { UserFacingError } from "@/db/quote-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { denyMessage } from "@/lib/auth/guard";
import { mayDecideFeasibility } from "@/lib/crm/outsource-access";

export async function loseWithoutVendorAction(leadId: string) {
  return runAction(
    ["lab.review", "lab.authorise"],
    async (me) => {
      const id = uuid.parse(leadId);
      const party = await leadParty(db, id);
      if (!party) throw new UserFacingError("This enquiry could not be found. It may have been removed.");
      if (!mayDecideFeasibility(me, party.deptCodes)) throw new UserFacingError(denyMessage("lab.review", party.deptCodes[0]));
      return loseWithoutVendor(db, id);
    },
    { module: "crm" },
  );
}
