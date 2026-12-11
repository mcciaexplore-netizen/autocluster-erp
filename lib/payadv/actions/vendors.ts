"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { setBankAccountRestrictions, saveVendor, setVendorActive } from "@/db/payadv/vendor-writer";
import { UserFacingError } from "@/db/quote-writer";
import { allowPa, type PaContext } from "@/lib/payadv/context";
import type { MasterResult } from "@/lib/payadv/masters/result";
import type { VendorInput } from "@/lib/payadv/masters/validation";
import { syncSharedListsAfter } from "@/lib/shared-lists/after-change";

/** Every action here needs "vendors.manage" in the person's own organisation. */
async function run<T>(fn: (ctx: PaContext) => Promise<T>): Promise<MasterResult<T>> {
  const g = await allowPa("vendors.manage");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx);
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error("payadv vendors", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

const uuid = z.uuid("Please choose from the list.");

/** Add (id = null) or change a vendor. */
export async function saveVendorAction(id: string | null, input: VendorInput) {
  return run(async (ctx) => {
    const row = await saveVendor(db, ctx.org.id, id ? uuid.parse(id) : null, input);
    // ERPOne: vendors and the ERP's suppliers are one list.
    syncSharedListsAfter();
    return { id: row.id };
  });
}

/** Activate / Deactivate. A vendor is never deleted: requests keep pointing at it. */
export async function setVendorActiveAction(id: string, isActive: boolean) {
  return run(async (ctx) => {
    const row = await setVendorActive(db, ctx.org.id, uuid.parse(id), isActive === true);
    syncSharedListsAfter();
    return { id: row.id, isActive: row.isActive };
  });
}

/** Restrict a saved bank account to the given submitter emails, or (an empty list) make it visible to everyone again. */
export async function restrictBankAccountAction(accountId: string, emails: string[]) {
  return run(async (ctx) => {
    const row = await setBankAccountRestrictions(db, ctx.org.id, uuid.parse(accountId), Array.isArray(emails) ? emails : []);
    return { id: row.id, restrictedToEmails: row.restrictedToEmails ?? [] };
  });
}
