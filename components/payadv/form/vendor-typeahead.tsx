"use client";

import { useEffect, useRef, useState } from "react";
import { TextBox } from "./field";

export type VendorSearchResult = {
  id: string;
  companyName: string;
  contactPerson: string | null;
  contactPhone: string | null;
  address: string | null;
  email: string | null;
  gstin: string | null;
  udyamNumber: string | null;
};

export function VendorTypeahead({
  id,
  value,
  onChange,
  onSelectVendor,
  onClearVendor,
  hasError,
  searchUrl,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onSelectVendor: (vendor: VendorSearchResult) => void;
  /** Called when the text moves away from the vendor that was last selected (by click or by typing the exact name): the
   * vendor id must not keep pointing at the old vendor while the text names another. */
  onClearVendor: () => void;
  hasError?: boolean;
  /** The vendor search address (it takes `?q=`). */
  searchUrl: string;
}) {
  const [results, setResults] = useState<VendorSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  // True only once the person has typed in this field: it keeps the exact-match step from firing on a correction's
  // prefilled value (which may equal a vendor's name) and silently replacing the saved payee details with the vendor's
  // current ones. That is right for a deliberate choice and wrong for an untouched prefill.
  const hasTypedRef = useRef(false);
  // The name of the vendor last selected, so an edit that moves the text away from it clears the stale vendor id.
  const selectedNameRef = useRef<string | null>(value.trim() || null);

  const trimmedValue = value.trim();
  const queryTooShort = trimmedValue.length < 2;
  const visibleResults = queryTooShort ? [] : results;
  const loading = !queryTooShort && trimmedValue !== debouncedQuery;

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(trimmedValue), 250);
    return () => clearTimeout(timer);
  }, [trimmedValue]);

  useEffect(() => {
    if (debouncedQuery.length < 2) return;
    let cancelled = false;
    fetch(`${searchUrl}?q=${encodeURIComponent(debouncedQuery)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setResults(data.vendors);
        setOpen(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, searchUrl]);

  // Typing the full company name and moving on counts the same as clicking it, as it does for staff.
  useEffect(() => {
    if (!hasTypedRef.current) return;
    const exact = results.find((r) => r.companyName.trim().toLowerCase() === trimmedValue.toLowerCase());
    if (exact) {
      selectedNameRef.current = exact.companyName;
      onSelectVendor(exact);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the identity of onSelectVendor is not meant to retrigger this.
  }, [results, trimmedValue]);

  useEffect(() => {
    if (!hasTypedRef.current || selectedNameRef.current === null) return;
    if (trimmedValue.toLowerCase() !== selectedNameRef.current.toLowerCase()) {
      selectedNameRef.current = null;
      onClearVendor();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the identity of onClearVendor is not meant to retrigger this.
  }, [trimmedValue]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <TextBox
        id={id}
        hasError={hasError}
        value={value}
        autoComplete="off"
        placeholder="Start typing to search saved payees"
        onChange={(e) => {
          hasTypedRef.current = true;
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          if (visibleResults.length > 0) setOpen(true);
        }}
      />
      {open && !queryTooShort && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-popover shadow-lg">
          {loading ? (
            <div className="px-3 py-2 text-sm text-muted-foreground">Searching…</div>
          ) : visibleResults.length === 0 ? (
            <div className="px-3 py-2 text-sm text-muted-foreground">Can&apos;t find this vendor? Contact Accounts department for listing.</div>
          ) : (
            visibleResults.map((vendor) => (
              <button
                type="button"
                key={vendor.id}
                onClick={() => {
                  selectedNameRef.current = vendor.companyName;
                  onSelectVendor(vendor);
                  setOpen(false);
                }}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-primary/5"
              >
                <div className="font-medium text-primary">{vendor.companyName}</div>
                {vendor.address ? <div className="truncate text-xs text-muted-foreground">{vendor.address}</div> : null}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
