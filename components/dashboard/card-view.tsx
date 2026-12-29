import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BreakdownChart, CompareChart } from "./card-charts";
import type { BreakdownRow, CardBody, Compare, Stat, Tone } from "@/lib/dashboard/types";
import { formatINRShort } from "@/lib/pricing";
import { cn } from "@/lib/utils";

const TONE: Record<Tone, string> = { late: "text-red-700", warn: "text-amber-700", good: "text-emerald-700" };
const BAR: Record<Tone, string> = { late: "bg-red-500", warn: "bg-amber-500", good: "bg-emerald-500" };

/** One card's frame: a title, one sentence saying what the figures are, and what is in it. */
export function CardFrame({ title, description, children }: { title: string; description: string; children?: React.ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-2">
        <CardTitle className="text-lg wrap-anywhere">{title}</CardTitle>
        <p className="text-sm text-muted-foreground wrap-anywhere">{description}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

function StatBlock({ s }: { s: Stat }) {
  const inner = (
    <>
      <dt className="text-sm text-muted-foreground wrap-anywhere">{s.label}</dt>
      <dd className={cn("text-2xl font-semibold tabular-nums", s.tone ? TONE[s.tone] : "text-primary")}>{s.value}</dd>
      {s.note ? <dd className="text-xs text-muted-foreground wrap-anywhere">{s.note}</dd> : null}
    </>
  );
  return s.href ? (
    <Link href={s.href} className="block min-w-0 rounded-xl border p-3 hover:bg-secondary">
      {inner}
    </Link>
  ) : (
    <div className="min-w-0 rounded-xl border p-3">{inner}</div>
  );
}

function Breakdown({ title, unit, rows, fmt = "count" }: { title: string; unit: string; rows: BreakdownRow[]; fmt?: "count" | "rupees" }) {
  const show = (n: number) => (fmt === "rupees" ? formatINRShort(Math.round(n * 100)) : n.toLocaleString("en-IN"));
  const max = Math.max(1, ...rows.map((r) => r.value));
  const total = rows.reduce((n, r) => n + r.value, 0);
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      <ul className="flex flex-col gap-2">
        {rows.map((r) => {
          const row = (
            <>
              <span className="min-w-0 wrap-anywhere text-sm">{r.label}</span>
              <span className="text-sm font-medium tabular-nums">{show(r.value)}</span>
              <span aria-hidden className="col-span-2 h-2 overflow-hidden rounded-full bg-secondary">
                <span className={cn("block h-full rounded-full", r.tone ? BAR[r.tone] : "bg-primary")} style={{ width: `${Math.round((r.value / max) * 100)}%` }} />
              </span>
            </>
          );
          return (
            <li key={r.label}>
              {r.href ? (
                <Link href={r.href} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg p-1 hover:bg-secondary">
                  {row}
                </Link>
              ) : (
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 p-1">{row}</div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        {show(total)} {unit} in all
      </p>
    </section>
  );
}

const rupees = (n: number) => formatINRShort(Math.round(n * 100));

/** Actual against a target or budget: the two amounts in words, the share reached, and a bar. Passing a budget is a warning, never a block. */
function CompareList({ title, actualLabel, targetLabel, goodWhen, rows }: Compare) {
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      <ul className="flex flex-col gap-3">
        {rows.map((r) => {
          const pct = r.target && r.target > 0 ? Math.round((r.actual / r.target) * 100) : null;
          const tone: Tone | null = pct === null ? null : goodWhen === "over" ? (pct >= 100 ? "good" : null) : pct > 100 ? "late" : pct >= 90 ? "warn" : null;
          const inner = (
            <>
              <p className="wrap-anywhere text-sm font-medium">{r.label}</p>
              <p className="wrap-anywhere text-sm">
                {actualLabel} <span className="font-semibold tabular-nums">{rupees(r.actual)}</span>
                {r.target === null ? (
                  <span className="text-muted-foreground"> · {targetLabel} not set</span>
                ) : (
                  <>
                    {" "}
                    · {targetLabel} <span className="font-semibold tabular-nums">{rupees(r.target)}</span> · <span className={cn("font-semibold tabular-nums", tone ? TONE[tone] : "")}>{pct}%</span>
                  </>
                )}
              </p>
              {pct !== null ? (
                <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-secondary">
                  <span className={cn("block h-full rounded-full", tone ? BAR[tone] : "bg-primary")} style={{ width: `${Math.min(100, pct)}%` }} />
                </span>
              ) : null}
              {r.target !== null && goodWhen === "under" && r.actual > r.target ? <p className="text-xs font-medium text-red-700">Over by {rupees(r.actual - r.target)}</p> : null}
              {r.note ? <p className="wrap-anywhere text-xs text-muted-foreground">{r.note}</p> : null}
            </>
          );
          return (
            <li key={r.label}>
              {r.href ? (
                <Link href={r.href} className="flex flex-col gap-1 rounded-lg p-1 hover:bg-secondary">
                  {inner}
                </Link>
              ) : (
                <div className="flex flex-col gap-1 p-1">{inner}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What a card holds. A breakdown with nothing in it says so in words instead of drawing empty bars. */
export function CardContents({ body }: { body: CardBody }) {
  const hasRows = body.breakdown ? body.breakdown.rows.some((r) => r.value > 0) : false;
  const compares = (body.compares ?? []).filter((c) => c.rows.length);
  const nothing = !body.stats?.length && !hasRows && !compares.length;
  return (
    <>
      {body.stats?.length ? (
        <dl className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
          {body.stats.map((s) => (
            <StatBlock key={s.label} s={s} />
          ))}
        </dl>
      ) : null}
      {body.breakdown && hasRows ? (
        <>
          {body.breakdown.chart ? <BreakdownChart title={body.breakdown.title} unit={body.breakdown.unit} rows={body.breakdown.rows} fmt={body.breakdown.fmt} kind={body.breakdown.chart} /> : null}
          <Breakdown {...body.breakdown} />
        </>
      ) : null}
      {compares.map((c) => (
        <div key={c.title} className="flex flex-col gap-4">
          <CompareChart compare={c} />
          <CompareList {...c} />
        </div>
      ))}
      {nothing ? <p className="text-sm text-muted-foreground">{body.empty ?? "No data yet."}</p> : null}
      {body.notes?.length ? (
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {body.notes.map((n) => (
            <li key={n} className="wrap-anywhere">
              {n}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

export function CardFailed({ title, description, message }: { title: string; description: string; message: string }) {
  return (
    <CardFrame title={title} description={description}>
      <p role="status" className="text-sm text-muted-foreground">
        {message}
      </p>
    </CardFrame>
  );
}
