"use client";

import { FileText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { startSalesOrderAction } from "@/lib/actions/invoicing";

/** "Make a sales order" on an accepted quotation: starts the draft and opens it. */
export function MakeOrderButton({ quotationId }: { quotationId: string }) {
  const router = useRouter();
  const { pending, run } = useAct();
  return (
    <Button type="button" disabled={pending} onClick={() => run(() => startSalesOrderAction(quotationId), undefined, (r) => router.push(`/invoicing/sales-orders/${r.id}`))}>
      <FileText aria-hidden /> {pending ? "Starting…" : "Make a sales order"}
    </Button>
  );
}
