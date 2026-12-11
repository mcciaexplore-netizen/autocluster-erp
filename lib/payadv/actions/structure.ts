"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { moveStructureItem, saveStructureItem, setStructureActive } from "@/db/payadv/structure-writer";
import { UserFacingError } from "@/db/quote-writer";
import { allowPa, type PaContext } from "@/lib/payadv/context";
import type { MasterResult } from "@/lib/payadv/masters/result";
import { STRUCTURE_KINDS, type StructureInput } from "@/lib/payadv/masters/validation";
import { guardStructureChange, guardStructureSave } from "@/lib/shared-lists/pa-guards";

/** Every action here needs "org.settings" in the person's own organisation. */
async function run<T>(fn: (ctx: PaContext) => Promise<T>): Promise<MasterResult<T>> {
  const g = await allowPa("org.settings");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx);
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error("payadv structure", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

const uuid = z.uuid("Please choose from the list.");
const kindSchema = z.enum(STRUCTURE_KINDS);

/** Add (id = null) or change one department / branch / designation: name, code, and (departments) the head chosen from the roster. */
export async function saveStructureAction(kind: string, id: string | null, input: StructureInput) {
  return run(async (ctx) => {
    const k = kindSchema.parse(kind);
    const key = id ? uuid.parse(id) : null;
    const row = await saveStructureItem(db, ctx.org.id, k, key, await guardStructureSave(db, ctx.org.id, k, key, input));
    return { id: row.id };
  });
}

export async function setStructureActiveAction(kind: string, id: string, isActive: boolean) {
  return run(async (ctx) => {
    await guardStructureChange(db, ctx.org.id, kindSchema.parse(kind), uuid.parse(id));
    const row = await setStructureActive(db, ctx.org.id, kindSchema.parse(kind), uuid.parse(id), isActive === true);
    return { id: row.id, isActive: row.isActive };
  });
}

/** Move one place up or down in the list. */
export async function moveStructureAction(kind: string, id: string, direction: "up" | "down") {
  return run(async (ctx) => {
    await guardStructureChange(db, ctx.org.id, kindSchema.parse(kind), uuid.parse(id));
    await moveStructureItem(db, ctx.org.id, kindSchema.parse(kind), uuid.parse(id), direction === "up" ? "up" : "down");
    return { id };
  });
}
