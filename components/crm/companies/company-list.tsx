import { AlertTriangle, Search } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CompanyRow } from "@/lib/crm-m3-data";
import { stateByCode } from "@/lib/india";

type Lists = { types: { id: string; name: string; isActive: boolean }[]; tags: { id: string; name: string; isActive: boolean }[] };

/** The company table with a plain search form (no scripts needed: it reloads the page with ?q=&type=&tag=). */
export function CompanyList({ rows, lists, filters }: { rows: CompanyRow[]; lists: Lists; filters: { q?: string; type?: string; tag?: string } }) {
  const select = "h-11 rounded-xl border bg-card px-3 text-base";
  return (
    <div className="flex flex-col gap-4">
      <form method="get" className="flex flex-wrap items-end gap-3" role="search" aria-label="Search companies">
        <div className="relative min-w-60 flex-1">
          <label htmlFor="co-q" className="sr-only">
            Search by company name or city
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id="co-q" name="q" type="search" defaultValue={filters.q ?? ""} placeholder="Search by company name or city" className="h-12 pl-11" />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="co-type" className="text-sm font-medium">
            Customer type
          </label>
          <select id="co-type" name="type" defaultValue={filters.type ?? ""} className={select}>
            <option value="">Any type</option>
            {lists.types.filter((t) => t.isActive).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="co-tag" className="text-sm font-medium">
            Tag
          </label>
          <select id="co-tag" name="tag" defaultValue={filters.tag ?? ""} className={select}>
            <option value="">Any tag</option>
            {lists.tags.filter((t) => t.isActive).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" className="h-12">
          Search
        </Button>
        {filters.q || filters.type || filters.tag ? (
          <Button asChild variant="ghost" className="h-12">
            <Link href="/crm/companies">Clear</Link>
          </Button>
        ) : null}
      </form>

      {!rows.length ? (
        <p className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">
          {filters.q || filters.type || filters.tag ? "No company matches. Try fewer letters or clear the filters." : "No companies yet. They are added when you save an enquiry, or with “Add company”."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <table className="w-full min-w-[56rem] text-left text-sm">
            <caption className="sr-only">Companies</caption>
            <thead className="bg-secondary/60 text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">Company</th>
                <th scope="col" className="px-4 py-3 font-semibold">Contact person</th>
                <th scope="col" className="px-4 py-3 font-semibold">Customer type and tags</th>
                <th scope="col" className="px-4 py-3 font-semibold">Enquiries</th>
                <th scope="col" className="px-4 py-3 font-semibold">Certificates</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((c) => (
                <tr key={c.id} className="align-top hover:bg-secondary/30">
                  <td className="max-w-72 min-w-44 px-4 py-3 wrap-anywhere">
                    <Link href={`/crm/companies/${c.id}`} title={c.name} className="line-clamp-2 text-base font-semibold text-primary underline-offset-4 hover:underline">
                      {c.name}
                    </Link>
                    <div className="line-clamp-2 text-muted-foreground">{[c.city, stateByCode(c.stateCode)?.name].filter(Boolean).join(", ")}</div>
                  </td>
                  <td className="max-w-64 min-w-40 px-4 py-3 wrap-anywhere">
                    {c.primaryContact ? (
                      <>
                        <div className="line-clamp-2 font-medium" title={c.primaryContact}>{c.primaryContact}</div>
                        <div className="line-clamp-2 text-muted-foreground">{[c.primaryPhone, c.primaryEmail].filter(Boolean).join(" · ")}</div>
                      </>
                    ) : (
                      <span className="text-muted-foreground">No contact yet</span>
                    )}
                  </td>
                  <td className="max-w-64 px-4 py-3 wrap-anywhere">
                    <div className="flex flex-wrap gap-1.5">
                      {c.types.map((t) => (
                        <span key={t.id} className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                          {t.name}
                        </span>
                      ))}
                      {c.tags.map((t) => (
                        <span key={t.id} className="rounded-full border bg-secondary px-2.5 py-0.5 text-xs font-medium">
                          {t.name}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {c.enquiries} {c.openEnquiries ? <span className="text-muted-foreground">({c.openEnquiries} open)</span> : null}
                  </td>
                  <td className="px-4 py-3">
                    {c.certificateAlerts.length ? (
                      <ul className="flex flex-col gap-1">
                        {c.certificateAlerts.map((a) => (
                          <li key={a.kind} className="flex items-start gap-1.5 text-amber-800">
                            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> <span>{a.message}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-muted-foreground">OK</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {rows.length} {rows.length === 1 ? "company" : "companies"}
      </p>
    </div>
  );
}
