"use client";

import { Receipt } from "lucide-react";
import Link from "next/link";
import { Notice } from "@/components/lab/chrome";
import { useConfirm } from "@/components/common/confirm";
import { Tag, useAct } from "@/components/projects/ui";
import { Panel } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { markInvoicingStepAction } from "@/lib/actions/invoicing";
import type { ProjectInvoicingPanel } from "@/lib/invoicing-project-data";
import { formatINR } from "@/lib/pricing";
import { marginOf } from "@/lib/purchase/pcs";

const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";
const DOC_WORD: Record<string, string> = { TAX: "Tax invoice", PROFORMA: "Proforma invoice", CREDIT: "Credit note", DEBIT: "Debit note" };
const STATUS_WORD = (s: string) => (s === "DRAFT" ? "Draft" : s === "CONFIRMED" ? "Confirmed" : s === "RAISED" ? "Raised" : s === "CANCELLED" ? "Cancelled" : s.charAt(0) + s.slice(1).toLowerCase());
const STATUS_TONE = (s: string) => (s === "CONFIRMED" || s === "RAISED" ? "ok" : "plain");

/**
 * Sales orders and invoices on the project page, and the buttons for the steps Sales Order, Invoice and Payment Follow-up. A step is never
 * ticked by itself: the button asks first, and the server checks again that the work behind the step is really done.
 */
export function ProjectInvoicingPanel({ data, projectId }: { data: ProjectInvoicingPanel; projectId: string }) {
  const { pending, run } = useAct();
  const [dialog, confirm] = useConfirm();
  return (
    <Panel title="Sales order and invoices" icon={Receipt} action={data.limited ? undefined : <Link href="/invoicing" className="text-sm font-medium text-primary underline-offset-2 hover:underline">All invoicing</Link>}>
      {dialog}
      <div className="flex flex-col gap-3 text-sm">
        {data.limited ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Sales orders:</span>
          {data.orders.length ? (
            data.orders.map((o) => (
              <span key={o.id} className="inline-flex items-center gap-1.5">
                <Link href={`/invoicing/sales-orders/${o.id}`} className={linkCls}>
                  {o.number ?? "Draft order"}
                </Link>
                <Tag tone={STATUS_TONE(o.status)}>{STATUS_WORD(o.status)}</Tag>
              </span>
            ))
          ) : (
            <span className="text-muted-foreground">None yet. Make one from the accepted quotation.</span>
          )}
        </div>
        )}
        {data.limited ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Invoices:</span>
          {data.docs.length ? (
            data.docs.map((d) => (
              <span key={d.id} className="inline-flex items-center gap-1.5">
                <Link href={`/invoicing/invoices/${d.id}`} className={linkCls}>
                  {d.number ?? `Draft ${DOC_WORD[d.kind]?.toLowerCase() ?? "invoice"}`}
                </Link>
                <Tag tone={STATUS_TONE(d.status)}>{DOC_WORD[d.kind] ?? d.kind}</Tag>
                <Tag tone={STATUS_TONE(d.status)}>{STATUS_WORD(d.status)}</Tag>
              </span>
            ))
          ) : (
            <span className="text-muted-foreground">None yet.</span>
          )}
        </div>
        )}
        {data.docs.some((d) => d.kind === "TAX" && d.status === "RAISED") ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Still to be paid:</span>
            <span>{data.owed}</span>
          </div>
        ) : null}
        {data.outsourced ? <OutsourcedWork rows={data.outsourced} /> : null}
        {data.steps.map((s) => (
          <div key={s.key} className="flex flex-col gap-1.5 rounded-lg border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium wrap-anywhere">{s.name}</span>
              {s.done ? <Tag tone="ok">Done</Tag> : s.ready ? <Tag tone="info">Ready to tick</Tag> : <Tag tone="plain">Not yet</Tag>}
            </div>
            <p className="text-muted-foreground">{s.why}</p>
            {!s.done && s.ready && s.mayAct ? (
              <div>
                <Button
                  type="button"
                  size="sm"
                  disabled={pending}
                  onClick={async () => {
                    if (!(await confirm({ title: `Mark "${s.name}" as done?`, description: s.confirm, confirmLabel: "Yes, mark it done" }))) return;
                    run(() => markInvoicingStepAction(projectId, s.key, ""), `"${s.name}" is marked done.`);
                  }}
                >
                  {pending ? "Saving…" : "Mark this step done"}
                </Button>
              </div>
            ) : null}
            {!s.done && s.ready && !s.mayAct ? <Notice>The owner of this step marks it done here, once the work behind it is done.</Notice> : null}
          </div>
        ))}
      </div>
    </Panel>
  );
}

