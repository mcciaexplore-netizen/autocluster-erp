import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { EMPTY_MEMBER, MemberForm } from "@/components/payadv/admin/member-form";
import { BackLink } from "@/components/payadv/admin/shared";
import { getMemberFormPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Add person" };

export default function NewMemberPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/settings/payment-desk/members">All people</BackLink>
      <PageHeader title="Add person" description="You'll get a temporary password to share with them privately." />
      <Suspense fallback={<FormSkeleton />}>
        <Form />
      </Suspense>
    </div>
  );
}

async function Form() {
  const { options } = await getMemberFormPage();
  return <MemberForm memberId={null} options={options} initial={EMPTY_MEMBER} />;
}
