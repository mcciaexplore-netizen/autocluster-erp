"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { DeactivationWarning, saveAuthority, saveEmployee, setAuthorityActive, setEmployeeActive } from "@/db/payadv/staff-writer";
import { UserFacingError } from "@/db/quote-writer";
import { allowPa, type PaContext } from "@/lib/payadv/context";
import type { MasterResult } from "@/lib/payadv/masters/result";
import type { AuthorityInput, StaffInput } from "@/lib/payadv/masters/validation";
import { guardStaffActive, guardStaffSave } from "@/lib/shared-lists/pa-guards";

/** Every action here needs "staff.manage" in the person's own organisation. */
async function run<T>(fn: (ctx: PaContext) => Promise<T>): Promise<MasterResult<T>> {
  const g = await allowPa("staff.manage");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx);
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    // The original's 409: open requests depend on this person. The screen asks "Deactivate anyway?" and calls again with force.
    if (e instanceof DeactivationWarning) return { ok: false, message: e.message, inProgressCount: e.inProgressCount };
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error("payadv staff", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

const uuid = z.uuid("Please choose from the list.");

/** Add (id = null) or change a staff member: department, branch, designation, reporting manager and up to two Recommending Authorities in order. */
export async function saveStaffAction(id: string | null, input: StaffInput, force = false) {
  return run(async (ctx) => {
    const key = id ? uuid.parse(id) : null;
    const row = await saveEmployee(db, ctx.org.id, key, await guardStaffSave(db, ctx.org.id, key, input), { force: force === true });
    return { id: row.id };
  });
}

/** The quick Activate / Deactivate on the list. Deactivating someone open requests depend on needs `force` (after the person confirmed). */
export async function setStaffActiveAction(id: string, isActive: boolean, force = false) {
  return run(async (ctx) => {
    await guardStaffActive(db, ctx.org.id, uuid.parse(id));
    const row = await setEmployeeActive(db, ctx.org.id, uuid.parse(id), isActive === true, { force: force === true });
    return { id: row.id, isActive: row.isActive };
  });
}

export async function saveAuthorityAction(id: string | null, input: AuthorityInput, force = false) {
  return run(async (ctx) => {
    const row = await saveAuthority(db, ctx.org.id, id ? uuid.parse(id) : null, input, { force: force === true });
    return { id: row.id };
  });
}

export async function setAuthorityActiveAction(id: string, isActive: boolean, force = false) {
  return run(async (ctx) => {
    const row = await setAuthorityActive(db, ctx.org.id, uuid.parse(id), isActive === true, { force: force === true });
    return { id: row.id, isActive: row.isActive };
  });
}
