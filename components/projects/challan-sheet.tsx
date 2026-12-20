"use client";

import { ArrowLeft, Download, Printer } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { challanStatusLabel } from "@/lib/projects/challan";
import { formatDate } from "@/lib/format";
import type { ChallanSheet } from "@/lib/projects-data";

/** A challan on a printable page (the letterhead and company details come from Settings). "Print" uses the browser; "PDF" downloads the same sheet. */
export function ChallanPaper({ c }: { c: ChallanSheet }) {
  const out = c.direction === "OUT";
  const row = (l: string, v: string | null) => (v ? (
    <div className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-2 py-0.5 sm:grid-cols-[9rem_minmax(0,1fr)] print:grid-cols-[9rem_minmax(0,1fr)]">
      <dt className="min-w-0 wrap-anywhere text-neutral-600">{l}</dt>
      <dd className="min-w-0 wrap-anywhere">{v}</dd>
    </div>
  ) : null);
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button asChild variant="ghost">
          <Link href={`/projects/${c.projectId}`}>
            <ArrowLeft aria-hidden /> Back to the project
          </Link>
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => window.print()}>
            <Printer aria-hidden /> Print
          </Button>
          <Button asChild>
            <a href={`/projects/challans/${c.id}/pdf?download=1`}>
              <Download aria-hidden /> PDF
            </a>
          </Button>
        </div>
      </div>
      <article className="rounded-2xl border bg-white p-4 text-neutral-900 wrap-anywhere sm:p-8 print:rounded-none print:border-0 print:p-0">
        <header className="border-b-2 border-neutral-700 pb-3 text-center">
          {c.org.isoLine ? <p className="text-xs text-neutral-600">{c.org.isoLine}</p> : null}
          {c.org.orgName ? <p className="text-xl font-semibold">{c.org.orgName}</p> : null}
          {c.org.letterhead ? <p className="text-xs text-neutral-600">{c.org.letterhead}</p> : null}
          {c.org.registeredOffice ? <p className="text-xs text-neutral-600">{c.org.registeredOffice}</p> : null}
          {c.org.website ? <p className="text-xs text-neutral-600">{c.org.website}</p> : null}
        </header>
        <h1 className="my-4 text-center text-lg font-semibold tracking-wide">{out ? "RETURNABLE CHALLAN (OUT)" : "CHALLAN (IN): MATERIAL RECEIVED BACK"}</h1>
        <dl className="text-sm">
          {row("Challan number", c.number)}
          {row("Date", formatDate(c.challanDate))}
          {row("Status", challanStatusLabel(c.direction, c.status))}
          {row(out ? "Sent to" : "Received from", c.vendor.name)}
          {row("Address", c.vendor.address)}
          {row("Phone", c.vendor.phone)}
          {row("Email", c.vendor.email)}
          {row("Project", `${c.ref} (${c.company})`)}
          {row("Purpose", c.purpose)}
          {out ? row("Expected back by", c.expectedReturnOn ? formatDate(c.expectedReturnOn) : null) : null}
          {row("Against challan out", c.outNumber)}
        </dl>
        <table className="mt-4 w-full border-collapse text-sm">
          <thead>
            <tr className="bg-neutral-100">
              <th className="border border-neutral-500 p-1.5 text-left font-medium">Sr no</th>
              <th className="border border-neutral-500 p-1.5 text-left font-medium">Item</th>
              <th className="border border-neutral-500 p-1.5 text-right font-medium">Quantity</th>
              <th className="border border-neutral-500 p-1.5 text-left font-medium">Unit</th>
            </tr>
          </thead>
          <tbody>
            {c.items.map((i, k) => (
              <tr key={k}>
                <td className="border border-neutral-500 p-1.5">{k + 1}</td>
                <td className="border border-neutral-500 p-1.5 wrap-anywhere">{i.description}</td>
                <td className="border border-neutral-500 p-1.5 text-right">{Number(i.quantity)}</td>
                <td className="border border-neutral-500 p-1.5 wrap-anywhere">{i.unit ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {c.note ? <p className="mt-3 text-sm">Note: {c.note}</p> : null}
        {c.cancelReason ? <p className="mt-3 text-sm">Cancelled: {c.cancelReason}</p> : null}
        <div className="mt-16 flex justify-between gap-4 text-center text-sm">
          <p className="w-48 max-w-[48%] border-t border-neutral-700 pt-1">{c.by ? `Prepared by ${c.by}` : "Prepared by"}</p>
          <p className="w-48 max-w-[48%] border-t border-neutral-700 pt-1">{out ? "Received by the vendor" : "Received by us"}</p>
        </div>
      </article>
    </div>
  );
}
