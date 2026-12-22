import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import type { InvoiceListData, SalesOrderListData } from "@/lib/invoicing-docs-data";
import { rangeQuery } from "@/lib/invoicing/list-range";
import { Notice, StatusTag } from "./doc-parts";
import { KIND_TAG, rs } from "./format";
import { ListDateFilter } from "./list-date-filter";

const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";
const inputCls = "h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function Pager({ base, params, page, pageSize, total }: { base: string; params: Record<string, string>; page: number; pageSize: number; total: number }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const href = (p: number) => {
    const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)), page: String(p) });
    return `${base}?${q.toString()}`;
  };
  return (
    <nav aria-label="Pages" className="mt-3 flex items-center justify-between gap-2 text-sm">
      {page > 1 ? (
        <Button asChild variant="outline" size="sm">
          <Link href={href(page - 1)}>Previous</Link>
        </Button>
      ) : (
        <span />
      )}
      <span className="text-muted-foreground">
        Page {page} of {pages} · {total} in all
      </span>
      {page < pages ? (
        <Button asChild variant="outline" size="sm">
          <Link href={href(page + 1)}>Next</Link>
        </Button>
      ) : (
        <span />
      )}
    </nav>
  );
}

/** The date range goes with the search when its form is sent (the form would otherwise forget it). */
function KeepRange({ range }: { range: SalesOrderListData["range"] }) {
  return (
    <>
      {Object.entries(rangeQuery(range)).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  );
}

export function SalesOrderList({ data }: { data: SalesOrderListData }) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Sales orders</h1>
        <p className="text-muted-foreground">A sales order is made from an accepted quotation. Start one from the Overview page, or from the quotation.</p>
      </div>
      {data.notice ? <Notice>{data.notice}</Notice> : null}
      <form method="get" className="grid gap-2 rounded-2xl border bg-card p-3 sm:grid-cols-[1fr_12rem_auto]">
        <input name="q" defaultValue={data.q} placeholder="Search number, customer, quotation or PO" className={inputCls} maxLength={80} aria-label="Search" />
        <select name="status" defaultValue={data.status} className={inputCls} aria-label="Status">
          <option value="">Any status</option>
          <option value="DRAFT">Draft</option>
          <option value="CONFIRMED">Confirmed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
        <KeepRange range={data.range} />
        <Button type="submit">Search</Button>
      </form>
      <ListDateFilter label="Sales order date" value={data.range} />
      {data.rows.length ? (
        <div className="overflow-x-auto rounded-2xl border bg-card p-3">
          <ul className="flex flex-col divide-y text-sm md:hidden">
            {data.rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/invoicing/sales-orders/${r.id}`} className={linkCls}>
                    {r.number ?? "Draft"}
                  </Link>
                  <StatusTag status={r.status} />
                </div>
                <p className="wrap-anywhere">{r.company}</p>
                <p className="text-xs text-muted-foreground wrap-anywhere">{[formatDate(r.soDate), r.quotationNo && `quotation ${r.quotationNo}`, r.poNumber && `PO ${r.poNumber}`].filter(Boolean).join(" · ")}</p>
                <p className="tabular-nums">
                  {rs(r.grandTotal)} <span className="text-xs text-muted-foreground">· invoiced {rs(r.invoiced)}</span>
                </p>
              </li>
            ))}
          </ul>
          <table className="hidden w-full min-w-[44rem] text-left text-sm md:table">
            <thead className="text-xs text-muted-foreground uppercase">
              <tr>
                <th className="py-2 pr-2">Number</th>
                <th className="py-2 pr-2">Date</th>
                <th className="py-2 pr-2">Customer</th>
                <th className="py-2 pr-2">Quotation</th>
                <th className="py-2 pr-2">PO</th>
                <th className="py-2 pr-2 text-right">Total</th>
                <th className="py-2 pr-2 text-right">Invoiced</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 pr-2">
                    <Link href={`/invoicing/sales-orders/${r.id}`} className={linkCls}>
                      {r.number ?? "Draft"}
                    </Link>
                  </td>
                  <td className="py-2 pr-2 whitespace-nowrap">{formatDate(r.soDate)}</td>
                  <td className="py-2 pr-2 wrap-anywhere">{r.company}</td>
                  <td className="py-2 pr-2">{r.quotationNo}</td>
                  <td className="py-2 pr-2 wrap-anywhere">{r.poNumber}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{rs(r.grandTotal)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{rs(r.invoiced)}</td>
                  <td className="py-2">
                    <StatusTag status={r.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager base="/invoicing/sales-orders" params={{ q: data.q, status: data.status, ...rangeQuery(data.range) }} page={data.page} pageSize={data.pageSize} total={data.total} />
        </div>
      ) : (
        <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">No sales order matches.</p>
      )}
    </div>
  );
}

export function InvoiceList({ data }: { data: InvoiceListData }) {
  const notes = data.scope === "NOTES";
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{notes ? "Credit and debit notes" : "Invoices"}</h1>
        <p className="text-muted-foreground">{notes ? "A note is made from a raised tax invoice: open the invoice and use \"Make a credit note\" or \"Make a debit note\"." : "Tax invoices and proforma invoices. Start one from a confirmed sales order."}</p>
      </div>
      {data.notice ? <Notice>{data.notice}</Notice> : null}
      <form method="get" className="grid gap-2 rounded-2xl border bg-card p-3 sm:grid-cols-[1fr_14rem_11rem_auto]">
        <input name="q" defaultValue={data.q} placeholder="Search number, customer or sales order" className={inputCls} maxLength={80} aria-label="Search" />
        {notes ? (
          <select name="kind" defaultValue={data.kind} className={inputCls} aria-label="Kind">
            <option value="">Credit and debit notes</option>
            <option value="CREDIT">Credit notes</option>
            <option value="DEBIT">Debit notes</option>
          </select>
        ) : (
          <select name="kind" defaultValue={data.kind} className={inputCls} aria-label="Kind">
            <option value="">Tax and proforma</option>
            <option value="TAX">Tax invoices</option>
            <option value="PROFORMA">Proforma invoices</option>
          </select>
        )}
        <select name="status" defaultValue={data.status} className={inputCls} aria-label="Status">
          <option value="">Any status</option>
          <option value="DRAFT">Draft</option>
          <option value="RAISED">Raised</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
        <KeepRange range={data.range} />
        <Button type="submit">Search</Button>
      </form>
      <ListDateFilter label={notes ? "Note date" : "Invoice date"} value={data.range} />
      {data.rows.length ? (
        <div className="overflow-x-auto rounded-2xl border bg-card p-3">
          <ul className="flex flex-col divide-y text-sm md:hidden">
            {data.rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/invoicing/invoices/${r.id}`} className={linkCls}>
                    {r.number ?? "Draft"}
                  </Link>
                  <span>
                    <StatusTag status={r.status} />
                    {r.kind === "TAX" && r.status === "RAISED" ? <span className="ml-1.5 text-xs text-muted-foreground">{r.unregisteredBuyer ? "Unregistered buyer" : r.hasIrn ? "IRN entered" : "IRN not entered"}</span> : null}
                  </span>
                </div>
                <p className="wrap-anywhere">{r.company}</p>
                <p className="text-xs text-muted-foreground wrap-anywhere">{[KIND_TAG[r.kind], formatDate(r.docDate), r.salesOrderNumber && `order ${r.salesOrderNumber}`, r.dueDate && `due ${formatDate(r.dueDate)}`].filter(Boolean).join(" · ")}</p>
                <p className="tabular-nums">{rs(r.grandTotal)}</p>
              </li>
            ))}
          </ul>
          <table className="hidden w-full min-w-[46rem] text-left text-sm md:table">
            <thead className="text-xs text-muted-foreground uppercase">
              <tr>
                <th className="py-2 pr-2">Number</th>
                <th className="py-2 pr-2">Kind</th>
                <th className="py-2 pr-2">Date</th>
                <th className="py-2 pr-2">Customer</th>
                <th className="py-2 pr-2">Sales order</th>
                <th className="py-2 pr-2 text-right">Total</th>
                <th className="py-2 pr-2">Due</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 pr-2">
                    <Link href={`/invoicing/invoices/${r.id}`} className={linkCls}>
                      {r.number ?? "Draft"}
                    </Link>
                  </td>
                  <td className="py-2 pr-2">{KIND_TAG[r.kind]}</td>
                  <td className="py-2 pr-2 whitespace-nowrap">{formatDate(r.docDate)}</td>
                  <td className="py-2 pr-2 wrap-anywhere">{r.company}</td>
                  <td className="py-2 pr-2">{r.salesOrderNumber}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{rs(r.grandTotal)}</td>
                  <td className="py-2 pr-2 whitespace-nowrap">{r.dueDate ? formatDate(r.dueDate) : ""}</td>
                  <td className="py-2">
                    <StatusTag status={r.status} />
                    {r.kind === "TAX" && r.status === "RAISED" ? <span className="ml-1.5 text-xs text-muted-foreground">{r.unregisteredBuyer ? "Unregistered buyer" : r.hasIrn ? "IRN entered" : "IRN not entered"}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager base={notes ? "/invoicing/notes" : "/invoicing/invoices"} params={{ q: data.q, kind: data.kind, status: data.status, ...rangeQuery(data.range) }} page={data.page} pageSize={data.pageSize} total={data.total} />
        </div>
      ) : (
        <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">{notes ? "No note matches." : "No invoice matches."}</p>
      )}
    </div>
  );
}
