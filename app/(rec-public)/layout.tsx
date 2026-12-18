import { connection } from "next/server";
import { Suspense } from "react";
import { orgName } from "@/lib/recruitment/host-adapter";
import "@/components/recruitment/recruitment-theme.css";

/**
 * The Recruitment pages that work without signing in: /apply/<token> (the application form) and /offer/<token> (a candidate's offer). The
 * link is the key; proxy.ts lets these addresses through without an ERP session. They sit outside the signed-in layout (no ERP header or
 * menu), with this minimal one: the organisation's name (Settings > Organisation profile; the App Hub showed MCCIA's logo) and "Careers".
 */
async function Header() {
  await connection();
  const org = await orgName();
  return (
    <header className="flex h-16 items-center gap-3 border-b border-line bg-white px-5 sm:px-8">
      <span className="text-lg font-bold text-ink">{org}</span>
      <span className="border-l border-line pl-3 text-[0.68rem] font-bold uppercase tracking-widest text-primary">Careers</span>
    </header>
  );
}

export default function RecPublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="rec-root">
      <div className="min-h-dvh bg-alt">
        <Suspense fallback={<header className="h-16 border-b border-line bg-white" />}>
          <Header />
        </Suspense>
        <main className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
          <Suspense fallback={<div className="glass h-40 animate-pulse" />}>{children}</Suspense>
        </main>
      </div>
    </div>
  );
}
