import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { RoleForm } from "@/components/payadv/admin/role-form";
import { BackLink } from "@/components/payadv/admin/shared";
import { getRoleNewPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Add role" };

export default function NewRolePage() {
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/settings/payment-desk/roles">All roles</BackLink>
      <PageHeader title="Add role" description="Name it, then tick what people with this role may do." />
      <Suspense fallback={<FormSkeleton />}>
        <Form />
      </Suspense>
    </div>
  );
}

async function Form() {
  await getRoleNewPage();
  return <RoleForm id={null} initial={{ name: "", description: "", dashboardScope: "", permissions: ["submit.create", "view.own"] }} />;
}
