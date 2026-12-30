/**
 * Settings > Lab work: how test reports are numbered, the document-control details of each form, the dropdown lists, the ULR prefix of
 * each lab, the tests with their standards, the raw data sheet templates and the sign-off lines. Every change is in the Activity log.
 * Nothing here is filled in for ACDRI: all of it starts empty (the lists start with Yes / No and Feasible / Not feasible only).
 */
import { and, asc, eq } from "drizzle-orm";
import { FORM_KEYS, SIGN_FORMS, SIGN_FORM_LABEL, type FormKey, type SignForm } from "@/lib/lab/forms";
import { LIMIT } from "@/lib/lab/limits";
import { counterPatternProblem, isCounterReset, isCounterScope } from "@/lib/quotes/number";
import { isApproverToken } from "@/lib/org/approval-table";
import { reportPatternProblem } from "@/lib/lab/numbers";
import { cleanDefinition } from "@/lib/lab/sheet";
import type { TemplateDefinition } from "@/lib/lab/types";
import type { DB, Tx } from "./client";
import { ensureLabDefaults, LIST_KEYS, type ListKey } from "./lab-defaults";
import { checkLabFiles, getLabSettings, labLog, SETTING_ENTITY } from "./lab-common";
import { UserFacingError } from "./quote-writer";
import { departments, labForms, labLists, labSignoffs, labSettings, labTemplates, labTests, labUlrPrefixes } from "./schema";
import { typedNumber } from "@/lib/quotes/strict-number";

const log = (tx: DB | Tx, summary: string) => labLog(tx, { type: SETTING_ENTITY, id: "lab" }, "changed", summary);
const text = (v: unknown, max: number, what: string): string => {
  const s = String(v ?? "").trim();
  if (s.length > max) throw new UserFacingError(`Please keep ${what} under ${max} characters.`);
  return s;
};
const dateOrNull = (v: unknown, what: string): string | null => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new UserFacingError(`Please choose a date for ${what}.`);
  return s;
};

// ---- Report numbers, retention, place of issue ------------------------------------------------------------------------------------------

export interface NumberingInput {
  reportPrefix: string;
  reportPattern: string;
  reportScope: string;
  reportReset: string;
  sampleRetentionMonths: number;
  placeOfIssue: string;
}

export async function saveNumbering(db: DB, input: NumberingInput) {
  await ensureLabDefaults(db);
  const pattern = text(input.reportPattern, 80, "the number pattern");
  if (pattern) {
    const p = reportPatternProblem(pattern);
    if (p) throw new UserFacingError(p);
  }
  const scope = input.reportScope || null;
  const reset = input.reportReset || null;
  if (scope && !isCounterScope(scope)) throw new UserFacingError("Please choose how the running number counts from the list.");
  if (reset && !isCounterReset(reset)) throw new UserFacingError("Please choose when the running number starts again from the list.");
  const m = pattern ? counterPatternProblem(pattern, scope, reset) : null;
  if (m) throw new UserFacingError(m);
  const months = typedNumber(input.sampleRetentionMonths);
  if (!Number.isInteger(months) || months < 0 || months > 60) throw new UserFacingError("Please keep samples between 0 and 60 months.");
  await db
    .update(labSettings)
    .set({ reportPrefix: text(input.reportPrefix, 30, "the prefix") || null, reportPattern: pattern, reportScope: scope, reportReset: reset, sampleRetentionMonths: months, placeOfIssue: text(input.placeOfIssue, 80, "the place of issue") || null, updatedAt: new Date() })
    .where(eq(labSettings.id, 1));
  await log(db, `Changed the test report numbering and retention settings.`);
}

/** Settings > Lab work > Calibration: may a report (or an amendment) go ahead with an expired calibration when the authoriser records why? */
export async function saveCalibrationRule(db: DB, allowExpiredCalibration: boolean) {
  await ensureLabDefaults(db);
  await db.update(labSettings).set({ allowExpiredCalibration: !!allowExpiredCalibration, updatedAt: new Date() }).where(eq(labSettings.id, 1));
  await log(db, allowExpiredCalibration ? "Allowed authorising with an expired calibration, with a reason." : "Stopped allowing authorising with an expired calibration.");
}

