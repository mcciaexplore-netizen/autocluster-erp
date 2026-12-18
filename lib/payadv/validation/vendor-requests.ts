/**
 * Vendor-request schemas: Finance's review of a "please add this vendor" request, the approval form,
 * and the MSME request email sent to a prospective vendor (zod 4). Plus the pure helpers of that email.
 */
import { z } from "zod";
import { addCalendarDays, formatDateOnly } from "../date-time";

const optionalTrimmed = z
  .string()
  .trim()
  .transform((value) => (value === "" ? undefined : value))
  .optional();

/** Finance resolves a vendor request by linking it to an existing vendor, or by creating the canonical vendor. */
export const vendorReviewActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("link"),
    vendorId: z.string().uuid("Select a valid vendor"),
  }),
  z.object({
    action: z.literal("create"),
    companyName: z.string().trim().min(1, "Canonical vendor name is required"),
    address: optionalTrimmed,
  }),
]);

export type VendorReviewAction = z.infer<typeof vendorReviewActionSchema>;

export const approveVendorRequestSchema = z.object({
  companyName: z.string().trim().min(1, "Vendor name is required"),
  address: z.string().trim().min(1, "Vendor address is required"),
  gstin: optionalTrimmed,
});

export type ApproveVendorRequestInput = z.infer<typeof approveVendorRequestSchema>;

export const vendorMsmeEmailSchema = z.object({
  vendorName: z.string().trim().min(1, "Vendor name is required"),
  vendorEmail: z.string().trim().email("Enter a valid vendor email"),
  submitterName: z.string().trim().min(1, "Your name is required"),
  submitterEmail: z.string().trim().email("Enter a valid email"),
});

export type VendorMsmeEmailInput = z.infer<typeof vendorMsmeEmailSchema>;

/**
 * 7 calendar days from "today" (IST), formatted DD/MM/YYYY: the deadline quoted in the MSME request
 * email's body. `today` is required (the caller owns the clock).
 */
export function computeMsmeRequestDeadline(today: string): string {
  return formatDateOnly(addCalendarDays(today, 7));
}

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/**
 * The organisation's extra MSME-email recipients (org setting msmeCc: one or several addresses separated
 * by commas, semicolons or spaces) as a clean list: invalid entries dropped, duplicates removed (ignoring
 * case). Empty setting = nobody.
 */
export function parseMsmeCc(value: string | null | undefined): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of value.split(/[,;\s]+/)) {
    const email = part.trim();
    if (!email || !EMAIL_RE.test(email)) continue;
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

/**
 * Everyone copied on the MSME request email: the submitter's own address plus the organisation's
 * configured extras, without duplicates.
 */
export function msmeRequestCcList(submitterEmail: string, orgMsmeCc: string | null | undefined): string[] {
  const extras = parseMsmeCc(orgMsmeCc);
  const all = [submitterEmail.trim(), ...extras].filter(Boolean);
  const seen = new Set<string>();
  return all.filter((email) => {
    const key = email.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
