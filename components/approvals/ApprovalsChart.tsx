import type { CSSProperties, ReactNode } from "react";

/** Gives a chart the Approvals pages' own colours: they stay light and use their own variables, not the rest of the ERP's theme. */
const THEME = {
  "--card": "#ffffff",
  "--popover": "#ffffff",
  "--foreground": "var(--z-text)",
  "--muted-foreground": "var(--z-muted)",
  "--border": "var(--z-border)",
  "--secondary": "var(--c-alt, #f8fafc)",
} as CSSProperties;

export function ApprovalsChart({ children }: { children: ReactNode }) {
  return (
    <div className="mb-8 max-w-3xl min-w-0 rounded-xl border border-[var(--z-border)] bg-white p-4" style={THEME}>
      {children}
    </div>
  );
}
