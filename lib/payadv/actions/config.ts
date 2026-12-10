"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { addOption, reorderOptions, saveDocumentRules, saveRequestTypes, setOptionActive, updateOption, writeAudit } from "@/db/payadv/config-writer";
import { UserFacingError } from "@/db/quote-writer";
import { failureMessage, type ActionResult } from "@/lib/payadv/admin/result";
import { allowPa, type PaContext } from "@/lib/payadv/context";

/** Request types, document rules and dropdown lists: every action needs "org.settings" in the person's own organisation. */
async function run<T>(fn: (ctx: PaContext) => Promise<T>): Promise<ActionResult<T>> {
  const g = await allowPa("org.settings");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx);
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    if (!(e instanceof UserFacingError) && !(e instanceof z.ZodError)) console.error("payadv config", e);
    return { ok: false, message: failureMessage(e) };
  }
}

const actor = (ctx: PaContext) => ({ name: ctx.user.name, userId: ctx.user.id });
const id = z.string().uuid("This could not be found. Please refresh the page.");
const text = (max: number) => z.string().max(max, "One of the entries is too long.");

const requestTypesSchema = z.array(z.object({ type: text(30), label: text(100), enabled: z.boolean(), serialPrefix: text(60) })).max(10);

/** On / off, name and number prefix of each request type. A new prefix only applies to numbers issued from now on. */
export async function saveRequestTypesAction(rows: z.input<typeof requestTypesSchema>) {
  return run(async (ctx) => {
    const r = await saveRequestTypes(db, ctx.org.id, requestTypesSchema.parse(rows));
    if (r.changes.length) await writeAudit(db, ctx.org.id, actor(ctx), "REQUEST_TYPES_CHANGED", { changed: r.changes });
    return { changes: r.changes };
  });
}

const rulesSchema = z.array(z.object({ id, label: text(200), minCount: z.number(), maxCount: z.number() })).max(100);

/** The documents each request type asks for: name, least and most. */
export async function saveDocumentRulesAction(rows: z.input<typeof rulesSchema>) {
  return run(async (ctx) => {
    const r = await saveDocumentRules(db, ctx.org.id, rulesSchema.parse(rows));
    if (r.changes.length) await writeAudit(db, ctx.org.id, actor(ctx), "DOCUMENT_RULES_CHANGED", { changed: r.changes });
    return { changes: r.changes };
  });
}

const listKey = z.string().regex(/^[A-Z0-9_]{1,40}$/, "This list could not be found. Please refresh the page.");

export async function addOptionAction(key: string, value: string) {
  return run(async (ctx) => {
    const k = listKey.parse(key);
    const r = await addOption(db, ctx.org.id, k, { label: text(200).parse(value), value: null });
    await writeAudit(db, ctx.org.id, actor(ctx), "LIST_CHOICE_ADDED", { list: k, choice: value.trim() });
    return r;
  });
}

export async function updateOptionAction(optionId: string, value: string) {
  return run(async (ctx) => {
    const r = await updateOption(db, ctx.org.id, id.parse(optionId), { label: text(200).parse(value) });
    await writeAudit(db, ctx.org.id, actor(ctx), "LIST_CHOICE_CHANGED", { list: r.listKey, from: r.before, to: r.after });
    return r;
  });
}

export async function setOptionActiveAction(optionId: string, active: boolean) {
  return run(async (ctx) => {
    const r = await setOptionActive(db, ctx.org.id, id.parse(optionId), z.boolean().parse(active));
    await writeAudit(db, ctx.org.id, actor(ctx), active ? "LIST_CHOICE_SWITCHED_ON" : "LIST_CHOICE_SWITCHED_OFF", { list: r.listKey, choice: r.label });
    return r;
  });
}

/** The whole list, in its new order. */
export async function reorderOptionsAction(key: string, orderedIds: string[]) {
  return run(async (ctx) => {
    const k = listKey.parse(key);
    await reorderOptions(db, ctx.org.id, k, z.array(id).max(500).parse(orderedIds));
    await writeAudit(db, ctx.org.id, actor(ctx), "LIST_REORDERED", { list: k });
    return { ok: true };
  });
}
