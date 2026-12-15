import assert from 'node:assert/strict';
import test from 'node:test';
import { packagingKpiPdf, packagingKpiXlsx } from '../../src/lib/reporting/packaging-export-formats';
import { countPackagingKpis, type PackagingKpiFacts } from '../../src/lib/reporting/packaging-kpis';
import { buildPackagingDetailExport } from '../../src/lib/reporting/packaging-detail-export';
import { packagingKpiCsv } from '../../src/lib/reporting/packaging-csv';
import { packagingExportDetail } from '../../src/lib/reporting/packaging-request';
const facts: PackagingKpiFacts = { inquiriesStarted: [], opportunitiesCreated: [], quotesCreated: null, inboundQualified: [], salesWon: [], inboundSalesWon: [] };
const current = countPackagingKpis(facts, { startUtc: null, endUtc: '2026-12-03T18:30:00Z' });
const options = { current, comparison: null, periodLabel: '=Period (A) & valid', comparisonLabel: null };
test('XLSX uses inline strings, numeric zero and an actual ZIP directory', () => {
  const buf = Buffer.from(packagingKpiXlsx(options));
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
  const xml = buf.toString();
  assert.match(xml, /inlineStr.*=Period \(A\) &amp; valid/);
  assert.match(xml, /<c r="C2"><v>0<\/v><\/c>/);
  assert.doesNotMatch(xml, /<c r="C4">/);
  assert.doesNotMatch(xml, /<f>/);
});
test('PDF has consistent stream/object offsets and unavailable separately from zero', () => {
  const pdf = Buffer.from(packagingKpiPdf(options)).toString();
  assert.match(pdf, /^%PDF-1.4/);
  assert.match(pdf, /\(0\) Tj/);
  assert.match(pdf, /\(Unavailable\) Tj/);
  assert.match(pdf, /Period \\\(A\\\) & valid/);
  const offset = Number(/startxref\n(\d+)/.exec(pdf)?.[1]);
  assert.equal(pdf.slice(offset, offset + 4), 'xref');
});

test('entitled report details flow through all three formats without filling in disabled modules', () => {
  const detail = buildPackagingDetailExport('operations', {
    commercial: null, pipeline: null,
    operations: { enabledTrade: true, enabledProduction: false, production: { opened: 99, completed: 99 }, trade: { captured: 0, markedDuplicate: 2, converted: 4 } },
  });
  assert.equal(detail.rows.length, 3);
  assert.equal(detail.rows[0].value, 0);
  const payload = { ...options, detail };
  for (const doc of [packagingKpiCsv(payload), Buffer.from(packagingKpiXlsx(payload)).toString(), Buffer.from(packagingKpiPdf(payload)).toString()]) {
    assert.match(doc, /Trade-event distinct CRM leads converted/);
    assert.doesNotMatch(doc, /Production orders created/);
  }
  assert.equal(packagingExportDetail('evidence'), null);
  assert.equal(packagingExportDetail('pipeline'), 'pipeline');
});

test('long report details are paginated without dropping their last row', () => {
  const detail = { title: 'Packaging families', rows: Array.from({ length: 25 }, (_, n) => ({ label: 'Family ' + (n + 1), value: n })) };
  const pdf = Buffer.from(packagingKpiPdf({ ...options, detail })).toString();
  assert.match(pdf, /\/Count 3/);
  assert.match(pdf, /\(Family 25\) Tj/);
});
