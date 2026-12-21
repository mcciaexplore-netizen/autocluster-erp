/**
 * Purchase (Module 8), shared by the writers: the Activity log (the History pop-up), names, the one settings row, a reason that must be
 * given, and the check that a file a purchase form keeps is one of the drag-and-drop uploads and not a company's NDA or certificate.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { eq, inArray } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { cleanReason, withReason } from "@/lib/reason";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmCertificates, crmNdas, files } from "./schema";
import { purSettings, type PurSettings } from "./schema-purchase";

export const PUR_AREA = "Purchase";
export const VENDOR_ENTITY = "pur_vendor";
export const REQUEST_ENTITY = "pur_request";
export const PCS_ENTITY = "pur_pcs";
export const ORDER_ENTITY = "pur_order";
export const GRN_ENTITY = "pur_grn";
export const SETTING_ENTITY = "pur_setting";
export const CONTRACT_ENTITY = "pur_contract";
export const QUOTE_ENTITY = "pur_quote";

/** The flow subject kinds Purchase registers hooks for (db/flow-hooks.ts). */
export const VENDOR_SUBJECT = "purchase_vendor";
export const REQUEST_SUBJECT = "purchase_request";
export const PCS_SUBJECT = "purchase_pcs";
export const ORDER_SUBJECT = "purchase_order";
export const GRN_SUBJECT = "purchase_grn";
/** A fixed-rate contract with a vendor: approval row 17. */
export const CONTRACT_SUBJECT = "purchase_vendor_contract";
/** Reversing an accepted receipt is a stock adjustment: approval row 10. */
export const GRN_REVERSAL_SUBJECT = "purchase_grn_reversal";

/** One thing that happened: in the Activity log, where the History pop-up of that record finds it. */
export async function purLog(tx: DB | Tx, entity: { type: string; id: string }, action: string, summary: string, reason?: string | null) {
  await reportActivity(tx, { area: PUR_AREA, action, summary: reason ? withReason(summary, reason) : summary, entityType: entity.type, entityId: entity.id });
}

export async function nameOf(db: DB | Tx, userId: string | null): Promise<string> {
  if (!userId) return "System";
  const [u] = await db.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId));
  return u?.n ?? "Someone";
}

/** The reason as the rules everywhere want it (at least five letters), or a plain refusal. */
export function needReason(reason: string | null | undefined): string {
  const r = cleanReason(reason ?? "");
  if (!r.ok) throw new UserFacingError(r.message);
  return r.reason;
}

/** The settings row (made on first use, empty values mean "not chosen yet"). */
export async function getPurSettings(db: DB | Tx): Promise<PurSettings> {
  const [row] = await db.select().from(purSettings).where(eq(purSettings.id, 1));
  if (row) return row;
  await db.insert(purSettings).values({ id: 1 }).onConflictDoNothing();
  const [made] = await db.select().from(purSettings).where(eq(purSettings.id, 1));
  return made;
}

/**
 * A file a purchase form keeps (a request's quotation, a vendor agreement, an inspection report) must be one uploaded with the
 * drag-and-drop box (kind CRM) and never a company's NDA or certificate file, which have their own, narrower rule for who may open
 * them (lib/file-access.ts); a purchase form must not be a way round it. Returns what was found.
 */
export async function checkPurchaseFiles(db: DB | Tx, ids: string[], notFound: string): Promise<{ id: string; mime: string }[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const rows = await db.select({ id: files.id, kind: files.kind, mime: files.mime }).from(files).where(inArray(files.id, unique));
  if (rows.length !== unique.length || rows.some((f) => f.kind !== "CRM")) throw new UserFacingError(notFound);
  const [cert] = await db.select({ id: crmCertificates.id }).from(crmCertificates).where(inArray(crmCertificates.fileId, unique)).limit(1);
  const [nda] = await db.select({ id: crmNdas.id }).from(crmNdas).where(inArray(crmNdas.fileId, unique)).limit(1);
  if (cert || nda) throw new UserFacingError("A company's NDA or certificate file cannot be used here. Please upload the file again.");
  return rows.map((f) => ({ id: f.id, mime: f.mime }));
}

/** Runs a plain-message check (the pure helpers throw Error) and turns its message into one the person sees. */
export function plain<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    throw new UserFacingError(e instanceof Error ? e.message : "Please check the details.");
  }
}
