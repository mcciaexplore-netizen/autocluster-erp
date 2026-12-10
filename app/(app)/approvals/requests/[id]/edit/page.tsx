import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/approvals/PageHeader";
import { ExpenditureForm, HrForm } from "@/components/approvals/RequestForms";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { expenditureEditProps, hrFormProps } from "@/lib/approvals/form-data";
import { typeHeading } from "@/lib/approvals/approvals.manifest";
import { requirePage } from "@/lib/approvals/guard";
import { getEditValues } from "@/lib/approvals/request-queries";
import { idSchema } from "@/lib/approvals/validation";

/** Reads who is signed in and the request, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Correct request" };

type Params = Promise<{ id: string }>;

export default function Page({ params }: { params: Params }) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

/** The correction form for a request that was returned. Only the person who raised it can open it, and only while it is returned. */
async function Body({ params }: { params: Params }) {
  const user = await requirePage();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  const values = await getEditValues(id, user);
  if (!values) notFound();
  return (
    <>
      {/* The kind of request, as the page's main heading (the header above leaves it to this page). */}
      <h1 className="-mt-4 mb-6 text-2xl text-ink sm:text-3xl" data-testid="request-heading">{typeHeading(values.type)}</h1>
      <PageHeader title={`Correct ${values.requestNo ?? "request"}`} intro="Change what the approver asked for and resubmit it." />
      {values.type === "hr" ? <HrForm {...await hrFormProps(user, { requestId: id, values })} /> : <ExpenditureForm {...await expenditureEditProps(user, id, values)} />}
    </>
  );
}
