import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { moduleOn } from "@/lib/module-switches";
import { CorrectionScreen } from "@/components/payadv/request/correction-screen";
import { Skeleton } from "@/components/ui/skeleton";
import { loadEditByToken } from "@/lib/payadv/form/correction";

/**
 * The page a submitter opens from the "sent back" email to correct and resubmit a request (port of the original's
 * app/edit/[token]/page.tsx). No sign-in: the secret link is the key. The organisation is the one the link's request belongs to
 * (never read from a cookie or the address). An unknown, used or expired link all show the same plain message.
 */
export const instant = false;

export const metadata: Metadata = { title: "Correct and resubmit" };

export default function EditLinkPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="mx-auto h-96 max-w-4xl rounded-2xl" />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  if (!(await moduleOn("payment-desk"))) notFound(); // Settings > Modules: Payment Desk switched off
  const { token } = await params;
  const correction = await loadEditByToken(token);
  if (!correction) {
    return (
      <div className="mx-auto flex w-full max-w-lg flex-col items-center justify-center gap-4 px-6 py-24 text-center">
        <h1 className="font-title text-2xl text-primary">This link is no longer valid</h1>
        <p className="text-sm text-muted-foreground">This edit link has expired, has already been used, or does not exist. Please contact the Accounts department for help with this Payment Advice.</p>
      </div>
    );
  }
  return <CorrectionScreen correction={correction} />;
}
