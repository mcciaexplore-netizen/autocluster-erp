import { connection } from "next/server";
import { Suspense } from "react";
import { OrgSwitcher } from "@/components/payadv/org-switcher";
import { ModuleSubnav } from "@/components/settings/module-subnav";
import { getPaContext, paCan } from "@/lib/payadv/context";
import { ADMIN_SECTIONS } from "@/lib/payadv/admin/sections";

/** Checks who is signed in (each page's loader stops with forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

/**
 * Settings > Payment Desk: the organisation's set-up screens (they were the Payment Desk's "Back office" under /payment-desk/admin;
 * next.config redirects the old addresses). Staff roster and Vendors stay in the Payment Desk itself: Finance works them every day.
 */
async function Frame() {
  await connection();
  const ctx = await getPaContext();
  if (!ctx) return null;
  const links = ADMIN_SECTIONS.filter((s) => s.href.startsWith("/settings/payment-desk/") && paCan(ctx, s.perm)).map((s) => ({ href: s.href, label: s.title }));
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Payment Desk · <span className="font-medium text-primary">{ctx.org.name}</span>
        </p>
        {ctx.otherOrgs.length ? <OrgSwitcher current={{ id: ctx.org.id, name: ctx.org.name }} orgs={ctx.otherOrgs} /> : null}
      </div>
      <ModuleSubnav label="Payment Desk set-up" links={[{ href: "/settings/payment-desk", label: "Overview" }, ...links]} />
    </>
  );
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Suspense fallback={null}>
        <Frame />
      </Suspense>
      {children}
    </>
  );
}
