/**
 * The pure rules of the "ERP modules" overview in HR Studio (no database, no HR Studio code), so they can be tested alone.
 *
 * HR Studio holds the employee master. The ERP1 modules each know the same people under their own record: the ERP login (Attendance, Recruitment,
 * Settings) and the team member (CRM assignee, Planning operator). This file decides which ERP records belong to which HR Studio employee.
 */
import { normEmail } from "./rules";

export interface HrPerson {
  id: string;
  name: string;
  email?: string | null;
}
export interface ErpLogin {
  id: string;
  name: string;
  email: string;
  teamMemberId: string | null;
  active: boolean;
}
export interface ErpTeamMember {
  id: string;
  name: string;
  email: string;
}
export interface PersonLink {
  employeeId: string;
  login: ErpLogin | null;
  teamMember: ErpTeamMember | null;
  /** How the ERP record was found: the same email, or the same (unique) name. */
  by: "email" | "name" | null;
}

/** Names are compared without case, dots, commas and extra spaces ("Dr. A.  Kulkarni" and "dr a kulkarni" are one name). */
export const normName = (value: string | null | undefined) =>
  (value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Records grouped by a key; keys that are empty are left out. */
function group<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (!k) continue;
    out.set(k, [...(out.get(k) ?? []), item]);
  }
  return out;
}

/**
 * Ties each HR Studio employee to its ERP login and team member.
 *  1. The same email (case and spaces ignored) wins: it is what HR Studio, Attendance and the sign-in already use to recognise a person.
 *  2. Otherwise the same name, but only when that name is unique on BOTH sides, so two different people with a common name are never joined.
 * An ERP record is given to one employee only. `unlinkedLogins` and `unlinkedTeamMembers` are the ERP people nobody in HR Studio claims.
 */
export function linkPeople(
  employees: readonly HrPerson[],
  logins: readonly ErpLogin[],
  teamMembers: readonly ErpTeamMember[],
): { links: PersonLink[]; unlinkedLogins: ErpLogin[]; unlinkedTeamMembers: ErpTeamMember[] } {
  const loginByEmail = group(logins, (l) => normEmail(l.email));
  const loginByName = group(logins, (l) => normName(l.name));
  const tmByEmail = group(teamMembers, (t) => normEmail(t.email));
  const tmByName = group(teamMembers, (t) => normName(t.name));
  const tmById = new Map(teamMembers.map((t) => [t.id, t]));
  const employeeNames = group(employees, (e) => normName(e.name));

  const takenLogins = new Set<string>();
  const takenTeam = new Set<string>();
  const one = <T extends { id: string }>(list: T[] | undefined, taken: Set<string>): T | null => {
    const free = (list ?? []).filter((x) => !taken.has(x.id));
    return free.length === 1 ? free[0] : null;
  };

  const links: PersonLink[] = employees.map((e) => {
    const email = normEmail(e.email);
    const name = normName(e.name);
    // The name counts only when no other employee shares it.
    const nameOk = !!name && (employeeNames.get(name)?.length ?? 0) === 1;
    let by: PersonLink["by"] = null;
    let login = email ? one(loginByEmail.get(email), takenLogins) : null;
    if (login) by = "email";
    else if (nameOk) {
      const l = loginByName.get(name);
      if (l && l.length === 1 && !takenLogins.has(l[0].id)) {
        login = l[0];
        by = "name";
      }
    }
    if (login) takenLogins.add(login.id);

    let teamMember: ErpTeamMember | null = login?.teamMemberId ? (tmById.get(login.teamMemberId) ?? null) : null;
    if (!teamMember && email) {
      teamMember = one(tmByEmail.get(email), takenTeam);
      if (teamMember && !by) by = "email";
    }
    if (!teamMember && nameOk) {
      const t = tmByName.get(name);
      if (t && t.length === 1 && !takenTeam.has(t[0].id)) {
        teamMember = t[0];
        if (!by) by = "name";
      }
    }
    if (teamMember) takenTeam.add(teamMember.id);
    return { employeeId: e.id, login, teamMember, by };
  });

  // A team member that belongs to a login is that login's other half (the same person): it is listed once, as the login, never twice.
  const ownedByLogin = new Set(logins.map((l) => l.teamMemberId).filter((id): id is string => !!id));
  return {
    links,
    unlinkedLogins: logins.filter((l) => l.active && !takenLogins.has(l.id) && !(l.teamMemberId && takenTeam.has(l.teamMemberId))),
    unlinkedTeamMembers: teamMembers.filter((t) => !takenTeam.has(t.id) && !ownedByLogin.has(t.id)),
  };
}

/** How many people on one line of the Attendance "today" board the overview counts: everyone except the accounts kept out of HR ("Not an employee"). */
export function countedOnBoard(people: readonly { id: string }[], keptOut: ReadonlySet<string>): number {
  return people.filter((p) => !keptOut.has(p.id)).length;
}

/** "3 of 42" style share, never dividing by zero. */
export const share = (part: number, whole: number) => (whole > 0 ? `${part} of ${whole}` : "0");

/** Hours with one decimal, for the "logged this month" column. */
export const hoursLabel = (hours: number) => (Number.isFinite(hours) && hours > 0 ? `${Math.round(hours * 10) / 10} h` : "0 h");
