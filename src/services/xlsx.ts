/**
 * Minimal XLSX (Excel) writer for report exports.
 *
 * Produces a valid .xlsx workbook (ZIP package of OOXML parts) without a
 * heavyweight spreadsheet dependency. Supports a single worksheet per call
 * with a bold, bordered header row — enough for the data-table report
 * exports in the Reports Hub.
 *
 * ZIP compression uses fflate (already in the dependency tree via jspdf).
 */

import { strToU8, zipSync } from "fflate";

export type XlsxCellValue = string | number | boolean | null | undefined;

export type XlsxSheetData = {
  /** Worksheet tab name (max 31 chars, invalid chars stripped). */
  name: string;
  /** Column header labels, one per column. */
  columns: string[];
  /** Data rows; each row is an array aligned to `columns`. */
  rows: XlsxCellValue[][];
};

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD9E1F2"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFB0B7C3"/></left>
      <right style="thin"><color rgb="FFB0B7C3"/></right>
      <top style="thin"><color rgb="FFB0B7C3"/></top>
      <bottom style="thin"><color rgb="FFB0B7C3"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetName(name: string): string {
  const cleaned = name.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31);
  return cleaned || "Report";
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function cellXml(ref: string, value: XlsxCellValue, styleIndex: number): string {
  if (value === null || value === undefined) return "";
  const s = styleIndex > 0 ? ` s="${styleIndex}"` : "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return `<c r="${ref}"${s}><v>${value}</v></c>`;
  }
  if (typeof value === "boolean") {
    return `<c r="${ref}"${s} t="b"><v>${value ? 1 : 0}</v></c>`;
  }
  const text = typeof value === "string" ? value : String(value);
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function sheetXml(sheet: XlsxSheetData): string {
  const colCount = Math.max(sheet.columns.length, 1);
  const lastRow = sheet.rows.length + 1;
  const lastCol = columnLetter(colCount - 1);

  // Approximate column widths from header + a sample of data rows.
  const widths: number[] = [];
  for (let c = 0; c < colCount; c++) {
    let max = String(sheet.columns[c] ?? "").length;
    for (const row of sheet.rows.slice(0, 100)) {
      const v = row[c];
      if (v === null || v === undefined) continue;
      const len = (typeof v === "object" ? JSON.stringify(v) : String(v)).length;
      if (len > max) max = len;
    }
    widths.push(Math.min(60, Math.max(10, max + 2)));
  }
  const colsXml = `<cols>${widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join("")}</cols>`;

  const headerRow = `<row r="1">${sheet.columns
    .map((col, c) => cellXml(`${columnLetter(c)}1`, col, 1))
    .join("")}</row>`;

  const dataRows = sheet.rows
    .map((row, r) => {
      const cells = sheet.columns
        .map((_, c) => cellXml(`${columnLetter(c)}${r + 2}`, row[c], 2))
        .join("");
      return `<row r="${r + 2}">${cells}</row>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:${lastCol}${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  ${colsXml}
  <sheetData>${headerRow}${dataRows}</sheetData>
</worksheet>`;
}

function workbookXml(sheetName: string): string {
  const name = escapeXml(sheetName);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
}

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

/** Build an .xlsx workbook (as bytes) containing a single worksheet. */
export function buildXlsx(sheets: XlsxSheetData[]): Uint8Array {
  const primary = sheets[0] ?? { name: "Report", columns: [], rows: [] };
  const sheetName = sanitizeSheetName(primary.name);
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(CONTENT_TYPES),
    "_rels/.rels": strToU8(ROOT_RELS),
    "xl/workbook.xml": strToU8(workbookXml(sheetName)),
    "xl/_rels/workbook.xml.rels": strToU8(WORKBOOK_RELS),
    "xl/styles.xml": strToU8(STYLES),
    "xl/worksheets/sheet1.xml": strToU8(sheetXml(primary)),
  };
  return zipSync(files, { level: 6 });
}

/** Trigger a browser download of an .xlsx workbook built from tabular data. */
export function downloadXlsx(filename: string, sheets: XlsxSheetData[]): void {
  const data = buildXlsx(sheets);
  const bytes = new Uint8Array(data);
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
