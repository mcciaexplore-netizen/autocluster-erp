import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { PageHeader } from "@/components/common/page-header";
import { MealsForm } from "@/components/settings/meals-form";
import { Skeleton } from "@/components/ui/skeleton";
import { mealsLinks } from "@/lib/meals";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Meals" };

export default function MealsSettingsPage() {
  return (
    <AreaGate perm="settings.edit" area="Meals">
      <PageHeader
        title="Meals"
        description="Link the organisation's meal management app. It runs on its own, with its own sign-in: the ERP only opens it. Who sees Meals in the menu is set in Settings > Roles (Open Meals)."
      />
      <Suspense fallback={<Skeleton className="h-64 max-w-xl rounded-2xl" />}>
        <Body />
      </Suspense>
    </AreaGate>
  );
}

async function Body() {
  await connection();
  const links = await mealsLinks();
  return <MealsForm adminUrl={links.adminUrl ?? ""} scannerUrl={links.scannerUrl ?? ""} />;
}
