"use client";

import { useEffect, type ReactNode } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { Field, TextArea, TextBox } from "./field";

/**
 * The "Request to add vendor" window. Closing it with the X, a click outside, Escape or "Back to vendor search
 * instead" discards the request in progress and returns to the normal vendor search; only "Done" keeps what was
 * entered and just hides the window.
 */
export function VendorRequestModal({
  onClose,
  onDone,
  payeeNameRegister,
  payeeNameError,
  payeeAddressRegister,
  payeeAddressError,
  payeeGstinRegister,
  payeeGstinError,
  children,
}: {
  onClose: () => void;
  onDone: () => void;
  payeeNameRegister: UseFormRegisterReturn;
  payeeNameError?: string;
  payeeAddressRegister: UseFormRegisterReturn;
  payeeAddressError?: string;
  payeeGstinRegister: UseFormRegisterReturn;
  payeeGstinError?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Request to add vendor" onClick={onClose}>
      <div className="flex max-h-[90vh] w-[min(96vw,720px)] flex-col overflow-hidden rounded-md bg-card shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-4">
          <p className="text-base font-semibold text-primary">Request to add vendor</p>
          <button type="button" onClick={onClose} aria-label="Close and discard this vendor request" className="rounded-md border border-input px-2.5 py-1 text-sm text-foreground hover:bg-muted">
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Vendor Name" required htmlFor="vendorRequestPayeeName" error={payeeNameError} help="This vendor isn't in our list yet - Finance will review this request alongside your submission.">
                <TextBox id="vendorRequestPayeeName" hasError={!!payeeNameError} {...payeeNameRegister} />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Vendor Address" required htmlFor="vendorRequestPayeeAddress" error={payeeAddressError}>
                <TextArea id="vendorRequestPayeeAddress" rows={2} hasError={!!payeeAddressError} {...payeeAddressRegister} />
              </Field>
            </div>
            <Field label="GSTIN" htmlFor="vendorRequestPayeeGstin" error={payeeGstinError}>
              <TextBox id="vendorRequestPayeeGstin" placeholder="15-character GSTIN" hasError={!!payeeGstinError} {...payeeGstinRegister} />
            </Field>
          </div>

          {children}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4">
          <button type="button" onClick={onClose} className="text-sm font-medium text-primary underline hover:no-underline">
            ← Back to vendor search instead
          </button>
          <button type="button" onClick={onDone} className="w-fit rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
