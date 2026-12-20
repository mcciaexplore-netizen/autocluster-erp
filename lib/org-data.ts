/** Settings > Organisation: everything the page shows. Needs "org.setup". */
import "server-only";
import { asc, eq, isNotNull } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { loadDirectory, peopleToPick } from "@/db/org-writer";
import { appUsers, approvalRules, departments, roles, settings } from "@/db/schema";
import { need } from "@/lib/auth/guard";
import { AUTHORITY_LEVELS } from "@/lib/org/authority-levels";
import { nobodyMessage, resolveApprovers, tokenLabel, type Directory } from "@/lib/org/approval-table";

export interface OrgDepartment {
  code: string;
  name: string;
  isLab: boolean;
  head: string | null;
  assistants: string[];
}
export interface OrgLevel {
  no: number;
  name: string;
  works: string;
  summary: string;
  roleId: number | null;
  holders: { id: string; name: string }[];
}
export interface OrgRule {
  key: string;
  no: number;
  action: string;
  requestedBy: string[];
  first: string[];
  final: string[];
  note: string;
  /** Plain warnings: a step that points at nobody yet. */
  warnings: string[];
  updatedAt: string;
  updatedBy: string | null;
}
export interface Option {
  value: string;
  label: string;
}
export interface OrganisationPage {
  departments: OrgDepartment[];
  people: { id: string; name: string }[];
  leaders: { AGM: string[]; MD: string[] };
  /** The person given the "HR & Admin head" role, or null (the page warns while nobody holds it). */
  hrAdminHead: string | null;
  /** The approval-table steps that point at the HR & Admin head, for the warning ("Training program (final approval)"). */
  hrAdminHeadSteps: string[];
  levels: OrgLevel[];
  rules: OrgRule[];
  emergencyLimit: number;
  approverOptions: Option[];
  requesterOptions: Option[];
}

/** For a step that points at "the head of the department": warn only when no department has one at all. */
function warningsFor(tokens: string[], dir: Directory, anyHead: boolean, anyAssistant: boolean, deptName: (c: string) => string): string | null {
  const { nobody } = resolveApprovers(tokens, {}, dir);
  const real = nobody.filter((t) => (t === "dept_head" ? !anyHead : t === "dept_assistant" ? !anyAssistant : true));
  return real.length ? nobodyMessage(real, deptName) : null;
}

export async function getOrganisationPage(): Promise<OrganisationPage> {
  await connection();
  await need("org.setup");
  const [depts, dir, people, levelRoles, ruleRows, [limitRow], names] = await Promise.all([
    db.select().from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder), asc(departments.name)),
    loadDirectory(db),
    peopleToPick(db),
    db.select({ id: roles.id, level: roles.authorityLevel }).from(roles).where(isNotNull(roles.authorityLevel)),
    db.select().from(approvalRules).orderBy(asc(approvalRules.sortNo)),
    db.select({ n: settings.emergencyReceiptLimit }).from(settings).where(eq(settings.id, 1)),
    db.select({ id: appUsers.id, name: appUsers.fullName }).from(appUsers),
  ]);
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const deptName = (code: string) => depts.find((d) => d.code === code)?.name ?? code;
  const anyHead = [...dir.heads.values()].some((v) => v.length);
  const anyAssistant = [...dir.assistants.values()].some((v) => v.length);

  const levels: OrgLevel[] = AUTHORITY_LEVELS.map((l) => ({
    no: l.no,
    name: l.name,
    works: l.works,
    summary: l.summary,
    roleId: levelRoles.find((r) => r.level === l.no)?.id ?? null,
    holders: (dir.levelHolders.get(l.no) ?? []).map((id) => ({ id, name: nameOf.get(id) ?? "Someone" })).sort((a, b) => a.name.localeCompare(b.name)),
  }));

  const approverOptions: Option[] = [
    ...AUTHORITY_LEVELS.map((l) => ({ value: `level:${l.no}`, label: tokenLabel(`level:${l.no}`) })),
    { value: "dept_head", label: tokenLabel("dept_head") },
    { value: "dept_assistant", label: tokenLabel("dept_assistant") },
    { value: "agm", label: "AGM" },
    { value: "md", label: "MD" },
    { value: "hr_admin_head", label: tokenLabel("hr_admin_head") },
    ...depts.map((d) => ({ value: `head_of:${d.code}`, label: `Head of ${d.name}` })),
  ];
  const requesterOptions: Option[] = [
    ...AUTHORITY_LEVELS.map((l) => ({ value: `level:${l.no}`, label: tokenLabel(`level:${l.no}`) })),
    ...depts.map((d) => ({ value: `dept:${d.code}`, label: `Anyone in ${d.name}` })),
    { value: "website", label: "The website" },
  ];

  return {
    departments: depts.map((d) => ({ code: d.code, name: d.name, isLab: d.isLab, head: dir.heads.get(d.code)?.[0] ?? null, assistants: [...(dir.assistants.get(d.code) ?? [])] })),
    people,
    leaders: { AGM: [...dir.agm], MD: [...dir.md] },
    hrAdminHead: dir.hrAdminHead[0] ?? null,
    hrAdminHeadSteps: ruleRows.flatMap((r) => [...(r.firstApprovers.includes("hr_admin_head") ? [`${r.action} (first approval)`] : []), ...(r.finalApprovers.includes("hr_admin_head") ? [`${r.action} (final approval)`] : [])]),
    levels,
    rules: ruleRows.map((r) => ({
      key: r.key,
      no: r.sortNo,
      action: r.action,
      requestedBy: r.requestedBy,
      first: r.firstApprovers,
      final: r.finalApprovers,
      note: r.note,
      warnings: [warningsFor(r.firstApprovers, dir, anyHead, anyAssistant, deptName), warningsFor(r.finalApprovers, dir, anyHead, anyAssistant, deptName)].flatMap((w, i) => (w ? [`${i === 0 ? "First approval" : "Final approval"}: ${w}`] : [])),
      updatedAt: r.updatedAt.toISOString(),
      updatedBy: r.updatedBy ? (nameOf.get(r.updatedBy) ?? null) : null,
    })),
    emergencyLimit: limitRow?.n ?? 5000,
    approverOptions,
    requesterOptions,
  };
}
