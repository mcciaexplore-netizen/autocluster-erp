"use client";

import { X } from "lucide-react";

export interface PickOption {
  value: string;
  label: string;
}

/**
 * Chosen items as chips, with a list to add another. Used for people (heads, the AGM and MD) and for the approval table's cells.
 * `max` 1 gives a single choice: the chip, and the list only while nothing is chosen.
 */
export function ChipPicker({
  options,
  value,
  onChange,
  max,
  disabled,
  addLabel = "Add…",
  label,
  emptyText = "Not assigned",
  labelOf,
  locked,
}: {
  options: PickOption[];
  value: string[];
  onChange: (next: string[]) => void;
  max?: number;
  disabled?: boolean;
  addLabel?: string;
  /** For screen readers: what is being chosen. */
  label: string;
  emptyText?: string;
  /** How a chosen value reads, when it is not simply one of the options (a "both" choice). */
  labelOf?: (v: string) => string;
  /** Values that stay: their chip has no remove button and says "fixed" (the MD in the special-discount row, Issue #102). */
  locked?: readonly string[];
}) {
  const name = (v: string) => labelOf?.(v) ?? options.find((o) => o.value === v)?.label ?? v;
  const left = options.filter((o) => !value.includes(o.value));
  const full = max != null && value.length >= max;
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={label}>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.length === 0 ? <span className="text-sm text-muted-foreground">{emptyText}</span> : null}
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-sm text-secondary-foreground">
            {name(v)}
            {locked?.includes(v) ? <span className="text-xs text-muted-foreground">(fixed)</span> : null}
            {disabled || locked?.includes(v) ? null : (
              <button type="button" className="rounded-full p-0.5 hover:bg-muted" aria-label={`Remove ${name(v)}`} onClick={() => onChange(value.filter((x) => x !== v))}>
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </span>
        ))}
      </div>
      {disabled || full || left.length === 0 ? null : (
        <select
          aria-label={`${label}: ${addLabel}`}
          className="h-10 w-full max-w-xs rounded-xl border border-input bg-card px-3 text-base"
          value=""
          onChange={(e) => e.target.value && onChange([...value, e.target.value])}
        >
          <option value="">{addLabel}</option>
          {left.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      )}
    </div>
  );
}
