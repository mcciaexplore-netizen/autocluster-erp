/**
 * How a lab department's test report is laid out and what it says (Issue #52): the report layout settings of Settings > Lab work, each
 * department's email, layout and cover fields, and the people's designations printed under the signatures. Nothing is filled in for ACDRI:
 * every text starts empty, a Lab header line that is empty falls back to the Quotations one, and a department nobody set up prints the
 * consolidated layout. Kept free of Next.js imports so scripts and tests can use it.
 */
import { eq, inArray } from "drizzle-orm";
import { LIMIT } from "@/lib/lab/limits";
import { asFormat, asLayoutChoice, cleanFieldChoices, coverFields, isReportFormat, keepingText, minimalChoices, reportFormatFor, SIGN_LABEL_DEFAULTS, type FieldChoices, type LayoutChoice, type ReportFormat } from "@/lib/lab/report-format";
import type { ReportLayout } from "@/lib/lab/views";
import type { DB, Tx } from "./client";
import { checkLabFiles, getLabSettings, labLog, SETTING_ENTITY } from "./lab-common";
import { UserFacingError } from "./quote-writer";
import { appUsers, departments, designations, invoiceSettings, labDeptReportSettings, labSettings, settings } from "./schema";

const trimmed = (v: unknown) => String(v ?? "").replace(/\r\n/g, "\n").trim();

// ---- Reading -------------------------------------------------------------------------------------------------------------------------

export interface DeptReport {
  email: string;
  format: ReportFormat;
  choices: FieldChoices;
}

/** What a department chose. A department with no row prints the consolidated layout with its own fields. */
export async function deptReportSettings(db: DB | Tx, deptCode: string | null): Promise<DeptReport> {
  const [row] = deptCode ? await db.select().from(labDeptReportSettings).where(eq(labDeptReportSettings.deptCode, deptCode)) : [];
  return { email: row?.email ?? "", format: asFormat(row?.reportFormat), choices: row ? cleanFieldChoices(row.fieldChoices) : {} };
}

/** Every department's choices, for Settings > Lab work. */
export async function allDeptReportSettings(db: DB | Tx): Promise<Record<string, DeptReport>> {
  const rows = await db.select().from(labDeptReportSettings);
  return Object.fromEntries(rows.map((r) => [r.deptCode, { email: r.email ?? "", format: asFormat(r.reportFormat), choices: cleanFieldChoices(r.fieldChoices) }]));
}

/**
 * The institute's own logo picture (Settings > Invoicing > Logo, an uploaded PNG or JPG), used on the test report when no logo is uploaded
 * in Settings > Lab work > Report layout. Null when there is none.
 */
export async function companyLogoFileId(db: DB | Tx): Promise<string | null> {
  const [row] = await db.select({ id: invoiceSettings.logoFileId }).from(invoiceSettings).where(eq(invoiceSettings.id, 1));
  return row?.id ?? null;
}

/**
 * The layout and the words of one department's report. A Lab header line that is empty uses the Quotations header setting. A single report
 * can print in the other layout than its department's (`choice`, from the report itself; empty follows the department).
 */
export async function getReportLayout(db: DB | Tx, deptCode: string | null, choice: LayoutChoice | string | null = ""): Promise<ReportLayout> {
  const [lab, deptOwn, [org]] = await Promise.all([getLabSettings(db), deptReportSettings(db, deptCode), db.select().from(settings).where(eq(settings.id, 1))]);
  const dept = { ...deptOwn, ...reportFormatFor(deptOwn, asLayoutChoice(choice)) };
  const pick = (own: string | null | undefined, fallback: string | null | undefined) => trimmed(own) || trimmed(fallback);
  const labels = SIGN_LABEL_DEFAULTS[dept.format];
  const own = dept.format === "SAMPLE_WISE" ? { left: lab.reportSignSampleLeft, right: lab.reportSignSampleRight } : { left: lab.reportSignConsLeft, right: lab.reportSignConsRight };
  return {
    format: dept.format,
    fields: coverFields(dept.format, dept.choices),
    orgName: pick(lab.reportOrgName, org?.orgName),
    isoLine: pick(lab.reportIsoLine, org?.quoteIsoLine),
    supportLine: trimmed(lab.reportSupportLine),
    website: trimmed(org?.quoteWebsite),
    email: pick(dept.email, org?.orgEmail),
    phoneLines: trimmed(lab.reportPhone),
    cin: trimmed(org?.quoteCin),
    registeredOffice: trimmed(org?.quoteRegisteredOffice),
    disclaimer: trimmed(lab.reportDisclaimer),
    keepingText: keepingText(trimmed(lab.reportKeepingText), lab.sampleRetentionMonths),
    sampleConditionDefault: trimmed(lab.reportSampleCondition),
    trfDateLabel: trimmed(lab.reportTrfDateLabel),
    signLabels: { left: trimmed(own.left) || labels.left, right: trimmed(own.right) || labels.right },
    // The logo uploaded for the test report; without one, the institute's logo of Settings (Invoicing); without either, no picture.
    logoFileId: lab.reportLogoFileId ?? (await companyLogoFileId(db)),
    sealFileId: lab.reportSealFileId,
  };
}

