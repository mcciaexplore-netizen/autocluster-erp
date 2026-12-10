/** Roles of an organisation (pure): cleaning, the permission groups for the screen, and the hints shown while editing. */
import { ALL_PA_PERMISSIONS, PA_PERMISSIONS, PA_PERMISSION_GROUPS, isPaPermission, type PaPermission } from "../permissions";

export const ROLE_NAME_MAX = 40;
export const ROLE_DESCRIPTION_MAX = 200;
/** The key of the role every organisation has to keep: it can't be deleted, renamed or lose a permission. */
export const ORG_ADMIN_KEY = "ORG_ADMIN";

export type DashboardScope = "branch" | "department" | null;
export const SCOPE_LABEL: Record<"none" | "branch" | "department", string> = {
  none: "Whole organisation (no limit)",
  branch: "One branch, chosen for each person",
  department: "One department, chosen for each person",
};

export function parseScope(v: string | null | undefined): DashboardScope {
  return v === "branch" || v === "department" ? v : null;
}

export interface RoleEdit {
  name: string;
  description: string;
  permissions: string[];
  dashboardScope: string | null;
}

export interface CleanRole {
  name: string;
  description: string;
  permissions: PaPermission[];
  dashboardScope: DashboardScope;
}

/** Trims and checks one role. Unknown permission keys are dropped; the rest keep the order of the Roles screen. */
export function cleanRoleEdit(v: RoleEdit): { ok: true; role: CleanRole } | { ok: false; message: string } {
  const name = v.name.trim().replace(/\s+/g, " ");
  if (name.length < 2) return { ok: false, message: "Please enter the role's name." };
  if (name.length > ROLE_NAME_MAX) return { ok: false, message: `Keep the role's name under ${ROLE_NAME_MAX} characters.` };
  if (v.dashboardScope != null && v.dashboardScope !== "branch" && v.dashboardScope !== "department") return { ok: false, message: "Please choose where this role's dashboard looks: the whole organisation, one branch or one department." };
  const chosen = new Set(v.permissions.filter(isPaPermission));
  return {
    ok: true,
    role: { name, description: v.description.trim().slice(0, ROLE_DESCRIPTION_MAX), permissions: ALL_PA_PERMISSIONS.filter((p) => chosen.has(p)), dashboardScope: parseScope(v.dashboardScope) },
  };
}

/** The permissions grouped for the screen, with the labels people read. */
export function permissionGroups(): { group: string; items: { key: PaPermission; label: string }[] }[] {
  return PA_PERMISSION_GROUPS.map((group) => ({
    group,
    items: ALL_PA_PERMISSIONS.filter((p) => PA_PERMISSIONS[p].group === group).map((key) => ({ key, label: PA_PERMISSIONS[key].label })),
  }));
}

/** Things that would make a role do less than it looks like it does. Shown while editing; they never block saving. */
export function roleWarnings(permissions: readonly string[], scope: string | null): string[] {
  const out: string[] = [];
  const has = (p: PaPermission) => permissions.includes(p);
  const branchView = has("view.branch");
  const departmentView = has("view.department");
  if (branchView && !departmentView && scope !== "branch") out.push(`"${PA_PERMISSIONS["view.branch"].label}" needs the dashboard to be limited to one branch.`);
  if (departmentView && !branchView && scope !== "department") out.push(`"${PA_PERMISSIONS["view.department"].label}" needs the dashboard to be limited to one department.`);
  if (scope === "branch" && !has("view.branch")) out.push("The dashboard is limited to one branch, but nothing here lets this role see a branch's submissions.");
  if (scope === "department" && !has("view.department")) out.push("The dashboard is limited to one department, but nothing here lets this role see a department's submissions.");
  if (has("finance.pay_neft") && !has("finance.view")) out.push("Recording payments also needs \"Open the Finance dashboard\".");
  if (has("finance.pay_cash") && !has("finance.view")) out.push("Marking Cash Vouchers as paid also needs \"Open the Finance dashboard\".");
  return out;
}

/** A free name for a copy: "Finance (copy)", then "Finance (copy 2)" ... */
export function copyName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const base = name.slice(0, ROLE_NAME_MAX - 10).trimEnd();
  let candidate = `${base} (copy)`;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (copy ${n})`;
  return candidate;
}
