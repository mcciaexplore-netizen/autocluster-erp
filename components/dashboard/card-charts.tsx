"use client";

import type { ReactElement } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ACTUAL_COLOUR, axisLabel, breakdownChart, compareChart, sharePct, TARGET_COLOUR } from "@/lib/dashboard/chart-data";
import type { BreakdownRow, Compare } from "@/lib/dashboard/types";
import { formatINRShort } from "@/lib/pricing";

/** A fixed size, for tests and print; without it a chart is as wide as its card. */
export type ChartSize = { width: number; height: number };

export const axisText = { fontSize: 12, fill: "var(--muted-foreground)" };
const money = (n: number) => formatINRShort(Math.round(n * 100));
const count = (n: number) => n.toLocaleString("en-IN");

/** How a chart writes a number: a count, rupees (the values are rupees), hours of work, or a per cent. */
export type ValueFormat = "count" | "rupees" | "hours" | "percent";
export function showValue(fmt: ValueFormat, n: number): string {
  if (fmt === "rupees") return money(n);
  if (fmt === "hours") return `${(Math.round(n * 10) / 10).toLocaleString("en-IN")} h`;
  if (fmt === "percent") return `${Math.round(n)}%`;
  return count(n);
}

export function Legend({ items }: { items: { name: string; colour: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground" aria-label="Legend">
      {items.map((s) => (
        <li key={s.name} className="flex min-w-0 items-center gap-1.5">
          <span className="size-3 shrink-0 rounded-sm" style={{ background: s.colour }} aria-hidden />
          <span className="wrap-anywhere">{s.name}</span>
        </li>
      ))}
    </ul>
  );
}

export function Tip({ title, lines }: { title: string; lines: { label: string; value: string; colour?: string }[] }) {
  return (
    <div className="max-w-60 rounded-lg border bg-popover px-3 py-2 text-sm shadow-md">
      <p className="mb-1 font-medium wrap-anywhere">{title}</p>
      {lines.map((l) => (
        <p key={l.label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            {l.colour ? <span className="size-2.5 rounded-sm" style={{ background: l.colour }} aria-hidden /> : null}
            {l.label}
          </span>
          <span className="tabular-nums">{l.value}</span>
        </p>
      ))}
    </div>
  );
}

/** The chart at a fixed size when `size` is given, else as wide as its card and `height` tall. */
export function Sized({ size, height, render }: { size?: ChartSize; height: number; render: (p: { width?: number; height?: number }) => ReactElement }) {
  if (size) return <div style={{ width: size.width, height: size.height }}>{render({ width: size.width, height: size.height })}</div>;
  return (
    <div className="w-full min-w-0" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {render({})}
      </ResponsiveContainer>
    </div>
  );
}

/**
 * A breakdown drawn as a chart: a donut for the parts of one whole (its total in the middle), horizontal bars for steps or
 * amounts. It is made from the same rows as the list beneath it, so the two always agree. A legend is always shown.
 */
export function BreakdownChart({ title, unit, rows, fmt = "count", kind, size }: { title: string; unit: string; rows: BreakdownRow[]; fmt?: ValueFormat; kind: "donut" | "bars"; size?: ChartSize }) {
  const show = (n: number) => showValue(fmt, n);
  const d = breakdownChart(rows, kind);
  if (!d.rows.length) return null;
  const summary = `${title}: ${d.rows.map((r) => `${r.label} ${show(r.value)}`).join(", ")}`;
  const data = d.rows.map((r) => ({ name: r.label, short: axisLabel(r.label), value: r.value, fill: r.colour }));
  const tip = ({ active, payload }: { active?: boolean; payload?: readonly { payload?: { name: string; value: number; fill: string } }[] }) => {
    const p = active ? payload?.[0]?.payload : undefined;
    return p ? <Tip title={p.name} lines={[{ label: unit, value: show(p.value), colour: p.fill }]} /> : null;
  };
  return (
    <figure className="flex flex-col gap-2" data-chart={kind}>
      <div role="img" aria-label={summary} className="relative">
        {kind === "donut" ? (
          <>
            <Sized
              size={size}
              height={190}
              render={(p) => (
                <PieChart {...p}>
                  <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="92%" paddingAngle={data.length > 1 ? 2 : 0} stroke="var(--card)" strokeWidth={2} isAnimationActive={false} />
                  <Tooltip content={tip} />
                </PieChart>
              )}
            />
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-center" aria-hidden>
              <span className="max-w-[40%]">
                <span className="block text-xl font-semibold tabular-nums wrap-anywhere">{show(d.total)}</span>
                <span className="block text-xs text-muted-foreground wrap-anywhere">{unit} in all</span>
              </span>
            </div>
          </>
        ) : (
          <Sized
            size={size}
            height={Math.max(96, data.length * 34 + 16)}
            render={(p) => (
              <BarChart {...p} data={data} layout="vertical" margin={{ top: 4, right: 56, bottom: 4, left: 0 }} barCategoryGap="22%">
                <CartesianGrid horizontal={false} stroke="var(--border)" />
                <XAxis type="number" hide domain={[0, Math.max(d.max, 1)]} />
                <YAxis type="category" dataKey="short" width={104} tick={axisText} tickLine={false} axisLine={{ stroke: "var(--border)" }} interval={0} />
                <Tooltip cursor={{ fill: "var(--secondary)" }} content={tip} />
                <Bar dataKey="value" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                  <LabelList dataKey="value" position="right" formatter={(v) => show(Number(v))} className="fill-foreground text-xs" />
                </Bar>
              </BarChart>
            )}
          />
        )}
      </div>
      {kind === "donut" ? <Legend items={d.rows.map((r) => ({ name: `${r.label} (${sharePct(r.value, d.total)}%)`, colour: r.colour }))} /> : <Legend items={[{ name: unit, colour: d.rows[0]?.colour ?? ACTUAL_COLOUR }]} />}
    </figure>
  );
}

/** Actual against target or budget: two bars for each row, in rupees, with a legend that names both. */
export function CompareChart({ compare, size }: { compare: Compare; size?: ChartSize }) {
  const d = compareChart(compare);
  if (!d.rows.length) return null;
  const data = d.rows.map((r) => ({ name: r.label, short: axisLabel(r.label), actual: r.actual, target: r.target ?? 0 }));
  const summary = `${compare.title}: ${d.rows.map((r) => `${r.label}, ${compare.actualLabel} ${money(r.actual)}${r.target === null ? `, no ${compare.targetLabel.toLowerCase()} set` : `, ${compare.targetLabel} ${money(r.target)}`}`).join("; ")}`;
  const perRow = d.hasTarget ? 52 : 30;
  return (
    <figure className="flex flex-col gap-2" data-chart="compare">
      <div role="img" aria-label={summary}>
        <Sized
          size={size}
          height={Math.max(110, data.length * perRow + 24)}
          render={(p) => (
            <BarChart {...p} data={data} layout="vertical" margin={{ top: 4, right: 12, bottom: 4, left: 0 }} barGap={2} barCategoryGap="24%">
              <CartesianGrid horizontal={false} stroke="var(--border)" />
              <XAxis type="number" domain={[0, Math.max(d.max, 1)]} tick={axisText} tickLine={false} axisLine={false} tickCount={3} tickFormatter={(v) => money(Number(v))} />
              <YAxis type="category" dataKey="short" width={104} tick={axisText} tickLine={false} axisLine={{ stroke: "var(--border)" }} interval={0} />
              <Tooltip
                cursor={{ fill: "var(--secondary)" }}
                content={({ active, payload }) => {
                  const r = active ? (payload?.[0]?.payload as { name: string; actual: number; target: number } | undefined) : undefined;
                  if (!r) return null;
                  const t = d.rows.find((x) => x.label === r.name)?.target ?? null;
                  return (
                    <Tip
                      title={r.name}
                      lines={[
                        { label: compare.actualLabel, value: money(r.actual), colour: ACTUAL_COLOUR },
                        ...(d.hasTarget ? [{ label: compare.targetLabel, value: t === null ? "not set" : money(t), colour: TARGET_COLOUR }] : []),
                      ]}
                    />
                  );
                }}
              />
              <Bar dataKey="actual" name={compare.actualLabel} fill={ACTUAL_COLOUR} radius={[0, 4, 4, 0]} isAnimationActive={false} />
              {d.hasTarget ? <Bar dataKey="target" name={compare.targetLabel} fill={TARGET_COLOUR} radius={[0, 4, 4, 0]} isAnimationActive={false} /> : null}
            </BarChart>
          )}
        />
      </div>
      <Legend
        items={[
          { name: compare.actualLabel, colour: ACTUAL_COLOUR },
          ...(d.hasTarget ? [{ name: compare.targetLabel, colour: TARGET_COLOUR }] : []),
        ]}
      />
    </figure>
  );
}
