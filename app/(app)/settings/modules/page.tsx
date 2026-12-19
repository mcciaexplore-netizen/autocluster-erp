import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { AreaGate } from "@/components/auth/area-gate";
import { PageHeader } from "@/components/common/page-header";
import { ModuleSwitches } from "@/components/settings/module-switches";
import { Skeleton } from "@/components/ui/skeleton";
import { effectiveOff, isLiveCopy } from "@/lib/modules";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Modules" };

export default function ModulesPage() {
  return (
    <AreaGate perm="settings.edit" area="Modules">
      <PageHeader
        title="Modules"
        description="Switch whole modules on or off for everyone. Off means hidden, never deleted: the menu entry, pages, set-up tab and website calls of that module disappear, and everything comes back as it was when you switch it on again."
      />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </AreaGate>
  );
}

async function Body() {
  await connection();
  const [row] = await db.select({ off: settings.disabledModules, known: settings.knownModules }).from(settings).where(eq(settings.id, 1));
  // On the real ERP a module never switched on here shows as off (lib/modules.ts effectiveOff).
  const off = effectiveOff(row, isLiveCopy());
  return <ModuleSwitches off={off} />;
}
