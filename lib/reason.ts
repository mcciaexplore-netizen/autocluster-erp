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

export const CHANGE_QUESTION = "Why are you making this change?";
const QUESTIONS: [RegExp, string][] = [
  [/^approve\b/i, "Why are you approving this?"],
  [/^reject\b/i, "Why are you rejecting this?"],
  [/^withdraw\b/i, "Why are you withdrawing this?"],
  [/^send back\b/i, "What is wrong with it?"],
  [/^(send for approval|ask\b)/i, "Why are you asking for this?"],
];
/** The question over the reason box, suited to the button it goes with (Issue #134): the usual one where something really is being changed. */
export const reasonQuestion = (button?: string | null): string => QUESTIONS.find(([re]) => re.test((button ?? "").trim()))?.[1] ?? CHANGE_QUESTION;

/** "Changed who approves X. Reason: ..." for the Activity log. */
export const withReason = (summary: string, reason: string): string => `${summary.replace(/\s+$/, "")} Reason: ${reason}`;
