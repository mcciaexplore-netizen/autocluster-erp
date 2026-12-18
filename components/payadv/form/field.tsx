"use client";

import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/**
 * The building blocks of the request forms, with the original's behaviour: every field shows "Required" or
 * "Optional" next to its label, a helper line (or an empty line of the same height, so two fields side by side start
 * their inputs at the same height), and its own error underneath. Wording and order are the original's; the colours are
 * ERP1's tokens.
 */
export function Field({
  label,
  htmlFor,
  required,
  error,
  help,
  children,
}: {
  label: string;
  htmlFor?: string;
  required?: boolean;
  error?: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="flex items-baseline gap-2 text-base font-medium text-foreground">
        <span>{label}</span>
        <span className={required ? "text-xs font-normal text-destructive" : "text-xs font-normal text-muted-foreground"}>{required ? "Required" : "Optional"}</span>
      </label>
      <p className={cn("text-sm text-muted-foreground", !help && "invisible")}>{help || " "}</p>
      {children}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-6">
      <h2 className="text-xl font-semibold text-primary">{title}</h2>
      {children}
    </section>
  );
}

type InputProps = React.ComponentProps<typeof Input> & { hasError?: boolean };

/** The text box of the forms: ERP1's input, with the original's `hasError` switch. */
export function TextBox({ hasError, ...props }: InputProps) {
  return <Input aria-invalid={hasError || undefined} {...props} />;
}

export function TextArea({ hasError, className, ...props }: React.ComponentProps<typeof Textarea> & { hasError?: boolean }) {
  return <Textarea aria-invalid={hasError || undefined} className={cn("min-h-0", className)} {...props} />;
}

export function SelectBox({ hasError, className, children, ...props }: React.ComponentProps<"select"> & { hasError?: boolean }) {
  return (
    <select
      aria-invalid={hasError || undefined}
      className={cn(
        "h-11 w-full rounded-xl border border-input bg-card px-3 text-base text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 disabled:opacity-60",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}

/** A box with a message in it (errors, notes, confirmations), in the original's three tones. */
export function Notice({ tone, children, role }: { tone: "error" | "success" | "info" | "warn"; children: ReactNode; role?: "alert" }) {
  const tones = {
    error: "border-destructive/30 bg-destructive/5 text-destructive font-medium",
    success: "border-success/30 bg-success/10 text-foreground font-medium",
    info: "border-primary/20 bg-primary/5 text-primary",
    warn: "border-highlight/40 bg-highlight/10 text-highlight-foreground",
  } as const;
  return (
    <div role={role} className={cn("rounded-md border px-4 py-3 text-sm", tones[tone])}>
      {children}
    </div>
  );
}
