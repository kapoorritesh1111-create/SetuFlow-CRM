import type { PdfImage } from '../pdf/organization-logo';
import { bundledStarkQuoteLogo } from './stark-brand-assets';
import { bundledStarkPackagingHero } from './stark-premium-hero';
import { isFullIndianHsn } from './stark-item-identity';
import {
  STARK_PACKMATE_POLICY,
  STARK_PACKMATE_POLICY_ACKNOWLEDGEMENT,
  STARK_PACKMATE_POLICY_INTRO,
  STARK_PACKMATE_POLICY_TITLE,
} from './stark-packmate-policy';

export type StarkReferencePdfData = {
  quoteNo: string;
  quoteDate: string;
  createdAt: string;
  validUntil?: string;
  seller: string[];
  creator: string[];
  billedTo: string[];
  shippedTo: string[];
  shippingDetails: string[];
  customerPickup?: boolean;
  rows: {
    product: string;
    size?: string;
    details: string[];
    itemCode?: string;
    hsn?: string;
    quantity: string;
    rate: string;
    total: string;
  }[];
  alternatives?: string[];
  bankDetails?: string[];
  totals: { label: string; value: string; emphasis?: boolean }[];
  amountInWords?: string;
  commercialNote?: string;
  footer?: string;
  internalDraft?: boolean;
  proofEstimate?: boolean;
  logoImage?: PdfImage | null;
  creatorImage?: PdfImage | null;
  creatorAvatarIsIllustration?: boolean;
  paymentQrImage?: PdfImage | null;
  onlineQuoteQrImage?: PdfImage | null;
  reviewUrl?: string;
};

// A4; coordinates use points from the top left. Jobs run between the same
// left edge and right-side rule as the reference, even across continuations.
const W = 595.28;
const H = 841.89;
const L = 42;
const R = 562;
const BODY = R - L;
const BOTTOM = 785;
const INK = '#16253d';
const BODY_TEXT = '#394657';
const MUTED = '#606673';
const RULE = '#ced8e6';
const TAB = '#f1f4f8';
const BLUE = '#1b416d';
const NAVY = '#142b4e';
const ACCENT = '#abc0da';
const BRAND_GOLD = '#93652b';
const BRAND_GOLD_RULE = '#cfb27a';
const BRAND_MOTTO = 'Printed Packaging for Modern Brands';
const RED = '#ec1417'; // Keep the internal-only warning conspicuous.
const QUOTE_CARD = '#f4f7fb';
const PARTY_CARD = '#fafbfd';
const POLICY_FOOTER = 'Stark Packmate | Client Order, Delivery & Rejection Policy follows.';
const WHITE = '#ffffff';
const COLUMN = [42, 85, 276, 367, 422, 459, 516, 562];
const HEADERS = ['Sr No.', 'Product', 'Item Code', 'HSN/SAC', 'Qty', 'Rate', 'Total'];

// Adobe Helvetica and Helvetica-Bold advance widths in WinAnsi byte order,
// indexed from ASCII space. Use the same widths for wrapping and alignment.
const REGULAR_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 350,
  556, 350, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 350, 611, 350,
  350, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 350, 500, 667,
  278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
];
const BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 350,
  556, 350, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 350, 611, 350,
  350, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 350, 500, 667,
  278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
  611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
];
const CP1252 = new Map(Array.from('€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ').map((ch, i) => [ch, 128 + i]));

type ImageName = 'Logo' | 'Creator' | 'OnlineQuoteQR' | 'PaymentQR' | 'Packaging';
type Alignment = 'left' | 'center' | 'right';
type Style = { size: number; bold?: boolean; color?: string };
type StyledLine = Style & { text: string };
type Link = { x: number; y: number; w: number; h: number; url: string };
const S = (size: number, bold = false, color = INK): Style => ({ size, bold, color });
const n = (value: number) => Number(value.toFixed(3)).toString();

function encoded(ch: string) {
  const c = ch.codePointAt(0) ?? 32;
  if ((c >= 32 && c <= 126) || (c >= 160 && c <= 255)) return { byte: c, fallback: false };
  const mapped = CP1252.get(ch);
  if (mapped != null && (c < 128 || c > 159)) return { byte: mapped, fallback: false };
  const base = ch.normalize('NFKD').codePointAt(0) ?? 0;
  return { byte: base >= 32 && base <= 126 ? base : 63, fallback: true };
}

function literalBytes(bytes: number[]) {
  return `(${bytes.map((byte) => byte < 32 || byte > 126 || byte === 40 || byte === 41 || byte === 92
    ? '\\' + byte.toString(8).padStart(3, '0')
    : String.fromCharCode(byte)).join('')})`;
}

function literal(value: string) { return literalBytes(Array.from(value, (ch) => encoded(ch).byte)); }
function actualText(value: string) { return 'FEFF' + Buffer.from(value, 'utf16le').swap16().toString('hex'); }
function glyphWidth(ch: string, size: number, bold = false) {
  if (ch === '₹') return size * 0.58;
  return size * (bold ? BOLD_WIDTHS : REGULAR_WIDTHS)[encoded(ch).byte - 32] / 1000;
}
function width(value: string, style: Style) {
  return Array.from(value).reduce((total, ch) => total + glyphWidth(ch, style.size, style.bold), 0);
}
function clean(value?: string | null) { return (value ?? '').replace(/[^\S\n]+/g, ' ').replace(/\r\n?/g, '\n').trim(); }

