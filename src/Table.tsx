import { useState, useMemo, useRef, useLayoutEffect } from "react";
import { styles } from "./styles";
import { RowActions } from "./RowActions";

/** Fits row-action controls: three 26px icon buttons, or two compact inline Save/Cancel + gap + cell padding (border-box). */
const ACTIONS_COL_PX = 118;

/** Desktop list hubs: min space between last data column and Actions (table is width:100%). */
const LIST_HUB_GROW_COL_MIN_PX = 56;

/** Soft cap so one long value does not stretch sparse tables; wide lists still scroll. */
const DATA_COL_MAX_PX = 360;

// ── Types ──────────────────────────────────────────────────────────────────

export interface Col<T> {
  key: string;
  label: string;
  sortable?: boolean;
  /** How to render the cell. Defaults to String(row[key]). */
  render?: (row: T, index: number) => React.ReactNode;
  /** Value used for CSV export. Defaults to String(row[key as keyof T] ?? ""). */
  csvValue?: (row: T) => string;
  /** Sort value for computed columns (e.g. labels looked up from a map). Falls back to row[key]. */
  sortValue?: (row: T) => string | number;
  /** Extra td style overrides (per-column or per-row). */
  tdStyle?: React.CSSProperties | ((row: T, index: number) => React.CSSProperties | undefined);
  /** Keep cell on one line (names, status badges, codes). Long values ellipsize in the cell. */
  nowrap?: boolean;
  /** Allow mid-cell wrapping (e.g. long notes). List hubs default to single-line + ellipsis unless wrap is set. */
  wrap?: boolean;
  /** Minimum column width (px or CSS length). Prefer with nowrap on list-hub tables so grow col absorbs shrink. */
  minWidth?: number | string;
  /** Column width cap (px or CSS length). Applied to header and body when set (overrides list-hub default max). */
  maxWidth?: number | string;
  /** Fixed column width for `table-layout: fixed` (px or CSS length). */
  width?: number | string;
  /** Extra `<th>` style overrides (ellipsis caps for long labels). */
  thStyle?: React.CSSProperties;
  /** Optional `<td>` class (e.g. report column group tint). Used by `ReportTable`. */
  tdClassName?: string;
}

interface TableProps<T> {
  title: string;
  subtitle?: string;
  /** Title + row-count row above the card (lookup lists often set false). Default true. */
  showPageHeader?: boolean;
  columns: Col<T>[];
  data: T[];
  rowKey: (row: T) => string | number;
  isLoading?: boolean;
  emptyMessage?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  searchFn?: (row: T, q: string) => boolean;
  /** Controlled search value — bypasses internal state; pair with onExternalSearch. */
  externalSearch?: string;
  /** Called when the user types in the search box (controlled mode). */
  onExternalSearch?: (q: string) => void;
  /** Extra filter controls rendered beside the search box. */
  filters?: React.ReactNode;
  /**
   * Count of non-default filter values (not search). On small screens the filter
   * controls collapse behind a “Filters” toggle; when > 0 a badge is shown.
   * Desktop always shows filters open. Persistence is owned by the page.
   */
  activeFilterCount?: number;
  /** Filename for CSV export (without .csv). Omit to hide export button. */
  exportFilename?: string;
  /**
   * CSV column set (e.g. full field registry). Defaults to visible `columns`.
   * On-screen column config does not affect export when this is set.
   */
  exportColumns?: Col<T>[];
  /**
   * Fetch all rows matching current list filters for CSV (server-paginated hubs).
   * When omitted, export uses client-filtered `sorted` rows (full in-memory dataset).
   */
  getExportRows?: () => Promise<T[]>;
  /** Title shown in the print window. Omit to hide print button. */
  printTitle?: string;
  /** Extra controls rendered in the header after print, before the add button. */
  headerExtra?: React.ReactNode;
  onAdd?: () => void;
  addLabel?: string;
  /** Row-level view/edit/delete callbacks. When provided, a sticky actions column is added. */
  actions?: (row: T, idx: number) => {
    onView?: () => void;
    onEdit?: () => void;
    onDelete?: () => void;
    onSave?: () => void;
    onCancel?: () => void;
  };
  /** Server-side pagination. When provided, replaces row-count footer with page controls. */
  pagination?: { page: number; pageSize: number; total: number; onPageChange: (p: number) => void };
  /**
   * Override total shown at the top (e.g. API grand total). Defaults to
   * pagination.total when paged, else filtered/sorted row count.
   */
  totalCount?: number;
  /** Desktop: use full available width for shell + card (list hubs). Default hugs column width. */
  shellFullWidth?: boolean;
  /** Short lookup lists: card hugs table; export/print directly above thead (not a full-width filter band). */
  compactTableShell?: boolean;
  /** Use fixed table layout so explicit column widths are honored (wide multi-column reports). */
  tableLayout?: "auto" | "fixed";
  /** Desktop full-width shell: stretch table (grow column) without an Actions column. */
  listHubGrow?: boolean;
  /** Restore client sort after remount (e.g. list hub → detail → back). */
  initialSortKey?: string | null;
  initialSortDir?: "asc" | "desc";
  /** Called whenever the user changes sort; use to persist hub list state. */
  onSortChange?: (sortKey: string | null, sortDir: "asc" | "desc") => void;
}

