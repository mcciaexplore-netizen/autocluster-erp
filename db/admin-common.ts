/** Admin's settings (Module 10, part 1). Kept free of Next.js imports so scripts, jobs and tests can use it. */
import { eq, inArray } from "drizzle-orm";
import { DEFAULT_FY_START_MONTH, fyMonthName, isFyStartMonth } from "../lib/admin/financial-year";
import { reportActivity } from "../lib/auth/actor";
import { cleanReason, withReason } from "../lib/reason";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmCertificates, crmNdas, files, invoiceSettings } from "./schema";
import { admHistory, admSettings, type AdmSettings } from "./schema-admin";

export const ADMIN_AREA = "Admin";
export type AdmEntity = "space" | "tenant" | "agreement" | "expense" | "expense_head" | "vendor_bill" | "bill_service" | "request" | "request_list";

export const uuidLike = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export async function nameOf(db: DB | Tx, userId: string | null): Promise<string> {
  if (!userId) return "System";
  const [u] = await db.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId));
  return u?.n ?? "Someone";
}

/** One thing that happened: kept in Admin's History (the panels read it) and in the Activity log. `userId` null means the system (a job). */
export async function admLog(
  tx: DB | Tx,
  entity: { kind: AdmEntity; id: string },
  action: string,
  detail: string,
  userId: string | null,
  reason?: string | null,
  /** `fileId`: a file kept with the entry (the old bill). `detailMax`: a longer limit than 1,000 letters, for an entry that quotes a narration. */
  keep: { fileId?: string | null; detailMax?: number } = {},
) {
  await tx.insert(admHistory).values({ entityKind: entity.kind, entityId: entity.id, action, detail: detail.slice(0, keep.detailMax ?? 1000), reason: reason ?? null, byUserId: userId, byName: await nameOf(tx, userId), fileId: keep.fileId ?? null });
  await reportActivity(tx, { area: ADMIN_AREA, action, summary: reason ? withReason(detail, reason) : detail, entityType: `adm_${entity.kind}`, entityId: entity.id });
}

/** The reason, cleaned (at least 5 letters), or a plain message. */
export function needReason(reason: string | null | undefined): string {
  const r = cleanReason(reason ?? "");
  if (!r.ok) throw new UserFacingError(r.message);
  return r.reason;
}

/** Wraps a plain Error from a text check (cleanText) as something the person is told. */
export function told<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    throw new UserFacingError(e instanceof Error ? e.message : "Please check the details.");
  }
}

/**
 * A file Admin keeps (an agreement) must be one uploaded with the CRM drag-and-drop box, and never a company's NDA or certificate file: those have
 * their own, narrower rule for who may open them (lib/file-access.ts, Issue #28), and Admin must not be a way round it.
 */
export async function checkAdmFiles(db: DB | Tx, ids: (string | null | undefined)[], notFound = "That file could not be found. Please upload it again."): Promise<void> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return;
  const rows = await db.select({ id: files.id, kind: files.kind }).from(files).where(inArray(files.id, unique));
  if (rows.length !== unique.length || rows.some((f) => f.kind !== "CRM")) throw new UserFacingError(notFound);
  const [cert] = await db.select({ id: crmCertificates.id }).from(crmCertificates).where(inArray(crmCertificates.fileId, unique)).limit(1);
  const [nda] = await db.select({ id: crmNdas.id }).from(crmNdas).where(inArray(crmNdas.fileId, unique)).limit(1);
  if (cert || nda) throw new UserFacingError("A company's NDA or certificate file cannot be used here. Please upload the file again.");
}

/**
 * The month the financial year starts in, which every year total and year filter in Admin follows. It is Invoicing's own setting (invoice_settings.fy_start_month,
 * also the month of the year code in invoice numbers), so Admin keeps no second copy; April when nothing has been saved yet.
 */
export async function getFyStartMonth(db: DB | Tx): Promise<number> {
  const [r] = await db.select({ m: invoiceSettings.fyStartMonth }).from(invoiceSettings).where(eq(invoiceSettings.id, 1));
  return r?.m ?? DEFAULT_FY_START_MONTH;
}

