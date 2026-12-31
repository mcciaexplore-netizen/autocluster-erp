"use client";

import { Download, FileText } from "lucide-react";
import Link from "next/link";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { controlCells, controlIsEmpty, type ControlDetails } from "@/lib/lab/forms";
import { amendLabel, reworkLabel } from "@/lib/lab/jobcard";
import type { ChangeView, DocCan, OrgHeader, SignView } from "@/lib/lab/views";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/lib/actions/run-action";

export const STATUS_WORDS: Record<string, { label: string; tone: "plain" | "info" | "ok" }> = {
  DRAFT: { label: "Draft", tone: "plain" },
  CHECKED: { label: "Checked", tone: "info" },
  APPROVED: { label: "Approved", tone: "ok" },
};

export function DocStatus({ status, amendNo, reworkNo }: { status: string; amendNo?: number; reworkNo?: number }) {
  const s = STATUS_WORDS[status] ?? STATUS_WORDS.DRAFT;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Tag tone={s.tone}>{s.label}</Tag>
      {amendNo ? <Tag tone="soon">Amendment {amendLabel(amendNo)}</Tag> : null}
      {reworkNo ? <Tag tone="special">Rework {reworkLabel(reworkNo)}</Tag> : null}
    </span>
  );
}

/** The top of every lab form: the ISO line, the institute's name and the letterhead lines, all from Settings. Nothing is written here. */
export function SheetHead({ org, title, children }: { org: OrgHeader; title: string; children?: React.ReactNode }) {
  return (
    <header className="border-b pb-3 text-center">
      {org.isoLine ? <p className="text-xs text-muted-foreground wrap-anywhere">{org.isoLine}</p> : null}
      <p className="text-lg font-semibold wrap-anywhere">{org.orgName}</p>
      {org.letterhead ? <p className="text-sm whitespace-pre-line text-muted-foreground wrap-anywhere">{org.letterhead}</p> : null}
      <h2 className="mt-2 text-xl font-bold tracking-wide uppercase wrap-anywhere">{title}</h2>
      {children}
    </header>
  );
}

