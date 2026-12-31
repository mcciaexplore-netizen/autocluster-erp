import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import type { TdsPageData } from "@/lib/invoicing-docs-data";
import { rs, rupees } from "./format";
import { TdsDetails } from "./tds-details";

/** The tax customers deducted in a quarter, customer by customer, so Accounts can match each certificate. */
export function TdsView({ data }: { data: TdsPageData }) {
  const href = (quarter: string, only: string) => `/invoicing/dues/tds?${new URLSearchParams({ quarter, ...(only ? { only } : {}) }).toString()}`;
  const companies = [...new Map(data.rows.map((r) => [r.companyId, r])).values()];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
          <Link href="/invoicing/dues">
            <ArrowLeft aria-hidden /> Dues
          </Link>
        </Button>
        <h1 className="text-2xl font-semibold">TDS receivable</h1>
        <p className="text-muted-foreground">Tax the customers deducted, by the day the payment was received.</p>
      </div>
      <nav aria-label="Quarter" className="flex flex-wrap gap-2">
        {data.quarters.map((q) => (
          <Button key={q.key} asChild size="sm" variant={q.key === data.quarter.key ? "default" : "outline"}>
            <Link href={href(q.key, data.only)} aria-current={q.key === data.quarter.key ? "page" : undefined}>
              {q.label}
            </Link>
          </Button>
        ))}
      </nav>
      <div className="grid gap-3 sm:grid-cols-2">
        <Total label={`Deducted in ${data.quarter.label}`} value={rupees(data.totalPaise)} />
        <Total label={`Certificate not received (${data.withoutCount})`} value={rupees(data.withoutPaise)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline">
          <Link href={href(data.quarter.key, data.only ? "" : "missing")}>{data.only ? "Show all" : "Only without a certificate"}</Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <a href={href(data.quarter.key, data.only).replace("/tds?", "/tds/export?")} download>
            Download for Excel
          </a>
        </Button>
      </div>
      {companies.length ? (
        companies.map((c) => {
          const rows = data.rows.filter((r) => r.companyId === c.companyId);
          return (
            <section key={c.companyId} className="rounded-2xl border bg-card p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold wrap-anywhere">{c.company}</h2>
                <span className="font-semibold tabular-nums">{rupees(rows.reduce((a, r) => a + r.paise, 0))}</span>
              </div>
              <p className="text-sm text-muted-foreground">PAN: {c.pan || "not recorded"}</p>
              <ul className="mt-2 flex flex-col divide-y text-sm">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <Link href={`/invoicing/invoices/${r.docId}`} className="font-medium text-primary underline-offset-2 hover:underline wrap-anywhere">
                        {r.number}
                      </Link>
                      <span className="text-muted-foreground"> · received on {formatDate(r.paidOn)}</span>
                      <TdsDetails p={r} mayChange={data.can.payments} />
                    </div>
                    <span className="tabular-nums">{rs(r.tds)}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      ) : (
        <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">{data.only && data.totalPaise ? "Every certificate of this quarter has been received." : "No TDS was deducted in this quarter."}</p>
      )}
    </div>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
