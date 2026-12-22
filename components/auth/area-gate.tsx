import { Suspense } from "react";
import { forbidden, notFound, redirect } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { can, canAny } from "@/lib/auth/can";
import { signedInUser } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";
import { mayRecordForOthers } from "@/lib/auth/done-by-rule";
import { switchedOffModules } from "@/lib/module-switches";
import type { ModuleKey } from "@/lib/modules";
import { PermissionsProvider } from "./permissions-provider";

async function Gate({ perms, module, depts, children }: { perms: Permission[]; module?: ModuleKey; depts?: readonly string[]; children: React.ReactNode }) {
  const me = await signedInUser();
  if (!me) redirect("/sign-in");
  // Not allowed: Next.js shows the no-access page (app/(app)/forbidden.tsx) for this area.
  // A right limited to own departments is true "anywhere" for every head of department: where a screen belongs to certain departments, `depts` names them.
  if (!(depts ? perms.some((p) => can(me, p, { dept: [...depts] })) : canAny(me, perms))) forbidden();
  // A page of a module that is switched off (Settings > Modules) is not there, even when its permission is one no module owns.
  if (module && (await switchedOffModules()).includes(module)) notFound();
  return (
    <PermissionsProvider grants={me.grants} name={me.name} teamMemberId={me.teamMemberId} mayRecordForOthers={mayRecordForOthers(me)}>
      {children}
    </PermissionsProvider>
  );
}

/**
 * Wraps a whole area (in its layout) or a page: shows the friendly no-access page unless the person
 * may view it. Pages' loaders check again on the server.
 */
/** `area` names the area for readers of the code; the no-access page works it out from the address (lib/areas.ts). */
export function AreaGate({ perm, module, depts, children }: { perm: Permission | Permission[]; module?: ModuleKey; area?: string; depts?: readonly string[]; children: React.ReactNode }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Gate perms={Array.isArray(perm) ? perm : [perm]} module={module} depts={depts}>
        {children}
      </Gate>
    </Suspense>
  );
}
