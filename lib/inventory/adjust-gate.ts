import "server-only";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { UserFacingError } from "@/db/quote-writer";
import { holdsAnyAuthorityLevel } from "@/db/stock-adjust-access";
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/current-user";
import { CHANGE_PASSWORD_FIRST, moduleOffMessage } from "@/lib/auth/guard";
import { moduleOn } from "@/lib/module-switches";
import { STOCK_ADJUST_LEVELS } from "./adjust-rule";

export type AgmOrMd = { ok: true; me: CurrentUser } | { ok: false; message: string };

/**
 * For the server actions that change stock after the fact (adjust, complete a count, reverse a record): only the AGM (level 12) or the MD
 * (level 13), checked by level and not by a right (the AGM and MD roles hold no stock rights, and nothing is taken away from the roles that do).
 * Same refusals as every other action first (temporary password, signed out), then the person's level, then the module switch.
 * `refusal` is the plain sentence for anyone else.
 */
export async function agmOrMdOnly(refusal: string): Promise<AgmOrMd> {
  const raw = await getCurrentUser();
  if (raw?.mustChangePassword) return { ok: false, message: CHANGE_PASSWORD_FIRST };
  const me = raw;
  if (!me) return { ok: false, message: SIGNED_OUT_MESSAGE };
  if (!(await holdsAnyAuthorityLevel(db, me.id, STOCK_ADJUST_LEVELS))) return { ok: false, message: refusal };
  if (!(await moduleOn("inventory"))) return { ok: false, message: moduleOffMessage("inventory") };
  return { ok: true, me };
}

/** The gate above, then `fn` with the same plain-words error handling as the other stock actions. */
export async function runAgmOrMd<T>(refusal: string, fn: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  const g = await agmOrMdOnly(refusal);
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn();
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: "Some details didn't come through. Please check the lines and try again." };
    console.error("stock", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}
