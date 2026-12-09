/**
 * The pure matching rules behind the submitter's autofill on the request forms: which staff member
 * a typed name belongs to, and what to do to a field when its source changes ("replace our own stale
 * autofill, never touch a manual edit"). No database and no React: the forms feed these the
 * organisation's own roster, branches and departments.
 */

// ---------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------

/** Case-insensitive, tolerant of leading/trailing and doubled whitespace ("RAJNIKANT  GAIKWAD" = "Rajnikant Gaikwad"). */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Resolves a name to a staff email by looking it up in the organisation's roster (the single source of
 * truth for staff emails). Returns null (not an error) for no match, or when the matched person has no email.
 */
export function resolveStaffEmailByName(rows: readonly { fullName: string; email: string | null }[], name: string): string | null {
  const target = normalizeName(name);
  if (!target) return null;
  const match = rows.find((row) => normalizeName(row.fullName) === target);
  return match?.email ?? null;
}

// ---------------------------------------------------------------------------------------------
// Fill / clear decisions
// ---------------------------------------------------------------------------------------------

export type FieldAutoFillAction = { type: "fill"; value: string } | { type: "clear" } | { type: "none" };

/**
 * The shared "replace our own stale autofill, preserve manual edits" rule (payee fields, submitter
 * department and branch). `lastAutoFilledValue` is what this logic set on the previous call (null if never).
 */
export function resolveSourceFieldAutoFill(sourceValue: string, currentValue: string, lastAutoFilledValue: string | null): FieldAutoFillAction {
  const isEmpty = currentValue === "";
  const isOurOwnStaleFill = !isEmpty && currentValue === lastAutoFilledValue;

  if (!isEmpty && !isOurOwnStaleFill) {
    // A manual edit, or a value already on the form for a reason of its own (e.g. a resubmit prefill): never touch it.
    return { type: "none" };
  }

  if (sourceValue) return { type: "fill", value: sourceValue };
  // The source is empty: clear a stale autofill from before, but do nothing to a target that is already empty.
  return isOurOwnStaleFill ? { type: "clear" } : { type: "none" };
}

export type EmailAutoFillAction = { type: "fill"; email: string } | { type: "clear" } | { type: "none" };

/**
 * What (if anything) to do to "Your Email" when the matched staff member changes. A field holding
 * exactly `lastAutoFilledEmail` is our own stale fill, safe to replace; anything else is left alone.
 */
export function resolveAutoFillEmail(staff: { email: string | null } | null, currentEmail: string, lastAutoFilledEmail: string | null): EmailAutoFillAction {
  const isEmpty = currentEmail === "";
  const isOurOwnStaleFill = !isEmpty && currentEmail === lastAutoFilledEmail;

  if (!isEmpty && !isOurOwnStaleFill) return { type: "none" };

  const staffEmail = staff?.email ?? null;
  if (staffEmail) return { type: "fill", email: staffEmail };
  return isOurOwnStaleFill ? { type: "clear" } : { type: "none" };
}

// ---------------------------------------------------------------------------------------------
// Department and branch of a known person
// ---------------------------------------------------------------------------------------------

/** The sentinel option of the department dropdown that lets the person type their own department. */
export const OTHERS_DEPARTMENT_OPTION = "OTHERS";

/**
 * Maps a stored department name onto the form's two fields: the dropdown option and the stored text. A
 * department that is not in the organisation's list becomes the "OTHERS" option with the name as free text.
 */
export function resolveStaffDepartment(department: string | null, departments: readonly string[]) {
  if (!department) return null;
  const option = departments.find((item) => item !== OTHERS_DEPARTMENT_OPTION && item === department) ?? OTHERS_DEPARTMENT_OPTION;
  return {
    option,
    submittedByDepartment: option === OTHERS_DEPARTMENT_OPTION ? department : option,
  };
}

/** The branch, only if it is still one of the organisation's branches. */
export function resolveStaffBranch(branch: string | null, branches: readonly string[]): string | null {
  return branches.find((option) => option === branch) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Starting values of a new form
// ---------------------------------------------------------------------------------------------

/** The "Submitter details" fields a form can start with. Only keys with a real value are present. */
export interface SubmitterPrefill {
  submittedByName?: string;
  submittedByEmail?: string;
  submittedByDepartment?: string;
  branch?: string;
  recommendingAuthorityId?: string;
}

/**
 * Starting values for the Submitter section of a NEW form, for the person who is signed in.
 * - Name, email: the latest earlier submission's name, else the account name; the email is always the login email.
 * - Department, branch, recommending authority: the latest earlier submission's, each only if still valid
 *   (the branch is still one of the organisation's branches, the authority is still active). Anything stale is
 *   left out so the person chooses, exactly as an empty form would.
 * `last` is the person's latest earlier submission, found by the login email alone (never by name).
 */
export function buildSubmitterPrefill(input: {
  account: { fullName: string; email: string | null };
  last: { name: string | null; department: string | null; branch: string | null; authorityId: string | null; authorityActive: boolean | null } | null;
  branches: readonly string[];
}): SubmitterPrefill | undefined {
  const email = input.account.email?.trim();
  if (!email) return undefined;
  const { last } = input;
  const prefill: SubmitterPrefill = {
    submittedByName: last?.name?.trim() || input.account.fullName.trim(),
    submittedByEmail: email,
  };
  const department = last?.department?.trim();
  if (department) prefill.submittedByDepartment = department;
  const branch = input.branches.find((option) => option === last?.branch);
  if (branch) prefill.branch = branch;
  if (last?.authorityId && last.authorityActive) prefill.recommendingAuthorityId = last.authorityId;
  return prefill;
}
