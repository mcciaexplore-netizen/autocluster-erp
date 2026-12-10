/** The audit log screen's filters (pure): read from the address bar, never trusted. */

export const AUDIT_PAGE_SIZE = 50;

export interface AuditFilters {
  /** YYYY-MM-DD, India date. */
  from?: string;
  to?: string;
  action?: string;
  actor?: string;
  serial?: string;
  /** 1-based. */
  page: number;
}

const one = (sp: Record<string, string | string[] | undefined>, k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");

/** True for a real calendar date written as YYYY-MM-DD. */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function auditFiltersFromParams(sp: Record<string, string | string[] | undefined>): AuditFilters {
  const from = one(sp, "from");
  const to = one(sp, "to");
  const page = Number(one(sp, "page"));
  return {
    from: isIsoDate(from) ? from : undefined,
    to: isIsoDate(to) ? to : undefined,
    action: one(sp, "action").slice(0, 80) || undefined,
    actor: one(sp, "actor").slice(0, 80) || undefined,
    serial: one(sp, "serial").slice(0, 60) || undefined,
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
  };
}

/** The same filters as a query string (for the Previous / Next links). */
export function auditQuery(f: AuditFilters, page: number): string {
  const q = new URLSearchParams();
  for (const k of ["from", "to", "action", "actor", "serial"] as const) if (f[k]) q.set(k, f[k]!);
  if (page > 1) q.set("page", String(page));
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Escapes % _ and \ so a typed word is matched literally by ILIKE. */
export const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** "SENT_BACK" -> "Sent back" */
export function actionLabel(action: string): string {
  const s = action.toLowerCase().replace(/_/g, " ").replace(/\berp\b/g, "ERP");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A short plain-text summary of the `details` of an audit row, never longer than `max` characters. */
export function summarizeDetails(details: unknown, max = 160): string {
  if (details == null) return "";
  let text: string;
  if (typeof details === "string") text = details;
  else if (typeof details === "object" && !Array.isArray(details)) {
    text = Object.entries(details as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`)
      .join("; ");
  } else text = JSON.stringify(details);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
