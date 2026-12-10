"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, ChevronLeft } from "lucide-react";

/**
 * Module-local copy of the hub's BackLink (src/components/BackLink.tsx).
 *
 * The hub counts the pages opened in a tab in its frame (HubFrame) and BackLink reads that count to know whether there is a page of the
 * hub to return to. ERP has no such frame, so the count is kept here: `PagesSeen` (rendered by HubBackLink, which sits in the Approval
 * System sidebar and so is on every page of the module) adds one to it whenever the module's address changes.
 */
const PAGES_SEEN = "apr:pagesSeen";

/** Counts the pages opened in this tab (inside the Approval System), so BackLink's `history` knows whether there is a page to go back to. */
function PagesSeen() {
  const pathname = usePathname();
  useEffect(() => {
    try { sessionStorage.setItem(PAGES_SEEN, String(Number(sessionStorage.getItem(PAGES_SEEN) ?? "0") + 1)); } catch {}
  }, [pathname]);
  return null;
}

/**
 * "← Back" at the top of a page, to the page it belongs under. With `history`, it goes back to the page the person came from inside the module
 * (the list a request was opened from), and to `href` when they arrived from somewhere else (a notification, a link in an email).
 */
export function BackLink({ href, label = "Back", history = false }: { href: string; label?: string; history?: boolean }) {
  const router = useRouter();
  const onClick = (e: React.MouseEvent) => {
    if (!history) return;
    let cameFromHub = false;
    try { cameFromHub = Number(sessionStorage.getItem(PAGES_SEEN) ?? "0") > 1; } catch {}
    if (cameFromHub && window.history.length > 1) { e.preventDefault(); router.back(); }
  };
  return (
    <Link href={href} onClick={onClick} className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-primary">
      <ArrowLeft size={14} aria-hidden /> {label}
    </Link>
  );
}

/**
 * "‹ Home" at the top of the module's sidebar, above its name: back to ERP's home page (the hub's "‹ App Hub" link). The hub's AdminBackLink
 * (Administrator's section pages) has no counterpart in ERP and is not copied.
 */
export function HubBackLink() {
  return (
    <>
      <PagesSeen />
      <Link href="/" className="mb-2 inline-flex items-center gap-1 px-4 text-xs text-muted transition-colors hover:text-primary">
        <ChevronLeft size={14} aria-hidden /> Home
      </Link>
    </>
  );
}
