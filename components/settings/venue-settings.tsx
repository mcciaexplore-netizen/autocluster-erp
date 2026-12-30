"use client";

import { CalendarClock, CreditCard, FileText, Loader2, Plus, Receipt, Save, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field, FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveVenueSettingsAction } from "@/lib/actions/venues";
import { cn } from "@/lib/utils";
import { slabText, venueSettingsSchema } from "@/lib/venues/rules";
import type { VenueSettings } from "@/lib/venues-data";
import { typedNumber } from "@/lib/quotes/strict-number";

type Rules = VenueSettings["rules"];
type NumKey = { [K in keyof Rules]: Rules[K] extends number ? K : never }[keyof Rules];
type Form = Omit<Rules, NumKey | "venueRefundSlabs"> & Record<NumKey, string> & { venueRefundSlabs: { minDays: string; pct: string }[] };

const NUMS: NumKey[] = ["venuePencilHoldHours", "venuePencilRemindHours", "venueCheckoutHoldMinutes", "venueDepositMinPct", "venueBalanceDueDays", "venueApprovalPayDays", "venueSecurityRefundDays", "venueEventReminderDays"];

const toForm = (r: Rules): Form => ({
  ...r,
  ...(Object.fromEntries(NUMS.map((k) => [k, String(r[k])])) as Record<NumKey, string>),
  venueRefundSlabs: r.venueRefundSlabs.map((s) => ({ minDays: String(s.minDays), pct: String(s.pct) })),
});

const MODES = {
  AT_BOOKING: { label: "At booking", help: "As the website works today: visitors pay in full, pay a deposit, or (where pencil booking is on) hold dates and pay later." },
  AFTER_APPROVAL: { label: "After approval", help: "Visitors send a request. An Admin approves it (then a payment link goes out) or rejects it with a reason." },
} as const;

