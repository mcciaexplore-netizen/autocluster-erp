/** The new-enquiry form: "Start with" and the compulsory customer type (CRM Group 1). The writer's side is tests/crm-start-with.db.test.ts. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACDRI_CRM_STAGES } from "@/lib/crm/acdri-stages";
import { GST_NEEDED, PENDING_NEEDED, START_STAGE_KEY, startWithOfStage } from "@/lib/crm/start-with";
import { STATE_NEEDED } from "@/lib/crm/stage-asks";
import { decidesRate } from "@/lib/quotes/rate-kind";
import { EMPTY_LEAD_FORM, leadFormSchema } from "@/lib/validation/lead";

const filled = { ...EMPTY_LEAD_FORM, title: "Demo test", sourceId: "s", stageId: "g", companyName: "Demo Works", contactName: "Asha Demo", phone: "9000100001", email: "asha@demo-works.example" };
const problems = (over: object) => {
  const r = leadFormSchema.safeParse({ ...filled, ...over });
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join("."), i.message]));
};

describe("Start with", () => {
  it("starts at stages of ACDRI's board, found by their stable key", () => {
    for (const key of Object.values(START_STAGE_KEY)) expect(ACDRI_CRM_STAGES.some((s) => s.key === key)).toBe(true);
    expect(startWithOfStage("test_request_form")).toBe("TRF");
    expect(startWithOfStage("feasibility")).toBe("FEASIBILITY");
    for (const other of ["enquiry_generation", "contacted", "quotation", null, undefined]) expect(startWithOfStage(other)).toBe("NORMAL");
  });

  it("Normal asks nothing more; the other two need the GST details and what is pending", () => {
    expect(problems({})).toEqual({});
    for (const startWith of ["TRF", "FEASIBILITY"]) {
      expect(problems({ startWith })).toEqual({ gstRegistered: GST_NEEDED, pendingDetails: PENDING_NEEDED });
      expect(problems({ startWith, gstRegistered: "yes", pendingDetails: "Drawings" }).gstin).toMatch(/GST number/);
      expect(problems({ startWith, gstRegistered: "yes", gstin: "27AABC", pendingDetails: "Drawings" }).gstin).toMatch(/too short/);
      expect(problems({ startWith, gstRegistered: "yes", gstin: "27aabcu9603r1zm", pendingDetails: "Drawings" })).toEqual({});
      // No GST number: the state has to be said (Issue #130), except for a company outside India.
      expect(problems({ startWith, gstRegistered: "no", pendingDetails: "Nothing pending" })).toEqual({ stateCode: STATE_NEEDED });
      expect(problems({ startWith, gstRegistered: "no", stateCode: "99", pendingDetails: "Nothing pending" })).toEqual({ stateCode: STATE_NEEDED });
      expect(problems({ startWith, gstRegistered: "no", stateCode: "27", pendingDetails: "Nothing pending" })).toEqual({});
      expect(problems({ startWith, gstRegistered: "no", outsideIndia: true, pendingDetails: "Nothing pending" })).toEqual({});
    }
  });
});

describe("the customer types that choose a list rate", () => {
  it("are MSME, OEM, Tier 1 and Tier 2, and nothing else", () => {
    for (const t of ["MSME", "OEM", "Tier 1", " tier 2 "]) expect(decidesRate(t), t).toBe(true);
    for (const t of ["MCCIA member", "Tier 3", "Non-OEM", ""]) expect(decidesRate(t), t).toBe(false);
  });
});

describe("db/manual/2026-12-crm-customer-type-tiers.sql", () => {
  const sql = readFileSync("db/manual/2026-12-crm-customer-type-tiers.sql", "utf8");
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  it("is listed in ORDER.txt once, after the CRM module file", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim());
    expect(order.filter((f) => f === "2026-12-crm-customer-type-tiers.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-crm-customer-type-tiers.sql")).toBeGreaterThan(order.indexOf("2026-12-crm-module.sql"));
  });
  it("only adds rows to the list of customer types", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /\bALTER\b/i, /\bCREATE\b/i]) expect(code).not.toMatch(bad);
    expect(code.match(/INSERT INTO/g)).toHaveLength(1);
    expect(code).toContain('INSERT INTO "crm_customer_types"');
  });
});
