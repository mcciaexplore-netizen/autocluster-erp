"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ACTUAL_COLOUR,
  compactRupees,
  trendChart,
  type TrendPoint,
} from "@/lib/dashboard/chart-data";
import {
  axisText,
  Legend,
  Sized,
  showValue,
  Tip,
  type ChartSize,
  type ValueFormat,
} from "./card-charts";

/**
 * A number over time as a line: the total written above it (the sum of every point), one dot for each point, a legend that
 * says what is counted, and every point written out for a screen reader. Nothing to draw is no chart at all (the page says
 * so in its own words). `fmt` is how the numbers are written; for "percent" there is no total, a per cent does not add up.
 */
export function TrendChart({
  title,
  unit,
  points,
  fmt = "count",
  size,
}: {
  title: string;
  unit: string;
  points: TrendPoint[];
  fmt?: ValueFormat;
  size?: ChartSize;
}) {
  const d = trendChart(points);
  if (!d.points.length) return null;
  const show = (n: number) => showValue(fmt, n);
  const summary = `${title}: ${d.points.map((p) => `${p.label} ${show(p.value)}`).join(", ")}`;
  const data = d.points.map((p) => ({ name: p.label, value: p.value }));
  const tick = (v: number) =>
    fmt === "rupees"
      ? compactRupees(v)
      : fmt === "percent"
        ? `${v}%`
        : fmt === "hours"
          ? `${v} h`
          : String(v);
  return (
    <figure className="flex flex-col gap-2" data-chart="line">
      {fmt === "percent" ? null : (
        <p className="text-sm text-muted-foreground">
          <span
            className="text-xl font-semibold text-foreground tabular-nums"
            data-chart-total
          >
            {show(d.total)}
          </span>{" "}
          {unit} in all
        </p>
      )}
      <div role="img" aria-label={summary}>
        <Sized
          size={size}
          height={200}
          render={(p) => (
            <LineChart
              {...p}
              data={data}
              margin={{ top: 8, right: 14, bottom: 0, left: 0 }}
            >
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="name"
                tick={axisText}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                interval="preserveStartEnd"
                minTickGap={16}
                padding={{ left: 12, right: 12 }}
              />
              <YAxis
                tick={axisText}
                tickLine={false}
                axisLine={false}
                width={fmt === "rupees" ? 58 : 44}
                tickCount={4}
                allowDecimals={fmt === "hours"}
                domain={fmt === "percent" ? [0, 100] : [0, Math.max(d.max, 1)]}
                tickFormatter={(v) => tick(Number(v))}
              />
              <Tooltip
                cursor={{ stroke: "var(--border)" }}
                content={({ active, payload }) => {
                  const r = active
                    ? (payload?.[0]?.payload as
                        { name: string; value: number } | undefined)
                    : undefined;
                  return r ? (
                    <Tip
                      title={r.name}
                      lines={[
                        {
                          label: unit,
                          value: show(r.value),
                          colour: ACTUAL_COLOUR,
                        },
                      ]}
                    />
                  ) : null;
                }}
              />
              <Line
                type="monotone"
                dataKey="value"
                stroke={ACTUAL_COLOUR}
                strokeWidth={2.5}
                dot={{
                  r: 3.5,
                  fill: ACTUAL_COLOUR,
                  stroke: "var(--card)",
                  strokeWidth: 1.5,
                }}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            </LineChart>
          )}
        />
      </div>
      <Legend items={[{ name: unit, colour: ACTUAL_COLOUR }]} />
    </figure>
  );
}
