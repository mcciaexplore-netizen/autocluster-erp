"use client";

import { Ban, CalendarClock, Check, CheckCheck, FileDown, IndianRupee, Loader2, Mail, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { approveBookingAction, cancelVenueBookingAction, completeBookingAction, declineBookingAction, extendVenueHoldAction, loadBookingDetail, markRefundPaidAction, recordVenuePaymentAction, refundSecurityAction, sendPaymentLinkAction } from "@/lib/actions/venue-bookings";
import { formatDate } from "@/lib/format";
import { parseRupees } from "@/lib/money-input";
import { todayInIndia } from "@/lib/tickets";
import type { BookingDetail } from "@/lib/venue-bookings-data";
import { addDaysTo, rupeesText } from "@/lib/venues/rules";
import { lengthText, slotLabel, toMin } from "@/lib/venues/slots";
import { dateRange, rupees, StatusBadge, useParamPatch, when } from "./booking-bits";
import { StaffBookingDialog } from "./staff-booking";

const METHOD: Record<string, string> = { ONLINE: "Online (Razorpay)", BANK: "Bank transfer", UPI: "UPI", CHEQUE: "Cheque", CASH: "Cash" };
const PURPOSE: Record<string, string> = { DEPOSIT: "Deposit", FULL: "Full payment", BALANCE: "Balance", PAYMENT: "Payment" };
const PAY_STATUS: Record<string, string> = { CREATED: "Started, not paid", PAID: "Paid", FAILED: "Not completed" };
const REFUND_STATUS: Record<string, string> = { PENDING: "To be paid back", SENDING: "Sending", DONE: "Done", FAILED: "Failed: pay back by hand" };
const REFUND_REASON: Record<string, string> = { CANCELLED: "Cancelled", EXPIRED: "Hold expired", RELEASED: "Released", LATE_PAYMENT: "Late payment", SECURITY: "Security deposit" };
const EMAIL_STATUS: Record<string, string> = { SENT: "Sent", FAILED: "Failed", SKIPPED: "Not sent" };

/**
 * The booking side panel, on every Venues page: ?booking=<id> opens a booking, ?book=1 (with
 * optional bookHall and bookDate) opens the staff booking form.
 */
/**
 * True once the page has loaded and the browser is idle (React has taken over every part of the page
 * by then). This panel sits in the Venues frame, which is ready before the page inside it; an open
 * panel marks the rest of the page hidden from screen readers, and doing that before React has taken
 * a part over makes React report a mismatch.
 */
function usePageSettled() {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 100));
    const go = () => idle(() => !cancelled && setSettled(true));
    if (document.readyState === "complete") go();
    else window.addEventListener("load", go, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", go);
    };
  }, []);
  return settled;
}

export function BookingPanel() {
  const { params, set } = useParamPatch();
  const loaded = usePageSettled();
  const id = loaded ? params.get("booking") : null;
  const book = loaded && params.get("book") === "1";
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && set({ booking: null })}>
        <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
          {id ? <Detail key={id} id={id} /> : null}
        </SheetContent>
      </Sheet>
      {book ? <StaffBookingDialog hallSlug={params.get("bookHall")} date={params.get("bookDate")} onClose={() => set({ book: null, bookHall: null, bookDate: null })} onBooked={(newId) => set({ book: null, bookHall: null, bookDate: null, booking: newId })} /> : null}
    </>
  );
}

type DialogKind = null | "approve" | "decline" | "extend" | "cancel" | "payment" | { refund: string; amountPaise: number };

