import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { styles } from "./styles";
import type { Col } from "./Table";
import {
  ReportTableExportPrintActions,
  buildExportColumnLabels,
  cellCsvValue,
  downloadCsvFile,
  printDataTable,
} from "./tableCsvPrint";

export type { Col as ReportCol } from "./Table";

/** One cell in a multi-row report header (grouped columns). */
export interface ReportHeaderCell {
  label: React.ReactNode;
  colSpan?: number;
  rowSpan?: number;
  /** Leaf header: toggles sort for the column with this key. */
  sortKey?: string;
  align?: "left" | "center" | "right";
  className?: string;
}

export interface ReportTableProps<T extends object> {
  columns: Col<T>[];
  /** When omitted, a single header row is built from `columns`. */
  headerRows?: ReportHeaderCell[][];
  data: T[];
  rowKey: (row: T) => string | number;
  emptyMessage?: string;
  /** Client-side page size; pagination hidden when row count is at or below this value. */
  pageSize?: number;
  /** Rendered inside `<tfoot>` when set (e.g. totals row). Uses full sorted dataset, not the current page slice. */
  footer?: React.ReactNode;
  tableLayout?: "auto" | "fixed";
  className?: string;
  /** CSV download basename (`.csv` added). Omit to hide export. */
  exportFilename?: string;
  /** Print window title. Omit to hide print. */
  printTitle?: string;
  /** Optional print subtitle (e.g. active filters). */
  exportSubtitle?: string;
  /** Override CSV/print headers; default derives from `headerRows` + column labels. */
  exportColumnLabels?: string[];
  /** Optional totals row after data rows (same width as `columns`). */
  exportFooterRow?: string[];
  /** Disable export/print when table has no exportable rows. */
  exportDisabled?: boolean;
  /**
   * Rows for CSV export; default is the full client-sorted `data` (not the current page slice).
   * Use when the table display `data` is intentionally truncated.
   */
  exportRows?: T[];
  /** Rows for print; defaults to `exportRows` or full sorted `data`. */
  printRows?: T[];
  /** Fetch all matching rows on export/print (e.g. server-paginated report data). */
  getExportRows?: () => Promise<T[]>;
}

const SortIcon = ({ dir, active }: { dir: "asc" | "desc" | null; active: boolean }) => (
  <span className="ui-report-table-sort-icon" style={{ opacity: active ? 1 : 0.35 }} aria-hidden>
    {dir === "desc" ? "▼" : "▲"}
  </span>
);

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

function defaultHeaderRows<T>(columns: Col<T>[]): ReportHeaderCell[][] {
  return [
    columns.map((col) => ({
      label: col.label,
      sortKey: col.sortable ? col.key : undefined,
      align: "left" as const,
    })),
  ];
}

