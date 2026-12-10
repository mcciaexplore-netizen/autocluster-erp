/**
 * Putting people who ALREADY have an ERP sign-in into an organisation (pure). Only the platform
 * administrator does this; the roles that can be given here are the plain ones, and the rest is
 * refined afterwards under People.
 */
import { roleNeedsAuthorityLink, type RoleLite } from "./members";

/** People shown in the picker at once (search to narrow down). */
export const ENROL_PICKER_LIMIT = 50;
/** Members listed on the organisation page at once. */
export const ENROL_MEMBER_LIST_LIMIT = 100;
/** Most people one "add the people I ticked" request may name. */
export const ENROL_MAX_IDS = 500;

export interface EnrolFilters {
  q?: string;
}

export function enrolFiltersFromParams(sp: Record<string, string | string[] | undefined>): EnrolFilters {
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  return { q: q || undefined };
}

/** Why this role can't be given to many people at once from here, or null when it can. */
export function enrolRoleProblem(r: Pick<RoleLite, "key" | "name" | "permissions" | "dashboardScope">): string | null {
  if (r.dashboardScope) return `The role "${r.name}" is limited to one ${r.dashboardScope}, so it is chosen for each person under People instead.`;
  if (roleNeedsAuthorityLink(r)) return `The role "${r.name}" needs each person linked to a Recommending Authority, so it is given under People instead.`;
  return null;
}

/** The role chosen to start with: the organisation's Employee role when it can be used, otherwise the first usable one. */
export function defaultEnrolRoleId(roles: readonly (Pick<RoleLite, "id" | "key">)[]): string | null {
  return (roles.find((r) => r.key === "EMPLOYEE") ?? roles[0])?.id ?? null;
}

export interface EnrolOutcome {
  enrolled: number;
  reactivated: number;
  skipped: { name: string; reason: string }[];
}

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** One plain sentence about what happened, for the message after "Add". */
export function enrolMessage(r: EnrolOutcome, roleName: string): string {
  const parts: string[] = [];
  parts.push(r.enrolled ? `${people(r.enrolled)} added as ${roleName}${r.reactivated ? ` (${r.reactivated} switched back on)` : ""}.` : "Nobody was added.");
  const reasons = new Map<string, number>();
  for (const s of r.skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
  for (const [reason, n] of reasons) parts.push(`${n} skipped: ${reason}.`);
  return parts.join(" ");
}

/** What the "add everyone" confirmation says. `elsewhere` = how many of them already belong to another organisation. */
export function enrolEveryoneText(orgName: string, roleName: string, count: number, elsewhere: number): string {
  const base = `${people(count)} will be added to ${orgName} as ${roleName}. Their ERP roles, passwords and other details stay exactly as they are.`;
  const multi = elsewhere
    ? ` ${elsewhere === 1 ? "One of them already belongs" : `${elsewhere} of them already belong`} to another organisation. They stay there too and can switch between organisations.`
    : "";
  return `${base}${multi} You can change anyone's role afterwards under People.`;
}
