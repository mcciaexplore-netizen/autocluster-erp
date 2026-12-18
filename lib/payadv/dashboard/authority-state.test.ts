import { describe, expect, it } from "vitest";
import { AUTHORITY_LINK_EXPIRED_MESSAGE, REVISION_CHANGED_MESSAGE, authorityActionError, type AuthorityActionState } from "./authority-state";

const now = new Date("2026-09-10T10:00:00Z");
const open: AuthorityActionState = { status: "SUBMITTED", authorityApprovedAt: null, authorityRejectedAt: null, authorityTokenExpiresAt: null };
const link = (r: Partial<AuthorityActionState> = {}) => authorityActionError({ ...open, ...r }, { now, via: "LINK" });
const login = (r: Partial<AuthorityActionState> = {}) => authorityActionError({ ...open, ...r }, { now, via: "LOGIN" });

describe("authorityActionError (port of authority-token.test)", () => {
  it("allows action when nothing has happened yet and the token has no expiry", () => {
    expect(link()).toBeNull();
    expect(login()).toBeNull();
  });

  it("blocks every old recommendation action after permanent rejection", () => {
    expect(link({ status: "REJECTED" })).toMatch(/permanently rejected/);
    expect(login({ status: "REJECTED" })).toMatch(/permanently rejected/);
  });

  it("blocks a second action once already recommended, and once already sent back", () => {
    expect(link({ authorityApprovedAt: now })).toMatch(/already been recommended/);
    expect(link({ authorityRejectedAt: now })).toMatch(/already been sent back/);
  });

  it("prefers the recommended message when both timestamps are somehow set", () => {
    expect(link({ authorityApprovedAt: now, authorityRejectedAt: now })).toMatch(/already been recommended/);
  });

  it("names the document the way the organisation does", () => {
    expect(authorityActionError({ ...open, authorityApprovedAt: now }, { now, via: "LINK", documentLabel: "Cash Payment Voucher" })).toBe("This Cash Payment Voucher has already been recommended.");
  });

  it("blocks an expired, not-yet-actioned LINK, but never a signed-in authority", () => {
    const expired = new Date(now.getTime() - 1000);
    expect(link({ authorityTokenExpiresAt: expired })).toBe(AUTHORITY_LINK_EXPIRED_MESSAGE);
    expect(login({ authorityTokenExpiresAt: expired })).toBeNull();
    expect(link({ authorityTokenExpiresAt: new Date(now.getTime() + 1000) })).toBeNull();
  });

  it("a used link says it was used, not that it expired", () => {
    expect(link({ authorityApprovedAt: now, authorityTokenExpiresAt: new Date(now.getTime() - 1000) })).toMatch(/already been recommended/);
  });

  it("refuses a request Finance already sent back, or one that is not waiting for the authority (the original let this through)", () => {
    expect(link({ status: "SENT_BACK" })).toMatch(/sent back to the submitter/);
    expect(login({ status: "APPROVED" })).toMatch(/no longer waiting/);
  });

  it("has a message for a request that changed after the page was opened", () => {
    expect(REVISION_CHANGED_MESSAGE).toMatch(/refresh/);
  });
});
