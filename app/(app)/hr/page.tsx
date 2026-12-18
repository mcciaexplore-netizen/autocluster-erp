import { forbidden, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { HrStudioRoot } from "@/components/hrstudio/HrStudioRoot";
import { Skeleton } from "@/components/ui/skeleton";
import { canAny } from "@/lib/auth/can";
import { getCurrentUser } from "@/lib/auth/current-user";

/** Reads who is signed in to ERP1, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

/**
 * Signed in to ERP1 is all it takes: HR Studio opens straight away, with the person's own HR Studio access
 * (lib/hrstudio/sso.ts). ERP1's frame (app/(app)/layout.tsx) already sends signed-out visitors to sign-in.
 */
async function Gate() {
  await connection();
  const me = await getCurrentUser();
  if (!me) redirect("/sign-in?next=%2Fhr");
  if (me.mustChangePassword) redirect("/change-password?next=%2Fhr");
  // A shared shop-floor tablet session is for Today's work only.
  if (me.floor) forbidden();
  if (!canAny(me, ["hr.use", "hr.manage", "hr.setup"])) forbidden();
  return <HrStudioRoot />;
}

export default function HrPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Gate />
    </Suspense>
  );
}
