/**
 * A reason on every edit, cancellation and backdated change (ACDRI's "rules that apply everywhere"). The reason is typed by the
 * person, checked here, and kept in the Activity log next to what changed (so the History pop-up shows it).
 * Plain functions: safe in the browser, the server and the tests.
 */
export const REASON_MIN = 5;
export const REASON_MAX = 500;
export const REASON_ASK = `Please write why, in at least ${REASON_MIN} letters. It is kept in the history.`;

export type ReasonResult = { ok: true; reason: string } | { ok: false; message: string };

/** The reason, trimmed and with its spaces tidied; or what to tell the person. */
export function cleanReason(v: unknown): ReasonResult {
  const reason = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  if (reason.length < REASON_MIN) return { ok: false, message: REASON_ASK };
  if (reason.length > REASON_MAX) return { ok: false, message: `Please keep the reason under ${REASON_MAX} characters.` };
  return { ok: true, reason };
}

/**
 * For the few records that ask for a reason only when somebody already there is changed or removed (a department's head and Assistant
 * Managers, its alternate authorised signatory): `needed` false gives back whatever proper reason was typed, or null for none.
 */
export function reasonIfNeeded(needed: boolean, v: unknown): { ok: true; reason: string | null } | { ok: false; message: string } {
  const r = cleanReason(v);
  return r.ok || needed ? r : { ok: true, reason: null };
}

/** "Changed who approves X. Reason: ..." for the Activity log. */
export const withReason = (summary: string, reason: string | null): string => (reason ? `${summary.replace(/\s+$/, "")} Reason: ${reason}` : summary);
