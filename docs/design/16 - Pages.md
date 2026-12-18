
## 16. Pages

| Page | Route | Shows |
|---|---|---|
| **Trends** | `/trends` (also a 12-month card on the Overview) | Income, spending and net per month; net worth at each month end; spending per category stacked (six biggest plus "Other") with a table of share and monthly average. Window: 6, 12 (default) or 24 months. |
| **Person** | `/contacts/{id}` (click a name on People) | Sent and received per month for one person, all-time totals, balance (received minus sent), and the latest 15 transactions. |
| **Category** | `/categories/{id}` (the "Trend" link on Accounts, or a category in Reports or Trends) | One category including its sub-categories: month by month with the average, this month so far, highest month, share of all spending (or income), what it is made of (sub-categories), and the latest 15 transactions. |



### 16.1 Trends

Why 12 months by default: six months is too short to see seasonality (holidays, insurance, yearly bills), 24 is there when you want a longer view.

#### Charts
Cloudscape's `MixedLineBarChart`, wrapped by `components/MonthChart.tsx` (SVG, no extra charting library, colours from design tokens so they follow light and dark mode). Hover a bar or point for the exact amount; click a legend entry to hide a series.


### 16.2 Tables

Every list is a `DataTable` (`docs/frontend.md`): click a header to sort, type in the search box to filter, use the gear icon for rows per page,
wrapped lines, compact rows and which columns to show (remembered per table in the browser). Exceptions: Transactions is paged by the server
("Load more", no client sorting) and the Accounts tree keeps its hierarchy order.

| Page | Route | Table features |
|---|---|---|
| Transactions | `/transactions` | Filters (dates, account, person, tag, search, voided); load more; amounts coloured (green income, red expense, neutral transfer); receipts and invoices; "From a receipt" (AI reads a receipt and pre-fills a new expense); edit and void |
| Budgets | `/budgets` | Month picker; per-currency totals; budget vs. actual with progress, carried-over and remaining; history chart; create, edit, archive |
| Projects | `/projects`, `/projects/:id` | Two tabs. Dashboard: all current (active or on hold) and upcoming (start date in the future) projects, with counts, overdue activities, average progress, money per currency (budgets, projected, estimate, actual, left or over), an over-budget warning, a budget vs. projected chart, a project table and the deadlines. All projects: sortable list with progress, total budget, estimate, actual and ledger cost. Detail has four tabs: Dashboard (budget, estimate, actual, projected, progress, effort, chart and tables by category and type), Plan (per category: activities, products, supplies, expenses, each with cost and price; edit every line), People (contacts with roles), Transactions (by tag or linked) |
| Assistant panel | every page | A floating window (launcher button at the bottom right, Ctrl or Cmd + K; drag, resize, Esc to close; full screen on phones) that can be docked as a side drawer; the mode is remembered with the same conversation as the Assistant page. It knows the page you are on (a label, never the contents). Changes it prepares show as a card with Confirm and Dismiss; nothing is saved before Confirm |
| Assistant | `/assistant` | Chat that answers questions about your money and projects from your real numbers (read-only tools); choose the model when several are set up
| AI settings | `/ai` | Add, test, edit, switch off and delete model providers; choose the default; presets for Claude, OpenAI, Gemini, DeepSeek and a local model
| Accounts | `/accounts` | Tree with balances; net worth per currency |
| Register | `/accounts/{id}` | Running balance; search; 50 per page |
| Import statements | `/import` | Sort, search, page |
| Import review | `/import/{id}` | Tabs by state, search, sort by date and amount, row selection with bulk actions that survives paging |
| Categorisation rules | `/rules` | Sorted by priority; search over conditions and actions |
| People and payees | `/contacts` | Two tables; show archived |
| Reports | `/reports` | People table and last six months; month picker |
| Members, Files, Security, Audit log | `/members`, `/files`, `/security`, `/audit` | Sort, search, page; the audit log keeps 200 events and a sticky header |