/** The document-control details at the foot of a form (Settings > Lab work), and the CIN and registered office when asked for. */
export function ControlFooter({ control, org, showOffice }: { control: ControlDetails; org?: OrgHeader; showOffice?: boolean }) {
  return (
    <footer className="mt-4 border-t pt-3 text-sm">
      {showOffice && org ? (
        <p className="mb-2 text-center text-xs text-muted-foreground wrap-anywhere">
          {org.cin ? <>CIN: {org.cin}. </> : null}
          {org.registeredOffice ? <>Registered office: {org.registeredOffice}</> : null}
        </p>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-5">
        {controlCells(control, formatDate).map((c) => (
          <div key={c.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{c.label}</dt>
            <dd className="font-medium wrap-anywhere">{c.value}</dd>
          </div>
        ))}
      </dl>
      {controlIsEmpty(control) ? <p className="mt-1 text-xs text-muted-foreground print:hidden">These details are not set up yet. An admin writes them in Settings &gt; Lab work.</p> : null}
    </footer>
  );
}

/** Signature lines: the picture (only the person's own), the name of the person who did it, and the label. */
export function SignBlock({ signs, preparedBy }: { signs: SignView[]; preparedBy?: string }) {
  return (
    <div className={cn("mt-4 grid gap-4", signs.length + (preparedBy ? 1 : 0) > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
      {preparedBy ? (
        <div className="min-w-0">
          <div className="flex h-16 items-end border-b" />
          <p className="mt-1 text-sm font-medium">Prepared by</p>
          <p className="text-sm wrap-anywhere">{preparedBy}</p>
        </div>
      ) : null}
      {signs.map((s, i) => (
        <div key={i} className="min-w-0">
          <div className="flex h-16 items-end border-b">
            {/* eslint-disable-next-line @next/next/no-img-element -- a signature picture as a data address, drawn as it is */}
            {s.signature ? <img src={s.signature} alt={`Signature of ${s.name}`} className="max-h-14 max-w-full object-contain" /> : null}
          </div>
          <p className="mt-1 text-sm font-medium wrap-anywhere">{s.label}</p>
          <p className="text-sm wrap-anywhere">{s.name || "–"}</p>
          {s.designation ? <p className="text-xs text-muted-foreground wrap-anywhere">{s.designation}</p> : null}
          {s.at ? <p className="text-xs text-muted-foreground">{formatDate(s.at)}</p> : null}
        </div>
      ))}
    </div>
  );
}

export function ChangesBlock({ changes }: { changes: ChangeView[] }) {
  if (!changes.length) return null;
  return (
    <section className="rounded-2xl border bg-card p-4 print:hidden">
      <h3 className="mb-2 text-base font-semibold text-primary">Amendments and rework</h3>
      <ul className="flex flex-col divide-y">
        {changes.map((c) => (
          <li key={c.id} className="py-2 text-sm">
            <span className="font-medium">{c.kind === "AMENDMENT" ? `Amendment ${amendLabel(c.no)}` : `Rework ${reworkLabel(c.no)}`}</span> · {c.byName} · {formatDate(c.at)}
            <p className="wrap-anywhere text-muted-foreground">{c.reason}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

type DocActs = {
  check: (id: string) => Promise<ActionResult<unknown>>;
  approve: (id: string) => Promise<ActionResult<unknown>>;
  sendBack: (id: string, reason: string) => Promise<ActionResult<unknown>>;
};

/** Check, Approve and Send back for a form, and the History and PDF buttons. Each button shows only when this person may press it. */
export function DocBar({ kind, id, name, status, can, acts, pdf, children }: { kind: string; id: string; name: string; status: string; can: DocCan; acts: DocActs; pdf?: string; children?: React.ReactNode }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      {can.check ? (
        <Button type="button" disabled={pending} onClick={() => run(() => acts.check(id), "Checked.")}>
          Check
        </Button>
      ) : null}
      {can.approve ? (
        <Button type="button" disabled={pending} onClick={() => run(() => acts.approve(id), "Approved.")}>
          Approve
        </Button>
      ) : null}
      {can.sendBack ? (
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={async () => {
            const reason = await askReason({ title: "Send this back to a draft?", description: "It has to be checked again. Please say what is wrong.", confirmLabel: "Send back" });
            if (reason) run(() => acts.sendBack(id, reason), "Sent back to a draft.");
          }}
        >
          Send back
        </Button>
      ) : null}
      {children}
      <span className="ml-auto flex flex-wrap items-center gap-1">
        <HistoryButton kind={kind} id={id} name={name} />
        <Button type="button" variant="ghost" size="sm" onClick={() => window.print()}>
          <FileText className="size-4" aria-hidden /> Print
        </Button>
        {pdf ? (
          <Button asChild variant="ghost" size="sm">
            <Link href={pdf} prefetch={false}>
              <Download className="size-4" aria-hidden /> PDF
            </Link>
          </Button>
        ) : null}
      </span>
      {reasonDialog}
      <span className="sr-only">{status}</span>
    </div>
  );
}

/** Said when the person can open a form but not change it: the boxes are grey and there is no upload box, and this says why. */
export function ReadOnlyNote({ what, dept }: { what: string; dept?: string }) {
  return (
    <Notice>
      You can read this {what} but not change it or add files. It can be changed only by people of {dept || "its department"} who may fill in lab forms. If that should include you, ask an admin (Settings &gt; Users).
    </Notice>
  );
}

/** A box with the notices of a screen (what is not set up yet, what to do next). */
export function Notice({ tone = "info", children }: { tone?: "info" | "warn"; children: React.ReactNode }) {
  return <div className={cn("rounded-2xl border px-4 py-3 text-sm wrap-anywhere", tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-950" : "border-sky-300 bg-sky-50 text-sky-950")}>{children}</div>;
}
