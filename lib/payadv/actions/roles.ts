"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { writeAudit } from "@/db/payadv/config-writer";
import { copyOrgRole, deleteOrgRole, saveOrgRole } from "@/db/payadv/roles-writer";
import { UserFacingError } from "@/db/quote-writer";
import { failureMessage, type ActionResult } from "@/lib/payadv/admin/result";
import { allowPa, type PaContext } from "@/lib/payadv/context";

/** Every action here needs "org.users" in the person's own organisation; the organisation is always `ctx.org`, never taken from the browser. */
async function run<T>(fn: (ctx: PaContext) => Promise<T>): Promise<ActionResult<T>> {
  const g = await allowPa("org.users");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx);
    // A role change applies on each person's next click, so every page is refreshed.
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    if (!(e instanceof UserFacingError) && !(e instanceof z.ZodError)) console.error("payadv roles", e);
    return { ok: false, message: failureMessage(e) };
  }
}

const actor = (ctx: PaContext) => ({ name: ctx.user.name, userId: ctx.user.id });
const id = z.string().uuid("This role could not be found. Please refresh the page.");
const roleSchema = z.object({
  name: z.string().max(100, "Keep the role's name under 40 characters."),
  description: z.string().max(400, "Keep the description under 200 characters."),
  permissions: z.array(z.string().max(60)).max(100),
  dashboardScope: z.string().max(20).nullable(),
});

export async function saveRoleAction(roleId: string | null, input: z.input<typeof roleSchema>) {
  return run(async (ctx) => {
    const v = roleSchema.parse(input);
    const r = await saveOrgRole(db, ctx.org.id, roleId == null ? null : id.parse(roleId), v);
    if (r.changes.length) await writeAudit(db, ctx.org.id, actor(ctx), r.created ? "ROLE_CREATED" : "ROLE_CHANGED", { role: v.name.trim(), changed: r.changes });
    return { id: r.id, created: r.created };
  });
}

export async function copyRoleAction(roleId: string) {
  return run(async (ctx) => {
    const r = await copyOrgRole(db, ctx.org.id, id.parse(roleId));
    await writeAudit(db, ctx.org.id, actor(ctx), "ROLE_CREATED", { role: r.name, copiedFrom: roleId });
    return r;
  });
}

export async function deleteRoleAction(roleId: string) {
  return run(async (ctx) => {
    const r = await deleteOrgRole(db, ctx.org.id, id.parse(roleId));
    await writeAudit(db, ctx.org.id, actor(ctx), "ROLE_DELETED", { role: r.name });
    return r;
  });
}
