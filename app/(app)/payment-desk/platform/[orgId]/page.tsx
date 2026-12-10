import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { ActiveChip, BackLink, Panel, whenIst } from "@/components/payadv/admin/shared";
import { ErpUsersSection } from "@/components/payadv/platform/erp-users";
import { OrgForm } from "@/components/payadv/platform/org-form";
import { AddAdminForm, OrgActiveButton, ResetAdminPasswordButton } from "@/components/payadv/platform/org-detail-actions";
import { Skeleton } from "@/components/ui/skeleton";
import { enrolFiltersFromParams } from "@/lib/payadv/admin/enrol";
import { getPlatformEnrolment, getPlatformOrganization } from "@/lib/payadv/data/platform";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Organisation" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function OrganisationPage({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Sp }) {
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/payment-desk/platform">All organisations</BackLink>
      <Suspense fallback={<FormSkeleton />}>
        <Detail params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** The members and the ERP sign-ins that can be added. Only the platform administrator reaches this page, so only they see the list of ERP sign-ins. */
async function ErpUsers({ orgId, searchParams }: { orgId: string; searchParams: Sp }) {
  const data = await getPlatformEnrolment(orgId, enrolFiltersFromParams(await searchParams));
  return data ? <ErpUsersSection data={data} /> : null;
}

async function Detail({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Sp }) {
  const { orgId } = await params;
  const s = await getPlatformOrganization(orgId);
  if (!s) notFound();
  const { org, admins, counts } = s;
  return (
    <>
      <header className="mb-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-title text-3xl text-primary md:text-4xl">{org.name}</h1>
          <ActiveChip active={org.isActive} on="On" />
        </div>
        <p className="mt-1 text-muted-foreground">
          Code <span className="font-mono">{org.code}</span> · {counts.peopleActive} {counts.peopleActive === 1 ? "person" : "people"} can sign in · {counts.requests} {counts.requests === 1 ? "request" : "requests"} so far
        </p>
        <p className="mt-1 text-sm text-muted-foreground">You see counts only. What the organisation&apos;s people submit and approve stays inside the organisation.</p>
      </header>

      <div className="flex flex-col gap-6">
        <OrgForm
          key={org.updatedAt.toISOString()}
          orgId={org.id}
          initial={{ name: org.name, code: org.code, address: org.address, email: org.email ?? "", phone: org.phone ?? "", gstin: org.gstin ?? "", letterheadTitle: org.letterheadTitle ?? "", formNumber: org.formNumber ?? "" }}
        />

        <Panel title="Administrators" description="People who can set up this organisation. Each administrator can add the rest of the people.">
          {admins.length ? (
            <ul className="divide-y">
              {admins.map((a) => (
                <li key={a.memberId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {a.name} <ActiveChip active={a.isActive} />
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {a.email ?? "No email"} · {a.lastSignInAt ? `Last signed in ${whenIst.format(a.lastSignInAt)}` : "Hasn't signed in yet"}
                    </p>
                  </div>
                  {a.ownSignIn && a.isActive ? <ResetAdminPasswordButton orgId={org.id} memberId={a.memberId} name={a.name} /> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">This organisation has no administrator. Add one below.</p>
          )}
        </Panel>

        <AddAdminForm orgId={org.id} />

        <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
          <ErpUsers orgId={org.id} searchParams={searchParams} />
        </Suspense>

        <Panel title={org.isActive ? "Switch off this organisation" : "This organisation is switched off"} description={org.isActive ? "Nobody in it will be able to open the Payment Desk until you switch it on again. Nothing is deleted." : "Nobody in it can open the Payment Desk. Switch it on to let them back in."}>
          <OrgActiveButton orgId={org.id} name={org.name} isActive={org.isActive} />
        </Panel>
      </div>
    </>
  );
}
