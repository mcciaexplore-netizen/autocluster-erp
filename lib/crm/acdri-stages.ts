/**
 * ACDRI's stage sheet: the steps from enquiry to payment (Part E of ACDRI's inputs). Two boards:
 *   CRM board     steps 1 to 14, enquiry to order confirmed (it ends when the customer confirms by PO, email or advance).
 *                 "Contacted" (not a step of the sheet) comes right after Enquiry Generation and asks the GST details and what is pending.
 *                 Steps 2 and 3, "NDA, if required" and "Test Request Form", are stages of their own right after Contacted
 *                 (decision of 22 Dec 2026, replacing decision 1 of 19 Dec 2026).
 *   Project board steps 15 to 27, material in to payment, then a Customer feedback step (ACDRI: "after payment, customer feedback is important")
 * plus the extra steps an outsourced (OS) job adds on the Project board (vendor feasibility ... GRN).
 *
 * These are only the starting lists. Settings > CRM edits the stages (rename, reorder, colour, who owns each one, what is asked),
 * so nothing here is fixed. The owner is an authority level (lib/org/authority-levels.ts); the person is assigned in Settings > Organisation.
 * No person's name appears here.
 */
import type { StageAsk } from "./stage-asks";
import type { StageColor } from "./stages";

export interface AcdriCrmStage {
  /** Stable name, so applying the set twice never adds a stage twice. */
  key: string;
  /** ACDRI's step number on the stage sheet; null for a stage added to the sheet (Contacted). */
  no: number | null;
  name: string;
  color: StageColor;
  probability: number;
  /** An authority level number (1 to 13). */
  ownerLevel: number;
  asks: StageAsk[];
  note?: string;
}

export interface AcdriProjectStage {
  key: string;
  /** ACDRI's step number; null for the added steps (outsourced extras, feedback). */
  no: number | null;
  name: string;
  color: StageColor;
  /** The first (or only) owner level. */
  ownerLevel: number;
  /** All the owner levels when a step has more than one (Issue #107); `ownerLevel` is the first of them. */
  ownerLevels?: number[];
  /** "ALL" or "OUTSOURCED": only outsourced jobs have this step. */
  path: "ALL" | "OUTSOURCED";
  note?: string;
}

/** The CRM board, steps 1 to 14. Won and Lost stay the board's last two stages (they already exist). */
export const ACDRI_CRM_STAGES: AcdriCrmStage[] = [
  { key: "enquiry_generation", no: 1, name: "Enquiry Generation", color: "grey", probability: 5, ownerLevel: 1, asks: [] },
  {
    key: "contacted",
    no: null,
    name: "Contacted",
    color: "grey",
    probability: 10,
    ownerLevel: 1,
    asks: ["gst", "pending"],
    note: "The customer has been contacted: the GST details and what is still pending.",
  },
  { key: "nda", no: 2, name: "NDA, if required", color: "grey", probability: 10, ownerLevel: 1, asks: ["nda"], note: "Share ACDRI's NDA or attach the customer's own. It never blocks the enquiry." },
  { key: "test_request_form", no: 3, name: "Test Request Form", color: "grey", probability: 15, ownerLevel: 1, asks: [], note: "The form is made when the enquiry moves here (Quotations on), once; the button on the enquiry makes it again." },
  { key: "feasibility", no: 4, name: "Feasibility Check", color: "blue", probability: 20, ownerLevel: 4, asks: [] },
  { key: "quotation", no: 5, name: "Quotation", color: "purple", probability: 30, ownerLevel: 2, asks: [] },
  { key: "approvals", no: 6, name: "Approvals", color: "purple", probability: 35, ownerLevel: 2, asks: [] },
  { key: "quotation_to_customer", no: 7, name: "Quotation to Customer", color: "purple", probability: 40, ownerLevel: 1, asks: [] },
  { key: "purchase_request", no: 8, name: "Purchase Request in case of raw material / tools etc.", color: "teal", probability: 45, ownerLevel: 4, asks: [] },
  { key: "technical_discussion", no: 9, name: "Technical Discussion, if any", color: "teal", probability: 50, ownerLevel: 4, asks: [], note: "The HOD with Customer Support." },
  { key: "negotiation", no: 10, name: "Negotiation, if any", color: "amber", probability: 60, ownerLevel: 2, asks: [] },
  { key: "erp_quotation", no: 11, name: "ERP Quotation", color: "amber", probability: 70, ownerLevel: 3, asks: [] },
  { key: "receipt_of_po", no: 12, name: "Receipt of PO", color: "green", probability: 80, ownerLevel: 1, asks: ["confirmation"] },
  { key: "po_acceptance", no: 13, name: "PO acceptance to customer", color: "green", probability: 85, ownerLevel: 1, asks: [] },
  { key: "advance", no: 14, name: "Advance", color: "green", probability: 90, ownerLevel: 11, asks: ["confirmation"] },
];

