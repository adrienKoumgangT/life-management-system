# ADR 0010: The frontend uses the Cloudscape Design System, with one shared table

**Status:** accepted (replaces the "plain CSS" choice in ADR 0003)

- The hand-written CSS and form controls were replaced by Cloudscape: layout (`AppLayout`, top and side navigation), forms, modals, tables,
  badges, status indicators and charts. Light and dark mode follow the operating system.
- Why: consistent, accessible controls (keyboard, screen reader, focus handling) without maintaining them; far less CSS; mobile layout for free.
- Cost: a larger CSS bundle (about 220 KB gzipped for the shared stylesheet) and a dependency that moves fast. Pages are lazy-loaded so the
  sign-in screen stays small. The CSP already allowed inline styles, so no policy change was needed.
- Every list uses `DataTable` (sorting, search, paging, resizable and hideable columns, remembered preferences) so tables behave the same
  everywhere. Server-paged lists and the account tree opt out of client-side sorting and paging on purpose.
- Charts use Cloudscape's `MixedLineBarChart`; the separate Highcharts-based chart package was rejected (see ADR 0009).

**Consequence:** new screens should compose Cloudscape components and the helpers in `components/common.tsx`; avoid custom CSS beyond the few
rules in `styles.css`. See `docs/frontend.md`.
