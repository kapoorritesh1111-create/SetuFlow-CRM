import { defaultStarkValidity, readStarkCommercialTerms, STARK_DEFAULT_PAYMENT_TERMS, STARK_SHIPPING_SAME_AS_BILLING } from '@/lib/quotes/stark-review-readiness';
import { starkPdfDelivery } from '@/lib/quotes/stark-pdf-delivery';
import { readStarkPaymentQr } from '@/lib/quotes/stark-payment-qr.server';
import { isStarkProofServiceLine, STARK_PROOF_ESTIMATE } from '@/lib/quotes/stark-proof-estimate';
import { packagingQuantityDisplay } from '@/features/quotes/logic/packaging-quantity-display';
import { resolveStarkPackagingIdentity, resolveVerifiedStarkPackagingHsn } from '@/lib/quotes/stark-item-identity';
import { allocateStarkItemCodes, readStarkHsnReviews } from '@/lib/quotes/stark-hsn-reviews.server';
import { getFrozenStarkRender } from '@/lib/quotes/stark-quote-render-context.server';
import { isStarkQuoteIssuanceToken, readLatestStarkQuotePdf, readStarkQuotePdf } from '@/lib/quotes/stark-quote-issuance';
import { illustratedStarkCreator } from '@/lib/quotes/stark-brand-assets';
import { renderStarkReferencePdf, type StarkReferencePdfData } from '@/lib/quotes/stark-packmate-reference-pdf';
import { starkAmountInWords, starkFreightNote, summarizeStarkQuote, useStarkReference } from '@/lib/quotes/stark-reference-data';
import { quoteLineGst, STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import QRCode from 'qrcode';
import { parsePdfImage } from '@/lib/pdf/organization-logo';
import {resolveFrameQuotePresentation} from '@/lib/packaging-pricing-v5/customer-quote-unit';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { hasSupabaseEnv } from '@/lib/env';
import { requireWorkspace } from '@/lib/workspace/auth';
import { loadOrganizationLogo, type PdfImage } from '@/lib/pdf/organization-logo';
import { customerVolumeSuggestions } from '@/lib/packaging-pricing-v5/volume-suggestions';
import { isStarkPackmateOrganization, STARK_PACKMATE_POLICY, STARK_PACKMATE_POLICY_TITLE, STARK_PACKMATE_POLICY_INTRO, STARK_PACKMATE_POLICY_ACKNOWLEDGEMENT } from '@/lib/quotes/stark-packmate-policy';

export const runtime = 'nodejs';

const INK = '#0f172a';
const MUTED = '#475569';
const NAVY = '#0b2e4a';
const BLUE = '#1d4ed8';
const LINE = '#cbd5e1';
const PANEL = '#f8fafc';
const NL = String.fromCharCode(10);
const BS = String.fromCharCode(92);

type PdfText = { x: number; y: number; text: string; size: number; bold: boolean; color: string; right: boolean };
type PdfRow = { sku: string; itemCode?: string; hsn?: string; referenceDetails?: string[]; estimatedOutputLabel?: string | null; product: string; family?: string; size?: string; construction?: string; detailLine?: string; specification?: string; specification2?: string; qty: number; basis: string; casePrice: number; total: number };
type PdfData = {
  quoteNo: string;
  volumeSuggestions?: string[];
  volumeMatrix?: Array<{product:string;unit:string;options:Array<{quantity:number;price?:number;saving?:number}>}>;
  org: any;
  buyer: any;
  market: string;
  destination: string;
  place: string;
  basis: string;
  currency: string;
  quoteDate: string;
  validUntil: string;
  terms: string;
  paymentTerms?: string;
  leadTime?: string;
  deliveryTerms?: string;
  taxNote?: string;
  rows: PdfRow[];
  taxTotal?: number;
  taxLabel?: string;
  logoImage?: PdfImage | null;
  reviewQrImage?: PdfImage | null;
  salesRepresentative?: { name:string; email:string; phone?:string };
  bankDetails?: string;
  includeStarkPolicy?: boolean;
  domesticQuote?: boolean;
};

function num(value: unknown, fallback = 0) {
  const parsed = Number(value ?? fallback);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function text(value: unknown, fallback = '-') {
  const out = String(value ?? '').trim();
  return out || fallback;
}

function clip(value: unknown, max = 36, fallback = '-') {
  const out = text(value, fallback);
  return out.length > max ? `${out.slice(0, Math.max(1, max - 3))}...` : out;
}

function commercialValue(message: unknown, label: string) {
  const prefix = `${label}:`;
  return String(message ?? '').split(/\r?\n/).map((line) => line.trim()).find((line) => line.toLowerCase().startsWith(prefix.toLowerCase()))?.slice(prefix.length).trim() || '';
}

function humanize(value: unknown) {
  return String(value ?? '').trim().replaceAll('_', ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function dateText(value: unknown) {
  const out = text(value, '');
  if (!out) return '-';
  const date = new Date(out.includes('T') ? out : `${out}T00:00:00`);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleDateString('en-GB');
}

function pdfText(value: string) {
  return String(value).split(BS).join(BS + BS).split('(').join(BS + '(').split(')').join(BS + ')').split(NL).join(' ');
}

function rgb(hex: string) {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return `${(((value >> 16) & 255) / 255).toFixed(3)} ${(((value >> 8) & 255) / 255).toFixed(3)} ${((value & 255) / 255).toFixed(3)}`;
}

function money(value: unknown, currency = 'USD') {
  return `${currency} ${num(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function quoteBasis(value: unknown) {
  const out = text(value, 'FOB').replaceAll('_', ' ').trim().toUpperCase();
  return out.includes('EX') ? 'EXW' : out || 'FOB';
}

function docStatus(quote: any) {
  return quote.approval_required && !quote.approved_at ? 'submitted' : 'approved';
}

function width(value: string, size: number, bold = false) {
  return value.length * size * (bold ? 0.56 : 0.52);
}

function wrapPdf(value: unknown, maxWidth: number, fontSize: number, bold = false, maxLines = 2) {
  const words = text(value, '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && width(candidate, fontSize, bold) > maxWidth) {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    } else current = candidate;
  }
  if (lines.length < maxLines && current) lines.push(current);
  if (words.length && lines.length === maxLines) {
    const consumed = lines.join(' ').split(/\s+/).length;
    if (consumed < words.length) lines[maxLines - 1] = clip(lines[maxLines - 1] + '...', Math.max(10, lines[maxLines - 1].length + 1));
  }
  return lines.slice(0, maxLines);
}

function orgLogoMark(org: any) {
  const name = text(org?.legal_name ?? org?.name, 'ORG').replace(/[^A-Za-z0-9 ]/g, ' ').trim();
  const words = name.split(/\s+/).filter(Boolean).filter((word) => !['demo', 'llc', 'llp', 'inc', 'ltd', 'private', 'limited', 'exports', 'exporter'].includes(word.toLowerCase()));
  const mark = (words.length >= 2 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? name).slice(0, 3)).toUpperCase();
  return mark || 'ORG';
}

function buildPdf(data: PdfData) {
  const FIRST_PAGE_ROWS = Math.min(data.rows.length, 4);
  const CONTINUATION_ROWS = 16;
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  let logoObj = 0;
  let smaskObj = 0;
  if (data.logoImage?.smask) smaskObj = add(`<< /Type /XObject /Subtype /Image /Width ${data.logoImage.width} /Height ${data.logoImage.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.logoImage.smask.length} >>${NL}stream${NL}${data.logoImage.smask.toString('binary')}${NL}endstream`);
  if (data.logoImage) logoObj = add(`<< /Type /XObject /Subtype /Image /Width ${data.logoImage.width} /Height ${data.logoImage.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${data.logoImage.filter} ${smaskObj ? `/SMask ${smaskObj} 0 R ` : ''}/Length ${data.logoImage.data.length} >>${NL}stream${NL}${data.logoImage.data.toString('binary')}${NL}endstream`);

  let qrObj=0;
  if(data.reviewQrImage)qrObj=add(`<< /Type /XObject /Subtype /Image /Width ${data.reviewQrImage.width} /Height ${data.reviewQrImage.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${data.reviewQrImage.filter} /Length ${data.reviewQrImage.data.length} >>${NL}stream${NL}${data.reviewQrImage.data.toString('binary')}${NL}endstream`);
  const ops: string[] = [];
  const copy: PdfText[] = [];
  const left = 24;
  const right = 588;
  const box = (x: number, y: number, w: number, h: number, fill?: string, stroke?: string) => { if (fill) ops.push(`${rgb(fill)} rg ${x} ${y} ${w} ${h} re f`); if (stroke) ops.push(`${rgb(stroke)} RG ${x} ${y} ${w} ${h} re S`); };
  const line = (x1: number, y1: number, x2: number, y2: number, color = LINE, lineWidth = 0.7) => ops.push(`${rgb(color)} RG ${lineWidth} w ${x1} ${y1} m ${x2} ${y2} l S`);
  const put = (x: number, y: number, value: string, size = 7, bold = false, color = INK, alignRight = false) => copy.push({ x, y, text: value, size, bold, color, right: alignRight });
  const subtotal = data.rows.reduce((sum, row) => sum + row.total, 0);
  const taxTotal = Math.max(0, num(data.taxTotal));
  const total = subtotal + taxTotal;
  const logo = orgLogoMark(data.org);

  box(0, 0, 612, 792, '#ffffff');
  if(data.includeStarkPolicy){box(0,783,612,9,NAVY);box(24,782,110,3,'#0d9488');}

  if(data.includeStarkPolicy){
    // Akshay-approved compact commercial quotation, instead of the standard cards.
    if(logoObj && data.logoImage){
      const scale=Math.min(160/data.logoImage.width,46/data.logoImage.height);
      const w=data.logoImage.width*scale,h=data.logoImage.height*scale;
      ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} 27 ${(751-h/2).toFixed(2)} cm /Logo Do Q`);
    }else{
      box(24,728,42,42,NAVY);
      put(45,749,logo,8,true,'#ffffff',true);
    }
    put(225,755,clip(data.org?.legal_name ?? data.org?.name,45),12.4,true,NAVY);
    put(225,739,'PACKAGING SOLUTIONS  |  CUSTOMER QUOTATION',6.2,false,MUTED);
    put(578,766,'QUOTATION',8,true,'#0f766e',true);
    put(578,751,data.quoteNo,8.5,true,NAVY,true);
    put(578,738,'Date: '+data.quoteDate,6.5,false,MUTED,true);
    line(24,720,588,720,'#a8c6d0',1.0);
    put(28,706,'SELLER',6.0,true,BLUE);
    put(28,693,clip(data.org?.legal_name ?? data.org?.name,42),9.1,true,NAVY);
    wrapPdf([data.org?.registered_address,data.org?.city,data.org?.postal_code].filter(Boolean).join(', '),310,6.2,false,2).forEach((v,i)=>put(28,680-i*10,v,6.2,false,MUTED));
    put(28,652,clip(data.org?.contact_email,53,''),6.1,false,MUTED);
    if(data.org?.tax_id)put(28,642,'Tax ID: '+clip(data.org.tax_id,38),6.1,false,MUTED);
    put(365,706,'CREATED BY',6.0,true,BLUE);
    put(365,693,clip(data.salesRepresentative?.name && !data.salesRepresentative.name.includes('@') ? data.salesRepresentative.name : 'Stark Packmate Sales Team',32),8.5,true,NAVY);
    put(365,679,clip(data.salesRepresentative?.email||data.org?.contact_email,44,''),6.2,false,MUTED);
    if(data.salesRepresentative?.phone)put(365,667,clip(data.salesRepresentative.phone,26),6.2,false,MUTED);
    box(24,557,564,76,'#f8fbfc',LINE);
    line(212,557,212,633,LINE);
    line(400,557,400,633,LINE);
    put(33,618,'BILLED TO',6.3,true,'#0f766e');
    put(33,601,clip(data.buyer?.company_name,34,'Customer'),8.2,true,NAVY);
    put(33,587,clip(data.buyer?.contact_name,39,''),6.0,false,MUTED);
    put(33,573,clip(data.buyer?.email,39,''),6.0,false,MUTED);
    put(221,618,'SHIPPED TO',6.3,true,'#0f766e');
    put(221,601,clip(data.buyer?.company_name,34,'Customer'),8.0,true,NAVY);
    put(221,587,clip(data.buyer?.country||data.destination,38,'As agreed'),6.2,false,MUTED);
    put(409,618,'QUOTE DETAILS',6.3,true,'#0f766e');
    put(409,601,'Basis: '+clip(data.basis,23),6.0,false,MUTED);
    put(409,589,'Valid: '+data.validUntil,6.0,false,MUTED);
    put(409,577,'Currency: '+data.currency,6.0,false,MUTED);
  } else {
  // Premium first-page commercial layout.
  box(left, 724, 564, 50, '#ffffff', LINE);
  box(left, 724, 60, 50, '#ffffff', LINE);
  if (logoObj && data.logoImage) {
    const scale = Math.min(50 / data.logoImage.width, 38 / data.logoImage.height);
    const renderedWidth = data.logoImage.width * scale;
    const renderedHeight = data.logoImage.height * scale;
    ops.push(`q ${renderedWidth.toFixed(2)} 0 0 ${renderedHeight.toFixed(2)} ${(left + 30 - renderedWidth / 2).toFixed(2)} ${(749 - renderedHeight / 2).toFixed(2)} cm /Logo Do Q`);
  } else {
    box(left, 724, 60, 50, NAVY);
    put(54, 748, logo, logo.length > 2 ? 7 : 9, true, '#ffffff', true);
  }
  put(96, 754, data.includeStarkPolicy ? text(data.org?.legal_name ?? data.org?.name,'STARK PACKMATE') : 'COMMERCIAL QUOTATION', data.includeStarkPolicy ? 12.5 : 16.5, true, NAVY);
  put(96, 738, data.includeStarkPolicy ? 'COMMERCIAL QUOTATION' : 'Buyer-facing offer and commercial terms', 7.4, false, MUTED);
  box(447, 733, 131, 32, '#f8fbff', LINE);
  put(570, 753, data.quoteNo, 8.8, true, NAVY, true);
  put(570, 741, `${data.quoteDate} | Valid ${data.validUntil}`, 5.8, false, MUTED, true);

  if(data.includeStarkPolicy && data.salesRepresentative?.name){
    put(24,711,'CREATED BY',5.7,true,BLUE);
    put(91,711,clip(data.salesRepresentative.name,33),6.5,true,NAVY);
    if(data.salesRepresentative.email)put(275,711,clip(data.salesRepresentative.email,37),5.8,false,MUTED);
    if(data.salesRepresentative.phone)put(570,711,clip(data.salesRepresentative.phone,20),5.8,false,MUTED,true);
  }
  const identityCardY=624, identityCardH=80;
  box(24, identityCardY, 174, identityCardH, PANEL, LINE);
  put(36, identityCardY+64, data.domesticQuote ? 'SELLER' : 'SELLER / EXPORTER', 6.4, true, BLUE);
  put(36, identityCardY+49, clip(data.org?.legal_name ?? data.org?.name, 32, 'Seller'), 8.2, true);
  put(36, identityCardY+34, clip(data.org?.registered_address, 36), 6.1, false, MUTED);
  put(36, identityCardY+24, clip([data.org?.city, data.org?.postal_code, data.org?.headquarters_country].filter(Boolean).join(', '), 36), 6.1, false, MUTED);
  put(36, identityCardY+10, clip(data.org?.contact_email ?? data.org?.website, 35), 5.9, false, MUTED);

  box(219, identityCardY, 174, identityCardH, PANEL, LINE);
  put(231, identityCardY+64, data.domesticQuote ? 'CUSTOMER' : 'BUYER / IMPORTER', 6.4, true, BLUE);
  put(231, identityCardY+49, clip(data.buyer?.company_name, 32, 'Buyer pending'), 8.2, true);
  put(231, identityCardY+34, clip(data.buyer?.contact_name, 32, ''), 6.1, false, MUTED);
  put(231, identityCardY+24, clip(data.buyer?.country, 32, data.destination), 6.1, false, MUTED);
  put(231, identityCardY+10, clip(data.buyer?.email, 35), 5.9, false, MUTED);

  box(414, identityCardY, 174, identityCardH, PANEL, LINE);
  const summaryRows = data.domesticQuote
    ? [['Quote type','Domestic supply'],['Price basis','Ex Delhi'],['Tax','GST extra @ 18%'],['Validity',data.validUntil],['Currency',data.currency]]
    : [['Destination',data.destination],['Basis',data.basis],['Named place',data.place],['Validity',data.validUntil],['Currency',data.currency]];
  summaryRows.forEach(([labelText,value],index)=>{
    const sy=identityCardY+63-index*12.2;
    put(426,sy,labelText,5.35,true,MUTED);
    put(578,sy,clip(value,23),5.7,false,INK,true);
  });


  }
  put(24, data.includeStarkPolicy?544:603, data.includeStarkPolicy?'JOB DETAILS / PRODUCTS':'PRODUCTS & PRICING', 7.2, true, BLUE);
  line(24, data.includeStarkPolicy?536:596, 588, data.includeStarkPolicy?536:596, '#dbe7f3', 0.8);

  let y = data.includeStarkPolicy?520:575;
  const tableX=18;
  box(tableX, y-19, 576, 22, data.includeStarkPolicy?'#dcecf0':'#eaf1f8', LINE);
  put(24, y-11, '#', 5.2, true, NAVY);
  put(48, y-11, 'Product / Service', 5.2, true, NAVY);
  put(166, y-11, 'Size', 5.2, true, NAVY);
  put(236, y-11, 'Construction / Specification', 5.2, true, NAVY);
  put(424, y-11, 'Qty', 5.2, true, NAVY, true);
  put(458, y-11, 'Unit', 5.2, true, NAVY);
  put(526, y-11, 'Rate', 5.2, true, NAVY, true);
  put(588, y-11, 'Total', 5.2, true, NAVY, true);
  y -= 24;

  data.rows.slice(0, FIRST_PAGE_ROWS).forEach((row, index) => {
    const rowHeight = data.includeStarkPolicy?51:48;
    box(tableX, y-rowHeight+7, 576, rowHeight, index % 2 ? '#ffffff' : (data.includeStarkPolicy?'#f6fafb':'#f9fbfd'), LINE);
    put(24, y-8, String(index+1), 5.4, true, MUTED);
    put(48, y-5, clip(row.product, 34), data.includeStarkPolicy?6.1:5.7, true, NAVY);
    const familyText = row.family && row.family !== row.product ? row.family : '';
    if(familyText) put(48, y-17, clip(`Family: ${familyText}`,34),4.55,false,MUTED);
    put(166, y-8, clip(row.size || '-', 18), 5.15, true, INK);
    const constructionLines=wrapPdf(row.construction || row.specification2 || '-', 174, 4.65, false, 2);
    constructionLines.forEach((value,lineIndex)=>put(236,y-5-lineIndex*9,value,4.65,lineIndex===0, lineIndex===0?INK:MUTED));
    if(row.detailLine) put(236,y-27,clip(row.detailLine,70),4.2,false,MUTED);
    if(row.estimatedOutputLabel) put(48,y-30,row.estimatedOutputLabel,5,false,MUTED);
    put(424, y-8, Number(row.qty||0).toLocaleString('en-IN',{maximumFractionDigits:2}),5.25,true,INK,true);
    put(458, y-8, row.basis,5.1,false,MUTED);
    put(526, y-8, money(row.casePrice,data.currency),5.25,true,INK,true);
    put(588, y-8, money(row.total,data.currency),5.25,true,INK,true);
    y -= rowHeight;
  });

  const hasContinuation = data.rows.length > FIRST_PAGE_ROWS;
  if (!hasContinuation) {
    line(tableX, y+6, 594, y+6, NAVY, 1.15);
  if(data.includeStarkPolicy)box(370,y-20,224,29,'#e6f3f1');
  put(466, y-9, 'GRAND TOTAL', 7.2, true, NAVY, true);
  put(588, y-9, money(total,data.currency), data.includeStarkPolicy?10:9.0, true, NAVY, true);

  // Compact customer summary: avoid repeating Ex Delhi, GST and validity,
  // which are already visible in the quote summary at the top of the page.
  y -= 30;
  const financeTop = y;
  box(24, financeTop-52, 564, 52, data.includeStarkPolicy?'#f8fbfc':'#ffffff', LINE);
  put(36, financeTop-14, `FINANCIAL SUMMARY (${data.currency})`, 6.8, true, BLUE);
  const financeCols = [
    ['Subtotal', money(subtotal,data.currency)],
    [taxTotal>0 ? (data.taxLabel || 'GST') : (data.domesticQuote ? 'GST' : 'Taxes / duties'), taxTotal>0 ? money(taxTotal,data.currency) : (data.domesticQuote ? 'As applicable' : 'Per Incoterm')],
    [data.domesticQuote ? 'Freight' : 'Freight / insurance', data.domesticQuote ? 'As per actual' : 'Not included'],
    ['Amount payable', money(total,data.currency)],
  ];
  financeCols.forEach(([labelText,value],index)=>{
    const x=36+index*138;
    put(x, financeTop-30, labelText, 4.9, true, MUTED);
    put(x, financeTop-42, clip(value,24), 5.8, index===3, index===3 ? NAVY : INK);
  });

  if(data.includeStarkPolicy){
    // Signature V4: every quoted product has its own compact, honest volume row.
    const matrix=(data.volumeMatrix??[]).slice(0,4);
    const headingY=financeTop-65;
    put(28,headingY,'VOLUME OPPORTUNITIES',8,true,NAVY);
    put(579,headingY,'EXPLORE YOUR NEXT ORDER',5.4,true,'#0f766e',true);
    line(24,headingY-8,588,headingY-8,'#cbd5e1',0.7);
    const matrixTop=headingY-17;
    for(const [index,product] of matrix.entries()){
      const top=matrixTop-index*28;
      box(24,top-26,564,26,index%2===0?'#f5f9fa':'#ffffff',LINE);
      put(33,top-10,clip(product.product,25),6.5,true,NAVY);
      put(33,top-20,'Higher-quantity options',4.8,false,MUTED);
      for(let j=0;j<3;j++){
        const option=product.options[j];
        if(!option)continue;
        const x=218+j*122;
        put(x,top-10,Number(option.quantity).toLocaleString('en-IN')+' '+product.unit,5.5,true,NAVY);
        put(x,top-20,option.price!=null?money(option.price,data.currency)+' / '+(product.unit==='kg'?'kg':'pc')+'  '+(option.saving!=null?option.saving.toFixed(1)+'% lower':''):'PRICE ON REQUEST',4.4,false,option.price!=null?'#0f766e':MUTED);
      }
    }
    const termsY=matrixTop-matrix.length*28-12;
    put(28,termsY,'PAYMENT & PRODUCTION',6.5,true,NAVY);
    put(28,termsY-13,clip(data.paymentTerms||'50% advance; balance before dispatch',63),5.7,false,INK);
    put(28,termsY-24,clip(data.leadTime||'Production lead time as agreed',64),5.4,false,MUTED);
    put(28,termsY-36,'Bank details supplied after order confirmation.',5.1,false,MUTED);
    }else{
  y = financeTop - 64;
  const rawSuggestions=(data.volumeSuggestions??[]).slice(0,2);
  const suggestionGroups=rawSuggestions.map((item,index)=>{
    const normalized=String(item).replace(/^Item\s+\d+:\s*/i,'');
    return { label: rawSuggestions.length>1 ? `Item ${index+1}` : 'Suggested options', options: normalized.split(' | ').map((part)=>part.trim()).filter(Boolean) };
  });
  const suggestionLines=Math.max(1,suggestionGroups.reduce((sum,group)=>sum+Math.max(1,group.options.length),0));
  const volumeHeight=Math.min(104, 32 + suggestionLines*9 + 12);
  box(24, y-volumeHeight, 564, volumeHeight, '#ffffff', LINE);
  put(36, y-14, 'VOLUME PRICING (SUGGESTED)', 6.8, true, BLUE);
  if(suggestionGroups.length){
    let sy=y-29;
    suggestionGroups.forEach((group)=>{
      put(36, sy, group.label, 5.1, true, BLUE);
      group.options.forEach((option)=>{
        put(92, sy, clip(option, 108), 4.7, false, INK);
        sy-=9;
      });
      sy-=2;
    });
    put(36, y-volumeHeight+9, 'Quoted price is based on the selected quantity; higher quantities may qualify for revised pricing.', 4.35, false, MUTED);
  } else {
    put(36, y-31, 'Quoted price is based on the selected quantity and approved specification.', 5.0, false, MUTED);
  }

  y -= volumeHeight + 12;
  put(24, y, 'COMMERCIAL TERMS', 6.8, true, BLUE);
  const compactTerms = data.domesticQuote ? [
    ['PRODUCTION LEAD TIME', data.leadTime || '15 working days after artwork approval'],
    ['PAYMENT TERMS', data.paymentTerms || '50% Advance against Proforma Invoice; 50% before delivery'],
    ['FREIGHT', 'Additional, as per actual'],
  ] : [
    ['LEAD TIME', data.leadTime || 'As agreed'],
    ['PAYMENT TERMS', data.paymentTerms || 'As agreed'],
    ['DELIVERY', data.deliveryTerms || data.destination],
  ];
  compactTerms.forEach(([labelText,value],index)=>{
    const x=24+index*188;
    box(x, y-50, 178, 42, '#f8fbff', '#d5e2ef');
    box(x, y-50, 3, 42, BLUE);
    put(x+12, y-20, labelText, 4.9, true, BLUE);
    wrapPdf(value,156,4.8,false,2).forEach((lineText,lineIndex)=>put(x+12,y-32-lineIndex*8,lineText,4.8,lineIndex===0,INK));
  });

  }
  } else {
    put(36, y-8, 'Products continue on the next quotation page.', 5.1, true, BLUE);
    put(36, y-19, 'Financial summary and commercial terms follow after the final product line.', 4.8, false, MUTED);
  }

  if(data.includeStarkPolicy && !hasContinuation){
    // The review QR occupies its own right-side column; never overlap payment text.
    if(qrObj){
      box(495,79,76,75,'#ffffff',LINE);
      ops.push(`q 64 0 0 64 501 84 cm /ReviewQR Do Q`);
      put(489,166,'SCAN TO REVIEW',6,true,NAVY);
      put(489,157,'& APPROVE',6,true,NAVY);
    }else{
      put(489,113,'Review link available when shared.',5.1,false,MUTED);
    }
  }
  put(36, 45, 'STARK PACKMATE PRIVATE LIMITED', 5.8, true, NAVY);
  put(36, 35, 'Flexible Packaging for a Better Tomorrow', 4.8, false, MUTED);
  put(576, 45, 'Generated from Setu Flow CRM', 4.8, false, MUTED, true);
  put(576, 35, 'This quotation is intended for the named buyer only.', 4.8, false, MUTED, true);

  const textOps = copy.flatMap((entry) => {
    const x = entry.right ? Math.max(left, entry.x - width(entry.text, entry.size, entry.bold)) : entry.x;
    return ['BT', `${rgb(entry.color)} rg /F${entry.bold ? 'B' : 'R'} ${entry.size} Tf`, `1 0 0 1 ${x.toFixed(2)} ${entry.y.toFixed(2)} Tm (${pdfText(entry.text)}) Tj`, 'ET'];
  });
  const stream = [...ops, ...textOps].join(NL);
  const content = add(`<< /Length ${Buffer.byteLength(stream, 'binary')} >>${NL}stream${NL}${stream}${NL}endstream`);
  const xobjects = (logoObj || qrObj) ? `/XObject << ${logoObj ? `/Logo ${logoObj} 0 R` : ''} ${qrObj ? `/ReviewQR ${qrObj} 0 R` : ''} >>` : '';
  const page = add(`<< /Type /Page /Parent 0 0 R /MediaBox [0 0 612 792] /Resources << /Font << /FR ${font} 0 R /FB ${fontBold} 0 R >> ${xobjects} >> /Contents ${content} 0 R >>`);
  const pageRefs = [page];

  // Multi-line quote continuation pages. The previous implementation rendered
  // only the first 10 rows. Keep page one commercially readable and carry every
  // remaining quoted line onto compact continuation pages before the T&C appendix.
  const remainingRows = data.rows.slice(FIRST_PAGE_ROWS);
  for (let offset = 0; offset < remainingRows.length; offset += CONTINUATION_ROWS) {
    const chunk = remainingRows.slice(offset, offset + CONTINUATION_ROWS);
    const cOps: string[] = [];
    const cCopy: PdfText[] = [];
    const cBox = (x:number,y:number,w:number,h:number,fill?:string,stroke?:string) => { if(fill)cOps.push(`${rgb(fill)} rg ${x} ${y} ${w} ${h} re f`); if(stroke)cOps.push(`${rgb(stroke)} RG ${x} ${y} ${w} ${h} re S`); };
    const cPut = (x:number,y:number,value:string,size=7,bold=false,color=INK,alignRight=false) => cCopy.push({x,y,text:value,size,bold,color,right:alignRight});
    cBox(0,0,612,792,'#ffffff');
    cBox(left,724,564,44,'#ffffff',LINE);
    if (logoObj && data.logoImage) {
      const scale = Math.min(46 / data.logoImage.width, 36 / data.logoImage.height);
      const renderedWidth = data.logoImage.width * scale;
      const renderedHeight = data.logoImage.height * scale;
      cOps.push(`q ${renderedWidth.toFixed(2)} 0 0 ${renderedHeight.toFixed(2)} ${(left + 27 - renderedWidth / 2).toFixed(2)} ${(746 - renderedHeight / 2).toFixed(2)} cm /Logo Do Q`);
    } else {
      cBox(left,724,54,44,NAVY);
      cPut(54,746,logo,logo.length > 2 ? 6.8 : 8.5,true,'#ffffff',true);
    }
    cPut(92,750,'COMMERCIAL QUOTATION - ITEMS CONTINUED',13,true,NAVY);
    cPut(92,736,`${data.quoteNo} | ${data.buyer?.company_name || 'Customer'}`,7,false,MUTED);
    cPut(574,746,`Lines ${FIRST_PAGE_ROWS + offset + 1}-${FIRST_PAGE_ROWS + offset + chunk.length} of ${data.rows.length}`,6.2,true,NAVY,true);

    let cy = 690;
    cBox(18,cy-17,576,20,'#e2e8f0',LINE);
    cPut(24,cy-10,'#',5,true,NAVY);
    cPut(58,cy-10,'Product / Service & Specification',5,true,NAVY);
    cPut(362,cy-10,'Qty',5,true,NAVY,true);
    cPut(404,cy-10,'Unit',5,true,NAVY);
    cPut(478,cy-10,`${data.currency}/Rate`,5,true,NAVY,true);
    cPut(582,cy-10,`Total ${data.currency}`,5,true,NAVY,true);
    cy -= 23;

    chunk.forEach((row, chunkIndex) => {
      const globalIndex = FIRST_PAGE_ROWS + offset + chunkIndex;
      const rowHeight = row.specification2 ? 31 : 24;
      cBox(18,cy-rowHeight+6,576,rowHeight,globalIndex % 2 ? '#ffffff' : '#f8fafc',LINE);
      cPut(24,cy-6,String(globalIndex+1),5.2);
      cPut(58,cy-3,clip(row.product,54),5.3,true);
      if(row.specification)cPut(58,cy-11,clip(row.specification,112),4.35,false,MUTED);
      if(row.specification2)cPut(58,cy-19,clip(row.specification2,112),4.15,false,MUTED);
      cPut(362,cy-6,Number(row.qty || 0).toLocaleString('en-IN',{maximumFractionDigits:2}),5.2,false,INK,true);
      cPut(404,cy-6,row.basis,5.2);
      if(row.estimatedOutputLabel) cPut(439,cy-15,row.estimatedOutputLabel,4.9,false,MUTED,true);
      cPut(478,cy-6,money(row.casePrice,data.currency),5.2,false,INK,true);
      cPut(582,cy-6,money(row.total,data.currency),5.2,false,INK,true);
      cy -= rowHeight;
    });

    cPut(36,70,'All quoted lines form part of the same commercial quotation. Financial summary and commercial terms follow after the final product line.',5.5,false,MUTED);
    cPut(36,54,'The Stark Packmate Client Order, Delivery & Rejection Policy follows the quotation pages.',5.4,false,MUTED);

    const cTextOps = cCopy.flatMap((entry) => {
      const x = entry.right ? Math.max(left, entry.x - width(entry.text, entry.size, entry.bold)) : entry.x;
      return ['BT', `${rgb(entry.color)} rg /F${entry.bold ? 'B' : 'R'} ${entry.size} Tf`, `1 0 0 1 ${x.toFixed(2)} ${entry.y.toFixed(2)} Tm (${pdfText(entry.text)}) Tj`, 'ET'];
    });
    const cStream=[...cOps,...cTextOps].join(NL);
    const cContent=add(`<< /Length ${Buffer.byteLength(cStream,'binary')} >>${NL}stream${NL}${cStream}${NL}endstream`);
    const cXobjects=logoObj ? `/XObject << /Logo ${logoObj} 0 R >>` : '';
    pageRefs.push(add(`<< /Type /Page /Parent 0 0 R /MediaBox [0 0 612 792] /Resources << /Font << /FR ${font} 0 R /FB ${fontBold} 0 R >> ${cXobjects} >> /Contents ${cContent} 0 R >>`));
  }

  if (hasContinuation) {
    const sOps:string[]=[];
    const sCopy:PdfText[]=[];
    const sBox=(x:number,y:number,w:number,h:number,fill?:string,stroke?:string)=>{if(fill)sOps.push(`${rgb(fill)} rg ${x} ${y} ${w} ${h} re f`);if(stroke)sOps.push(`${rgb(stroke)} RG ${x} ${y} ${w} ${h} re S`);};
    const sPut=(x:number,y:number,value:string,size=7,bold=false,color=INK,alignRight=false)=>sCopy.push({x,y,text:value,size,bold,color,right:alignRight});
    sBox(0,0,612,792,'#ffffff');
    sPut(36,742,'COMMERCIAL SUMMARY',16,true,NAVY);
    sPut(36,726,`${data.quoteNo} | follows all quoted products`,7,false,MUTED);
    sPut(36,690,'GRAND TOTAL',8,true,NAVY);
    sPut(576,690,money(total,data.currency),11,true,NAVY,true);

    sBox(24,620,564,54,'#ffffff',LINE);
    sPut(36,657,`FINANCIAL SUMMARY (${data.currency})`,6.8,true,BLUE);
    const sr=[
      ['Subtotal',money(subtotal,data.currency)],
      [taxTotal>0?(data.taxLabel||'GST'):(data.domesticQuote?'GST':'Taxes / duties'),taxTotal>0?money(taxTotal,data.currency):(data.domesticQuote?'As applicable':'Per Incoterm')],
      [data.domesticQuote?'Freight':'Freight / insurance',data.domesticQuote?'As per actual':'Not included'],
      ['Amount payable',money(total,data.currency)]
    ];
    sr.forEach(([a,b],i)=>{const x=36+i*138;sPut(x,640,a,4.9,true,MUTED);sPut(x,628,clip(b,24),5.8,i===3,i===3?NAVY:INK);});

    const ssRaw=(data.volumeSuggestions??[]).slice(0,2);
    const ssGroups=ssRaw.map((item,index)=>({label:ssRaw.length>1?`Item ${index+1}`:'Suggested options',options:String(item).replace(/^Item\s+\d+:\s*/i,'').split(' | ').map((part)=>part.trim()).filter(Boolean)}));
    const ssLines=Math.max(1,ssGroups.reduce((sum,group)=>sum+Math.max(1,group.options.length),0));
    const ssHeight=Math.min(108,34+ssLines*9+12);
    const ssTop=604;
    sBox(24,ssTop-ssHeight,564,ssHeight,'#ffffff',LINE);
    sPut(36,ssTop-14,'VOLUME PRICING (SUGGESTED)',6.8,true,BLUE);
    if(ssGroups.length){
      let yy=ssTop-29;
      ssGroups.forEach((group)=>{sPut(36,yy,group.label,5.1,true,BLUE);group.options.forEach((option)=>{sPut(92,yy,clip(option,108),4.7,false,INK);yy-=9;});yy-=2;});
      sPut(36,ssTop-ssHeight+9,'Quoted price is based on the selected quantity; higher quantities may qualify for revised pricing.',4.35,false,MUTED);
    }else sPut(36,ssTop-31,'Quoted price is based on the selected quantity and approved specification.',5,false,MUTED);

    const termsY=ssTop-ssHeight-20;
    sPut(24,termsY,'COMMERCIAL TERMS',6.8,true,BLUE);
    const cards=data.domesticQuote?[
      ['PRODUCTION LEAD TIME',data.leadTime||'15 working days after artwork approval'],
      ['PAYMENT TERMS',data.paymentTerms||'50% Advance against Proforma Invoice; 50% before delivery'],
      ['FREIGHT','Additional, as per actual']
    ]:[
      ['LEAD TIME',data.leadTime||'As agreed'],
      ['PAYMENT TERMS',data.paymentTerms||'As agreed'],
      ['DELIVERY',data.deliveryTerms||data.destination]
    ];
    cards.forEach(([a,b],i)=>{const x=24+i*188;sBox(x,termsY-50,178,42,'#f8fbff','#d5e2ef');sBox(x,termsY-50,3,42,BLUE);sPut(x+12,termsY-20,a,4.9,true,BLUE);wrapPdf(b,156,4.8,false,2).forEach((v,j)=>sPut(x+12,termsY-32-j*8,v,4.8,j===0,INK));});
    sPut(36,termsY-72,'Please share final artwork and confirm specifications to proceed with artwork approval and production planning.',4.9,true,NAVY);
    sPut(36,termsY-88,'The Stark Packmate Client Order, Delivery & Rejection Policy follows this summary.',4.7,false,MUTED);
    const sText=sCopy.flatMap((entry)=>{const x=entry.right?Math.max(left,entry.x-width(entry.text,entry.size,entry.bold)):entry.x;return ['BT',`${rgb(entry.color)} rg /F${entry.bold?'B':'R'} ${entry.size} Tf`,`1 0 0 1 ${x.toFixed(2)} ${entry.y.toFixed(2)} Tm (${pdfText(entry.text)}) Tj`,'ET'];});
    const sStream=[...sOps,...sText].join(NL);
    const sContent=add(`<< /Length ${Buffer.byteLength(sStream,'binary')} >>${NL}stream${NL}${sStream}${NL}endstream`);
    pageRefs.push(add(`<< /Type /Page /Parent 0 0 R /MediaBox [0 0 612 792] /Resources << /Font << /FR ${font} 0 R /FB ${fontBold} 0 R >> >> /Contents ${sContent} 0 R >>`));
  }

  if(data.includeStarkPolicy){
    // Signature policy appendix: two editorial columns, preserving the full approved text.
    // Overflow goes to a new page instead of truncating or silently modifying terms.
    let policyOps:string[]=[];
    const policyPages:string[][]=[];
    let col=0, cy=674;
    const starts=[38,316], bodyWidth=245;
    const drawText=(x:number,y:number,value:string,size:number,bold=false,color=INK)=>{
      const safe=value.replace(/[\u2013\u2014]/g,'-').replace(/\u00b1/g,'+/-').replace(/\u00d7/g,'x').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').normalize('NFKD').replace(/[^\x20-\x7e]/g,'');
      policyOps.push('BT '+rgb(color)+' rg /F'+(bold?'B':'R')+' '+size+' Tf 1 0 0 1 '+x+' '+y.toFixed(1)+' Tm ('+pdfText(safe)+') Tj ET');
    };
    const wrap=(value:string,w:number,size:number,bold=false)=>{
      const words=value.split(/\s+/).filter(Boolean);let line='';const lines:string[]=[];
      for(const word of words){const next=line?line+' '+word:word;if(line&&width(next,size,bold)>w){lines.push(line);line=word;}else line=next;}
      if(line)lines.push(line);return lines;
    };
    const newPage=()=>{
      if(policyOps.length)policyPages.push(policyOps);
      policyOps=[rgb('#ffffff')+' rg 0 0 612 792 re f'];
      policyOps.push(rgb(NAVY)+' rg 0 776 612 16 re f');
      drawText(38,751,'STARK PACKMATE  /  TERMS OF SUPPLY',11,true,NAVY);
      drawText(574,751,data.quoteNo,7,true,MUTED);
      policyOps.push(rgb(LINE)+' RG 0.7 w 38 738 m 574 738 l S');
      drawText(38,719,'CLIENT ORDER, DELIVERY & REJECTION POLICY',10.4,true,NAVY);
      drawText(38,703,STARK_PACKMATE_POLICY_INTRO,5.6,false,MUTED);
      col=0;cy=672;
    };
    const nextColumn=()=>{if(col===0){col=1;cy=672;}else newPage();};
    const fit=(height:number)=>{if(cy-height<68)nextColumn();};
    newPage();
    for(const [index,section] of STARK_PACKMATE_POLICY.entries()){
      const title=section.title.replace(/^\d+\.\s*/,'');
      const paragraphs=section.points.map(p=>wrap(p,bodyWidth-9,6.35));
      const estimated=19+paragraphs.reduce((sum,lines)=>sum+lines.length*7.45+5,0);
      if(cy-estimated<68&&cy<470)nextColumn();
      fit(38);
      const x=starts[col];
      drawText(x,cy,String(index+1).padStart(2,'0'),7.5,true,'#0f766e');
      drawText(x+22,cy, title,7.4,true,NAVY);
      cy-=12;
      for(const lines of paragraphs){
        fit(lines.length*7.45+5);
        const px=starts[col]+6;
        for(const line of lines){drawText(px,cy,line,6.35,false,INK);cy-=7.45;}
        cy-=5;
      }
      cy-=5;
    }
    const ack=wrap(STARK_PACKMATE_POLICY_ACKNOWLEDGEMENT,bodyWidth-6,6.35);
    fit(ack.length*7.45+21);
    drawText(starts[col],cy,'CLIENT ACKNOWLEDGEMENT',7.2,true,'#0f766e');cy-=12;
    for(const line of ack){drawText(starts[col],cy,line,6.35,false,NAVY);cy-=7.45;}
    policyPages.push(policyOps);
    for(const [index,operations] of policyPages.entries()){
      operations.push(rgb(LINE)+' RG 0.6 w 38 58 m 574 58 l S');
      operations.push('BT '+rgb(MUTED)+' rg /FR 6.5 Tf 1 0 0 1 38 42 Tm ('+pdfText('Stark Packmate | '+data.quoteNo+' | Approved commercial conditions')+') Tj ET');
      operations.push('BT '+rgb(MUTED)+' rg /FB 6.5 Tf 1 0 0 1 542 42 Tm ('+pdfText((index+1)+' / '+policyPages.length)+') Tj ET');
      const stream=operations.join(NL);
      const content=add('<< /Length '+Buffer.byteLength(stream,'binary')+' >>'+NL+'stream'+NL+stream+NL+'endstream');
      pageRefs.push(add('<< /Type /Page /Parent 0 0 R /MediaBox [0 0 612 792] /Resources << /Font << /FR '+font+' 0 R /FB '+fontBold+' 0 R >> >> /Contents '+content+' 0 R >>'));
    }
  }
  const pages = add(`<< /Type /Pages /Kids [${pageRefs.map(ref=>ref+' 0 R').join(' ')}] /Count ${pageRefs.length} >>`);
  for(const pageRef of pageRefs) objects[pageRef-1]=objects[pageRef-1].replace('/Parent 0 0 R',`/Parent ${pages} 0 R`);
  const catalog = add(`<< /Type /Catalog /Pages ${pages} 0 R >>`);

  let pdf = `%PDF-1.4${NL}`;
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf, 'binary')); pdf += `${index + 1} 0 obj${NL}${object}${NL}endobj${NL}`; });
  const xref = Buffer.byteLength(pdf, 'binary');
  pdf += `xref${NL}0 ${objects.length + 1}${NL}0000000000 65535 f ${NL}`;
  offsets.slice(1).forEach((offset) => { pdf += `${String(offset).padStart(10, '0')} 00000 n ${NL}`; });
  pdf += `trailer${NL}<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>${NL}startxref${NL}${xref}${NL}%%EOF${NL}`;
  return Buffer.from(pdf, 'binary');
}

