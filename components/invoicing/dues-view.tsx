import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import type { DuesPageData } from "@/lib/invoicing-docs-data";
import { AGE_BUCKETS, daysOverdue, daysSince, DUES_SHOW, type DuesShow } from "@/lib/invoicing/dues";
import { rangeQuery } from "@/lib/invoicing/list-range";
import { Notice } from "./doc-parts";
import { FollowUpForm, FollowUpNotes } from "./follow-up-notes";
import { rupees } from "./format";
import { ListDateFilter } from "./list-date-filter";

const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

const lateText = (late: number) => (late > 0 ? `${late} ${late === 1 ? "day" : "days"} late` : late === 0 ? "Due today" : "Not yet due");

/** What customers owe: the total by age, each customer's total by age, and every invoice with something still to be paid. */
export function DuesView({ data }: { data: DuesPageData }) {
  const { ageing: a, rows, today, credits } = data;
  const creditOf = (companyId: string) => credits.companies.find((c) => c.companyId === companyId)?.creditPaise ?? 0;
  // Going to one customer, or back to everyone, keeps the invoice dates that were asked for.
  const kept: Record<string, string> = { ...rangeQuery(data.range), ...rangeQuery(data.dueRange, "due"), ...(data.show ? { show: data.show } : {}) };
  const dues = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ ...extra, ...kept }).toString();
    return q ? `/invoicing/dues?${q}` : "/invoicing/dues";
  };
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Dues{data.company ? `: ${data.company.name}` : ""}</h1>
        <p className="text-muted-foreground">
          What is still to be paid on raised tax invoices, after credit and debit notes, payments and TDS. The age is counted from the due date: &quot;0-30 days&quot; is due today up to 30 days late. The list also shows how many days have passed since the invoice date.
        </p>
      </div>
      {data.company && data.followUp ? <CustomerWindow p={data.followUp} canNote={data.can.payments} today={today} /> : null}
      {data.company ? (
        <div>
          <Button asChild variant="outline" size="sm">
            <Link href={dues()}>Show every customer</Link>
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-4">
        <ListDateFilter label="Invoice date" value={data.range} />
        <ListDateFilter label="Due date" value={data.dueRange} prefix="due" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {(Object.keys(DUES_SHOW) as DuesShow[]).map((k) => {
          const { show: _now, ...rest } = kept;
          void _now;
          const q = new URLSearchParams({ ...(data.company ? { company: data.company.id } : {}), ...rest, ...(k ? { show: k } : {}) }).toString();
          return (
            <Button key={k} asChild size="sm" variant={data.show === k ? "default" : "outline"}>
              <Link href={q ? `/invoicing/dues?${q}` : "/invoicing/dues"} aria-current={data.show === k ? "true" : undefined}>
                {DUES_SHOW[k]}
              </Link>
            </Button>
          );
        })}
        <Button asChild size="sm" variant="outline">
          <a href={`/invoicing/dues/export?${new URLSearchParams({ ...(data.company ? { company: data.company.id } : {}), ...kept }).toString()}`} download>
            Download for Excel
          </a>
        </Button>
        <Button asChild size="sm" variant="ghost">
          <Link href="/invoicing/dues/tds">TDS receivable</Link>
        </Button>
      </div>
      {data.remindersOn ? null : <Notice tone="info">Payment reminders are switched off in Settings, so nobody is reminded automatically.</Notice>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Box label="Total to be paid" value={rupees(a.totalPaise)} strong />
        {AGE_BUCKETS.map((b) => (
          <Box key={b.key} label={b.label} value={rupees(a.totals[b.key])} />
        ))}
        {data.tdsPaise > 0 ? <Box label="TDS deducted on these invoices" value={rupees(data.tdsPaise)} /> : null}
      </div>
      {credits.totalPaise > 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Box label="In credit (customers have paid more than is due)" value={rupees(credits.totalPaise)} />
        </div>
      ) : null}

      {a.companies.length ? (
        <>
          {data.company ? null : (
            <section className="overflow-x-auto rounded-2xl border bg-card p-3">
              <h2 className="mb-2 text-base font-semibold">By customer</h2>
              <ul className="flex flex-col divide-y text-sm md:hidden">
                {a.companies.map((c) => (
                  <li key={c.companyId} className="flex flex-col gap-1 py-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <Link href={dues({ company: c.companyId })} className={linkCls}>
                        {c.company}
                      </Link>
                      <span className="font-semibold tabular-nums">{rupees(c.totalPaise)}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {c.invoices} {c.invoices === 1 ? "invoice" : "invoices"}
                    </p>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                      {AGE_BUCKETS.filter((b) => c.buckets[b.key]).map((b) => (
                        <div key={b.key}>
                          <dt className="text-muted-foreground">{b.label}</dt>
                          <dd className="font-medium tabular-nums">{rupees(c.buckets[b.key])}</dd>
                        </div>
                      ))}
                      {creditOf(c.companyId) ? (
                        <div>
                          <dt className="text-muted-foreground">In credit</dt>
                          <dd className="font-medium tabular-nums">{rupees(creditOf(c.companyId))}</dd>
                        </div>
                      ) : null}
                    </dl>
                  </li>
                ))}
              </ul>
              <table className="hidden w-full min-w-[44rem] text-left text-sm md:table">
                <thead className="text-xs text-muted-foreground uppercase">
                  <tr>
                    <th className="py-2 pr-2">Customer</th>
                    <th className="py-2 pr-2 text-right">Invoices</th>
                    {AGE_BUCKETS.map((b) => (
                      <th key={b.key} className="py-2 pr-2 text-right">
                        {b.label}
                      </th>
                    ))}
                    <th className="py-2 pr-2 text-right">Total</th>
                    <th className="py-2 text-right">In credit</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {a.companies.map((c) => (
                    <tr key={c.companyId} className="align-top">
                      <td className="py-2 pr-2">
                        <Link href={dues({ company: c.companyId })} className={linkCls}>
                          {c.company}
                        </Link>
                      </td>
                      <td className="py-2 pr-2 text-right tabular-nums">{c.invoices}</td>
                      {AGE_BUCKETS.map((b) => (
                        <td key={b.key} className="py-2 pr-2 text-right tabular-nums">
                          {c.buckets[b.key] ? rupees(c.buckets[b.key]) : ""}
                        </td>
                      ))}
                      <td className="py-2 pr-2 text-right font-semibold tabular-nums">{rupees(c.totalPaise)}</td>
                      <td className="py-2 text-right tabular-nums">{creditOf(c.companyId) ? rupees(creditOf(c.companyId)) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="overflow-x-auto rounded-2xl border bg-card p-3">
            <h2 className="mb-2 text-base font-semibold">Invoices to be paid</h2>
            <ul className="flex flex-col divide-y text-sm md:hidden">
              {rows.map((r) => (
                <li key={r.docId} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <Link href={`/invoicing/invoices/${r.docId}`} className={linkCls}>
                      {r.number}
                    </Link>
                    <span className="font-semibold tabular-nums">{rupees(r.balancePaise)}</span>
                  </div>
                  <p className="wrap-anywhere">{r.company}</p>
                  <p className="text-xs text-muted-foreground">
                    Due {formatDate(r.dueDate)} · {lateText(daysOverdue(r.dueDate, today))} · {daysSince(r.docDate, today)} {daysSince(r.docDate, today) === 1 ? "day" : "days"} since the invoice · invoice total {rupees(r.grandPaise)}
                    {r.receivedPaise ? ` · received ${rupees(r.receivedPaise)}` : ""}
                    {r.tdsPaise ? ` · TDS ${rupees(r.tdsPaise)}` : ""}
                  </p>
                </li>
              ))}
            </ul>
            <table className="hidden w-full min-w-[50rem] text-left text-sm md:table">
              <thead className="text-xs text-muted-foreground uppercase">
                <tr>
                  <th className="py-2 pr-2">Invoice</th>
                  <th className="py-2 pr-2">Customer</th>
                  <th className="py-2 pr-2">Due on</th>
                  <th className="py-2 pr-2">Late by</th>
                  <th className="py-2 pr-2">Days since invoice</th>
                  <th className="py-2 pr-2 text-right">Invoice total</th>
                  <th className="py-2 pr-2 text-right">Received</th>
                  <th className="py-2 pr-2 text-right">TDS</th>
                  <th className="py-2 text-right">Still to be paid</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => {
                  const late = daysOverdue(r.dueDate, today);
                  return (
                    <tr key={r.docId} className="align-top">
                      <td className="py-2 pr-2">
                        <Link href={`/invoicing/invoices/${r.docId}`} className={linkCls}>
                          {r.number}
                        </Link>
                      </td>
                      <td className="py-2 pr-2 wrap-anywhere">{r.company}</td>
                      <td className="py-2 pr-2 whitespace-nowrap">{formatDate(r.dueDate)}</td>
                      <td className="py-2 pr-2 whitespace-nowrap">{late > 0 ? `${late} ${late === 1 ? "day" : "days"}` : late === 0 ? "Due today" : "Not yet due"}</td>
                      <td className="py-2 pr-2 whitespace-nowrap tabular-nums">{daysSince(r.docDate, today)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{rupees(r.grandPaise)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{r.receivedPaise ? rupees(r.receivedPaise) : ""}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{r.tdsPaise ? rupees(r.tdsPaise) : ""}</td>
                      <td className="py-2 text-right font-semibold tabular-nums">{rupees(r.balancePaise)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </>
      ) : (
        <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">{data.range || data.dueRange || data.show ? "No invoice matches." : "Nothing is waiting to be paid."}</p>
      )}

      {credits.companies.length ? (
        <section className="overflow-x-auto rounded-2xl border bg-card p-3">
          <h2 className="mb-1 text-base font-semibold">Customers in credit</h2>
          <p className="mb-2 text-sm text-muted-foreground">
            The customer paid, and a credit note came after. This money is theirs: refund it or set it against another invoice. It is never counted as a negative amount in the age columns above.
          </p>
          <ul className="flex flex-col divide-y text-sm md:hidden">
            {data.creditRows.map((r) => (
              <li key={r.docId} className="flex flex-col gap-1 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/invoicing/invoices/${r.docId}`} className={linkCls}>
                    {r.number}
                  </Link>
                  <span className="font-semibold tabular-nums">{rupees(-r.balancePaise)}</span>
                </div>
                <p className="wrap-anywhere">{r.company}</p>
              </li>
            ))}
          </ul>
          <table className="hidden w-full min-w-[32rem] text-left text-sm md:table">
            <thead className="text-xs text-muted-foreground uppercase">
              <tr>
                <th className="py-2 pr-2">Invoice</th>
                <th className="py-2 pr-2">Customer</th>
                <th className="py-2 text-right">In credit</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.creditRows.map((r) => (
                <tr key={r.docId} className="align-top">
                  <td className="py-2 pr-2">
                    <Link href={`/invoicing/invoices/${r.docId}`} className={linkCls}>
                      {r.number}
                    </Link>
                  </td>
                  <td className="py-2 pr-2 wrap-anywhere">{r.company}</td>
                  <td className="py-2 text-right font-semibold tabular-nums">{rupees(-r.balancePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}

/** One customer's payments in one window: every invoice, what came in, and the follow-up notes. */
function CustomerWindow({ p, canNote, today }: { p: NonNullable<DuesPageData["followUp"]>; canNote: boolean; today: string }) {
  const owing = p.invoices.filter((i) => i.balancePaise > 0);
  return (
    <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
      <h2 className="text-base font-semibold">Payment follow-up</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Invoices ({p.invoices.length})</h3>
          <ul className="mt-1 flex max-h-80 flex-col divide-y overflow-y-auto text-sm">
            {p.invoices.map((i) => (
              <li key={i.docId} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
                <Link href={`/invoicing/invoices/${i.docId}`} className={linkCls}>
                  {i.number}
                </Link>
                <span className="tabular-nums">
                  {rupees(i.grandPaise)} · {i.balancePaise > 0 ? <strong>{rupees(i.balancePaise)} to be paid</strong> : i.balancePaise < 0 ? `${rupees(-i.balancePaise)} in credit` : "Paid"}
                </span>
                <span className="w-full text-xs text-muted-foreground">
                  {formatDate(i.docDate)}
                  {i.balancePaise > 0 && i.dueDate ? ` · due ${formatDate(i.dueDate)}, ${lateText(daysOverdue(i.dueDate, today)).toLowerCase()}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Payments received ({p.payments.length})</h3>
          {p.payments.length ? (
            <ul className="mt-1 flex max-h-80 flex-col divide-y overflow-y-auto text-sm">
              {p.payments.map((x) => (
                <li key={x.id} className="py-2 wrap-anywhere">
                  <span className="font-medium tabular-nums">{rupees(x.amountPaise)}</span>
                  {x.tdsPaise ? ` + TDS ${rupees(x.tdsPaise)}` : ""} on {formatDate(x.paidOn)}
                  <span className="block text-xs text-muted-foreground">
                    Invoice {x.number}
                    {x.reference ? ` · ${x.reference}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">Nothing has been received yet.</p>
          )}
        </div>
      </div>
      <div>
        <h3 className="text-sm font-semibold">Follow-ups</h3>
        <FollowUpNotes notes={p.notes} />
        {canNote && owing.length ? <FollowUpForm invoices={owing} today={today} /> : null}
      </div>
    </section>
  );
}

function Box({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0 rounded-2xl border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={strong ? "text-lg font-semibold tabular-nums" : "text-base tabular-nums"}>{value}</p>
    </div>
  );
}
