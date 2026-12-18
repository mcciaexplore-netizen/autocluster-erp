import "server-only";
import { isDemoMode } from "@/lib/auth/demo-mode";
import { DEMO_SLUG } from "@/lib/hrstudio/server/demo-access";
import type { Actor, Store } from "@/lib/hrstudio/server/store";
import { requireModule } from "@/lib/hrstudio/server/suite-domain";
import { WORKSPACE_SLUG } from "@/lib/hrstudio/sso";
import { hrStudioStore } from "./hr-store";
import { LINK_ACTOR_ID, normEmail, SOURCE, type SkipReason } from "./rules";

/**
 * Everything the link needs from HR Studio before it sends one item: its store, the workspace people are really using, an actor for the
 * audit lines, whether the Attendance and leave module is on, and the employee directory by email. Opening it creates nothing: no
 * workspace, no employee, no account.
 */
export interface HrEmployee {
  id: string;
  name: string;
  email?: string;
  status?: string;
}
export interface HrContext {
  store: Store;
  orgId: string;
  actor: Actor;
  employees: HrEmployee[];
  byEmail: Map<string, HrEmployee>;
}

/** The workspace people are really using: the demo workspace on the demo site (as HR Studio's sign-in does), otherwise the company's. */
async function targetOrgId(store: Store): Promise<string | null> {
  const find = async (slug: string) => (await store.db.prepare("SELECT id FROM organizations WHERE slug=?").get(slug))?.id as string | undefined;
  if (isDemoMode()) {
    const demo = await find(DEMO_SLUG);
    if (demo) return String(demo);
  }
  const org = await find(WORKSPACE_SLUG);
  return org ? String(org) : null;
}

export const linkActor = (orgId: string): Actor => ({ id: LINK_ACTOR_ID, orgId, name: SOURCE, email: "", accessRole: "hr", employeeId: null, mustChangePassword: false });

/**
 * HR Studio's store and the workspace people are using, without looking at any module: for the code that only needs the employee
 * directory (Add to HR Studio). Creates nothing.
 */
export async function openWorkspace(): Promise<{ ok: true; store: Store; orgId: string } | { ok: false; reason: "no-workspace" | "store-unavailable" }> {
  let store: Store;
  try {
    store = await hrStudioStore();
  } catch (e) {
    console.error("[hr-link] HR Studio's database could not be opened:", e instanceof Error ? e.message : "unknown error");
    return { ok: false, reason: "store-unavailable" };
  }
  try {
    const orgId = await targetOrgId(store);
    return orgId ? { ok: true, store, orgId } : { ok: false, reason: "no-workspace" };
  } catch (e) {
    console.error("[hr-link] HR Studio could not be read:", e instanceof Error ? e.message : "unknown error");
    return { ok: false, reason: "store-unavailable" };
  }
}

export async function openContext(): Promise<{ ok: true; ctx: HrContext } | { ok: false; reason: SkipReason }> {
  const ws = await openWorkspace();
  if (!ws.ok) return ws;
  const { store, orgId } = ws;
  try {
    const actor = linkActor(orgId);
    try {
      await requireModule(store, actor, "leaves");
    } catch {
      return { ok: false, reason: "module-off" };
    }
    const employees: HrEmployee[] = await store.list(orgId, "employees");
    return { ok: true, ctx: { store, orgId, actor, employees, byEmail: new Map(employees.filter((e) => normEmail(e.email)).map((e) => [normEmail(e.email), e])) } };
  } catch (e) {
    console.error("[hr-link] HR Studio could not be read:", e instanceof Error ? e.message : "unknown error");
    return { ok: false, reason: "store-unavailable" };
  }
}
