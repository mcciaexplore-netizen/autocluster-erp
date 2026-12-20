import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { CalibrationDue } from "@/components/maintenance/calibration-due";
import { getCalibrationDue } from "@/lib/maintenance-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Calibration due" };

export default function CalibrationPage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <CalibrationDue data={await getCalibrationDue()} />;
}
