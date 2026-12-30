/**
 * The organisation (Foundation): who heads each department and who its Assistant Managers are, the AGM and the MD, the approval
 * table, and the emergency goods receipt limit. Every writer here only checks and saves; the server actions (lib/actions/org.ts) check
 * the permission, ask for the reason and write the Activity log, using the summary these return.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { APPROVAL_RULES, cleanTokens, fixedFinalProblem, isApproverToken, isRequesterToken, tokenLabel, type Directory } from "../lib/org/approval-table";
import { ACDRI_DEPARTMENTS } from "../lib/org/departments";
import { deptPeopleNeedReason, leadersNeedReason, placeNeedsReason } from "../lib/org/dept-people";
import { EMERGENCY_LIMIT_MAX, EMERGENCY_LIMIT_PROBLEM } from "../lib/org/limits";
import { reasonIfNeeded } from "../lib/reason";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { appUsers, approvalRules, departments, deptPeople, orgLeaders, roles, settings, userDepartments, userRoles } from "./schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LEADER_POSITIONS = ["AGM", "MD"] as const;
/** The "HR & Admin head" is kept in the same table as the AGM and MD (org_leaders) under this position; one person at most. */
export const HR_ADMIN_HEAD_POSITION = "HR_ADMIN";
export type LeaderPosition = (typeof LEADER_POSITIONS)[number];
export const MAX_LEADERS = 3;
export { EMERGENCY_LIMIT_MAX };

/**
 * Makes sure ACDRI's departments and the 23 approval rows exist (never changes ones that are there). Used by the demo seed and
 * the tests; a real database gets the same from db/manual/2026-12-foundation.sql. The 13 authority levels are roles: ensureDefaultRoles.
 */
export async function ensureFoundation(db: DB | Tx): Promise<{ departmentsAdded: number; rulesAdded: number }> {
  const have = await db.select({ code: departments.code, name: departments.name }).from(departments);
  const codes = new Set(have.map((d) => d.code));
  const names = new Set(have.map((d) => d.name.toLowerCase()));
  const add = ACDRI_DEPARTMENTS.filter((d) => !codes.has(d.code) && !names.has(d.name.toLowerCase()) && !(d.sameAs && codes.has(d.sameAs)));
  if (add.length) {
    await db.insert(departments).values(add.map((d) => ({ code: d.code, name: d.name, description: d.description, sortOrder: d.sortOrder, isLab: d.isLab, isActive: true })));
  }
  const haveRules = new Set((await db.select({ key: approvalRules.key }).from(approvalRules)).map((r) => r.key));
  const rules = APPROVAL_RULES.filter((r) => !haveRules.has(r.key));
  if (rules.length) {
    await db.insert(approvalRules).values(rules.map((r) => ({ key: r.key, sortNo: r.no, action: r.action, requestedBy: r.requestedBy, firstApprovers: r.first, finalApprovers: r.final, note: r.note })));
  }
  return { departmentsAdded: add.length, rulesAdded: rules.length };
}

/** The people a person may be picked from: signed-in-able and not deactivated, by name. */
export async function peopleToPick(db: DB | Tx): Promise<{ id: string; name: string }[]> {
  const rows = await db.select({ id: appUsers.id, name: appUsers.fullName }).from(appUsers).where(and(isNull(appUsers.deactivatedAt), eq(appUsers.canSignIn, true))).orderBy(asc(appUsers.fullName));
  return rows;
}

/** Who is who, for resolving an approval step (lib/org/approval-table.ts resolveApprovers). Active people only. */
export async function loadDirectory(db: DB | Tx): Promise<Directory> {
  const group = <K extends string | number>(rows: { key: K; userId: string }[]): Map<K, string[]> => {
    const m = new Map<K, string[]>();
    for (const r of rows) m.set(r.key, [...(m.get(r.key) ?? []), r.userId]);
    return m;
  };
  const active = isNull(appUsers.deactivatedAt);

  const held = await db
    .select({ level: roles.authorityLevel, userId: userRoles.userId })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .innerJoin(appUsers, eq(appUsers.id, userRoles.userId))
    .where(and(sql`${roles.authorityLevel} is not null`, active));
  const people = await db
    .select({ code: deptPeople.deptCode, userId: deptPeople.userId, position: deptPeople.position })
    .from(deptPeople)
    .innerJoin(appUsers, eq(appUsers.id, deptPeople.userId))
    .where(active);
  const inDept = await db
    .select({ code: userDepartments.deptCode, userId: userDepartments.userId })
    .from(userDepartments)
    .innerJoin(appUsers, eq(appUsers.id, userDepartments.userId))
    .where(active);
  const leaders = await db
    .select({ position: orgLeaders.position, userId: orgLeaders.userId })
    .from(orgLeaders)
    .innerJoin(appUsers, eq(appUsers.id, orgLeaders.userId))
    .where(active);
  return {
    levelHolders: group(held.flatMap((h) => (h.level == null ? [] : [{ key: h.level as number, userId: h.userId }]))),
    heads: group(people.filter((p) => p.position === "HEAD").map((p) => ({ key: p.code, userId: p.userId }))),
    assistants: group(people.filter((p) => p.position === "ASSISTANT").map((p) => ({ key: p.code, userId: p.userId }))),
    members: group(inDept.map((m) => ({ key: m.code, userId: m.userId }))),
    agm: leaders.filter((l) => l.position === "AGM").map((l) => l.userId),
    md: leaders.filter((l) => l.position === "MD").map((l) => l.userId),
    hrAdminHead: leaders.filter((l) => l.position === HR_ADMIN_HEAD_POSITION).map((l) => l.userId),
  };
}

