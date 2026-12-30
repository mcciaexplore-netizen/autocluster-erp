/**
 * What comes with Lab work: the one settings row, the three form rows, the two dropdown lists (Yes / No and Feasible / Not feasible), the
 * sign-off lines and the Salt Spray and General data sheet templates. The same rows are in db/manual/2026-12-lab-module.sql (a test
 * compares them); this is for the tests, the demo data and a database that was set up before the SQL file ran. A row already there
 * (and anything an admin changed) is never touched. Nothing ACDRI has not decided is filled in; the test report's document number is the one
 * form detail that starts filled (Issue #52).
 */
import { DEFAULT_REPORT_FORM_NO, FORM_KEYS, FORM_TITLE, SIGNOFF_DEFAULTS, SIGN_FORMS } from "@/lib/lab/forms";
import { DEFAULT_TEMPLATES } from "@/lib/lab/templates";
import type { DB, Tx } from "./client";
import { labForms, labLists, labSettings, labSignoffs, labTemplates } from "./schema";

export const LIST_KEYS = ["capability_available", "feasibility_decision", "feasibility_reason"] as const;
export type ListKey = (typeof LIST_KEYS)[number];
export const LIST_LABEL: Record<ListKey, string> = {
  capability_available: "Capability available (in the feasibility form)",
  feasibility_decision: "Overall feasibility decision",
  feasibility_reason: "Why a job is not feasible, or needs a vendor (the list starts empty; Other is always offered)",
};

export const DEFAULT_LIST_VALUES: { listKey: ListKey; value: string; sortOrder: number }[] = [
  { listKey: "capability_available", value: "Yes", sortOrder: 10 },
  { listKey: "capability_available", value: "No", sortOrder: 20 },
  { listKey: "feasibility_decision", value: "Feasible", sortOrder: 10 },
  { listKey: "feasibility_decision", value: "Not feasible", sortOrder: 20 },
];

export async function ensureLabDefaults(db: DB | Tx): Promise<void> {
  await db.insert(labSettings).values({ id: 1 }).onConflictDoNothing();
  await db.insert(labForms).values(FORM_KEYS.map((k) => ({ formKey: k, title: FORM_TITLE[k], ...(k === "report" ? { formNo: DEFAULT_REPORT_FORM_NO } : {}) }))).onConflictDoNothing();
  await db.insert(labLists).values(DEFAULT_LIST_VALUES).onConflictDoNothing();
  const signs = SIGN_FORMS.flatMap((f) => SIGNOFF_DEFAULTS[f].map((r) => ({ formKey: f, position: r.position, label: r.label, token: r.token })));
  await db.insert(labSignoffs).values(signs).onConflictDoNothing();
  await db.insert(labTemplates).values(DEFAULT_TEMPLATES.map((t) => ({ code: t.code, name: t.name, isGeneral: t.isGeneral, sortOrder: t.sortOrder, definition: t.definition }))).onConflictDoNothing();
}