/** The designation (Settings > Lists) of each person, for the line under a printed signature. */
export async function designationsOf(db: DB | Tx, userIds: (string | null | undefined)[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const rows = await db.select({ id: appUsers.id, d: designations.name }).from(appUsers).leftJoin(designations, eq(designations.id, appUsers.designationId)).where(inArray(appUsers.id, ids));
  return new Map(rows.map((r) => [r.id, r.d ?? ""]));
}

// ---- Saving (Settings > Lab work > Report layout) --------------------------------------------------------------------------------------

export interface ReportLayoutInput {
  orgName: string;
  supportLine: string;
  isoLine: string;
  phone: string;
  disclaimer: string;
  keepingText: string;
  sampleCondition: string;
  trfDateLabel: string;
  logoFileId: string | null;
  sealFileId: string | null;
  signSampleLeft: string;
  signSampleRight: string;
  signConsLeft: string;
  signConsRight: string;
}

const text = (v: unknown, max: number, what: string): string | null => {
  const s = trimmed(v);
  if (s.length > max) throw new UserFacingError(`Please keep ${what} under ${max.toLocaleString("en-IN")} characters.`);
  return s || null;
};

async function pictureOrNull(db: DB | Tx, id: string | null, what: string): Promise<string | null> {
  if (!id) return null;
  const [f] = await checkLabFiles(db, [id], `The ${what} must be a PNG or JPG picture.`);
  if (!/^image\/(png|jpeg)$/.test(f.mime)) throw new UserFacingError(`The ${what} must be a PNG or JPG picture.`);
  return id;
}

export async function saveReportLayout(db: DB, input: ReportLayoutInput) {
  await getLabSettings(db);
  const set = {
    reportOrgName: text(input.orgName, 200, "the institute name"),
    reportSupportLine: text(input.supportLine, 300, "the supported-by line"),
    reportIsoLine: text(input.isoLine, 200, "the ISO line"),
    reportPhone: text(input.phone, 500, "the phone lines"),
    reportDisclaimer: text(input.disclaimer, LIMIT.text, "the disclaimer"),
    reportKeepingText: text(input.keepingText, 1000, "the sample-keeping paragraph"),
    reportSampleCondition: text(input.sampleCondition, LIMIT.short, "the sample condition"),
    reportTrfDateLabel: text(input.trfDateLabel, 60, "the request-form date label"),
    reportLogoFileId: await pictureOrNull(db, input.logoFileId, "logo"),
    reportSealFileId: await pictureOrNull(db, input.sealFileId, "seal"),
    reportSignSampleLeft: text(input.signSampleLeft, 60, "the signature label"),
    reportSignSampleRight: text(input.signSampleRight, 60, "the signature label"),
    reportSignConsLeft: text(input.signConsLeft, 60, "the signature label"),
    reportSignConsRight: text(input.signConsRight, 60, "the signature label"),
  };
  await db.update(labSettings).set({ ...set, updatedAt: new Date() }).where(eq(labSettings.id, 1));
  await labLog(db, { type: SETTING_ENTITY, id: "lab" }, "changed", "Changed the test report layout settings (header lines, texts, logo, seal and signature labels).");
}

export interface DeptReportInput {
  email: string;
  format: string;
  /** For each cover field, whether it is shown (the screen sends what it shows; only the differences from the layout are kept). */
  fields: unknown;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function saveDeptReport(db: DB, deptCode: string, input: DeptReportInput) {
  const [d] = await db.select().from(departments).where(eq(departments.code, deptCode));
  if (!d || !d.isLab) throw new UserFacingError("Please choose a lab department.");
  if (!isReportFormat(input.format)) throw new UserFacingError("Please choose the report layout from the list.");
  const email = trimmed(input.email);
  if (email && (email.length > 200 || !EMAIL.test(email))) throw new UserFacingError("Please write a correct email address for the department.");
  const choices = minimalChoices(input.format, cleanFieldChoices(input.fields));
  await db
    .insert(labDeptReportSettings)
    .values({ deptCode, email: email || null, reportFormat: input.format, fieldChoices: choices })
    .onConflictDoUpdate({ target: labDeptReportSettings.deptCode, set: { email: email || null, reportFormat: input.format, fieldChoices: choices, updatedAt: new Date() } });
  await labLog(db, { type: SETTING_ENTITY, id: "lab" }, "changed", `Changed the test report layout of ${d.name}.`);
}