// ---- Checking what was typed ------------------------------------------------------------------------

async function namesOf(db: DB | Tx, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ id: appUsers.id, name: appUsers.fullName }).from(appUsers).where(inArray(appUsers.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Only real, active people, each once. */
async function checkPeople(db: DB | Tx, ids: unknown[], what: string): Promise<string[]> {
  const unique = [...new Set(ids.filter((x): x is string => typeof x === "string" && UUID.test(x)))];
  if (unique.length !== new Set(ids.filter((x) => typeof x === "string")).size) throw new UserFacingError(`Please choose ${what} from the list of people.`);
  if (!unique.length) return [];
  const found = await db.select({ id: appUsers.id }).from(appUsers).where(and(inArray(appUsers.id, unique), isNull(appUsers.deactivatedAt)));
  if (found.length !== unique.length) throw new UserFacingError(`One of the people chosen for ${what} is no longer active. Please refresh the page.`);
  return unique;
}

const list = (names: string[]) => (names.length ? names.join(", ") : "nobody");

// ---- Department heads and assistants -------------------------------------------------------------------

export interface DeptPeopleInput {
  /** The head, or null for none. */
  head: string | null;
  assistants: string[];
}

/** Saves a department's head and Assistant Managers. Returns a sentence for the Activity log. (Scripts and tests; a person's change goes through changeDeptPeople.) */
export async function saveDeptPeople(db: DB, deptCode: string, input: DeptPeopleInput): Promise<string> {
  return (await writeDeptPeople(db, deptCode, input)).summary;
}

/** A person's change: refused without a reason when somebody already there is changed or removed; none is needed the first time. */
export async function changeDeptPeople(db: DB, deptCode: string, input: DeptPeopleInput, reason: unknown): Promise<Written> {
  return writeDeptPeople(db, deptCode, input, { reason });
}

async function writeDeptPeople(db: DB, deptCode: string, input: DeptPeopleInput, asked?: { reason: unknown }): Promise<Written> {
  return db.transaction(async (tx) => {
    const [dept] = await tx.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.code, deptCode)).for("update"); // one change at a time: the second sees the first
    if (!dept) throw new UserFacingError("This department could not be found. Please refresh the page.");
    const head = input.head ? (await checkPeople(tx, [input.head], "the head"))[0] : null;
    const assistants = (await checkPeople(tx, input.assistants ?? [], "the Assistant Managers")).filter((id) => id !== head);
    if (head && (input.assistants ?? []).includes(head)) throw new UserFacingError("The head of a department can't also be its Assistant Manager.");
    const before = await tx.select({ userId: deptPeople.userId, position: deptPeople.position }).from(deptPeople).where(eq(deptPeople.deptCode, deptCode));
    const beforeHead = before.find((b) => b.position === "HEAD")?.userId ?? null;
    const beforeAssist = before.filter((b) => b.position === "ASSISTANT").map((b) => b.userId);
    const reason = reasonFor(deptPeopleNeedReason({ head: beforeHead, assistants: beforeAssist }, { head, assistants }), asked);
    const names = await namesOf(tx, [...new Set([...(head ? [head] : []), ...assistants, ...(beforeHead ? [beforeHead] : []), ...beforeAssist])]);
    const nm = (id: string | null) => (id ? (names.get(id) ?? "someone") : "nobody");
    await tx.delete(deptPeople).where(eq(deptPeople.deptCode, deptCode));
    const rows = [...(head ? [{ deptCode, userId: head, position: "HEAD" }] : []), ...assistants.map((userId) => ({ deptCode, userId, position: "ASSISTANT" }))];
    if (rows.length) await tx.insert(deptPeople).values(rows);
    const parts: string[] = [];
    if (beforeHead !== head) parts.push(`head ${nm(head)} (was ${nm(beforeHead)})`);
    const same = beforeAssist.length === assistants.length && beforeAssist.every((id) => assistants.includes(id));
    if (!same) parts.push(`Assistant Managers ${list(assistants.map(nm))} (was ${list(beforeAssist.map(nm))})`);
    return { summary: parts.length ? `${dept.name}: ${parts.join("; ")}.` : `${dept.name}: no change.`, reason };
  });
}

