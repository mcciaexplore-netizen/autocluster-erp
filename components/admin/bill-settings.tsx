"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveRentBillSettingsAction } from "@/lib/actions/admin-bills";
import type { BillSettingsView } from "@/lib/admin/bill-views";
import { missingCodes } from "@/lib/admin/rent-bill";
import { typedNumber } from "@/lib/quotes/strict-number";

/** Settings > Admin > Rent bills: the department and state of the bills and the tax parts of the two lines. Accounts set the tax parts; nothing is filled in for ACDRI. */
export function BillSettings({ v }: { v: BillSettingsView }) {
  const { pending, run } = useAct();
  const [dept, setDept] = useState(v.deptCode);
  const [place, setPlace] = useState(v.placeOfSupplyCode);
  const [rentCode, setRentCode] = useState(v.rentHsnSac);
  const [rentGst, setRentGst] = useState(v.rentGstPct);
  const [elecCode, setElecCode] = useState(v.electricityHsnSac);
  const [elecGst, setElecGst] = useState(v.electricityGstPct);
  const [days, setDays] = useState(v.creditDays);
  const num = (t: string) => (t.trim() === "" ? null : typedNumber(t));
  const missing = missingCodes(rentCode, elecCode);
  return (
    <form
      className="flex flex-col gap-4 rounded-2xl border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => saveRentBillSettingsAction({ deptCode: dept || null, placeOfSupplyCode: place || null, rentHsnSac: rentCode, rentGstPct: num(rentGst), electricityHsnSac: elecCode, electricityGstPct: num(elecGst), creditDays: num(days) }),
          "The rent bill settings were saved.",
        );
      }}
    >
      <div>
        <h2 className="text-lg font-semibold text-primary">Rent bills</h2>
        <p className="text-sm text-muted-foreground">Used when Admin makes the month&apos;s drafts. Nothing is made until the department, the state and the rent GST rate are set.</p>
        <p className="mt-1 text-sm text-muted-foreground">
          The HSN / SAC codes are needed to RAISE a bill: a draft can be made and filled in without them, but Accounts cannot raise it until every line has its code (the code can also be typed on the draft).
        </p>
        <p role="status" className={missing.length ? "mt-1 text-sm font-medium text-amber-900" : "mt-1 text-sm text-muted-foreground"}>
          {missing.length ? `Still missing: ${missing.join(" and ")}. Drafts made now will have no code on that line.` : "Both codes are filled in, so new drafts carry them."}
        </p>
      </div>
      <Field label="Department the bills are made under" optional helper="Its number series numbers the bills, and its people may raise them.">
        {(p) => (
          <select {...p} className={fieldCls} value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">Not chosen yet</option>
            {v.departments.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="State the rented property is in" optional helper="Rent is on property, so the tax follows the property's state, not the tenant's. In the institute's own state it is CGST and SGST. Accounts to confirm.">
        {(p) => (
          <select {...p} className={fieldCls} value={place} onChange={(e) => setPlace(e.target.value)}>
            <option value="">Not chosen yet</option>
            {v.states.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Rent: HSN / SAC code" optional helper="4 to 8 digits. Needed to raise the bill. While it is empty, the draft has no code on this line and cannot be raised until someone types it.">
          {(p) => <input {...p} inputMode="numeric" maxLength={8} value={rentCode} onChange={(e) => setRentCode(e.target.value)} className={fieldCls} />}
        </Field>
        <Field label="Rent: GST in percent" optional helper="For example 18. Write 0 if there is no GST on it.">
          {(p) => <input {...p} type="number" inputMode="decimal" min={0} max={100} step="0.01" value={rentGst} onChange={(e) => setRentGst(e.target.value)} className={fieldCls} />}
        </Field>
        <Field label="Electricity: HSN / SAC code" optional helper="4 to 8 digits. Needed to raise a bill that has an electricity line.">
          {(p) => <input {...p} inputMode="numeric" maxLength={8} value={elecCode} onChange={(e) => setElecCode(e.target.value)} className={fieldCls} />}
        </Field>
        <Field label="Electricity: GST in percent" optional helper="Its own rate. Write 0 if there is no GST on it.">
          {(p) => <input {...p} type="number" inputMode="decimal" min={0} max={100} step="0.01" value={elecGst} onChange={(e) => setElecGst(e.target.value)} className={fieldCls} />}
        </Field>
      </div>
      <Field label="Days to pay a rent bill" optional helper="Leave it empty to use the usual days of Settings > Invoicing.">
        {(p) => <input {...p} type="number" inputMode="numeric" min={0} max={365} step={1} value={days} onChange={(e) => setDays(e.target.value)} className={fieldCls} />}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save the rent bill settings"}
        </Button>
      </div>
    </form>
  );
}