function wrap(value: string, max: number, style: Style): StyledLine[] {
  return clean(value).split('\n').flatMap((input) => {
    const wrapped: string[] = [];
    let line = '';
    for (const word of input.split(/\s+/).filter(Boolean)) {
      if (line && width(`${line} ${word}`, style) <= max) {
        line += ` ${word}`;
        continue;
      }
      if (line) wrapped.push(line);
      line = '';
      for (const ch of word) {
        if (line && width(line + ch, style) > max) {
          wrapped.push(line);
          line = '';
        }
        line += ch;
      }
    }
    if (line) wrapped.push(line);
    return wrapped.map((text) => ({ ...style, text }));
  });
}

function rgb(color: string) {
  return [1, 3, 5].map((i) => n(Number.parseInt(color.slice(i, i + 2), 16) / 255)).join(' ');
}

class Canvas {
  ops: string[] = [];
  images = new Set<ImageName>();
  links: Link[] = [];

  rect(x: number, y: number, w: number, h: number, fill?: string, border?: string) {
    const shape = `${n(x)} ${n(H - y - h)} ${n(w)} ${n(h)} re`;
    if (fill) this.ops.push(`${rgb(fill)} rg ${shape} f`);
    if (border) this.ops.push(`${rgb(border)} RG 0.65 w ${shape} S`);
  }

  roundedRect(x: number, y: number, w: number, h: number, radius: number, fill?: string, border?: string) {
    const r = Math.min(radius, w / 2, h / 2);
    const k = r * 0.55228475;
    const point = (a: number, b: number) => `${n(a)} ${n(H - b)}`;
    const left = x, right = x + w, top = y, bottom = y + h;
    const path = [
      `${point(left + r, top)} m`,
      `${point(right - r, top)} l`,
      `${point(right - r + k, top)} ${point(right, top + r - k)} ${point(right, top + r)} c`,
      `${point(right, bottom - r)} l`,
      `${point(right, bottom - r + k)} ${point(right - r + k, bottom)} ${point(right - r, bottom)} c`,
      `${point(left + r, bottom)} l`,
      `${point(left + r - k, bottom)} ${point(left, bottom - r + k)} ${point(left, bottom - r)} c`,
      `${point(left, top + r)} l`,
      `${point(left, top + r - k)} ${point(left + r - k, top)} ${point(left + r, top)} c h`,
    ].join(' ');
    this.ops.push(`q ${fill ? rgb(fill) + ' rg ' : ''}${border ? rgb(border) + ' RG 0.65 w ' : ''}${path} ${fill && border ? 'B' : fill ? 'f' : 'S'} Q`);
  }

  private circlePath(cx: number, cy: number, r: number) {
    const k = r * 0.55228475;
    const p = (x: number, y: number) => `${n(x)} ${n(H-y)}`;
    return `${p(cx+r,cy)} m ${p(cx+r,cy-k)} ${p(cx+k,cy-r)} ${p(cx,cy-r)} c ${p(cx-k,cy-r)} ${p(cx-r,cy-k)} ${p(cx-r,cy)} c ${p(cx-r,cy+k)} ${p(cx-k,cy+r)} ${p(cx,cy+r)} c ${p(cx+k,cy+r)} ${p(cx+r,cy+k)} ${p(cx+r,cy)} c h`;
  }

  creatorAvatar(x: number, y: number, size: number, photo?: PdfImage, initials?: string) {
    const cx = x + size / 2, cy = y + size / 2, radius = size / 2;
    const path = this.circlePath(cx, cy, radius);
    if (photo) {
      // Cover-crop any portrait or landscape profile photo inside the avatar.
      const scale = Math.max(size / photo.width, size / photo.height);
      const w = photo.width * scale, h = photo.height * scale;
      this.images.add('Creator');
      this.ops.push(`q ${path} W n ${n(w)} 0 0 ${n(h)} ${n(cx-w/2)} ${n(H-cy-h/2)} cm /Creator Do Q`);
    } else if (initials) {
      this.ops.push(`q ${rgb(NAVY)} rg ${path} f Q`);
      print(this, cx, cy + 3.3, initials, S(10, true, WHITE), 'center');
    }
    this.ops.push(`q ${rgb(ACCENT)} RG 0.7 w ${path} S Q`);
  }

  rule(x: number, y: number, x2: number, y2: number, stroke = RULE) {
    this.ops.push(`${rgb(stroke)} RG 0.65 w ${n(x)} ${n(H - y)} m ${n(x2)} ${n(H - y2)} l S`);
  }