// ---- AGM and MD ------------------------------------------------------------------------------------------

export type LeadersInput = Record<LeaderPosition, string[]>;

type Written = { summary: string; reason: string | null };

/** An empty place has no row to lock, so changes to the AGM, the MD and the HR & Admin head take turns: the second sees the first. */
const leadersOneAtATime = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('org_leaders'))`);

/** The reason to keep, or a refusal. `asked` is missing for scripts and tests, which are never asked. */
function reasonFor(needed: boolean, asked?: { reason: unknown }): string | null {
  if (!asked) return null;
  const why = reasonIfNeeded(needed, asked.reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return why.reason;
}

/** Saves who the AGM and the MD are. Returns a sentence for the Activity log. (Scripts and tests; a person's change goes through changeLeaders.) */
export async function saveLeaders(db: DB, input: LeadersInput): Promise<string> {
  return (await writeLeaders(db, input)).summary;
}

/** A person's change: refused without a reason when somebody already there is changed or removed; none is needed the first time. */
export async function changeLeaders(db: DB, input: LeadersInput, reason: unknown): Promise<Written> {
  return writeLeaders(db, input, { reason });
}

async function writeLeaders(db: DB, input: LeadersInput, asked?: { reason: unknown }): Promise<Written> {
  return db.transaction(async (tx) => {
    await leadersOneAtATime(tx);
    const next: LeadersInput = { AGM: [], MD: [] };
    for (const p of LEADER_POSITIONS) {
      const ids = await checkPeople(tx, input[p] ?? [], `the ${p}`);
      if (ids.length > MAX_LEADERS) throw new UserFacingError(`Please choose at most ${MAX_LEADERS} people for the ${p}.`);
      next[p] = ids;
    }
    const before = await tx.select({ position: orgLeaders.position, userId: orgLeaders.userId }).from(orgLeaders);
    const held = (p: LeaderPosition) => before.filter((b) => b.position === p).map((b) => b.userId);
    const reason = reasonFor(leadersNeedReason({ AGM: held("AGM"), MD: held("MD") }, next), asked);
    const names = await namesOf(tx, [...new Set([...before.map((b) => b.userId), ...next.AGM, ...next.MD])]);
    const nm = (id: string) => names.get(id) ?? "someone";
    const parts: string[] = [];
    for (const p of LEADER_POSITIONS) {
      const was = held(p);
      const same = was.length === next[p].length && was.every((id) => next[p].includes(id));
      if (!same) parts.push(`${p} ${list(next[p].map(nm))} (was ${list(was.map(nm))})`);
    }
    // Only the AGM and MD rows are replaced: the HR & Admin head (same table) is left as it is.
    await tx.delete(orgLeaders).where(inArray(orgLeaders.position, [...LEADER_POSITIONS]));
    const rows = LEADER_POSITIONS.flatMap((position) => next[position].map((userId) => ({ position, userId })));
    if (rows.length) await tx.insert(orgLeaders).values(rows);
    return { summary: parts.length ? `${parts.join("; ")}.` : "AGM and MD: no change.", reason };
  });
}

/** Saves who the "HR & Admin head" is: one active person, or nobody (null). Returns a sentence for the Activity log. (Scripts and tests; a person's change goes through changeHrAdminHead.) */
export async function saveHrAdminHead(db: DB, userId: string | null): Promise<string> {
  return (await writeHrAdminHead(db, userId)).summary;
}

/** A person's change: refused without a reason when the HR & Admin head is changed or removed; none is needed the first time. */
export async function changeHrAdminHead(db: DB, userId: string | null, reason: unknown): Promise<Written> {
  return writeHrAdminHead(db, userId, { reason });
}

async function writeHrAdminHead(db: DB, userId: string | null, asked?: { reason: unknown }): Promise<Written> {
  return db.transaction(async (tx) => {
    await leadersOneAtATime(tx);
    const next = userId ? (await checkPeople(tx, [userId], "the HR & Admin head"))[0] : null;
    const before = (await tx.select({ userId: orgLeaders.userId }).from(orgLeaders).where(eq(orgLeaders.position, HR_ADMIN_HEAD_POSITION))).map((b) => b.userId);
    const reason = reasonFor(placeNeedsReason(before, next ? [next] : []), asked);
    const names = await namesOf(tx, [...new Set([...before, ...(next ? [next] : [])])]);
    const nm = (id: string) => names.get(id) ?? "someone";
    if (before.length === (next ? 1 : 0) && (!next || before[0] === next)) return { summary: "HR & Admin head: no change.", reason };
    await tx.delete(orgLeaders).where(eq(orgLeaders.position, HR_ADMIN_HEAD_POSITION));
    if (next) await tx.insert(orgLeaders).values({ position: HR_ADMIN_HEAD_POSITION, userId: next });
    return { summary: `HR & Admin head ${next ? nm(next) : "nobody"} (was ${list(before.map(nm))}).`, reason };
  });
}

// ---- The approval table ------------------------------------------------------------------------------

export interface RuleInput {
  requestedBy: string[];
  first: string[];
  final: string[];
  note: string;
}

const NOTE_MAX = 300;

/** Saves who asks for, and who approves, one action. Returns a sentence for the Activity log. */
export async function saveApprovalRule(db: DB, key: string, input: RuleInput, userId: string | null): Promise<string> {
  const requestedBy = cleanTokens(input.requestedBy ?? [], isRequesterToken);
  const first = cleanTokens(input.first ?? [], isApproverToken);
  const final = cleanTokens(input.final ?? [], isApproverToken);
  if (requestedBy.length !== new Set(input.requestedBy ?? []).size || first.length !== new Set(input.first ?? []).size || final.length !== new Set(input.final ?? []).size) {
    throw new UserFacingError("Please choose from the lists offered.");
  }
  if (!requestedBy.length) throw new UserFacingError("Choose at least one person or level who can ask for this.");
  if (!first.length) throw new UserFacingError("Choose who gives the first approval.");
  if (!final.length) throw new UserFacingError("Choose who gives the final approval.");
  const fixedProblem = fixedFinalProblem(key, final);
  if (fixedProblem) throw new UserFacingError(fixedProblem);
  const note = (input.note ?? "").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(approvalRules).where(eq(approvalRules.key, key)).for("update");
    if (!before) throw new UserFacingError("This row could not be found. Please refresh the page.");
    const depts = new Map((await tx.select({ code: departments.code, name: departments.name }).from(departments)).map((d) => [d.code, d.name]));
    const show = (ts: string[]) => ts.map((t) => tokenLabel(t, (c) => depts.get(c) ?? c)).join(" or ");
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
    const parts: string[] = [];
    if (!same(before.requestedBy, requestedBy)) parts.push(`asked by ${show(requestedBy)} (was ${show(before.requestedBy)})`);
    if (!same(before.firstApprovers, first)) parts.push(`first approval ${show(first)} (was ${show(before.firstApprovers)})`);
    if (!same(before.finalApprovers, final)) parts.push(`final approval ${show(final)} (was ${show(before.finalApprovers)})`);
    if (note !== before.note) parts.push("note changed");
    await tx.update(approvalRules).set({ requestedBy, firstApprovers: first, finalApprovers: final, note, updatedBy: userId, updatedAt: new Date() }).where(eq(approvalRules.key, key));
    return parts.length ? `${before.action}: ${parts.join("; ")}.` : `${before.action}: no change.`;
  });
}

// ---- The emergency goods receipt limit --------------------------------------------------------------

export async function saveEmergencyLimit(db: DB, rupees: unknown): Promise<string> {
  const n = typeof rupees === "number" ? rupees : NaN;
  if (!Number.isInteger(n) || n < 0 || n > EMERGENCY_LIMIT_MAX) throw new UserFacingError(EMERGENCY_LIMIT_PROBLEM);
  return db.transaction(async (tx) => {
    const [before] = await tx.select({ n: settings.emergencyReceiptLimit }).from(settings).where(eq(settings.id, 1)).for("update");
    if (!before) throw new UserFacingError("The settings could not be found. Please refresh the page.");
    await tx.update(settings).set({ emergencyReceiptLimit: n }).where(eq(settings.id, 1));
    const rs = (v: number) => `Rs ${v.toLocaleString("en-IN")}`;
    return before.n === n ? `Emergency goods receipt limit: no change (${rs(n)}).` : `Emergency goods receipt limit ${rs(n)} (was ${rs(before.n)}).`;
  });
}
