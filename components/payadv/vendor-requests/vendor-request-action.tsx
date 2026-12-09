"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { approveVendorRequestAction, sendBackVendorRequestAction } from "@/lib/payadv/actions/vendor-requests";
import { VENDOR_REQUEST_MESSAGES as M } from "@/lib/payadv/vendor-review/vendor-requests";
import { ModeButton } from "./mode-button";

type Mode = "approve" | "send-back";

const label = "text-sm font-medium text-primary";
const required = <span className="text-destructive">Required</span>;

/**
 * "Edit & Approve" / "Send Back" for one pending vendor request (the original's VendorRequestAction).
 * Approving creates an active vendor from the (possibly corrected) details and links the Payment Advice;
 * sending back returns the Payment Advice to its submitter with the remarks.
 */
export function VendorRequestAction({
  requestId,
  currentName,
  currentAddress,
  currentGstin,
  hasMsmeDocument,
  duplicates,
}: {
  requestId: string;
  currentName: string;
  currentAddress: string;
  currentGstin: string | null;
  hasMsmeDocument: boolean;
  duplicates: { companyName: string; score: number }[];
}) {
  const router = useRouter();
  const [dialog, confirm] = useConfirm();
  const [mode, setMode] = useState<Mode>("approve");
  const [companyName, setCompanyName] = useState(currentName);
  const [address, setAddress] = useState(currentAddress);
  const [gstin, setGstin] = useState(currentGstin ?? "");
  const [remarks, setRemarks] = useState("");
  const [saving, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const approve = () =>
    start(async () => {
      if (!hasMsmeDocument && !(await confirm({ title: "No MSME document", description: M.noMsmeConfirm, confirmLabel: "Approve anyway" }))) return;
      setError(null);
      const r = await approveVendorRequestAction(requestId, { companyName, address, gstin: gstin || undefined });
      if (!r.ok) return void setError(r.message || M.approveFailed);
      toast.success(`${r.data.companyName} was added as a vendor.`);
      router.refresh();
    });

  const sendBack = () =>
    start(async () => {
      setError(null);
      const r = await sendBackVendorRequestAction(requestId, remarks);
      if (!r.ok) return void setError(r.message || M.sendBackFailed);
      toast.success("Sent back to the submitter.");
      router.refresh();
    });

  return (
    <div className="mt-4 rounded-xl border bg-secondary/40 p-4">
      {dialog}
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Vendor request action">
        <ModeButton active={mode === "approve"} onClick={() => setMode("approve")}>
          Edit &amp; Approve
        </ModeButton>
        <ModeButton active={mode === "send-back"} onClick={() => setMode("send-back")}>
          Send Back
        </ModeButton>
      </div>

      {duplicates.length > 0 ? (
        <div className="mb-4 rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-900">
          <p className="font-medium">Possible existing match - double-check before approving:</p>
          <ul className="mt-1 list-disc pl-5">
            {duplicates.map((d) => (
              <li key={d.companyName}>
                {d.companyName} ({Math.round(d.score * 100)}% similar)
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {mode === "approve" ? (
        <div className="flex flex-col gap-3">
          <label className={label} htmlFor={`name-${requestId}`}>
            Vendor name {required}
          </label>
          <Input id={`name-${requestId}`} value={companyName} onChange={(e) => setCompanyName(e.target.value)} autoComplete="off" />
          <label className={label} htmlFor={`address-${requestId}`}>
            Address {required}
          </label>
          <Textarea id={`address-${requestId}`} value={address} onChange={(e) => setAddress(e.target.value)} rows={3} />
          <label className={label} htmlFor={`gstin-${requestId}`}>
            GSTIN <span className="font-normal text-muted-foreground">Optional</span>
          </label>
          <Input id={`gstin-${requestId}`} value={gstin} onChange={(e) => setGstin(e.target.value)} autoComplete="off" />
          <p className="text-xs text-muted-foreground">
            This creates an active vendor from the (possibly corrected) details above, links this submission to it, and backfills its payee name/address to match.
          </p>
          <Button type="button" onClick={approve} disabled={saving || !companyName.trim() || !address.trim()} className="w-fit bg-success text-success-foreground hover:bg-success/90">
            {saving ? "Approving…" : "Approve and create vendor"}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <label className={label} htmlFor={`remarks-${requestId}`}>
            Remarks for the submitter {required}
          </label>
          <Textarea
            id={`remarks-${requestId}`}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            rows={3}
            placeholder="Explain what needs fixing - e.g. an incomplete address or a name mismatch."
          />
          <p className="text-xs text-muted-foreground">
            Sends the linked Payment Advice back through the usual edit-link flow, so the submitter can correct both the vendor details and the rest of their submission in one go.
          </p>
          <Button type="button" onClick={sendBack} disabled={saving || !remarks.trim()} className="w-fit bg-destructive text-white hover:bg-destructive/90">
            {saving ? "Sending back…" : "Send back"}
          </Button>
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-3 text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
