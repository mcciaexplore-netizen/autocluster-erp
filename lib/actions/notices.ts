"use server";

import { refresh } from "next/cache";
import { db } from "@/db";
import { markFollowUpsSeen } from "@/db/follow-up-notices";
import { markNoticesRead } from "@/db/notice-reader";
import { getCurrentUser } from "@/lib/auth/current-user";
import { CHANGE_PASSWORD_FIRST } from "@/lib/auth/guard";
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";

/** The bell: marks one notice, or (no id) all of the person's own, as read. Everyone who is signed in, and only their own (Issue #125). */
export async function markNoticesReadAction(id?: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const me = await getCurrentUser();
  if (me?.mustChangePassword) return { ok: false, message: CHANGE_PASSWORD_FIRST };
  if (!me || me.floor) return { ok: false, message: SIGNED_OUT_MESSAGE };
  if (id !== undefined && typeof id !== "string") return { ok: false, message: "That notice was not found." };
  await markNoticesRead(db, me.id, id);
  refresh();
  return { ok: true };
}

/** The "follow-ups for today" pop-up was closed: it does not come back today. Everyone who is signed in, and only their own. */
export async function followUpsSeenAction(): Promise<{ ok: true } | { ok: false; message: string }> {
  const me = await getCurrentUser();
  if (me?.mustChangePassword) return { ok: false, message: CHANGE_PASSWORD_FIRST };
  if (!me || me.floor) return { ok: false, message: SIGNED_OUT_MESSAGE };
  await markFollowUpsSeen(db, me.id);
  return { ok: true };
}
