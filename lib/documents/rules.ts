/**
 * Documents and NABL (Module 11): the plain rules. Safe in the browser, the server and the tests.
 */
export const VERSION_STATUSES = ["DRAFT", "CHECKING", "APPROVING", "CURRENT", "SUPERSEDED"] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];
export const VERSION_STATUS_LABEL: Record<VersionStatus, string> = {
  DRAFT: "Draft",
  CHECKING: "Waiting for the HOD's check",
  APPROVING: "Waiting for the Quality Manager",
  CURRENT: "Current",
  SUPERSEDED: "Superseded",
};
export const VERSION_STATUS_TONE: Record<VersionStatus, "plain" | "soon" | "ok" | "cancelled"> = { DRAFT: "plain", CHECKING: "soon", APPROVING: "soon", CURRENT: "ok", SUPERSEDED: "cancelled" };

/** The document types a new ERP starts with (Settings > Documents changes them). */
export const DEFAULT_DOC_TYPES = ["Quality manual", "Procedure", "Work instruction", "Format", "NABL certificate", "ISO certificate", "Calibration certificate", "External document (standard)"] as const;

export const DOC_LIMIT = { number: 60, title: 200, version: 20, note: 1000, stamp: 120, text: 300, name: 200, long: 3000 } as const;

/** "90, 60, 30" as numbers, closest to the end last; or what is wrong with it. */
export function reminderDays(text: string): { ok: true; days: number[] } | { ok: false; message: string } {
  const parts = text.split(",").map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return { ok: false, message: "Please write at least one number of days, for example 90, 60, 30." };
  if (parts.length > 6 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) < 1 || Number(p) > 365)) return { ok: false, message: "Please write up to 6 whole numbers from 1 to 365 with commas between them, for example 90, 60, 30." };
  return { ok: true, days: [...new Set(parts.map(Number))].sort((a, b) => b - a) };
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The reminder that is due with this many days left: the closest number reached. Null when none is reached yet; 0 once the date has passed. */
export function dueReminder(daysLeft: number, days: readonly number[]): number | null {
  if (daysLeft < 0) return 0;
  const reached = days.filter((d) => daysLeft <= d);
  return reached.length ? Math.min(...reached) : null;
}

/** The PDF library's own fonts draw plain Latin letters only: anything else is printed as a dash instead of failing. */
export const latin = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/[^\x20-\x7e\xa0-\xff]/g, "-");
export const isLatin = (s: string) => /^[\x20-\x7e\xa0-\xff‘’“”–—]*$/.test(s);

/** The line at the foot of every page of a copy. */
export const stampLine = (stamp: string, number: string, version: string, status: VersionStatus, day: string) =>
  [stamp.trim(), `${number}, version ${version}${status === "CURRENT" ? "" : ` (${VERSION_STATUS_LABEL[status]})`}`, `Copy taken on ${day}`].filter(Boolean).join("  |  ");