  text(x: number, y: number, line: StyledLine, align: Alignment = 'left') {
    if (!line.text) return;
    const advance = width(line.text, line);
    const startX = x - (align === 'right' ? advance : align === 'center' ? advance / 2 : 0);
    let left = startX;
    const letters = Array.from(line.text);
    const fallback = letters.some((ch) => ch !== '₹' && encoded(ch).fallback);
    if (fallback) this.ops.push(`/Span << /ActualText <${actualText(line.text)}> >> BDC`);
    for (const part of line.text.split(/(₹)/).filter(Boolean)) {
      this.ops.push(`BT ${rgb(line.color ?? INK)} rg /${part === '₹' ? 'FQ' : line.bold ? 'FB' : 'FR'} ${n(line.size)} Tf 1 0 0 1 ${n(left)} ${n(H - y)} Tm ${part === '₹' ? '(R)' : literal(part)} Tj ET`);
      left += width(part, line);
    }
    if (fallback) this.ops.push('EMC');
  }

  image(name: ImageName, value: PdfImage, x: number, y: number, w: number, h: number, centered = false) {
    if (value.width <= 0 || value.height <= 0) return;
    const scale = Math.min(w / value.width, h / value.height);
    const iw = value.width * scale;
    const ih = value.height * scale;
    this.images.add(name);
    this.ops.push(`q ${n(iw)} 0 0 ${n(ih)} ${n(x + (centered ? (w - iw) / 2 : 0))} ${n(H - y - (h + ih) / 2)} cm /${name} Do Q`);
  }
}

function print(page: Canvas, x: number, y: number, value: string, style: Style, align?: Alignment) {
  page.text(x, y, { ...style, text: value }, align);
}

function tab(page: Canvas, x: number, top: number, text: string) {
  const style = S(8.8, true, BLUE);
  page.roundedRect(x, top, width(text, style) + 9, 17.2, 3.6, TAB);
  print(page, x + 4.5, top + 12, text, style);
}

function linesFrom(values: string[], max: number, first = S(8.9, true), rest = S(8.35, false, MUTED)) {
  return values.map(clean).filter(Boolean).flatMap((line, index) => wrap(line, max, index === 0 ? first : rest));
}

