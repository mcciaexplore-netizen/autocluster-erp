"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { reviewVendorAction, type VendorChoice } from "@/lib/payadv/actions/vendor-requests";
import { VENDOR_REQUEST_MESSAGES as M } from "@/lib/payadv/vendor-review/vendor-requests";
import { ModeButton } from "./mode-button";
import { VendorLinkSearch } from "./vendor-link-search";

type Mode = "link" | "create";

const label = "text-sm font-medium text-primary";

/**
 * Historical Review resolution for one Payment Advice with no vendor link (the original's VendorReviewAction):
 * "Link existing vendor" or "Create new vendor".
 */
export function VendorReviewAction({ adviceId, currentPayeeName, currentPayeeAddress }: { adviceId: string; currentPayeeName: string; currentPayeeAddress: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("link");
  const [vendorQuery, setVendorQuery] = useState("");
  const [selectedVendor, setSelectedVendor] = useState<VendorChoice | null>(null);
  const [companyName, setCompanyName] = useState(currentPayeeName);
  const [address, setAddress] = useState(currentPayeeAddress);
  const [saving, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await reviewVendorAction(adviceId, mode === "link" ? { action: "link", vendorId: selectedVendor?.id ?? "" } : { action: "create", companyName, address });
      if (!r.ok) return void setError(r.message || M.reviewFailed);
      toast.success(r.data.vendorCreated ? `${r.data.companyName} was created and linked.` : `Linked to ${r.data.companyName}.`);
      router.refresh();
    });

  return (
    <div className="mt-4 rounded-xl border bg-secondary/40 p-4">
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Vendor resolution method">
        <ModeButton active={mode === "link"} onClick={() => setMode("link")}>
          Link existing vendor
        </ModeButton>
        <ModeButton active={mode === "create"} onClick={() => setMode("create")}>
          Create new vendor
        </ModeButton>
      </div>

      {mode === "link" ? (
        <div className="flex flex-col gap-3">
          <label className={label} htmlFor={`vendor-search-${adviceId}`}>
            Search canonical vendors
          </label>
          <VendorLinkSearch
            id={`vendor-search-${adviceId}`}
            value={vendorQuery}
            onChange={setVendorQuery}
            onSelectVendor={(vendor) => {
              setSelectedVendor(vendor);
              setVendorQuery(vendor.companyName);
            }}
            onClearVendor={() => setSelectedVendor(null)}
          />
          {selectedVendor ? (
            <p className="text-xs text-success">
              Selected: <span className="font-medium">{selectedVendor.companyName}</span>
              {selectedVendor.address ? ` · ${selectedVendor.address}` : ""}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            The submission name will be rewritten to the vendor&apos;s exact canonical spelling. A canonical vendor address replaces the submission address only when one is on file.
          </p>
          <Button type="button" onClick={submit} disabled={saving || !selectedVendor} className="w-fit">
            {saving ? "Linking…" : "Link vendor"}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <label className={label} htmlFor={`canonical-name-${adviceId}`}>
            Canonical vendor name <span className="text-destructive">Required</span>
          </label>
          <Input id={`canonical-name-${adviceId}`} value={companyName} onChange={(e) => setCompanyName(e.target.value)} autoComplete="off" />
          <label className={label} htmlFor={`canonical-address-${adviceId}`}>
            Canonical address <span className="font-normal text-muted-foreground">Optional</span>
          </label>
          <Textarea id={`canonical-address-${adviceId}`} value={address} onChange={(e) => setAddress(e.target.value)} rows={3} />
          <p className="text-xs text-muted-foreground">
            This creates an active vendor and immediately links this submission to it. Check the spelling carefully; an existing name must be linked instead of duplicated.
          </p>
          <Button type="button" onClick={submit} disabled={saving || !companyName.trim()} className="w-fit bg-success text-success-foreground hover:bg-success/90">
            {saving ? "Creating…" : "Create and link vendor"}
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
