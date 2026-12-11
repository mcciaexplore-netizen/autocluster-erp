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
export function ConnectionsList({ rows, meals }: { rows: ConnectionView[]; meals?: { adminUrl: string | null; scannerUrl: string | null } }) {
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
        {meals ? <MealsCard {...meals} /> : null}
      </ul>
    </div>
  );
}

/** The meal management app: linked by its address in Settings > Meals (no key is kept by the ERP). */
function MealsCard({ adminUrl, scannerUrl }: { adminUrl: string | null; scannerUrl: string | null }) {
  const linked = !!adminUrl;
  const s = linked ? { label: "Linked", icon: CircleCheck, className: STATUS.CONNECTED.className } : { label: "Not set up", icon: CircleDashed, className: STATUS.OPTIONAL.className };
  const Icon = s.icon;
  return (
    <li className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-semibold text-primary">Meal app (AWS)</h2>
        <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium", s.className)}>
          <Icon className="size-3.5" aria-hidden />
          {s.label}
        </span>
      </div>
      <p className="text-sm">The organisation&apos;s meal management app. It runs on its own, with its own sign-in; Meals in the menu opens it.</p>
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Used by:</span> Meals
      </p>
      {linked ? (
        <p className="text-xs break-all text-muted-foreground">
          <span className="font-medium text-foreground">Address:</span> {adminUrl}
          {scannerUrl ? <> · scanner: {scannerUrl}</> : null}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Add its address in Settings &gt; Meals. Until then, Meals shows a page saying it isn&apos;t linked yet.</p>
      )}
    </li>
  );
}
