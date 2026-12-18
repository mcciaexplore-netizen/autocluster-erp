/**
 * Request types and their number prefixes (pure).
 *
 * A request number is `<prefix>/<financial year>/<4 digits>`, e.g. CASH/ACME/2026-27/0001. The
 * counter belongs to a SERIES (Payment Advice, Cash Voucher, Refund), not to the prefix, so changing
 * a prefix only changes the numbers issued from then on: the digits carry on counting.
 * A Staff Reimbursement is numbered in the Payment Advice series (online) or the Cash Voucher
 * series (cash), exactly as in the original, so it has no prefix of its own.
 */
import { DEFAULT_REQUEST_TYPE_LABELS, PA_REQUEST_TYPES, type PaRequestType } from "../permissions";

/** The types that have their own number series (and so their own prefix). */
export const SERIES_TYPES = ["PAYMENT_ADVICE", "CASH_VOUCHER", "REFUND"] as const satisfies readonly PaRequestType[];
export const hasOwnSeries = (type: string): boolean => (SERIES_TYPES as readonly string[]).includes(type);

export const MAX_PREFIX_LENGTH = 30;
export const MAX_LABEL_LENGTH = 40;

/** Letters and digits in parts, parts joined by "/" or "-". e.g. ACME, CASH/ACME, REF-2. */
const PREFIX_RE = /^[A-Z0-9]+(?:[/-][A-Z0-9]+)*$/;

export const cleanSerialPrefix = (raw: string): string => raw.trim().toUpperCase().replace(/\s+/g, "");

export function serialPrefixProblem(raw: string): string | null {
  const p = cleanSerialPrefix(raw);
  if (!p) return "Please enter the number prefix, e.g. CASH/ACME.";
  if (p.length > MAX_PREFIX_LENGTH) return `Keep the number prefix under ${MAX_PREFIX_LENGTH} characters.`;
  if (!PREFIX_RE.test(p)) return "Use only letters, digits and the signs / and -, e.g. CASH/ACME.";
  return null;
}

/** "CASH/ACME", "2026-27", 1 -> "CASH/ACME/2026-27/0001" */
export function previewSerial(prefix: string, financialYear: string, n = 1): string {
  return `${cleanSerialPrefix(prefix) || "PREFIX"}/${financialYear}/${String(n).padStart(4, "0")}`;
}

/** Indian financial year (April to March) of an instant, read in India time: 2026-11-18 -> "2026-27". */
export function istFinancialYear(now: Date): string {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export interface RequestTypeEdit {
  type: string;
  label: string;
  enabled: boolean;
  serialPrefix: string;
}

export interface CleanRequestType extends RequestTypeEdit {
  label: string;
  serialPrefix: string;
}

/**
 * Checks the whole form at once and returns the cleaned rows, or the first problem in plain words.
 * `current` is what is saved now (a Reimbursement keeps its stored prefix: it has no series of its own).
 */
export function validateRequestTypeEdits(edits: RequestTypeEdit[], current: RequestTypeEdit[]): { ok: true; rows: CleanRequestType[] } | { ok: false; message: string } {
  const rows: CleanRequestType[] = [];
  const seen = new Set<string>();
  for (const e of edits) {
    if (!(PA_REQUEST_TYPES as readonly string[]).includes(e.type)) return { ok: false, message: "Please choose a request type from the list." };
    if (seen.has(e.type)) return { ok: false, message: "A request type appears twice. Please refresh the page." };
    seen.add(e.type);
    const was = current.find((c) => c.type === e.type);
    if (!was) return { ok: false, message: "This request type could not be found. Please refresh the page." };
    const label = e.label.trim().replace(/\s+/g, " ");
    const fallback = DEFAULT_REQUEST_TYPE_LABELS[e.type as PaRequestType];
    if (label.length < 2) return { ok: false, message: `Please enter a name for ${fallback}.` };
    if (label.length > MAX_LABEL_LENGTH) return { ok: false, message: `Keep the name of ${fallback} under ${MAX_LABEL_LENGTH} characters.` };
    let serialPrefix = was.serialPrefix;
    if (hasOwnSeries(e.type)) {
      const problem = serialPrefixProblem(e.serialPrefix);
      if (problem) return { ok: false, message: `${label}: ${problem}` };
      serialPrefix = cleanSerialPrefix(e.serialPrefix);
    }
    rows.push({ type: e.type, label, enabled: e.enabled, serialPrefix });
  }
  // Types the form did not send keep their saved values (and still count for the checks below).
  for (const c of current) if (!seen.has(c.type)) rows.push({ ...c });
  const labels = new Set<string>();
  for (const r of rows) {
    const k = r.label.toLowerCase();
    if (labels.has(k)) return { ok: false, message: `Two request types are called "${r.label}". Give each a different name.` };
    labels.add(k);
  }
  if (!rows.some((r) => r.enabled)) return { ok: false, message: "Keep at least one request type switched on, or nobody can submit anything." };
  const prefixes = new Map<string, string>();
  for (const r of rows.filter((x) => hasOwnSeries(x.type))) {
    const other = prefixes.get(r.serialPrefix);
    if (other) return { ok: false, message: `${other} and ${r.label} would use the same number prefix (${r.serialPrefix}). Give each its own.` };
    prefixes.set(r.serialPrefix, r.label);
  }
  return { ok: true, rows };
}
