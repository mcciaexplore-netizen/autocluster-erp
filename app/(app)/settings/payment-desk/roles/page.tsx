import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { RolesList } from "@/components/payadv/admin/roles-list";
import { BackLink } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getRolesPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Roles" };

export default function RolesPage() {
  return (
    <div>
      <BackLink href="/settings/payment-desk">Payment Desk set-up</BackLink>
      <PageHeader
        title="Roles"
        description="What each kind of person is allowed to do. Change the ready-made roles, copy one, or make your own."
        actions={
          <Button asChild size="lg">
            <Link href="/settings/payment-desk/roles/new">
              <Plus aria-hidden /> Add role
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const { roles } = await getRolesPage();
  return <RolesList roles={roles} />;
}
