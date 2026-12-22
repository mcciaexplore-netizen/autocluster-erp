import { Mail, Phone, Search } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomerListRow } from "@/lib/crm-m3-data";

/** The read-only customer list: a plain search form (reloads the page with ?q=) and the companies with their contact people. */
export function CustomerListView({ rows, capped, q }: { rows: CustomerListRow[]; capped: boolean; q: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-4 wrap-anywhere">
      <form method="get" className="flex flex-wrap items-end gap-3" role="search" aria-label="Search the customer list">
        <div className="relative min-w-60 flex-1">
          <label htmlFor="cl-q" className="sr-only">
            Search by company, city or contact person
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id="cl-q" name="q" type="search" defaultValue={q} placeholder="Search by company, city or contact person" className="h-12 pl-11" />
        </div>
        <Button type="submit" className="h-12">
          Search
        </Button>
        {q ? (
          <Button asChild variant="ghost" className="h-12">
            <Link href="/customer-list">Clear</Link>
          </Button>
        ) : null}
      </form>

      {!rows.length ? (
        <p className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">{q ? "No company or contact person matches. Try fewer letters." : "There are no companies in the list yet."}</p>
      ) : (
        <>
          <ul className="flex min-w-0 flex-col gap-3" aria-label="Companies">
            {rows.map((c) => (
              <li key={c.id} className="min-w-0 rounded-2xl border bg-card p-4">
                <h2 className="text-lg font-semibold wrap-anywhere">{c.name}</h2>
                {c.city ? <p className="text-sm text-muted-foreground">{c.city}</p> : null}
                {c.contacts.length ? (
                  <ul className="mt-3 grid gap-3 md:grid-cols-2" aria-label={`Contact people at ${c.name}`}>
                    {c.contacts.map((k) => (
                      <li key={k.id} className="min-w-0 rounded-xl bg-secondary/50 p-3">
                        <p className="font-medium">
                          {k.name}
                          {k.designation ? <span className="font-normal text-muted-foreground"> · {k.designation}</span> : null}
                        </p>
                        <ul className="mt-1 flex flex-col gap-0.5 text-sm">
                          {k.phones.map((n) => (
                            <li key={n} className="flex items-center gap-2">
                              <Phone className="size-4 text-muted-foreground" aria-hidden />
                              <a href={`tel:${n}`} className="text-primary underline-offset-4 hover:underline">
                                {n}
                              </a>
                            </li>
                          ))}
                          {k.emails.map((e) => (
                            <li key={e} className="flex items-center gap-2">
                              <Mail className="size-4 text-muted-foreground" aria-hidden />
                              <a href={`mailto:${e}`} className="break-all text-primary underline-offset-4 hover:underline">
                                {e}
                              </a>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">No contact person added yet.</p>
                )}
              </li>
            ))}
          </ul>
          {capped ? <p className="text-sm text-muted-foreground">Showing the first {rows.length} companies. Type a name in the search box to find the others.</p> : null}
        </>
      )}
    </div>
  );
}
