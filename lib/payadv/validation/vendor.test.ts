import { describe, expect, it } from "vitest";
import { authorityFormSchema, staffMemberFormSchema, vendorFormSchema } from "./vendor";

describe("vendorFormSchema", () => {
  it("requires a company name and treats blank optional fields as absent", () => {
    expect(vendorFormSchema.safeParse({ companyName: "  " }).success).toBe(false);
    const result = vendorFormSchema.parse({ companyName: " Acme ", contactPerson: "", email: "", gstin: "", contactPhone: "" });
    expect(result).toMatchObject({ companyName: "Acme", contactPerson: undefined, email: undefined, gstin: undefined, contactPhone: undefined, isMsme: false, isActive: true });
  });

  it("checks GSTIN, phone and email formats; upper-cases the GSTIN", () => {
    expect(vendorFormSchema.safeParse({ companyName: "A", gstin: "bad" }).success).toBe(false);
    expect(vendorFormSchema.safeParse({ companyName: "A", contactPhone: "123" }).success).toBe(false);
    expect(vendorFormSchema.safeParse({ companyName: "A", email: "nope" }).success).toBe(false);
    const ok = vendorFormSchema.parse({ companyName: "A", gstin: "27aaacm1234a1z5", contactPhone: "9876543210", email: "a@b.co" });
    expect(ok.gstin).toBe("27AAACM1234A1Z5");
  });
});

describe("authorityFormSchema", () => {
  it("needs a name, optional valid email, and carries the executive flag", () => {
    expect(authorityFormSchema.safeParse({ authorityName: "" }).success).toBe(false);
    expect(authorityFormSchema.safeParse({ authorityName: "Head", email: "x" }).success).toBe(false);
    expect(authorityFormSchema.parse({ authorityName: " Head ", email: "" })).toMatchObject({ authorityName: "Head", email: undefined, isExecutive: false, isActive: true });
    expect(authorityFormSchema.parse({ authorityName: "DG", isExecutive: true }).isExecutive).toBe(true);
  });
});

describe("staffMemberFormSchema", () => {
  const a = "11111111-1111-4111-8111-111111111111";
  const b = "22222222-2222-4222-8222-222222222222";

  it("needs a name; the two authorities must differ", () => {
    expect(staffMemberFormSchema.safeParse({ fullName: "" }).success).toBe(false);
    const same = staffMemberFormSchema.safeParse({ fullName: "Priya", firstAuthorityId: a, secondAuthorityId: a });
    expect(same.success).toBe(false);
    if (!same.success) expect(same.error.issues[0]).toMatchObject({ path: ["secondAuthorityId"], message: "Second authority must be different from the first" });
    expect(staffMemberFormSchema.safeParse({ fullName: "Priya", firstAuthorityId: a, secondAuthorityId: b }).success).toBe(true);
  });

  it("takes the roster columns the organisation keeps, all optional", () => {
    expect(staffMemberFormSchema.safeParse({ fullName: "Priya", departmentId: a, branchId: b, designationId: a, reportingManagerId: b }).success).toBe(true);
    expect(staffMemberFormSchema.safeParse({ fullName: "Priya", departmentId: "not-a-uuid" }).success).toBe(false);
  });
});
