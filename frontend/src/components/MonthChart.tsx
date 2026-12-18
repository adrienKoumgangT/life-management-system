import Box from "@cloudscape-design/components/box";
import MixedLineBarChart, { type MixedLineBarChartProps } from "@cloudscape-design/components/mixed-line-bar-chart";
import { fmt, fmtCompact } from "../lib/money";
import { monthLabel } from "../lib/months";
import type { Series } from "../lib/trends";

interface Props {
  months: string[];
  series: Series[];
  currency: string;
  /** Stack the bar series instead of placing them side by side. */
  stacked?: boolean;
  height?: number;
  ariaLabel: string;
}

/** Bars and lines per month with Cloudscape's SVG chart (no extra charting dependency). */
export function MonthChart({ months, series, currency, stacked = false, height = 260, ariaLabel }: Props) {
  if (months.length === 0 || series.every((s) => s.values.every((v) => v === 0))) {
    return <Box color="text-body-secondary">No data in this period.</Box>;
  }
  const labels = months.map(monthLabel);
  const data: MixedLineBarChartProps.ChartSeries<string>[] = series.map((s) => ({
    type: s.kind === "line" ? "line" : "bar",
    title: s.label,
    color: s.color,
    data: months.map((_, i) => ({ x: labels[i], y: s.values[i] ?? 0 })),
    valueFormatter: (v: number) => fmt(v, currency),
  }));
  return (
    <MixedLineBarChart
      series={data}
      xScaleType="categorical"
      stackedBars={stacked}
      height={height}
      hideFilter
      emphasizeBaselineAxis
      ariaLabel={ariaLabel}
      yTickFormatter={(v) => fmtCompact(v, currency)}
      i18nStrings={{ filterLabel: "Filter series", filterPlaceholder: "Filter series", filterSelectedAriaLabel: "selected", legendAriaLabel: "Legend", chartAriaRoleDescription: "chart" }}
      empty={<Box color="text-body-secondary">No data in this period.</Box>}
      noMatch={<Box color="text-body-secondary">No matching series.</Box>}
    />
  );
}