// ── Helpers ────────────────────────────────────────────────────────────────

const SortIcon = ({ dir }: { dir: "asc" | "desc" | null }) => (
  <span style={{ marginLeft: 4, opacity: dir ? 1 : 0.3, fontSize: 10 }}>
    {dir === "desc" ? "▼" : "▲"}
  </span>
);

function csvEscape(v: string) { return `"${v.replace(/"/g, '""')}"`; }

function tdStyleOverrides<T>(tdStyle: Col<T>["tdStyle"]): React.CSSProperties | undefined {
  return typeof tdStyle === "function" ? undefined : tdStyle;
}

/**
 * Base `<td>` chrome for a cell. `resolvedTdExtras` is the **per-cell** `tdStyle` merge input:
 * static `col.tdStyle` **or** `col.tdStyle(row, idx)` when it is a function — must match what we
 * later spread on the `<td>` so list-hub `maxWidth: DATA_COL_MAX_PX` can be skipped when a row
 * clears it (e.g. `LookupInlineTable` inline edit).
 */
function colTextCellStyle<T>(
  col: Col<T>,
  listHubDesktop: boolean,
  resolvedTdExtras: React.CSSProperties | undefined,
): React.CSSProperties {
  const tdExtras = resolvedTdExtras ?? tdStyleOverrides(col.tdStyle);
  const allowWrap = col.wrap === true;
  const nowrap = allowWrap ? false : (col.nowrap ?? listHubDesktop);

  if (nowrap) {
    const cappedMax =
      col.maxWidth ?? tdExtras?.maxWidth ?? (listHubDesktop ? DATA_COL_MAX_PX : undefined);
    return {
      wordBreak: "normal",
      overflowWrap: "normal",
      whiteSpace: "nowrap",
      overflow: "hidden",
      textOverflow: "ellipsis",
      ...(col.width != null ? { width: col.width } : {}),
      maxWidth: cappedMax,
      minWidth:
        col.minWidth ??
        tdExtras?.minWidth ??
        (listHubDesktop ? 72 : ("max-content" as const)),
    };
  }

  return {
    maxWidth: tdExtras?.maxWidth ?? DATA_COL_MAX_PX,
    wordBreak: "normal",
    overflowWrap: "anywhere",
    minWidth: col.minWidth ?? tdExtras?.minWidth,
  };
}

