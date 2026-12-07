# ADR 0009: Charts are plain SVG, series are computed in the database

**Status:** accepted

- The bar and line charts are one small React component that draws SVG (`MonthChart`). A charting library would add hundreds of KB, inline styles
  that fight the strict Content-Security-Policy, and an API to keep up with; the charts needed here (grouped or stacked bars, lines, a zero axis,
  tooltips) fit in about 150 lines.
- Monthly series come from SQL routines (`api.report_*`), in integer minor units, one row per month and currency. The browser only fills in empty
  months, picks the window (6, 12 or 24 months) and formats numbers. The page requests 24 months once and slices client-side, so switching the window is instant.
- Net worth is computed from cumulative postings, so it is correct for any window, including windows that start after the first transaction.
- Averages use complete months; the current month is shown but not averaged.

**Consequence:** no zoom, brushing or export. If those are ever needed, replacing `MonthChart` is a one-file change because the data shape stays the same.
