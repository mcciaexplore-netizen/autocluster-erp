"use server";

import { logActivity } from "@/lib/activity";
import { doneByFor, logOnBehalf } from "@/lib/auth/done-by";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { discardCount, saveCountLine, startCount } from "@/db/count-writer";
import { UserFacingError } from "@/db/quote-writer";
import { holdsAnyAuthorityLevel } from "@/db/stock-adjust-access";
import { completeCount } from "@/db/stock-writer";
import { getCurrentUser } from "@/lib/auth/current-user";
import { allow } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";
import { runAgmOrMd } from "@/lib/inventory/adjust-gate";
import { COUNT_NEEDS_NARRATION, ONLY_AGM_OR_MD_COMPLETES_COUNT, STOCK_ADJUST_LEVELS } from "@/lib/inventory/adjust-rule";

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

const id = z.string().uuid();
const optId = z.string().uuid().nullish().or(z.literal("").transform(() => null));

async function run<T>(perm: Permission | Permission[], fn: () => Promise<T>, refresh = true): Promise<Result<T>> {
  const g = await allow(perm);
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn();
    if (refresh) revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: "Some details didn't come through. Please try again." };
    console.error("count", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

export async function startCountAction(input: { categoryId?: string | null; deptCode?: string | null; doneBy?: string | null }) {
  // Permission first, then the details.
  return run("inventory.count", async () => {
    const p = z.object({ categoryId: optId, deptCode: z.string().max(20).nullish(), doneBy: optId }).parse(input ?? {});
    const who = await doneByFor(p.doneBy);
    const r = await startCount(db, { ...p, doneBy: who.id });
    await logActivity({ area: "Inventory", action: "count", summary: `Started stock count ${r.countNo}`, entityType: "inv_count", entityId: r.id });
    await logOnBehalf(who, "Inventory", "started a stock count");
    return r;
  });
}

/** Saves one counted quantity as the person types (no page refresh, so the screen stays quick). */
export async function saveCountLineAction(lineId: number, counted: string | null) {
  return run("inventory.count", () => saveCountLine(db, z.number().int().positive().parse(lineId), z.string().max(20).nullable().parse(counted)), false);
}

/**
 * Completing a count posts its differences as a stock adjustment, so a count that CHANGES quantities is completed only by the AGM (level 12)
 * or the MD (level 13), with a note that says why (written into the stock record and History), the same rule as "Adjust stock". A count with
 * no differences changes nothing, so whoever may run counts (inventory.count) still completes it. The AGM and MD roles hold no stock rights,
 * so they are recognised by their level; the check on whether anything changes is made inside the same transaction that posts it.
 */
export async function completeCountAction(countId: string, doneBy: string | null, narration = "") {
  const raw = await getCurrentUser();
  const agmOrMd = !!raw && !raw.mustChangePassword && (await holdsAnyAuthorityLevel(db, raw.id, STOCK_ADJUST_LEVELS));
  const complete = async () => {
    const why = z.string().max(500).parse(narration ?? "").trim();
    const who = await doneByFor(doneBy ? id.parse(doneBy) : null);
    const r = await completeCount(db, id.parse(countId), {
      doneBy: who.id,
      note: why || undefined,
      beforeChanging: () => {
        if (!agmOrMd) throw new UserFacingError(ONLY_AGM_OR_MD_COMPLETES_COUNT);
        if (why.length < 3) throw new UserFacingError(COUNT_NEEDS_NARRATION);
      },
    });
    await logOnBehalf(who, "Inventory", "completed a stock count", { type: "inv_count", id: countId });
    return r;
  };
  return agmOrMd ? runAgmOrMd(ONLY_AGM_OR_MD_COMPLETES_COUNT, complete) : run("inventory.count", complete);
}

export async function discardCountAction(countId: string) {
  return run("inventory.count", async () => {
    const r = await discardCount(db, id.parse(countId));
    await logActivity({ area: "Inventory", action: "count", summary: "Discarded a stock count", entityType: "inv_count", entityId: countId });
    return r;
  });
}
