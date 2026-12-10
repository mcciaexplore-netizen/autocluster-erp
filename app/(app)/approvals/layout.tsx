import "@/components/approvals/approvals.css";
import "@/components/approvals/approvals-theme.css";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ApprovalsSidebar, type SideLink } from "@/components/approvals/ApprovalsSidebar";
import { ModuleHeader } from "@/components/approvals/ModuleHeader";
import { NotConnectedNotice } from "@/components/approvals/NotConnectedNotice";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { ConfirmProvider } from "@/components/approvals/host/ConfirmDialog";
import { MobileMenu } from "@/components/approvals/host/MobileMenu";
import { Toaster } from "@/components/approvals/host/Toast";
import { watchRules } from "@/lib/approvals/watchers";
import { WATCHING_HREF } from "@/lib/approvals/watching";
import { MY_APPROVALS_ROLES, REVIEW_KEYS, REVIEW_LABEL, REVIEW_TABS, REVIEW_TAB_LABEL, decidesIn, type ReviewKey } from "@/lib/approvals/approvals.manifest";
import { requirePage } from "@/lib/approvals/guard";
import { hasAnyRole, hasRole, type ApprovalsUser } from "@/lib/approvals/host-adapter";
import { unreadCount } from "@/lib/approvals/notify";
import { countRequests, reviewItemsFor, type ListFilter } from "@/lib/approvals/request-queries";
import { WATCHING_SCREEN, reviewScreen, screenFor, type ListScreen } from "@/lib/approvals/screens";

/**
 * Checks who is signed in and what they may open (a 404 otherwise) and reads the counts in the menu, so it blocks on the server: no
 * instant-navigation validation. The dynamic part sits inside <Suspense> below.
 */
export const instant = false;
export const metadata: Metadata = { title: "Approval System" };

/**
 * What the sidebar holds for this person. Everyone: Approval Forms (the forms), My Pending Approvals (their own requests still pending or needing correction, amber badge)
 * and Approved Forms. Under Approval Forms, whoever decides
 * requests gets the places they decide in, each with its Pending, Approved and Rejected lists: the Director General and the Support Admin
 * both HR and Expenditure, an approver the place their role gives them (HR Admin: HR, Expense Admin: Expenditure). Below Approved Forms,
 * the same people get My Pending Approvals (a red badge while anything waits) and My Approvals.
 */
async function sidebarFor(user: ApprovalsUser): Promise<SideLink[]> {
  const dg = hasRole(user, "dg");
  const decides = hasAnyRole(user, ["approver", "dg"]);
  const approvedHref = decides ? "/approvals/decided/approved" : "/approvals/my/approved";
  // How many requests each line opens: counted with the same filter as the list itself, so the number always matches the page. Every
  // line's count comes from one query; a line with no list counts 0. Both places (HR and Expenditure) are counted while the places this
  // person has are worked out, so the two do not wait for each other; the counts of a place they do not have are simply not shown.
  const filterOf = (s: ListScreen): ListFilter =>
    ({ types: s.types, statuses: s.statuses, mine: s.mine, waitingForMe: s.waitingForMe, approvedByMe: s.approvedByMe, rejectedByMe: s.rejectedByMe });
  const screens = [...REVIEW_KEYS.flatMap((k) => REVIEW_TABS.map((t) => reviewScreen(k, t, decidesIn(k, user.roles)))), screenFor(approvedHref.replace("/approvals/", "").split("/"))];
  // My Pending Approvals for everyone (their own requests still pending or needing correction), and for people who decide the second
  // My Pending Approvals (waiting for their decision) and My Approvals: counted in
  // the same query, with the filters their pages list by.
  const mineToo = hasAnyRole(user, MY_APPROVALS_ROLES);
  const mineFilters: ListFilter[] = [{ mine: true, statuses: ["pending", "returned"] },...(mineToo ? [{ statuses: ["pending"], waitingForMe: true }, { decidedByMe: true }] satisfies ListFilter[] : [])];
  // All Approvals: everything this person's watching rules match (read only), counted with the same filter as its list.
  const watching = (await watchRules(user.id)).length > 0;
  const [items, got, [watchedCount = 0]] = await Promise.all([
    reviewItemsFor(user), countRequests(user, [...screens.flatMap((s) => (s ? [filterOf(s)] : [])), ...mineFilters]),
    watching ? countRequests(user, [{ types: WATCHING_SCREEN.types, watchedOnly: true }]) : Promise.resolve([]),
  ]);
  const keys: ReviewKey[] = dg || hasRole(user, "approvals_admin") ? [...REVIEW_KEYS] : REVIEW_KEYS.filter((k) => items.some((i) => i.key === k));
  let next = 0;
  const counts = screens.map((s) => (s ? got[next++] : 0));
  const [ownOpen = 0, myPending = 0, myDecided = 0] = got.slice(next);
  const placeCounts = keys.map((k) => { const i = REVIEW_KEYS.indexOf(k); return counts.slice(i * REVIEW_TABS.length, (i + 1) * REVIEW_TABS.length); });
  const approvedCount = counts[counts.length - 1];
  const places: SideLink[] = keys.map((k, i) => {
    const counts = placeCounts[i];
    return {
      label: REVIEW_LABEL[k], href: `/approvals/review/${k}/pending`, waiting: counts[0],
      children: REVIEW_TABS.map((t, j) => ({ label: `${REVIEW_TAB_LABEL[t]} ${REVIEW_LABEL[k]} Approvals`, href: `/approvals/review/${k}/${t}`, ...(t === "pending" && counts[j] > 0 ? { waiting: counts[j] } : { count: counts[j] }) })),
    };
  });
  return [
    { label: "Approval Forms", href: "/approvals", children: places },
    { label: "My Submitted Requests", href: "/approvals/my-requests", ...(ownOpen > 0 ? { open: ownOpen } : { count: 0 }) },
    { label: "My Approved Requests", href: approvedHref, count: approvedCount },
    ...(mineToo
      ? [
          { label: "Pending My Approval", href: "/approvals/my-pending-approvals", ...(myPending > 0 ? { waiting: myPending } : { count: 0 }) },
          { label: "My Approval History", href: "/approvals/my-approvals", count: myDecided },
        ]
      : []),
    ...(watching ? [{ label: "All Approvals", href: WATCHING_HREF, count: watchedCount }] : []),
    // Approvals admins: bring old approval records in from another system (Setup & Configuration; opening it asks for the password again).
    ...(hasRole(user, "approvals_admin") ? [{ label: "Historical Import", href: "/approvals/admin/import" }] : []),
  ];
}

