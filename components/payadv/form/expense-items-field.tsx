"use client";

import { useFieldArray, useWatch, type Control, type FieldErrors, type UseFormRegister } from "react-hook-form";
import { calculateCashVoucherTotal, type CashVoucherItem, type PaymentAdviceFormInput } from "@/lib/payadv/validation/payment-advice";
import { cn } from "@/lib/utils";
import { TextBox } from "./field";
import { FileUploadSlot } from "./file-upload-slot";

/** The "Expense Details" rows of a Cash Voucher and a Reimbursement: one row per expense, each with its own bill. */
export function ExpenseItemsField({
  register,
  control,
  errors,
  filesByItem,
  existingFileNames,
  onFilesChange,
  onItemRemoved,
  maxBillDate,
  maxExpenses,
  maxFileMb,
}: {
  register: UseFormRegister<PaymentAdviceFormInput>;
  control: Control<PaymentAdviceFormInput>;
  errors: FieldErrors<PaymentAdviceFormInput>;
  filesByItem: Record<string, File[]>;
  existingFileNames?: Record<string, string>;
  onFilesChange: (clientKey: string, files: File[]) => void;
  onItemRemoved: (clientKey: string) => void;
  maxBillDate: string;
  /** How many expense rows may be added (the organisation's settings: 10 for a Cash Voucher and 20 for a Reimbursement by default). */
  maxExpenses: number;
  maxFileMb: number;
}) {
  const { fields, append, remove } = useFieldArray({ control, name: "cashVoucherItems" });
  const watched = useWatch({ control, name: "cashVoucherItems" }) as CashVoucherItem[] | undefined;
  const items = watched ?? [];
  const fieldErrors = errors.cashVoucherItems;

  function addRow() {
    if (fields.length >= maxExpenses) return;
    append({ clientKey: crypto.randomUUID(), billNo: "", billDate: undefined, description: "", amount: undefined as unknown as number });
  }

  function removeRow(index: number, clientKey: string) {
    onItemRemoved(clientKey);
    remove(index);
  }

  return (
    <div className="rounded-md border border-primary/20 bg-primary/[0.02] p-4 sm:col-span-2">
      <div className="mb-4">
        <p className="text-base font-medium text-primary">
          Expense Details <span className="text-xs text-destructive">Required</span>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">Add one row per expense. Each row must include its own bill or supplementary document.</p>
      </div>

      {fieldErrors?.message ? <p className="mb-3 text-sm font-medium text-destructive">{fieldErrors.message}</p> : null}

      <div className="flex flex-col gap-4">
        {fields.map((field, index) => {
          const item = items[index];
          const clientKey = item?.clientKey ?? field.clientKey;
          const rowErrors = fieldErrors?.[index];
          return (
            <div key={field.id} className="rounded-md border border-border bg-card p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-base font-semibold text-primary">Expense {index + 1}</p>
                <button
                  type="button"
                  disabled={fields.length === 1}
                  onClick={() => removeRow(index, clientKey)}
                  className="rounded-md px-2 py-1 text-sm text-destructive hover:bg-destructive/5 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Remove
                </button>
              </div>
              <input type="hidden" {...register(`cashVoucherItems.${index}.id`)} />
              <input type="hidden" {...register(`cashVoucherItems.${index}.clientKey`)} />
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <RowField label="Bill Date" error={rowErrors?.billDate?.message}>
                  <TextBox type="date" max={maxBillDate} hasError={!!rowErrors?.billDate} {...register(`cashVoucherItems.${index}.billDate`)} />
                </RowField>
                <RowField label="Bill No." error={rowErrors?.billNo?.message}>
                  <TextBox hasError={!!rowErrors?.billNo} {...register(`cashVoucherItems.${index}.billNo`)} />
                </RowField>
                <RowField label="Nature of Expenditure" required error={rowErrors?.description?.message}>
                  <TextBox placeholder="Expenditure description" hasError={!!rowErrors?.description} {...register(`cashVoucherItems.${index}.description`)} />
                </RowField>
                <RowField label="Amount" required error={rowErrors?.amount?.message}>
                  <TextBox type="number" step="0.01" min="0.01" placeholder="Amount" hasError={!!rowErrors?.amount} {...register(`cashVoucherItems.${index}.amount`, { valueAsNumber: true })} />
                </RowField>
                <div className="md:col-span-2">
                  <FileUploadSlot
                    label="Attach Bill/Supplementary Document"
                    required
                    allowImages
                    maxFiles={1}
                    maxFileMb={maxFileMb}
                    files={filesByItem[clientKey] ?? []}
                    onChange={(files) => onFilesChange(clientKey, files)}
                    existingFileNames={existingFileNames?.[clientKey] ? [existingFileNames[clientKey]] : undefined}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4">
        {fields.length < maxExpenses ? (
          <button type="button" onClick={addRow} className="rounded-md border border-primary px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/5">
            Add row
          </button>
        ) : (
          <p className="rounded-md bg-highlight/10 px-3 py-2 text-sm text-highlight-foreground">Maximum {maxExpenses} expenses per submission - contact Accounts if you need to submit more.</p>
        )}
      </div>

      <div className="mt-4 flex justify-end border-t border-primary/15 pt-3 text-base font-semibold text-primary">
        Total: ₹ {calculateCashVoucherTotal(items.filter((item) => Number.isFinite(item?.amount) && item.amount > 0)).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
      </div>
    </div>
  );
}

function RowField({ label, required, error, children }: { label: string; required?: boolean; error?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex items-baseline gap-2 text-base font-medium text-foreground">
        <span>{label}</span>
        <span className={cn("text-xs font-normal", required ? "text-destructive" : "text-muted-foreground")}>{required ? "Required" : "Optional"}</span>
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
