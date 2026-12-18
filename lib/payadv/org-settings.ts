/**
 * Per-organisation settings (pa_organizations.settings). Pure. Every value has a default equal to
 * what the original Payment Advice application hard-coded, so a new organisation behaves like the
 * original until it changes something in its back office.
 */
import { z } from "zod";

export const orgSettingsSchema = z.object({
  /** How long the emailed "recommend this request" link works (days). */
  authorityLinkDays: z.number().int().min(1).max(365).default(90),
  /** How long the "correct and resubmit" link works after a send-back (days). */
  editLinkDays: z.number().int().min(1).max(90).default(14),
  /** A request is flagged as stale after this many days in one stage. */
  staleAfterDays: z.number().int().min(1).max(90).default(7),
  /** Largest number of requests one bulk Finance action may change. */
  bulkLimit: z.number().int().min(1).max(200).default(50),
  /** Maximum expense rows on a Cash Voucher / Reimbursement. */
  maxCashVoucherRows: z.number().int().min(1).max(50).default(10),
  maxReimbursementRows: z.number().int().min(1).max(50).default(20),
  /** Largest single upload and the refund combined limit (MB). */
  maxFileMb: z.number().int().min(1).max(50).default(10),
  refundTotalMb: z.number().int().min(1).max(100).default(25),
  /** Sender name shown on emails (falls back to the organisation name). */
  emailFromName: z.string().trim().max(80).default(""),
  /** Extra address copied on the MSME request email to a new vendor (empty = nobody). */
  msmeCc: z.string().trim().max(200).default(""),
});

export type OrgSettings = z.infer<typeof orgSettingsSchema>;

/** Reads the stored JSON, filling anything missing or invalid with the default. */
export function readOrgSettings(raw: unknown): OrgSettings {
  const parsed = orgSettingsSchema.safeParse(raw ?? {});
  if (parsed.success) return parsed.data;
  // One bad value must not break the module: take the valid keys, default the rest.
  const base = orgSettingsSchema.parse({});
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...base };
  for (const key of Object.keys(base)) {
    const one = orgSettingsSchema.shape[key as keyof OrgSettings].safeParse(obj[key]);
    if (one.success) out[key] = one.data;
  }
  return out as OrgSettings;
}

export const DEFAULT_TDS_RATES = ["0", "1", "2", "5", "10", "31.2"] as const;