// ---- Document control ------------------------------------------------------------------------------------------------------------------

export interface ControlInput {
  formNo: string;
  issueNo: string;
  issueDate: string;
  amendNo: string;
  amendDate: string;
}
const controlSet = (c: ControlInput) => ({
  formNo: text(c.formNo, 60, "the form number") || null,
  issueNo: text(c.issueNo, 30, "the issue number") || null,
  issueDate: dateOrNull(c.issueDate, "the issue date"),
  amendNo: text(c.amendNo, 30, "the amend number") || null,
  amendDate: dateOrNull(c.amendDate, "the amend date"),
});

export async function saveFormControl(db: DB, formKey: string, c: ControlInput) {
  if (!(FORM_KEYS as readonly string[]).includes(formKey)) throw new UserFacingError("This form could not be found.");
  await ensureLabDefaults(db);
  await db.update(labForms).set({ ...controlSet(c), updatedAt: new Date() }).where(eq(labForms.formKey, formKey));
  await log(db, `Changed the document-control details of the ${formKey.replace("_", " ")} form.`);
}

// ---- Dropdown lists ----------------------------------------------------------------------------------------------------------------------

export async function addListValue(db: DB, listKey: string, value: string) {
  if (!(LIST_KEYS as readonly string[]).includes(listKey)) throw new UserFacingError("This list could not be found.");
  const v = text(value, 60, "the value");
  if (!v) throw new UserFacingError("Please write the value.");
  const have = await db.select().from(labLists).where(eq(labLists.listKey, listKey)).orderBy(asc(labLists.sortOrder));
  if (have.some((h) => h.value.toLowerCase() === v.toLowerCase())) throw new UserFacingError("This value is already on the list.");
  await db.insert(labLists).values({ listKey, value: v, sortOrder: (have.at(-1)?.sortOrder ?? 0) + 10 });
  await log(db, `Added "${v}" to the ${listKey.replace("_", " ")} list.`);
}

export async function setListValueActive(db: DB, id: number, active: boolean) {
  const [row] = await db.select().from(labLists).where(eq(labLists.id, id));
  if (!row) throw new UserFacingError("This value could not be found.");
  await db.update(labLists).set({ isActive: active }).where(eq(labLists.id, id));
  await log(db, `${active ? "Switched on" : "Switched off"} "${row.value}" in the ${row.listKey.replace("_", " ")} list.`);
}

// ---- ULR prefixes (one per lab) --------------------------------------------------------------------------------------------------------

export async function saveUlrPrefix(db: DB, deptCode: string, prefix: string) {
  const [d] = await db.select().from(departments).where(eq(departments.code, deptCode));
  if (!d) throw new UserFacingError("This department could not be found.");
  const p = text(prefix, 60, "the prefix");
  if (!p) await db.delete(labUlrPrefixes).where(eq(labUlrPrefixes.deptCode, deptCode));
  else await db.insert(labUlrPrefixes).values({ deptCode, prefix: p }).onConflictDoUpdate({ target: labUlrPrefixes.deptCode, set: { prefix: p } });
  await log(db, `Changed the ULR number prefix of ${deptCode}.`);
}

// ---- Tests and their standards -----------------------------------------------------------------------------------------------------------

export interface TestInput {
  id?: string;
  deptCode: string;
  name: string;
  standard: string;
  templateId: string | null;
  active: boolean;
}
export async function saveTest(db: DB, t: TestInput) {
  const name = text(t.name, 120, "the test name");
  if (!name) throw new UserFacingError("Please write the test name.");
  const [d] = await db.select().from(departments).where(eq(departments.code, t.deptCode));
  if (!d) throw new UserFacingError("Please choose the department.");
  if (t.templateId) {
    const [tpl] = await db.select({ id: labTemplates.id }).from(labTemplates).where(eq(labTemplates.id, t.templateId));
    if (!tpl) throw new UserFacingError("This data sheet template could not be found.");
  }
  const standard = text(t.standard, LIMIT.line, "the standard") || null;
  const dup = await db.select({ id: labTests.id }).from(labTests).where(and(eq(labTests.deptCode, t.deptCode), eq(labTests.name, name)));
  if (dup.some((x) => x.id !== t.id)) throw new UserFacingError("This test is already on the list for this department.");
  if (t.id) {
    const r = await db.update(labTests).set({ deptCode: t.deptCode, name, standard, templateId: t.templateId, isActive: t.active }).where(eq(labTests.id, t.id)).returning({ id: labTests.id });
    if (!r.length) throw new UserFacingError("This test could not be found.");
  } else {
    await db.insert(labTests).values({ deptCode: t.deptCode, name, standard, templateId: t.templateId, isActive: t.active });
  }
  await log(db, `Test list of ${t.deptCode}: ${name}${standard ? ` (${standard})` : ""}.`);
}

