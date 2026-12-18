import { Menu } from "lucide-react";
import Link from "next/link";
import { SITE } from "@/lib/events/site";
import { cn } from "@/lib/utils";

export interface SiteInfo {
  orgName: string;
  orgAddress: string;
  orgPhone: string;
  orgEmail: string;
  logoUrl: string | null;
}

const link = (path: string) => `${SITE.base}${path}`;

/**
 * The top of the Auto Cluster website: logo, the menu, and the Enquire button. "Events" is where you are (it is this ERP's
 * own page; the other items go to the main website). No scripts: the phone menu is a plain <details>.
 */
export function SiteHeader({ logoUrl }: { logoUrl: string | null }) {
  const items = SITE.nav.map((n) => ({ ...n, href: "here" in n && n.here ? "/website/events" : link(n.path) }));
  const logo = (
    <a href={SITE.base} aria-label="Auto Cluster home" className="flex shrink-0 items-center">
      {/* The logo is a web address (Settings > Organisation, or the website's own), not one of the sites next/image is set up for. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={logoUrl || SITE.logo} alt="Auto Cluster" className="h-14 w-auto" />
    </a>
  );
  return (
    <header className="sticky top-0 z-30 bg-white shadow-[0_1px_12px_rgba(0,86,122,0.10)]">
      <div className="mx-auto flex h-20 max-w-7xl items-center justify-between gap-6 px-4 md:px-6">
        {logo}
        <nav aria-label="Main menu" className="hidden items-center gap-9 lg:flex">
          {items.map((n) => (
            <Link
              key={n.label}
              href={n.href}
              aria-current={"here" in n && n.here ? "page" : undefined}
              className={cn(
                "border-b-2 py-1.5 text-[17px] font-bold tracking-wide uppercase",
                "here" in n && n.here ? "border-[#00567A] text-[#00567A]" : "border-transparent text-[#00567A] hover:border-[#00A0E3]",
              )}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="hidden items-center gap-5 lg:flex">
          <span aria-hidden className="text-xl text-[#00567A]">
            |
          </span>
          <a href={link(SITE.enquire)} className="rounded-full bg-[#393185] px-6 py-2.5 text-sm font-semibold text-white shadow-md hover:bg-[#2e2770]">
            Enquire
          </a>
        </div>
        <details className="group relative lg:hidden">
          <summary className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg border text-[#00567A]" aria-label="Open menu">
            <Menu className="size-6" aria-hidden />
          </summary>
          <div className="absolute right-0 mt-2 flex w-64 flex-col gap-1 rounded-xl border bg-white p-3 shadow-lg">
            {items.map((n) => (
              <Link key={n.label} href={n.href} className="rounded-lg px-3 py-2.5 text-base font-bold tracking-wide text-[#00567A] uppercase hover:bg-[#F1F8FC]">
                {n.label}
              </Link>
            ))}
            <a href={link(SITE.enquire)} className="mt-1 rounded-full bg-[#393185] px-5 py-2.5 text-center text-sm font-semibold text-white">
              Enquire
            </a>
          </div>
        </details>
      </div>
    </header>
  );
}

/** The bottom of the page: who the organisation is and how to reach it (from Settings > Organisation), the policies, and the social links. */
export function SiteFooter({ info }: { info: SiteInfo }) {
  return (
    <footer className="mt-16 bg-[#F1F8FC] text-[#3a3b42]">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 md:grid-cols-[1.4fr_1fr_1fr] md:px-6">
        <div>
          <p className="text-lg font-bold text-[#00567A]">{info.orgName}</p>
          <p className="mt-2 max-w-sm whitespace-pre-line text-sm leading-relaxed">{info.orgAddress}</p>
        </div>
        <div className="flex flex-col gap-2 text-sm">
          <p className="font-bold tracking-wide text-[#00567A] uppercase">Contact</p>
          {info.orgPhone ? (
            <a href={`tel:${info.orgPhone.replace(/[^+\d]/g, "")}`} className="hover:underline">
              {info.orgPhone}
            </a>
          ) : null}
          {info.orgEmail ? (
            <a href={`mailto:${info.orgEmail}`} className="hover:underline">
              {info.orgEmail}
            </a>
          ) : null}
        </div>
        <div className="flex flex-col gap-2 text-sm">
          <p className="font-bold tracking-wide text-[#00567A] uppercase">More</p>
          {SITE.legal.map((l) => (
            <a key={l.label} href={link(l.path)} className="hover:underline">
              {l.label}
            </a>
          ))}
          <p className="mt-2 font-bold tracking-wide text-[#00567A] uppercase">Follow us</p>
          <div className="flex gap-4">
            {SITE.social.map((s) => (
              <a key={s.label} href={s.href} target="_blank" rel="noopener noreferrer" className="hover:underline">
                {s.label}
              </a>
            ))}
          </div>
        </div>
      </div>
      <p className="border-t border-[#cfe3ee] py-4 text-center text-xs text-[#3a3b42]/70">© {new Date().getFullYear()} {info.orgName}</p>
    </footer>
  );
}
