import { eq } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { files, settings } from "./schema";

export const ALERT_DAYS_MIN = 1;
export const ALERT_DAYS_MAX = 365;

/** Days before an MSME or MCCIA certificate runs out that staff are warned (Settings > CRM set-up). */
export async function setCertificateAlertDays(db: DB | Tx, days: number) {
  if (!Number.isInteger(days) || days < ALERT_DAYS_MIN || days > ALERT_DAYS_MAX) throw new UserFacingError(`Please enter a number of days from ${ALERT_DAYS_MIN} to ${ALERT_DAYS_MAX}.`);
  await db.update(settings).set({ certificateAlertDays: days }).where(eq(settings.id, 1));
}

/** ACDRI's own NDA, shared with customers who ask for one. `fileId` null removes it. Must be an uploaded CRM file. */
export async function setNdaTemplate(db: DB | Tx, fileId: string | null) {
  if (fileId) {
    const [f] = await db.select({ id: files.id, kind: files.kind }).from(files).where(eq(files.id, fileId));
    if (!f || f.kind !== "CRM") throw new UserFacingError("The file could not be found. Please upload it again.");
  }
  await db.update(settings).set({ ndaTemplateFileId: fileId }).where(eq(settings.id, 1));
}