// ---- Data sheet templates ----------------------------------------------------------------------------------------------------------------

export interface TemplateInput {
  id?: string;
  name: string;
  deptCode: string | null;
  isGeneral: boolean;
  control: ControlInput;
  definition: unknown;
  active: boolean;
}
export async function saveTemplate(db: DB, t: TemplateInput) {
  const name = text(t.name, 80, "the template name");
  if (!name) throw new UserFacingError("Please write the template name.");
  let definition: TemplateDefinition;
  try {
    definition = cleanDefinition(t.definition);
  } catch (e) {
    throw new UserFacingError(e instanceof Error ? e.message : "Please check the template.");
  }
  if (!definition.headerFields.length && !definition.testFields.length && !definition.tables.length) throw new UserFacingError("The template is empty. Add a field or a table.");
  if (t.deptCode) {
    const [d] = await db.select().from(departments).where(eq(departments.code, t.deptCode));
    if (!d) throw new UserFacingError("Please choose the department.");
  }
  const dup = await db.select({ id: labTemplates.id }).from(labTemplates).where(eq(labTemplates.name, name));
  if (dup.some((x) => x.id !== t.id)) throw new UserFacingError("A template with this name already exists.");
  const values = { name, deptCode: t.deptCode || null, isGeneral: t.isGeneral, definition, isActive: t.active, ...controlSet(t.control) };
  if (t.id) {
    const r = await db.update(labTemplates).set({ ...values, updatedAt: new Date() }).where(eq(labTemplates.id, t.id)).returning({ id: labTemplates.id });
    if (!r.length) throw new UserFacingError("This template could not be found.");
  } else {
    await db.insert(labTemplates).values(values);
  }
  await log(db, `Data sheet template "${name}" ${t.id ? "changed" : "added"}.`);
}

// ---- Sign-off lines ----------------------------------------------------------------------------------------------------------------------------

export interface SignoffInput {
  formKey: string;
  position: number;
  label: string;
  token: string;
  signatureFileId: string | null;
}
export async function saveSignoff(db: DB, s: SignoffInput) {
  if (!(SIGN_FORMS as readonly string[]).includes(s.formKey)) throw new UserFacingError("This form could not be found.");
  const label = text(s.label, 60, "the label");
  if (label.length < 2) throw new UserFacingError("Please write the label.");
  const token = s.token.trim();
  if (token && !isApproverToken(token)) throw new UserFacingError("Please choose a role from the list.");
  if (s.signatureFileId) {
    const [f] = await checkLabFiles(db, [s.signatureFileId], "The signature must be a PNG or JPG picture.");
    if (!/^image\/(png|jpeg)$/.test(f.mime)) throw new UserFacingError("The signature must be a PNG or JPG picture.");
  }
  await ensureLabDefaults(db);
  const r = await db.update(labSignoffs).set({ label, token, signatureFileId: s.signatureFileId }).where(and(eq(labSignoffs.formKey, s.formKey), eq(labSignoffs.position, s.position))).returning({ id: labSignoffs.id });
  if (!r.length) throw new UserFacingError("This sign-off line could not be found.");
  await log(db, `Changed the "${label}" line of the ${SIGN_FORM_LABEL[s.formKey as SignForm].toLowerCase()}.`);
}

export type { FormKey, ListKey };
export { getLabSettings };
