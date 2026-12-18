# ADR 0009: Charts use Cloudscape's SVG chart, series are computed in the database

**Status:** accepted

- The bar and line charts are one small React component (`MonthChart`) over Cloudscape's `MixedLineBarChart`. It is SVG, ships with the
  design system already used for the rest of the UI, follows light/dark mode through design tokens, and adds no separate charting library
  (the Highcharts-based `chart-components` package was rejected for its size). It replaced a hand-written SVG component.
- Monthly series come from SQL routines (`api.report_*`), in integer minor units, one row per month and currency. The browser only fills in empty
  months, picks the window (6, 12 or 24 months) and formats numbers. The page requests 24 months once and slices client-side, so switching the window is instant.
- Net worth is computed from cumulative postings, so it is correct for any window, including windows that start after the first transaction.
- Averages use complete months; the current month is shown but not averaged.

**Consequence:** no zoom, brushing or export. If those are ever needed, replacing `MonthChart` is a one-file change because the data shape stays the same.
