"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { startSalesOrderAction } from "@/lib/actions/invoicing";
import { formatDate } from "@/lib/format";
import type { InvoicingHomeData } from "@/lib/invoicing-docs-data";
import { KIND_TAG, Notice, StatusTag, rs } from "./doc-parts";

const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

function Section({ title, hint, count, children, action }: { title: string; hint?: string; count?: number; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-primary">
          {title} {count != null ? <span className="text-sm font-normal text-muted-foreground">({count})</span> : null}
        </h2>
        {action}
      </div>
      {hint ? <p className="mb-2 text-sm text-muted-foreground">{hint}</p> : null}
      {children}
    </section>
  );
}

/** Invoicing home: what is waiting (accepted quotations with no order, open POs) and the latest sales orders and invoices. */
export function InvoicingHome({ data }: { data: InvoicingHomeData }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const n = data.notices;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Invoicing</h1>
        <p className="text-muted-foreground">Sales orders from accepted quotations, tax and proforma invoices, and the purchase orders they are billed against.</p>
      </div>
      {n.salesOrder || n.taxInvoice ? <Notice>{[n.salesOrder, n.taxInvoice].filter((x, i, a) => x && a.indexOf(x) === i).join(" ")}</Notice> : null}
      {n.institute ? <Notice tone="info">{n.institute}</Notice> : null}

      <Section title="Accepted quotations waiting for a sales order" count={data.waiting.length} hint="A sales order is made from an accepted quotation.">
        {data.waiting.length ? (
          <ul className="flex flex-col divide-y">
            {data.waiting.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <Link href={`/quotations/${q.id}`} className={linkCls}>
                  {q.quoteNo}
                </Link>
                <span className="text-muted-foreground wrap-anywhere">{q.company}</span>
                <span className="text-muted-foreground">{q.deptCode}</span>
                <span className="text-muted-foreground">{formatDate(q.quoteDate)}</span>
                {data.can.so ? (
                  <Button type="button" size="sm" className="ml-auto" disabled={pending} onClick={() => run(() => startSalesOrderAction(q.id), undefined, (r) => router.push(`/invoicing/sales-orders/${r.id}`))}>
                    Make a sales order
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Every accepted quotation has a sales order.</p>
        )}
      </Section>

      <Section title="Purchase orders with something left to invoice" count={data.openPos.length} hint="The PO amount less the raised tax invoices (cancelled ones do not count).">
        {data.openPos.length ? (
          <div className="overflow-x-auto">
            <ul className="flex flex-col divide-y text-sm md:hidden">
              {data.openPos.map((p) => (
                <li key={p.purchaseOrderId} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>
                      {p.poNumber} <span className="text-muted-foreground">{formatDate(p.poDate)}</span>
                    </span>
                    <span className="font-medium tabular-nums">{rs(p.balance)} left</span>
                  </div>
                  <p className="wrap-anywhere">{p.company}</p>
                  <p className="text-xs text-muted-foreground">
                    PO amount {rs(p.poAmount)} · invoiced {rs(p.invoiced)}
                  </p>
                  <p className="text-xs">
                    {p.orders.map((o, i) => (
                      <span key={o.id}>
                        {i ? ", " : ""}
                        <Link href={`/invoicing/sales-orders/${o.id}`} className={linkCls}>
                          {o.number ?? "draft"}
                        </Link>
                      </span>
                    ))}
                  </p>
                </li>
              ))}
            </ul>
            <table className="hidden w-full min-w-[40rem] text-left text-sm md:table">
              <thead className="text-xs text-muted-foreground uppercase">
                <tr>
                  <th className="py-2 pr-2">PO</th>
                  <th className="py-2 pr-2">Customer</th>
                  <th className="py-2 pr-2">Sales orders</th>
                  <th className="py-2 pr-2 text-right">PO amount</th>
                  <th className="py-2 pr-2 text-right">Invoiced</th>
                  <th className="py-2 text-right">Left</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.openPos.map((p) => (
                  <tr key={p.purchaseOrderId}>
                    <td className="py-2 pr-2">
                      {p.poNumber} <span className="text-muted-foreground">{formatDate(p.poDate)}</span>
                    </td>
                    <td className="py-2 pr-2 wrap-anywhere">{p.company}</td>
                    <td className="py-2 pr-2">
                      {p.orders.map((o, i) => (
                        <span key={o.id}>
                          {i ? ", " : ""}
                          <Link href={`/invoicing/sales-orders/${o.id}`} className={linkCls}>
                            {o.number ?? "draft"}
                          </Link>
                        </span>
                      ))}
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums">{rs(p.poAmount)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{rs(p.invoiced)}</td>
                    <td className="py-2 text-right font-medium tabular-nums">{rs(p.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No purchase order has anything left to invoice.</p>
        )}
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Latest sales orders" action={<Link href="/invoicing/sales-orders" className={linkCls}>All sales orders</Link>} hint={data.drafts.orders ? `${data.drafts.orders} draft${data.drafts.orders === 1 ? "" : "s"} not confirmed yet.` : undefined}>
          {data.orders.length ? (
            <ul className="flex flex-col divide-y text-sm">
              {data.orders.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-2 py-2">
                  <Link href={`/invoicing/sales-orders/${o.id}`} className={linkCls}>
                    {o.number ?? "Draft"}
                  </Link>
                  <StatusTag status={o.status} />
                  <span className="text-muted-foreground wrap-anywhere">{o.company}</span>
                  <span className="ml-auto font-medium tabular-nums">{rs(o.grandTotal)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No sales orders yet.</p>
          )}
        </Section>
        <Section title="Latest invoices" action={<Link href="/invoicing/invoices" className={linkCls}>All invoices</Link>} hint={data.drafts.invoices ? `${data.drafts.invoices} draft${data.drafts.invoices === 1 ? "" : "s"} not raised yet.` : undefined}>
          {data.invoices.length ? (
            <ul className="flex flex-col divide-y text-sm">
              {data.invoices.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2 py-2">
                  <Link href={`/invoicing/invoices/${i.id}`} className={linkCls}>
                    {i.number ?? `${KIND_TAG[i.kind] ?? "Document"} (draft)`}
                  </Link>
                  <StatusTag status={i.status} />
                  <span className="text-muted-foreground wrap-anywhere">{i.company}</span>
                  <span className="ml-auto font-medium tabular-nums">{rs(i.grandTotal)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No invoices yet.</p>
          )}
        </Section>
      </div>
    </div>
  );
}
