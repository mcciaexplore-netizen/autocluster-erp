"use client";

import { useMemo, useState } from "react";
import { useFinanceAction } from "@/components/payadv/finance/use-finance-action";
import { savePayableCalculationAction } from "@/lib/payadv/actions/finance";
import { calculatePayable } from "@/lib/payadv/payment-calculator";

const money = (value: number | string) => Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 });
const fieldClass = "mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm disabled:bg-muted";

/** The saved rate if the organisation still allows it, otherwise the first allowed rate (0 when the list has 0%). */
function startingRate(saved: string | null, rates: readonly number[]): number {
  const parsed = Number(saved ?? 0);
  return rates.includes(parsed) ? parsed : (rates.includes(0) ? 0 : (rates[0] ?? 0));
}

/**
 * Arrears & TDS payable calculator (NEFT, after Verification): Payable = Basic - TDS(Basic) - TDS(Arrears), one shared rate
 * from the organisation's own list. Editable by a person with finance.pay_neft until a payment is recorded; then it is the
 * permanent calculation that caps every payment. Port of the original PayableCalculator.
 */
export function PayableCalculator({
  requestId,
  basicAmount,
  gstAmount,
  initialArrearsAmount,
  initialCurrentTdsPercent,
  initialPayableAmount,
  tdsRates,
  locked,
  canEdit,
}: {
  requestId: string;
  basicAmount: string | null;
  gstAmount: string | null;
  initialArrearsAmount: string | null;
  initialCurrentTdsPercent: string | null;
  initialPayableAmount: string | null;
  tdsRates: number[];
  locked: boolean;
  canEdit: boolean;
}) {
  const [arrears, setArrears] = useState(initialArrearsAmount && Number(initialArrearsAmount) !== 0 ? initialArrearsAmount : "");
  const [currentTdsPercent, setCurrentTdsPercent] = useState<number>(startingRate(initialCurrentTdsPercent, tdsRates));
  const { pending, error, setError, run } = useFinanceAction();

  const basic = Number(basicAmount ?? 0);
  const gst = Number(gstAmount ?? 0);
  const arrearsNumber = arrears.trim() === "" ? 0 : Number(arrears);
  const calculation = useMemo(
    () => calculatePayable({ basicAmount: Number.isFinite(basic) ? basic : 0, arrearsAmount: Number.isFinite(arrearsNumber) ? arrearsNumber : 0, currentTdsPercent }),
    [basic, arrearsNumber, currentTdsPercent],
  );

  function save() {
    if (!Number.isFinite(arrearsNumber) || arrearsNumber < 0) {
      setError("Enter a valid non-negative arrears amount.");
      return;
    }
    run(() => savePayableCalculationAction(requestId, { arrearsAmount: arrears.trim() === "" ? null : arrearsNumber, currentTdsPercent }));
  }

  if (!basicAmount || basic <= 0) {
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        Basic Amount is unavailable for this historical submission. Finance cannot calculate its payable amount until Accounts confirms the Basic Amount.
      </div>
    );
  }

  if (locked && !initialPayableAmount) {
    return (
      <div className="rounded-xl border bg-muted p-4 text-sm text-muted-foreground">
        This historical submission was processed before the Arrears/TDS payable calculator was introduced, so no calculator record is available.
      </div>
    );
  }

  const isReadOnly = locked || !canEdit;
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-[#2e8b57]/30 bg-[#2e8b57]/5 p-4 text-sm">
      <div>
        <p className="font-medium text-[#1e5c39]">Arrears &amp; TDS Payable Calculator</p>
        {locked ? <p className="mt-1 text-xs text-muted-foreground">Locked because a payment has already been recorded. Values below are the permanent calculation used for the payment cap.</p> : null}
      </div>

      <label className="font-medium text-primary">
        Arrears for Last Bill&apos;s Amount: Rs. <span className="font-normal text-muted-foreground">Optional</span>
        <input type="number" min="0" step="0.01" value={arrears} onChange={(event) => setArrears(event.target.value)} disabled={isReadOnly} className={fieldClass} />
      </label>

      <div className="grid gap-2 rounded-lg bg-card p-3">
        <p>
          Basic Amount: <strong>₹ {money(basic)}</strong>
        </p>
        <p>
          GST Amount: <strong>₹ {money(gst)}</strong>
        </p>
        <p>
          Total Amount: <strong>₹ {money(basic + gst)}</strong>
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <p className="font-medium text-primary">Current TDS</p>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {tdsRates.map((percent) => (
            <label key={percent} className="flex items-center gap-1.5 text-sm">
              <input type="radio" name={`current-tds-${requestId}`} value={percent} checked={currentTdsPercent === percent} onChange={() => setCurrentTdsPercent(percent)} disabled={isReadOnly} />
              {percent}%
            </label>
          ))}
        </div>
        <p className="text-muted-foreground">Current TDS Amount: ₹ {money(calculation.currentTdsAmount)}</p>
        {arrears.trim() !== "" ? <p className="text-muted-foreground">Arrears TDS Amount: ₹ {money(calculation.arrearsTdsAmount)}</p> : null}
        <p className="font-medium text-primary">Total TDS Amount: ₹ {money(calculation.totalTdsAmount)}</p>
      </div>

      <p className="rounded-lg bg-primary px-4 py-3 text-base font-medium text-primary-foreground">
        Payable Amount: ₹ {money(initialPayableAmount && isReadOnly ? initialPayableAmount : calculation.payableAmount)}
      </p>

      {error ? <p className="font-medium text-[#b3261e]">{error}</p> : null}
      {!isReadOnly ? (
        <button type="button" onClick={save} disabled={pending || calculation.payableAmount <= 0} className="w-fit rounded-lg border border-[#2e8b57] bg-card px-4 py-2 font-medium text-[#1e5c39] hover:bg-[#2e8b57]/5 disabled:opacity-50">
          {pending ? "Saving…" : "Save Payable Calculation"}
        </button>
      ) : null}
    </div>
  );
}
