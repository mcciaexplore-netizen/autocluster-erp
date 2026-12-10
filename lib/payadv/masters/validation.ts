/**
 * Master data of a Payment Desk organisation: what a vendor, a staff member, a Recommending
 * Authority and a department / branch / designation may contain. Pure (no database), shared by the
 * server actions, the writers and the Excel import. Ported from the original app's
 * lib/validation/vendor.ts (same rules, same wording).
 */
import { z } from "zod";

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const PHONE_RE = /^(\+91)?[6-9]\d{9}$/;

/** Empty text becomes null, so "left blank" and "not given" are the same thing. */
const optionalText = (max: number, what: string) =>
  z
    .string()
    .trim()
    .max(max, `${what} is too long (keep it under ${max} characters)`)
    .nullish()
    .transform((v) => v || null);

const optionalEmail = (lower: boolean) =>
  optionalText(200, "The email")
    .transform((v) => (v && lower ? v.toLowerCase() : v))
    .pipe(z.email("Enter a valid email").nullable());

const optionalId = z
  .string()
  .trim()
  .nullish()
  .transform((v) => v || null)
  .pipe(z.uuid("Please choose from the list.").nullable());

export const vendorSchema = z.object({
  companyName: z.string().trim().min(1, "Company name is required").max(200, "The company name is too long (keep it under 200 characters)"),
  contactPerson: optionalText(120, "The contact person"),
  contactPhone: optionalText(30, "The phone number").pipe(z.string().regex(PHONE_RE, "Enter a 10-digit phone, optionally +91-prefixed").nullable()),
  address: optionalText(500, "The address"),
  email: optionalEmail(false),
  gstin: optionalText(30, "The GSTIN")
    .transform((v) => v?.toUpperCase() ?? null)
    .pipe(z.string().regex(GSTIN_RE, "Enter a valid 15-character GSTIN").nullable()),
  udyamNumber: optionalText(60, "The Udyam number"),
  isMsme: z.boolean().default(false),
  isActive: z.boolean().default(true),
});
export type VendorInput = z.input<typeof vendorSchema>;
export type VendorValues = z.output<typeof vendorSchema>;

export const authoritySchema = z.object({
  name: z.string().trim().min(1, "Authority name is required").max(150, "The name is too long (keep it under 150 characters)"),
  email: optionalEmail(true),
  /** The roster entry this authority is (optional). */
  employeeId: optionalId,
  /** Executive authority (the original "DG"): sees the executive dashboard, cannot reject finally. */
  isExecutive: z.boolean().default(false),
  isActive: z.boolean().default(true),
});
export type AuthorityInput = z.input<typeof authoritySchema>;
export type AuthorityValues = z.output<typeof authoritySchema>;

export const staffSchema = z
  .object({
    fullName: z.string().trim().min(1, "Name is required").max(150, "The name is too long (keep it under 150 characters)"),
    email: optionalEmail(true),
    departmentId: optionalId,
    branchId: optionalId,
    designationId: optionalId,
    reportingManagerId: optionalId,
    isActive: z.boolean().default(true),
    firstAuthorityId: optionalId,
    secondAuthorityId: optionalId,
  })
  .superRefine((data, ctx) => {
    if (data.firstAuthorityId && data.secondAuthorityId && data.firstAuthorityId === data.secondAuthorityId) {
      ctx.addIssue({ code: "custom", path: ["secondAuthorityId"], message: "Second authority must be different from the first" });
    }
  });
export type StaffInput = z.input<typeof staffSchema>;
export type StaffValues = z.output<typeof staffSchema>;

export const STRUCTURE_KINDS = ["department", "branch", "designation"] as const;
export type StructureKind = (typeof STRUCTURE_KINDS)[number];
export const isStructureKind = (v: unknown): v is StructureKind => typeof v === "string" && (STRUCTURE_KINDS as readonly string[]).includes(v);

/** How each kind is called in messages. */
export const STRUCTURE_WORDS: Record<StructureKind, { one: string; many: string; title: string }> = {
  department: { one: "department", many: "departments", title: "Departments" },
  branch: { one: "branch", many: "branches", title: "Branches" },
  designation: { one: "designation", many: "designations", title: "Designations" },
};

export const structureSchema = z.object({
  name: z.string().trim().min(1, "Please enter a name").max(120, "The name is too long (keep it under 120 characters)"),
  /** Departments and branches only. */
  code: optionalText(20, "The code").transform((v) => v?.toUpperCase() ?? null),
  /** Departments only: the department head, chosen from the staff roster. */
  headEmployeeId: optionalId,
  isActive: z.boolean().default(true),
});
export type StructureInput = z.input<typeof structureSchema>;
export type StructureValues = z.output<typeof structureSchema>;

/** The emails an account may be restricted to: valid, lower-case, no duplicates, at most 20 (same rule as the original). */
export const restrictedEmailsSchema = z
  .array(z.string().trim().pipe(z.email("Enter a valid email")))
  .max(20, "At most 20 emails can be listed for one account")
  .transform((list) => Array.from(new Set(list.map((e) => e.toLowerCase()))));

/** Whitespace and case do not make two names different people. */
export const nameKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