/**
 * The starter stages (by name) and the ACDRI stage (by key) the mapping screen suggests for each. Only a suggestion: the admin chooses,
 * and a starter stage with no suggestion is left alone unless the admin picks a stage for it.
 */
export const GENERIC_STAGE_MAPPING: Record<string, string> = { New: "enquiry_generation", Contacted: "contacted", Negotiation: "negotiation" };

/**
 * What Contacted asked before 22 Dec 2026 (GST, pending and the NDA). "Add ACDRI's stages" changes a Contacted (or NDA) stage that still
 * has exactly these asks to the current ones, and leaves a stage staff set differently alone.
 */
export const OLD_CONTACTED_ASKS: StageAsk[] = ["gst", "pending", "nda"];

/** What Won (the board's existing Won stage) asks: how the customer confirmed. */
export const WON_STAGE_ASKS: StageAsk[] = ["confirmation"];

/** The Project board: steps 15 to 27, the extra outsourced steps, and the Customer feedback step. */
export const ACDRI_PROJECT_STAGES: AcdriProjectStage[] = [
  { key: "os_purchase_request", no: 15, name: "Purchase Request in case of OS (outsourced)", color: "teal", ownerLevel: 2, path: "OUTSOURCED", note: "ACDRI's step 15. Placed first on the Project board." },
  { key: "os_vendor_feasibility", no: null, name: "Vendor feasibility", color: "teal", ownerLevel: 9, path: "OUTSOURCED", note: "Added for outsourced jobs." },
  { key: "os_vendor_quotation", no: null, name: "Vendor quotation", color: "teal", ownerLevel: 9, path: "OUTSOURCED", note: "Added for outsourced jobs." },
  { key: "os_pcs", no: null, name: "PCS (vendor price comparison)", color: "teal", ownerLevel: 9, path: "OUTSOURCED", note: "Added for outsourced jobs." },
  { key: "os_vendor_negotiation", no: null, name: "Vendor negotiation", color: "teal", ownerLevel: 9, path: "OUTSOURCED", note: "Added for outsourced jobs." },
  { key: "os_vendor_po", no: null, name: "Vendor PO", color: "teal", ownerLevel: 9, path: "OUTSOURCED", note: "Added for outsourced jobs." },
  { key: "os_material_dispatch", no: null, name: "Material dispatch to the vendor, through Store", color: "teal", ownerLevel: 7, path: "OUTSOURCED", note: "Added for outsourced jobs." },
  { key: "os_grn", no: null, name: "GRN (goods received from the vendor)", color: "teal", ownerLevel: 8, path: "OUTSOURCED", note: "Added for outsourced jobs." },
  { key: "material_in", no: 16, name: "Material In", color: "blue", ownerLevel: 7, path: "ALL" },
  { key: "inward_register", no: 17, name: "Inward Register", color: "blue", ownerLevel: 7, path: "ALL" },
  { key: "planning", no: 18, name: "Planning", color: "amber", ownerLevel: 4, path: "ALL" },
  { key: "execution", no: 19, name: "Execution", color: "amber", ownerLevel: 4, path: "ALL" },
  { key: "raw_data_sheet", no: 20, name: "Raw Data Sheet", color: "amber", ownerLevel: 4, path: "ALL" },
  { key: "quality_check", no: 21, name: "Quality Check", color: "purple", ownerLevel: 4, path: "ALL" },
  { key: "material_packing", no: 22, name: "Material Packing", color: "purple", ownerLevel: 4, path: "ALL" },
  { key: "sales_order", no: 23, name: "Sales Order", color: "green", ownerLevel: 3, path: "ALL" },
  { key: "invoice", no: 24, name: "Invoice", color: "green", ownerLevel: 3, ownerLevels: [3, 11], path: "ALL", note: "ERP / Sales Order (Level 3) with Finance (Level 11): both own this step." },
  { key: "report_to_customer", no: 25, name: "Report, invoice, customer feedback link etc. to customer", color: "green", ownerLevel: 1, path: "ALL" },
  { key: "material_out", no: 26, name: "Material Out / Delivery", color: "pink", ownerLevel: 7, path: "ALL" },
  { key: "payment_followup", no: 27, name: "Payment Follow-up / Recovery", color: "pink", ownerLevel: 11, path: "ALL" },
  { key: "customer_feedback", no: null, name: "Customer feedback", color: "grey", ownerLevel: 1, path: "ALL", note: "Added after step 27: ACDRI says customer feedback after payment is important." },
];

/** Step numbers 1 to 27 on ACDRI's sheet, all present exactly once across the two boards. */
export const ACDRI_STEP_COUNT = 27;
