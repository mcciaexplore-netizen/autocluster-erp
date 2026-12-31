/**
 * The checks on ACDRI's quotation sheet before it is saved (Module 4). Kept out of the server-action file so a plain test can use the
 * same schema, and so a wrong input comes back as a sentence a person can act on (Issue #104): "Line 1: Hours can be at most 100,000."
 */
import { z } from "zod";
import { parsePlain, type PlainNames } from "@/lib/plain-zod";
import { day, uuid } from "@/lib/zod-basics";

const num = z.number().finite();
export const sheetSchema = z.object({
  leadId: uuid.nullable(),
  companyId: uuid,
  contactId: uuid.nullable(),
  deptCode: z.string().min(1, { message: "Please choose the department." }).max(10),
  subject: z.string().max(300),
  quoteDate: day,
  validUntil: day,
  sacCode: z.string().max(40),
  leadTimeDays: z.number().int().min(0).max(1000).nullable(),
  kindAttention: z.string().max(200),
  contactDetails: z.string().max(300),
  contactEmail: z.string().max(200),
  refEmailSubject: z.string().max(300),
  refEmailDate: day.nullable(),
  lines: z
    .array(
      z.object({
        testDetails: z.string().max(600),
        facility: z.string().max(200),
        ratePaise: num.int().min(0).max(1_000_000_000),
        hours: num.min(0).max(100_000),
        unitCode: z.string().max(30).nullable().optional(),
        samples: num.min(0).max(100_000).nullable().optional(),
        /** Outsourced work: the approved PCS the line is priced from. The vendor's price is read again on the server, never taken from the form. */
        pcsId: uuid.nullable().optional(),
        /** The HSN / SAC code typed on a line whose facility has none (Issue #164). */
        hsnSac: z.string().max(20).nullable().optional(),
      }),
    )
    .min(1, { message: "Please add at least one line." })
    .max(100),
  discountKinds: z.array(z.string().max(20)).max(10),
  specialDiscountPct: num.min(0).max(100).nullable(),
  /** The "Witness charges" tick box (Issue #112). Left out = not ticked. */
  witness: z.boolean().optional(),
  paymentTermId: uuid.nullable(),
  /** Payment terms written by hand ("Other"), when none on the list applies. */
  paymentTermsOther: z.string().max(300).optional(),
  terms: z.string().max(6000),
  termsOverridden: z.boolean(),
});

/** How each field reads in a sentence. A field that is not listed gets a short, general sentence. */
export const SHEET_NAMES: PlainNames = {
  rows: { lines: "Line" },
  fields: {
    lines: "the lines",
    deptCode: "the department",
    subject: "the subject",
    sacCode: "the SAC code",
    leadTimeDays: "the lead time (days)",
    kindAttention: "the name in \"Kind attention\"",
    contactDetails: "the contact details",
    contactEmail: "the contact email",
    refEmailSubject: "the subject of the customer's email",
    refEmailDate: "the date of the customer's email",
    quoteDate: "the quotation date",
    validUntil: "the \"valid until\" date",
    testDetails: "the test details",
    facility: "the facility",
    ratePaise: { name: "the rate", tooBig: "The rate can be at most ₹1,00,00,000.", tooSmall: "The rate cannot be negative." },
    hours: "hours",
    samples: "the number of samples",
    unitCode: "the unit",
    hsnSac: "the HSN/SAC code",
    specialDiscountPct: { name: "the special discount", tooBig: "A discount cannot be more than 100%.", tooSmall: "A discount cannot be less than 0%." },
    terms: "the terms",
  },
};

/** Checks the sheet; a wrong input throws an error whose message is a plain sentence (shown as it is by runAction). */
export const parseSheet = (input: unknown) => parsePlain(sheetSchema, input, SHEET_NAMES);
