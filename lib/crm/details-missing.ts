/**
 * "Details missing": enquiries that came in through the website or an Excel import may not have a mobile number, an email address or a
 * department (those routes stay flexible), so the screens mark them until staff complete the details. The staff forms (the full enquiry
 * form and quick add) never save an enquiry without them. Plain functions: safe in the browser, the server and the tests.
 */

export interface DetailsToCheck {
  phone: string | null | undefined;
  email: string | null | undefined;
  /** The department codes of the enquiry. */
  depts: readonly string[];
}

/** What is missing, in plain words (empty when the enquiry is complete). */
export function missingDetails(l: DetailsToCheck): string[] {
  const out: string[] = [];
  if (!l.phone?.trim()) out.push("mobile number");
  if (!l.email?.trim()) out.push("email address");
  if (!l.depts.length) out.push("department");
  return out;
}

/** "Details missing: mobile number and department." (or an empty string when nothing is missing). */
export function detailsMissingText(missing: readonly string[]): string {
  if (!missing.length) return "";
  const list = missing.length > 1 ? `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}` : missing[0];
  return `Details missing: ${list}.`;
}

/** What a contact person lacks (the contact form needs both, but a contact made from a website or imported enquiry may have only one). */
export function missingContactDetails(c: { phones: readonly { number: string; kind: string }[]; emails: readonly { email: string }[] }): string[] {
  const out: string[] = [];
  if (!c.phones.some((p) => p.kind === "MOBILE" && p.number.trim())) out.push("mobile number");
  if (!c.emails.some((e) => e.email.trim())) out.push("email address");
  return out;
}