function reviewHref(raw?: string) {
  try {
    const url = new URL(raw ?? '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function encodeDocument(pages: Canvas[], images: Partial<Record<ImageName, PdfImage>>, quoteNo: string, documentTitle = 'Quotation') {
  const objects: Buffer[] = [];
  function add(body: string | Buffer) { objects.push(typeof body === 'string' ? Buffer.from(body, 'ascii') : body); return objects.length; }
  function stream(data: string | Buffer, entries = '') {
    const payload = typeof data === 'string' ? Buffer.from(data, 'ascii') : data;
    return add(Buffer.concat([
      Buffer.from(`<< /Length ${payload.length}${entries ? ' ' + entries : ''} >>\nstream\n`, 'ascii'),
      payload,
      Buffer.from('\nendstream', 'ascii'),
    ]));
  }

  const tree = add('');
  const catalog = add(`<< /Type /Catalog /Pages ${tree} 0 R >>`);
  const info = add(`<< /Title <${actualText(documentTitle + ' ' + quoteNo)}> >>`);
  const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  // A small vector glyph keeps INR printed as ₹ without a platform font
  // dependency. The ToUnicode map also preserves it in PDF copy/paste.
  const glyph = stream('580 0 0 -10 580 750 d1 66 w 1 J 1 j 58 674 m 523 674 l 58 506 m 523 506 l 107 674 m 441 674 452 305 101 305 c 94 305 l 425 31 l S');
  const cmap = stream('/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /RupeeUnicode def\n/CMapType 2 def\n1 begincodespacerange\n<52> <52>\nendcodespacerange\n1 beginbfchar\n<52> <20B9>\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend');
  const rupee = add(`<< /Type /Font /Subtype /Type3 /FontBBox [0 -10 580 750] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << /rupee ${glyph} 0 R >> /Encoding << /Type /Encoding /Differences [82 /rupee] >> /FirstChar 82 /LastChar 82 /Widths [580] /Resources << >> /ToUnicode ${cmap} 0 R >>`);

  const imageRefs: Partial<Record<ImageName, number>> = {};
  for (const [name, image] of Object.entries(images) as [ImageName, PdfImage][]) {
    const dimensions = `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /BitsPerComponent 8`;
    const mask = image.smask ? stream(image.smask, `${dimensions} /ColorSpace /DeviceGray /Filter /FlateDecode`) : null;
    const interpolate = name.endsWith('QR') ? ' /Interpolate false' : '';
    imageRefs[name] = stream(image.data, `${dimensions} /ColorSpace /DeviceRGB /Filter /${image.filter}${mask ? ` /SMask ${mask} 0 R` : ''}${interpolate}`);
  }
  const pagesRefs = pages.map((page) => {
    const contents = stream(page.ops.join('\n'));
    const used = Array.from(page.images, (name) => `/${name} ${imageRefs[name]} 0 R`).join(' ');
    const annotations = page.links.map(({ x, y, w, h, url }) => add(
      `<< /Type /Annot /Subtype /Link /Rect [${n(x)} ${n(H - y - h)} ${n(x + w)} ${n(H - y)}] /Border [0 0 0] /A << /S /URI /URI ${literal(url)} >> >>`,
    ));
    return add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /FR ${regular} 0 R /FB ${bold} 0 R /FQ ${rupee} 0 R >>${used ? ` /XObject << ${used} >>` : ''} >> /Contents ${contents} 0 R${annotations.length ? ` /Annots [${annotations.map((ref) => `${ref} 0 R`).join(' ')}]` : ''} >>`);
  });
  objects[tree - 1] = Buffer.from(`<< /Type /Pages /Count ${pagesRefs.length} /Kids [${pagesRefs.map((ref) => `${ref} 0 R`).join(' ')}] >>`);

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets = ['0000000000 65535 f \n'];
  let offset = chunks[0].length;
  for (const [index, obj] of objects.entries()) {
    offsets.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
    const begin = Buffer.from(`${index + 1} 0 obj\n`);
    const end = Buffer.from('\nendobj\n');
    chunks.push(begin, obj, end);
    offset += begin.length + obj.length + end.length;
  }
  chunks.push(Buffer.from(`xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Size ${offsets.length} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

export function renderStarkReferencePdf(data: StarkReferencePdfData): Buffer {
  const pages: Canvas[] = [];
  let page!: Canvas;
  let y = 0;
  const images: Partial<Record<ImageName, PdfImage>> = {};
  const logoAsset = data.logoImage ?? bundledStarkQuoteLogo();
  if (logoAsset) images.Logo = logoAsset;
  if (data.creatorImage && !data.creatorAvatarIsIllustration) images.Creator = data.creatorImage;
  const approvalUrl = data.internalDraft || data.proofEstimate ? null : reviewHref(data.reviewUrl);
  if (approvalUrl && data.onlineQuoteQrImage) images.OnlineQuoteQR = data.onlineQuoteQrImage;
  if (!data.proofEstimate && data.paymentQrImage) images.PaymentQR = data.paymentQrImage;

  function addPage(quote = true) {
    page = new Canvas();
    pages.push(page);
    page.rect(24, 16, W - 48, H - 31, undefined, RULE);
    if (quote && (data.internalDraft || data.proofEstimate)) {
      page.rect(0, 0, W, 12, RED);
      print(page, W/2, 9, 'INTERNAL DRAFT - NOT FOR CUSTOMER SHARING', S(7, true, WHITE), 'center');
    } else {
      page.rect(L, 9.2, BODY, 2, NAVY);
    }
  }

  const documentTitle = data.proofEstimate ? 'Proofing & Mock-up Estimate' : 'Quotation';
  function title(y: number) {
    print(page, L, y + 20.4, documentTitle, S(data.proofEstimate ? 22 : 25, true, NAVY));
    page.rect(L, y + 27, 69, 1.1, BRAND_GOLD_RULE);
    print(page, L, y + 35, BRAND_MOTTO, S(9, false, BRAND_GOLD));
  }

  function logo(top: number, w: number, h: number) {
    if (images.Logo) page.image('Logo', images.Logo, L, top, w, h);
    else if (data.seller[0]) {
      const lines = wrap(data.seller[0], w, S(h > 28 ? 16 : 12, true));
      // Seller is written in full in the address block. Keep the mark compact.
      if (lines.length <= 2) lines.forEach((line, i) => page.text(L, top + 16 + i * 18, line));
    }
  }

  const metadataLines = (value: string) => wrap(value, 183, S(8.35, true));
  const continuationTitleTop = Math.max(68, 36 + (metadataLines(data.quoteNo).length + metadataLines(data.quoteDate).length) * 14.6);
  const continuationBodyTop = Math.max(106, continuationTitleTop + 51);
  if (continuationBodyTop + 45.8 + 60 > BOTTOM) throw new Error('Quotation identifiers exceed the A4 header capacity.');

  function meta(top: number, label: string, value: string) {
    const styled = metadataLines(value);
    if (!styled.length) return top;
    styled.forEach((line, i) => page.text(R - 8, top + i * 11.1, line, 'right'));
    print(page, R - 14 - width(styled[0].text, styled[0]), top, label, S(8.35, false, MUTED), 'right');
    return top + Math.max(1, styled.length) * 14.6;
  }

  function continuation(kind: 'items' | 'details' | 'summary' | 'options') {
    addPage();
    logo(16, 165, 42);
    const top = meta(29, data.proofEstimate ? 'Estimate ID:' : 'Quotation ID:', data.quoteNo);
    meta(top, data.proofEstimate ? 'Estimate Date:' : 'Quotation Date:', data.quoteDate);
    title(continuationTitleTop);
    y = continuationBodyTop;
    if (kind === 'items') jobHeading('Job Details (continued):');
    if (kind === 'summary') {
      tab(page, L, y, 'Commercial Summary:');
      y += 23;
    }
  }

  function emphasize(baseline: number, text: string, style = S(7.8, true)) {
    for (const line of wrap(text, BODY, style)) {
      if (baseline + 13 > BOTTOM) { continuation('summary'); baseline = y + 3; }
      page.text(L, baseline, line);
      baseline += 11.3;
    }
    return baseline;
  }

  addPage();
  logo(14, 220, 76);
  let metaTop = meta(29, data.proofEstimate ? 'Estimate Date:' : 'Quotation Date:', data.quoteDate);
  metaTop = meta(metaTop, data.proofEstimate ? 'Estimate ID:' : 'Quotation ID:', data.quoteNo);
  metaTop = meta(metaTop, 'Created Date & Time:', data.createdAt);
  if (data.validUntil) metaTop = meta(metaTop, 'Valid Until:', data.validUntil);

  const createX = 404;
  const seller = linesFrom(data.seller, 289);
  const creator = [ { ...S(8.2, true, MUTED), text: 'Created By:' },
    ...linesFrom(data.creator, R - createX, S(11.1, true, NAVY), S(8.5, false, MUTED)) ];
  y = Math.max(101, metaTop + 12);
  if (y + 40 > BOTTOM) throw new Error('Quotation dates exceed the A4 header capacity.');
  const creatorName = clean(data.creator[0]);
  if (creatorName) {
    const initials = creatorName.match(/\p{L}[\p{L}\p{M}]*/gu)?.slice(0, 2)
      .map((word) => Array.from(word)[0].toUpperCase()).join('');
    page.creatorAvatar(356, y - 9, 37, images.Creator, initials);
  }
  const sellerCount = Math.max(seller.length, data.creator.some((value) => clean(value)) ? creator.length : 0);
  for (let i = 0; i < sellerCount; i++) {
    if (y + 14 > BOTTOM) continuation('details');
    if (seller[i]) page.text(L, y + 7, seller[i]);
    if (data.creator.some((value) => clean(value)) && creator[i]) page.text(createX, y + 1, creator[i]);
    y += 12.5;
  }
  y = Math.max(157, y + 12);
  if (y + 61 > BOTTOM) continuation('details');
  // Option C: fit the approved artwork inside the first quotation title
  // band. Do not change the body start, paginate for artwork, or repeat it.
  if (page === pages[0]) {
    const art = bundledStarkPackagingHero();
    if (art) {
      const top = y - 10;
      const height = 49;
      const artHeight = height - 2;
      const artWidth = artHeight * art.width / art.height;
      images.Packaging = art;
      page.roundedRect(L - 7, top, BODY + 7, height, 5, '#faf6ef', BRAND_GOLD_RULE);
      page.image('Packaging', art, R - artWidth - 3, top + 1, artWidth, artHeight);
      page.rule(R - artWidth - 5, top + 5, R - artWidth - 5, top + height - 5, BRAND_GOLD_RULE);
    }
  }
  title(y);
  y += 49;

  const savedParties = [
    { label: 'Billed to:', values: data.billedTo },
    { label: 'Shipped to:', values: data.shippedTo },
    { label: data.customerPickup ? 'Pickup location:' : 'Shipping details:', values: data.shippingDetails },
  ].filter(({ values }) => values.some(value => clean(value)));
  const partyWidth = BODY / Math.max(1, savedParties.length);
  const partyX = savedParties.map((_, i) => L + partyWidth * i);
  const parties = savedParties.map(({ values }) => linesFrom(values, partyWidth - 15));
  const partyRows = Math.max(0, ...parties.map((party) => party.length));
  const partiesHeading = (remaining: number) => {
    // Draw the frame only for address lines that will actually appear on this
    // page; keep the existing row spacing and continuation thresholds.
    const availableRows = Math.max(0, Math.floor((BOTTOM - y - 30 - 12) / 11.75) + 1);
    const cardHeight = 30 + Math.max(0, Math.min(remaining, availableRows) - 1) * 11.75 + 9;
    for (let i = 0; i < savedParties.length; i++) {
      const right = partyX[i + 1] === undefined ? R + 4 : partyX[i + 1] - 10;
      page.rect(partyX[i] - 5, y - 4, right - partyX[i] + 5, cardHeight, PARTY_CARD, RULE);
      tab(page, partyX[i], y, savedParties[i].label);
    }
    y += 30;
  };
  if (partyRows) partiesHeading(partyRows);
  for (let i = 0; i < partyRows; i++) {
    if (y + 12 > BOTTOM) { continuation('details'); partiesHeading(partyRows - i); }
    parties.forEach((party, j) => { if (party[i]) page.text(partyX[j], y, party[i]); });
    y += 11.75;
  }
  y += 10;
  if (y + 78 > BOTTOM) continuation('items');
  else jobHeading('Job Details:');

  function jobHeading(label: string) {
    tab(page, L, y, label);
    y += 21.4;
    page.rect(L, y, BODY, 24.4, NAVY, NAVY);
    COLUMN.slice(1, -1).forEach((x) => page.rule(x, y, x, y + 24.4, '#365986'));
    HEADERS.forEach((heading, i) => print(page, (COLUMN[i] + COLUMN[i + 1]) / 2, y + 15.4, heading, S(8.8, true, WHITE), 'center'));
    y += 24.4;
  }

  const CELL_LINE = 11.1;
  const MIN_ROW = 47.5;
  const cellWidth = (i: number) => COLUMN[i + 1] - COLUMN[i] - (i < 4 ? 12 : 6);
  const shortNumber = (value: string, max: number) => {
    const normal = S(8.35, false, BODY_TEXT);
    const measured = width(value, normal);
    const size = Math.min(normal.size, Math.max(6.8, normal.size * max / Math.max(1, measured)));
    return wrap(value, max, { ...normal, size });
  };
  for (const [i, row] of data.rows.entries()) {
    const product = [clean(row.product), clean(row.size)].filter(Boolean).join(' ');
    const cells = [
      wrap(String(i + 1), cellWidth(0), S(8.4, false, BODY_TEXT)),
      [...wrap(product, cellWidth(1), S(8.65, true)), ...row.details.flatMap((line) => wrap(line, cellWidth(1), S(7.1, false, MUTED)))],
      shortNumber(row.itemCode ?? '', COLUMN[3] - COLUMN[2] - 7),
      isFullIndianHsn(row.hsn) ? wrap(clean(row.hsn), cellWidth(3), S(8.35, false, BODY_TEXT)) : [],
      ...[row.quantity, row.rate, row.total].map((value, index) => shortNumber(value, cellWidth(index + 4))),
    ];
    const count = Math.max(1, ...cells.map((cell) => cell.length));
    const fullHeight = Math.max(MIN_ROW, 12 + count * CELL_LINE);
    // Move each row intact to the next A4 page; never cut a description to
    // make a saleable PDF. Extreme input is rejected rather than silently split.
    if (fullHeight > BOTTOM - continuationBodyTop - 45.8) {
      throw new Error('Quotation item ' + (i + 1) + ' cannot fit on one A4 page without splitting.');
    }
    if (y + fullHeight > BOTTOM) continuation('items');
    page.rect(L, y, BODY, fullHeight, i % 2 ? PARTY_CARD : WHITE, RULE);
    COLUMN.slice(1, -1).forEach((x) => page.rule(x, y, x, y + fullHeight));
    cells.forEach((cell, column) => {
      const x = column === 1 ? COLUMN[1] + 6 : (COLUMN[column] + COLUMN[column + 1]) / 2;
      cell.forEach((line, j) => page.text(x, y + 15 + CELL_LINE * j, line, column === 1 ? 'left' : 'center'));
    });
    y += fullHeight;
  }

  y += 7;
  const financeX = 350;
  const customFooter = clean(data.footer);
  const footerLines = wrap(customFooter, BODY - 24, S(8, true, NAVY));
  const footerHeight = footerLines.length ? Math.max(28, footerLines.length * 11 + 12) : 0;
  const approvalHeight = images.OnlineQuoteQR ? 88 : 0;
  const paymentHeight = images.PaymentQR ? 88 : 0;
  const cardGap = approvalHeight && paymentHeight ? 8 : 0;
  const overviewHeight = approvalHeight + cardGap + paymentHeight;
  const bankX = L + 10;
  const bankOffset = approvalHeight ? approvalHeight + 18 : 13;
  const bankLines = !images.PaymentQR && data.bankDetails?.some((value) => clean(value))
    ? [{ ...S(9, true), text: 'Bank Details' }, ...linesFrom(data.bankDetails, financeX - bankX - 12, S(8.35, false, MUTED))]
    : [];
  const totalLayouts = data.totals.map(({ label, value, emphasis }) => {
    const style = S(emphasis ? 9.7 : 8.6, emphasis, emphasis ? WHITE : BODY_TEXT);
    const lineHeight = emphasis ? 14 : 11.1;
    const left = wrap(label, 123, style);
    const right = wrap(value, R - financeX - 146, style);
    return { left, right, emphasis, lineHeight, height: Math.max(1, left.length, right.length) * lineHeight + 6.2 };
  });
  const financeMin = overviewHeight || 62;
  const financeHeight = Math.max(financeMin, overviewHeight, bankLines.length ? bankOffset + bankLines.length * 11.45 + 9 : 0, totalLayouts.reduce((sum, row) => sum + row.height, 13));
  const amountText = clean(data.amountInWords);
  const noteText = clean(data.commercialNote);
  // Keep the selected-price block and its QR together. Do not preflight
  // optional quantities, notes or footer against the space needed by totals.
  if (y + financeHeight > BOTTOM) continuation('summary');

  let top = y;
  let bankAt = 0;
  let totalAt = 0;
  let totalLineOffset = 0;
  let firstFinance = true;
  do {
    const extra = firstFinance ? overviewHeight : 0;
    if (top + Math.max(24, extra) > BOTTOM) { continuation('summary'); top = y; }
    if (firstFinance && images.OnlineQuoteQR) {
      page.roundedRect(L, top, financeX - L - 11, approvalHeight, 6, QUOTE_CARD, RULE);
      page.image('OnlineQuoteQR', images.OnlineQuoteQR, L + 8, top + 5, 78, 78, true);
      print(page, L + 95, top + 24, 'Approve this quote in Setu', S(10.2, true, BLUE));
      print(page, L + 95, top + 40, 'Scan or tap to open the secure quote.', S(8.2, false, BODY_TEXT));
      print(page, L + 95, top + 56, 'Approval is separate from payment.', S(7.6, false, MUTED));
      if (approvalUrl) page.links.push({ x: L + 4, y: top + 4, w: financeX - L - 18, h: approvalHeight - 8, url: approvalUrl });
    }
    if (firstFinance && images.PaymentQR) {
      const paymentTop = top + approvalHeight + cardGap;
      page.roundedRect(L, paymentTop, financeX - L - 11, paymentHeight, 6, WHITE, RULE);
      page.image('PaymentQR', images.PaymentQR, L + 8, paymentTop + 5, 78, 78, true);
      print(page, L + 95, paymentTop + 24, 'Pay Stark Packmate', S(10.2, true, BLUE));
      print(page, L + 95, paymentTop + 40, 'Scan the bank-issued payment QR.', S(8.2, false, BODY_TEXT));
      print(page, L + 95, paymentTop + 56, 'Follow the payment terms on this quote.', S(7.6, false, MUTED));
    }
    let bankY = top + (bankLines.length && firstFinance ? bankOffset : 11);
    while (bankAt < bankLines.length && bankY + 4 <= BOTTOM) {
      page.text(firstFinance ? bankX : L + 4, bankY, bankLines[bankAt++]);
      bankY += 11.45;
    }
    let totalY = top + 13;
    while (totalAt < totalLayouts.length && totalY + 5 <= BOTTOM) {
      const row = totalLayouts[totalAt];
      const lines = Math.max(1, row.left.length, row.right.length);
      while (totalLineOffset < lines && totalY + 5 <= BOTTOM) {
        const a = row.left[totalLineOffset];
        const b = row.right[totalLineOffset++];
        if (row.emphasis) page.rect(financeX + 4, totalY - 9.5, R - financeX - 4, row.lineHeight, NAVY);
        if (a) page.text(financeX + 11, totalY, a);
        if (b) page.text(R - 6, totalY, b, 'right');
        totalY += row.lineHeight;
      }
      if (totalLineOffset < lines) break;
      totalLineOffset = 0;
      totalAt++;
      totalY += 6.2;
    }
    y = Math.max(bankY, totalY, top + extra, top + (firstFinance ? financeMin : 0));
    if (totalY > top + 13) page.roundedRect(financeX, top, R - financeX, Math.min(BOTTOM, totalY) - top, 6, undefined, RULE);
    firstFinance = false;
    if (bankAt < bankLines.length || totalAt < totalLayouts.length) { continuation('summary'); top = y; }
  } while (bankAt < bankLines.length || totalAt < totalLayouts.length);

  y += images.PaymentQR ? 14 : 8;
  function labeledParagraph(label: string, text: string, bold = false) {
    if (!text) return;
    const style = S(7.75, bold);
    const labelStyle = S(7.75, true);
    const labelWidth = width(label + ' ', labelStyle);
    const words = text.split(/\s+/).filter(Boolean);
    let used = 0;
    while (used < words.length && width(words.slice(0, used + 1).join(' '), style) <= BODY - labelWidth) used++;
    if (y + 13 > BOTTOM) continuation('summary');
    print(page, L, y, label, labelStyle);
    if (used) print(page, L + labelWidth, y, words.slice(0, used).join(' '), style);
    y += 12;
    y = emphasize(y, words.slice(used).join(' '), style) + 3;
  }
  labeledParagraph('Amount in Words:', amountText);
  labeledParagraph('NOTE:', noteText, true);

  let hasOptionContinuation = false;
  const continueOptions = () => { continuation('options'); hasOptionContinuation = true; };
  const options = (data.alternatives ?? []).filter(value => clean(value)).flatMap(value => data.rows.length === 1 ? value.split(' | ') : [value]);
  if (options.length) {
    const style = S(7.85, false, BODY_TEXT);
    const optionLine = 10.4;
    const heading = (continued: boolean) => {
      print(page, L, y + 9, continued ? 'Suggested quantities (continued)' : 'Suggested quantities', S(8.5, true, BLUE));
      print(page, R, y + 9, 'Optional alternatives, not included in Net Total', S(7.7, false, MUTED), 'right');
      page.rule(L, y + 14, R, y + 14);
      y += 22;
    };
    y += 2;
    if (y + 22 + Math.min(wrap(options[0], BODY, style).length, 3) * optionLine > BOTTOM) continueOptions();
    heading(false);
    for (const value of options) {
      const lines = wrap(value, BODY, style);
      if (y + lines.length * optionLine > BOTTOM && lines.length * optionLine < BOTTOM - continuationBodyTop - 26) {
        continueOptions(); heading(true);
      }
      for (const line of lines) {
        if (y + 4 > BOTTOM) { continueOptions(); heading(true); }
        page.text(L, y, line);
        y += optionLine;
      }
      y += 1.5;
    }
  }

  if (footerHeight && footerHeight <= 485) {
    y += 10;
    if (y + footerHeight + 25 > BOTTOM) continuation('summary');
    page.rect(L, y + 4, BODY, footerHeight - 8, QUOTE_CARD);
    page.rect(L, y + 4, BODY, 1.1, ACCENT);
    const firstBaseline = y + (footerHeight - footerLines.length * 11) / 2 + 8.5;
    footerLines.forEach((line, i) => page.text(L + 12, firstBaseline + i * 11, line));
    y += footerHeight + 9;
  } else if (footerHeight) {
    for (const line of footerLines) {
      if (y + 25 > BOTTOM) continuation('summary');
      page.rect(L, y, BODY, 12, QUOTE_CARD);
      page.text(L + 12, y + 9.5, line);
      y += 12;
    }
    y += 10;
  }

  // The approved policy teaser and computer-generated notice belong in the
  // footer, not on a nearly empty extra page.
  print(page, L, 795, data.proofEstimate ? 'Stark Packmate | Proofing services estimate' : POLICY_FOOTER, S(7.4, true, NAVY));
  print(page, R, 795, data.proofEstimate ? 'Internal estimate draft.' : 'This is a computer-generated quotation.', S(7.4, true, BODY_TEXT), 'right');

  // Policy is assembled from the approved module, without copying reference
  // business terms. Two continuous editorial columns and an approval-only
  // footer leave the offer and the policy in one uniformly numbered PDF.
  const COL_X = [L, 309];
  const COL_W = 247;
  const POLICY_TOP = 108;
  const POLICY_BOTTOM = 690;
  let col = 0;
  let policyColumnTop = POLICY_TOP;
  function policyPage(continued: boolean) {
    addPage(false);
    logo(15, 165, 33);
    print(page, R, 33, 'Quotation terms', S(9, true, BLUE), 'right');
    for (const [i, line] of wrap(data.quoteNo, 200, S(7.3, false, MUTED)).entries()) page.text(R, 44 + i * 9, line, 'right');
    page.rule(L, 57, R, 57);
    for (const [i, line] of wrap(STARK_PACKMATE_POLICY_TITLE, BODY, S(15, true)).entries()) page.text(L, 77 + i * 18, line);
    if (!continued) {
      for (const [i, line] of wrap(STARK_PACKMATE_POLICY_INTRO, BODY, S(8.2, false, MUTED)).entries()) page.text(L, 93 + i * 10.5, line);
    }
    col = 0;
    policyColumnTop = POLICY_TOP + (!continued && wrap(STARK_PACKMATE_POLICY_INTRO, BODY, S(8.2)).length > 1 ? 10 : 0);
    y = policyColumnTop;
  }
  function nextPolicyColumn() {
    if (col === 0) { col = 1; y = policyColumnTop; }
    else policyPage(true);
  }
  // If only the final quantity options spilled, use the balance of that
  // continuation for the start of the policy instead of leaving it blank.
  if (data.proofEstimate) {
    for (const [i, canvas] of pages.entries()) {
      canvas.rule(L, 802, R, 802);
      print(canvas, R, 817, `Page ${i + 1} of ${pages.length}`, S(7.45, false, MUTED), 'right');
    }
    return encodeDocument(pages, images, data.quoteNo, documentTitle);
  }
  if (hasOptionContinuation && y + 250 < POLICY_BOTTOM) {
    const top = y + 15;
    page.rule(L, top, R, top);
    const titleLines = wrap(STARK_PACKMATE_POLICY_TITLE, BODY, S(15, true));
    titleLines.forEach((line, i) => page.text(L, top + 20 + i * 18, line));
    const intro = wrap(STARK_PACKMATE_POLICY_INTRO, BODY, S(8.2, false, MUTED));
    const introTop = top + 20 + titleLines.length * 18;
    intro.forEach((line, i) => page.text(L, introTop + i * 10.5, line));
    policyColumnTop = introTop + intro.length * 10.5 + 7;
    y = policyColumnTop;
  } else {
    policyPage(false);
  }
  for (const section of STARK_PACKMATE_POLICY) {
    const heading = wrap(section.title, COL_W, S(9.05, true, BLUE));
    const paragraphs = section.points.map((p) => wrap(p, COL_W - 10, S(8.25)));
    const height = heading.length * 11.7 + paragraphs.reduce((sum, lines) => sum + lines.length * 10.45 + 5.2, 0) + 6;
    if (y + height > POLICY_BOTTOM) nextPolicyColumn();
    heading.forEach((line) => { page.text(COL_X[col], y, line); y += 11.7; });
    paragraphs.forEach((lines) => {
      print(page, COL_X[col] + 1, y, '•', S(7.4, false, BLUE));
      lines.forEach((line) => { page.text(COL_X[col] + 9, y, line); y += 10.45; });
      y += 5.2;
    });
    y += 6;
  }
  const acknowledgement = wrap(STARK_PACKMATE_POLICY_ACKNOWLEDGEMENT, COL_W, S(8.35, true));
  if (y + acknowledgement.length * 11 + 8 > POLICY_BOTTOM) nextPolicyColumn();
  acknowledgement.forEach((line) => { page.text(COL_X[col], y, line); y += 11; });

  if (approvalUrl) {
    const top = 707;
    page.rule(L, top, R, top);
    print(page, L, top + 24, 'Review and approve this quote online', S(10.5, true, BLUE));
    print(page, L, top + 40, 'Select this secure approval link.', S(8.25, false, MUTED));
    page.links.push({ x: L, y: top + 12, w: 240, h: 35, url: approvalUrl });
  }

  pages.forEach((canvas, i) => {
    canvas.rule(L, 802, R, 802);
    print(canvas, R, 817, `Page ${i + 1} of ${pages.length}`, S(7.45, false, MUTED), 'right');
  });
  return encodeDocument(pages, images, data.quoteNo);
}
