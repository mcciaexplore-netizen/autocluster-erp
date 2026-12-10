import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/approvals/PageHeader";
import { SettingsForm } from "@/components/approvals/SettingsForm";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";
import { getSettings } from "@/lib/approvals/settings";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  await requirePage("approvals_admin");
  return (
    <>
      <PageHeader title="Settings" intro="The values the module runs on. Changing them never alters requests that are already in progress." />
      <SettingsForm initial={await getSettings()} />
    </>
  );
}
