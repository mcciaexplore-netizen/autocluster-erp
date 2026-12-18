import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { MsmeDocumentsForm } from "@/components/payadv/admin/msme-documents-form";
import { ProfileForm } from "@/components/payadv/admin/profile-form";
import { SettingsForm } from "@/components/payadv/admin/settings-form";
import { BackLink } from "@/components/payadv/admin/shared";
import { getOrganisationPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Organisation" };

export default function OrganisationPage() {
  return (
    <div className="mx-auto max-w-4xl">
      <BackLink href="/settings/payment-desk">Payment Desk set-up</BackLink>
      <PageHeader title="Organisation" description="Your details, as printed on the PDFs, and the limits the Payment Desk works to." />
      <Suspense fallback={<FormSkeleton />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const { code, profile, settings, msmeDocuments } = await getOrganisationPage();
  return (
    <div className="flex flex-col gap-8">
      <ProfileForm key={JSON.stringify(profile)} code={code} initial={profile} />
      <div>
        <h2 className="mb-3 font-title text-2xl text-primary">Limits and timings</h2>
        <SettingsForm key={JSON.stringify(settings)} initial={settings} />
      </div>
      <MsmeDocumentsForm documents={msmeDocuments} />
    </div>
  );
}
