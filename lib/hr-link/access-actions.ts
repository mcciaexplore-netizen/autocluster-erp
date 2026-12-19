"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import { temporaryPassword } from "@/lib/auth/password-rules";
import { moduleOn } from "@/lib/module-switches";
import { auth } from "@/lib/auth/server";
import { openWorkspace } from "./context";
import { employeeOf, runErpAccess, type AccessRunResult } from "./erp-access";

/**
 * "Give ERP access" in HR Studio's "ERP modules" tab: makes an ERP person (and, for those with an email of their own, a sign-in) for every
 * Active HR Studio employee who has none, so they appear in Attendance, CRM and Planning. Needs "users.manage" (the ERP Admin): creating
 * sign-ins is the Admin's power, not HR's. See lib/hr-link/access-rules.ts for who gets what and erp-access.ts for the writing.
 */
export type GiveAccessResult = { ok: true; data: AccessRunResult } | { ok: false; message: string };

export async function giveErpAccessAction(): Promise<GiveAccessResult> {
  // Same as the /hr-hub page: nothing here while HR or Attendance is switched off (Settings > Modules).
  if (!(await moduleOn("hr")) || !(await moduleOn("attendance"))) return { ok: false, message: "HR or Attendance is switched off." };
  const g = await allow("users.manage");
  if (!g.ok) return { ok: false, message: g.message };
  const ws = await openWorkspace();
  if (!ws.ok) {
    return {
      ok: false,
      message: ws.reason === "no-workspace" ? "HR Studio has no workspace for this company yet: open HR Studio once first." : "HR Studio could not be reached just now. Nobody was created; please try again.",
    };
  }
  try {
    const employees = (await ws.store.list(ws.orgId, "employees")).map((e) => employeeOf(e as Record<string, unknown>));
    const data = await runErpAccess(
      {
        db,
        auth,
        makeTempPassword: () => temporaryPassword((n) => randomInt(n)),
        onCreated: (c) =>
          logActivity({ area: "Users", action: "created", entityType: "user", entityId: c.userId, summary: `Added ${c.name} from HR Studio (${c.kind === "signin" ? "can sign in, Staff role" : "name only"})` }),
      },
      employees,
    );
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    console.error("[hr-link] giving ERP access:", e instanceof Error ? e.message : "unknown error");
    return { ok: false, message: "We couldn't do that right now. Anyone already made is listed in Settings > Users; try again to finish the rest." };
  }
}
