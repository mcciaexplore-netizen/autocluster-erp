"use server";

/** Settings > Modules: switch whole modules on or off (off = hidden, nothing deleted). Admins only (Settings permission). */
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import { isModuleKey, MODULES, offFor, type ModuleKey } from "@/lib/modules";

export async function saveModulesAction(on: string[]): Promise<{ ok: true } | { ok: false; message: string }> {
  const g = await allow("settings.edit");
  if (!g.ok) return { ok: false, message: g.message };
  if (!Array.isArray(on) || on.some((k) => typeof k !== "string" || !isModuleKey(k))) return { ok: false, message: "Please choose from the list of modules." };
  const off = offFor(on as ModuleKey[]);
  try {
    const [before] = await db.select({ off: settings.disabledModules }).from(settings).where(eq(settings.id, 1));
    await db.update(settings).set({ disabledModules: off }).where(eq(settings.id, 1));
    const was = new Set(before?.off ?? []);
    const name = (k: string) => MODULES.find((m) => m.key === k)?.label ?? k;
    const turnedOff = off.filter((k) => !was.has(k)).map(name);
    const turnedOn = [...was].filter((k) => !off.includes(k as ModuleKey)).map(name);
    const parts = [turnedOn.length ? `switched on ${turnedOn.join(", ")}` : "", turnedOff.length ? `switched off ${turnedOff.join(", ")}` : ""].filter(Boolean);
    if (parts.length) await logActivity({ area: "Settings", action: "changed", entityType: "modules", entityId: "1", summary: `Modules: ${parts.join("; ")}` });
  } catch (e) {
    console.error("modules", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