export function VenueSettingsForm({ data }: { data: VenueSettings }) {
  const router = useRouter();
  const initial = toForm(data.rules);
  const [f, setF] = useState<Form>(initial);
  const [saving, start] = useTransition();
  const [error, setError] = useState<{ path: string; message: string } | null>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  useUnsavedChangesWarning(dirty);
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));
  const ro = !data.canEdit;
  const err = (path: string) => (error?.path === path ? error.message : undefined);
  const num = (s: string) => typedNumber(s, 2);

  const value = () => ({
    ...f,
    ...(Object.fromEntries(NUMS.map((k) => [k, num(f[k])])) as Record<NumKey, number>),
    venueRefundSlabs: f.venueRefundSlabs.map((s) => ({ minDays: num(s.minDays), pct: num(s.pct) })),
  });
  const parsed = venueSettingsSchema.safeParse(value());
  const preview = parsed.success ? slabText(parsed.data.venueRefundSlabs) : null;

  const save = () => {
    setError(null);
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      setError({ path: String(i?.path[0] ?? "form"), message: i?.message?.startsWith("Invalid") || i?.message?.startsWith("Expected") ? "Please enter a whole number." : (i?.message ?? "Some details need a second look.") });
      return void toast.error("Some details need a second look.");
    }
    start(async () => {
      const r = await saveVenueSettingsAction(parsed.data);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Venue settings saved.");
      router.refresh();
    });
  };

  const numField = (k: NumKey, label: string, helper: string, unit: string) => (
    <Field label={label} helper={helper} error={err(k)}>
      {(p) => (
        <div className="flex items-center gap-2">
          <Input {...p} inputMode="numeric" className="w-28" value={f[k]} disabled={ro} onChange={(e) => set({ [k]: e.target.value } as Partial<Form>)} />
          <span className="text-sm text-muted-foreground">{unit}</span>
        </div>
      )}
    </Field>
  );

  return (
    <div className="flex flex-col gap-6">
      <FormSection title="Online payments" description="Razorpay keys are kept in the server settings, never here." icon={<CreditCard className="size-5" />}>
        {data.onlinePaymentsOn ? (
          <p className="text-base">
            Online payments: <strong>{data.payments}</strong>
            {data.payments === "not set up" ? ". Visitors can't pay online yet." : data.payments === "test mode" ? ". No real money moves." : ". Real payments."}
          </p>
        ) : (
          <p className="text-base">
            Online payments are <strong>switched off</strong> (Settings &gt; Website): every website booking is a request, and visitors pay by bank transfer, UPI or cheque after you approve it. The choice below applies once they&apos;re switched on.
          </p>
        )}
      </FormSection>

      <FormSection title="When payment is taken" description="How a booking from the website turns into a confirmed one." icon={<Receipt className="size-5" />}>
        <RadioGroup value={f.venuePaymentMode} onValueChange={(v) => set({ venuePaymentMode: v as Form["venuePaymentMode"] })} disabled={ro} className="gap-2">
          {(Object.keys(MODES) as (keyof typeof MODES)[]).map((m) => (
            <label key={m} className={cn("flex items-start gap-3 rounded-xl border p-3", !ro && "cursor-pointer", f.venuePaymentMode === m && "border-primary bg-secondary")}>
              <RadioGroupItem value={m} className="mt-0.5" />
              <span>
                <span className="block text-base font-medium">{MODES[m].label}</span>
                <span className="block text-sm text-muted-foreground">{MODES[m].help}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {numField("venueCheckoutHoldMinutes", "Paying window", "Dates are held this long while a visitor pays online.", "minutes")}
          {numField("venueApprovalPayDays", "Pay after approval within", "Approved but unpaid requests lapse after this (approval mode).", "days")}
        </div>
      </FormSection>

      <FormSection title="Holds and deposits" description="Pencil booking applies to halls where it's switched on (Venues > Halls)." icon={<CalendarClock className="size-5" />}>
        <div className="grid gap-4 sm:grid-cols-2">
          {numField("venuePencilHoldHours", "Pencil hold", "How long a pay-later pencil holds the dates.", "hours")}
          {numField("venuePencilRemindHours", "Remind before it ends", "\"Expiring soon\" email this long before the hold ends. 0 for none.", "hours")}
          {numField("venueDepositMinPct", "Smallest deposit", "Of the total, when paying a part now.", "%")}
          {numField("venueBalanceDueDays", "Balance due", "Before the first booked day, or the booking lapses and the deposit is refunded.", "days before")}
          {numField("venueSecurityRefundDays", "Security deposit refunded", "After the event.", "days after")}
          {numField("venueEventReminderDays", "Event reminder", "Email to the visitor before the event. 0 for none.", "days before")}
        </div>
      </FormSection>

      <FormSection title="Cancellation refunds" description="How much comes back when a booking is cancelled, by days before the first booked day." icon={<Receipt className="size-5" />}>
        <ul className="flex flex-col gap-2">
          {f.venueRefundSlabs.map((s, i) => (
            <li key={i} className="flex flex-wrap items-end gap-2">
              <Field label={i === 0 ? "From (days before)" : "From"}>
                {(p) => <Input {...p} inputMode="numeric" className="w-28" value={s.minDays} disabled={ro} onChange={(e) => set({ venueRefundSlabs: f.venueRefundSlabs.map((x, j) => (j === i ? { ...x, minDays: e.target.value } : x)) })} />}
              </Field>
              <Field label={i === 0 ? "Refund (%)" : "Refund"}>
                {(p) => <Input {...p} inputMode="numeric" className="w-24" value={s.pct} disabled={ro} onChange={(e) => set({ venueRefundSlabs: f.venueRefundSlabs.map((x, j) => (j === i ? { ...x, pct: e.target.value } : x)) })} />}
              </Field>
              {!ro ? (
                <Button type="button" variant="ghost" size="icon" aria-label="Remove this row" disabled={f.venueRefundSlabs.length === 1} onClick={() => set({ venueRefundSlabs: f.venueRefundSlabs.filter((_, j) => j !== i) })}>
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {!ro ? (
          <Button type="button" variant="outline" size="sm" className="mt-3" disabled={f.venueRefundSlabs.length >= 10} onClick={() => set({ venueRefundSlabs: [...f.venueRefundSlabs, { minDays: "", pct: "" }] })}>
            <Plus aria-hidden /> Add a row
          </Button>
        ) : null}
        {err("venueRefundSlabs") ? <p className="mt-2 text-sm font-medium text-destructive">{err("venueRefundSlabs")}</p> : null}
        {preview ? (
          <ul className="mt-3 list-disc pl-5 text-sm text-muted-foreground">
            {preview.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        ) : null}
      </FormSection>

      <FormSection title="Booking papers" description="Shown on the website and the booking confirmation PDF." icon={<FileText className="size-5" />}>
        <div className="flex flex-col gap-4">
          <Field label="Booking number prefix" helper="e.g. VB gives VB/2026-27/0001" error={err("venueBookingPrefix")}>
            {(p) => <Input {...p} className="w-40" value={f.venueBookingPrefix} disabled={ro} onChange={(e) => set({ venueBookingPrefix: e.target.value.toUpperCase() })} maxLength={10} />}
          </Field>
          <Field label="Booking terms" optional error={err("venueTerms")}>
            {(p) => <Textarea {...p} rows={8} value={f.venueTerms} disabled={ro} onChange={(e) => set({ venueTerms: e.target.value })} maxLength={10000} />}
          </Field>
        </div>
      </FormSection>

      {data.canEdit ? (
        <div>
          <Button onClick={save} disabled={saving || !dirty}>
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save venue settings
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Only people who may change the booking rules can save these.</p>
      )}
    </div>
  );
}
