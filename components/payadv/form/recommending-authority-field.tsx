"use client";

import { useEffect, useRef, useState } from "react";
import { TextBox } from "./field";
import type { StaffSearchResult } from "./staff-name-typeahead";

export type AuthorityOption = { id: string; authorityName: string };

/**
 * Free-text entry with lightweight suggestions, used for "Other" (a matched staff member choosing a different authority)
 * and for a name that is not in the staff list. The list of authorities is small and already loaded by the page, so it
 * is filtered here. It only ever resolves to a real authority id: a typed value that matches nobody clears the id, which
 * the form's own "select a recommending authority" check then refuses, so there is no separate "unknown authority" path.
 */
function FreeTextAuthorityInput({
  allAuthorities,
  text,
  onTextChange,
  onResolve,
  hasError,
}: {
  allAuthorities: AuthorityOption[];
  text: string;
  onTextChange: (text: string) => void;
  onResolve: (id: string) => void;
  hasError?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const match = allAuthorities.find((a) => a.authorityName.trim().toLowerCase() === text.trim().toLowerCase());
    onResolve(match?.id ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the identity of onResolve is not meant to retrigger this.
  }, [text, allAuthorities]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const suggestions = text.trim().length < 1 ? [] : allAuthorities.filter((a) => a.authorityName.toLowerCase().includes(text.trim().toLowerCase())).slice(0, 8);

  return (
    <div ref={containerRef} className="relative">
      <TextBox
        hasError={hasError}
        value={text}
        autoComplete="off"
        placeholder="Type the recommending authority's name"
        onChange={(e) => {
          onTextChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && suggestions.length > 0 && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-popover shadow-lg">
          {suggestions.map((a) => (
            <button
              type="button"
              key={a.id}
              onClick={() => {
                onTextChange(a.authorityName);
                onResolve(a.id);
                setOpen(false);
              }}
              className="block w-full px-3 py-2 text-left text-sm hover:bg-primary/5"
            >
              {a.authorityName}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function RecommendingAuthorityField({
  matchedStaff,
  allAuthorities,
  value,
  onChange,
  hasError,
}: {
  matchedStaff: StaffSearchResult | null;
  allAuthorities: AuthorityOption[];
  value: string;
  onChange: (id: string) => void;
  hasError?: boolean;
}) {
  const options = matchedStaff?.authorityOptions ?? [];
  const hasMatch = matchedStaff !== null && (options.length > 0 || !!matchedStaff.previousRecommendingAuthorityId);

  const [mode, setMode] = useState<"option1" | "option2" | "other">("other");
  // Start from an authority that is already chosen (a correction, or the person's earlier choice). Otherwise the free-text
  // box would mount empty and its own resolve step would clear that choice before a staff match arrives to re-derive it.
  const [otherText, setOtherText] = useState(() => allAuthorities.find((a) => a.id === value)?.authorityName ?? "");
  const lastStaffId = useRef<string | null>(null);
  // Read through a ref so the step below only runs when the matched person changes, not on every value change this
  // component's own onChange causes. Updated in its own effect, declared first so it commits before the one that reads it.
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  // Re-derive the choice whenever the matched staff member actually changes. For the first match of a person, an already
  // chosen value (a correction prefilled from the saved request) wins over the fresh-submission default, so correcting a
  // request never silently replaces the authority that was chosen before.
  useEffect(() => {
    const staffId = matchedStaff?.id ?? null;
    if (staffId === lastStaffId.current) return;
    lastStaffId.current = staffId;

    const incoming = valueRef.current;

    if (!hasMatch) {
      if (incoming) {
        const existing = allAuthorities.find((a) => a.id === incoming);
        setMode("other");
        setOtherText(existing?.authorityName ?? "");
        return;
      }
      setMode("other");
      setOtherText("");
      onChange("");
      return;
    }

    if (incoming) {
      const matchedOptionIndex = options.findIndex((o) => o.id === incoming);
      if (matchedOptionIndex === 0) {
        setMode("option1");
        return;
      }
      if (matchedOptionIndex === 1) {
        setMode("option2");
        return;
      }
      const existing = allAuthorities.find((a) => a.id === incoming);
      setMode("other");
      setOtherText(existing?.authorityName ?? "");
      return;
    }

    const previousAuthorityId = matchedStaff?.previousRecommendingAuthorityId;
    const previousAuthority = previousAuthorityId ? allAuthorities.find((a) => a.id === previousAuthorityId) : undefined;
    if (previousAuthority) {
      const previousOptionIndex = options.findIndex((o) => o.id === previousAuthority.id);
      if (previousOptionIndex === 0) setMode("option1");
      else if (previousOptionIndex === 1) setMode("option2");
      else {
        setMode("other");
        setOtherText(previousAuthority.authorityName);
      }
      onChange(previousAuthority.id);
      return;
    }

    if (options.length === 1) {
      setMode("option1");
      onChange(options[0].id);
    } else {
      setMode("other");
      setOtherText("");
      onChange("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the staff identity should retrigger this, not the identity of onChange / options / allAuthorities.
  }, [hasMatch, matchedStaff?.id]);

  function selectMode(next: "option1" | "option2" | "other") {
    setMode(next);
    if (next === "option1") onChange(options[0].id);
    else if (next === "option2") onChange(options[1].id);
    else {
      setOtherText("");
      onChange("");
    }
  }

  if (!hasMatch) {
    return (
      <div className="flex flex-col gap-1.5">
        <p className="text-xs text-muted-foreground">We couldn&apos;t find your name in the staff list - type the name of your recommending authority below.</p>
        <FreeTextAuthorityInput allAuthorities={allAuthorities} text={otherText} onTextChange={setOtherText} onResolve={onChange} hasError={hasError} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-4">
        {options.map((opt, i) => (
          <label key={opt.id} className="flex items-center gap-2 text-sm">
            <input type="radio" checked={mode === (i === 0 ? "option1" : "option2")} onChange={() => selectMode(i === 0 ? "option1" : "option2")} />
            {opt.authorityName}
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" checked={mode === "other"} onChange={() => selectMode("other")} />
          Other
        </label>
      </div>
      {mode === "other" ? <FreeTextAuthorityInput allAuthorities={allAuthorities} text={otherText} onTextChange={setOtherText} onResolve={onChange} hasError={hasError} /> : null}
    </div>
  );
}
