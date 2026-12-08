# @parivaar/ui

Shared UI primitives for Parivaar apps. **Source-only** — no `dist` build; each app’s Vite compiles these files.

## Exports (`src/index.ts`)

| Export | Notes |
|--------|--------|
| `Table`, `Col` | Generic data table (search, sort, CSV, print, pagination, row actions) |
| `ReportTable`, `ReportCol`, `ReportHeaderCell` | Dense report grid inside `ReportPageShell` (sort, optional client pagination, grouped header, footer row); import `@parivaar/ui/report-table.css` once in the app entry |
| `LookupInlineTable`, `LookupInlineColumnDef`, `LOOKUP_INLINE_EDIT_CELL_MIN_WIDTH` | Same table + optional per-column `editCell`; unclips overflow on the edit row without inflating `minWidth` beyond read mode |
| `GrsTable` | Deprecated alias of `Table` (compat) |
| `RowActions` | View / edit / delete icon buttons for table rows |
| `ConfirmDialog` | In-app confirm overlay (replaces browser `confirm()`) |
| `GrsModal` | Overlay + card shell (`title`, `onClose`, children) |
| `GrsTabs` | Underline tab strip (`tabs`, `value`, `onChange`; optional badges) |
| `ViewField`, `ViewSection`, `viewStyles` | Entity view-mode: bold labels, regular-weight values, blue section titles |
| `styles` | Shared CSS-variable style tokens (`styles.btnPrimary`, `styles.th`, …) |
| `useBfcacheReload` | Reload on bfcache restore; strip `?_=` after column-config Apply |
| `FormSubmitError` | Validation/save error banner above Cancel/Save (class `grs-form-submit-error`) |
| `FormPageShell`, `FormPageActions` | Add/Edit page chrome: optional `header`, `children`, error + Cancel/Save footer |
| `ReportPageShell`, `ReportFiltersBar` | Report chrome: `title`/`header`, collapsible `filters`, `toolbar`, loading/empty/error, optional `exportActions`; import `@parivaar/ui/report-shell.css` once in the app entry (with `table-shell.css`) |

## Peer deps

- `react` / `react-dom` `^19.2.8` (match consuming apps)

## Rules

1. **No app imports** — this package must not import from KutirGRS or any other app.
2. **Source-only** — keep `"exports"` / `"types"` pointed at `./src/index.ts`; do not add a build step.
3. **Theme via CSS vars** — host apps define `--bg-card`, `--text-primary`, `--border`, etc. Do not hardcode product names or Kutir/GRS copy.
4. **App-specific UI stays in apps** — entity forms, geo filter *fields*, role matrix, visit/admission flows are not packaged here. Shared report *chrome* (page shell, collapsible filter bar) lives here; filter field markup stays in the app.
