/**
 * "Give ERP access to the people in HR Studio": which HR Studio employees get an ERP person, and of what kind. Pure (no database, no HR Studio
 * code), so the rules can be tested alone; lib/hr-link/erp-access.ts does the writing.
 *
 * HR Studio is the master list of people. Every other module knows people through an ERP person: a team member (CRM assignee, Planning operator) with an
 * app user (Attendance, sign-in). For each HR Studio employee:
 *   - already has an ERP record (matched by the same email, or a name only one person has): left exactly as it is, never changed, never doubled;
 *   - not Active in HR Studio: skipped (people who left or are on notice get no new access);
 *   - an ERP person with the same name exists but could not be matched safely, or two employees share a name: skipped, so nobody is doubled by mistake;
 *   - has an email nobody in ERP uses: "signin": team member + app user + a sign-in with a temporary password (shown once) and the Staff role;
 *   - has no usable email (the website lists a shared department mailbox for them, which HR Studio does not keep): "name-only": team member + app user
 *     that cannot sign in. They are in the lists; an Admin switches on their sign-in later in Settings > Users, once they have their own email;
 *   - the email is already used by someone else in ERP: skipped.
 * Nothing invents an email or shares one login between people.
 */
import { linkPeople, normName, type ErpLogin, type ErpTeamMember } from "./hub-rules";
import { normEmail } from "./rules";

export interface AccessEmployee {
  id: string;
  name: string;
  email: string;
  /** HR Studio's "contact" field. */
  phone: string;
  status: string;
}

export interface ErpPeopleSnapshot {
  logins: readonly ErpLogin[];
  team: readonly ErpTeamMember[];
  /** Every email an ERP login or a sign-in account already uses, normalised (see normEmail). */
  emailsInUse: ReadonlySet<string>;
}

export type SkipReason = "inactive" | "email-in-use" | "name-in-use" | "duplicate-email";

export interface AccessItem {
  employeeId: string;
  name: string;
  /** The sign-in email; null for a name-only person. */
  email: string | null;
  /** A valid 10-digit Indian mobile number, or null (a landline or anything else is left out, not refused). */
  mobile: string | null;
  kind: "signin" | "name-only";
}

export interface AccessSkip {
  employeeId: string;
  name: string;
  reason: SkipReason;
  message: string;
}

export interface AccessPlan {
  create: AccessItem[];
  /** Employees that already have an ERP record: untouched. */
  alreadyThere: number;
  skipped: AccessSkip[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A 10-digit mobile number (Indian rule of the Users page: starts 6-9; a leading 91 is dropped) or null. */
export function cleanMobile(phone: string | null | undefined): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function planAccess(employees: readonly AccessEmployee[], erp: ErpPeopleSnapshot): AccessPlan {
  const linked = linkPeople(
    employees.map((e) => ({ id: e.id, name: e.name, email: e.email })),
    erp.logins,
    erp.team,
  );
  const linkOf = new Map(linked.links.map((l) => [l.employeeId, l]));
  const namesInErp = new Set([...erp.logins.map((l) => normName(l.name)), ...erp.team.map((t) => normName(t.name))].filter(Boolean));
  const plannedNames = new Set<string>();
  const plannedEmails = new Set<string>();
  const plan: AccessPlan = { create: [], alreadyThere: 0, skipped: [] };

  for (const e of employees) {
    const name = e.name.trim().replace(/\s+/g, " ");
    const link = linkOf.get(e.id);
    if (link?.login || link?.teamMember) {
      plan.alreadyThere++;
      continue;
    }
    const skip = (reason: SkipReason, message: string) => plan.skipped.push({ employeeId: e.id, name, reason, message });
    if (!/^active$/i.test(e.status.trim())) {
      skip("inactive", `Not active in HR Studio (${e.status.trim() || "no status"}).`);
      continue;
    }
    const key = normName(name);
    if (name.length < 2) {
      skip("name-in-use", "The name is too short.");
      continue;
    }
    if (namesInErp.has(key) || plannedNames.has(key)) {
      skip("name-in-use", "An ERP person (or another HR Studio employee) already has this name and could not be matched safely: add them by hand in Settings > Users.");
      continue;
    }
    const email = normEmail(e.email);
    let kind: AccessItem["kind"] = "name-only";
    if (email && EMAIL_RE.test(email)) {
      if (erp.emailsInUse.has(email)) {
        skip("email-in-use", `The email ${email} is already used by someone in ERP.`);
        continue;
      }
      if (plannedEmails.has(email)) {
        skip("duplicate-email", `Another HR Studio employee has the email ${email}.`);
        continue;
      }
      kind = "signin";
      plannedEmails.add(email);
    }
    plannedNames.add(key);
    plan.create.push({ employeeId: e.id, name, email: kind === "signin" ? email : null, mobile: cleanMobile(e.phone), kind });
  }
  return plan;
}

export interface CredentialRow {
  name: string;
  email: string;
  role: string;
  tempPassword: string;
}

/** The list the Admin hands out, as CSV for a spreadsheet. Cells that a spreadsheet would run as a formula get a leading apostrophe. */
export function credentialsCsv(rows: readonly CredentialRow[]): string {
  const cell = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return ["Name,Sign-in email,Temporary password,Role", ...rows.map((r) => [r.name, r.email, r.tempPassword, r.role].map(cell).join(","))].join("\r\n") + "\r\n";
}
