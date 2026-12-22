/**
 * Which departments' sales orders and invoices a person may see (Pratik's answer 3 for Module 7): a head of department and an Assistant
 * Manager see only their own departments; Finance, ERP / Sales Order, the AGM, the MD, Admin and Manager see all. It is the department
 * limit the role already carries ("Can only act on their own departments") applied to invoicing.view, so there is no second list to keep.
 * Pure functions: safe in the browser, the server and the tests.
 */
import type { Grants } from "@/lib/auth/can";

/** The departments this person sees; null means every department. An empty list means none. */
export function viewDepts(me: { grants: Grants }): string[] | null {
  const g = me.grants["invoicing.view"];
  if (g === true) return null;
  return g ?? [];
}

/** May this person see a record of this department? */
export function seesDept(depts: string[] | null, dept: string | null | undefined): boolean {
  return depts === null || (!!dept && depts.includes(dept));
}

/** The same list for a SQL "in (...)": never empty, so a person with no department sees nothing instead of everything. */
export function deptsForSql(depts: string[]): string[] {
  return depts.length ? depts : ["-"];
}
