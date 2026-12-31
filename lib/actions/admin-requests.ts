"use server";

/**
 * Admin's maintenance requests (Module 10, part 1, stage A6). Raising and cancelling one's own request need the right to raise (admin.request, or admin.manage in
 * the Admin department); updating any request (In progress, Done, Cancelled) needs admin.manage in the Admin department; the two lists need admin.settings.
 * Every action also needs the module switched on. Nothing here deletes anything.
 */
import { z } from "zod";
import { db } from "@/db";
import { UserFacingError } from "@/db/quote-writer";
import { cancelOwnRequest, raiseRequest, saveRequestListEntry, updateRequest } from "@/db/admin-request-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { canAdmin } from "@/lib/admin/access";
import { runAdmin } from "@/lib/admin/run";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";

const text = (max: number) => z.string().max(max);

/** The right to raise: admin.request, or admin.manage in the Admin department. */
async function raising<T>(fn: (me: CurrentUser) => Promise<T>) {
  return runAction(
    ["admin.request", "admin.manage"],
    async (me) => {
      if (!canAdmin(me, "admin.manage") && !can(me, "admin.request")) throw new UserFacingError("Only a head of department or the Admin department can raise a maintenance request.");
      return fn(me);
    },
    { module: "admin" },
  );
}

export async function raiseAdminRequestAction(data: unknown) {
  return raising(async (me) => raiseRequest(db, me.id, z.object({ categoryId: uuid, placeId: uuid.nullable(), whereText: text(500), title: text(500), description: text(20000), fileId: uuid.nullable() }).parse(data)));
}

export async function updateAdminRequestAction(id: string, data: unknown, reason: string) {
  return runAdmin(async (me) => updateRequest(db, me.id, uuid.parse(id), z.object({ status: text(20), actionTaken: text(20000), doneOn: text(10) }).parse(data), text(5000).parse(reason)));
}

export async function cancelOwnAdminRequestAction(id: string, reason: string) {
  return raising(async (me) => cancelOwnRequest(db, me.id, uuid.parse(id), text(5000).parse(reason)));
}

export async function saveAdminRequestListEntryAction(kind: string, data: unknown) {
  return runAction(
    "admin.settings",
    async (me) => saveRequestListEntry(db, me.id, z.enum(["CATEGORY", "PLACE"]).parse(kind), z.object({ id: uuid.optional(), name: text(1000), isActive: z.boolean() }).parse(data)),
    { module: "admin" },
  );
}
