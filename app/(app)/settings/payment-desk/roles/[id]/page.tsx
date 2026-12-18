import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { RoleForm } from "@/components/payadv/admin/role-form";
import { BackLink } from "@/components/payadv/admin/shared";
import { ORG_ADMIN_KEY, parseScope } from "@/lib/payadv/admin/roles";
import { getRolePage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Role" };

export default function RolePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/settings/payment-desk/roles">All roles</BackLink>
      <Suspense fallback={<FormSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const role = await getRolePage(id);
  if (!role) notFound();
  return (
    <>
      <header className="mb-6">
        <h1 className="font-title text-3xl text-primary md:text-4xl">{role.name}</h1>
        <p className="mt-1 text-muted-foreground">A change applies to everyone with this role on their next click.</p>
      </header>
      <RoleForm
        key={`${role.id}-${role.permissions.join(",")}-${role.name}-${role.dashboardScope}-${role.description}`}
        id={role.id}
        isAdminRole={role.key === ORG_ADMIN_KEY}
        initial={{ name: role.name, description: role.description, dashboardScope: parseScope(role.dashboardScope) ?? "", permissions: role.permissions }}
        holders={role.holders}
      />
    </>
  );
}