function resolveStarkReviewOrigin(requestOrigin: string) {
  const configured = process.env.NEXT_PUBLIC_APP_URL || 'https://setuflowcrm.com';
  const previewHosts = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL].filter(Boolean);
  const requested = new URL(requestOrigin);
  if (process.env.VERCEL_ENV === 'preview' && requested.protocol === 'https:' && previewHosts.includes(requested.host)) return requested.origin;
  if (process.env.NODE_ENV === 'development' && ['localhost', '127.0.0.1'].includes(requested.hostname)) return requested.origin;
  return new URL(configured).origin;
}

function asObject(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}

function strings(...values: unknown[]) {
  return values.flatMap(value => Array.isArray(value) ? value : [value])
    .filter((value): value is string => typeof value === 'string')
    .map(value => value.trim()).filter(Boolean);
}

function addressLines(raw: unknown) {
  if (typeof raw === 'string') return raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const a = asObject(raw);
  return strings(a.company_name ?? a.name, a.address_line1 ?? a.line1, a.address_line2 ?? a.line2,
    strings(a.city, a.state, a.postal_code, a.country).join(', '),
    strings(a.contact_name, a.phone).join(', '), a.email, a.gstin ? 'GSTIN: ' + a.gstin : '');
}

async function ownCreatorPhoto(db: any, avatar: unknown, userId: string): Promise<PdfImage | null> {
  try {
    const url = new URL(String(avatar ?? ''));
    if (url.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '').origin) return null;
    const prefix = '/storage/v1/object/public/avatars/' + userId + '/';
    if (!url.pathname.startsWith(prefix)) return null;
    const file = url.pathname.slice(prefix.length);
    if (!/^avatar-[\w.-]+\.(png|jpe?g)$/i.test(file) || file.includes('..')) return null;
    const { data, error } = await db.storage.from('avatars').download(userId + '/' + file);
    return !error && data && data.size <= 2_000_000 ? parsePdfImage(Buffer.from(await data.arrayBuffer()), data.type) : null;
  } catch { return null; }
}

