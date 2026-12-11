import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ExternalLink } from "lucide-react";
import { AreaGate } from "@/components/auth/area-gate";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { can } from "@/lib/auth/can";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isDemoMode } from "@/lib/auth/demo-mode";
import { mealsLinks } from "@/lib/meals";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Meals" };

export default function MealsPage() {
  return (
    <AreaGate perm="meals.open" area="Meals">
      <PageHeader title="Meals" description="The organisation's meal management app: meal counts, coupons and the scanner phones. It opens in a new tab, with its own sign-in." />
      <Suspense fallback={<Skeleton className="h-40 max-w-xl rounded-2xl" />}>
        <Body />
      </Suspense>
    </AreaGate>
  );
}

async function Body() {
  await connection();
  const box = "flex max-w-xl flex-col gap-3 rounded-2xl border bg-card p-5";
  if (isDemoMode()) {
    return (
      <div className={box}>
        <p className="text-sm">In the real ERP, this opens the organisation&apos;s own meal management app in a new tab. This demo isn&apos;t linked to it.</p>
        <div>
          <Button disabled>
            <ExternalLink className="size-4" aria-hidden /> Open meal management
          </Button>
        </div>
      </div>
    );
  }
  const [links, me] = await Promise.all([mealsLinks(), getCurrentUser()]);
  if (!links.adminUrl) {
    return (
      <div className={box}>
        <h2 className="font-semibold text-primary">Meal management isn&apos;t linked yet</h2>
        <p className="text-sm text-muted-foreground">Once an admin adds the meal app&apos;s address, Meals in the menu opens it directly.</p>
        {me && can(me, "settings.edit") ? (
          <div>
            <Button asChild variant="outline">
              <Link href="/settings/meals">Link it in Settings &gt; Meals</Link>
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Ask an admin to link it.</p>
        )}
      </div>
    );
  }
  return (
    <div className={box}>
      <div>
        <Button asChild>
          <a href={links.adminUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-4" aria-hidden /> Open meal management
          </a>
        </Button>
      </div>
      {links.scannerUrl ? <p className="text-xs text-muted-foreground">Scanner phones open: <span className="break-all">{links.scannerUrl}</span></p> : null}
    </div>
  );
}
