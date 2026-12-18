/**
 * HR Studio's API inside ERP1. Every request to /api/hr/... is handed to HR Studio's own Express app (lib/hrstudio/server, the original
 * routes and rules) as /api/... — see lib/hrstudio/next-handler.ts.
 *
 * One sign-in: the ERP1 session decides who is asking, and lib/hrstudio/sso.ts gives that person their HR Studio account and session
 * (roles stay HR Studio's own: owner, HR, employee).
 *
 * Open to anyone without an ERP sign-in: only /api/hr/integrations/events (attendance and signature devices; the original authenticates it
 * with its own scoped, revocable keys). Everything else needs an ERP session: checked here against the real session, and by proxy.ts.
 */
import { connection, type NextRequest } from "next/server";
import { can } from "@/lib/auth/can";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/current-user";
import { isDemoMode } from "@/lib/auth/demo-mode";
import { getOrgName } from "@/lib/data";
import { loadErpDirectory } from "@/lib/hrstudio/erp-directory";
import { orgProfile } from "@/lib/recruitment/host-adapter";
import { runHrStudio } from "@/lib/hrstudio/next-handler";
import { moduleOn } from "@/lib/module-switches";
import type { ErpIdentity, HrRole } from "@/lib/hrstudio/sso";

const OPEN_PATHS = new Set(["/integrations/events"]);

/** Demo site only: the HR Studio sample account for an ERP1 demo role, so "Switch role" in ERP1 switches HR Studio too. */
function demoRoleFor(me: CurrentUser): HrRole {
  return erpHrRole(me) ?? "employee";
}

/** ERPOne: the HR Studio access level the person's ERP permissions give (Settings > Roles): hr.setup -> owner, hr.manage -> HR. */
function erpHrRole(me: CurrentUser): HrRole | null {
  return can(me, "hr.setup") ? "owner" : can(me, "hr.manage") ? "hr" : null;
}

function identityOf(me: CurrentUser): ErpIdentity {
  return {
    name: me.name,
    email: me.email,
    admin: can(me, "hr.setup"),
    erpRole: erpHrRole(me),
    demoRole: isDemoMode() ? demoRoleFor(me) : undefined,
    directory: loadErpDirectory,
    companyName: async () => (await getOrgName()).name,
    companyProfile: async () => {
      const p = await orgProfile();
      return { address: p.address, phone: p.phone, email: p.email };
    },
  };
}

async function handle(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  await connection();
  const { path = [] } = await context.params;
  const rest = `/${path.join("/")}`;
  const expressPath = `/api${rest === "/" ? "" : rest}`;
  // Settings > Modules: HR switched off answers nothing, the devices' endpoint included.
  if (!(await moduleOn("hr"))) return Response.json({ error: "Not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  if (OPEN_PATHS.has(rest)) return runHrStudio(request, expressPath);
  const me = await getCurrentUser();
  if (!me) return Response.json({ error: "Please sign in again." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  if (!can(me, "hr.use") && !erpHrRole(me)) return Response.json({ error: "You don't have access to HR Studio. Ask your administrator." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  // A shared shop-floor tablet session is for Today's work only.
  if (me.floor) return Response.json({ error: "HR Studio is not available on this device." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  return runHrStudio(request, expressPath, identityOf(me));
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const HEAD = handle;
export const OPTIONS = handle;
