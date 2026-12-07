import type { PdfImage } from '@/lib/pdf/organization-logo';
import { getPricingBasisLabel, normalizePricingBasis, type QuotePricingBasis } from '@/lib/pricing-basis-contract';

const INK = '#0f172a';
const MUTED = '#475569';
const NAVY = '#0b2e4a';
const BLUE = '#1d4ed8';
const LINE = '#cbd5e1';
const PANEL = '#f8fafc';

export type OrderPdfLine = {
  productName: string;
  variantName?: string | null;
  sku?: string | null;
  quantity: number;
  unitPrice?: number | null;
  currency?: string | null;
  notes?: string | null;
};

export type OrderPdfOrganization = {
  name?: string | null;
  legal_name?: string | null;
  registered_address?: string | null;
  city?: string | null;
  postal_code?: string | null;
  headquarters_country?: string | null;
  website?: string | null;
  contact_email?: string | null;
  tax_id?: string | null;
  quote_terms_conditions?: string | null;
  order_terms_conditions?: string | null;
};

export type OrderPdfData = {
  documentType: 'order-confirmation' | 'invoice';
  documentNo: string;
  companyName: string;
  contactName?: string | null;
  country?: string | null;
  quoteId: string;
  contractId: string;
  quoteCurrency?: string | null;
  pricingBasis?: QuotePricingBasis | null;
  deliveryBasisLabel?: string | null;
  signedAt?: string | null;
  createdAt?: string | null;
  dueLabel?: string;
  paymentStatus?: string;
  organization?: OrderPdfOrganization | null;
  logoImage?: PdfImage | null;
  lines: OrderPdfLine[];
};

type TextOp = { x: number; y: number; t: string; size?: number; bold?: boolean; color?: string; right?: boolean };