/**
 * Saves the month the financial year starts in (Admin and Accounts may). It changes only what Admin's totals show, never what is stored; it is the same month
 * Invoicing uses for the year code of its numbers, so it is changed there too. Saving the month that is already set does nothing.
 */
export async function saveFyStartMonth(db: DB, month: unknown): Promise<{ changed: boolean }> {
  if (!isFyStartMonth(month)) throw new UserFacingError("Please choose the month the financial year starts in, from the list.");
  return db.transaction(async (tx) => {
    await tx.insert(invoiceSettings).values({ id: 1 }).onConflictDoNothing();
    const cur = await getFyStartMonth(tx);
    if (cur === month) return { changed: false };
    await tx.update(invoiceSettings).set({ fyStartMonth: month, updatedAt: new Date() }).where(eq(invoiceSettings.id, 1));
    await reportActivity(tx, {
      area: ADMIN_AREA,
      action: "financial year start changed",
      summary: `The financial year now starts in ${fyMonthName(month)} (was ${fyMonthName(cur)}). It is the same setting Invoicing uses for the year code of its numbers.`,
      entityType: "invoice_settings",
      entityId: "1",
    });
    return { changed: true };
  });
}

/** The settings row, made on first use (a database made from the schema alone has none). */
export async function getAdmSettings(db: DB | Tx): Promise<AdmSettings> {
  const [row] = await db.select().from(admSettings).where(eq(admSettings.id, 1));
  if (row) return row;
  await db.insert(admSettings).values({ id: 1 }).onConflictDoNothing();
  const [made] = await db.select().from(admSettings).where(eq(admSettings.id, 1));
  return made;
}

const wholeDays = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 365;

/** The yearly rise in rent as typed or sent: null = not set, a number from 0 to 100 with at most two decimals. */
export function cleanEscalation(v: number | null): string | null {
  if (v == null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100 || Math.round(v * 100) / 100 !== v) throw new UserFacingError("The yearly rise in rent is a percentage from 0 to 100, with at most two decimals, for example 5 or 7.5. Leave it empty if it is not decided.");
  return v.toFixed(2);
}

/** `annualEscalationPct`: left out = unchanged, null = cleared (not decided yet). */
export async function saveAdmSettings(db: DB, input: { expiryReminderFirstDays: number; expiryReminderSecondDays: number; annualEscalationPct?: number | null }): Promise<void> {
  const first = input.expiryReminderFirstDays;
  const second = input.expiryReminderSecondDays;
  if (!wholeDays(first) || !wholeDays(second)) throw new UserFacingError("Please enter whole days, from 1 to 365, for both reminders.");
  if (second >= first) throw new UserFacingError("The second reminder must be closer to the end of the agreement than the first: use fewer days for it.");
  const escalation = input.annualEscalationPct === undefined ? undefined : cleanEscalation(input.annualEscalationPct);
  await db.transaction(async (tx) => {
    const cur = await getAdmSettings(tx);
    const daysSame = cur.expiryReminderFirstDays === first && cur.expiryReminderSecondDays === second;
    const nextEscalation = escalation === undefined ? cur.annualEscalationPct : escalation;
    const escalationSame = (cur.annualEscalationPct ?? null) === (nextEscalation ?? null);
    if (daysSame && escalationSame) return;
    await tx.update(admSettings).set({ expiryReminderFirstDays: first, expiryReminderSecondDays: second, annualEscalationPct: nextEscalation, updatedAt: new Date() }).where(eq(admSettings.id, 1));
    if (!daysSame)
      await reportActivity(tx, {
        area: ADMIN_AREA,
        action: "changed",
        summary: `Agreement-expiry reminders now go out ${first} and ${second} days before the end (were ${cur.expiryReminderFirstDays} and ${cur.expiryReminderSecondDays}).`,
        entityType: "adm_settings",
        entityId: "1",
      });
    if (!escalationSame)
      await reportActivity(tx, {
        area: ADMIN_AREA,
        action: "changed",
        summary: `The yearly rise in rent is now ${nextEscalation == null ? "not set" : `${Number(nextEscalation)}%`} (was ${cur.annualEscalationPct == null ? "not set" : `${Number(cur.annualEscalationPct)}%`}).`,
        entityType: "adm_settings",
        entityId: "1",
      });
  });
}
