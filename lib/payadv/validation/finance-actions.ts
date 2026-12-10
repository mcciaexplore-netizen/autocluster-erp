/**
 * Small schemas for what Finance, the Recommending Authority and the approval levels send when they act
 * on a request (zod 4). Retired steps of the original (Sanction, the fixed Verifier name list) are not
 * ported: who verified is always the signed-in person.
 */
import { z } from "zod";
import { optionalTrimmed, requiredTrimmed } from "./common";

export const statusSchema = z.enum(["SUBMITTED", "SENT_BACK", "REJECTED", "APPROVED"]);
export type Status = z.infer<typeof statusSchema>;

export const rejectSubmissionSchema = z.object({
  remarks: z.string().trim().min(1, "Remarks are required"),
});

export const billPassedForSchema = (amount: number) =>
  z
    .number()
    .positive("Bill passed for Rs. must be greater than 0")
    .max(amount, "Bill passed for Rs. cannot exceed the billed amount");

/**
 * "Record a Payment": NEFT only (multi-part payments). The upper-bound cap (remaining = bill passed for
 * minus total paid) depends on the database and is enforced by the action itself, not here.
 */
export const paymentEntrySchema = z.object({
  amount: z.number().positive("Payment amount must be greater than 0").multipleOf(0.01, "Payment amount can have at most 2 decimal places"),
  remarks: optionalTrimmed(),
});

/**
 * The Arrears / TDS payable calculator's input. The allowed TDS rates are the organisation's list
 * (pa_options, TDS_RATE), passed in as numbers (see parseTdsRates in ../payment-calculator).
 */
export function buildPayableCalculatorSchema(allowedRates: readonly number[]) {
  return z.object({
    arrearsAmount: z
      .number()
      .nonnegative("Arrears amount cannot be negative")
      .multipleOf(0.01, "Arrears amount can have at most 2 decimal places")
      .nullable()
      .optional(),
    currentTdsPercent: z.number().refine((value) => allowedRates.includes(value), "Select one of the TDS percentages in the list"),
  });
}

export const gstSettlementSchema = z.object({ settled: z.literal(true) });

export const sendBackSchema = z.object({
  adminRemarks: requiredTrimmed("Remarks are required to send an entry back"),
});

export const authorityRejectSchema = z.object({
  remarks: requiredTrimmed("Remarks are required to send this back to the submitter"),
});

export const authorityIdentityConfirmSchema = z.object({
  email: z.string().trim().min(1, "Email is required").email("Enter a valid email address"),
});

export const approveSchema = z.object({
  approvedByName: requiredTrimmed("Approving officer's name is required"),
  billPassedFor: z.number().positive("Bill passed for Rs. is required"),
});