/**
 * ERP HOST DIFFERENCE (no original equivalent; it only adds links, sidebarFor above is unchanged). In the App Hub the Support Admin reached
 * the module's set-up screens from the hub's Administrator area (Approval Forms with its HR, Expenditure and Budget editors, and Watching on
 * each person's page in Users) and the manifest's "Setup & Configuration" group; ERP has no Administrator area, so for the approvals admin
 * (the Support Admin) they are listed here, after Historical Import. Delete this function and its one use below to take them out again.
 */
function hostSetupLinks(user: ApprovalsUser): SideLink[] {
  if (!hasRole(user, "approvals_admin")) return [];
  return [
    {
      label: "Setup & Configuration", href: "/approvals/admin/settings",
      children: [
        { label: "Expense Types", href: "/approvals/admin/categories" },
        { label: "HR Request Types", href: "/approvals/admin/hr-categories" },
        { label: "Publication Types", href: "/approvals/admin/publications" },
        { label: "Departments", href: "/approvals/admin/departments" },
        { label: "User Permissions", href: "/approvals/admin/access" },
        { label: "Notification Settings", href: "/approvals/admin/settings" },
        { label: "Full Audit Log", href: "/approvals/admin/audit" },
      ],
    },
    {
      label: "Edit Approval Forms", href: "/approvals/admin/approval-forms",
      children: [
        { label: "HR Form", href: "/approvals/admin/approval-forms/hr" },
        { label: "Expenditure Form", href: "/approvals/admin/approval-forms/expenditure" },
        { label: "Budget Form", href: "/approvals/admin/approval-forms/budget" },
      ],
    },
    { label: "Watching", href: "/approvals/admin/watching" },
  ];
}

/** The module's own frame: its sidebar beside the pages and the heading with the bell above them. Everything that reads the session is in here. */
async function Frame({ children }: { children: React.ReactNode }) {
  await connection();
  const user = await requirePage();
  const [unread, links] = await Promise.all([unreadCount(user.id), sidebarFor(user)]);
  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <aside className="w-full shrink-0 lg:sticky lg:top-20 lg:w-72">
        <MobileMenu label="Approval System menu"><ApprovalsSidebar links={[...links, ...hostSetupLinks(user)]} /></MobileMenu>
      </aside>
      <div className="min-w-0 flex-1">
        <Suspense fallback={null}>
          <ModuleHeader roles={user.roles} unread={unread} />
        </Suspense>
        <div className="page-slot mt-6">{children}</div>
      </div>
    </div>
  );
}

/**
 * Approval System opens inside ERP's own frame (its header and main menu), with its own sidebar beside the pages (the App Hub put the same
 * sidebar inside the hub's frame). The ported pages' styles are scoped to .apr-root (approvals.css and approvals-theme.css), so ERP's own
 * look does not change.
 */
export default function ApprovalsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="apr-root">
      <Toaster>
        <ConfirmProvider>
          <NotConnectedNotice />
          <Suspense fallback={<TableSkeleton rows={8} />}>
            <Frame>{children}</Frame>
          </Suspense>
        </ConfirmProvider>
      </Toaster>
    </div>
  );
}
