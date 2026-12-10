import type { Metadata } from "next";
import { Suspense } from "react";
import { FormFieldsEditor } from "@/components/approvals/FormFieldsEditor";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { getAllFormFields } from "@/lib/approvals/form-config";
import { requirePage } from "@/lib/approvals/guard";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Budget Form" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

/**
 * Where the Support Admin edits the Budget form: rename, move or hide its sections (income, expenses, vendors and the summary can be hidden;
 * the event, the amount and the approver cannot) and add fields of their own. A revision of a budget uses the same layout.
 * (requirePage also answers 404 when the module is off, which the original checked next to requireHeadAdmin.)
 */
async function Body() {
  await requirePage("approvals_admin");
  return <FormFieldsEditor initial={await getAllFormFields()} forms={["budget"]} title="Budget Form" intro="The budget approval form for events, with income, expenses and revision tracking." />;
}
