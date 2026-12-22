"use client";

import { Download, FileText } from "lucide-react";
import Link from "next/link";
import { useConfirm } from "@/components/common/confirm";
import { useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { markOutboxSentAction, removeOutboxAction } from "@/lib/actions/invoicing";
import { formatDate } from "@/lib/format";
import type { OutboxPageData } from "@/lib/invoicing-docs-data";
import { NOT_CONNECTED } from "@/lib/invoicing/outbox";
import { rangeQuery } from "@/lib/invoicing/list-range";
import { KIND_TAG, Notice } from "./doc-parts";
import { ListDateFilter } from "./list-date-filter";

const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";
const dayOf = (d: Date | string) => new Date(d).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** The emails put together for customers. Nothing is sent from here: open the files, send them yourself, then press "I sent it". */
export function OutboxView({ data }: { data: OutboxPageData }) {
  const { pending, run } = useAct();
  const [dialog, confirm] = useConfirm();
  return (
    <div className="flex flex-col gap-4">
      {dialog}
      <div>
        <h1 className="text-2xl font-semibold">Outbox</h1>
        <p className="text-muted-foreground">Emails made for customers with an invoice, and the issued test reports that go with it.</p>
      </div>
      <Notice tone="info">{NOT_CONNECTED}</Notice>
      <nav aria-label="Outbox" className="flex gap-1.5">
        {(["WAITING", "SENT"] as const).map((s) => (
          <Button key={s} asChild size="sm" variant={data.status === s ? "default" : "outline"}>
            <Link href={`/invoicing/outbox?${new URLSearchParams({ ...(s === "SENT" ? { status: "SENT" } : {}), ...rangeQuery(data.range) })}`}>{s === "WAITING" ? "Waiting" : "Sent"}</Link>
          </Button>
        ))}
      </nav>
      <ListDateFilter label="Date the email was made" value={data.range} />
      {data.rows.length ? (
        <ul className="flex flex-col gap-3">
          {data.rows.map((o) => (
            <li key={o.id} className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium wrap-anywhere">{o.subject}</p>
                  <p className="text-sm text-muted-foreground wrap-anywhere">
                    To {o.toEmail} · {o.company} ·{" "}
                    <Link href={`/invoicing/invoices/${o.docId}`} className={linkCls}>
                      {KIND_TAG[o.docKind] ?? "Invoice"} {o.docNumber}
                    </Link>{" "}
                    · made {formatDate(dayOf(o.createdAt))}
                    {o.sentAt ? ` · marked sent ${formatDate(dayOf(o.sentAt))}` : ""}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {o.attachments.map((a) => {
                  const base = a.kind === "INVOICE" ? `/invoicing/invoices/${a.id}/pdf` : `/lab/reports/${a.id}/pdf`;
                  return (
                    <span key={`${a.kind}-${a.id}`} className="inline-flex flex-wrap items-center gap-1 rounded-xl border bg-muted/30 px-2 py-1 text-sm">
                      <span className="wrap-anywhere">{a.label}</span>
                      <Button asChild variant="ghost" size="sm">
                        <a href={base} target="_blank" rel="noreferrer">
                          <FileText aria-hidden /> Open
                        </a>
                      </Button>
                      <Button asChild variant="ghost" size="sm">
                        <a href={`${base}?download=1`}>
                          <Download aria-hidden /> Download
                        </a>
                      </Button>
                    </span>
                  );
                })}
              </div>
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">Read the message</summary>
                <p className="mt-2 rounded-xl bg-muted/30 p-3 whitespace-pre-wrap wrap-anywhere">{o.body}</p>
              </details>
              {data.can.act && o.status === "WAITING" ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={async () => {
                      if (await confirm({ title: "Mark this email as sent?", description: "Press this only after you have really sent the email yourself. ERPOne does not send it.", confirmLabel: "Yes, I sent it" })) run(() => markOutboxSentAction(o.id), "Marked as sent.");
                    }}
                  >
                    I sent it
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={async () => {
                      if (await confirm({ title: "Remove this email?", description: "It is taken out of the outbox. The invoice is not changed.", confirmLabel: "Remove it", destructive: true })) run(() => removeOutboxAction(o.id), "Removed.");
                    }}
                  >
                    Remove
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">{data.range ? "No email of these dates." : data.status === "WAITING" ? "No email is waiting. Make one from a raised invoice." : "No email has been marked as sent yet."}</p>
      )}
    </div>
  );
}
