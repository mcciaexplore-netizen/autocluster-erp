import { describe, expect, it } from "vitest";
import { IDENTITY_ATTEMPT_LIMIT, IDENTITY_ATTEMPT_WINDOW_MS, emailsMatch, identityCookieName, identityCookieValue, identitySecret, isIdentityConfirmed } from "./authority-identity";

describe("emailsMatch (port of authority-identity.test)", () => {
  it("matches identical emails, ignoring case and surrounding whitespace", () => {
    expect(emailsMatch("a@b.com", "a@b.com")).toBe(true);
    expect(emailsMatch("Sunil@Example.org", "sunil@example.org")).toBe(true);
    expect(emailsMatch("  sunil@example.org ", "sunil@example.org")).toBe(true);
  });

  it("rejects a different email", () => {
    expect(emailsMatch("guess@evil.com", "real@example.org")).toBe(false);
  });
});

describe("identityCookieName", () => {
  it("embeds the token so each token gets an independent cookie", () => {
    expect(identityCookieName("abc123")).toBe("pd_authority_identity_abc123");
  });
});

describe("limits", () => {
  it("allows five wrong tries in a fifteen minute window", () => {
    expect(IDENTITY_ATTEMPT_LIMIT).toBe(5);
    expect(IDENTITY_ATTEMPT_WINDOW_MS).toBe(15 * 60 * 1000);
  });
});

describe("the signed identity cookie (the original's plain '1' was only a screen in the browser)", () => {
  const secret = "s".repeat(40);

  it("needs a secret of at least 32 characters", () => {
    expect(identitySecret({ AUTH_SECRET: secret })).toBe(secret);
    expect(identitySecret({ AUTH_SECRET: "short" })).toBeNull();
    expect(identitySecret({})).toBeNull();
  });

  it("is a keyed hash of the token: the right value for the right token only", () => {
    const value = identityCookieValue("token-a", secret);
    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(isIdentityConfirmed("token-a", value, secret)).toBe(true);
    expect(isIdentityConfirmed("token-b", value, secret)).toBe(false);
    expect(isIdentityConfirmed("token-a", identityCookieValue("token-a", "t".repeat(40)), secret)).toBe(false);
  });

  it("refuses the original's plain '1', an empty or missing value, and a missing secret", () => {
    expect(isIdentityConfirmed("token-a", "1", secret)).toBe(false);
    expect(isIdentityConfirmed("token-a", "", secret)).toBe(false);
    expect(isIdentityConfirmed("token-a", undefined, secret)).toBe(false);
    expect(isIdentityConfirmed("token-a", identityCookieValue("token-a", secret), null)).toBe(false);
  });
});