export function ReportTable<T extends object>({
  columns,
  headerRows,
  data,
  rowKey,
  emptyMessage = "No records found.",
  pageSize,
  footer,
  tableLayout = "auto",
  className,
  exportFilename,
  printTitle,
  exportSubtitle,
  exportColumnLabels,
  exportFooterRow,
  exportDisabled,
  exportRows,
  printRows,
  getExportRows,
}: ReportTableProps<T>) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [exportBusy, setExportBusy] = useState(false);
  const scrollWrapRef = useRef<HTMLDivElement>(null);
  /** Phone/tablet: full-width shell; desktop hugs table width for export icon alignment. */
  const [fullWidthShell, setFullWidthShell] = useState(false);
  /** Shell + card width tracks the table grid (not empty card chrome). */
  const [shellWidth, setShellWidth] = useState<number | undefined>();

  const resolvedHeaderRows = headerRows ?? defaultHeaderRows(columns);

  const sorted = useMemo(() => {
    if (!sortKey) return data;
    const col = columns.find((c) => c.key === sortKey);
    return [...data].sort((a, b) => {
      const av = col?.sortValue ? col.sortValue(a) : (a as Record<string, unknown>)[sortKey];
      const bv = col?.sortValue ? col.sortValue(b) : (b as Record<string, unknown>)[sortKey];
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av ?? "").localeCompare(String(bv ?? ""));
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [data, sortKey, sortDir, columns]);

  useLayoutEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const sync = () => setFullWidthShell(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useLayoutEffect(() => {
    if (fullWidthShell) {
      setShellWidth(undefined);
      return;
    }
    const measureShell = () => {
      const el = scrollWrapRef.current;
      const table = el?.querySelector("table");
      const tw = table?.getBoundingClientRect().width ?? 0;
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
  }, [columns, data, sorted.length, fullWidthShell, resolvedHeaderRows]);

  useEffect(() => {
    setPage(1);
  }, [data, sortKey, sortDir, pageSize]);

  const showPagination =
    pageSize != null && pageSize > 0 && sorted.length > pageSize;
  const totalPages = showPagination ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1;
  const safePage = showPagination ? Math.min(page, totalPages) : 1;

  const visibleRows = useMemo(() => {
    if (!showPagination) return sorted;
    const start = (safePage - 1) * pageSize!;
    return sorted.slice(start, start + pageSize!);
  }, [sorted, showPagination, safePage, pageSize]);

  function toggleSort(key: string) {
    const col = columns.find((c) => c.key === key);
    if (col && col.sortable === false) return;
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const shellClass = ["ui-report-table-shell", className].filter(Boolean).join(" ");

  const showExportPrint = !!exportFilename || printTitle !== undefined;
  const exportHeaders = useMemo(
    () =>
      exportColumnLabels ??
      buildExportColumnLabels(resolvedHeaderRows, columns),
    [exportColumnLabels, resolvedHeaderRows, columns],
  );

  function exportSourceRows(override?: T[]): T[] {
    if (override) return override;
    if (exportRows) return exportRows;
    return sorted;
  }

  function rowsForExport(source: T[]): string[][] {
    const dataRows = source.map((row) => columns.map((col) => cellCsvValue(col, row)));
    if (exportFooterRow?.length) return [...dataRows, exportFooterRow];
    return dataRows;
  }

  async function resolveExportRows(forPrint: boolean): Promise<T[] | null> {
    if (exportDisabled) return null;
    if (getExportRows) {
      setExportBusy(true);
      try {
        return await getExportRows();
      } catch {
        window.alert("Export failed. Please try again.");
        return null;
      } finally {
        setExportBusy(false);
      }
    }
    const source = forPrint
      ? printRows ?? exportRows ?? sorted
      : exportSourceRows();
    if (source.length === 0) return null;
    return source;
  }

  async function exportCsv() {
    if (exportBusy) return;
    const source = await resolveExportRows(false);
    if (!source?.length) return;
    downloadCsvFile(exportFilename ?? "export", exportHeaders, rowsForExport(source));
  }

  async function doPrint() {
    if (exportBusy) return;
    const source = await resolveExportRows(true);
    if (!source?.length) return;
    printDataTable({
      title: printTitle ?? exportFilename ?? "Report",
      subtitle: exportSubtitle,
      columns: exportHeaders,
      rows: rowsForExport(source),
      recordCount: source.length,
    });
  }

  const canExport =
    !!getExportRows ||
    exportSourceRows().length > 0 ||
    (printRows != null && printRows.length > 0);
  const actionsDisabled = !!exportDisabled || exportBusy || !canExport;

  const shellStyle: React.CSSProperties = {
    width: fullWidthShell ? "100%" : (shellWidth ?? "max-content"),
    maxWidth: "100%",
  };

  return (
    <div className={shellClass} style={shellStyle}>
      <div className="ui-report-table-card" style={shellStyle}>
        <div ref={scrollWrapRef} className="grs-scroll-x ui-report-table-scroll">
          <div className="ui-report-table-scroll-inner">
            {showExportPrint ? (
              <div className="ui-report-table-toolbar">
                <ReportTableExportPrintActions
                  disabled={actionsDisabled}
                  onExport={exportCsv}
                  onPrint={doPrint}
                />
              </div>
            ) : null}
            <table
              className="ui-report-table"
              style={{
                width: "100%",
                borderCollapse: "collapse",
                tableLayout,
              }}
            >
            <colgroup>
              {columns.map((col) => {
                const colStyle: React.CSSProperties = {};
                if (col.width != null) colStyle.width = col.width;
                if (col.minWidth != null) colStyle.minWidth = col.minWidth;
                if (col.maxWidth != null) colStyle.maxWidth = col.maxWidth;
                return <col key={col.key} style={Object.keys(colStyle).length ? colStyle : undefined} />;
              })}
            </colgroup>
            <thead>
              {resolvedHeaderRows.map((row, rowIdx) => (
                <tr key={rowIdx}>
                  {row.map((cell, cellIdx) => {
                    const sortable = !!cell.sortKey;
                    const activeSort = sortable && sortKey === cell.sortKey;
                    return (
                      <th
                        key={`${rowIdx}-${cellIdx}`}
                        colSpan={cell.colSpan}
                        rowSpan={cell.rowSpan}
                        className={["ui-report-table-th", cell.className].filter(Boolean).join(" ")}
                        style={{
                          textAlign: cell.align ?? "center",
                          cursor: sortable ? "pointer" : "default",
                          userSelect: sortable ? "none" : undefined,
                        }}
                        onClick={sortable && cell.sortKey ? () => toggleSort(cell.sortKey!) : undefined}
                      >
                        {cell.label}
                        {sortable && (
                          <SortIcon dir={activeSort ? sortDir : null} active={activeSort} />
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="ui-report-table-empty">
                    {emptyMessage}
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, idx) => (
                  <tr key={rowKey(row)} className={idx % 2 === 0 ? "ui-report-table-row--even" : "ui-report-table-row--odd"}>
                    {columns.map((col) => {
                      const rowTdStyle =
                        typeof col.tdStyle === "function"
                          ? col.tdStyle(row, idx) ?? {}
                          : col.tdStyle ?? {};
                      return (
                        <td
                          key={col.key}
                          className={["ui-report-table-td", col.tdClassName].filter(Boolean).join(" ")}
                          style={{
                            ...styles.td,
                            padding: undefined,
                            fontSize: undefined,
                            borderBottom: undefined,
                            ...rowTdStyle,
                          }}
                        >
                          {col.render
                            ? col.render(row, idx)
                            : String((row as Record<string, unknown>)[col.key] ?? "—")}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
            {footer && sorted.length > 0 ? <tfoot>{footer}</tfoot> : null}
            </table>
          </div>
        </div>
      </div>
      {showPagination ? (
        <div className="ui-report-table-pagination">
          <span style={styles.muted}>
            {(safePage - 1) * pageSize! + 1}–{Math.min(safePage * pageSize!, sorted.length)} of{" "}
            {sorted.length}
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              onClick={() => setPage(1)}
              disabled={safePage <= 1}
              style={pageBtnStyle(safePage <= 1)}
              title="First page"
            >
              «
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              style={pageBtnStyle(safePage <= 1)}
            >
              ‹ Prev
            </button>
            <span
              style={{
                padding: "4px 10px",
                fontSize: "0.8125rem",
                color: "var(--text-secondary)",
              }}
            >
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
              style={pageBtnStyle(safePage >= totalPages)}
            >
              Next ›
            </button>
            <button
              type="button"
              onClick={() => setPage(totalPages)}
              disabled={safePage >= totalPages}
              style={pageBtnStyle(safePage >= totalPages)}
              title="Last page"
            >
              »
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}