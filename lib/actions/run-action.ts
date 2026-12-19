import "server-only";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { UserFacingError } from "@/db/quote-writer";
import { allow } from "@/lib/auth/guard";
import type { ModuleKey } from "@/lib/modules";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { Permission } from "@/lib/auth/permissions";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; message: string };

/**
 * Runs a server action's work after the permission check: a refusal or a plain-words error comes back as { ok: false, message };
 * anything unexpected is logged and the person gets a friendly line. Not a "use server" file, so it can export a helper.
 */
export async function runAction<T>(perm: Permission | Permission[], fn: (me: CurrentUser) => Promise<T>, opts: { module?: ModuleKey } = {}): Promise<ActionResult<T>> {
  const g = await allow(perm, opts);
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.me);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error(e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

export const uuid = z.string().uuid();
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Please choose a date." });
