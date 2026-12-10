import { describe, expect, it } from "vitest";
import { restrictedEmailsSchema, staffSchema, structureSchema, vendorSchema, authoritySchema, nameKey } from "./validation";

describe("vendorSchema (the original vendor rules)", () => {
  it("requires a company name and turns blanks into null", () => {
    expect(vendorSchema.safeParse({ companyName: "   " }).success).toBe(false);
    const v = vendorSchema.parse({ companyName: "  Acme  Traders ", contactPerson: "", contactPhone: " ", address: "", email: "", gstin: "", udyamNumber: "" });
    expect(v).toMatchObject({ companyName: "Acme  Traders", contactPerson: null, contactPhone: null, address: null, email: null, gstin: null, udyamNumber: null, isMsme: false, isActive: true });
  });

  it("upper-cases a valid GSTIN and rejects a malformed one", () => {
    expect(vendorSchema.parse({ companyName: "A", gstin: "27aaapl1234c1zv" }).gstin).toBe("27AAAPL1234C1ZV");
    const bad = vendorSchema.safeParse({ companyName: "A", gstin: "NOTAGSTIN" });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0].message).toBe("Enter a valid 15-character GSTIN");
  });

  it("accepts a 10-digit phone, optionally +91-prefixed, and nothing else", () => {
    expect(vendorSchema.safeParse({ companyName: "A", contactPhone: "9822012345" }).success).toBe(true);
    expect(vendorSchema.safeParse({ companyName: "A", contactPhone: "+919822012345" }).success).toBe(true);
    const bad = vendorSchema.safeParse({ companyName: "A", contactPhone: "12345" });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0].message).toBe("Enter a 10-digit phone, optionally +91-prefixed");
  });

  it("checks the email", () => {
    expect(vendorSchema.safeParse({ companyName: "A", email: "accounts@example.org" }).success).toBe(true);
    expect(vendorSchema.safeParse({ companyName: "A", email: "nope" }).success).toBe(false);
  });
});

describe("staffSchema", () => {
  it("lower-cases the email, keeps up to two authorities and turns blanks into null", () => {
    const a = "11111111-1111-4111-8111-111111111111";
    const b = "22222222-2222-4222-8222-222222222222";
    const v = staffSchema.parse({ fullName: " Asha  K ", email: "Asha@Example.ORG", departmentId: "", firstAuthorityId: a, secondAuthorityId: b });
    expect(v).toMatchObject({ email: "asha@example.org", departmentId: null, branchId: null, firstAuthorityId: a, secondAuthorityId: b, isActive: true });
  });

  it("refuses the same authority twice (the original rule)", () => {
    const a = "11111111-1111-4111-8111-111111111111";
    const r = staffSchema.safeParse({ fullName: "X", firstAuthorityId: a, secondAuthorityId: a });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toBe("Second authority must be different from the first");
  });

  it("needs a name", () => {
    const r = staffSchema.safeParse({ fullName: " " });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toBe("Name is required");
  });
});

describe("authoritySchema and structureSchema", () => {
  it("authority: name required, executive flag defaults to false", () => {
    expect(authoritySchema.safeParse({ name: "" }).success).toBe(false);
    expect(authoritySchema.parse({ name: "Director" })).toMatchObject({ isExecutive: false, isActive: true, email: null, employeeId: null });
  });
  it("structure: code is upper-cased, blank is null", () => {
    expect(structureSchema.parse({ name: "Accounts", code: " acc " }).code).toBe("ACC");
    expect(structureSchema.parse({ name: "Accounts", code: "" }).code).toBeNull();
  });
});

describe("restrictedEmailsSchema (the original PATCH rule)", () => {
  it("lower-cases and removes duplicates", () => {
    expect(restrictedEmailsSchema.parse([" A@x.org ", "a@X.org", "b@x.org"])).toEqual(["a@x.org", "b@x.org"]);
  });
  it("rejects a bad email and more than 20", () => {
    expect(restrictedEmailsSchema.safeParse(["nope"]).success).toBe(false);
    expect(restrictedEmailsSchema.safeParse(Array.from({ length: 21 }, (_, i) => `p${i}@x.org`)).success).toBe(false);
  });
});

describe("nameKey", () => {
  it("ignores case and spacing", () => expect(nameKey("  Asha   KULKARNI ")).toBe("asha kulkarni"));
});
