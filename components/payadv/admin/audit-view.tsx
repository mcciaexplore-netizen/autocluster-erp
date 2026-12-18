import Link from "next/link";
import { whenIst } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AUDIT_PAGE_SIZE, actionLabel, auditQuery, summarizeDetails, type AuditFilters } from "@/lib/payadv/admin/audit-filters";

export interface AuditRowView {
  id: string;
  at: string;
  action: string;
  actor: string;
  details: unknown;
  ip: string | null;
  serial: string | null;
}

const BASE = "/settings/payment-desk/audit";

/** The organisation's audit log: a plain search form (works without scripts), newest first, paged. Read only. */
export function AuditView({ rows, total, page, pages, actions, filters }: { rows: AuditRowView[]; total: number; page: number; pages: number; actions: string[]; filters: AuditFilters }) {
  const filtered = !!(filters.from || filters.to || filters.action || filters.actor || filters.serial);
  const first = (page - 1) * AUDIT_PAGE_SIZE + 1;
  return (
    <>
      <form method="get" action={BASE} className="mb-5 flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          From
          <Input type="date" name="from" defaultValue={filters.from ?? ""} className="h-10 w-40" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          To
          <Input type="date" name="to" defaultValue={filters.to ?? ""} className="h-10 w-40" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          What happened
          <select name="action" defaultValue={filters.action ?? ""} className="h-10 w-52 rounded-lg border border-input bg-card px-2 text-sm text-foreground">
            <option value="">Anything</option>
            {actions.map((a) => (
              <option key={a} value={a}>
                {actionLabel(a)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Who
          <Input type="search" name="actor" defaultValue={filters.actor ?? ""} placeholder="Part of a name" className="h-10 w-44" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Request number
          <Input type="search" name="serial" defaultValue={filters.serial ?? ""} placeholder="e.g. 2026-27/0001" className="h-10 w-48" />
        </label>
        <Button type="submit" className="h-10">
          Search
        </Button>
        {filtered ? (
          <Button asChild variant="ghost" className="h-10">
            <Link href={BASE}>Clear</Link>
          </Button>
        ) : null}
      </form>

      <p className="mb-3 text-sm text-muted-foreground">
        {total === 0 ? "Nothing recorded for these filters." : `Showing ${first.toLocaleString("en-IN")} to ${Math.min(total, first + rows.length - 1).toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}, newest first. Times are India time.`}
      </p>

      {rows.length ? (
        <>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="rounded-2xl border bg-card p-4 text-sm">
                <p className="font-medium">{actionLabel(r.action)}</p>
                <p className="mt-1 text-muted-foreground">
                  {r.actor} · {whenIst.format(new Date(r.at))}
                </p>
                {r.serial ? <p className="mt-1 font-mono text-xs">{r.serial}</p> : null}
                {r.details ? <p className="mt-1 text-xs text-muted-foreground">{summarizeDetails(r.details)}</p> : null}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">When</th>
                  <th className="px-3 py-3 font-medium">Who</th>
                  <th className="px-3 py-3 font-medium">What happened</th>
                  <th className="px-3 py-3 font-medium">Request</th>
                  <th className="px-3 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">{whenIst.format(new Date(r.at))}</td>
                    <td className="px-3 py-3">{r.actor}</td>
                    <td className="px-3 py-3 font-medium">{actionLabel(r.action)}</td>
                    <td className="px-3 py-3 font-mono text-xs whitespace-nowrap">{r.serial ?? "-"}</td>
                    <td className="max-w-sm px-3 py-3 text-xs text-muted-foreground">{summarizeDetails(r.details) || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {pages > 1 ? (
        <nav aria-label="Pages" className="mt-5 flex items-center justify-between gap-3">
          {page > 1 ? (
            <Button asChild variant="outline">
              <Link href={`${BASE}${auditQuery(filters, page - 1)}`}>Previous</Link>
            </Button>
          ) : (
            <span />
          )}
          <span className="text-sm text-muted-foreground">
            Page {page} of {pages}
          </span>
          {page < pages ? (
            <Button asChild variant="outline">
              <Link href={`${BASE}${auditQuery(filters, page + 1)}`}>Next</Link>
            </Button>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </>
  );
}
