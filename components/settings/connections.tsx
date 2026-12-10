import { CircleCheck, CircleDashed, CircleAlert } from "lucide-react";
import type { ConnectionStatus } from "@/lib/connections";
import { cn } from "@/lib/utils";

export interface ConnectionView {
  key: string;
  name: string;
  purpose: string;
  modules: string[];
  needs: string[];
  extras: string[];
  status: ConnectionStatus;
  missing: string[];
  extrasSet: string[];
  without: string;
}

const STATUS: Record<ConnectionStatus, { label: string; icon: typeof CircleCheck; className: string }> = {
  CONNECTED: { label: "Connected", icon: CircleCheck, className: "bg-success/10 text-success" },
  NOT_SET_UP: { label: "Not set up", icon: CircleAlert, className: "bg-destructive/10 text-destructive" },
  OPTIONAL: { label: "Optional", icon: CircleDashed, className: "bg-secondary text-muted-foreground" },
};

/** Settings > Connections: one card per outside service. Shows setting NAMES only; values never reach this page. */
export function ConnectionsList({ rows }: { rows: ConnectionView[] }) {
  const counts = { connected: rows.filter((r) => r.status === "CONNECTED").length, missing: rows.filter((r) => r.status === "NOT_SET_UP").length };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {counts.connected} connected{counts.missing ? `, ${counts.missing} needed but not set up` : ""}. To add or change a key: Vercel → this project → Settings → Environment Variables, then redeploy.
      </p>
      <ul className="grid gap-3 md:grid-cols-2">
        {rows.map((r) => {
          const s = STATUS[r.status];
          const Icon = s.icon;
          return (
            <li key={r.key} className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-semibold text-primary">{r.name}</h2>
                <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium", s.className)}>
                  <Icon className="size-3.5" aria-hidden />
                  {s.label}
                </span>
              </div>
              <p className="text-sm">{r.purpose}</p>
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Used by:</span> {r.modules.join(", ")}
              </p>
              {r.needs.length ? (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">Settings:</span>{" "}
                  {r.needs.map((n, i) => (
                    <span key={n}>
                      {i ? ", " : ""}
                      <code className={cn("rounded bg-secondary px-1 py-0.5", r.missing.includes(n) && "text-destructive")}>{n}</code>
                      {r.missing.includes(n) ? " (missing)" : ""}
                    </span>
                  ))}
                  {r.extras.length ? <span> · optional: {r.extras.map((e) => `${e}${r.extrasSet.includes(e) ? " ✓" : ""}`).join(", ")}</span> : null}
                </p>
              ) : null}
              {r.status !== "CONNECTED" ? <p className="text-xs text-muted-foreground">Without it: {r.without}</p> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
