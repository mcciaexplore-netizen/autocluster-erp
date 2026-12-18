import { describe, expect, it } from "vitest";
import { isBankAccountVisibleToEmail } from "./bank-accounts";

describe("isBankAccountVisibleToEmail", () => {
  it("is visible to everyone when restrictedToEmails is null (the default)", () => {
    expect(isBankAccountVisibleToEmail(null, "")).toBe(true);
    expect(isBankAccountVisibleToEmail(null, "anyone@example.com")).toBe(true);
  });

  it("is visible to everyone when restrictedToEmails is an empty array", () => {
    expect(isBankAccountVisibleToEmail([], "anyone@example.com")).toBe(true);
  });

  it("is visible to a submitter whose email is in the allowed list", () => {
    expect(isBankAccountVisibleToEmail(["ganesh@example.org"], "ganesh@example.org")).toBe(true);
  });

  it("matches case-insensitively on both sides", () => {
    expect(isBankAccountVisibleToEmail(["Ganesh@Example.org"], "ganesh@example.org")).toBe(true);
    expect(isBankAccountVisibleToEmail(["ganesh@example.org"], "GANESH@EXAMPLE.ORG")).toBe(true);
  });

  it("tolerates surrounding whitespace on the submitted email", () => {
    expect(isBankAccountVisibleToEmail(["ganesh@example.org"], "  ganesh@example.org  ")).toBe(true);
  });

  it("is hidden from a submitter not in the allowed list: no partial match, no hint", () => {
    expect(isBankAccountVisibleToEmail(["ganesh@example.org"], "someoneelse@example.org")).toBe(false);
    expect(isBankAccountVisibleToEmail(["ganesh@example.org"], "")).toBe(false);
    expect(isBankAccountVisibleToEmail(["ganesh@example.org"], "   ")).toBe(false);
    expect(isBankAccountVisibleToEmail(["ganesh@example.org"], "ganesh@example.org.evil.test")).toBe(false);
  });

  it("supports more than one allowed email on the same account", () => {
    const allowed = ["ganesh@example.org", "other@example.org"];
    expect(isBankAccountVisibleToEmail(allowed, "other@example.org")).toBe(true);
    expect(isBankAccountVisibleToEmail(allowed, "third@example.org")).toBe(false);
  });
});