function n(v: unknown, fallback = 0) { const value = Number(v ?? fallback); return Number.isFinite(value) ? value : fallback; }
function s(v: unknown, fallback = '-') { const text = String(v ?? '').trim(); return text || fallback; }
function short(v: unknown, max = 34, fallback = '-') { const text = s(v, fallback); return text.length > max ? `${text.slice(0, max - 3)}...` : text; }
function esc(v: string) {
  const slash = String.fromCharCode(92);
  return String(v).replace(/[\r\n]+/g, ' ').split('').map((ch) => ch === slash ? slash + slash : ch === '(' ? slash + '(' : ch === ')' ? slash + ')' : ch).join('');
}
function rgb(hex: string) { const value = Number.parseInt(hex.replace('#', ''), 16); return `${(((value >> 16) & 255) / 255).toFixed(3)} ${(((value >> 8) & 255) / 255).toFixed(3)} ${((value & 255) / 255).toFixed(3)}`; }
function money(amount: unknown, currency = 'USD') { return `${currency} ${n(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
function dateLabel(value: unknown) { const raw = s(value, ''); if (!raw) return '-'; const date = new Date(raw.includes('T') ? raw : `${raw}T00:00:00`); return Number.isNaN(date.getTime()) ? '-' : date.toLocaleDateString('en-GB'); }
function addDaysLabel(value: unknown, days: number) { const raw = s(value, ''); const base = raw ? new Date(raw.includes('T') ? raw : `${raw}T00:00:00`) : new Date(); if (Number.isNaN(base.getTime())) return '-'; base.setDate(base.getDate() + days); return dateLabel(base.toISOString()); }
function paymentDaysFromTerms(terms: string) { const match = terms.match(/\bnet\s*(\d{1,3})\b/i); const days = Number(match?.[1] ?? 30); return Number.isFinite(days) && days > 0 ? days : 30; }
function compactAddress(org?: OrderPdfOrganization | null) { return [org?.registered_address, org?.city, org?.postal_code, org?.headquarters_country].map((part) => String(part ?? '').trim()).filter(Boolean).join(', '); }
function splitTerms(text: string, maxLines = 3) { const source = s(text, 'Commercial terms follow the accepted quote, signed contract, and agreed Incoterms.'); const sentences = source.split(/(?<=[.!?])\s+/).filter(Boolean); return (sentences.length ? sentences : [source]).slice(0, maxLines).map((line) => short(line, 110)); }
function lineTotal(line: OrderPdfLine) { return n(line.quantity, 0) * n(line.unitPrice, 0); }

export function getOrderDocumentQuantity(line: Record<string, unknown>, documentType: string): number {
  const ordered = line.ordered_quantity ?? line.quoted_quantity;
  if (documentType === 'packing_sheet' || documentType === 'packing_list') {
    return n(line.packed_quantity ?? ordered);
  }
  if (documentType === 'delivery_note' || documentType === 'dispatch_invoice') {
    return n(line.dispatched_quantity ?? line.loaded_quantity ?? line.packed_quantity ?? ordered);
  }
  return n(ordered);
}

/**
 * Read an explicit persisted basis without assigning a commercial default.
 * The canonical normalizer always returns its fallback for an unrecognized value.
 * Using different fallbacks distinguishes a recognized value from that path.
 */
export function readOrderPricingBasis(value: unknown): QuotePricingBasis | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = normalizePricingBasis(value, 'ex_factory');
  return parsed === normalizePricingBasis(value, 'fob') ? parsed : null;
}

export function buildOrderDocumentPdf(data: OrderPdfData): Buffer {
  const currency = String(data.quoteCurrency ?? data.lines[0]?.currency ?? 'USD').toUpperCase();
  const title = data.documentType === 'invoice' ? 'INVOICE' : 'ORDER CONFIRMATION';
  const org = data.organization;
  const orgName = org?.legal_name ?? org?.name ?? 'Seller';
  const termsText = org?.order_terms_conditions ?? org?.quote_terms_conditions ?? 'Commercial terms follow the accepted quote, signed contract, and agreed Incoterms.';
  const paymentDays = paymentDaysFromTerms(termsText);
  const issueSource = data.createdAt ?? new Date().toISOString();
  const dueDate = addDaysLabel(issueSource, paymentDays);
  const basis = readOrderPricingBasis(data.pricingBasis);
  const pricingBasis = basis ? getPricingBasisLabel(basis) : 'As agreed';
  const deliveryBasis = short(data.deliveryBasisLabel, 24, pricingBasis);
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  let logoObj = 0;
  let smaskObj = 0;
  if (data.logoImage?.smask) smaskObj = add(`<< /Type /XObject /Subtype /Image /Width ${data.logoImage.width} /Height ${data.logoImage.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.logoImage.smask.length} >>\nstream\n${data.logoImage.smask.toString('binary')}\nendstream`);
  if (data.logoImage) logoObj = add(`<< /Type /XObject /Subtype /Image /Width ${data.logoImage.width} /Height ${data.logoImage.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${data.logoImage.filter} ${smaskObj ? `/SMask ${smaskObj} 0 R ` : ''}/Length ${data.logoImage.data.length} >>\nstream\n${data.logoImage.data.toString('binary')}\nendstream`);
  const ops: string[] = [];
  const texts: TextOp[] = [];
  const box = (x: number, y: number, w: number, h: number, fill?: string, stroke?: string) => { if (fill) ops.push(`${rgb(fill)} rg ${x} ${y} ${w} ${h} re f`); if (stroke) ops.push(`${rgb(stroke)} RG ${x} ${y} ${w} ${h} re S`); };
  const line = (x1: number, y1: number, x2: number, y2: number, color = LINE, width = 0.7) => ops.push(`${rgb(color)} RG ${width} w ${x1} ${y1} m ${x2} ${y2} l S`);
  const txt = (x: number, y: number, t: string, size = 7, bold = false, color = INK, right = false) => texts.push({ x, y, t, size, bold, color, right });

  const subtotal = data.lines.reduce((sum, row) => sum + lineTotal(row), 0);
  const issueDate = dateLabel(issueSource);
  const signedDate = dateLabel(data.signedAt);

  box(0, 0, 612, 792, '#ffffff');
  box(24, 724, 564, 44, '#ffffff', LINE);
  box(24, 724, 58, 44, '#ffffff', LINE);
  if (logoObj && data.logoImage) {
    const scale = Math.min(50 / data.logoImage.width, 36 / data.logoImage.height);
    const w = data.logoImage.width * scale;
    const h = data.logoImage.height * scale;
    ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${(53 - w / 2).toFixed(2)} ${(746 - h / 2).toFixed(2)} cm /Logo Do Q`);
  } else {
    box(24, 724, 58, 44, NAVY);
    txt(42, 747, 'DOC', 7, true, '#ffffff');
  }
  txt(98, 752, title, 16.5, true, NAVY);
  txt(98, 736, data.documentNo, 7.5, true, BLUE);
  box(458, 732, 120, 28, PANEL, LINE);
  txt(470, 750, `Issued ${issueDate}`, 6, true, NAVY);
  txt(470, 739, data.documentType === 'invoice' ? `Due ${dueDate}` : `Terms: Net ${paymentDays}`, 5.8, false, MUTED);

  box(24, 626, 270, 80, PANEL, LINE);
  txt(36, 690, 'BUYER / CUSTOMER', 6.5, true, BLUE);
  txt(36, 674, short(data.companyName, 42), 10, true, INK);
  txt(36, 660, short(data.contactName, 44, ''), 6.5, false, MUTED);
  txt(36, 648, short(data.country, 44, ''), 6.5, false, MUTED);
  txt(36, 634, `Quote: ${short(data.quoteId, 30)}`, 6.2, false, MUTED);

  box(318, 626, 270, 80, PANEL, LINE);
  txt(330, 690, 'SELLER / EXPORTER', 6.5, true, BLUE);
  txt(330, 674, short(orgName, 38), 9, true, INK);
  txt(330, 661, short(compactAddress(org), 48, ''), 5.8, false, MUTED);
  txt(330, 649, short(org?.contact_email ?? org?.website, 48, ''), 5.8, false, MUTED);
  txt(330, 637, `Tax ID: ${short(org?.tax_id, 34, 'Available on request')}`, 5.8, false, MUTED);
  txt(330, 628, `Payment: Net ${paymentDays}`, 5.8, false, MUTED);

  box(24, 596, 564, 18, data.documentType === 'invoice' ? '#f5f3ff' : '#eef6ff', data.documentType === 'invoice' ? '#ddd6fe' : '#bfdbfe');
  txt(36, 602, data.documentType === 'invoice'
    ? `Invoice based on the accepted quote and order. Basis: ${pricingBasis}. Payment: Net ${paymentDays}.`
    : `Order confirmation based on the accepted quote. Basis: ${pricingBasis}. Payment terms: Net ${paymentDays}.`, 5.7, false, data.documentType === 'invoice' ? '#5b21b6' : '#1e3a8a');

  let y = 560;
  const tableX = 24;
  const tableW = 564;
  const cols: Array<[string, number, 'left' | 'right']> = [['#', 24, 'left'], ['Item', 190, 'left'], ['SKU / Variant', 95, 'left'], ['Qty', 40, 'right'], ['Unit', 90, 'right'], ['Total', 109, 'right']];
  box(tableX, y - 16, tableW, 20, '#e2e8f0', LINE);
  let x = tableX + 8;
  cols.forEach(([label, width, align]) => { txt(align === 'right' ? x + width - 8 : x, y - 9, label, 5.3, true, NAVY, align === 'right'); x += width; });
  y -= 22;

  const rows = data.lines.length ? data.lines : [{ productName: 'Order line pending', quantity: 1, unitPrice: 0, currency }];
  rows.slice(0, 12).forEach((row, index) => {
    box(tableX, y - 14, tableW, 20, index % 2 ? '#ffffff' : '#f8fafc', LINE);
    x = tableX + 8;
    const cells: Array<[string, number, 'left' | 'right']> = [[String(index + 1), 24, 'left'], [short(row.productName, 30), 190, 'left'], [short(row.sku ?? row.variantName, 18, '-'), 95, 'left'], [String(n(row.quantity, 0)), 40, 'right'], [money(row.unitPrice ?? 0, currency), 90, 'right'], [money(lineTotal(row), currency), 109, 'right']];
    cells.forEach(([value, width, align]) => { txt(align === 'right' ? x + width - 8 : x, y - 6, value, 5.5, index === 0 && align === 'left', INK, align === 'right'); x += width; });
    y -= 20;
  });

  line(tableX, y + 3, tableX + tableW, y + 3, NAVY, 1.1);
  txt(404, y - 10, data.documentType === 'invoice' ? 'Amount Due' : 'Order Value', 8.5, true, NAVY);
  txt(572, y - 10, money(subtotal, currency), 9, true, NAVY, true);

  y -= 42;
  box(24, y - 62, 270, 62, PANEL, LINE);
  txt(36, y - 13, 'COMMERCIAL DETAILS', 7, true, NAVY);
  txt(36, y - 28, `Quote reference: ${short(data.quoteId, 42)}`, 5.7, false, MUTED);
  txt(36, y - 40, `Pricing basis: ${pricingBasis}`, 5.7, false, MUTED);
  txt(36, y - 52, `Commercial lock: ${signedDate === '-' ? 'Pending signature' : `Signed ${signedDate}`}`, 5.7, false, MUTED);

  box(318, y - 62, 270, 62, PANEL, LINE);
  txt(330, y - 13, data.documentType === 'invoice' ? 'PAYMENT SUMMARY' : 'ORDER SUMMARY', 7, true, NAVY);
  txt(330, y - 28, `Subtotal: ${money(subtotal, currency)}`, 5.8, false, MUTED);
  txt(330, y - 40, data.documentType === 'invoice' ? `Payment due: ${dueDate} (Net ${paymentDays})` : `Payment terms: Net ${paymentDays}`, 5.8, false, MUTED);
  txt(330, y - 52, data.documentType === 'invoice' ? 'Taxes/duties: per agreed Incoterm unless included.' : `Delivery basis: ${deliveryBasis}`, 5.8, false, MUTED);

  y -= 82;
  box(24, y - 56, 564, 56, '#ffffff', LINE);
  txt(36, y - 13, 'TERMS & CONDITIONS', 6.5, true, NAVY);
  splitTerms(termsText, 3).forEach((termsLine, index) => txt(36, y - 27 - index * 10, termsLine, 5.4, false, MUTED));

  y -= 70;
  box(24, y - 42, 564, 42, '#ffffff', LINE);
  txt(36, y - 13, 'AUTHORIZED REVIEW', 6.5, true, NAVY);
  txt(36, y - 29, 'Seller authorization: __________________________', 5.7, false, MUTED);
  txt(300, y - 13, 'CUSTOMER ACKNOWLEDGEMENT', 6.5, true, NAVY);
  txt(300, y - 29, 'Signature: _______________________________', 5.7, false, MUTED);

  ops.push('BT');
  for (const item of texts) {
    const size = item.size ?? 7;
    const xPos = item.right ? Math.max(18, item.x - item.t.length * size * 0.45) : item.x;
    ops.push(`/${item.bold ? 'F2' : 'F1'} ${size} Tf\n${rgb(item.color ?? INK)} rg\n1 0 0 1 ${xPos} ${item.y} Tm (${esc(item.t)}) Tj`);
  }
  ops.push('ET');
  const content = ops.join('\n');
  const contentId = add(`<< /Length ${Buffer.byteLength(content, 'binary')} >>\nstream\n${content}\nendstream`);
  const xobjects = logoObj ? `/XObject << /Logo ${logoObj} 0 R >>` : '';
  const pageId = add(`<< /Type /Page /Parent 0 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R /F2 ${fontBold} 0 R >> ${xobjects} >> /Contents ${contentId} 0 R >>`);
  const pagesId = add(`<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`);
  objects[pageId - 1] = objects[pageId - 1].replace('/Parent 0 0 R', `/Parent ${pagesId} 0 R`);
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  let output = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => { offsets.push(Buffer.byteLength(output, 'binary')); output += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(output, 'binary');
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index += 1) output += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(output, 'binary');
}
