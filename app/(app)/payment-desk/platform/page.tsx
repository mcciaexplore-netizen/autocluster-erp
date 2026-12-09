import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { GiveAdminAccess, GiveEveryRoleAccess } from "@/components/payadv/platform/admin-access-button";
import { OrgList } from "@/components/payadv/platform/org-list";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getPlatformHome } from "@/lib/payadv/data/platform";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Organisations" };

export default function PlatformPage() {
  return (
    <div>
      <PageHeader
        title="Organisations"
        description="Every organisation that uses the Payment Desk. Add one, and its first administrator sets up the rest."
        actions={
          <Button asChild size="lg">
            <Link href="/payment-desk/platform/new">
              <Plus aria-hidden /> Add organisation
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const { orgs, adminAccessMissing, rolesLackingAccess } = await getPlatformHome();
  return (
    <>
      {adminAccessMissing.length ? <GiveAdminAccess /> : null}
      {rolesLackingAccess.length ? <GiveEveryRoleAccess roles={rolesLackingAccess} /> : null}
      <OrgList orgs={orgs} />
    </>
  );
}
