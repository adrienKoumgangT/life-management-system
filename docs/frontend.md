# Frontend

React 18 + TypeScript, Vite, React Router, TanStack Query, and the **Cloudscape Design System** for every component, the layout and the theme.
Served by nginx in Docker; in development `make web-dev` runs Vite on :5173 and proxies `/api` to the API on :8081.

## Layout

```
frontend/src
├─ main.tsx            providers, light/dark mode follows the OS (applyMode)
├─ App.tsx             session check, routes (each page is a lazy chunk), error boundary
├─ api/                client.ts (fetch + step-up retry), queries.ts (shared hooks), types.ts (hand-written)
├─ components/         Layout, DataTable, common, TransactionForm, RuleForm, MonthChart, StepUp, ...
├─ pages/              one file per route
└─ lib/                money, months, trends, errors, upload, hooks (pure helpers)
```

## Conventions

- **Shell:** `AppLayout` with `TopNavigation` (workspace switcher, user menu) and `SideNavigation` in four groups (Money, Import, Data,
  Administration). Detail pages (`/categories/:id`, `/contacts/:id`, ...) highlight their parent entry.
- **Links:** use `RLink` (`components/common.tsx`). It renders a real `href`, so middle-click works, and navigates without a reload.
- **Selects:** use `Pick`, a Cloudscape `Select` with a plain string value. Pass `empty="(none)"` to allow "no choice".
- **Dialogs:** `ConfirmModal` and `PromptModal` replace the browser's `confirm` and `prompt`. Forms that open as dialogs (`TransactionForm`,
  `RuleForm`) render their own `Modal`.
- **Errors:** `ErrorAlert` shows an API error, translated by `lib/errors.ts`. The API client turns network failures and non-JSON error
  pages (a gateway 502) into readable messages. A page crash is caught by `ErrorBoundary` and reset by navigating.
- **Step-up:** any request answered `step_up_required` opens one shared password dialog, then retries once. Concurrent requests share the dialog.
- **Money** is an integer in minor units; `lib/money.ts` converts and formats. Amounts in different currencies are never added.
- **Dates:** `DatePicker` values are `YYYY-MM-DD`; month pickers use `granularity="month"`.
- **Sign-out** removes every cached query except `me` and refetches `me`, which answers 401 and shows the sign-in page.

## Tables

All tables use `components/DataTable.tsx`, a wrapper over the Cloudscape `Table` and `useCollection`.

| Feature | How to use it |
|---|---|
| Sorting | Give a column `sortingField` (or `sortingComparator`); `defaultSort={{ columnId, descending }}` picks the initial order |
| Search | Pass `searchText={(row) => "text to match"}`; derived text is fine |
| Paging | On by default (20 rows). `pageSize={50}` changes the default; `paginate={false}` turns it off |
| Columns | Resizable; hide and reorder from the gear icon. A column with an empty `header` is the actions column and always shows |
| Preferences | Rows per page, wrap lines, compact mode, columns. Remembered in `localStorage` as `life.table.<id>`, so every table needs a unique `id` |
| Selection | Pass `selectionType`, `selectedItems` and `onSelectionChange` straight through. Give it the *complete* selection, not just the current page |

Server-paged lists (Transactions) set `paginate={false}` and no `sortingField`: sorting only the rows loaded so far would mislead. The tree of
accounts is not sortable for the same reason. Small embedded tables (latest transactions, category share) use Cloudscape `Table` directly.

## Charts

`components/MonthChart.tsx` wraps Cloudscape's `MixedLineBarChart` (SVG, no extra charting library; ADR 0009). Series colours come from design
tokens in `lib/trends.ts`, so they follow light and dark mode. Series themselves are computed in SQL; the browser fills empty months and slices
the 24-month window.

## Adding a page

1. Create `pages/Thing.tsx` exporting `ThingPage`, and add a lazy route in `App.tsx`.
2. Add a link in `components/Layout.tsx` (`SECTIONS`), or map a detail route to its parent in `PARENT`.
3. Fetch with `useQuery` and a key that starts with the resource name (`["tx", ...]`), so the ledger refresh in the mutation `onSuccess`
   handlers (`invalidateQueries({ queryKey: [k] })`) reaches it.
4. Render lists with `DataTable`, forms with `Form`/`FormField`, errors with `ErrorAlert`.
5. `npx tsc --noEmit` and `npm run build` must pass.

## Security notes

nginx sets a strict Content-Security-Policy (`style-src 'self' 'unsafe-inline'`, which Cloudscape needs; scripts stay `'self'`). The
frontend sends `X-Requested-With: life` on every request (the CSRF check) and never stores tokens: the session is an HttpOnly cookie.

## Trying it without a backend

A tiny mock API plus `vite --config` pointing the proxy at it is enough to look at the pages; nothing in the repo depends on it.
