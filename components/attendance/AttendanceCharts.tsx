import type { CSSProperties, ReactNode } from "react";

/** Gives a chart Attendance's own colours: its light and dark themes are its own, not the rest of the ERP's. */
const THEME = {
  "--card": "var(--att-card)",
  "--popover": "var(--att-card)",
  "--foreground": "var(--att-text)",
  "--muted-foreground": "var(--att-text-muted)",
  "--border": "var(--att-border)",
  "--secondary": "var(--att-hover)",
} as CSSProperties;

export function AttChart({ children }: { children: ReactNode }) {
  return (
    <div className="min-w-0" style={THEME}>
      {children}
    </div>
  );
}
