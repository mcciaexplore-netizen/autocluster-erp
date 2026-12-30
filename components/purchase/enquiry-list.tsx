import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/common/page-header";
import { Tag } from "@/components/projects/ui";
import { formatDate } from "@/lib/format";
import type { EnquiryListView } from "@/lib/purchase/enquiry-views";

/** The enquiries flagged Outsource that wait for vendors (Purchase > Vendor enquiries). Cards, so nothing runs sideways on a phone. */
export function EnquiryList({ data }: { data: EnquiryListView }) {
  return (
    <>
      <PageHeader title="Vendor enquiries" description="Enquiries that need a vendor, for the whole job or for some parts. Ask several vendors at once if they can do the work, and keep what each one answers." />
      {data.rows.length ? (
        <ul className="flex flex-col gap-3">
          {data.rows.map((r) => (
            <li key={r.leadId}>
              <Link href={`/purchase/enquiries/${r.leadId}`} className="flex min-h-11 items-start justify-between gap-3 rounded-2xl border bg-card p-4 transition-colors hover:bg-muted/50">
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="text-base">{r.leadNo}</strong>
                    {r.enquiries === 0 ? <Tag tone="soon">No vendor asked yet</Tag> : r.openEnquiries ? <Tag tone="info">{r.answered} of {r.asked} answered</Tag> : <Tag tone="closed">All enquiries ended</Tag>}
                    {r.canDo ? <Tag tone="ok">{r.canDo} can do it</Tag> : null}
                  </span>
                  <span className="text-base wrap-anywhere">{r.title}</span>
                  <span className="text-sm text-muted-foreground wrap-anywhere">
                    {r.companyName} · {r.why}
                    {r.movedAt ? ` · moved ${formatDate(r.movedAt)}` : ""}
                  </span>
                </span>
                <ChevronRight className="mt-1 size-5 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border border-dashed p-6 text-base text-muted-foreground">
          No enquiry is waiting for vendors. When the head of department approves a feasibility form that says “Feasible, with vendor help”, the enquiry appears here and you get a notice.
        </p>
      )}
    </>
  );
}
