import type { Metadata } from "next";
import { Suspense } from "react";
import { FormFieldsEditor } from "@/components/approvals/FormFieldsEditor";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { getAllFormFields } from "@/lib/approvals/form-config";
import { requirePage } from "@/lib/approvals/guard";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Expenditure Form" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

/**
 * Where the Support Admin edits the one expense form: the same fields for every amount (only the approvers change from ₹10,000 up).
 * (requirePage also answers 404 when the module is off, which the original checked next to requireHeadAdmin.)
 */
async function Body() {
  await requirePage("approvals_admin");
  return <FormFieldsEditor initial={await getAllFormFields()} forms={["small"]} title="Expenditure Form" intro="The one expense form, with the same fields for every amount. From ₹10,000 it also goes to the Super Admin for the final decision." />;
}
