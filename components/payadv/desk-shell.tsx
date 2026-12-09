import { connection } from "next/server";
import { can } from "@/lib/auth/can";
import { getCurrentUser } from "@/lib/auth/current-user";
import { getPaContext, paCan, type PaContext } from "@/lib/payadv/context";
import { DeskTabs, type DeskTab } from "./desk-tabs";
import { OrgSwitcher } from "./org-switcher";

/** The tabs this person may open, by their organisation roles (and ERP1's platform permission). */
export function tabsFor(ctx: PaContext | null, platform: boolean): DeskTab[] {
  const tabs: DeskTab[] = [];
  if (ctx) {
    // Same order as the original app's menus: submit, then my work, then the people who act, then Finance and its masters.
    if (paCan(ctx, "submit.create")) tabs.push({ href: "/payment-desk", label: "New request" });
    if (paCan(ctx, ["submit.create", "view.own"])) tabs.push({ href: "/payment-desk/requests", label: "My requests" });
    if (paCan(ctx, "submit.create")) tabs.push({ href: "/payment-desk/refunds", label: "My refunds" });
    if (paCan(ctx, ["authority.act", "approval.act"])) tabs.push({ href: "/payment-desk/approvals", label: "Approvals" });
    if (paCan(ctx, ["view.branch", "view.department"])) tabs.push({ href: "/payment-desk/team", label: "Team" });
    if (paCan(ctx, "finance.view")) tabs.push({ href: "/payment-desk/finance", label: "Finance" });
    if (paCan(ctx, "finance.view")) tabs.push({ href: "/payment-desk/finance/reimbursements", label: "Reimbursements" });
    if (paCan(ctx, "refunds.view")) tabs.push({ href: "/payment-desk/finance/refunds", label: "Refund requests" });
    if (paCan(ctx, "vendors.manage")) tabs.push({ href: "/payment-desk/vendor-requests", label: "Vendor requests" });
    if (paCan(ctx, "vendors.manage")) tabs.push({ href: "/payment-desk/vendors", label: "Vendors" });
    if (paCan(ctx, "staff.manage")) tabs.push({ href: "/payment-desk/staff", label: "Staff" });
    if (paCan(ctx, ["org.settings", "org.users", "org.workflows", "org.audit"])) tabs.push({ href: "/payment-desk/admin", label: "Back office" });
  }
  if (platform) tabs.push({ href: "/payment-desk/platform", label: "Organisations" });
  return tabs;
}

/** The frame of every Payment Desk page: the organisation's name, a switcher when there are several, and the tabs. */
export async function DeskShell({ children }: { children: React.ReactNode }) {
  await connection();
  const [ctx, me] = await Promise.all([getPaContext(), getCurrentUser()]);
  const platform = !!me && can(me, "payadv.platform");
  const tabs = tabsFor(ctx, platform);
  return (
    <div className="mx-auto max-w-6xl">
      {ctx ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Payment Desk · <span className="font-medium text-primary">{ctx.org.name}</span>
          </p>
          {ctx.otherOrgs.length ? <OrgSwitcher current={{ id: ctx.org.id, name: ctx.org.name }} orgs={ctx.otherOrgs} /> : null}
        </div>
      ) : null}
      <DeskTabs tabs={tabs} />
      {children}
    </div>
  );
}
