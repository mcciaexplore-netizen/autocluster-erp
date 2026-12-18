import { DM_Sans } from "next/font/google";
import { Suspense } from "react";
import { SiteFooter, SiteHeader } from "@/components/events/site-frame";
import { publicSiteInfo } from "@/lib/events-data";

/**
 * The frame of every public page under /website (the Events page and an event's own page): the Auto Cluster website's
 * header and footer around the page, in the website's own look (DM Sans, white header, teal menu, indigo Enquire button),
 * so a visitor sees one website. The pages themselves are in ./events.
 */
const dmSans = DM_Sans({ variable: "--font-dm-sans", subsets: ["latin"], display: "swap" });

export default function WebsiteLayout({ children }: LayoutProps<"/website">) {
  return (
    <div className={`${dmSans.variable} flex min-h-dvh flex-col bg-white font-[family-name:var(--font-dm-sans)] text-[#3a3b42]`}>
      <Suspense fallback={<SiteHeader logoUrl={null} />}>
        <Header />
      </Suspense>
      <div className="flex-1">{children}</div>
      <Suspense fallback={<div className="mt-16 h-48 bg-[#F1F8FC]" />}>
        <Footer />
      </Suspense>
    </div>
  );
}

async function Header() {
  const info = await publicSiteInfo();
  return <SiteHeader logoUrl={info.logoUrl} />;
}

async function Footer() {
  return <SiteFooter info={await publicSiteInfo()} />;
}
