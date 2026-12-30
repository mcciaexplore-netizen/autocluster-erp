/** Settings > Documents: the Quality Manager, the document types, the printed words, the reminder days and the NABL mark. Kept free of Next.js imports. */
import { eq } from "drizzle-orm";
import { DOC_LIMIT, isLatin, reminderDays } from "../lib/documents/rules";
import type { DB } from "./client";
import { docFile, docLog, docTypeList, getDocSettings, words } from "./documents-common";
import { UserFacingError } from "./quote-writer";
import { appUsers } from "./schema";
import { docSettings, docTypes } from "./schema-documents";

export interface DocSettingsInput {
  qualityManagerId: string | null;
  stampText: string;
  nablReminderDays: string;
  reviewLeadDays: number;
  notCoveredText: string;
  nablMarkFileId: string | null;
}

export async function saveDocSettings(db: DB, userId: string, input: DocSettingsInput) {
  const days = reminderDays(input.nablReminderDays);
  if (!days.ok) throw new UserFacingError(days.message);
  if (!Number.isInteger(input.reviewLeadDays) || input.reviewLeadDays < 0 || input.reviewLeadDays > 365) throw new UserFacingError("Please write the days before the review date as a whole number from 0 to 365.");
  const stampText = words(input.stampText, DOC_LIMIT.stamp, "the words printed on a copy").replace(/\s+/g, " ");
  if (!isLatin(stampText)) throw new UserFacingError("Please write the words printed on a copy in English letters.");
  const notCoveredText = words(input.notCoveredText, DOC_LIMIT.text, "the sentence for a test outside the scope").replace(/\s+/g, " ");
  await db.transaction(async (tx) => {
    await getDocSettings(tx);
    const [old] = await tx.select().from(docSettings).where(eq(docSettings.id, 1)).for("update");
    const nameOf = async (id: string | null) => (id ? ((await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, id)))[0]?.n ?? "someone") : "nobody (Admin)");
    if (input.qualityManagerId && input.qualityManagerId !== old.qualityManagerId) {
      const [u] = await tx.select({ off: appUsers.deactivatedAt, on: appUsers.canSignIn }).from(appUsers).where(eq(appUsers.id, input.qualityManagerId));
      if (!u || u.off || !u.on) throw new UserFacingError("The Quality Manager has to be a person who can sign in.");
    }
    if (input.nablMarkFileId && input.nablMarkFileId !== old.nablMarkFileId && !/^image\/(png|jpeg)$/.test((await docFile(tx, input.nablMarkFileId)).mime)) throw new UserFacingError("The NABL mark must be a PNG or JPG picture.");
    const next = { qualityManagerId: input.qualityManagerId, stampText, nablReminderDays: days.days.join(", "), reviewLeadDays: input.reviewLeadDays, notCoveredText, nablMarkFileId: input.nablMarkFileId };
    const changes: string[] = [];
    if (old.qualityManagerId !== next.qualityManagerId) changes.push(`the Quality Manager from ${await nameOf(old.qualityManagerId)} to ${await nameOf(next.qualityManagerId)}`);
    if (old.stampText !== stampText) changes.push(`the words on a copy to “${stampText}”`);
    if (old.nablReminderDays !== next.nablReminderDays) changes.push(`the NABL reminder days from ${old.nablReminderDays} to ${next.nablReminderDays}`);
    if (old.reviewLeadDays !== next.reviewLeadDays) changes.push(`the review reminder from ${old.reviewLeadDays} to ${next.reviewLeadDays} days before`);
    if (old.notCoveredText !== notCoveredText) changes.push(`the sentence for a test outside the scope to “${notCoveredText}”`);
    if (old.nablMarkFileId !== next.nablMarkFileId) changes.push(next.nablMarkFileId ? "the NABL mark" : "the NABL mark to none");
    if (!changes.length) return;
    await tx.update(docSettings).set({ ...next, updatedAt: new Date() }).where(eq(docSettings.id, 1));
    await docLog(tx, { kind: "settings", id: "1" }, "settings changed", `Changed ${changes.join("; ")}.`, userId);
  });
}

/** Adds a document type, renames it, or switches it on or off. A type that documents use is never removed. */
export async function saveDocType(db: DB, userId: string, input: { id: number | null; name: string; isActive: boolean }) {
  const name = words(input.name, 80, "the name of the type");
  await db.transaction(async (tx) => {
    const all = await docTypeList(tx);
    if (all.some((t) => t.id !== input.id && t.name.toLowerCase() === name.toLowerCase())) throw new UserFacingError(`${name} is already on the list.`);
    if (input.id === null) {
      await tx.insert(docTypes).values({ name, isActive: input.isActive, sortOrder: Math.max(0, ...all.map((t) => t.sortOrder)) + 1 });
      return docLog(tx, { kind: "settings", id: "1" }, "type added", `Added the document type ${name}.`, userId);
    }
    const old = all.find((t) => t.id === input.id);
    if (!old) throw new UserFacingError("This document type could not be found.");
    if (old.name === name && old.isActive === input.isActive) return;
    await tx.update(docTypes).set({ name, isActive: input.isActive }).where(eq(docTypes.id, input.id));
    await docLog(tx, { kind: "settings", id: "1" }, "type changed", `Changed the document type ${old.name}${old.name !== name ? ` to ${name}` : ""}${old.isActive !== input.isActive ? ` (${input.isActive ? "switched on" : "switched off"})` : ""}.`, userId);
  });
}
