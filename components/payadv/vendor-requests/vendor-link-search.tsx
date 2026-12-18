"use client";

import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { searchVendorsForReviewAction, type VendorChoice } from "@/lib/payadv/actions/vendor-requests";

/**
 * The "Search canonical vendors" box (the original's VendorTypeahead): type at least two letters, pick a
 * vendor of the organisation from the list. Typing again after a pick clears the pick.
 */
export function VendorLinkSearch({
  id,
  value,
  onChange,
  onSelectVendor,
  onClearVendor,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onSelectVendor: (vendor: VendorChoice) => void;
  onClearVendor: () => void;
}) {
  const [results, setResults] = useState<VendorChoice[]>([]);
  const [open, setOpen] = useState(false);
  const picked = useRef<string | null>(null);

  useEffect(() => {
    const text = value.trim();
    if (text.length < 2 || picked.current === value) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const r = await searchVendorsForReviewAction(text);
      if (!cancelled) {
        setResults(r.ok ? r.data : []);
        setOpen(true);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value]);

  return (
    <div className="relative">
      <Input
        id={id}
        value={value}
        onChange={(e) => {
          picked.current = null;
          onClearVendor();
          onChange(e.target.value);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onFocus={() => results.length && setOpen(true)}
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="Type at least 2 letters of the vendor's name"
      />
      {open && results.length > 0 ? (
        <ul role="listbox" className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-xl border bg-popover p-1 shadow-md">
          {results.map((v) => (
            <li key={v.id} role="option" aria-selected={false}>
              <button
                type="button"
                className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-secondary"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  picked.current = v.companyName;
                  onSelectVendor(v);
                  setOpen(false);
                  setResults([]);
                }}
              >
                <span className="font-medium text-primary">{v.companyName}</span>
                {v.address ? <span className="block truncate text-xs text-muted-foreground">{v.address}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
