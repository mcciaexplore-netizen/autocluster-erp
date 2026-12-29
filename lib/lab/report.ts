/**
 * Test reports: statuses, the number of pages, the annexure list, the sample retention date and the plain words around them.
 */
import type { ReportFormat } from "./report-format";
import { CHECKLIST_MIN } from "./report-format";
import type { OtherAnnex, ReportContent, ReportTest } from "./types";

export const REPORT_STATUSES = ["DRAFT", "IN_REVIEW", "REVIEWED", "AUTHORISED", "ISSUED", "AMENDING", "CANCELLED"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  DRAFT: "Draft",
  IN_REVIEW: "Waiting for review",
  REVIEWED: "Reviewed, waiting for authorisation",
  AUTHORISED: "Authorised",
  ISSUED: "Issued",
  AMENDING: "Being amended",
  CANCELLED: "Cancelled",
};

/** The stored status, and for a report waiting on row 9: Reviewed once the Assistant Manager has approved and it waits for the HOD. */
export function shownStatus(status: string, flowStage: string | null): ReportStatus {
  if (status === "IN_REVIEW" && flowStage === "FINAL") return "REVIEWED";
  return (REPORT_STATUSES as readonly string[]).includes(status) ? (status as ReportStatus) : "DRAFT";
}

/** Who may change the content: only a draft, or a report being amended after an approved edit request. Nothing else, ever. */
export const isEditable = (status: string) => status === "DRAFT" || status === "AMENDING";

export const amendmentText = (n: number) => (n > 0 ? `Amendment ${n}` : "");

/**
 * The line an amended report prints under its number (Issue #97): "This report replaces report no. X, issued on ...". The report keeps its
 * number, so the replaced version is named by its amendment when it was itself one. Empty when nothing issued is replaced.
 */
export function replacesText(number: string, replaces: { amendNo: number; issuedOn: string | null } | null, date: (iso: string) => string): string {
  if (!replaces) return "";
  const which = replaces.amendNo > 0 ? `${number} (Amendment ${replaces.amendNo})` : number;
  return `This report replaces report no. ${which}${replaces.issuedOn ? `, issued on ${date(replaces.issuedOn)}` : ""}.`;
}

/** The mark of a version that a later, issued amendment replaced: it is kept for the record and not sent any more. */
export const supersededText = (on: string | null, date: (iso: string) => string) => (on ? `Superseded on ${date(on)}: a later amendment replaces this version. It is not sent any more.` : "");

export const PHOTOS_PER_PAGE = 4;

/** Tests in a box each; two boxes fill one results page, so this many pages follow the cover of a sample-wise report. */
export const TESTS_PER_PAGE = 2;

/**
 * Where the report's PDF is drawn. Preview, Print and the PDF button all use this one address (Preview adds `preview=1`: the report as it is
 * saved now, which differs only while an amendment is under way), so they give the same pages: the ACDRI layout of the report's format, never
 * the form on the screen. A report shown as an earlier amendment gives that amendment.
 */
export const reportPdfHref = (id: string, viewingVersion: number | null, preview = false) => {
  const query = [viewingVersion !== null ? `version=${viewingVersion}` : "", preview ? "preview=1" : ""].filter(Boolean).join("&");
  return `/lab/reports/${id}/pdf${query ? `?${query}` : ""}`;
};

/** The same address, asking the browser to save the file instead of showing it. */
export const pdfDownloadHref = (href: string) => `${href}${href.includes("?") ? "&" : "?"}download=1`;

/** The consolidated form lists seven annexures: the sample photo comes ready, the rest are made when somebody ticks them. */
export function checklistAnnexures(): OtherAnnex[] {
  const one = (title: string, included: boolean): OtherAnnex => ({ title, kind: "BOTH", included, photos: [], text: "" });
  return [{ ...one("Test sample photo", true), kind: "PHOTOS" }, ...Array.from({ length: 5 }, () => one("", false))];
}

/**
 * What a report needs when it moves to the other layout: the parts that layout prints but the report never had are made from what it
 * already holds (the consolidated layout's Annexure 1 from the first test box, the sample-wise layout's test box from Annexure 1), and the
 * annexure checklist is added (`checklist`: false leaves the annexures alone, for a report only being shown). Nothing that was typed is removed
 * or changed.
 */
export function withLayoutParts(c: ReportContent, to: ReportFormat, checklist = true): ReportContent {
  if (to === "CONSOLIDATED") {
    const first = c.tests[0];
    const a = c.annex1;
    const empty = !a.testName && !a.date && a.equipment.length === 0 && a.table.rows.length === 0 && a.table.columns.length === 0;
    return {
      ...c,
      annexures: c.annexures.length || !checklist ? c.annexures : checklistAnnexures(),
      annex1: first && empty ? { ...a, date: first.date, testName: first.name, equipment: first.equipment, table: first.table } : a,
    };
  }
  if (c.tests.length) return c;
  const a = c.annex1;
  const name = a.testName || c.testName;
  if (!name && !a.table.rows.length) return c;
  const test: ReportTest = { name, method: c.testStandard, date: a.date, equipment: a.equipment, settings: a.spec, table: a.table, sheetId: null };
  return { ...c, tests: [test] };
}

/**
 * The pages of a report. Sample-wise: the cover and the results page(s). Consolidated: the first page, the first annexure, and each other
 * annexure (photos four to a page, text on one page). The real count is read from the drawn PDF (the route draws again when this is off).
 */
export function reportPageCount(c: ReportContent, format: ReportFormat = "CONSOLIDATED"): number {
  if (format === "SAMPLE_WISE") return 1 + Math.max(1, Math.ceil((c.tests?.length ?? 0) / TESTS_PER_PAGE));
  let pages = 1;
  if (c.annex1Included) pages += 1 + Math.max(0, Math.ceil(c.annex1.setupPhotos.length / PHOTOS_PER_PAGE) - 1);
  for (const a of c.annexures) if (a.included) pages += annexPages(a);
  return pages;
}
export const annexPages = (a: OtherAnnex) => (a.kind === "TEXT" ? 1 : Math.max(1, Math.ceil(a.photos.length / PHOTOS_PER_PAGE)));

/** The list of annexures on the first page, each with its tick: "Annexure 1: equipment used, test specification, test photos". */
export function annexureList(c: ReportContent, atLeast = 0): { no: number; title: string; included: boolean }[] {
  const list: { no: number; title: string; included: boolean }[] = [{ no: 1, title: "Equipment used, test specification, test set-up photo and test observation", included: c.annex1Included }];
  c.annexures.forEach((a, i) => list.push({ no: i + 2, title: a.title || `Annexure ${i + 2}`, included: a.included }));
  // The consolidated form lists a fixed number of annexures; the ones nobody made are listed without a tick.
  for (let no = list.length + 1; no <= atLeast; no++) list.push({ no, title: `Annexure ${no}`, included: false });
  return list;
}

/** The checklist of the consolidated form (a fixed number of lines). */
export const checklistOf = (c: ReportContent) => annexureList(c, CHECKLIST_MIN);

// ---- Sample retention ------------------------------------------------------------------------------------------------------------------

/** The report date plus whole months (a day that does not exist in the later month moves to its last day). YYYY-MM-DD in and out. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export const retentionDueOn = (reportDate: string, months: number) => addMonths(reportDate, Math.max(0, months));

/** A sample is due for disposal on or after its retention date, when it has not been recorded as disposed. */
export const disposalDue = (reportDate: string | null, months: number, today: string, disposed: boolean) => !!reportDate && !disposed && retentionDueOn(reportDate, months) <= today;
