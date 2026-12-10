import type { Metadata } from "next";

/**
 * Public Payment Desk pages: the page a Recommending Authority opens from an emailed link, and the page a
 * submitter opens to correct a sent-back request. No sign-in and no ERP menu: the secret link is the key,
 * and every page and API behind it checks that token on the server.
 */
export const metadata: Metadata = { title: "Payment Desk", robots: { index: false, follow: false } };

export default function PublicDeskLayout({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto min-h-screen w-full max-w-5xl px-4 py-8 md:px-6">{children}</main>;
}
