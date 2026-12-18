/** People of an organisation (pure): cleaning what was typed and the rules a set of roles must meet. */

/** The seeded system role that holds every permission (also defined in ./roles; repeated so this file stays import-free). */
const ADMIN_ROLE_KEY = "ORG_ADMIN";

export interface RoleLite {
  id: string;
  /** Stable key of a seeded role (null for a role the organisation made). Optional so callers that don't know it still work. */
  key?: string | null;
  name: string;
  permissions: readonly string[];
  /** "branch" / "department" / null. */
  dashboardScope: string | null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE = /^[6-9]\d{9}$/;

export class FieldProblem extends Error {}

export function cleanPersonName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 2) throw new FieldProblem("Please enter the full name.");
  if (name.length > 80) throw new FieldProblem("Keep the name under 80 characters.");
  return name;
}

export function cleanPersonEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!email || !EMAIL.test(email)) throw new FieldProblem("This email address doesn't look right, e.g. name@company.com.");
  if (email.length > 200) throw new FieldProblem("Keep the email address under 200 characters.");
  return email;
}

/** A 10-digit Indian mobile (a leading 91 is dropped), or null when left empty. */
export function cleanPersonMobile(raw: string | null | undefined): string | null {
  const mobile = (raw ?? "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  if (!mobile) return null;
  if (!MOBILE.test(mobile)) throw new FieldProblem("Enter a 10-digit mobile number, e.g. 98220 12345.");
  return mobile;
}

export interface RoleChoice {
  roleIds: readonly string[];
  authorityId?: string | null;
  /** roleId -> exact branch / department name for roles whose dashboard scope is branch / department. */
  scopes?: Readonly<Record<string, string>>;
}

/** A role that makes the person act as a Recommending Authority needs them linked to one. The Organisation Administrator role holds every permission, but that doesn't make its holder an authority. */
export function roleNeedsAuthorityLink(r: Pick<RoleLite, "key" | "permissions">): boolean {
  return r.key !== ADMIN_ROLE_KEY && r.permissions.includes("authority.act");
}

/**
 * The rules for the roles given to one person, against the roles of THEIR organisation:
 * every role must belong to it, at least one is chosen, a branch / department role names which one,
 * and a Recommending Authority role needs the person linked to an authority.
 * Returns the chosen roles, or the first problem in plain words.
 */
export function checkRoleChoice(orgRoles: readonly RoleLite[], c: RoleChoice): { ok: true; chosen: RoleLite[] } | { ok: false; message: string } {
  const ids = [...new Set(c.roleIds)];
  if (!ids.length) return { ok: false, message: "Please choose at least one role." };
  const chosen: RoleLite[] = [];
  for (const id of ids) {
    const role = orgRoles.find((r) => r.id === id);
    if (!role) return { ok: false, message: "One of the roles could not be found. Please refresh the page and choose again." };
    chosen.push(role);
  }
  for (const r of chosen) {
    if (r.dashboardScope && !c.scopes?.[r.id]?.trim()) return { ok: false, message: `Please choose the ${r.dashboardScope} for the role "${r.name}".` };
    if (roleNeedsAuthorityLink(r) && !c.authorityId) return { ok: false, message: `The role "${r.name}" needs the person to be linked to a Recommending Authority.` };
  }
  return { ok: true, chosen };
}
