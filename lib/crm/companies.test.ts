import { describe, expect, it } from "vitest";
import {
  certificateChecks,
  certificateStatus,
  contactProblems,
  DEFAULT_CUSTOMER_TAGS,
  DEFAULT_CUSTOMER_TYPES,
  DEFAULT_PAYMENT_TERMS,
  isOtherName,
  mainPhoneAndEmail,
  NEED_EMAIL,
  NEED_MOBILE,
  neededCertificates,
  NEW_SOURCES,
  tidyPhone,
} from "./companies";

const ok = { name: "Asha Mehta", phones: [{ number: "98220 12345", kind: "MOBILE" as const }], emails: [{ email: "asha@company.example" }] };

describe("a contact person", () => {
  it("needs a mobile number AND an email address", () => {
    expect(contactProblems(ok)).toEqual([]);
    expect(contactProblems({ ...ok, phones: [] })).toContain(NEED_MOBILE);
    expect(contactProblems({ ...ok, emails: [] })).toContain(NEED_EMAIL);
    // A landline alone is not a mobile.
    expect(contactProblems({ ...ok, phones: [{ number: "020 2712 3456", kind: "OFFICE" }] })).toContain(NEED_MOBILE);
  });

  it("can have several phone numbers and emails, up to the limit", () => {
    const phones = [{ number: "9822012345", kind: "MOBILE" as const }, { number: "02027123456", kind: "OFFICE" as const }, { number: "9822012346", kind: "OTHER" as const }];
    const emails = [{ email: "a@company.example" }, { email: "accounts@company.example", label: "accounts" }];
    expect(contactProblems({ ...ok, phones, emails })).toEqual([]);
    const seven = Array.from({ length: 7 }, (_, i) => ({ number: `98220123${40 + i}`, kind: "MOBILE" as const }));
    expect(contactProblems({ ...ok, phones: seven }).join(" ")).toMatch(/6 phone numbers/);
  });

  it("checks the shape of each number and email, and says it in plain words", () => {
    expect(contactProblems({ ...ok, phones: [{ number: "12345", kind: "MOBILE" }] }).join(" ")).toMatch(/10 digits/);
    expect(contactProblems({ ...ok, emails: [{ email: "not-an-email" }] }).join(" ")).toMatch(/doesn't look right/);
    expect(contactProblems({ ...ok, name: "  " })).toContain("Please enter the contact person's name.");
  });

  it("refuses the same number or email twice", () => {
    expect(contactProblems({ ...ok, phones: [{ number: "9822012345", kind: "MOBILE" }, { number: "98220 12345", kind: "MOBILE" }] }).join(" ")).toMatch(/twice/);
    expect(contactProblems({ ...ok, emails: [{ email: "a@x.example" }, { email: "A@X.example" }] }).join(" ")).toMatch(/twice/);
  });

  it("tidies a mobile to 10 digits and keeps the first mobile and email as the main ones", () => {
    expect(tidyPhone({ number: "+91 98220-12345", kind: "MOBILE" }).number).toBe("9822012345");
    expect(tidyPhone({ number: "020-2712 3456", kind: "OFFICE" }).number).toBe("02027123456");
    expect(mainPhoneAndEmail([{ number: "02027123456", kind: "OFFICE" }, { number: "9822012345", kind: "MOBILE" }], [{ email: "A@X.example" }])).toEqual({ phone: "9822012345", email: "a@x.example" });
  });
});

describe("MSME and MCCIA certificates", () => {
  const today = "2026-12-19";

  it("are valid, expiring (inside the alert days), or expired", () => {
    expect(certificateStatus({ kind: "MSME", expiresOn: "2027-12-19" }, today, 30).state).toBe("valid");
    expect(certificateStatus({ kind: "MSME", expiresOn: "2027-01-18" }, today, 30)).toMatchObject({ state: "expiring", daysLeft: 30 });
    expect(certificateStatus({ kind: "MSME", expiresOn: "2026-12-19" }, today, 30)).toMatchObject({ state: "expiring", daysLeft: 0 });
    expect(certificateStatus({ kind: "MSME", expiresOn: "2026-12-18" }, today, 30)).toMatchObject({ state: "expired", daysLeft: -1 });
    expect(certificateStatus({ kind: "MCCIA", expiresOn: null }, today, 30).state).toBe("no_date");
  });

  it("the alert days are a setting: the same certificate is fine for 10 days and a warning for 60", () => {
    const c = { kind: "MSME", expiresOn: "2027-01-28" }; // 40 days away
    expect(certificateStatus(c, today, 10).state).toBe("valid");
    expect(certificateStatus(c, today, 60).state).toBe("expiring");
  });

  it("are needed by the customer types that carry a discount", () => {
    expect(neededCertificates(["MSME"])).toEqual(["MSME"]);
    expect(neededCertificates(["MCCIA member", "OEM"])).toEqual(["MCCIA"]);
    expect(neededCertificates(["MSME", "MCCIA member"]).sort()).toEqual(["MCCIA", "MSME"]);
    expect(neededCertificates(["OEM"])).toEqual([]);
  });

  it("are checked for a company: none on file, expired (blocks a discount), expiring or fine", () => {
    expect(certificateChecks(["MSME"], [], today, 30)[0]).toMatchObject({ kind: "MSME", state: "missing", blocksDiscount: true });
    expect(certificateChecks(["MSME"], [{ kind: "MSME", expiresOn: "2026-11-01" }], today, 30)[0]).toMatchObject({ state: "expired", blocksDiscount: true });
    expect(certificateChecks(["MSME"], [{ kind: "MSME", expiresOn: "2027-01-05" }], today, 30)[0]).toMatchObject({ state: "expiring", blocksDiscount: false });
    expect(certificateChecks(["MSME"], [{ kind: "MSME", expiresOn: "2027-09-01" }], today, 30)[0]).toMatchObject({ state: "valid", blocksDiscount: false });
    expect(certificateChecks(["OEM"], [], today, 30)).toEqual([]);
  });

  it("the certificate that runs out last is the one that counts", () => {
    const r = certificateChecks(["MSME"], [{ kind: "MSME", expiresOn: "2025-01-01" }, { kind: "MSME", expiresOn: "2027-09-01" }], today, 30);
    expect(r[0].state).toBe("valid");
  });
});

describe("the lists ACDRI named", () => {
  it("customer types, tags, payment terms and the two new sources", () => {
    expect(DEFAULT_CUSTOMER_TYPES).toEqual(["MSME", "MCCIA member", "OEM", "Tier 1", "Tier 2", "Other"]);
    for (const t of ["New Customer", "Repeat Customer", "OEM", "Tier 1", "Tier 2", "Tier 3", "MNC", "PSU", "Government Company"]) expect(DEFAULT_CUSTOMER_TAGS).toContain(t);
    expect(DEFAULT_PAYMENT_TERMS).toEqual(["100% advance before testing", "30 days from the invoice date"]);
    expect(NEW_SOURCES).toEqual(["Startup", "ACDRI Incubatee"]);
  });

  it("knows the source 'Other' however it is typed", () => {
    expect(isOtherName("Other")).toBe(true);
    expect(isOtherName("  other ")).toBe(true);
    expect(isOtherName("Others")).toBe(false);
    expect(isOtherName(null)).toBe(false);
  });
});