async function buildStarkReferenceData(input: {
  quote: any; quoteVersion: any; db: any; org: any; leadRow: any; creatorProfile: any;
  rows: PdfRow[]; lines: any[]; charges: any[]; tax: number; logoImage: PdfImage | null;
  reviewQrImage: PdfImage | null; frozen: boolean; secureReviewUrl?: string; currency: string; currentCustomerMessage: string;
  volumeSuggestions: string[]; leadTime: string; paymentTerms: string; deliveryTerms: string; exportDestination: string; freightNote: string;
}): Promise<StarkReferencePdfData> {
  const { quote, quoteVersion, db, org, leadRow, creatorProfile, currency } = input;
  const organizationId = String(quote.organization_id ?? org.id);
  const admin = input.frozen ? db : createAdminSupabaseClient() as any;
  const actorId = quote.created_by ?? quoteVersion?.created_by;
  const creatorMatches = Boolean(actorId && creatorProfile?.id === actorId);
  const [settingsResult, creatorMembership] = await Promise.all([
    admin ? admin.from('stark_quote_document_settings').select('config').eq('organization_id', organizationId).maybeSingle() : null,
    actorId ? db.from('organization_members').select('user_id').eq('organization_id', organizationId).eq('user_id', actorId).eq('is_active', true).maybeSingle() : null,
  ]);
  const settings = asObject(settingsResult?.data?.config);
  const legal = asObject(settings.legal);
  const bank = asObject(settings.bank);
  const bankMatchesCurrency = String(bank.currency ?? '').trim().toUpperCase() === currency &&
    Boolean(bank.bank_name && bank.account_name && (bank.account_number || bank.iban));
  const card = creatorMembership?.data ? await db.from('my_card_settings').select('primary_phone,business_email')
    .eq('user_id', actorId).eq('organization_id', organizationId).eq('is_public', true).maybeSingle() : null;
  const isVerifiedCreator = Boolean(creatorMembership?.data && creatorMatches);
  const photo = isVerifiedCreator ? await ownCreatorPhoto(db, creatorProfile?.avatar_url, actorId) : null;
  const creatorImage = photo ?? (isVerifiedCreator ? illustratedStarkCreator(actorId) : null);
  const creator = creatorMembership?.data && creatorMatches
    ? strings(creatorProfile?.full_name, card?.data?.business_email ?? creatorProfile?.email, card?.data?.primary_phone) : [];
  const quoteMeta = asObject(quote.industry_metadata);
  const leadMeta = asObject(leadRow?.industry_metadata);
  const proofEstimate = organizationId === STARK_PACKMATE_ID && quoteMeta.estimate_kind === STARK_PROOF_ESTIMATE;
  const billing = addressLines(quoteMeta.billing_address ?? leadMeta.billing_address);
  const shipping = addressLines(quoteMeta.shipping_address ?? leadMeta.shipping_address);
  const delivery = starkPdfDelivery(input.currentCustomerMessage, shipping, strings(settings.dispatch_lines), billing, input.exportDestination);
  const paymentQrImage = !proofEstimate && bankMatchesCurrency ? readStarkPaymentQr(settings.payment_qr_png, currency) : null;
  const storedTerms = readStarkCommercialTerms(input.currentCustomerMessage).payment || (proofEstimate ? '' : input.paymentTerms);
  const totals = summarizeStarkQuote(currency, input.lines, input.charges, input.tax);
  const fraction = new Intl.NumberFormat('en', {style:'currency',currency}).resolvedOptions().maximumFractionDigits ?? 2;
  const formatMoney = (value: number, isRate = false) => (currency === 'INR' ? '₹' : currency + ' ') +
    new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-GB', {
      minimumFractionDigits: currency === 'INR' && Number.isInteger(value) ? 0 : fraction,
      maximumFractionDigits: isRate ? Math.max(6, fraction) : fraction,
    }).format(value);
  const amountDate = new Date(quote.created_at);
  const createdAt = Number.isNaN(amountDate.getTime()) ? '' : new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(amountDate) + ' IST';
  return {
    proofEstimate, internalDraft: !input.secureReviewUrl,
    quoteNo: String(quote.quote_number ?? quote.id.slice(0, 8)),
    quoteDate: dateText(quoteVersion?.created_at ?? quote.created_at),
    createdAt, validUntil: dateText(quoteVersion?.valid_until ?? (proofEstimate ? quote.valid_until : defaultStarkValidity())),
    seller: strings(org.legal_name || org.name, ...addressLines(org.registered_address),
      strings(org.city, org.postal_code, org.headquarters_country).join(', '),
      legal.cin ? 'CIN: ' + legal.cin : '',
      [org.tax_id ? 'GSTIN: ' + org.tax_id : '', legal.pan ? 'PAN: ' + legal.pan : ''].filter(Boolean).join(' | '),
      strings(org.contact_email, org.contact_phone).join(' | ')),
    creator, creatorImage, creatorAvatarIsIllustration: Boolean(!photo && creatorImage), billedTo: [...new Set(strings(leadRow?.company_name, ...billing, leadRow?.contact_name, leadRow?.email, leadRow?.phone))],
    shippedTo: delivery.buyer,
    shippingDetails: delivery.shipping,
    customerPickup: delivery.pickup,
    rows: input.rows.map(row => ({
      product: row.product, size: row.size, details: [...(row.estimatedOutputLabel ? [row.estimatedOutputLabel] : []), ...(row.referenceDetails ?? [])],
      itemCode: row.itemCode, hsn: row.hsn,
      quantity: row.qty.toLocaleString(currency === 'INR' ? 'en-IN' : 'en-GB', { maximumFractionDigits: 6 }) +
        (['pcs','kg','pc','job','sheet','block','shipment'].includes(row.basis) ? ' ' + row.basis : ''),
      rate: formatMoney(row.casePrice, true) + (['pcs','kg','pc','job','sheet','block','shipment'].includes(row.basis) ? '/' + row.basis : ''),
      total: formatMoney(row.total),
    })),
    alternatives: input.volumeSuggestions,
    paymentQrImage,
    bankDetails: !proofEstimate && !paymentQrImage && bankMatchesCurrency ? strings(bank.account_name && 'A/c Name: ' + bank.account_name,
      bank.account_number && 'A/c No: ' + bank.account_number, bank.bank_name && 'Bank Name: ' + bank.bank_name,
      bank.branch && 'Branch: ' + bank.branch, bank.ifsc && 'IFSC: ' + bank.ifsc,
      bank.swift_code && 'SWIFT: ' + bank.swift_code, bank.iban && 'IBAN: ' + bank.iban,
      bank.sort_code && 'Sort code: ' + bank.sort_code) : [],
    totals: [
      { label: 'Subtotal', value: formatMoney(totals.subtotal) },
      ...totals.fees.map(fee => ({label: fee.label, value: formatMoney(fee.amount)})),
      ...(totals.gst !== 0 ? [{ label: 'GST', value: formatMoney(totals.gst) }] : []),
      { label: 'Net Total', value: formatMoney(totals.net), emphasis: true },
    ],
    amountInWords: starkAmountInWords(totals.net, currency),
    commercialNote: proofEstimate ? strings(
      'Job: ' + String(quoteMeta.estimate_job || 'Proofing / mock-up'),
      'Physical samples: ' + String(quoteMeta.estimate_design_options) + ' options × ' + String(quoteMeta.estimate_samples_per_option) + ' each.',
      storedTerms && 'Payment terms: ' + storedTerms,
      input.leadTime && 'Lead time: ' + input.leadTime,
      input.deliveryTerms && 'Delivery: ' + input.deliveryTerms,
      commercialValue(input.currentCustomerMessage, 'PO / special notes') &&
        'PO / special notes: ' + commercialValue(input.currentCustomerMessage, 'PO / special notes'),
    ).join(' | ') : strings(strings(storedTerms && 'Payment terms: ' + storedTerms,
      commercialValue(input.currentCustomerMessage,'Lead time') && 'Lead time: ' + input.leadTime,
      delivery.pickup ? 'Customer pickup' : readStarkCommercialTerms(input.currentCustomerMessage).freight === 'Included' ? 'Freight included' : '', STARK_PACKMATE_POLICY[2].points[0]).join(' | '), input.freightNote).join('\n'),
    footer: typeof settings.footer === 'string' && (!/^Freight charges are not included in this quotation and will be added separately at the time of dispatch\.?$/i.test(settings.footer.trim()) || input.freightNote) ? settings.footer : '',
    logoImage: input.logoImage, onlineQuoteQrImage: input.reviewQrImage, reviewUrl: input.secureReviewUrl,
  };
}

