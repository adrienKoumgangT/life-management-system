
## 16. Pages

| Page | Route | Shows |
|---|---|---|
| **Trends** | `/trends` (also a 12-month card on the Overview) | Income, spending and net per month; net worth at each month end; spending per category stacked (six biggest plus "Other") with a table of share and monthly average. Window: 6, 12 (default) or 24 months. |
| **Person** | `/contacts/{id}` (click a name on People) | Sent and received per month for one person, all-time totals, balance (received minus sent), and the latest 15 transactions. |
| **Category** | `/categories/{id}` (the "Trend" link on Accounts, or a category in Reports or Trends) | One category including its sub-categories: month by month with the average, this month so far, highest month, share of all spending (or income), what it is made of (sub-categories), and the latest 15 transactions. |



### 16.1 Trends

Why 12 months by default: six months is too short to see seasonality (holidays, insurance, yearly bills), 24 is there when you want a longer view.

#### Charts
Plain SVG drawn by `components/MonthChart.tsx`; no charting library (smaller bundle, strict CSP, works offline). Hover a bar or point for the exact amount.
