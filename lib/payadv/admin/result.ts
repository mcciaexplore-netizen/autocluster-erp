/**
 * What every back-office server action returns, and how an error becomes a plain sentence.
 * Pure (no Next.js imports) so it can be used by the actions and unit-tested.
 */
import { z } from "zod";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; message: string };

/** The class the writers throw for anything a person can fix (matched by name so this file needs no database import). */
const isUserFacing = (e: unknown): e is Error => e instanceof Error && e.constructor.name === "UserFacingError";

/** A plain message for the person: our own messages as they are, form errors by their first line, everything else generic. */
export function failureMessage(e: unknown): string {
  if (isUserFacing(e)) return e.message;
  if (e instanceof z.ZodError) return e.issues[0]?.message ?? "Please check the details.";
  const msg = e instanceof Error ? e.message : "";
  if (/already exists|USER_ALREADY_EXISTS/i.test(msg)) return "Someone already uses this email address.";
  return "We couldn't save that right now. Please try again.";
}
