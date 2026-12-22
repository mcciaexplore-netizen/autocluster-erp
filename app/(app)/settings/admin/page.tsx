import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminSettings } from "@/components/admin/settings-view";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { getAdminSettingsPage } from "@/lib/admin-module-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Admin settings" };

/** Settings > Admin: when the agreement-expiry reminders go out. */
export default function AdminSettingsPage() {
  return (
    <AreaGate perm="admin.settings" module="admin" area="the Admin settings">
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Admin" description="How many days before an agreement ends the Admin department is reminded." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <AdminSettings {...(await getAdminSettingsPage())} />;
}
