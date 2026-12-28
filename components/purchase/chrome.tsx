"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCan } from "@/components/auth/permissions-provider";
import { Tag } from "@/components/projects/ui";
import type { Permission } from "@/lib/auth/permissions";
import { GRN_STATUS_LABEL, INSPECTION_LABEL, isGrnStatus, isInspectionResult, type GrnStatus } from "@/lib/purchase/grn";
import { isOrderStatus, ORDER_STATUS_LABEL, type OrderStatus } from "@/lib/purchase/orders";
import { REQUEST_STATUS_LABEL, URGENCY_LABEL, isRequestStatus, isUrgency, type RequestStatus } from "@/lib/purchase/requests";
import { VENDOR_STATE_LABEL, type VendorState } from "@/lib/purchase/vendors";
import { cn } from "@/lib/utils";

/** The Purchase tabs, in the order of the work: a request, its quotations, the order, the receipt, and the vendors. */
const TABS: { href: string; label: string; perm: Permission }[] = [
  { href: "/purchase/requests", label: "Requests", perm: "purchase.view" },
  { href: "/purchase/quotations", label: "Quotations and PCS", perm: "purchase.view" },
  { href: "/purchase/orders", label: "Purchase orders", perm: "purchase.view" },
  { href: "/purchase/grn", label: "Goods receipt", perm: "purchase.view" },
  { href: "/purchase/vendors", label: "Vendors", perm: "purchase.view" },
  { href: "/purchase/contracts", label: "Rate contracts", perm: "purchase.view" },
  { href: "/purchase/enquiries", label: "Vendor enquiries", perm: "purchase.view" },
];

/** The row of tabs on top of every Purchase page. Scrolls sideways inside itself on a phone, never the page. */
export function PurchaseTabs() {
  const path = usePathname();
  const can = useCan();
  const tabs = TABS.filter((t) => can(t.perm));
  return (
    <nav aria-label="Purchase" className="mb-6 -mx-1 flex gap-1 overflow-x-auto border-b px-1 print:hidden">
      {tabs.map((t) => {
        const active = path === t.href || path.startsWith(`${t.href}/`) || (t.href === "/purchase/requests" && path === "/purchase");
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn("-mb-px shrink-0 border-b-2 px-3 py-2.5 text-base font-medium whitespace-nowrap transition-colors", active ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

const VENDOR_TONE: Record<VendorState, "plain" | "info" | "ok" | "late" | "soon"> = { NONE: "plain", DRAFT: "plain", ASKED: "soon", APPROVED: "ok", REJECTED: "late" };

export function VendorStateTag({ state, active = true }: { state: VendorState; active?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Tag tone={VENDOR_TONE[state]}>{VENDOR_STATE_LABEL[state]}</Tag>
      {active ? null : <Tag tone="cancelled">Inactive</Tag>}
    </span>
  );
}

const REQUEST_TONE: Record<RequestStatus, "plain" | "info" | "ok" | "late" | "soon" | "closed"> = { DRAFT: "plain", ASKED: "soon", APPROVED: "ok", REJECTED: "late", CONVERTED: "closed" };

export function RequestStateTag({ status }: { status: string }) {
  return isRequestStatus(status) ? <Tag tone={REQUEST_TONE[status]}>{REQUEST_STATUS_LABEL[status]}</Tag> : <Tag>{status}</Tag>;
}

/** Only an urgent request is marked: Normal is the usual case and needs no tag. */
export function UrgencyTag({ urgency }: { urgency: string }) {
  return isUrgency(urgency) && urgency === "URGENT" ? <Tag tone="late">{URGENCY_LABEL.URGENT}</Tag> : null;
}

const ORDER_TONE: Record<OrderStatus, "plain" | "info" | "ok" | "late" | "soon" | "closed" | "cancelled"> = { DRAFT: "plain", ASKED: "soon", APPROVED: "ok", REJECTED: "late", CLOSED: "closed", CANCELLED: "cancelled" };

export function OrderStateTag({ status }: { status: string }) {
  return isOrderStatus(status) ? <Tag tone={ORDER_TONE[status]}>{ORDER_STATUS_LABEL[status]}</Tag> : <Tag>{status}</Tag>;
}

const GRN_TONE: Record<GrnStatus, "plain" | "info" | "ok" | "late" | "soon" | "closed" | "cancelled"> = { DRAFT: "plain", ASKED: "soon", ACCEPTED: "ok", REJECTED: "late", REVERSAL_ASKED: "soon", REVERSED: "closed", CANCELLED: "cancelled" };

export function GrnStateTag({ status }: { status: string }) {
  return isGrnStatus(status) ? <Tag tone={GRN_TONE[status]}>{GRN_STATUS_LABEL[status]}</Tag> : <Tag>{status}</Tag>;
}

export function InspectionTag({ result }: { result: string }) {
  return isInspectionResult(result) ? <Tag tone={result === "PASSED" ? "ok" : result === "FAILED" ? "late" : result === "PARTLY" ? "soon" : "plain"}>{INSPECTION_LABEL[result]}</Tag> : <Tag>{result}</Tag>;
}

