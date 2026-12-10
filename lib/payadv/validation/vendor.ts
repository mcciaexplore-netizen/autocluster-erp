/**
 * Masters forms: vendor, Recommending Authority and staff member (zod 4, shared by browser and server).
 * Same rules as the original; the staff form also carries the roster columns an organisation keeps
 * (department, branch, designation, reporting manager), all optional.
 */
import { z } from "zod";
import { GSTIN_RE, PHONE_RE, optionalTrimmed } from "./common";

export const vendorFormSchema = z.object({
  companyName: z.string().trim().min(1, "Company name is required"),
  contactPerson: optionalTrimmed(),
  contactPhone: optionalTrimmed().pipe(z.string().regex(PHONE_RE, "Enter a 10-digit phone, optionally +91-prefixed").optional()),
  address: optionalTrimmed(),
  email: optionalTrimmed().pipe(z.string().email("Enter a valid email").optional()),
  gstin: optionalTrimmed().pipe(z.string().toUpperCase().regex(GSTIN_RE, "Enter a valid 15-character GSTIN").optional()),
  udyamNumber: optionalTrimmed(),
  isMsme: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export type VendorFormInput = z.input<typeof vendorFormSchema>;
export type VendorFormValues = z.infer<typeof vendorFormSchema>;

export const authorityFormSchema = z.object({
  authorityName: z.string().trim().min(1, "Authority name is required"),
  email: optionalTrimmed().pipe(z.string().email("Enter a valid email").optional()),
  /** Executive authority (the original "DG"): sees the executive dashboard, cannot reject finally. */
  isExecutive: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export type AuthorityFormInput = z.input<typeof authorityFormSchema>;
export type AuthorityFormValues = z.infer<typeof authorityFormSchema>;

export const staffMemberFormSchema = z
  .object({
    fullName: z.string().trim().min(1, "Name is required"),
    email: optionalTrimmed().pipe(z.string().email("Enter a valid email").optional()),
    isActive: z.boolean().default(true),
    firstAuthorityId: z.string().uuid().optional(),
    secondAuthorityId: z.string().uuid().optional(),
    departmentId: z.string().uuid().optional(),
    branchId: z.string().uuid().optional(),
    designationId: z.string().uuid().optional(),
    reportingManagerId: z.string().uuid().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.firstAuthorityId && data.secondAuthorityId && data.firstAuthorityId === data.secondAuthorityId) {
      ctx.addIssue({ code: "custom", path: ["secondAuthorityId"], message: "Second authority must be different from the first" });
    }
  });

export type StaffMemberFormInput = z.input<typeof staffMemberFormSchema>;
export type StaffMemberFormValues = z.infer<typeof staffMemberFormSchema>;
