import assert from 'node:assert/strict';
import test from 'node:test';
import { packagingKpiPdf, packagingKpiXlsx } from '../../src/lib/reporting/packaging-export-formats';
import { countPackagingKpis, type PackagingKpiFacts } from '../../src/lib/reporting/packaging-kpis';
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
