import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { NewLeadPage } from "@/components/crm/lead-pages";
import { Button } from "@/components/ui/button";
import { getLeadFormOptions } from "@/lib/crm-data";
import { findInboxEmail } from "@/lib/crm-m3-data";
import { enquiryPrefillFromEmail } from "@/lib/crm/outlook";
import { need } from "@/lib/auth/guard";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "New enquiry" };

export default function Page({ searchParams }: PageProps<"/crm/enquiries/new">) {
  return (
    <div className="mx-auto max-w-4xl">
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
        <Link href="/crm">
          <ArrowLeft aria-hidden /> All enquiries
        </Link>
      </Button>
      <PageHeader title="New enquiry" description="Add the enquiry details. Only the fields marked * are needed." />
      <Suspense fallback={<FormSkeleton />}>
        <Form searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Form({ searchParams }: { searchParams: PageProps<"/crm/enquiries/new">["searchParams"] }) {
  const sp = await searchParams;
  const messageId = typeof sp.email === "string" ? sp.email : null;
  const options = await getLeadFormOptions();
  // "Make enquiry" from the Inbox: the form starts with what the email says, and the email is kept with the enquiry.
  let draft: Parameters<typeof NewLeadPage>[0]["draft"];
  if (messageId) {
    await need(["crm.edit"]);
    const email = await findInboxEmail(messageId);
    if (email) {
      const p = enquiryPrefillFromEmail(email);
      draft = { title: p.title, contactName: p.contactName, email: p.email, notes: p.notes };
    }
  }
  return <NewLeadPage options={options} draft={draft} emailMessageId={draft ? messageId : null} />;
}
