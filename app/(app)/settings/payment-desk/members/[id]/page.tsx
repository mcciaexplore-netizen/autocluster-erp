import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { MemberActionsHeader } from "@/components/payadv/admin/member-header";
import { MemberForm } from "@/components/payadv/admin/member-form";
import { MemberStatusActions } from "@/components/payadv/admin/member-actions";
import { BackLink } from "@/components/payadv/admin/shared";
import { getMemberPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Person" };

export default function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/settings/payment-desk/members">All people</BackLink>
      <Suspense fallback={<FormSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getMemberPage(id);
  if (!data) notFound();
  const { member: m, options, isSelf } = data;
  const scopes = Object.fromEntries(m.roles.filter((r) => r.scopeValue).map((r) => [r.id, r.scopeValue!]));
  return (
    <>
      <MemberActionsHeader name={m.name} email={m.email} isActive={m.isActive} isSelf={isSelf} lastSignInAt={m.lastSignInAt} mustChangePassword={m.mustChangePassword} />
      <div className="flex flex-col gap-6">
        <MemberForm
          key={`${m.memberId}-${m.roles.map((r) => `${r.id}:${r.scopeValue ?? ""}`).join(",")}-${m.employeeId}-${m.authorityId}-${m.name}-${m.email}-${m.mobile}`}
          memberId={m.memberId}
          ownSignIn={m.ownSignIn}
          options={options}
          initial={{ name: m.name, email: m.email ?? "", mobile: m.mobile ?? "", roleIds: m.roles.map((r) => r.id), scopes, employeeId: m.employeeId ?? "", authorityId: m.authorityId ?? "" }}
        />
        <MemberStatusActions memberId={m.memberId} name={m.name} isActive={m.isActive} isSelf={isSelf} canReset={m.ownSignIn && m.canSignIn} />
      </div>
    </>
  );
}
