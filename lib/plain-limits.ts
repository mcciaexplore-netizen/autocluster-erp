/**
 * Plain words for a text that is too long (issue #38). Most forms and actions limit what can be typed (a title 200 letters, a company
 * name 200, details 5,000...). When a limit is hit without its own message, zod's English says "Too big: expected string to have
 * <=200 characters", which means nothing to office staff. This turns it into "Please keep the company name to 200 letters or fewer."
 * A schema that gives its own message keeps it.
 *
 * Imported for its effect by the shared guard (every server action) and by the enquiry form's rules (the browser), so the same words
 * show on the form and from the server. No server-only imports: it runs in the browser too.
 */
import { z } from "zod";

const KNOWN: Record<string, string> = {
  title: "the title",
  companyName: "the company name",
  contactName: "the contact person's name",
  notes: "the details",
  description: "the description",
  note: "the note",
  reason: "the reason",
  email: "the email address",
  phone: "the mobile number",
  name: "the name",
  designation: "the designation",
  city: "the city",
  mcciaMembershipId: "the membership ID",
  lostNote: "the note",
  sourceOtherReason: "the reason",
  customerTypeOther: "what the customer is",
  addressLine1: "the first address line",
  addressLine2: "the second address line",
};

/** "addressLine1" becomes "address line 1"; a number in the path (an item of a list) is skipped. */
export function fieldWords(path: readonly PropertyKey[] | undefined): string {
  const last = [...(path ?? [])].reverse().find((p) => typeof p === "string") as string | undefined;
  if (!last) return "this text";
  return KNOWN[last] ?? `the ${last.replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase()}`;
}

/** The sentence for a limit. `max` is the most letters (or items) allowed. */
export function tooLongMessage(path: readonly PropertyKey[] | undefined, max: number, what: "letters" | "items" = "letters"): string {
  return `Please keep ${fieldWords(path)} to ${max.toLocaleString("en-IN")} ${what} or fewer.`;
}

z.config({
  customError: (iss) => {
    if (iss.code === "too_big" && (iss.origin === "string" || iss.origin === "array") && typeof iss.maximum === "number") {
      return tooLongMessage(iss.path, iss.maximum, iss.origin === "array" ? "items" : "letters");
    }
    return undefined; // every other message stays as zod or the schema says it
  },
});
