import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { EmailsView } from "@/components/payadv/emails/emails-view";
import { BackLink } from "@/components/payadv/admin/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { getEmailsPage } from "@/lib/payadv/data/emails";

/**
 * A dev / testing aid added by the lead (not in the original Payment Advice app): the emails the Payment Desk
 * would have sent, kept as audit rows while EMAIL_MODE is not "live", so a tester can read them and open the
 * emailed links without a mail server. Needs the organisation settings permission; shows only this organisation's emails.
 */

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Email previews" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function EmailsPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <BackLink href="/settings/payment-desk">Payment Desk set-up</BackLink>
      <PageHeader title="Email previews" description="The emails the Payment Desk sends, so you can check them and open their links. Nothing here can be changed." />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const open = (await searchParams).open;
  const data = await getEmailsPage(typeof open === "string" ? open : null);
  return <EmailsView mode={data.mode} rows={data.rows} open={data.open} limit={data.limit} />;
}
