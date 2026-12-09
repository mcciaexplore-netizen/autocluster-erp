"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { writeAudit } from "@/db/payadv/config-writer";
import { createOrgMember, resetOrgMemberPassword, setOrgMemberActive, updateOrgMember } from "@/db/payadv/members-writer";
import { UserFacingError } from "@/db/quote-writer";
import { temporaryPassword } from "@/lib/auth/password-rules";
import { auth } from "@/lib/auth/server";
import { failureMessage, type ActionResult } from "@/lib/payadv/admin/result";
import { allowPa, type PaContext } from "@/lib/payadv/context";

const tempPassword = () => temporaryPassword((n) => randomInt(n));

/** Every action here needs "org.users" in the person's own organisation; the organisation is always `ctx.org`, never taken from the browser. */
async function run<T>(fn: (ctx: PaContext) => Promise<T>): Promise<ActionResult<T>> {
  const g = await allowPa("org.users");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx);
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    if (!(e instanceof UserFacingError) && !(e instanceof z.ZodError)) console.error("payadv members", e);
    return { ok: false, message: failureMessage(e) };
  }
}

const actor = (ctx: PaContext) => ({ name: ctx.user.name, userId: ctx.user.id });
const id = z.string().uuid("This person could not be found. Please refresh the page.");
const text = (max: number) => z.string().max(max, "One of the entries is too long.");
const links = {
  roleIds: z.array(id).max(50),
  employeeId: id.nullable().optional(),
  authorityId: id.nullable().optional(),
  scopes: z.record(id, text(200)).optional(),
};
const addSchema = z.object({ name: text(200), email: text(200), mobile: text(30).nullable().optional(), ...links });
const editSchema = z.object({ name: text(200).optional(), email: text(200).optional(), mobile: text(30).nullable().optional(), ...links });

/** Adds a person with a new sign-in. The temporary password is returned once and never stored or logged. */
export async function addMemberAction(input: z.input<typeof addSchema>) {
  return run(async (ctx) => {
    const v = addSchema.parse(input);
    const r = await createOrgMember(db, auth, ctx.org.id, v, tempPassword);
    await writeAudit(db, ctx.org.id, actor(ctx), "MEMBER_ADDED", { member: r.name, email: v.email.trim().toLowerCase() });
    return { memberId: r.memberId, name: r.name, tempPassword: r.tempPassword };
  });
}

/** Roles and links (and, for a sign-in that belongs to this organisation alone, name, mobile and email). */
export async function saveMemberAction(memberId: string, input: z.input<typeof editSchema>) {
  return run(async (ctx) => {
    const r = await updateOrgMember(db, ctx.org.id, id.parse(memberId), editSchema.parse(input));
    if (r.changes.length) await writeAudit(db, ctx.org.id, actor(ctx), "MEMBER_CHANGED", { member: r.name, changed: r.changes });
    return { name: r.name, changes: r.changes };
  });
}

/** Switches the person's membership of this organisation on or off. Their ERP sign-in is not touched. */
export async function setMemberActiveAction(memberId: string, active: boolean) {
  return run(async (ctx) => {
    const r = await setOrgMemberActive(db, ctx.org.id, id.parse(memberId), z.boolean().parse(active), ctx.member.id);
    await writeAudit(db, ctx.org.id, actor(ctx), active ? "MEMBER_SWITCHED_ON" : "MEMBER_SWITCHED_OFF", { member: r.name });
    return { name: r.name };
  });
}

/** A new temporary password (returned once) for a person whose sign-in belongs to this organisation alone. */
export async function resetMemberPasswordAction(memberId: string) {
  return run(async (ctx) => {
    const r = await resetOrgMemberPassword(db, auth, ctx.org.id, id.parse(memberId), tempPassword, ctx.member.id);
    await writeAudit(db, ctx.org.id, actor(ctx), "MEMBER_PASSWORD_RESET", { member: r.name });
    return { name: r.name, tempPassword: r.tempPassword };
  });
}