function colHeaderStyle<T>(col: Col<T>, listHubDesktop: boolean): React.CSSProperties {
  const tdExtras = tdStyleOverrides(col.tdStyle);
  const allowWrap = col.wrap === true;
  const nowrap = allowWrap ? false : (col.nowrap ?? listHubDesktop);
  /**
   * `tdStyleOverrides` only reads static `Col.tdStyle`. Per-row `tdStyle` is used in `<td>`
   * only; if we still cap `<th>` with `DATA_COL_MAX_PX`, list-hub columns stay ~360px wide
   * while body cells clear `maxWidth` (e.g. inline edit) — the column never grows and
   * controls look clipped.
   */
  const skipHeaderMaxCap = typeof col.tdStyle === "function";
  if (nowrap) {
    const headerMax =
      col.maxWidth ??
      tdExtras?.maxWidth ??
      (skipHeaderMaxCap || !listHubDesktop ? undefined : DATA_COL_MAX_PX);
    return {
      ...(headerMax != null ? { maxWidth: headerMax } : {}),
      ...(col.width != null ? { width: col.width } : {}),
      minWidth:
        col.minWidth ??
        tdExtras?.minWidth ??
        (listHubDesktop ? 72 : ("max-content" as const)),
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    };
  }
  return {
    ...(skipHeaderMaxCap ? {} : { maxWidth: DATA_COL_MAX_PX }),
    minWidth: col.minWidth ?? tdExtras?.minWidth,
  };
}

// ── Icons ──────────────────────────────────────────────────────────────────

const IconDownload = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <polyline points="7 10 12 15 17 10"/>
    <line x1="12" y1="15" x2="12" y2="3"/>
  </svg>
);

const IconPrint = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <polyline points="6 9 6 2 18 2 18 9"/>
    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>
    <rect x="6" y="14" width="12" height="8"/>
  </svg>
);

// ── Component ──────────────────────────────────────────────────────────────

