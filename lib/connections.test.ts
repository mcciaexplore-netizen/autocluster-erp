import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS } from "./auth/permissions";
import { CONNECTIONS, connectionRows } from "./connections";
import { DEFAULT_PA_ROLES, ERP_PA_GRANTS } from "./payadv/permissions";

describe("Settings > Connections", () => {
  it("shows Connected only when every needed setting is there, Not set up for a required one, Optional otherwise", () => {
    const rows = connectionRows({ DATABASE_URL: "x", GROQ_API_KEY: "  ", RESEND_API_KEY: "k" });
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by.database.status).toBe("CONNECTED");
    expect(by.auth.status).toBe("NOT_SET_UP");
    expect(by.groq).toMatchObject({ status: "NOT_SET_UP", missing: ["GROQ_API_KEY"] }); // blank counts as missing
    expect(by.resend).toMatchObject({ status: "OPTIONAL", missing: ["EMAIL_FROM"] });
    expect(by.tally.status).toBe("OPTIONAL"); // nothing to set up
  });

  it("never carries a value: only names and set / not set", () => {
    const secret = "sk-very-secret-value";
    const rows = connectionRows({ GROQ_API_KEY: secret, RESEND_API_KEY: secret, EMAIL_FROM: secret, GEMINI_MODEL: secret });
    expect(JSON.stringify(rows)).not.toContain(secret);
    expect(rows.find((r) => r.key === "gemini")?.extrasSet).toEqual(["GEMINI_MODEL"]);
  });

  it("covers the outside services the modules need, each named once", () => {
    const keys = CONNECTIONS.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of ["groq", "blob", "supabase", "resend", "smtp", "gemini", "razorpay", "gst", "tally", "fireflies", "anthropic"]) expect(keys).toContain(k);
  });
});

describe("Payment Desk rights given from Settings > Roles", () => {
  it("each ERP permission maps to real Payment Desk keys, and they are ERP permissions", () => {
    const keys = new Set(DEFAULT_PA_ROLES.flatMap((r) => r.permissions));
    for (const [erp, pa] of Object.entries(ERP_PA_GRANTS)) {
      expect(ALL_PERMISSIONS).toContain(erp);
      for (const k of pa) expect(keys).toContain(k);
    }
    expect(ERP_PA_GRANTS["payadv.setup"]).toEqual(expect.arrayContaining(["org.settings", "org.users", "org.workflows", "org.audit"]));
    expect(ERP_PA_GRANTS["payadv.finance"]).toEqual(expect.arrayContaining(["finance.pay_neft", "finance.pay_cash"]));
  });
});
