import type { ReactNode } from "react";
import type { Col } from "./Table";
import type { ReportHeaderCell } from "./ReportTable";
import { styles } from "./styles";

export function csvEscape(v: string): string {
  return `"${v.replace(/"/g, '""')}"`;
}

export const IconDownload = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

export const IconPrint = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <polyline points="6 9 6 2 18 2 18 9" />
    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
    <rect x="6" y="14" width="12" height="8" />
  </svg>
);

export function ReportTableExportPrintActions({
  disabled,
  onExport,
  onPrint,
}: {
  disabled?: boolean;
  onExport: () => void;
  onPrint: () => void;
}) {
  const btnStyle = {
    ...styles.btnIcon,
    opacity: disabled ? 0.45 : 1,
    cursor: disabled ? ("not-allowed" as const) : ("pointer" as const),
  };
  return (
    <div className="ui-report-table-export-print">
      <button
        type="button"
        onClick={onExport}
        style={btnStyle}
        title="Export CSV"
        aria-label="Export CSV"
        disabled={disabled}
      >
        <IconDownload />
      </button>
      <button
        type="button"
        onClick={onPrint}
        style={btnStyle}
        title="Print"
        aria-label="Print"
        disabled={disabled}
      >
        <IconPrint />
      </button>
    </div>
  );
}

/** Plain-text cell value for CSV / print (not React render output). */
export function cellCsvValue<T extends object>(col: Col<T>, row: T): string {
  if (col.csvValue) return col.csvValue(row);
  const raw = (row as Record<string, unknown>)[col.key];
  if (raw === null || raw === undefined) return "";
  return String(raw);
}

function headerLabelText(label: ReactNode): string {
  if (label == null || typeof label === "boolean") return "";
  if (typeof label === "string" || typeof label === "number") return String(label).trim();
  return "";
}

/**
 * Build one CSV/print header per data column from multi-row grouped headers.
 * Falls back to `columns[i].label` when expansion yields nothing.
 */
export function buildExportColumnLabels<T extends object>(
  headerRows: ReportHeaderCell[][] | undefined,
  columns: Col<T>[],
): string[] {
  const colCount = columns.length;
  if (!headerRows?.length) return columns.map((c) => c.label);
  const rowCount = headerRows.length;
  const grid: (string | null)[][] = Array.from({ length: rowCount }, () =>
    Array(colCount).fill(null),
  );
  const occupied: boolean[][] = Array.from({ length: rowCount }, () =>
    Array(colCount).fill(false),
  );

  for (let r = 0; r < rowCount; r++) {
    let c = 0;
    for (const cell of headerRows[r]) {
      while (c < colCount && occupied[r][c]) c++;
      if (c >= colCount) break;
      const colSpan = cell.colSpan ?? 1;
      const rowSpan = cell.rowSpan ?? 1;
      const label = headerLabelText(cell.label);
      for (let dr = 0; dr < rowSpan; dr++) {
        for (let dc = 0; dc < colSpan; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < rowCount && cc < colCount) {
            if (label) grid[rr][cc] = label;
            occupied[rr][cc] = true;
          }
        }
      }
      c += colSpan;
    }
  }

  return columns.map((col, j) => {
    const parts: string[] = [];
    for (let r = 0; r < rowCount; r++) {
      const v = grid[r][j];
      if (v && (parts.length === 0 || parts[parts.length - 1] !== v)) parts.push(v);
    }
    return parts.join(" - ") || col.label;
  });
}

export function downloadCsvFile(filename: string, headers: string[], rows: string[][]): void {
  const lines = [headers.map(csvEscape).join(","), ...rows.map((r) => r.map(csvEscape).join(","))];
  const a = document.createElement("a");
  a.href = "data:text/csv;charset=utf-8," + encodeURIComponent(lines.join("\n"));
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  a.click();
}

export function printDataTable(options: {
  title: string;
  subtitle?: string;
  columns: string[];
  rows: string[][];
  recordCount?: number;
}): void {
  const w = window.open("", "_blank");
  if (!w) return;
  const thStyle =
    "border:1px solid #ccc;padding:6px 10px;font-size:12px;background:#eef2fb;text-align:left;font-weight:600";
  const tdStyle = "border:1px solid #e5e7eb;padding:6px 10px;font-size:12px";
  const ths = options.columns.map((c) => `<th style="${thStyle}">${c.replace(/</g, "&lt;")}</th>`).join("");
  const trs = options.rows
    .map((row, i) => {
      const cells = row
        .map((v) => `<td style="${tdStyle}">${v.replace(/</g, "&lt;")}</td>`)
        .join("");
      return `<tr style="background:${i % 2 === 0 ? "#ffffff" : "#f9fafb"}">${cells}</tr>`;
    })
    .join("");
  const subtitle = options.subtitle
    ? `<p style="color:#6b7280;font-size:12px;margin:0 0 16px">${options.subtitle.replace(/</g, "&lt;")}</p>`
    : "";
  const count =
    options.recordCount != null
      ? `<p style="color:#6b7280;font-size:12px;margin-top:12px">${options.recordCount} records</p>`
      : "";
  w.document.write(
    `<html><head><title>${options.title.replace(/</g, "&lt;")}</title></head>` +
      `<body style="font-family:sans-serif;padding:20px">` +
      `<h2 style="margin:0 0 8px">${options.title.replace(/</g, "&lt;")}</h2>` +
      subtitle +
      `<table style="border-collapse:collapse;width:100%">` +
      `<thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>` +
      count +
      `</body></html>`,
  );
  w.document.close();
  w.focus();
  w.print();
}