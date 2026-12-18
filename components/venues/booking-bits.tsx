"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BOOKING_STATUS, type BookingStatus } from "@/lib/venues/booking-rules";

/** ₹1,23,456 or ₹1,23,456.50. */
export const rupees = (p: number | null | undefined) => `₹${((p ?? 0) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** 12 Jan 2027, or 12 Jan 2027 to 14 Jan 2027. */
export const dateRange = (a: string, b: string) => (a === b ? formatDate(a) : `${formatDate(a)} to ${formatDate(b)}`);

/** 12 Jan 2027, 5:30 pm (India time). */
export const when = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "");

export function StatusBadge({ status, className }: { status: BookingStatus; className?: string }) {
  const s = BOOKING_STATUS[status];
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-medium whitespace-nowrap", s.cls, className)} title={s.help}>
      {s.label}
    </span>
  );
}

/** Changes some of the page address's ?params (null removes one), without scrolling. */
export function useParamPatch() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const set = (patch: Record<string, string | null>, push = false) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    const href = qs ? `${pathname}?${qs}` : pathname;
    start(() => (push ? router.push(href, { scroll: false }) : router.replace(href, { scroll: false })));
  };
  return { params, set, pending };
}