export function Table<T extends object>({
  title, subtitle, showPageHeader = true,
  columns, data, rowKey,
  isLoading, emptyMessage = "No records found.",
  searchable, searchPlaceholder = "Search…", searchFn, externalSearch, onExternalSearch,
  filters, activeFilterCount = 0, exportFilename, exportColumns, getExportRows, printTitle,
  onAdd, addLabel = "+ Add", headerExtra,
  actions,
  pagination,
  totalCount,
  shellFullWidth = false,
  compactTableShell = false,
  tableLayout = "auto",
  listHubGrow = false,
  initialSortKey = null,
  initialSortDir = "asc",
  onSortChange,
}: TableProps<T>) {

  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<string | null>(initialSortKey);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(initialSortDir);
  /** Mobile only: filters start collapsed. Desktop CSS keeps `.grs-fbar` open. */
  const [filtersOpen, setFiltersOpen] = useState(false);
  /** Sticky actions only when the table overflows horizontally (avoids a wide gap when the table is narrow). */
  const scrollWrapRef = useRef<HTMLDivElement>(null);
  const filterRowRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [actionsSticky, setActionsSticky] = useState(false);
  const actionsStickyRef = useRef(false);
  /** Desktop list hubs: filter band must not extend past the table Actions column. */
  const [filterBandPx, setFilterBandPx] = useState<number | undefined>();
  /** Match toolbar + filter bar to table width (not full viewport / empty card chrome). */
  const [shellWidth, setShellWidth] = useState<number | undefined>();
  /** Phone/tablet: full-width card; desktop may hug sparse column sets. */
  const [fullWidthShell, setFullWidthShell] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  const csvCols = exportColumns ?? columns;

  // ── Filter (externalSearch = server-side; skip client filtering)
  const activeQuery = externalSearch !== undefined ? externalSearch : query;
  const filtered = useMemo(() => {
    // When externally controlled, data is already filtered server-side
    if (externalSearch !== undefined) return data;
    if (!searchable || !activeQuery.trim()) return data;
    const q = activeQuery.trim().toLowerCase();
    if (searchFn) return data.filter(r => searchFn(r, q));
    return data.filter(r =>
      Object.values(r as Record<string, unknown>).some(v =>
        (typeof v === "string" && v.toLowerCase().includes(q)) ||
        (typeof v === "number" && String(v).includes(q))
      )
    );
  }, [data, query, externalSearch, activeQuery, searchable, searchFn]);

  // ── Sort
  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const col = columns.find(c => c.key === sortKey);
    return [...filtered].sort((a, b) => {
      const av = col?.sortValue ? col.sortValue(a) : (a as Record<string, unknown>)[sortKey];
      const bv = col?.sortValue ? col.sortValue(b) : (b as Record<string, unknown>)[sortKey];
      const cmp = typeof av === "number" && typeof bv === "number"
        ? av - bv
        : String(av ?? "").localeCompare(String(bv ?? ""));
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filtered, sortKey, sortDir, columns]);

  useLayoutEffect(() => {
    const el = scrollWrapRef.current;
    if (!el || !actions) {
      actionsStickyRef.current = false;
      setActionsSticky(false);
      return;
    }
    // Compact lookup cards hug content width — sticky Actions + 1px border toggling caused jitter.
    if (compactTableShell) {
      actionsStickyRef.current = false;
      setActionsSticky(false);
      return;
    }
    const OVERFLOW_STICKY_ON_PX = 4;
    const OVERFLOW_STICKY_OFF_PX = 1;
    const measureSticky = () => {
      const overflow = el.scrollWidth - el.clientWidth;
      const prev = actionsStickyRef.current;
      let next = prev;
      if (!prev && overflow > OVERFLOW_STICKY_ON_PX) next = true;
      else if (prev && overflow <= OVERFLOW_STICKY_OFF_PX) next = false;
      if (next !== prev) {
        actionsStickyRef.current = next;
        setActionsSticky(next);
      }
    };
    measureSticky();
    const ro = new ResizeObserver(measureSticky);
    ro.observe(el);
    const table = el.querySelector("table");
    if (table) ro.observe(table);
    return () => ro.disconnect();
  }, [actions, columns, data, isLoading, sorted.length, compactTableShell]);

  useLayoutEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const sync = () => setFullWidthShell(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const effectiveShellFullWidth = compactTableShell ? false : shellFullWidth;
  const expandShell = fullWidthShell || effectiveShellFullWidth;
  /** Full-width card + banded filters: stretch table; grow col before Actions. */
  const listHubDesktop = effectiveShellFullWidth && !fullWidthShell;
  const listHubDesktopGrow = listHubDesktop && (!!actions || listHubGrow);
  const tableStretch = listHubDesktopGrow;

  useLayoutEffect(() => {
    if (expandShell) {
      setShellWidth(undefined);
      return;
    }
    const measureShell = () => {
      const el = scrollWrapRef.current;
      const table = el?.querySelector("table");
      const tw = table?.getBoundingClientRect().width ?? 0;
      // Hug table width only — title toolbar is full-page flex and must not widen the card.
      const w = Math.ceil(tw);
      setShellWidth(w > 0 ? w : undefined);
    };
    measureShell();
    const ro = new ResizeObserver(measureShell);
    const el = scrollWrapRef.current;
    if (el) ro.observe(el);
    const table = el?.querySelector("table");
    if (table) ro.observe(table);
    return () => ro.disconnect();
  }, [columns, data, isLoading, sorted.length, searchable, filters, expandShell]);

  function toggleSort(key: string) {
    let nextKey = key;
    let nextDir: "asc" | "desc" = "asc";
    if (sortKey === key) {
      nextDir = sortDir === "asc" ? "desc" : "asc";
    }
    setSortKey(nextKey);
    setSortDir(nextDir);
    onSortChange?.(nextKey, nextDir);
  }

  function csvRowsFromData(rows: T[]) {
    return rows.map((row) =>
      csvCols.map((c) =>
        c.csvValue
          ? csvEscape(c.csvValue(row))
          : csvEscape(String((row as Record<string, unknown>)[c.key] ?? "")),
      ),
    );
  }

  function downloadCsv(rows: T[]) {
    const headers = csvCols.map((c) => csvEscape(c.label));
    const csv = [headers, ...csvRowsFromData(rows)].map((r) => r.join(",")).join("\n");
    const a = document.createElement("a");
    a.href = "data:text/csv;charset=utf-8," + encodeURIComponent(csv);
    a.download = (exportFilename ?? "export") + ".csv";
    a.click();
  }

  // ── Export CSV
  async function exportCsv() {
    if (exportBusy) return;
    if (getExportRows) {
      setExportBusy(true);
      try {
        const rows = await getExportRows();
        downloadCsv(rows);
      } catch {
        window.alert("Export failed. Please try again.");
      } finally {
        setExportBusy(false);
      }
      return;
    }
    downloadCsv(sorted);
  }

  // ── Print
  function doPrint() {
    const w = window.open("", "_blank")!;
    const thStyle = "border:1px solid #ccc;padding:6px 10px;font-size:12px;background:#eef2fb;text-align:left;font-weight:600";
    const tdStyle = "border:1px solid #e5e7eb;padding:6px 10px;font-size:12px";
    const ths = columns.map(c => `<th style="${thStyle}">${c.label}</th>`).join("");
    const trs = sorted.map((row, i) =>
      `<tr style="background:${i % 2 === 0 ? "#ffffff" : "#f9fafb"}">` +
      columns.map(c => {
        const val = c.csvValue
          ? c.csvValue(row)
          : String((row as Record<string, unknown>)[c.key] ?? "");
        return `<td style="${tdStyle}">${val}</td>`;
      }).join("") + "</tr>"
    ).join("");
    w.document.write(
      `<html><head><title>${printTitle ?? title}</title></head><body style="font-family:sans-serif;padding:20px">` +
      `<h2 style="margin:0 0 16px">${printTitle ?? title}</h2>` +
      `<table style="border-collapse:collapse;width:100%">` +
      `<thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>` +
      `<p style="color:#6b7280;font-size:12px;margin-top:12px">${sorted.length} records</p>` +
      `</body></html>`
    );
    w.document.close(); w.focus(); w.print();
  }

  const hasSearch = searchable || filters;
  const hasExportPrint = !!exportFilename || printTitle !== undefined;
  /** Export/print in the filter row only when an Actions column exists (aligned to Actions). */
  const exportPrintInActionsCol = hasExportPrint && !!actions;
  const exportAboveTable = exportPrintInActionsCol && !hasSearch;
  const showFilterRow = hasSearch;

  useLayoutEffect(() => {
    const shouldBand =
      effectiveShellFullWidth
      && !fullWidthShell
      && showFilterRow
      && !!actions
      && !isLoading;
    if (!shouldBand) {
      setFilterBandPx(undefined);
      return;
    }
    const measureBand = () => {
      const filterRow = filterRowRef.current;
      const scrollEl = scrollWrapRef.current;
      if (!filterRow || !scrollEl) return;
      const table = scrollEl.querySelector("table");
      if (!table) return;
      const ths = table.querySelectorAll("th");
      const actionsTh = ths.length ? ths[ths.length - 1] : null;
      const anchorRight =
        actionsTh?.getBoundingClientRect().right ??
        table.getBoundingClientRect().right;
      const left = filterRow.getBoundingClientRect().left;
      const w = Math.ceil(anchorRight - left);
      setFilterBandPx(w > 0 ? w : undefined);
    };
    measureBand();
    const ro = new ResizeObserver(measureBand);
    if (filterRowRef.current) ro.observe(filterRowRef.current);
    if (scrollWrapRef.current) ro.observe(scrollWrapRef.current);
    const table = scrollWrapRef.current?.querySelector("table");
    if (table) ro.observe(table);
    window.addEventListener("resize", measureBand);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measureBand);
    };
  }, [
    effectiveShellFullWidth,
    fullWidthShell,
    showFilterRow,
    actions,
    isLoading,
    actionsSticky,
    columns,
    data,
    sorted.length,
  ]);

  // Top total: prefer explicit / API pagination total; else filtered view length.
  const displayTotal =
    totalCount ??
    pagination?.total ??
    (isLoading ? null : sorted.length);
  const showFilteredHint =
    !pagination &&
    totalCount == null &&
    !isLoading &&
    data.length !== sorted.length;
  const totalLabel =
    displayTotal == null
      ? null
      : `${displayTotal.toLocaleString("en-IN")} ${displayTotal === 1 ? "row" : "rows"}`;

  const shellStyle: React.CSSProperties = {
    width: expandShell ? "100%" : (shellWidth ?? "max-content"),
    maxWidth: "100%",
  };

  const actionsExportPrintSlot = exportPrintInActionsCol ? (
    <div
      style={{
        marginLeft: hasSearch || filters ? "auto" : undefined,
        width: ACTIONS_COL_PX,
        minWidth: ACTIONS_COL_PX,
        maxWidth: ACTIONS_COL_PX,
        padding: "0 6px",
        boxSizing: "border-box",
        display: "flex",
        justifyContent: "flex-end",
        alignItems: "center",
        gap: 2,
        flexShrink: 0,
      }}
    >
      {exportFilename && (
        <button type="button" onClick={exportCsv} disabled={exportBusy} style={styles.btnRowAction} title="Export CSV">
          <IconDownload />
        </button>
      )}
      {printTitle !== undefined && (
        <button type="button" onClick={doPrint} style={styles.btnRowAction} title="Print">
          <IconPrint />
        </button>
      )}
    </div>
  ) : null;

  const shellClass = [
    "ui-table-shell",
    effectiveShellFullWidth ? "ui-table-shell--full-width" : "",
    compactTableShell ? "ui-table-shell--compact" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const showTitleToolbar =
    showPageHeader
    || !!onAdd
    || !!headerExtra
    || (!exportPrintInActionsCol && (!!exportFilename || printTitle !== undefined));

  return (
    <div className={shellClass} style={shellStyle}>
      {/* ── Page header: Title + row total + Export + Print + Add ── */}
      {showTitleToolbar && (
      <div
        ref={headerRef}
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16, gap: 8 }}
      >
        {(showPageHeader || subtitle) ? (
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
            {showPageHeader && (
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "var(--text-primary)" }}>{title}</h1>
            )}
            {showPageHeader && totalLabel && (
              <span
                style={{
                  fontSize: "0.8125rem",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  background: "var(--bg-input)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  padding: "2px 8px",
                  whiteSpace: "nowrap",
                }}
                title={showFilteredHint ? `${sorted.length} matching of ${data.length} loaded` : undefined}
              >
                {totalLabel}
                {showFilteredHint ? ` of ${data.length.toLocaleString("en-IN")}` : ""}
              </span>
            )}
          </div>
          {showPageHeader && subtitle && <p style={{ margin: "4px 0 0", ...styles.muted }}>{subtitle}</p>}
        </div>
        ) : (
          <div style={{ minWidth: 0, flex: 1 }} />
        )}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexShrink: 0 }}>
          {!exportPrintInActionsCol && exportFilename && (
            <button onClick={exportCsv} disabled={exportBusy} style={styles.btnIcon} title="Export CSV">
              <IconDownload />
            </button>
          )}
          {!exportPrintInActionsCol && printTitle !== undefined && (
            <button onClick={doPrint} style={styles.btnIcon} title="Print">
              <IconPrint />
            </button>
          )}
          {headerExtra}
          {onAdd && (
            <button onClick={onAdd} style={styles.btnPrimary}>{addLabel}</button>
          )}
        </div>
      </div>
      )}

      {/* ── Table card (search/filters sit inside so width matches the grid) ── */}
      <div
        className="grs-table-card"
        style={{
        background: "var(--bg-card)",
        border: "1px solid var(--border)",
        borderRadius: 10,
        overflow: "hidden",
        ...shellStyle,
      }}>
        {showFilterRow && (
          <div
            ref={filterRowRef}
            className={[
              "grs-filter-row",
              filterBandPx != null ? "grs-filter-row--banded" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{
              padding: "10px 12px",
              borderBottom: "1px solid var(--border)",
              ...(filterBandPx != null
                ? {
                    width: filterBandPx,
                    maxWidth: filterBandPx,
                    boxSizing: "border-box",
                  }
                : {}),
            }}
          >
            {searchable && (
              <input
                className="grs-search-input"
                placeholder={searchPlaceholder}
                value={onExternalSearch ? (externalSearch ?? "") : query}
                onChange={e => onExternalSearch ? onExternalSearch(e.target.value) : setQuery(e.target.value)}
                style={{
                  ...styles.searchInput,
                  flex: "0 0 var(--grs-search-w, 220px)",
                  flexGrow: 0,
                  flexShrink: 0,
                  /* Fallback cap if table-shell.css is missing; class sets --grs-search-w */
                  width: "var(--grs-search-w, 220px)",
                  maxWidth: "var(--grs-search-w, 220px)",
                }}
              />
            )}
            {filters ? (
              <button
                type="button"
                className="grs-filter-toggle"
                aria-expanded={filtersOpen}
                aria-controls="grs-fbar"
                onClick={() => setFiltersOpen((o) => !o)}
              >
                Filters
                {activeFilterCount > 0 && (
                  <span className="grs-filter-badge" aria-label={`${activeFilterCount} active`}>
                    {activeFilterCount}
                  </span>
                )}
              </button>
            ) : null}
            {filters ? (
              <div
                id="grs-fbar"
                className={`grs-fbar${filtersOpen ? "" : " grs-fbar--collapsed"}`}
              >
                {filters}
              </div>
            ) : null}
            {actionsExportPrintSlot}
          </div>
        )}
        {isLoading ? (
          <div style={{ padding: 40, textAlign: "center", ...styles.muted }}>Loading…</div>
        ) : (
          <div
            ref={scrollWrapRef}
            className="grs-table-hscroll"
            style={{
              overflowX: "auto",
              overflowY: "auto",
              WebkitOverflowScrolling: "touch",
            }}
          >
            <div
              className="grs-table-hscroll-inner"
              style={{
                width: tableStretch ? "fit-content" : "max-content",
                maxWidth: "none",
                minWidth: tableStretch ? "100%" : "min(100%, max-content)",
              }}
            >
            {exportAboveTable && (
              <div
                className="grs-lookup-export-bar"
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  /* No horizontal padding — slot lines up with Actions column (same 6px inset as row cells). */
                  padding: "6px 0 2px",
                  boxSizing: "border-box",
                }}
              >
                {actionsExportPrintSlot}
              </div>
            )}
            {/*
              max-content width: few-column lists hug labels (no full-card column stretch).
              Many columns overflow this wrapper horizontally. auto + nowrap headers keep labels intact.
            */}
            <table
              className={[
                "ui-table",
                listHubDesktopGrow ? "ui-table--list-hub-grow" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              style={{
                width: tableStretch ? "100%" : "max-content",
                maxWidth: "none",
                borderCollapse: "collapse",
                tableLayout,
              }}
            >
              <thead>
                <tr>
                  {columns.map(col => (
                    <th
                      key={col.key}
                      className="ui-thead-th grs-thead-th"
                      style={{
                        ...styles.th,
                        ...colHeaderStyle(col, listHubDesktop),
                        ...col.thStyle,
                        cursor: col.sortable ? "pointer" : "default",
                        userSelect: "none",
                      }}
                      onClick={() => col.sortable && toggleSort(col.key)}
                    >
                      {col.label}
                      {col.sortable && <SortIcon dir={sortKey === col.key ? sortDir : null} />}
                    </th>
                  ))}
                  {listHubDesktopGrow && (
                    <th
                      className="ui-thead-th grs-thead-th ui-table-grow-col"
                      aria-hidden
                      style={{
                        ...styles.th,
                        width: "100%",
                        minWidth: LIST_HUB_GROW_COL_MIN_PX,
                        padding: 0,
                        borderLeft: "none",
                      }}
                    />
                  )}
                  {actions && (
                    <th
                      className="ui-thead-th grs-thead-th"
                      style={{
                        ...styles.th,
                        width: ACTIONS_COL_PX,
                        minWidth: ACTIONS_COL_PX,
                        maxWidth: ACTIONS_COL_PX,
                        padding: "8px 6px",
                        textAlign: "right",
                        ...(actionsSticky ? {
                          position: "sticky",
                          right: 0,
                          zIndex: 1,
                        } : {}),
                      }}
                    >
                      Actions
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {sorted.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length + (listHubDesktopGrow ? 1 : 0) + (actions ? 1 : 0)}
                        style={{ ...styles.td, padding: 40, textAlign: "center", color: "var(--text-secondary)" }}>
                      {emptyMessage}
                    </td>
                  </tr>
                ) : sorted.map((row, idx) => (
                  <tr
                    key={rowKey(row)}
                    style={{ background: idx % 2 === 0 ? "var(--bg-card)" : "var(--bg-input)" }}
                  >
                    {columns.map((col) => {
                      const rowTdStyle =
                        typeof col.tdStyle === "function"
                          ? col.tdStyle(row, idx) ?? {}
                          : col.tdStyle ?? {};
                      return (
                        <td
                          key={col.key}
                          style={{
                            ...styles.td,
                            ...colTextCellStyle(col, listHubDesktop, rowTdStyle),
                            ...rowTdStyle,
                          }}
                        >
                          {col.render
                            ? col.render(row, idx)
                            : String((row as Record<string, unknown>)[col.key] ?? "—")}
                        </td>
                      );
                    })}
                    {listHubDesktopGrow && (
                      <td
                        className="ui-table-grow-col"
                        aria-hidden
                        style={{
                          ...styles.td,
                          width: "100%",
                          minWidth: LIST_HUB_GROW_COL_MIN_PX,
                          padding: 0,
                          borderLeft: "none",
                        }}
                      />
                    )}
                    {actions && (
                      <td style={{
                        ...styles.td,
                        textAlign: "right",
                        width: ACTIONS_COL_PX,
                        minWidth: ACTIONS_COL_PX,
                        maxWidth: ACTIONS_COL_PX,
                        padding: "6px 6px",
                        ...(actionsSticky ? {
                          position: "sticky",
                          right: 0,
                          zIndex: 1,
                        } : {}),
                        background: idx % 2 === 0 ? "var(--bg-card)" : "var(--bg-input)",
                        borderLeft: actionsSticky ? "1px solid var(--border)" : undefined,
                        overflow: "hidden",
                      }}>
                        <RowActions {...actions(row, idx)} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </div>

      {/* ── Pagination bar / row count ── */}
      {pagination ? (
        (() => {
          const { page, pageSize, total, onPageChange } = pagination;
          const totalPages = Math.max(1, Math.ceil(total / pageSize));
          const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
          const to   = Math.min(page * pageSize, total);
          return (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 10, gap: 8 }}>
              <span style={styles.muted}>{total === 0 ? "No records" : `${from}–${to} of ${total}`}</span>
              <div style={{ display: "flex", gap: 4 }}>
                <button
                  onClick={() => onPageChange(1)}
                  disabled={page <= 1}
                  style={pageBtnStyle(page <= 1)}
                  title="First page"
                >«</button>
                <button
                  onClick={() => onPageChange(page - 1)}
                  disabled={page <= 1}
                  style={pageBtnStyle(page <= 1)}
                >‹ Prev</button>
                <span style={{ padding: "4px 10px", fontSize: "0.8125rem", color: "var(--text-secondary)" }}>
                  {page} / {totalPages}
                </span>
                <button
                  onClick={() => onPageChange(page + 1)}
                  disabled={page >= totalPages}
                  style={pageBtnStyle(page >= totalPages)}
                >Next ›</button>
                <button
                  onClick={() => onPageChange(totalPages)}
                  disabled={page >= totalPages}
                  style={pageBtnStyle(page >= totalPages)}
                  title="Last page"
                >»</button>
              </div>
            </div>
          );
        })()
      ) : null}
    </div>
  );
}

/** @deprecated Use `Table` instead. */
export const GrsTable = Table;

/** Compact “N rows” chip for hand-rolled tables (Lookups, reports, etc.). */
export function RowCountBadge({
  count,
  style,
}: {
  count: number;
  style?: React.CSSProperties;
}) {
  return (
    <span
      style={{
        fontSize: "0.8125rem",
        fontWeight: 600,
        color: "var(--text-secondary)",
        background: "var(--bg-input)",
        border: "1px solid var(--border)",
        borderRadius: 6,
        padding: "2px 8px",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {count.toLocaleString("en-IN")} {count === 1 ? "row" : "rows"}
    </span>
  );
}

function pageBtnStyle(disabled: boolean): React.CSSProperties {
  return {
    padding: "4px 10px",
    fontSize: "0.8125rem",
    border: "1px solid var(--border)",
    borderRadius: 6,
    background: "var(--bg-card)",
    color: disabled ? "var(--text-secondary)" : "var(--text-primary)",
    cursor: disabled ? "default" : "pointer",
    opacity: disabled ? 0.45 : 1,
  };
}
