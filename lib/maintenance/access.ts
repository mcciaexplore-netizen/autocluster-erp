/** Which departments a person may use a scoped Maintenance permission in (used to fill the department list of a form). Pure. */
import type { Grants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";

/** Every department code when the permission is held everywhere, else only the person's own departments that are in `all`. Empty: not held. */
export function deptsFor(who: { grants: Grants }, perm: Permission, all: readonly string[]): string[] {
  const g = who.grants[perm];
  if (!g) return [];
  return g === true ? [...all] : all.filter((d) => g.includes(d));
}