const PURCHASE_WORD = (s: string) => (s === "DRAFT" ? "Draft" : s === "ASKED" ? "Waiting for approval" : s === "APPROVED" ? "Approved" : s === "REJECTED" ? "Rejected" : s === "CONVERTED" ? "Order made" : s === "CLOSED" ? "Closed" : s === "CANCELLED" ? "Cancelled" : s);

/**
 * Outsourced work on this project, read from Purchase (MOM). Read only: a purchase request that names this project (or its enquiry), the
 * statement's figures and margin, and the orders made. Changes are made in Purchase; the links go there.
 */
/** Also on the sales order screen. */
export function OutsourcedWork({ rows }: { rows: NonNullable<ProjectInvoicingPanel["outsourced"]> }) {
  return (
    <div className="flex flex-col gap-2" data-testid="outsourced-work">
      <span className="font-medium">Outsourced work (from Purchase):</span>
      {rows.length ? (
        rows.map((r) => {
          const p = r.pcs;
          const margin = p ? marginOf(p.projectCostPaise, p.vendorCostPaise) : null;
          return (
            <div key={r.id} className="flex flex-col gap-1.5 rounded-lg border bg-muted/30 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/purchase/requests/${r.id}`} className={linkCls}>
                  {r.requestNo}
                </Link>
                <span className="wrap-anywhere">{r.title}</span>
                <Tag tone={r.status === "APPROVED" || r.status === "CONVERTED" ? "ok" : "plain"}>{PURCHASE_WORD(r.status)}</Tag>
              </div>
              {p ? (
                <p className="text-muted-foreground">
                  <Link href={`/purchase/pcs/${p.id}`} className={linkCls}>
                    {p.pcsNo}
                  </Link>
                  {p.vendorName ? `, supplier ${p.vendorName}` : ""}
                  {p.customerName ? `, customer ${p.customerName}` : ""}
                  {p.projectCostPaise != null ? `. Project cost ${formatINR(p.projectCostPaise)}` : ""}
                  {p.vendorCostPaise != null ? `, vendor cost ${formatINR(p.vendorCostPaise)}` : ""}
                  {p.acdriCostPaise != null ? `, ACDRI cost ${formatINR(p.acdriCostPaise)}` : ""}
                  {margin ? `, margin ${formatINR(margin.paise)} (${margin.percent})` : ""}
                  {" "}(figures are before GST)
                </p>
              ) : (
                <p className="text-muted-foreground">No comparison statement yet.</p>
              )}
              {r.orders.length ? (
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {r.orders.map((o) => (
                    <span key={o.id} className="inline-flex items-center gap-1.5">
                      <Link href={`/purchase/orders/${o.id}`} className={linkCls}>
                        {o.poNo}
                      </Link>
                      <span className="text-muted-foreground">
                        {o.vendorName}, {formatINR(o.totalPaise)}
                      </span>
                      <Tag tone={o.status === "APPROVED" || o.status === "CLOSED" ? "ok" : "plain"}>{PURCHASE_WORD(o.status)}</Tag>
                    </span>
                  ))}
                </p>
              ) : null}
            </div>
          );
        })
      ) : (
        <span className="text-muted-foreground">No purchase request names this project.</span>
      )}
    </div>
  );
}
