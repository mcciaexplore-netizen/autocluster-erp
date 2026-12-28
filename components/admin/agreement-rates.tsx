"use client";

import { Plus, Zap } from "lucide-react";
import { useState } from "react";
import { useAskReason } from "@/components/common/reason-dialog";
import { Tag, stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { withdrawRateChangeAction } from "@/lib/actions/admin-rates";
import type { ReadingLine } from "@/lib/admin/electricity";
import { rupees } from "@/lib/admin/format";
import type { AgreementRow, RateRequestRow } from "@/lib/admin/views";
import { formatDate } from "@/lib/format";
import { CorrectReadingDialog, ElectricityDialog, ReadingDialog, RentChangeDialog } from "./rate-dialogs";
import { Fact } from "./ui";

const STATUS: Record<string, { label: string; tone: "soon" | "ok" | "late" | "cancelled" }> = {
  WAITING: { label: "Waiting for approval", tone: "soon" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "late" },
  CANCELLED: { label: "Withdrawn", tone: "cancelled" },
};

function RequestItem({ q, canWithdraw, onWithdraw, busy }: { q: RateRequestRow; canWithdraw: boolean; onWithdraw: () => void; busy: boolean }) {
  const s = STATUS[q.status] ?? STATUS.WAITING;
  return (
    <li className="flex flex-col gap-1 p-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 font-medium wrap-anywhere">
          {q.summary}, from {formatDate(q.effectiveFrom)}
        </span>
        <Tag tone={s.tone}>{s.label}</Tag>
      </div>
      <p className="text-muted-foreground wrap-anywhere">Why: {q.narration}</p>
      {q.waitingFor ? <p className="text-muted-foreground">Waiting for the {q.waitingFor.toLowerCase()}.</p> : null}
      {q.decisionReason ? <p className="text-muted-foreground wrap-anywhere">{q.status === "REJECTED" ? "Rejected" : q.status === "CANCELLED" ? "Withdrawn" : "Approved"}: {q.decisionReason}</p> : null}
      <p className="text-xs text-muted-foreground">
        Asked by {q.by}, {stamp(q.at)}
      </p>
      {canWithdraw && q.status === "WAITING" && q.mine ? (
        <div>
          <Button size="sm" variant="outline" disabled={busy} onClick={onWithdraw}>
            Withdraw the request
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function ReadingItem({ l, manage, onCorrect }: { l: ReadingLine; manage: boolean; onCorrect: () => void }) {
  return (
    <li className="flex flex-col gap-1 p-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span>{formatDate(l.readOn)}</span>
        <span className="font-medium">{Number(l.reading).toLocaleString("en-IN")}</span>
      </div>
      <p className="text-muted-foreground">
        {l.previous == null
          ? "Starting reading"
          : l.units == null
            ? "The number went down since the last reading. Please check it."
            : `${Number(l.units).toLocaleString("en-IN")} units${l.amountPaise != null ? `, ${rupees(l.amountPaise)} at ${l.rateText} a unit` : ""}`}
      </p>
      {l.note ? <p className="text-muted-foreground wrap-anywhere">{l.note}</p> : null}
      <p className="text-xs text-muted-foreground">Entered by {l.byName}</p>
      {manage ? (
        <div>
          <Button size="sm" variant="outline" onClick={onCorrect}>
            Correct this reading
          </Button>
        </div>
      ) : null}
    </li>
  );
}

type Open = { k: "rent" } | { k: "setup" } | { k: "change" } | { k: "reading" } | { k: "correct"; line: ReadingLine } | null;

/** The rent-change and electricity part of one agreement: how electricity is charged, the requests and where they stand, and the meter readings. */
export function AgreementRates({ a, can, today, yearlyRisePct }: { a: AgreementRow; can: { manage: boolean; rates: boolean }; today: string; yearlyRisePct: string | null }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [open, setOpen] = useState<Open>(null);
  const active = a.status === "ACTIVE";
  const waiting = (kind: "RENT" | "ELECTRICITY") => a.requests.some((q) => q.kind === kind && q.status === "WAITING");
  const close = (o: boolean) => !o && setOpen(null);

  async function withdraw(q: RateRequestRow) {
    const reason = await askReason({ title: "Withdraw this request?", description: "It will not go for approval any more and nothing changes. Your reason is kept in History.", confirmLabel: "Withdraw" });
    if (reason) run(() => withdrawRateChangeAction(q.id, reason), "Request withdrawn");
  }

  return (
    <div className="flex flex-col gap-3">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <Fact label="Electricity">{a.electricityNow ?? "Not set up yet"}</Fact>
      </dl>
      {a.terms.length > 1 ? (
        <div>
          <p className="mb-1 text-sm font-medium">Electricity arrangements</p>
          <ul className="flex flex-col divide-y rounded-xl border text-sm">
            {a.terms.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-2.5">
                <span>
                  {formatDate(t.fromDate)} to {formatDate(t.toDate)}
                </span>
                <span className="font-medium">{t.text}</span>
                {t.reason ? <span className="w-full text-muted-foreground wrap-anywhere">{t.reason}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {active && (can.rates || can.manage) ? (
        <div className="flex flex-wrap gap-2">
          {can.rates ? (
            <Button size="sm" variant="outline" disabled={waiting("RENT")} onClick={() => setOpen({ k: "rent" })}>
              Ask to change the rent
            </Button>
          ) : null}
          {can.manage && !a.terms.length ? (
            <Button size="sm" variant="outline" onClick={() => setOpen({ k: "setup" })}>
              <Zap aria-hidden /> Set up the electricity
            </Button>
          ) : null}
          {can.rates && a.terms.length ? (
            <Button size="sm" variant="outline" disabled={waiting("ELECTRICITY")} onClick={() => setOpen({ k: "change" })}>
              <Zap aria-hidden /> Ask to change the electricity
            </Button>
          ) : null}
        </div>
      ) : null}
      {a.requests.length ? (
        <div>
          <p className="mb-1 text-sm font-medium">Rent and electricity changes asked for</p>
          <ul className="flex flex-col divide-y rounded-xl border">
            {a.requests.map((q) => (
              <RequestItem key={q.id} q={q} canWithdraw={can.rates} busy={pending} onWithdraw={() => void withdraw(q)} />
            ))}
          </ul>
        </div>
      ) : null}
      {a.hasMeter ? (
        <div>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">Meter readings</p>
            {can.manage ? (
              <Button size="sm" variant="outline" onClick={() => setOpen({ k: "reading" })}>
                <Plus aria-hidden /> Add a reading
              </Button>
            ) : null}
          </div>
          {a.readings.length ? (
            <>
              <ul className="flex flex-col divide-y rounded-xl border">
                {a.readings.map((l) => (
                  <ReadingItem key={l.id} l={l} manage={can.manage} onCorrect={() => setOpen({ k: "correct", line: l })} />
                ))}
              </ul>
              {a.readings.length >= 24 ? <p className="mt-1 text-xs text-muted-foreground">The latest 24 readings are shown.</p> : null}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No reading has been added yet.</p>
          )}
        </div>
      ) : null}
      {open?.k === "rent" ? <RentChangeDialog a={a} today={today} yearlyRisePct={yearlyRisePct} onOpenChange={close} /> : null}
      {open?.k === "setup" ? <ElectricityDialog a={a} kind="setup" today={today} onOpenChange={close} /> : null}
      {open?.k === "change" ? <ElectricityDialog a={a} kind="change" today={today} onOpenChange={close} /> : null}
      {open?.k === "reading" ? <ReadingDialog a={a} today={today} onOpenChange={close} /> : null}
      {open?.k === "correct" ? <CorrectReadingDialog line={open.line} onOpenChange={close} /> : null}
      {reasonDialog}
    </div>
  );
}
