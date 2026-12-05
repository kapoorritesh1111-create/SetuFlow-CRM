/** Small, dependency-free, aggregate-only exports for the packaging report. */
import { PACKAGING_KPI_KEYS, PACKAGING_KPI_LABELS, type PackagingKpiKey, type PackagingKpiValue } from './packaging-kpis';
import type { PackagingExportDetails } from './packaging-detail-export';

export type PackagingAggregateExport = {
  current: Record<PackagingKpiKey, PackagingKpiValue>;
  comparison: Record<PackagingKpiKey, PackagingKpiValue> | null;
  periodLabel: string;
  comparisonLabel: string | null;
  detail?: PackagingExportDetails;
};

function numeric(value: PackagingKpiValue | undefined): number | null {
  return value?.status === 'available' ? value.count : null;
}

function rows(opts: PackagingAggregateExport): Array<Array<string | number | null>> {
  return [
    ['Metric', 'Reporting period', 'Count', 'Status', 'Comparison period', 'Comparison count', 'Comparison status'],
    ...PACKAGING_KPI_KEYS.map(key => [
      PACKAGING_KPI_LABELS[key], opts.periodLabel, numeric(opts.current[key]), opts.current[key].status,
      opts.comparisonLabel, numeric(opts.comparison?.[key]), opts.comparison?.[key].status ?? null,
    ]),
    ...(opts.detail?.rows.map(row => [
      opts.detail!.title + ': ' + row.label, opts.periodLabel, row.value, row.status ?? 'available', null, null, null,
    ]) ?? []),
  ];
}
function xml(s: string) {
  return s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[x] ?? x));
}
function crc32(data: Buffer) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function archives(files: Record<string, string>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [file, xmlContent] of Object.entries(files)) {
    const name = Buffer.from(file);
    const data = Buffer.from(xmlContent);
    const checksum = crc32(data);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4);
    l.writeUInt32LE(checksum, 14); l.writeUInt32LE(data.length, 18);
    l.writeUInt32LE(data.length, 22); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6);
    c.writeUInt32LE(checksum, 16); c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    local.push(l, name, data); central.push(c, name);
    offset += l.length + name.length + data.length;
  }
  const e = Buffer.alloc(22);
  const centralSize = central.reduce((count, part) => count + part.length, 0);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(local.length / 3, 8); e.writeUInt16LE(local.length / 3, 10);
  e.writeUInt32LE(centralSize, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, e]);
}

export function packagingKpiXlsx(opts: PackagingAggregateExport): Uint8Array {
  const sheet = rows(opts).map((row, rowIndex) => {
    const r = rowIndex + 1;
    const cells = row.map((cell, column) => {
      if (cell === null) return '';
      const ref = String.fromCharCode(65 + column) + r;
      return typeof cell === 'number' ? `<c r="${ref}"><v>${cell}</v></c>`
        : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(cell)}</t></is></c>`;
    }).join('');
    return `<row r="${r}">${cells}</row>`;
  }).join('');
  return archives({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Packaging KPIs" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="2" width="34" customWidth="1"/><col min="3" max="4" width="17" customWidth="1"/><col min="5" max="5" width="30" customWidth="1"/><col min="6" max="7" width="18" customWidth="1"/></cols><sheetData>${sheet}</sheetData></worksheet>`,
  });
}

function pdfText(s: string) {
  return s.normalize('NFKD').replace(/[–—]/g, '-').replace(/[^\x20-\x7e]/g, '').replace(/[\\()]/g, '\\$&');
}

export function packagingKpiPdf(opts: PackagingAggregateExport): Uint8Array {
  const text = (x: number, y: number, size: number, content: string) => `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${pdfText(content)}) Tj ET\n`;
  let stream = '0.06 0.17 0.26 rg\n';
  stream += text(45, 742, 23, 'Packaging Intelligence | KPI report');
  stream += text(45, 710, 11, 'Reporting period: ' + opts.periodLabel);
  stream += text(45, 690, 11, 'Comparison: ' + (opts.comparisonLabel ?? 'Not selected'));
  stream += text(45, 653, 12, 'Metric');
  stream += text(349, 653, 12, 'Selected');
  stream += text(450, 653, 12, 'Comparison');
  let y = 623;
  for (const key of PACKAGING_KPI_KEYS) {
    stream += text(45, y, 11, PACKAGING_KPI_LABELS[key]);
    stream += text(349, y, 11, String(numeric(opts.current[key]) ?? 'Unavailable'));
    stream += text(450, y, 11, opts.comparison ? String(numeric(opts.comparison[key]) ?? 'Unavailable') : 'Not selected');
    y -= 32;
  }
  stream += text(45, 391, 10, 'Unavailable means the source could not be verified, not zero.');
  stream += text(45, 373, 10, 'Counts use individual event dates and may represent different groups of records.');
  const streams = [stream];
  if (opts.detail) {
    const perPage = 23;
    for (let offset = 0; offset < opts.detail.rows.length; offset += perPage) {
      let details = '0.06 0.17 0.26 rg\n';
      details += text(45, 752, 20, opts.detail.title);
      details += text(45, 723, 11, 'Reporting period: ' + opts.periodLabel);
      details += text(45, 700, 10, 'Current detail only. Snapshot measures are identified in their labels.');
      details += text(45, 671, 11, 'Metric') + text(375, 671, 11, 'Value') + text(480, 671, 11, 'Status');
      opts.detail.rows.slice(offset, offset + perPage).forEach((row, index) => {
        const y = 647 - index * 24;
        const label = row.label.length <= 64 ? row.label : row.label.slice(0, 61) + '...';
        details += text(45, y, 9, label) + text(375, y, 9, String(row.value ?? '–')) +
          text(480, y, 9, (row.status ?? 'available').replaceAll('_', ' '));
      });
      streams.push(details);
    }
  }
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${streams.map((_, n) => (4 + 2 * n) + ' 0 R').join(' ')}] /Count ${streams.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...streams.flatMap((page, n) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${5 + n * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${Buffer.byteLength(page)} >>\nstream\n${page}endstream`,
    ]),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((obj, i) => {
    const offset = Buffer.byteLength(pdf); pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`; return offset;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}
