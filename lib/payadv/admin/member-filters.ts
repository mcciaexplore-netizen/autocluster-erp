/** The People list's filters (pure): read from the address bar, never trusted. */

export interface MemberFilters {
  q?: string;
  /** A role id. */
  role?: string;
  /** "active" = membership on, "off" = switched off. */
  status?: "active" | "off";
}

const one = (sp: Record<string, string | string[] | undefined>, k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function memberFiltersFromParams(sp: Record<string, string | string[] | undefined>): MemberFilters {
  const status = one(sp, "status").toLowerCase();
  return {
    q: one(sp, "q").slice(0, 80) || undefined,
    role: UUID.test(one(sp, "role")) ? one(sp, "role") : undefined,
    status: status === "active" || status === "off" ? status : undefined,
  };
}

export const isUuid = (s: string): boolean => UUID.test(s);

export function filterMembers<T extends { name: string; email: string | null; isActive: boolean; roles: { id: string }[] }>(rows: T[], f: MemberFilters): T[] {
  const q = f.q?.toLowerCase();
  return rows.filter(
    (m) =>
      (!q || m.name.toLowerCase().includes(q) || (m.email ?? "").toLowerCase().includes(q)) &&
      (!f.role || m.roles.some((r) => r.id === f.role)) &&
      (!f.status || (f.status === "active" ? m.isActive : !m.isActive)),
  );
}
