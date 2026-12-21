"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { DateRangeFilter } from "@/components/common/date-range-filter";
import type { DateRange } from "@/lib/date-ranges";
import { rangeAddress, type RangeKind } from "@/lib/invoicing/list-range";

/**
 * The date filter of an Invoicing list: the shared day / week / month / ... / custom picker, kept in the page address (like the CRM list),
 * so a filtered list can be refreshed and shared. Changing it keeps the other filters and goes back to the first page.
 */
export function ListDateFilter({ value, label, prefix = "", fyStartMonth, noAll }: { value: DateRange | null; label: string; prefix?: RangeKind; fyStartMonth?: number; noAll?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const change = (r: DateRange | null) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(rangeAddress(r, prefix))) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    next.delete("page");
    const qs = next.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };
  return (
    <div className={pending ? "opacity-70" : undefined}>
      <DateRangeFilter label={label} value={value} onChange={change} fyStartMonth={fyStartMonth} noAll={noAll} />
    </div>
  );
}
