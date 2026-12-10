"use client";

import { useEffect, useRef, useState } from "react";
import { TextBox } from "./field";

export type StaffAuthorityOption = { id: string; authorityName: string };
export type StaffSearchResult = {
  id: string;
  fullName: string;
  email: string | null;
  department: string | null;
  branch: string | null;
  previousRecommendingAuthorityId: string | null;
  authorityOptions: StaffAuthorityOption[];
};

export function StaffNameTypeahead({
  id,
  value,
  onChange,
  onMatch,
  hasError,
  searchUrl,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  /** Fired whenever the current value resolves to an active staff member: by clicking a suggestion, or by typing the
   * full name exactly (ignoring case) without ever opening the list. Fired with `null` when it no longer matches anyone. */
  onMatch: (staff: StaffSearchResult | null) => void;
  hasError?: boolean;
  /** The staff search address (it takes `?q=`). */
  searchUrl: string;
}) {
  const [results, setResults] = useState<StaffSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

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
        setResults(data.staff);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, searchUrl]);

  // Typing the full name and moving on counts the same as choosing it from the list.
  useEffect(() => {
    const exact = results.find((r) => r.fullName.trim().toLowerCase() === trimmedValue.toLowerCase());
    onMatch(exact ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the identity of onMatch is not meant to retrigger this; only the value and the results are.
  }, [results, trimmedValue]);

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
        placeholder="Start typing your name…"
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          if (visibleResults.length > 0) setOpen(true);
        }}
      />
      {open && !queryTooShort && (loading || visibleResults.length > 0) && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-popover shadow-lg">
          {loading ? (
            <div className="px-3 py-2 text-sm text-muted-foreground">Searching…</div>
          ) : (
            visibleResults.map((staff) => (
              <button
                type="button"
                key={staff.id}
                onClick={() => {
                  onChange(staff.fullName);
                  onMatch(staff);
                  setOpen(false);
                }}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-primary/5"
              >
                <div className="font-medium text-primary">{staff.fullName}</div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
