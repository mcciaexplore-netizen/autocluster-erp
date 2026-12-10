"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { saveOrgProfile, saveOrgSettings, writeAudit } from "@/db/payadv/config-writer";
import { UserFacingError } from "@/db/quote-writer";
import { failureMessage, type ActionResult } from "@/lib/payadv/admin/result";
import { allowPa, type PaContext } from "@/lib/payadv/context";

/** Every action here needs "org.settings" in the person's own organisation; the organisation is always `ctx.org`, never taken from the browser. */
async function run<T>(fn: (ctx: PaContext) => Promise<T>): Promise<ActionResult<T>> {
  const g = await allowPa("org.settings");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx);
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    if (!(e instanceof UserFacingError) && !(e instanceof z.ZodError)) console.error("payadv organisation", e);
    return { ok: false, message: failureMessage(e) };
  }
}

const text = (max: number) => z.string().max(max, "One of the entries is too long.");
const profileSchema = z.object({
  name: text(200),
  address: text(500),
  email: text(200).nullable(),
  phone: text(40).nullable(),
  gstin: text(20).nullable(),
  letterheadTitle: text(200).nullable(),
  formNumber: text(60).nullable(),
  logoUrl: text(600).nullable(),
});

/** The organisation's details (name, address, email, phone, GSTIN, letterhead title, form number, logo). Never the code. */
export async function saveOrgProfileAction(input: z.input<typeof profileSchema>) {
  return run(async (ctx) => {
    const v = profileSchema.parse(input);
    const r = await saveOrgProfile(db, ctx.org.id, v);
    if (r.changes.length) await writeAudit(db, ctx.org.id, { name: ctx.user.name, userId: ctx.user.id }, "ORG_DETAILS_CHANGED", { changed: r.changes });
    return { changes: r.changes };
  });
}

const settingsSchema = z.record(z.string().max(40), z.union([text(300), z.number()]));

/** The numeric settings (link lifetimes, stale days, limits, file sizes, email names). */
export async function saveOrgSettingsAction(input: z.input<typeof settingsSchema>) {
  return run(async (ctx) => {
    const v = settingsSchema.parse(input);
    const r = await saveOrgSettings(db, ctx.org.id, v);
    if (r.changes.length) await writeAudit(db, ctx.org.id, { name: ctx.user.name, userId: ctx.user.id }, "ORG_SETTINGS_CHANGED", { changed: r.changes });
    return { changes: r.changes };
  });
}
