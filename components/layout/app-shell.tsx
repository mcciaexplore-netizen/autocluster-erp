import { approvalsEnabled } from "@/lib/approvals/flags";
import { siteOrigin } from "@/lib/site-url";
import Link from "next/link";
import { Suspense } from "react";
import { NavLinkList, NavLinks } from "./nav-links";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/current-user";
import { mealsMenuAddress } from "@/lib/meals";
import { navFor } from "./nav";
import { UserMenu } from "./user-menu";
import { FloorBar } from "@/components/floor/floor-context";
import { DemoChip } from "@/components/demo/try-as";
import { TRY_AS_ROLES } from "@/db/demo-users";
import { isDemoMode } from "@/lib/auth/demo-mode";
import { LogoMark, Wordmark } from "@/components/brand/brand";
import { NoticeBell } from "@/components/notices/notice-bell";
import { db } from "@/db";
import { followUpsToShow } from "@/db/follow-up-notices";
import { unreadNotices } from "@/db/notice-reader";
import { FollowUpPopup } from "@/components/notices/follow-up-popup";
import { can } from "@/lib/auth/can";
import { getOrgName } from "@/lib/data";

/** The product (ERPOne) with the organisation using it underneath, so the two stay clearly separate. */
function Logo() {
  return (
    <Link href="/" className="flex min-w-0 items-center gap-2.5 rounded-lg" aria-label="ERPOne, go to Home">
      <LogoMark size={40} />
      <span className="min-w-0 leading-tight">
        <Wordmark className="block text-lg" />
        <Suspense fallback={null}>
          <OrgName />
        </Suspense>
      </span>
    </Link>
  );
}

async function OrgName() {
  const { name, show } = await getOrgName();
  // Settings > "Show company name under the logo" off: only ERPOne shows.
  if (!show || !name) return null;
  return (
    <span className="block h-4 max-w-[9rem] truncate text-xs text-muted-foreground sm:max-w-[16rem] md:max-w-xs" title={name || undefined}>
      {name}
    </span>
  );
}

/**
 * The signed-in person's menu. Also the safety net for every page: a session that has ended
 * (signed out elsewhere, deactivated) goes to sign-in, and a temporary password must be changed first.
 */
async function LiveUserMenu() {
  const me = await getCurrentUser();
  if (!me) redirect("/sign-in");
  if (me.mustChangePassword) redirect("/change-password");
  // A PIN session on a shared shop-floor device: no account menu, just "Done".
  if (me.floor) return <FloorBar name={me.name} />;
  // The bell is on every page, for everyone who is signed in (Issue #125). On a phone the menu then shows only its icon; the name is inside it.
  const bell = <NoticeBell initial={await unreadNotices(db, me.id)} />;
  const menu = <UserMenu name={me.name} roles={me.roles.map((r) => r.name)} compact />;
  if (!isDemoMode())
    return (
      <div className="flex shrink-0 items-center gap-1">
        {bell}
        {menu}
      </div>
    );
  // Demo site: which role this is, and "Switch role".
  const role = TRY_AS_ROLES.find((r) => r.name === me.name)?.role ?? (me.roles.map((r) => r.name).join(" + ") || "No role");
  return (
    <div className="flex shrink-0 items-center gap-1 sm:gap-2">
      <DemoChip label={`${role} (${me.name})`} roles={TRY_AS_ROLES} />
      {bell}
      {menu}
    </div>
  );
}

/** Today's follow-ups, for a quotation person or a head of department, once a day. A problem here never stops a page. */
async function LiveFollowUps() {
  const me = await getCurrentUser();
  if (!me || me.floor || me.mustChangePassword) return null;
  const items = await followUpsToShow(db, me.id, { crm: can(me, "crm.view"), quotations: can(me, "quotes.view") }).catch(() => []);
  return items.length ? <FollowUpPopup items={items} /> : null;
}

/** Only the areas the signed-in person can view. */
async function LiveNav({ variant }: { variant: "side" | "bottom" }) {
  const me = await getCurrentUser();
  // Remembers this site's own address for emails sent outside a request, where APP_URL isn't set (lib/site-url.ts).
  await siteOrigin();
  const allowed = me ? navFor(me.grants, approvalsEnabled() ? [] : ["/approvals"]) : ["/"];
  // Meals opens the meal app in a new tab once it is linked (never in demo mode).
  const meals = allowed.includes("/meals") ? await mealsMenuAddress() : null;
  return <NavLinks variant={variant} allowed={allowed} external={meals ? { "/meals": meals } : undefined} />;
}

/**
 * data-erp-chrome marks what HR Studio hides when it shows an ERP1 page in its own frame (components/hr-link/embed.ts): the skip link, the
 * header, the side menu and the phone bottom bar. The small script that does the hiding is in the root layout (app/layout.tsx), where a
 * script is rendered once and never again by the browser.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        data-erp-chrome
        href="#main"
        className="sr-only z-50 rounded-lg bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to main content
      </a>

      <header data-erp-chrome className="sticky top-0 z-30 flex h-16 items-center justify-between border-b bg-card/95 px-4 backdrop-blur md:px-6 print:hidden">
        <Logo />
        <Suspense fallback={<UserMenu name={null} roles={[]} />}>
          <LiveUserMenu />
        </Suspense>
        <Suspense fallback={null}>
          <LiveFollowUps />
        </Suspense>
      </header>

      <div className="flex flex-1">
        <nav
          data-erp-chrome
          aria-label="Main"
          className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-60 shrink-0 flex-col gap-1 overflow-y-auto border-r bg-card p-3 md:flex print:hidden [&>*]:shrink-0"
        >
          <Suspense fallback={<NavLinkList variant="side" pathname={null} allowed={["/"]} />}>
            <LiveNav variant="side" />
          </Suspense>
        </nav>

        <main id="main" className="min-w-0 flex-1 px-4 pt-6 pb-28 md:px-8 md:pt-8 md:pb-12 print:p-0">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>

      <nav
        data-erp-chrome
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 grid auto-cols-fr grid-flow-col border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
      >
        <Suspense fallback={<NavLinkList variant="bottom" pathname={null} allowed={["/"]} />}>
          <LiveNav variant="bottom" />
        </Suspense>
      </nav>
    </div>
  );
}
