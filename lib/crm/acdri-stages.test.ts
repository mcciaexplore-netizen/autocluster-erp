import { describe, expect, it } from "vitest";
import { AUTHORITY_LEVELS } from "@/lib/org/authority-levels";
import { ACDRI_CRM_STAGES, ACDRI_PROJECT_STAGES, ACDRI_STEP_COUNT, GENERIC_STAGE_MAPPING, WON_STAGE_ASKS } from "./acdri-stages";
import { isStageAsk } from "./stage-asks";
import { STAGE_COLOR_KEYS } from "./stages";

describe("ACDRI's 27 steps", () => {
  it("has every step number 1 to 27 exactly once across the two boards", () => {
    // Steps 2 and 3 (NDA, Test Request Form) are done inside the one stage "Contacted", so that stage covers both numbers.
    const nos = [...ACDRI_CRM_STAGES.flatMap((s) => [s.no, ...(s.alsoSteps ?? [])]), ...ACDRI_PROJECT_STAGES.map((s) => s.no).filter((n): n is number => n != null)].sort((a, b) => a - b);
    expect(nos).toEqual(Array.from({ length: ACDRI_STEP_COUNT }, (_, i) => i + 1));
  });

  it("puts steps 1 to 14 on the CRM board and 15 to 27 on the Project board", () => {
    expect(ACDRI_CRM_STAGES.flatMap((s) => [s.no, ...(s.alsoSteps ?? [])]).sort((a, b) => a - b)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
    const projectNos = ACDRI_PROJECT_STAGES.map((s) => s.no).filter((n): n is number => n != null);
    expect(projectNos[0]).toBe(15);
    expect(Math.max(...projectNos)).toBe(27);
  });

  it("names the steps as ACDRI's sheet does", () => {
    const crm = ACDRI_CRM_STAGES.map((s) => s.name);
    expect(crm[0]).toBe("Enquiry Generation");
    expect(crm[1]).toBe("Contacted");
    expect(crm).toContain("Feasibility Check");
    expect(crm).toContain("ERP Quotation");
    expect(crm.at(-1)).toBe("Advance");
    const project = ACDRI_PROJECT_STAGES.map((s) => s.name);
    expect(project).toContain("Material In");
    expect(project).toContain("Payment Follow-up / Recovery");
  });

  it("makes Contacted its own stage right after Enquiry Generation, with the NDA, GST and Test Request Form inside it, not stages of their own (issue #23)", () => {
    const keys = ACDRI_CRM_STAGES.map((s) => s.key);
    expect(keys.slice(0, 3)).toEqual(["enquiry_generation", "contacted", "feasibility"]);
    expect(keys).not.toContain("nda");
    expect(keys).not.toContain("test_request_form");
    const names = ACDRI_CRM_STAGES.map((s) => s.name);
    expect(names).not.toContain("NDA, if required");
    expect(names).not.toContain("Test Request Form");
    expect(ACDRI_CRM_STAGES[1]).toMatchObject({ no: 2, alsoSteps: [3] });
  });

  it("adds the 'Customer feedback' step after step 27, and says it was added", () => {
    const last = ACDRI_PROJECT_STAGES.at(-1)!;
    expect(last.key).toBe("customer_feedback");
    expect(last.no).toBeNull();
    expect(ACDRI_PROJECT_STAGES.find((s) => s.no === 27)!.key).toBe("payment_followup");
    expect(ACDRI_PROJECT_STAGES.findIndex((s) => s.no === 27)).toBeLessThan(ACDRI_PROJECT_STAGES.findIndex((s) => s.key === "customer_feedback"));
  });

  it("has the outsourced extras, each only for outsourced jobs (step 15 is the purchase request for outsourced work)", () => {
    expect(ACDRI_PROJECT_STAGES.find((s) => s.no === 15)!.path).toBe("OUTSOURCED");
    const extras = ACDRI_PROJECT_STAGES.filter((s) => s.path === "OUTSOURCED" && s.no == null).map((s) => s.name);
    expect(extras).toHaveLength(7);
    for (const w of [/feasibility/i, /quotation/i, /PCS/, /negotiation/i, /PO/, /dispatch.*Store/i, /GRN/]) expect(extras.some((n) => w.test(n)), String(w)).toBe(true);
    // Every other numbered step is for in-house and outsourced jobs alike.
    for (const s of ACDRI_PROJECT_STAGES.filter((x) => x.no != null && x.no !== 15)) expect(s.path, s.key).toBe("ALL");
  });

  it("gives every step a key that is its own, an authority level that exists, and a colour the board knows", () => {
    const all = [...ACDRI_CRM_STAGES, ...ACDRI_PROJECT_STAGES];
    expect(new Set(all.map((s) => s.key)).size).toBe(all.length);
    const levels = new Set<number>(AUTHORITY_LEVELS.map((l) => l.no));
    for (const s of all) {
      expect(levels.has(s.ownerLevel), s.key).toBe(true);
      expect(STAGE_COLOR_KEYS, s.key).toContain(s.color);
    }
  });

  it("owners follow the reading in Part E: Customer Support 1, Quotation 2, ERP / Sales Order 3, HOD 4, Material Planning 7, Finance 11", () => {
    const owner = (key: string) => [...ACDRI_CRM_STAGES, ...ACDRI_PROJECT_STAGES].find((s) => s.key === key)!.ownerLevel;
    expect(owner("enquiry_generation")).toBe(1);
    expect(owner("quotation")).toBe(2);
    expect(owner("erp_quotation")).toBe(3);
    expect(owner("feasibility")).toBe(4);
    expect(owner("material_in")).toBe(7);
    expect(owner("advance")).toBe(11);
    expect(owner("payment_followup")).toBe(11);
    expect(owner("sales_order")).toBe(3);
  });

  it("asks for GST, pending details and the NDA at Contacted, and for the confirmation at Receipt of PO, Advance and Won", () => {
    const asks = (key: string) => ACDRI_CRM_STAGES.find((s) => s.key === key)!.asks;
    expect(asks("contacted")).toEqual(["gst", "pending", "nda"]);
    expect(asks("receipt_of_po")).toContain("confirmation");
    expect(asks("advance")).toContain("confirmation");
    expect(WON_STAGE_ASKS).toEqual(["confirmation"]);
    for (const s of ACDRI_CRM_STAGES) for (const a of s.asks) expect(isStageAsk(a), `${s.key}: ${a}`).toBe(true);
  });

  it("suggests an ACDRI stage that exists for each old starter stage on the mapping screen", () => {
    const keys = ACDRI_CRM_STAGES.map((s) => s.key);
    for (const [starter, key] of Object.entries(GENERIC_STAGE_MAPPING)) expect(keys, starter).toContain(key);
    expect(Object.keys(GENERIC_STAGE_MAPPING)).toEqual(expect.arrayContaining(["New", "Contacted", "Negotiation"]));
    // The old Contacted stage goes to the new Contacted stage, never into a different step (issue #23).
    expect(GENERIC_STAGE_MAPPING.Contacted).toBe("contacted");
  });

  it("holds no person's name (owners are levels, people are chosen in Settings)", () => {
    expect(JSON.stringify([ACDRI_CRM_STAGES, ACDRI_PROJECT_STAGES])).not.toMatch(/Pritam/i);
  });
});