export async function GET(request: Request, { params }: { params: { quoteId: string } }) {
  if (!hasSupabaseEnv) return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 500 });
  const { quoteId } = params;
  const url=new URL(request.url);
  const token=String(url.searchParams.get('token')||'').trim();
  const download=url.searchParams.get('download')==='1';
  const issuanceId = url.searchParams.get('issuance');
  const frozenRender = getFrozenStarkRender(request);
  if (!frozenRender && isStarkQuoteIssuanceToken(token)) {
    const admin = createAdminSupabaseClient();
    if (!admin) return NextResponse.json({error:'Quote service is unavailable.'},{status:503});
    try {
      const issued = await readStarkQuotePdf(admin, {quoteId, token});
      return issued ? quotePdfResponse(issued.bytes, quoteId, download) : NextResponse.json({error:'Quote link not found.'},{status:404});
    } catch {
      return NextResponse.json({error:'Issued quotation could not be loaded.'},{status:503});
    }
  }

  let workspace:any=null;
  let organizationId:string|null=null;
  let db:any=null;

  if (frozenRender) {
    if (frozenRender.source.quote.id !== quoteId) return NextResponse.json({error:'Quote not found.'},{status:404});
    organizationId = String(frozenRender.source.quote.organization_id ?? '');
    db = frozenRender.admin;
  } else if(token){
    const admin=createAdminSupabaseClient() as any;
    if(!admin) return NextResponse.json({error:'Quote service is not configured.'},{status:500});
    const {data:publicQuote,error:publicError}=await admin.from('quotes')
      .select('id,organization_id,industry_metadata')
      .eq('id',quoteId)
      .contains('industry_metadata',{customer_review_token:token})
      .maybeSingle();
    if(publicError||!publicQuote?.id) return NextResponse.json({error:'Quote link not found.'},{status:404});
    organizationId=publicQuote.organization_id;
    db=admin;
  }else{
    workspace=await requireWorkspace();
    organizationId=workspace.organization?.id??null;
    if(!organizationId) return NextResponse.json({ error: 'Workspace not found.' }, { status: 403 });
    db=(await createClient()) as any;
  }

  if (!organizationId) return NextResponse.json({ error: 'Workspace not found.' }, { status: 403 });
  const resolvedOrganizationId=organizationId;
  const { data: quote, error } = frozenRender ? {data:frozenRender.source.quote,error:null} : await db.from('quotes').select('id, organization_id, quote_number, status, lead_id, created_by, current_version_id, sent_version_id, accepted_version_id, currency, display_currency, updated_at, created_at, valid_until, pricing_basis, destination_port, market_id, country_id, freight_profile_id, approval_required, approved_at, notes_customer, industry_metadata').eq('organization_id', resolvedOrganizationId).eq('id', quoteId).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!quote?.id) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 });
  const proofEstimate = resolvedOrganizationId === STARK_PACKMATE_ID && quote.industry_metadata?.estimate_kind === STARK_PROOF_ESTIMATE;
  if (proofEstimate && (token || frozenRender)) return NextResponse.json({error:'Proofing estimates are private drafts.'},{status:403});


  if (!token && !frozenRender && issuanceId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issuanceId)) {
    const admin = createAdminSupabaseClient();
    if (!admin) return NextResponse.json({error:'Quote service is unavailable.'},{status:503});
    try {
      const issued = await readStarkQuotePdf(admin, { quoteId, organizationId:resolvedOrganizationId, issuanceId });
      return issued ? quotePdfResponse(issued.bytes, String(quote.quote_number ?? quoteId), download) : NextResponse.json({error:'Quote version not found.'},{status:404});
    } catch {
      return NextResponse.json({error:'Issued quotation could not be loaded.'},{status:503});
    }
  }
  const finalizedVersionId = quote.accepted_version_id ?? quote.sent_version_id;
  if (!token && !frozenRender && finalizedVersionId && useStarkReference(resolvedOrganizationId, undefined, true)) {
    const admin = createAdminSupabaseClient();
    if (!admin) return NextResponse.json({error:'Quote service is unavailable.'},{status:503});
    try {
      const issued = await readLatestStarkQuotePdf(admin, {quoteId, organizationId:resolvedOrganizationId, quoteVersionId:String(finalizedVersionId)});
      if (issued) return quotePdfResponse(issued.bytes, String(quote.quote_number ?? quoteId), download);
    } catch {
      return NextResponse.json({error:'Issued quotation could not be loaded.'},{status:503});
    }
  }
  const referenceLayout = !token && useStarkReference(resolvedOrganizationId, quote.status, Boolean(frozenRender));

  // Never generate a customer PDF for a Quick Quote draft awaiting governed reprice.
  const {data:quickPending,error:quickPendingError}=frozenRender ? {data:frozenRender.source.lines,error:null} : await db.from('quote_line_items')
    .select('id,input_snapshot_json,unit_price').eq('quote_id',quote.id);
  if(quickPendingError) return NextResponse.json({error:'Unable to validate quote pricing.'},{status:503});
  if((quickPending??[]).some((line:any)=>line.input_snapshot_json?.source==='quick_quote_pending_reprice'
    || (line.input_snapshot_json?.internal_estimate_id && !(Number(line.unit_price)>0))))
    return NextResponse.json({error:'Quick Quote draft requires validated pricing before PDF export.'},{status:409});

  const { data: leadRow } = await db.from('leads').select('id, company_name, contact_name, email, phone, country, owner_user_id, industry_metadata').eq('organization_id', resolvedOrganizationId).eq('id', quote.lead_id).maybeSingle();
  const { data: quoteVersion } = frozenRender ? {data:frozenRender.source.version} : quote.current_version_id
    ? await db.from('quote_versions').select('id,valid_until,pricing_basis,customer_message,sent_by,created_by,created_at').eq('quote_id',quote.id).eq('id',quote.current_version_id).maybeSingle()
    : { data: null };
  const leadOwnerUserId = quote.created_by ?? quoteVersion?.created_by ?? leadRow?.owner_user_id ?? null;
  const { data: leadOwnerProfile } = leadOwnerUserId
    ? await db.from('profiles').select('id,full_name,email,avatar_url').eq('id', leadOwnerUserId).maybeSingle()
    : { data: null };

  const countryPromise = quote.country_id
    ? db.from('countries').select('id, name, market_id, default_port_of_loading').eq('organization_id', resolvedOrganizationId).eq('id', quote.country_id).maybeSingle()
    : leadRow?.country
      ? db.from('countries').select('id, name, market_id, default_port_of_loading').eq('organization_id', resolvedOrganizationId).ilike('name', leadRow.country).maybeSingle()
      : Promise.resolve({ data: null });

  const [{ data: items, error: itemsError }, { data: org }, { data: country }, { data: freight }] = await Promise.all([
    frozenRender ? Promise.resolve({data:frozenRender.source.lines,error:null}) : db.from('quote_line_items').select('id, product_id, product_variant_id, quantity, unit_price, currency, catalog_price_amount, is_price_overridden, override_reason, notes, line_type, input_snapshot_json, pricing_breakdown_json, calculation_version, packaging_family_id, packaging_product_variation_id, packaging_size_profile_v5_id').eq('quote_id', quote.id).order('created_at', { ascending: true }),
    db.from('organizations').select('id, name, legal_name, logo_storage_path, registered_address, city, postal_code, headquarters_country, website, contact_email, tax_id, quote_terms_conditions, default_currency, contact_phone').eq('id', organizationId).maybeSingle(),
    countryPromise,
    quote.freight_profile_id ? db.from('freight_profiles').select('id, destination_port, notes').eq('organization_id', resolvedOrganizationId).eq('id', quote.freight_profile_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  if (referenceLayout && itemsError) return NextResponse.json({error:'Unable to validate quotation lines.'},{status:503});
  const marketId = quote.market_id ?? country?.market_id ?? null;
  const { data: market } = marketId ? await db.from('markets').select('id, name').eq('organization_id', resolvedOrganizationId).eq('id', marketId).maybeSingle() : { data: null };
  const allLines=(items??[]) as any[];
  // Zero-price lead inquiry placeholders were never selected as customer quote lines.
  const lines=allLines.filter((line:any)=>
    !(line.input_snapshot_json?.source==='lead_requirement' && num(line.unit_price)<=0)
  );
  const productIds = Array.from(new Set(lines.map((line) => line.product_id).filter(Boolean)));
  const packagingFamilyIds = Array.from(new Set(lines.map((line) => line.packaging_family_id).filter(Boolean)));
  const packagingVariationIds = Array.from(new Set(lines.map((line) => line.packaging_product_variation_id).filter(Boolean)));
  const sizeProfileIds = Array.from(new Set(lines.map((line) => line.packaging_size_profile_v5_id ?? line.input_snapshot_json?.input?.size_profile_id).filter(Boolean)));
  const constructionIds = Array.from(new Set(lines.map((line) => line.input_snapshot_json?.input?.construction_id ?? line.input_snapshot_json?.construction_id).filter(Boolean)));
  const [{ data: products }, { data: variants }, { data: packagingFamilies }, { data: packagingVariations }, {data: sizeProfiles}, {data: constructions}] = await Promise.all([
    productIds.length ? db.from('products').select('id, name, sku, sku_code, hsn_code'+(referenceLayout?', hsn_review_status':'')).eq('organization_id', resolvedOrganizationId).in('id', productIds) : Promise.resolve({ data: [] }),
    productIds.length ? db.from('product_variants').select('id, product_id, name, sku_code, hsn_code'+(referenceLayout?', hsn_review_status':'')).in('product_id', productIds) : Promise.resolve({ data: [] }),
    packagingFamilyIds.length ? db.from('packaging_service_families').select('id,name').eq('organization_id',resolvedOrganizationId).in('id',packagingFamilyIds) : Promise.resolve({data:[]}),
    packagingVariationIds.length ? db.from('packaging_product_variations').select('id,name,dimension_label,width_mm,height_mm,bottom_gusset_each_mm,sku_code,metadata').eq('organization_id',resolvedOrganizationId).in('id',packagingVariationIds) : Promise.resolve({data:[]}),
    sizeProfileIds.length ? db.from('packaging_size_profiles_v5').select('id,name,width_mm,height_mm,bottom_gusset_each_mm').eq('organization_id',resolvedOrganizationId).in('id',sizeProfileIds) : Promise.resolve({data:[]}),
    constructionIds.length ? db.from('packaging_constructions_v5').select('id,name,finish_type,barrier_type,sealant_code,layer_count').eq('organization_id',resolvedOrganizationId).in('id',constructionIds) : Promise.resolve({data:[]}),
  ]);

  const productMap = new Map((products ?? []).map((product: any) => [product.id, product]));
  const variantMap = new Map((variants ?? []).map((variant: any) => [variant.id, variant]));
  const familyMap = new Map((packagingFamilies ?? []).map((entry: any) => [String(entry.id),entry]));
  const packagingVariationMap = new Map((packagingVariations ?? []).map((entry: any) => [String(entry.id),entry]));
  const sizeProfileMap = new Map((sizeProfiles ?? []).map((entry:any)=>[String(entry.id),entry]));
  const constructionMap = new Map((constructions ?? []).map((entry:any)=>[String(entry.id),entry]));
  const quoteBase = quoteBasis(quote.pricing_basis);
  const currency = String(quote.display_currency ?? quote.currency ?? org?.default_currency ?? 'USD').toUpperCase();
  // Missing buyer country is common for Stark domestic leads; do not infer export terms
  // from the legacy quote pricing_basis default. A specified non-India country or export
  // destination explicitly keeps the export template.
  const buyerCountry = String(country?.name ?? leadRow?.country ?? '').trim().toLowerCase();
  const domesticQuote = isStarkPackmateOrganization(org) &&
    (buyerCountry === 'india' || buyerCountry === 'in' ||
      (!buyerCountry && currency === 'INR' && !quote.destination_port && !quote.country_id));
  const displayBasis = domesticQuote ? 'Direct' : quoteBase;
  const logoImage = await loadOrganizationLogo(db, resolvedOrganizationId, org, referenceLayout ? 'quote' : 'workspace');
  const isStarkLogoQuote=isStarkPackmateOrganization(org);
  const shareToken=String(quote.industry_metadata?.customer_review_token??'').trim();
  let reviewQrImage:PdfImage|null=null;
  let secureReviewUrl: string | undefined;
  // A redesigned draft is not an issued document, even if its quote retains an old token.
  if((referenceLayout && frozenRender) || (!referenceLayout && isStarkLogoQuote && shareToken.length>=32)){
    const reviewOrigin = referenceLayout ? resolveStarkReviewOrigin(url.origin) : url.origin;
    const reviewUrl=frozenRender?.reviewUrl ?? `${reviewOrigin}/quote-review/${encodeURIComponent(shareToken)}`;
    secureReviewUrl = reviewUrl;
    try{
      reviewQrImage=parsePdfImage(await QRCode.toBuffer(reviewUrl,{type:'png',margin:referenceLayout ? 4 : 1,width:referenceLayout ? 512 : 256,errorCorrectionLevel:'M'}),'image/png');
    }catch{reviewQrImage=null;}
    if (frozenRender && !reviewQrImage) return NextResponse.json({error:'Unable to create the online quotation QR.'},{status:503});
  }
  const { data: optionalCharges, error: chargesError } = frozenRender ? {data:frozenRender.source.charges,error:null} : await db.from('quote_optional_charges').select('charge_type, label, amount, currency').eq('organization_id', resolvedOrganizationId).eq('quote_id', quote.id);

  if (referenceLayout && chargesError) return NextResponse.json({error:'Unable to validate quotation charges.'},{status:503});

  const v5TaxTotal = lines.reduce((sum, line) => sum + quoteLineGst(line,resolvedOrganizationId), 0);

  const starkIdentities = referenceLayout ? lines.map((line) => {
    const family: any = familyMap.get(String(line.packaging_family_id ?? line.input_snapshot_json?.family_id ?? ''));
    const size = sizeProfileMap.get(String(line.packaging_size_profile_v5_id ?? line.input_snapshot_json?.input?.size_profile_id ?? ''))
      ?? packagingVariationMap.get(String(line.packaging_product_variation_id ?? ''));
    return resolveStarkPackagingIdentity(line, family?.name, size);
  }) : [];
  const {codes: reviewedHsn, available: hsnRegistryAvailable} = await readStarkHsnReviews(starkIdentities.flatMap(identity=>identity?[identity.key]:[]), frozenRender?.admin.from('stark_packaging_hsn_reviews'));
  if (frozenRender && !hsnRegistryAvailable) return NextResponse.json({error:'Unable to verify packaging HSN. Please try again.',code:'HSN_REGISTRY_UNAVAILABLE'},{status:503});

  const rows: PdfRow[] = lines.map((line, lineIndex) => {
    if (proofEstimate && isStarkProofServiceLine(line)) {
      const snapshot = line.input_snapshot_json;
      const qty = num(line.quantity);
      const price = num(line.unit_price);
      return { sku: '', product: text(snapshot.product_name, 'Proofing service'), itemCode: '', hsn: '',
        referenceDetails: [text(snapshot.service_details,'')].filter(Boolean), qty,
        basis: text(snapshot.service_unit), casePrice: price, total: qty * price };
    }
    if (line.line_type === 'packaging') {
      const qty = num(line.quantity, 1);
      const view=resolveFrameQuotePresentation(line);
      const unitPrice = num(line.unit_price);
      const snapshot = line.input_snapshot_json ?? {};
      const input = snapshot.input ?? {};
      const family: any = familyMap.get(String(line.packaging_family_id ?? snapshot.family_id ?? '')) ?? {};
      const variation: any = packagingVariationMap.get(String(line.packaging_product_variation_id ?? '')) ?? {};
      const product: any = productMap.get(line.product_id) ?? {};
      const sizeProfile:any = sizeProfileMap.get(String(line.packaging_size_profile_v5_id ?? input.size_profile_id ?? '')) ?? {};
      const construction:any = constructionMap.get(String(input.construction_id ?? snapshot.construction_id ?? '')) ?? {};
      const customSize = input.custom_size;
      const customWidth = Number(customSize?.width_mm ?? 0);
      const customHeight = Number(customSize?.height_mm ?? 0);
      const customGusset = Number(customSize?.bottom_gusset_each_mm ?? 0);
      const savedCustomLabel = customWidth > 0 && customHeight > 0 && (customGusset > 0 || referenceLayout)
        ? `${customWidth} × ${customHeight} mm${customGusset > 0 ? ` · BG ${customGusset}+${customGusset}` : ''}`
        : null;
      const size = text((referenceLayout ? snapshot.dimensions_text : undefined) ?? savedCustomLabel ?? sizeProfile.name ?? (sizeProfile.width_mm && sizeProfile.height_mm ? [sizeProfile.width_mm,sizeProfile.height_mm,sizeProfile.bottom_gusset_each_mm].filter(Boolean).join(' x ')+' mm':null) ?? variation.dimension_label ?? input.dimension_label ?? snapshot.dimension_label ??
        (input.width_mm && input.height_mm ? [input.width_mm,input.height_mm,input.bottom_gusset_each_mm].filter(Boolean).join(' x ') + ' mm' : null),'');
      const pricedConstruction = line.pricing_breakdown_json?.construction ?? {};
      const labelSpec = snapshot.calculation_engine_key==='label_workbook_v5' ? text(snapshot.result?.specification ?? line.pricing_breakdown_json?.specification ?? (line.notes ? String(line.notes).split(' · ')[0] : ''),'') : '';
      const constructionName = text(labelSpec || pricedConstruction.name || construction.name || input.substrate || input.construction || input.material_construction || snapshot.substrate || snapshot.construction || snapshot.spec_summary,'');
      const structureLabel = text(pricedConstruction.structure_label ?? '', '');
      const productName = text(product.name ?? variation.name ?? snapshot.product_name ?? family.name ?? (referenceLayout ? snapshot.family_name : undefined),'Packaging item');
      const details = [family.name ? 'Family: ' + family.name : '', size ? 'Size: ' + size : ''].filter(Boolean).join(' | ');
      const technical = [
        constructionName ? 'Construction: ' + constructionName : (structureLabel ? 'Structure: ' + structureLabel : ''),
        (construction.finish_type ?? pricedConstruction.finish_type) ? 'Finish: ' + humanize(construction.finish_type ?? pricedConstruction.finish_type) : '',
        input.supply_form ? 'Form: ' + humanize(input.supply_form) : '',
        (input.print ?? input.print_colors) ? 'Print: ' + text(input.print ?? input.print_colors, '') : '',
      ].filter(Boolean).join(' | ');
      const detailLine = [
        (construction.finish_type ?? pricedConstruction.finish_type) ? 'Finish: ' + humanize(construction.finish_type ?? pricedConstruction.finish_type) : '',
        input.supply_form ? 'Form: ' + humanize(input.supply_form) : '',
        (input.print ?? input.print_colors) ? 'Print: ' + text(input.print ?? input.print_colors, '') : '',
      ].filter(Boolean).join(' | ');
      const variant: any = variantMap.get(line.product_variant_id) ?? {};
      const skuCount = num(input.sku_count ?? input.design_count ?? snapshot.sku_count, 0);
      const qtyPerSku = num(input.quantity_per_sku ?? input.qty_per_sku ?? snapshot.quantity_per_sku, 0);
      const referenceDetails = [
        [skuCount > 0 ? 'SKU - ' + skuCount : '', qtyPerSku > 0 ? 'Qty per SKU - ' + qtyPerSku.toLocaleString('en-IN') : ''].filter(Boolean).join(' | '),
        ...Array.from(new Set([constructionName, structureLabel].filter(Boolean))),
        detailLine,
        snapshot.source === 'manual_packaging_price' ? text(snapshot.notes, '') : '',
      ].filter(Boolean);
      const identity = starkIdentities[lineIndex];
      const savedItemCodes = [snapshot.item_code, variant.sku_code, variation.sku_code, product.sku_code, product.sku];
      const savedHsnCodes = [snapshot.hsn_code, snapshot.hsn_sac, variation.metadata?.hsn_code, variant.hsn_code, product.hsn_code];
      const itemCode = savedItemCodes.map(value=>text(value,'')).find(Boolean) || '';
      const hsn = referenceLayout
        ? resolveVerifiedStarkPackagingHsn(identity,identity && reviewedHsn.get(identity.key),
          line.product_variant_id ? (variant.product_id === line.product_id ? variant : null) : product)
        : savedHsnCodes.map(value=>text(value,'')).find(Boolean) || '';
      const { estimatedOutputLabel } = packagingQuantityDisplay({
        unit: view.unit, quantity: view.displayQuantity, estimatedUnits: view.productionQuantity,
        supplyForm: input.supply_form, currency,
      });
      return { sku: text(product.sku_code ?? product.sku,'PKG'), product: productName, itemCode, hsn, estimatedOutputLabel,
        referenceDetails, family: text(family.name,''), size, construction: constructionName || structureLabel, detailLine, specification: details, specification2: technical, qty: view.isFrame?view.displayQuantity:qty, basis:view.isFrame?(view.unit==='kg'?'kg':'pcs'):'pcs', casePrice:view.isFrame?view.displayPrice:unitPrice, total:qty*unitPrice };
    }
    const product: any = productMap.get(line.product_id) ?? {};
    const variant: any = variantMap.get(line.product_variant_id) ?? {};
    const unitPrice = num(line.unit_price ?? line.catalog_price_amount);
    return { sku: text(variant.sku_code ?? product.sku_code ?? product.sku), itemCode: text(variant.sku_code ?? product.sku_code ?? product.sku, ''), hsn: text(variant.hsn_code ?? product.hsn_code, ''), referenceDetails: [], product: text(product.name ?? variant.name, 'Catalog line'), qty: num(line.quantity, 1), basis: displayBasis, casePrice: unitPrice, total: num(line.quantity, 1) * unitPrice };
  });
  // A missing HSN is blank on a quotation. The frozen package path still
  // requires normal pricing approval and publication checks before issuing.
  if (referenceLayout) {
    const missing = starkIdentities.flatMap((identity,index)=>identity && !rows[index].itemCode ? [identity] : []);
    try {
      const allocated = await allocateStarkItemCodes(missing,frozenRender?.admin);
      starkIdentities.forEach((identity,index)=>{
        if (!identity) return;
        const row=rows[index], line=lines[index];
        row.itemCode ||= allocated.get(identity.key);
        if (frozenRender?.itemCodes && typeof line.id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(line.id))
          frozenRender.itemCodes[line.id]={itemCode:row.itemCode||'',hsn:row.hsn||''};
      });
    } catch {
      return NextResponse.json({error:'Could not assign packaging item numbers.'},{status:503});
    }
    if (frozenRender && rows.some((row,index)=>lines[index].line_type==='packaging'&&!row.itemCode))
      return NextResponse.json({error:'Save the packaging size before sharing this quote.'},{status:409});
  }

  for (const charge of (referenceLayout ? [] : optionalCharges ?? []) as any[]) {
    const amount = num(charge.amount);
    if (amount > 0) rows.push({ sku: '—', product: text(charge.label, 'Additional charge'), qty: 1, basis: displayBasis, casePrice: amount, total: amount });
  }

  const volumeSuggestions = lines
    .filter((line) => line.line_type === 'packaging' && Number(line.calculation_version) === 5 && (!resolveFrameQuotePresentation(line).isFrame || resolveFrameQuotePresentation(line).unit==='pcs'))
    .flatMap((line) => {
      const lineIndex = lines.indexOf(line);
      const suggestions = customerVolumeSuggestions(
        line.quantity,
        line.unit_price,
        Array.isArray(line.pricing_breakdown_json?.suggested_quantities) ? line.pricing_breakdown_json.suggested_quantities : [],
        3,
      );
      if (!suggestions.length) return [];
      const prefix = lines.filter((item) => item.line_type === 'packaging' && Number(item.calculation_version) === 5).length > 1
        ? `Item ${lineIndex + 1}: `
        : '';
      const summary = suggestions.map((item: any) => `${Number(item.quantity).toLocaleString()} pcs @ ${money(item.unit_price, currency)}/pc · ${money(item.product_total, currency)} order${item.price_per_kg!=null?` · ${money(item.price_per_kg, currency)}/kg`:''} (${Number(item.savings_pct).toFixed(1)}% lower/pc)`).join(' | ');
      return [`${prefix}${summary}`];
    });

  const volumeMatrix=rows.filter(row=>row.product&&Number(row.qty)>0).slice(0,4).map((row)=>{
    const line=lines.find(l=>l.line_type==='packaging'&&Math.abs(Number(l.quantity)*Number(l.unit_price)-row.total)<0.05);
    const view=line?resolveFrameQuotePresentation(line):null;
    const unit=view?.isFrame&&view.unit==='kg'?'kg':'pcs';
    const existing=line&&unit==='pcs'?customerVolumeSuggestions(line.quantity,line.unit_price,Array.isArray(line.pricing_breakdown_json?.suggested_quantities)?line.pricing_breakdown_json.suggested_quantities:[],3):[];
    const baseQty=unit==='kg'?(view?.displayQuantity??row.qty):row.qty;
    const options=existing.length?existing.map(o=>({quantity:o.quantity,price:o.unit_price,saving:o.savings_pct})):
      [2,3,5].map(m=>({quantity:Math.ceil(Number(baseQty)*m)}));
    return {product:unit==='kg' && /3 side seal pouches/i.test(row.product)?'3 Side Seal - Roll Form':row.product,unit,options};
  });
  const currentCustomerMessage = text(quoteVersion?.customer_message, '');
  const isStark = isStarkPackmateOrganization(org);
  const starkTerms = isStark ? readStarkCommercialTerms(currentCustomerMessage) : null;
  const paymentTerms = (starkTerms ? starkTerms.payment : commercialValue(currentCustomerMessage, 'Payment terms')) ||
    (isStark && domesticQuote ? STARK_DEFAULT_PAYMENT_TERMS : '');
  const leadTime = commercialValue(currentCustomerMessage, 'Lead time') || (isStark && domesticQuote ? '15 working days after advance payment, final artwork approval and technical inputs' : '');
  const freightSelection = starkTerms?.freight || '';
  const deliveryTerms = [
    starkTerms ? (freightSelection === 'Customer pickup' || starkTerms.shipping === STARK_SHIPPING_SAME_AS_BILLING ? '' : starkTerms.shipping) : commercialValue(currentCustomerMessage, 'Delivery'),
    freightSelection === 'Customer pickup' ? 'Customer pickup' : commercialValue(currentCustomerMessage, 'Dispatch'),
    freightSelection === 'Included' ? 'Freight included' : '',
  ].filter(Boolean).join(' - ');
  const taxNote = commercialValue(currentCustomerMessage, 'Tax') || commercialValue(currentCustomerMessage, 'GST') || (domesticQuote ? 'GST as shown' : '');

  const legacyData: PdfData = {
    quoteNo: `Quote ${quote.quote_number ?? quote.id.slice(0, 8)}`,
    org: { ...(org ?? { name: workspace?.organization?.name ?? 'Seller' }), contact_email: text(leadOwnerProfile?.email, org?.contact_email ?? '') },
    buyer: leadRow ?? {},
    market: text(market?.name),
    destination: text(country?.name ?? leadRow?.country),
    place: text(quote.destination_port ?? freight?.destination_port ?? country?.default_port_of_loading, 'Confirm place before sending'),
    basis: displayBasis,
    domesticQuote,
    currency,
    quoteDate: dateText(quote.updated_at ?? quote.created_at),
    validUntil: dateText(quoteVersion?.valid_until ?? quote.valid_until),
    paymentTerms,
    leadTime,
    deliveryTerms,
    taxNote,
    terms: text(org?.quote_terms_conditions ?? quote.notes_customer, 'Prices are subject to validity, Incoterms basis, final order confirmation, agreed payment terms, and buyer destination charges unless included.'),
    rows,
    volumeSuggestions,
    volumeMatrix,
    taxTotal: v5TaxTotal,
    taxLabel: v5TaxTotal > 0 ? 'GST' : undefined,
    logoImage,
    reviewQrImage,
    salesRepresentative: leadOwnerProfile ? {name:String(leadOwnerProfile.full_name??''),email:String(leadOwnerProfile.email??'')} : undefined,
    includeStarkPolicy: isStark,
  };
  let bytes: Buffer;
  if (referenceLayout) {
    if (!org || !lines.length) return NextResponse.json({error:'A quotation needs a seller and at least one priced line.'},{status:409});
    try {
      // Issuance must use the snapshot's commercial rows, not current mutable
      // data. Drafts read the same freight add-on from the current version.
      const draftFreight = !frozenRender && quoteVersion?.id
        ? await db.from('quote_version_line_items').select('freight_add_on_usd').eq('quote_version_id', quoteVersion.id).neq('freight_add_on_usd', 0).limit(1)
        : null;
      const freightNote = starkFreightNote({
        customerMessage: currentCustomerMessage,
        pricingBasis: quoteVersion?.pricing_basis ?? quote.pricing_basis,
        charges: optionalCharges ?? [],
        versionLines: frozenRender?.source.versionLines ?? (draftFreight?.error ? null : draftFreight?.data ?? []),
      });
      const reference = await buildStarkReferenceData({
        quote, quoteVersion, db, org, leadRow, creatorProfile: leadOwnerProfile,
        rows, lines, charges: optionalCharges ?? [], tax: v5TaxTotal, logoImage,
        reviewQrImage, frozen: Boolean(frozenRender), secureReviewUrl, currency, currentCustomerMessage,
        volumeSuggestions, leadTime, paymentTerms, deliveryTerms, freightNote,
        exportDestination: domesticQuote ? '' : text(quote.destination_port ?? freight?.destination_port,''),
      });
      bytes = renderStarkReferencePdf(reference);
    } catch (error) {
      console.error('Stark quote PDF could not reconcile verified inputs', error instanceof Error ? error.message : 'unknown error');
      return NextResponse.json({error:'Unable to render quotation. Check pricing currency, totals, and quotation settings.'},{status:409});
    }
  } else {
    bytes = buildPdf(legacyData);
  }

  if(!token && !frozenRender && !proofEstimate){
    await db.from('documents').upsert({
      organization_id: resolvedOrganizationId,
      related_entity: 'quote',
      related_id: quote.id,
      file_name: `quote-${quote.quote_number ?? quote.id.slice(0, 8)}.pdf`,
      file_url: `/api/quotes/${quote.id}/pdf`,
      doc_type: 'quote_pdf',
      uploaded_by: workspace.user?.id ?? null,
      uploaded_at: quote.updated_at ?? quote.created_at ?? new Date().toISOString(),
      version: 1,
      status: docStatus(quote),
      linked_quote_id: quote.id,
    }, { onConflict: 'organization_id,related_entity,related_id,file_name' }).then(() => null);
  }


  return quotePdfResponse(bytes, String(quote.quote_number ?? quote.id.slice(0, 8)), download);
}

function quotePdfResponse(bytes: Uint8Array, quoteNumber: string, download: boolean) {
  const fileName = 'quotation-' + quoteNumber.replace(/[^A-Za-z0-9._-]/g, '-') + '.pdf';
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': (download ? 'attachment' : 'inline') + '; filename="' + fileName + '"',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
