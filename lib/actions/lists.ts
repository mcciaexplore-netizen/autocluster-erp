"use server";

/** Settings > Lists: the ERP's departments, branches and designations, shared by every module. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { LIST_WORDS, moveListItem, saveListItem, type ListKind } from "@/db/list-writer";
import { UserFacingError } from "@/db/quote-writer";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import { syncSharedListsAfter } from "@/lib/shared-lists/after-change";

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  const g = await allow("settings.edit");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn();
    revalidatePath("/", "layout");
    // Payment Desk and HR Studio follow the lists.
    syncSharedListsAfter();
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error("lists", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

const kindSchema = z.enum(["department", "branch", "designation"]);
const keySchema = z.string().max(40);
const itemSchema = z.object({ name: z.string().max(200), code: z.string().max(20).nullable().optional(), isActive: z.boolean().optional(), isLab: z.boolean().optional() });

export async function saveListItemAction(kind: ListKind, key: string | null, input: z.input<typeof itemSchema>) {
  return run(async () => {
    const k = kindSchema.parse(kind);
    const v = itemSchema.parse(input);
    const saved = await saveListItem(db, k, key ? keySchema.parse(key) : null, v);
    const what = LIST_WORDS[k].one;
    await logActivity({ area: "Settings", action: key ? "changed" : "created", entityType: what, entityId: saved, summary: `${key ? "Changed" : "Added"} ${what} ${v.name.trim()}${v.isActive === false ? " (switched off)" : ""}${v.isLab === true ? " (lab department)" : v.isLab === false && key ? " (office department)" : ""}` });
    return { key: saved };
  });
}

export async function moveListItemAction(kind: ListKind, key: string, direction: "up" | "down") {
  return run(async () => {
    await moveListItem(db, kindSchema.parse(kind), keySchema.parse(key), direction === "up" ? "up" : "down");
    return { key };
  });
}
