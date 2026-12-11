import type { Metadata } from "next";
import AutoClusterMediaApp from "@/components/autocluster-media/AutoClusterMediaApp";

/** Like every page in the app (each sits in the signed-in frame), it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Auto Cluster Media" };

/**
 * Auto Cluster Media is the standalone media-monitoring archive (Archive, Reports and About; the same filters, cards,
 * report builder and metadata correction), shown inside ERP1's frame. Its styles are scoped under ".acm-root" so they
 * cannot change the rest of ERP1 (components/autocluster-media/*.scoped.css). It loads the same two web fonts as the original.
 */
export default function AutoClusterMediaPage() {
  return (
    <>
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      <link rel="stylesheet" precedence="default" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Outfit:wght@400;500;600;700&display=swap" />
      <AutoClusterMediaApp />
    </>
  );
}