function Detail({ id }: { id: string }) {
  const router = useRouter();
  const [d, setD] = useState<BookingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [busy, start] = useTransition();
  const [confirmDialog, confirm] = useConfirm();

  useEffect(() => {
    let live = true;
    loadBookingDetail(id).then((r) => {
      if (!live) return;
      if (r.ok) {
        setD(r.data);
        setError(null);
      } else setError(r.message);
    });
    return () => {
      live = false;
    };
  }, [id, reload]);

  const changed = () => {
    setDialog(null);
    setReload((n) => n + 1);
    router.refresh();
  };
  const run = (fn: () => Promise<{ ok: true; message?: string } | { ok: false; message: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.message);
      toast.success("message" in r && r.message ? r.message : done);
      changed();
    });

  if (error)
    return (
      <div className="p-6">
        <SheetTitle>Booking</SheetTitle>
        <p className="mt-3 text-base">{error}</p>
      </div>
    );
  if (!d)
    return (
      <div className="flex flex-col gap-3 p-6">
        <SheetTitle className="sr-only">Loading the booking</SheetTitle>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );

  const b = d.booking;
  const c = d.can;
  return (
    <>
      <SheetHeader className="border-b p-5 pr-12">
        <SheetTitle className="flex flex-wrap items-center gap-2 text-xl leading-snug">
          {b.bookingNo} <StatusBadge status={b.status} />
        </SheetTitle>
        <SheetDescription>
          {b.companyName} · {b.hall.name} · {dateRange(b.eventStart, b.eventEnd)}
        </SheetDescription>
      </SheetHeader>

      <div className="flex flex-col gap-6 p-5">
        <StatusNote d={d} />
        {c.approve && b.status === "REQUESTED" ? <HolidayWarning holidays={b.holidays} /> : null}

        <div className="flex flex-wrap gap-2">
          {c.approve && b.status === "REQUESTED" ? (
            <Button disabled={busy} onClick={() => (b.internal ? run(() => approveBookingAction(b.id), "Confirmed. No charge.") : setDialog("approve"))}>
              <Check aria-hidden /> Approve
            </Button>
          ) : null}
          {c.approve ? (
            <Button variant="outline" disabled={busy} onClick={() => setDialog("decline")}>
              <X aria-hidden /> Decline
            </Button>
          ) : null}
          {c.paymentLink ? (
            <Button variant="outline" disabled={busy} onClick={() => run(() => sendPaymentLinkAction(b.id), d.onlinePayments ? "Payment link sent." : "Payment details sent.")}>
              <Mail aria-hidden /> {d.onlinePayments ? "Send payment link" : "Send payment details"}
            </Button>
          ) : null}
          {c.record ? (
            <Button variant="outline" disabled={busy} onClick={() => setDialog("payment")}>
              <IndianRupee aria-hidden /> Record payment
            </Button>
          ) : null}
          {c.extend ? (
            <Button variant="outline" disabled={busy} onClick={() => setDialog("extend")}>
              <CalendarClock aria-hidden /> Extend hold
            </Button>
          ) : null}
          {c.complete ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={async () => {
                if (await confirm({ title: "Mark the event completed?", description: b.duePaise > 0 ? `${rupees(b.duePaise)} is still to be paid; it stays on the booking.` : "The booking is closed as completed.", confirmLabel: "Mark completed" })) run(() => completeBookingAction(b.id), "Marked completed.");
              }}
            >
              <CheckCheck aria-hidden /> Mark completed
            </Button>
          ) : null}
          {c.security ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={async () => {
                if (await confirm({ title: "Return the security deposit?", description: `${rupees(Math.min(b.securityDepositPaise, b.paidPaise))} goes back: online payments are refunded to the card or account; otherwise it waits under Refunds for you to pay it back.`, confirmLabel: "Return it" })) run(() => refundSecurityAction(b.id), "Security deposit refund started.");
              }}
            >
              <Undo2 aria-hidden /> Return security deposit
            </Button>
          ) : null}
          {c.documents ? (
            <>
              <Button asChild variant="outline">
                <a href={`/api/venues/bookings/${b.id}/pdf?doc=confirmation`}>
                  <FileDown aria-hidden /> Confirmation
                </a>
              </Button>
              {b.paidPaise > 0 ? (
                <Button asChild variant="outline">
                  <a href={`/api/venues/bookings/${b.id}/pdf?doc=receipt`}>
                    <FileDown aria-hidden /> Receipt
                  </a>
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
        {c.decideBlocked ? <p className="text-sm text-muted-foreground">You recorded a payment on this booking, so someone else has to approve or decline it.</p> : null}
        {c.recordBlocked ? <p className="text-sm text-muted-foreground">You approved or declined this booking, so someone else records its payments (approval and payment are kept apart).</p> : null}

        <Section title="Booking">
          <Rows
            rows={[
              ["Hall", b.hall.name],
              ["Event dates", dateRange(b.eventStart, b.eventEnd)],
              b.blockedStart !== b.eventStart || b.blockedEnd !== b.eventEnd ? ["Hall held", `${dateRange(b.blockedStart, b.blockedEnd)} (with set-up and dismantling days)`] : null,
              b.startTime && b.endTime ? ["Time", `${slotLabel(b.startTime, b.endTime)} each day (${lengthText(toMin(b.endTime) - toMin(b.startTime))}${b.tierHours ? `, charged at the ${b.tierHours} hour price` : ""})`] : null,
              [
                "Meal",
                b.mealIncluded ? (
                  <span key="meal">
                    Included.{" "}
                    {d.can.meals ? (
                      <Link href="/meals" className="font-medium text-primary underline">
                        Open Meal management
                      </Link>
                    ) : (
                      "Ask someone who can open Meals to arrange it."
                    )}
                  </span>
                ) : (
                  "Not included"
                ),
              ],
              ["Event", b.eventName],
              b.eventDescription ? ["About the event", b.eventDescription] : null,
              b.expoType ? ["Exhibition type", b.expoType] : null,
              b.layout ? ["Layout", b.layout] : null,
              b.guests ? ["Guests", String(b.guests)] : null,
              b.needs ? ["Special needs", b.needs] : null,
              b.dailySchedule?.length ? ["Daily timings", b.dailySchedule.map((s) => `${formatDate(s.date)} ${s.from}–${s.to}`).join("; ")] : null,
              ["Made", `${b.source === "WEBSITE" ? "On the website" : `By ${b.createdBy}`}, ${when(b.createdAt)}`],
              b.notes ? ["Staff notes", b.notes] : null,
            ]}
          />
        </Section>

        <Section title="Customer">
          <Rows
            rows={[
              ["Company", b.companyName],
              b.gstin ? ["GSTIN", b.gstin] : null,
              b.companyAddress ? ["Address", b.companyAddress] : null,
              ["Contact", b.contactName],
              ["Phone", b.phone],
              ["Email", b.email],
              b.manageLink ? ["Visitor's page", b.manageLink] : null,
            ]}
          />
        </Section>

        <Section title="Price">
          {b.rateLabel ? <p className="text-sm text-muted-foreground">Charged at the exhibition rate of the hall.</p> : null}
          <ul className="flex flex-col gap-1 text-sm">
            {b.priceLines.map((l) => (
              <li key={`${l.date}-${l.label}`} className="flex justify-between gap-3">
                <span>{l.label}</span>
                <span className="whitespace-nowrap">{rupees(l.paise)}</span>
              </li>
            ))}
            <li className="flex justify-between gap-3 border-t pt-1">
              <span>Subtotal</span>
              <span>{rupees(b.subtotalPaise)}</span>
            </li>
            <li className="flex justify-between gap-3">
              <span>GST {b.gstPct}%</span>
              <span>{rupees(b.gstPaise)}</span>
            </li>
            {b.securityDepositPaise > 0 ? (
              <li className="flex justify-between gap-3">
                <span>Security deposit (returned after the event)</span>
                <span>{rupees(b.securityDepositPaise)}</span>
              </li>
            ) : null}
            <li className="flex justify-between gap-3 border-t pt-1 text-base font-semibold">
              <span>Total</span>
              <span>{rupees(b.totalPaise)}</span>
            </li>
            <li className="flex justify-between gap-3">
              <span>Paid</span>
              <span>{rupees(b.paidPaise)}</span>
            </li>
            <li className="flex justify-between gap-3 font-medium">
              <span>Still due</span>
              <span>{rupees(b.duePaise)}</span>
            </li>
          </ul>
        </Section>

        <Section title="Payments" empty={!d.payments.length ? "No payments yet." : null}>
          <ul className="flex flex-col gap-2">
            {d.payments.map((p) => (
              <li key={p.id} className="rounded-xl border p-3 text-sm">
                <p className="flex flex-wrap justify-between gap-2 font-medium">
                  <span>
                    {PURPOSE[p.purpose] ?? p.purpose} · {METHOD[p.method] ?? p.method}
                  </span>
                  <span>{rupees(p.amountPaise)}</span>
                </p>
                <p className="text-muted-foreground">
                  {PAY_STATUS[p.status] ?? p.status}
                  {p.paidAt ? `, ${p.method === "ONLINE" ? when(p.paidAt) : formatDate(p.paidAt)}` : `, started ${when(p.createdAt)}`}
                  {p.reference ? ` · Ref. ${p.reference}` : ""}
                  {p.paymentId ? ` · ${p.paymentId}` : ""}
                  {p.recordedBy && p.method !== "ONLINE" ? ` · recorded by ${p.recordedBy}` : ""}
                </p>
                {p.note ? <p className="text-muted-foreground">{p.note}</p> : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">{d.onlinePayments ? `Online payments: ${d.gateway}.` : "Online payments are switched off (Settings > Website): visitors pay by bank transfer, UPI or cheque, and you record it here."}</p>
        </Section>

        {d.refunds.length ? (
          <Section title="Refunds">
            <ul className="flex flex-col gap-2">
              {d.refunds.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm">
                  <span>
                    <span className="font-medium">
                      {rupees(r.amountPaise)} · {REFUND_REASON[r.reason] ?? r.reason}
                    </span>
                    <span className="block text-muted-foreground">
                      {REFUND_STATUS[r.status] ?? r.status} · {r.method === "ONLINE" ? "to the original payment" : "by hand"}
                      {r.refundId ? ` · ${r.refundId}` : ""}
                      {r.reference ? ` · Ref. ${r.reference}` : ""}
                      {r.doneAt ? ` · ${when(r.doneAt)}` : ""}
                    </span>
                    {r.note ? <span className="block text-muted-foreground">{r.note}</span> : null}
                  </span>
                  {c.refunds && (r.status === "PENDING" || r.status === "FAILED") && (r.method === "OFFLINE" || r.status === "FAILED") ? (
                    <Button size="sm" variant="outline" onClick={() => setDialog({ refund: r.id, amountPaise: r.amountPaise })}>
                      Mark paid back
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        <Section title="Emails" empty={!d.emails.length ? "No emails yet." : null}>
          <ul className="flex flex-col gap-1.5 text-sm">
            {d.emails.map((e) => (
              <li key={e.id}>
                <span className="font-medium">{e.subject}</span>
                <span className="block text-muted-foreground">
                  {EMAIL_STATUS[e.status] ?? e.status} to {e.to}, {when(e.at)}
                  {e.status !== "SENT" && e.detail ? ` (${e.detail})` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="History">
          <ol className="flex flex-col gap-2 border-l pl-4 text-sm">
            {d.events.map((e) => (
              <li key={e.id}>
                <span>{e.message}</span>
                <span className="block text-muted-foreground">
                  {when(e.at)} · {e.by}
                </span>
              </li>
            ))}
          </ol>
        </Section>

        {/* Kept apart from the everyday buttons at the top, so it isn't clicked by mistake. */}
        {c.cancel ? (
          <section aria-label="Cancel this booking" className="mt-2 flex flex-col gap-2 rounded-xl border border-destructive/30 p-4">
            <h3 className="text-sm font-semibold text-destructive">Cancel this booking</h3>
            <p className="text-sm text-muted-foreground">The dates are freed. You&apos;ll see the refund, if any, before anything is cancelled.</p>
            <Button variant="outline" className="self-start text-destructive" disabled={busy} onClick={() => setDialog("cancel")}>
              <Ban aria-hidden /> Cancel booking
            </Button>
          </section>
        ) : null}
      </div>

      {confirmDialog}
      {dialog === "approve" ? <ApproveDialog d={d} onClose={() => setDialog(null)} onDone={changed} /> : null}
      {dialog === "decline" ? <DeclineDialog d={d} onClose={() => setDialog(null)} onDone={changed} /> : null}
      {dialog === "extend" ? <ExtendDialog d={d} onClose={() => setDialog(null)} onDone={changed} /> : null}
      {dialog === "cancel" ? <CancelDialog d={d} onClose={() => setDialog(null)} onDone={changed} /> : null}
      {dialog === "payment" ? <PaymentDialog d={d} onClose={() => setDialog(null)} onDone={changed} /> : null}
      {dialog && typeof dialog === "object" ? <RefundPaidDialog refundId={dialog.refund} amountPaise={dialog.amountPaise} onClose={() => setDialog(null)} onDone={changed} /> : null}
    </>
  );
}

function StatusNote({ d }: { d: BookingDetail }) {
  const b = d.booking;
  const text = (() => {
    switch (b.status) {
      case "PAYING":
        return `The visitor is paying online. If they don't finish by ${when(b.holdUntil)}, the dates are freed.`;
      case "PENCIL":
        return `Held until ${when(b.holdUntil)}. If ${b.paidPaise > 0 ? "the balance isn't" : "nothing is"} paid by then, the dates are freed${b.paidPaise > 0 ? " and the deposit refunded" : ""}.`;
      case "REQUESTED":
        return b.holdUntil ? `Waiting for approval. The dates are held until ${when(b.holdUntil)}; if nobody approves it by then, the request lapses and the dates are freed.` : "Waiting for approval. The dates show as tentative on the website until it's approved or declined.";
      case "APPROVED":
        return `Approved by ${b.decidedBy} on ${when(b.decidedAt)}. To be paid by ${when(b.payByAt)} (at least ${rupees(d.deposit.min)} to book the dates).`;
      case "ADVANCE_PAID":
        return `Dates booked. Balance of ${rupees(b.duePaise)} due by ${when(b.payByAt)}.`;
      case "CONFIRMED":
        return b.duePaise > 0 ? `Booked. ${rupees(b.duePaise)} of ${rupees(b.totalPaise)} is still to be paid; record each payment here when it arrives.` : "Booked and paid in full.";
      case "DECLINED":
        return `Declined by ${b.decidedBy} on ${when(b.decidedAt)}: ${b.declinedReason}`;
      case "CANCELLED":
        return `Cancelled on ${when(b.cancelledAt)}: ${b.cancelReason}. Refund ${rupees(b.refundDuePaise)}.`;
      case "COMPLETED":
        return `Completed on ${when(b.completedAt)}.${b.duePaise > 0 ? ` ${rupees(b.duePaise)} still to be paid.` : ""}${b.securityRefundedAt ? " Security deposit returned." : ""}`;
      default:
        return null;
    }
  })();
  return text ? <p className="rounded-xl bg-secondary p-3 text-base">{text}</p> : null;
}

function Section({ title, empty, children }: { title: string; empty?: string | null; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-base font-semibold text-primary">{title}</h3>
      {empty ? <p className="text-sm text-muted-foreground">{empty}</p> : children}
    </section>
  );
}

function Rows({ rows }: { rows: ([string, React.ReactNode] | null)[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[10rem_1fr]">
      {rows.filter(Boolean).map((r) => (
        <div key={r![0]} className="contents">
          <dt className="text-muted-foreground">{r![0]}</dt>
          <dd className="mb-1 break-words sm:mb-0">{r![1]}</dd>
        </div>
      ))}
    </dl>
  );
}

function ActionDialog({ title, description, busy, onClose, onSave, saveLabel, destructive, children }: { title: string; description?: React.ReactNode; busy: boolean; onClose: () => void; onSave: () => void; saveLabel: string; destructive?: boolean; children: React.ReactNode }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <div className="flex flex-col gap-4">{children}</div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button variant={destructive ? "destructive" : "default"} onClick={onSave} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} {saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Dlg = { d: BookingDetail; onClose: () => void; onDone: () => void };

function useSave(onDone: () => void) {
  const [busy, start] = useTransition();
  const save = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.message);
      toast.success(done);
      onDone();
    });
  return { busy, save };
}

/** A holiday on one of the booked days is a reminder for the person approving, never a reason the booking cannot be approved. */
function HolidayWarning({ holidays }: { holidays: BookingDetail["booking"]["holidays"] }) {
  if (!holidays.length) return null;
  return (
    <p role="note" className="rounded-xl border border-amber-300 bg-amber-100 p-3 text-base text-amber-900">
      <strong>Holiday on a booked day:</strong> {holidays.map((h) => `${formatDate(h.date)}, ${h.name} (${h.kind})`).join("; ")}. You can still approve it.
    </p>
  );
}

function ApproveDialog({ d, onClose, onDone }: Dlg) {
  const b = d.booking;
  const [note, setNote] = useState("");
  const { busy, save } = useSave(onDone);
  const what = d.onlinePayments ? "the payment link" : "an email with your bank details and the amount to pay";
  return (
    <ActionDialog
      title={`Approve ${b.bookingNo}?`}
      description={`${b.companyName} gets ${what} and has a few days to pay. The dates stay held for them until then.`}
      busy={busy}
      onClose={onClose}
      saveLabel="Approve"
      onSave={() => save(() => approveBookingAction(b.id, note), d.onlinePayments ? "Approved. The payment link email is on its way." : "Approved. The email with the bank details is on its way.")}
    >
      <HolidayWarning holidays={b.holidays} />
      <Field label="Note for the approval (optional)" helper="If you write one, it is kept in this booking's History with your name. It is not sent to the customer.">
        {(p) => <Textarea {...p} rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />}
      </Field>
    </ActionDialog>
  );
}

function DeclineDialog({ d, onClose, onDone }: Dlg) {
  const [reason, setReason] = useState("");
  const { busy, save } = useSave(onDone);
  return (
    <ActionDialog title={`Decline ${d.booking.bookingNo}?`} description="The dates are freed. The visitor sees the reason." busy={busy} onClose={onClose} saveLabel="Decline" destructive onSave={() => save(() => declineBookingAction(d.booking.id, reason), "Declined.")}>
      <Field label="Reason" required helper="e.g. The hall is under renovation that week.">
        {(p) => <Textarea {...p} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />}
      </Field>
    </ActionDialog>
  );
}

function ExtendDialog({ d, onClose, onDone }: Dlg) {
  const today = todayInIndia();
  const last = addDaysTo(d.booking.blockedStart, -1);
  const [until, setUntil] = useState(last < addDaysTo(today, 2) ? last : addDaysTo(today, 2));
  const { busy, save } = useSave(onDone);
  return (
    <ActionDialog title="Extend the hold" description={`Now held until ${when(d.booking.holdUntil)}. The hold ends at midnight of the date you pick.`} busy={busy} onClose={onClose} saveLabel="Extend" onSave={() => save(() => extendVenueHoldAction(d.booking.id, until), "Hold extended.")}>
      <Field label="Held until" required helper="Before the first booked day.">
        {(p) => <Input {...p} type="date" min={today} max={last} value={until} onChange={(e) => setUntil(e.target.value)} />}
      </Field>
    </ActionDialog>
  );
}

function CancelDialog({ d, onClose, onDone }: Dlg) {
  const p = d.cancel;
  const [reason, setReason] = useState("");
  const [refund, setRefund] = useState(p ? rupeesText(p.refundPaise) : "0");
  const { busy, save } = useSave(onDone);
  const policy = p?.refundPaise ?? 0;
  return (
    <ActionDialog
      title={`Cancel ${d.booking.bookingNo}?`}
      description="The dates are freed for others. This can't be undone."
      busy={busy}
      onClose={onClose}
      saveLabel="Cancel booking"
      destructive
      onSave={() => {
        const paise = d.booking.paidPaise > 0 ? parseRupees(refund) : 0;
        if (paise == null) return void toast.error("Enter the refund in rupees, e.g. 25,000 (or 0).");
        save(() => cancelVenueBookingAction(d.booking.id, { reason, refundPaise: paise === policy ? null : paise }), "Booking cancelled.");
      }}
    >
      {p && p.paidPaise > 0 ? (
        <p className="rounded-xl bg-secondary p-3 text-sm">
          Paid {rupees(p.paidPaise)}. Cancelling {p.daysBefore >= 0 ? `${p.daysBefore} days` : "after the"} before the first booked day: {p.pct}% of the hire charges back
          {d.booking.securityDepositPaise > 0 ? ", plus the security deposit in full" : ""}. Refund as per policy: <strong>{rupees(policy)}</strong>.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing was paid, so there is no refund.</p>
      )}
      <Field label="Reason" required helper="Kept on the booking, e.g. Customer called to cancel.">
        {(p2) => <Textarea {...p2} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />}
      </Field>
      {p && p.paidPaise > 0 ? (
        <Field label="Refund (₹)" helper="Change it only with a good reason; the reason above is kept with the change.">
          {(p2) => <Input {...p2} inputMode="decimal" value={refund} onChange={(e) => setRefund(e.target.value)} />}
        </Field>
      ) : null}
    </ActionDialog>
  );
}

function PaymentDialog({ d, onClose, onDone }: Dlg) {
  const today = todayInIndia();
  const [amount, setAmount] = useState(rupeesText(d.booking.duePaise));
  const [method, setMethod] = useState("BANK");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState("");
  const { busy, save } = useSave(onDone);
  return (
    <ActionDialog
      title="Record a payment"
      description={`Money received by bank transfer, UPI, cheque or cash. Still due: ${rupees(d.booking.duePaise)}.`}
      busy={busy}
      onClose={onClose}
      saveLabel="Record payment"
      onSave={() => {
        const paise = parseRupees(amount);
        if (paise == null || paise <= 0) return void toast.error("Enter the amount received in rupees.");
        save(() => recordVenuePaymentAction(d.booking.id, { amountPaise: paise, method: method as "BANK", reference, paidOn, note }), "Payment recorded.");
      }}
    >
      <Field label="Amount (₹)" required>
        {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}
      </Field>
      <Field label="Paid by" required>
        {(p) => (
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger {...p} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["BANK", "UPI", "CHEQUE", "CASH"] as const).map((m) => (
                <SelectItem key={m} value={m}>
                  {METHOD[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      <Field label="Reference" required={method !== "CASH"} optional={method === "CASH"} helper="UTR, UPI or cheque number">
        {(p) => <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />}
      </Field>
      <Field label="Paid on" required>
        {(p) => <Input {...p} type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}
      </Field>
      <Field label="Note" optional>
        {(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}
      </Field>
    </ActionDialog>
  );
}

function RefundPaidDialog({ refundId, amountPaise, onClose, onDone }: { refundId: string; amountPaise: number; onClose: () => void; onDone: () => void }) {
  const [reference, setReference] = useState("");
  const { busy, save } = useSave(onDone);
  return (
    <ActionDialog title={`Mark ${rupees(amountPaise)} as paid back`} description="After you've paid the refund by bank transfer, UPI or cheque." busy={busy} onClose={onClose} saveLabel="Mark paid back" onSave={() => save(() => markRefundPaidAction(refundId, reference), "Refund marked as paid back.")}>
      <Field label="Reference" required helper="UTR, UPI or cheque number">
        {(p) => <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />}
      </Field>
    </ActionDialog>
  );
}
