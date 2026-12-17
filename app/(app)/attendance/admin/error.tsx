"use client";

import { SectionError } from "@/components/attendance/host/SectionError";

/** A page here that fails shows this inside the Attendance Admin frame (its menu stays), not a blank screen. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return <SectionError error={error} retry={retry} home="/attendance/admin" homeLabel="Attendance Admin home" />;
}
