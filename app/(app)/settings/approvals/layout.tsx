import "@/components/approvals/approvals.css";
import "@/components/approvals/approvals-theme.css";
import { NotConnectedNotice } from "@/components/approvals/NotConnectedNotice";
import { ConfirmProvider } from "@/components/approvals/host/ConfirmDialog";
import { Toaster } from "@/components/approvals/host/Toast";
import { ModuleSubnav } from "@/components/settings/module-subnav";

/** Checks who is signed in on each page (requirePage), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

/** Settings > Approvals: the Approval System's set-up screens (they were under /approvals/admin; next.config redirects the old addresses). */
const LINKS = [
  { href: "/settings/approvals/settings", label: "Notifications" },
  { href: "/settings/approvals/approval-forms", label: "Approval forms" },
  { href: "/settings/approvals/categories", label: "Expense types" },
  { href: "/settings/approvals/hr-categories", label: "HR request types" },
  { href: "/settings/approvals/publications", label: "Publication types" },
  { href: "/settings/approvals/departments", label: "Departments" },
  { href: "/settings/approvals/access", label: "Access" },
  { href: "/settings/approvals/watching", label: "Watching" },
  { href: "/settings/approvals/import", label: "Imports", also: ["/settings/approvals/historical-import"] },
  { href: "/settings/approvals/audit", label: "Audit log" },
];

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="apr-root">
      <Toaster>
        <ConfirmProvider>
          <ModuleSubnav label="Approvals set-up" links={[{ href: "/settings/approvals", label: "Overview" }, ...LINKS]} />
          <NotConnectedNotice />
          <div className="page-slot mt-4">{children}</div>
        </ConfirmProvider>
      </Toaster>
    </div>
  );
}
