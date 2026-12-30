"use client";

import { CircleAlert, CreditCard, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field, FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveVenuePaymentsAction } from "@/lib/actions/venues";
import { venuePaymentsSchema } from "@/lib/venues/rules";
import type { VenuePaymentSettings } from "@/lib/venues-data";
import { typedNumber } from "@/lib/quotes/strict-number";

type Values = VenuePaymentSettings["values"];
type Form = Omit<Values, "venueRequestHoldDays"> & { venueRequestHoldDays: string };
type TextKey = Exclude<keyof Form, "venueOnlinePayments" | "venueRequestHoldDays">;

const BANK: { key: TextKey; label: string; placeholder: string }[] = [
  { key: "venueBankAccountName", label: "Account name", placeholder: "e.g. Auto Cluster Development and Research Institute" },
  { key: "venueBankName", label: "Bank", placeholder: "e.g. Bank of Maharashtra" },
  { key: "venueBankBranch", label: "Branch", placeholder: "e.g. Chinchwad" },
  { key: "venueBankAccountNo", label: "Account number", placeholder: "Digits only" },
  { key: "venueBankIfsc", label: "IFSC", placeholder: "e.g. MAHB0001234" },
  { key: "venueUpiId", label: "UPI ID", placeholder: "e.g. autocluster@bank" },
];

/**
 * Settings > Website, "Hall booking payments": online payments on or off for the website's hall
 * bookings, how long a request holds its dates, and the bank details visitors pay into.
 */
export function VenueOnlinePayments({ data }: { data: VenuePaymentSettings }) {
  const router = useRouter();
  const initial: Form = { ...data.values, venueRequestHoldDays: String(data.values.venueRequestHoldDays) };
  const [f, setF] = useState<Form>(initial);
  const [saving, start] = useTransition();
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  useUnsavedChangesWarning(dirty);
  const ro = !data.canEdit;
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));
  const noBank = !f.venueBankAccountNo.trim() && !f.venueUpiId.trim();

  const save = () => {
    const parsed = venuePaymentsSchema.safeParse({ ...f, venueRequestHoldDays: typedNumber(f.venueRequestHoldDays) });
    if (!parsed.success) {
      const m = parsed.error.issues[0]?.message ?? "";
      return void toast.error(m.startsWith("Invalid") || m.startsWith("Expected") ? "Please enter a whole number of days." : m || "Some details need a second look.");
    }
    start(async () => {
      const r = await saveVenuePaymentsAction(parsed.data);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Hall booking payments saved.");
      router.refresh();
    });
  };

  return (
    <FormSection title="Hall booking payments" description="Whether visitors pay online for hall bookings on the website, and where they pay when they don't." icon={<CreditCard className="size-5" />}>
      <div className="flex flex-col gap-6">
        <label className="flex items-start justify-between gap-4">
          <span>
            <span className="block text-base font-medium text-foreground">Online payments</span>
            <span className="block text-sm text-muted-foreground">
              {f.venueOnlinePayments
                ? `On: visitors pay online, as set in Settings > Venues (${data.paymentMode === "AFTER_APPROVAL" ? "after approval" : "at booking"}).`
                : "Off: the website shows “Request booking”. Once you approve a request, the visitor sees the bank details below and the amount to pay, and you record the payment on the booking."}
            </span>
          </span>
          <Switch checked={f.venueOnlinePayments} onCheckedChange={(c) => set({ venueOnlinePayments: c })} disabled={ro} aria-label="Online payments" />
        </label>
        {f.venueOnlinePayments && data.razorpay === "not set up" ? (
          <p className="flex items-start gap-2 text-sm text-amber-800 dark:text-amber-200">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> Razorpay isn&apos;t set up on this copy yet, so visitors still can&apos;t pay online. Ask your admin to add the Razorpay keys.
          </p>
        ) : null}

        <Field label="Hold requested dates for" helper={`While online payments are off. If nobody approves a request in this time, the dates are freed. After approval, the visitor has ${data.approvalPayDays} day${data.approvalPayDays === 1 ? "" : "s"} to pay (Settings > Venues).`}>
          {(p) => (
            <div className="flex items-center gap-2">
              <Input {...p} inputMode="numeric" className="w-24" value={f.venueRequestHoldDays} disabled={ro} onChange={(e) => set({ venueRequestHoldDays: e.target.value })} />
              <span className="text-sm text-muted-foreground">days</span>
            </div>
          )}
        </Field>

        <div className="flex flex-col gap-3 border-t pt-6">
          <div>
            <p className="text-base font-medium">Bank details</p>
            <p className="text-sm text-muted-foreground">Shown to a visitor only after their request is approved, on their booking page and in the approval email.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {BANK.map((b) => (
              <Field key={b.key} label={b.label} optional>
                {(p) => <Input {...p} value={f[b.key]} placeholder={b.placeholder} disabled={ro} onChange={(e) => set({ [b.key]: b.key === "venueBankIfsc" ? e.target.value.toUpperCase() : e.target.value } as Partial<Form>)} />}
              </Field>
            ))}
          </div>
          {!f.venueOnlinePayments && noBank ? (
            <p className="flex items-start gap-2 text-sm text-amber-800 dark:text-amber-200">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> Add an account number or a UPI ID, so approved visitors know where to pay.
            </p>
          ) : null}
        </div>
      </div>
      {data.canEdit ? (
        <div className="mt-6 flex justify-end">
          <Button onClick={save} disabled={saving || !dirty} size="lg">
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save payments
          </Button>
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">Only people who may change the venue booking rules can change this.</p>
      )}
    </FormSection>
  );
}
