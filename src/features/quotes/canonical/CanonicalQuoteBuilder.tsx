import { getCurrentWorkspace } from '@/lib/workspace/auth';
import { canUseStarkChatProductionPilot } from '@/features/setu-chat/pilot';
import { packagingQuantityDisplay } from '@/features/quotes/logic/packaging-quantity-display';
import { resolveFrameQuotePresentation } from '@/lib/packaging-pricing-v5/customer-quote-unit';
import StarkPackagingHsnPanel from './stark-packaging-hsn-panel';
import { quoteLineGst, STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { summarizeStarkQuotePreview, useStarkReference } from '@/lib/quotes/stark-reference-data';
import Link from 'next/link';
import { defaultStarkValidity, starkCommercialDate, starkReviewChecks, STARK_DEFAULT_FREIGHT, STARK_DEFAULT_PAYMENT_TERMS, STARK_FREIGHT_LABELS, STARK_FREIGHT_OPTIONS, STARK_SHIPPING_SAME_AS_BILLING } from '@/lib/quotes/stark-review-readiness';
import { createClient } from '@/lib/supabase/server';
import { getStarkNamedDiscountReview, submitStarkNamedDiscountReview, type StarkNamedDiscountReview } from '@/features/packaging/server/stark-named-discount-actions';
import { isSetuChatDiscountApprovalsEnabled } from '@/features/setu-chat/discount-approval-contract';
import type { LeadProfileData } from '@/lib/queries/leads';
import { createLeadQuoteDraftFromLead } from '@/features/quotes/server/lead-draft-actions';
import QuoteProductRowsClient from './QuoteProductRowsClient';
import PackagingQuoteSection from '@/features/packaging/components/packaging-quote-section';
import TermsDeliveryFields from './terms-delivery-fields';
import QuoteReviewLineActions from './quote-review-line-actions';
import PackagingQuoteShareControls from './packaging-quote-share-controls';
import { saveCanonicalQuoteProducts, saveCanonicalQuotePricing, saveCanonicalQuoteTerms, sendCanonicalQuote, submitCanonicalQuoteApproval } from './actions-stabilized';

type PackagingProp = { enabled: boolean; families: any[]; templates: any[]; charges: any[]; savedSpecs?: any[] } | null;
type Props = { data: LeadProfileData; quoteId?: string | null; step?: string | null; quoteDraftError?: string | null; quoteActionError?: string | null; saved?: string | null; packaging?: PackagingProp; quoteOptionalCharges?: any[]; packagingStudioMode?: boolean };
const TERMINAL = new Set(['accepted', 'rejected', 'expired', 'cancelled', 'declined']);
const STEP_META = [['1', 'Product', 'Add products'], ['2', 'Terms', 'Currency, FX, Pricing Type'], ['3', 'Pricing', 'Discounts, freight'], ['4', 'Review', 'Review quote'], ['5', 'Send Gate', 'Send for approval']] as const;
function title(value?: string | null) { return String(value || 'draft').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()); }
function money(value?: number | null, currency = 'USD') { return typeof value === 'number' && Number.isFinite(value) ? `${currency} ${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'; }
function initials(name?: string | null) { return String(name || 'Lead').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'LD'; }
function sortedQuotes(data: LeadProfileData) { return [...data.quotes].sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || ''))); }
function selectedQuote(data: LeadProfileData, quoteId?: string | null) { const quotes = sortedQuotes(data); return quoteId ? quotes.find((quote) => quote.id === quoteId) || quotes[0] || null : quotes[0] || null; }
function quoteCurrency(data: LeadProfileData, quote: any | null) { return quote?.display_currency || quote?.currency || data.lead?.deal_currency || 'USD'; }
function finalPrice(item: any) { return Number(item.unit_price ?? item.final_unit_price ?? item.catalog_price_amount ?? 0); }
function defaultMoq(item: any) { return Number(item.moq ?? item.quantity ?? 1) || 1; }
function packagingLineItems(quote: any | null) {
  // Inquiry requirements are lead context, not quoted products.
  // Legacy draft seeding must never turn a zero-price requirement into a customer offer.
  return (quote?.lineItems ?? []).filter((item:any) =>
    item.line_type === 'packaging' &&
    !(item.input_snapshot_json?.source === 'lead_requirement' && Number(item.unit_price ?? 0) <= 0)
  );
}
function lineItems(quote: any | null, data: LeadProfileData) {
  const allLines = quote?.lineItems ?? [];
  const productLines = allLines.filter((item: any) => (item.line_type ?? 'product') !== 'packaging');
  if (productLines.length) return productLines;
  // S27-STARK-RETEST-02 fix: only synthesize a preview product line from the
  // lead's mapped-interest products when the quote is genuinely empty. Once
  // it already has real packaging line content, injecting a synthetic
  // $0.00 "product" line here corrupted the total (mixed currencies summed
  // together and mislabeled) and permanently tripped the approval gate
  // (lineApprovalRequired flags any price <= 0 line as needing approval).
  const hasPackagingLines = allLines.some((item: any) => (item.line_type ?? 'product') === 'packaging');
  if (hasPackagingLines) return [];
  return data.linkedProducts.slice(0, 4).map((product: any) => ({ id: `seed-${product.id}`, product_id: product.id, quantity: 1, unit_price: null, currency: quoteCurrency(data, quote), notes: '', pack_label: 'Case' }));
}
function optionalChargeTotal(quote: any | null) { return (quote?.optionalCharges ?? []).reduce((sum: number, item: any) => sum + Math.max(0, Number(item.amount ?? 0)), 0); }
function pricingV5TaxTotal(quote: any | null) { return packagingLineItems(quote).reduce((sum: number, item: any) => sum + quoteLineGst(item, quote?.organization_id), 0); }
function quoteSubtotal(quote: any | null, data: LeadProfileData) { return lineItems(quote, data).reduce((sum: number, item: any) => sum + defaultMoq(item) * finalPrice(item), 0) + packagingLineItems(quote).reduce((sum: number, item: any) => sum + defaultMoq(item) * finalPrice(item), 0) + optionalChargeTotal(quote); }
function quoteTotal(quote: any | null, data: LeadProfileData) {
  const tax = pricingV5TaxTotal(quote);
  if (quote && useStarkReference(quote.organization_id, quote.status)) {
    const savedLines = (quote.lineItems ?? []).filter((line: any) =>
      !(line.input_snapshot_json?.source === 'lead_requirement' && Number(line.unit_price ?? 0) <= 0));
    return summarizeStarkQuotePreview(quoteCurrency(data, quote), savedLines, quote.optionalCharges ?? [], tax)?.net ?? Number.NaN;
  }
  return quoteSubtotal(quote, data) + tax;
}
function lineApprovalRequired(item: any) { const price = finalPrice(item); const meta = item.calculation_meta || {}; return price <= 0 || item.override_status === 'approval_required' || meta.approval_required === true || Boolean(item.is_price_overridden || item.is_overridden); }
function starkDiscountApprovalRequired(quote: any | null) {
  return quote?.organization_id === STARK_PACKMATE_ID && packagingLineItems(quote).some(
    (item: any) => item.pricing_breakdown_json?.price_adjustment?.approval_required === true);
}
function quoteNeedsApproval(quote: any | null, data: LeadProfileData) { return Boolean(quote?.approval_required) || lineItems(quote, data).some((item: any) => lineApprovalRequired(item)) || (starkDiscountApprovalRequired(quote) && quote?.namedDiscountReview?.status!=='approved') || ['required','pending','rejected','blocked'].includes(quote?.namedDiscountReview?.status); }
function HiddenQuoteFields({ data, quote, approvalRequired }: { data: LeadProfileData; quote: any; approvalRequired?: boolean }) { return <><input type="hidden" name="lead_id" value={data.lead!.id} /><input type="hidden" name="quote_id" value={quote.id} /><input type="hidden" name="quote_currency" value={quoteCurrency(data, quote)} />{typeof approvalRequired === 'boolean' ? <input type="hidden" name="approval_required" value={approvalRequired ? 'true' : 'false'} /> : null}</>; }
function QuoteDraftForm({ leadId, sourceQuoteId, label }: { leadId: string; sourceQuoteId?: string | null; label: string }) { return <form action={createLeadQuoteDraftFromLead}><input type="hidden" name="lead_id" value={leadId} />{sourceQuoteId ? <input type="hidden" name="source_quote_id" value={sourceQuoteId} /> : null}{sourceQuoteId ? <input type="hidden" name="force_new" value="true" /> : null}<button className="inline-flex h-12 items-center justify-center rounded-2xl bg-blue-600 px-5 text-sm font-black text-white shadow-sm">{label}</button></form>; }
function productOptions(data: LeadProfileData) { const products = [...(data.products as any[]), ...(data.linkedProducts as any[])]; const productMap = new Map(products.filter((p: any) => p?.id).map((p: any) => [p.id, p])); const rules = data.pricingRules as any[]; const priceFor = (productId?: string | null, variantId?: string | null) => { const r = rules.find((rule: any) => rule.product_id === productId && (rule.product_variant_id === variantId || (!rule.product_variant_id && !variantId))) ?? rules.find((rule: any) => rule.product_id === productId && !rule.product_variant_id) ?? null; const casePrice = Number(r?.fob_usd_per_case ?? r?.fob_usd ?? r?.ex_factory_usd_per_case ?? r?.ex_factory_usd ?? 0) || null; const unitPrice = Number(r?.fob_usd_per_unit ?? r?.ex_factory_usd_per_unit ?? 0) || null; return { r, casePrice, unitPrice }; }; const variants = (data.variants as any[]).filter((v: any) => v?.product_id && productMap.has(v.product_id)); const variantRows = variants.map((v: any) => { const p: any = productMap.get(v.product_id); const priced = priceFor(p.id, v.id); const units = Number(v.units_per_case ?? 0) || null; const pack = v.pack_label || p.pack_size || 'Case'; return { productId: p.id, variantId: v.id, label: [p.name, v.name, pack, v.sku_code || p.sku].filter(Boolean).join(' · '), pack, unit: v.pricing_mode_default || 'Case', currency: 'USD', moq: Number(v.moq_cases ?? v.moq_kg ?? 1) || 1, casePrice: priced.casePrice, unitPrice: priced.unitPrice || (priced.casePrice && units ? priced.casePrice / units : null), basis: priced.r?.pricing_type || 'FOB' }; }); const withVariant = new Set(variantRows.map((row: any) => row.productId)); const productRows = products.filter((p: any) => p?.id && !withVariant.has(p.id)).map((p: any) => { const priced = priceFor(p.id, null); const pack = p.pack_size || 'Case'; return { productId: p.id, variantId: null, label: [p.name, p.sku, pack].filter(Boolean).join(' · '), pack, unit: 'Case', currency: 'USD', moq: Number(p.moq ?? p.minimum_order_quantity ?? 1) || 1, casePrice: priced.casePrice, unitPrice: priced.unitPrice, basis: priced.r?.pricing_type || 'FOB' }; }); return [...variantRows, ...productRows].sort((a: any, b: any) => a.label.localeCompare(b.label)); }
function ProductRows({ data, quote, includePricing = false }: { data: LeadProfileData; quote: any; includePricing?: boolean }) { const rows = [...lineItems(quote, data), ...(includePricing ? [] : Array.from({ length: 2 }, (_, index) => ({ id: `blank-${index}`, product_id: '', product_variant_id: '', quantity: 1, unit_price: null, currency: quoteCurrency(data, quote), notes: '', pack_label: '' })))]; return <QuoteProductRowsClient rows={rows as any[]} options={productOptions(data) as any[]} quoteCurrency={quoteCurrency(data, quote)} includePricing={includePricing} />; }
function Hero({ data, quote }: { data: LeadProfileData; quote: any | null }) { const lead = data.lead!; return <section className="rounded-panel bg-gradient-to-r from-surface-app via-surface-1 to-blue-700 p-4 text-white shadow-sm"><div className="flex flex-wrap items-start justify-between gap-5"><div className="flex gap-4"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-lg font-black">{initials(lead.company_name)}</div><div><div className="flex items-center gap-2"><h1 className="text-2xl font-black tracking-tight">{lead.company_name}</h1><span className="rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-black text-emerald-100">{title(lead.lead_type)}</span></div><p className="mt-2 text-sm font-semibold text-blue-100">{title(lead.lead_type)} · {data.linkedMarkets.map((market) => market.name).join(', ') || lead.country || 'Market'} · {quoteCurrency(data, quote)}</p><div className="mt-3 flex flex-wrap gap-2">{data.linkedProducts.slice(0, 5).map((product) => <span key={product.id} className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.1em]">{product.name}</span>)}</div></div></div><div className="flex flex-col items-end gap-3 text-right"><p className="text-2xl font-black">{data.quotes.length || 0}</p><p className="text-[10px] font-black uppercase tracking-[0.16em] text-blue-100">Quotes on Lead</p><div className="flex gap-2"><Link href={`/leads/${lead.id}`} className="rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-xs font-black">Lead Detail</Link><Link href={quote ? `/orders?quoteId=${quote.id}` : '/orders'} className="rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-xs font-black">Orders</Link></div></div></div></section>; }
function Stepper({ activeStep, locked, leadId, quoteId }: { activeStep: number; locked: boolean; leadId: string; quoteId?: string | null }) { return <section className="rounded-card border border-slate-200 bg-white p-4 shadow-sm"><div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><h2 className="font-black text-slate-950">Quote Builder</h2><span className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-blue-700">{locked ? 'Complete' : 'Continue Builder'}</span></div><p className="text-xs font-semibold text-slate-400">Capture -&gt; Lead -&gt; Quote -&gt; Order</p></div><div className="grid grid-cols-5 gap-2">{STEP_META.map(([num, label, helper]) => { const n = Number(num); const done = locked || n < activeStep; const current = !locked && n === activeStep; const href = `/leads/${leadId}/quote${quoteId ? `?quoteId=${quoteId}&step=${n}` : `?step=${n}`}`; return <Link key={num} href={href} className="text-center"><span className={`mx-auto flex h-10 w-10 items-center justify-center rounded-full text-xs font-black ${done ? 'bg-emerald-600 text-white' : current ? 'bg-slate-950 text-white ring-4 ring-slate-100' : 'border border-slate-200 bg-white text-slate-400'}`}>{done ? '✓' : num}</span><p className={`mt-2 text-[10px] font-black uppercase tracking-[0.12em] ${current ? 'text-slate-950' : done ? 'text-emerald-700' : 'text-slate-400'}`}>{label}</p><p className="text-[11px] font-semibold text-slate-400">{helper}</p></Link>; })}</div></section>; }
function ProductStep({ data, quote, packaging }: { data: LeadProfileData; quote: any; packaging?: PackagingProp }) { return <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]"><div className="space-y-4">{packaging?.enabled ? <PackagingQuoteSection quoteId={quote.id} leadId={data.lead!.id} families={packaging.families} templates={packaging.templates} packagingLines={packagingLineItems(quote)} charges={packaging.charges} currency={quoteCurrency(data, quote)} savedSpecs={packaging.savedSpecs ?? []} /> : null}<form action={saveCanonicalQuoteProducts} className="rounded-card border border-slate-200 bg-white p-4 shadow-sm"><HiddenQuoteFields data={data} quote={quote} /><div className="flex items-center justify-between"><div><h2 className="text-xl font-black text-slate-950">Add Products</h2><p className="text-sm font-semibold text-slate-500">Type to select product, SKU, pack, or variant. MOQ and price list fill immediately.</p></div><input name="quote_currency" defaultValue={quoteCurrency(data, quote)} className="w-32 rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold uppercase" /></div><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[1040px] text-sm"><thead className="text-left text-[10px] font-black uppercase tracking-[0.16em] text-slate-400"><tr><th className="py-3">#</th><th>Product / Variant</th><th>Pack</th><th>MOQ / Qty</th><th>Sell Unit</th><th>Currency</th><th>Notes</th><th>Case Price</th><th>Unit Price</th><th>Line Total</th><th /></tr></thead><tbody><ProductRows data={data} quote={quote} /></tbody></table></div><div className="mt-5 rounded-2xl border border-dashed border-blue-300 bg-blue-50 p-4 text-sm font-black text-blue-700">Products, variants, MOQ, case price, and unit price are captured here before terms.</div><div className="mt-5 flex items-center justify-between"><p className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">Product lines save to the current quote version.</p><button className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-black text-white">Save & Continue to Terms</button></div></form></div><QuoteSide data={data} quote={quote} mode="product" /></section>; }
function TermsStep({ data, quote, packaging, embedded = false }: { data: LeadProfileData; quote: any; packaging?: PackagingProp; embedded?: boolean }) { return <section className={embedded?"grid gap-4":"grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px_260px]"}><form action={saveCanonicalQuoteTerms} className="rounded-card border border-slate-200 bg-white p-4 shadow-sm"><HiddenQuoteFields data={data} quote={quote} />{packaging?.enabled?<input type="hidden" name="commercial_mode" value="packaging_direct" />:null}<p className="text-xs font-black uppercase tracking-[0.16em] text-blue-600">Commercial Terms</p><h2 className="mt-2 text-xl font-black text-slate-950">{packaging?.enabled?'Confirm customer terms':'Set terms before pricing'}</h2><p className="mt-2 text-sm font-semibold text-slate-500">{packaging?.enabled ? 'Confirm payment, delivery, lead time, tax and validity. The pouch price is already calculated from approved packaging pricing.' : 'Currency, FX, Pricing Type, port, validity, and packaging drive final pricing.'}</p><div className="mt-6 grid gap-4 md:grid-cols-2">{packaging?.enabled ? <TermsDeliveryFields stark={quote.organization_id === STARK_PACKMATE_ID} defaultCurrency={quoteCurrency(data, quote)} defaultLeadTime={packagingLineItems(quote)[0]?.pricing_breakdown_json?.lead_time ?? ''} /> : [['port_loading', 'Port of Loading', 'Nhava Sheva (JNPT), India'], ['payment_terms', 'Payment Terms', '30% Advance, 70% Against B/L Copy'], ['lead_time', 'Lead Time', '20 - 25 Days After Order Confirmation'], ['port_discharge', 'Port of Discharge', 'Hamburg, Germany'], ['currency', 'Currency', quoteCurrency(data, quote)], ['packaging', 'Packaging', 'Export cartons / as per product'], ['validity_days', 'Validity Days', '30']].map(([name, label, value]) => <label key={name} className="grid gap-2 text-xs font-black uppercase tracking-[0.12em] text-slate-400">{label}<input name={name} defaultValue={value} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold normal-case tracking-normal text-slate-700" /></label>)}{!packaging?.enabled ? <><label className="grid gap-2 text-xs font-black uppercase tracking-[0.12em] text-slate-400 md:col-span-2">Pricing Type<select name="incoterm" defaultValue="FOB" className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold normal-case tracking-normal text-slate-700"><option value="FOB">FOB</option><option value="ex_factory">EXW / Ex-Factory</option><option value="CIF">CIF</option><option value="CNF">CNF</option><option value="DAP">DAP</option></select></label></> : null}<label className="grid gap-2 text-xs font-black uppercase tracking-[0.12em] text-slate-400 md:col-span-2">Shipment Terms / Notes<textarea name="shipment_notes" defaultValue={packaging?.enabled ? '' : 'Shipment by sea freight. Partial shipments allowed.'} className="min-h-20 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold normal-case tracking-normal text-slate-700" /></label><label className="grid gap-2 text-xs font-black uppercase tracking-[0.12em] text-slate-400 md:col-span-2">Special Notes<textarea name="special_notes" defaultValue="Prices are subject to change without prior notice." className="min-h-20 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold normal-case tracking-normal text-slate-700" /></label></div><div className="mt-5 flex flex-wrap justify-between gap-2">{embedded?<Link href={`/leads/${data.lead!.id}/quote?quoteId=${quote.id}&step=2`} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-black text-slate-700">← Configure & Price</Link>:<Link href={`/leads/${data.lead!.id}/quote?quoteId=${quote.id}&step=1`} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-black text-slate-700">Back to Products</Link>}<div className="flex flex-wrap gap-2"><button className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-black text-blue-700">{embedded?'Save Terms':'Save & Continue to Pricing'}</button>{embedded?<Link href={`/leads/${data.lead!.id}/quote?quoteId=${quote.id}&step=4`} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-black text-white">Continue to Review →</Link>:null}</div></div></form>{embedded?null:<QuoteSide data={data} quote={quote} mode="terms" />}{embedded?null:<GuruCard title="Terms guidance" body={packaging?.enabled ? 'Most Stark orders are domestic — delivery location, dispatch mode, and payment terms are what matter here. Switch to International only for export orders.' : 'Terms come before pricing because FX, Pricing Type, payment, and freight basis determine the final offer.'} />}</section>; }
function PricingStep({ data, quote }: { data: LeadProfileData; quote: any }) { return <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]"><form action={saveCanonicalQuotePricing} className="rounded-card border border-slate-200 bg-white p-4 shadow-sm"><HiddenQuoteFields data={data} quote={quote} /><p className="text-xs font-black uppercase tracking-[0.16em] text-blue-600">Pricing</p><h2 className="mt-2 text-xl font-black text-slate-950">Confirm price list, discount, and freight</h2><div className="mt-3 rounded-2xl border border-blue-100 bg-blue-50 p-3 text-xs font-bold text-blue-800">Product, pack, MOQ, currency, and price list are locked from Product step. Change only discount and freight here.</div><div className="mt-4 rounded-xl bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-900 md:hidden">Swipe sideways to review all pricing columns. Your totals and saved values remain unchanged.</div><div role="region" aria-label="Quote pricing table, scroll horizontally for more columns" tabIndex={0} className="mt-2 max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-slate-200"><table className="w-full min-w-[1240px] text-sm"><thead className="text-left text-[10px] font-black uppercase tracking-[0.16em] text-slate-400"><tr><th>#</th><th>Item</th><th>Pack</th><th>MOQ / Qty</th><th>Sell Unit</th><th>Currency</th><th>Case Price</th><th>Unit Price</th><th>Disc Type</th><th>Discount</th><th>Basis</th><th>Source</th><th>Freight</th><th>Subtotal</th><th /></tr></thead><tbody><ProductRows data={data} quote={quote} includePricing /></tbody></table></div><div className="mt-5 flex justify-between"><Link href={`/leads/${data.lead!.id}/quote?quoteId=${quote.id}&step=2`} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-black text-slate-700">Back to Terms</Link><button className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-black text-white">Save & Continue to Review</button></div></form><QuoteSide data={data} quote={quote} mode="pricing" /></section>; }
function ReviewStep({ data, quote, embedded = false }: { data: LeadProfileData; quote: any; embedded?: boolean }) {
  const approvalRequired=quoteNeedsApproval(quote,data);
  const optionalCharges=quote?.optionalCharges??[];
  const v5Tax=pricingV5TaxTotal(quote);
  const rows=[...lineItems(quote,data),...packagingLineItems(quote)];
  return <section className={embedded?"grid gap-4":"grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px]"}>
    <div className="rounded-card border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs font-black uppercase tracking-[0.16em] text-slate-400">Quote Preview</p><h2 className="mt-2 text-2xl font-black text-slate-950">Customer Quote</h2><p className="mt-1 text-sm font-semibold text-slate-500">Review each line before sharing. Edit or remove anything that should not be on the customer quote.</p></div>
        {embedded?<Link href={`/leads/${data.lead!.id}/quote?quoteId=${quote.id}&step=2`} className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-black text-blue-700">+ Add / Adjust Item</Link>:null}
      </div>
      <div className="mt-5 divide-y divide-slate-100 rounded-2xl border border-slate-100">
        {rows.map((item:any,index:number)=>{
          const isPackaging=item.line_type==='packaging';
          const isV5=Number(item.calculation_version)===5;
          const source=String(item.input_snapshot_json?.source??'');
          const editHref=isPackaging&&isV5
            ? `/leads/${data.lead!.id}/quote?quoteId=${quote.id}&step=2&editLine=${item.id}`
            : `/leads/${data.lead!.id}/quote?quoteId=${quote.id}&step=1`;
          const editLabel=source==='lead_requirement'?'Edit Requirement':isPackaging?'Edit Item':'Edit';
          const customSize=item.input_snapshot_json?.input?.custom_size;
          const isCustomSup=isPackaging&&isV5&&Number(customSize?.width_mm)>0&&Number(customSize?.height_mm)>0&&Number(customSize?.bottom_gusset_each_mm)>0;
          const customerItemLabel=isCustomSup
            ? `Stand Up Pouches · ${Number(customSize.width_mm)} × ${Number(customSize.height_mm)} mm · BG ${Number(customSize.bottom_gusset_each_mm)}+${Number(customSize.bottom_gusset_each_mm)}`
            : (item.notes||item.product_name||'Product');
          const currency = item.currency || quoteCurrency(data,quote);
          const supplyForm = item.input_snapshot_json?.input?.supply_form;
          const view = isPackaging ? resolveFrameQuotePresentation(item) : null;
          const quantity = view ? packagingQuantityDisplay({
            unit: view.unit, quantity: view.displayQuantity, estimatedUnits: view.productionQuantity, supplyForm, currency,
          }) : null;
          const inlineQuantityUnit = view?.unit === 'kg'
            ? String(supplyForm ?? '').endsWith('_roll') ? 'Roll repeats' : 'Pieces'
            : undefined;
          return <div key={item.id||index} className="grid min-w-0 gap-3 p-3 text-sm md:grid-cols-[minmax(0,1fr)_100px_120px_minmax(180px,1fr)] md:items-center">
            <div><div className="font-bold text-slate-900">{customerItemLabel}</div>{isV5&&!isCustomSup?<div className="mt-1 text-[10px] font-black uppercase tracking-wide text-emerald-600">Approved pricing</div>:source==='lead_requirement'?<div className="mt-1 text-[10px] font-black uppercase tracking-wide text-amber-600">Captured Requirement</div>:null}</div>
            <div className="font-semibold text-slate-600">
              {quantity?.quantityLabel ?? `Qty ${defaultMoq(item).toLocaleString()}`}
              {quantity?.estimatedOutputLabel ? <div className="mt-1 text-xs">{quantity.estimatedOutputLabel}</div> : null}
            </div>
            <div className="font-black text-slate-950">
              {money(finalPrice(item)*defaultMoq(item),currency)}
              {view?.unit === 'kg' ? <div className="mt-1 text-xs font-semibold text-slate-600">{money(view.displayPrice,currency)} / kg</div> : null}
            </div>
            {embedded&&item.id?<QuoteReviewLineActions quoteId={quote.id} leadId={data.lead!.id} lineId={String(item.id)} editHref={editHref} editLabel={editLabel} quantity={defaultMoq(item)} quantityUnit={inlineQuantityUnit} isPricingV5={isV5}/>:null}
          </div>;
        })}
        {optionalCharges.map((charge:any,index:number)=><div key={charge.id||`charge-${index}`} className="grid grid-cols-[minmax(0,1fr)_65px_95px] gap-2 p-3 text-xs sm:grid-cols-[minmax(0,1fr)_80px_120px] sm:gap-3 sm:text-sm"><span className="font-bold">{charge.label||'Additional charge'}</span><span>Qty 1</span><span className="text-right font-black">{money(Number(charge.amount??0),charge.currency||quoteCurrency(data,quote))}</span></div>)}
        {v5Tax>0?<div className="grid grid-cols-[1fr_80px_120px] gap-3 bg-slate-50 p-3 text-sm"><span className="font-bold">GST</span><span></span><span className="text-right font-black">{money(v5Tax,quoteCurrency(data,quote))}</span></div>:null}
      </div>
      <div className="mt-5 text-right text-xl font-black">Total incl. GST {money(quoteTotal(quote,data),quoteCurrency(data,quote))}</div>
      {approvalRequired?<div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-800">Pricing requires approval before the quote can be shared.</div>:null}
      <div className="mt-5 flex flex-wrap justify-between gap-2">
        {embedded?<Link href={`/leads/${data.lead!.id}/quote?quoteId=${quote.id}&step=3`} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-black text-slate-700">← Commercials</Link>:<Link href={`/leads/${data.lead!.id}/quote?quoteId=${quote.id}&step=3`} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-black text-slate-700">Back to Pricing</Link>}
        <a href="#quote-send-gate" className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-black text-white">Go to sharing options ↓</a>
      </div>
    </div>
    {embedded?null:<GuruCard title="Review tips" body="Check products, variants, terms, currency, FX, price basis, discounts, and approval state before the send gate." />}
  </section>;
}
async function NamedStarkDiscountPanel({ status, quoteId, leadId, terms }: { status: StarkNamedDiscountReview | null; quoteId: string; leadId:string; terms:string }) {
  const state=status?.status;
  const requestInChat=isSetuChatDiscountApprovalsEnabled() && !status?.isApprover &&
    (process.env.VERCEL_ENV !== 'production' || canUseStarkChatProductionPilot((await getCurrentWorkspace()).user?.id));
  if (state==='not_required') return null;
  if (state==='approved') return <p role="status" className="mt-4 rounded-card border border-success-border bg-success-bg p-4 text-sm font-semibold text-success-fg">The designated Stark approver approved this exact quote. Changing prices or terms requires another review.</p>;
  const text = !status?.isConfigured ? 'The designated Stark approver is not configured. Sharing stays blocked.'
    : state==='blocked' ? 'Save eligible prices and terms and clear other approval blockers before requesting approval.'
    : state==='pending' ? 'Waiting for the designated Stark approver. Only the exact submitted quote can be approved.'
    : state==='rejected' ? 'The approver rejected this quote. Edit the quote and submit the new version for review.'
    : 'This discount needs approval before sharing. Request approval for these exact items, prices and terms.';
  return <div className="mt-4 rounded-card border border-warning-border bg-warning-bg p-4 text-sm font-semibold text-warning-fg">
    <p role="status">{text}</p>
    {state==='pending' && status?.isApprover ? <div className="mt-3 space-y-2">
      <Link href={`/api/quotes/${quoteId}/pdf`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline">Open current quotation PDF</Link>
      <details open={Boolean(terms)} className="rounded-ctl border border-line p-2">
        <summary className="cursor-pointer">Saved commercial terms</summary>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm">{terms || 'No commercial message entered. Check the full quotation PDF.'}</p>
      </details>
    </div>:null}
    {status?.isConfigured && status.fingerprint && (state==='required'||(state==='pending'&&status.isApprover)) ?
      <form action={submitStarkNamedDiscountReview} className="mt-3 flex flex-wrap gap-2">
        <input type="hidden" name="quote_id" value={quoteId}/>
        <input type="hidden" name="lead_id" value={leadId}/>
        <input type="hidden" name="expected_fingerprint" value={status.fingerprint}/>
        {state==='required'?<button name="discount_command" value={requestInChat?'request-chat':'request'} className="min-h-11 rounded-ctl border border-line bg-surface-1 px-3">{requestInChat?'Ask Akshay in SETU Chat':'Request discount approval'}</button>:<>
          <button name="discount_command" value="approve" className="min-h-11 rounded-ctl border border-line bg-surface-1 px-3">Approve this quote</button>
          <button name="discount_command" value="reject" className="min-h-11 rounded-ctl border border-line bg-surface-1 px-3">Reject discount</button>
        </>}
      </form>:null}
    {status?.isApprover ? <Link href="/quotes/stark-discount-approvals" className="mt-2 inline-flex min-h-11 items-center underline">Open Stark discount approvals</Link>:null}
  </div>;
}
async function StarkReviewPanel({ data, quote, quoteActionError, saved }: { data: LeadProfileData; quote: any; quoteActionError?: string | null; saved?: string | null }) {
  const lead = data.lead!;
  // Constrain the read to the active version of the already scoped lead quote.
  const current = data.quoteVersions?.find(row => row.id === quote.current_version_id && row.quote_id === quote.id);
  const supabase = await createClient();
  const { data: version, error } = current
    ? await supabase.from('quote_versions').select('id, customer_message, valid_until, updated_at').eq('id', current.id).eq('quote_id', quote.id).maybeSingle() as unknown as {
      data: { id: string; customer_message: string | null; valid_until: string | null; updated_at: string | null } | null; error: unknown;
    }
    : { data: null, error: null };
  const checks = starkReviewChecks({
    company: lead.company_name, contact: lead.contact_name, email: lead.email,
    phone: lead.whatsapp_number || lead.phone, customerMessage: version?.customer_message,
    // The legacy parent creation path seeds seven days even when no terms
    // were saved. Only the current quote version records the buyer's terms.
    validUntil: version?.valid_until,
  });
  const blockers = error || !version ? ['saved terms could not be loaded'] : checks.missing;
  const canEdit = version && ['draft','compiled','in_review','approved'].includes(String(quote.status).toLowerCase())
    && !quote.industry_metadata?.customer_review_token && !quote.sent_version_id;
  const approvalNeeded = quoteNeedsApproval(quote, data);
  const hasTotal = quoteTotal(quote,data)>0;
  const hasUnpriced = (quote.lineItems ?? []).some((line: any) =>
    !(line.input_snapshot_json?.source==='lead_requirement' && !(Number(line.unit_price)>0)) &&
    (line.input_snapshot_json?.source==='quick_quote_pending_reprice' || !(Number(line.unit_price)>0) || !(Number(line.quantity)>0)));
  const newExpiry = defaultStarkValidity();
  const fields = [
    ['Buyer', checks.buyer || 'Add buyer details'],
    ['Valid through', checks.validity || newExpiry + ' (30-day default, not saved yet)'],
    ['Delivery / freight', [
      checks.freight === 'Customer pickup' ? '' : checks.shipping || STARK_SHIPPING_SAME_AS_BILLING,
      checks.freight ? STARK_FREIGHT_LABELS[checks.freight] : quoteCurrency(data,quote)==='INR' ? 'As per actuals (default, not saved)' : 'Choose freight',
    ].filter(Boolean).join(' · ')],
    ['Payment', checks.payment || (quoteCurrency(data,quote)==='INR' ? STARK_DEFAULT_PAYMENT_TERMS + ' (default, not saved)' : 'Add payment terms')],
  ];
  return <div id="quote-commercial-review" className="space-y-3 pb-4">
    {quoteActionError ? <p role="alert" className="rounded-card border border-warning-border bg-warning-bg p-3 text-sm">{quoteActionError}</p> : null}
    {saved === 'terms' ? <p role="status" className="rounded-card border border-line bg-surface-1 p-3 text-sm font-semibold">Commercial terms saved.</p> : null}
    <section id="quote-review-terms" className="scroll-mt-24 rounded-card border border-line bg-surface-1 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Before you send</h2>
        <p className="text-sm font-semibold">Total incl. GST {hasTotal ? money(quoteTotal(quote,data),quoteCurrency(data,quote)) : '—'}</p>
      </div>
      <dl className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{fields.map(([label,value])=>
        <div key={label} className="min-w-0 rounded-ctl border border-line p-2"><dt className="text-xs font-semibold">{label}</dt><dd className="mt-1 break-words text-sm">{value}</dd></div>)}</dl>
      {blockers.length ? <p role="status" className="mt-3 text-sm font-semibold">Needs attention: {blockers.join(', ')}.</p> : null}
      {checks.missing.includes('buyer contact') ? <Link href={`/leads/${lead.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold underline">Update buyer on lead</Link> : null}
      {canEdit ? <details className="mt-2" open={blockers.some(item=>item!=='buyer contact') || Boolean(quoteActionError) || undefined}>
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">{blockers.some(item=>item!=='buyer contact')?'Complete required terms':'Edit saved terms'}</summary>
        <form action={saveCanonicalQuoteTerms} className="grid gap-3 sm:grid-cols-2">
          <HiddenQuoteFields data={data} quote={quote} />
          <input type="hidden" name="review_terms_version" value={version.id} />
          <input type="hidden" name="review_terms_updated_at" value={version.updated_at ?? ''} />
          <label className="grid gap-1 text-sm">Valid through
            <input type="date" name="review_valid_until" required min={starkCommercialDate()} defaultValue={checks.validity || newExpiry} className="min-h-11 rounded-ctl border border-line p-2" />
          </label>
          <label className="grid gap-1 text-sm">Payment terms
            <input name="review_payment" required maxLength={280} defaultValue={checks.payment || (quoteCurrency(data,quote)==='INR' ? STARK_DEFAULT_PAYMENT_TERMS : '')} placeholder="Enter payment terms" className="min-h-11 rounded-ctl border border-line p-2" />
          </label>
          <label className="grid gap-1 text-sm">Freight
            <select name="review_freight" required defaultValue={checks.freight || (quoteCurrency(data,quote)==='INR' ? STARK_DEFAULT_FREIGHT : '')} className="min-h-11 rounded-ctl border border-line p-2"><option value="">Choose freight treatment</option>{STARK_FREIGHT_OPTIONS.map(value=><option key={value} value={value}>{STARK_FREIGHT_LABELS[value]}</option>)}</select>
          </label>
          <label className="grid gap-1 text-sm">Ship to (optional)
            <input name="review_shipping" maxLength={480} defaultValue={checks.shipping === STARK_SHIPPING_SAME_AS_BILLING ? '' : checks.shipping} placeholder="Leave blank to use the billing address" className="min-h-11 rounded-ctl border border-line p-2" />
          </label>
          <button type="submit" className="min-h-11 justify-self-start rounded-ctl bg-brand-700 px-4 text-sm font-semibold text-white">Save commercial terms</button>
        </form>
      </details>:null}
      {version?.customer_message ? <details className="mt-2">
        <summary className="cursor-pointer py-1 text-sm">View all saved commercial notes</summary>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm">{version.customer_message}</p>
      </details> : null}
    </section>
    <details className="rounded-card border border-line bg-surface-1 p-3">
      <summary className="cursor-pointer py-1 text-sm font-semibold">Quote items and totals</summary>
      <ReviewStep data={data} quote={quote} embedded />
    </details>
    <SendGateStep data={data} quote={quote} embedded commercialBlockers={blockers} hasUnpriced={hasUnpriced} />
    {canEdit ? <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface-1 p-3 shadow-lg">
      <span role="status" className="min-w-0 text-sm font-semibold">{blockers.length ? 'Complete and save the required details' : hasUnpriced || !hasTotal ? 'Finish pricing every item' : approvalNeeded ? 'Approval required before sending' : 'Commercial details saved'}</span>
      <a href={blockers.length ? '#quote-review-terms' : hasUnpriced || !hasTotal ? '#packaging-quote-tools' : '#quote-send-gate'} className="inline-flex min-h-11 items-center rounded-ctl border border-line px-3 text-sm font-semibold">{blockers.length ? 'Review missing details' : hasUnpriced || !hasTotal ? 'Review quote items' : approvalNeeded ? 'Review approval' : 'Go to sharing options'}</a>
    </div> : null}
  </div>;
}

function SendGateStep({ data, quote, embedded = false, commercialBlockers = [], hasUnpriced = false }: { data: LeadProfileData; quote: any; embedded?: boolean; commercialBlockers?: string[]; hasUnpriced?: boolean }) {
  const approvalRequired=quoteNeedsApproval(quote,data);
  const hasEmail=Boolean(data.lead?.email);
  const totalReady=quoteTotal(quote,data)>0;
  const stark=quote.organization_id===STARK_PACKMATE_ID;
  const usesCustomerPackage=embedded||stark;
  const legacyStarkQuote=stark&&(Boolean(quote?.industry_metadata?.customer_review_token)||quote.status==='sent');
  const canShare=!approvalRequired&&totalReady&&!legacyStarkQuote&&!commercialBlockers.length&&!hasUnpriced;
  const genericBlockers=[!hasEmail?'Buyer email is missing':null,!totalReady?'Quote total is missing':null].filter(Boolean);
  const genericCanSend=!approvalRequired&&genericBlockers.length===0;
  const token=String(quote?.industry_metadata?.customer_review_token??'').trim();
  const origin=String(process.env.NEXT_PUBLIC_APP_URL||'https://setuflowcrm.com').replace(/\/$/,'');
  const existingUrl=!stark&&token?`${origin}/public/quote-review/${token}`:null;
  return <section id={usesCustomerPackage?'quote-send-gate':undefined} className={embedded?"grid gap-4":"grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]"}>
    <div className="rounded-card border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-600">{usesCustomerPackage?'Share & Send':'Send Gate'}</p>
      <h2 className="mt-2 text-xl font-black text-slate-950">{usesCustomerPackage?'Share the customer quote':'Final checks before sending'}</h2>
      {usesCustomerPackage?
        <div className={`mt-5 rounded-2xl border p-5 ${canShare?'border-emerald-200 bg-emerald-50':'border-amber-200 bg-amber-50'}`}>
          <p className={`font-black ${canShare?'text-emerald-800':'text-amber-800'}`}>{canShare?'Quote is ready to share':'Action required before sharing'}</p>
          <p className={`mt-1 text-sm font-semibold ${canShare?'text-emerald-700':'text-amber-700'}`}>{canShare?(hasEmail?'Choose email, WhatsApp, copy link, or open the customer view.':'No customer email is required. Use WhatsApp, copy the link, or open the customer view.'):(legacyStarkQuote?'The original customer link stays unchanged. Create and reprice a revision to use the new PDF.':commercialBlockers.length?'Save the missing commercial details before sending or sharing.':hasUnpriced?'Finish pricing every included item before sharing.':approvalRequired?'Pricing approval is required before sharing.':'Add at least one priced quote item before sharing.')}</p>
        </div>
        :<div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-5"><p className="font-black text-emerald-800">{genericCanSend?"You're good to send!":'Action required before sending'}</p><p className="text-sm font-semibold text-emerald-700">{genericCanSend?'All blockers are cleared.':genericBlockers.join(', ')||'Approval is required.'}</p></div>}
      {commercialBlockers.length ? null : stark&&(starkDiscountApprovalRequired(quote)||(quote.namedDiscountReview&&quote.namedDiscountReview.status!=='not_required')) ? <NamedStarkDiscountPanel status={quote.namedDiscountReview??null} quoteId={quote.id} leadId={data.lead!.id} terms={String(quote.namedDiscountReview?.terms??'')} /> : approvalRequired?<form action={submitCanonicalQuoteApproval} className="mt-4 flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm font-bold text-amber-800"><HiddenQuoteFields data={data} quote={quote} approvalRequired={approvalRequired}/><input type="hidden" name="reason" value="Pricing discount threshold requires approval before sending."/><span>Approval required before sharing.</span><button className="rounded-xl border border-blue-200 bg-white px-4 py-2 text-blue-700">Submit for Approval</button></form>:null}
      {legacyStarkQuote?<div className="mt-4"><QuoteDraftForm leadId={data.lead!.id} sourceQuoteId={quote.id} label="Create Revised Quote" /></div>:null}
      {stark && <StarkPackagingHsnPanel key={quote.id} quoteId={quote.id} />}
      {usesCustomerPackage&&canShare?<div className="mt-4"><PackagingQuoteShareControls key={quote.id} versionBound={stark} leadId={data.lead!.id} quoteId={quote.id} quoteNumber={quote.quote_number||'Quote'} email={data.lead?.email} whatsapp={data.lead?.whatsapp_number||data.lead?.phone} existingUrl={existingUrl}/></div>:null}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2"><Link href={`/api/quotes/${quote.id}/pdf`} target="_blank" rel="noopener noreferrer" className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700">{stark?'Preview draft PDF':'Preview PDF'}</Link>{!stark && <Link href={`/api/quotes/${quote.id}/pdf?download=1`} className="min-h-11 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm font-bold text-teal-900">Download PDF</Link>}</div>
        {!usesCustomerPackage?<form action={sendCanonicalQuote}><HiddenQuoteFields data={data} quote={quote} approvalRequired={approvalRequired}/><input type="hidden" name="plain_notes" value="Quote sent from the canonical send gate."/><button disabled={!genericCanSend} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-45">Send Quote</button></form>:null}
      </div>
    </div>
    {embedded?null:<QuoteSide data={data} quote={quote} mode="send" />}
  </section>;
}
function QuoteSide({ data, quote, mode }: { data: LeadProfileData; quote: any | null; mode: string }) { const total = quoteTotal(quote, data); return <aside className="space-y-4"><div className="rounded-panel border border-slate-200 bg-white p-5 shadow-sm"><p className="text-xs font-black uppercase tracking-[0.16em] text-blue-600">{mode === 'pricing' ? 'Quote Totals' : 'Quote Summary'}</p><dl className="mt-4 grid gap-3 text-sm"><div className="flex justify-between"><dt className="font-bold text-slate-500">Quote ID</dt><dd className="font-black text-slate-900">{quote?.quote_number || 'Draft'}</dd></div><div className="flex justify-between"><dt className="font-bold text-slate-500">Status</dt><dd className="font-black text-slate-900">{title(quote?.status)}</dd></div><div className="flex justify-between"><dt className="font-bold text-slate-500">Products</dt><dd className="font-black text-slate-900">{lineItems(quote, data).length}</dd></div><div className="flex justify-between"><dt className="font-bold text-slate-500">Total</dt><dd className="font-black text-slate-900">{total ? money(total, quoteCurrency(data, quote)) : '-'}</dd></div></dl></div><GuruCard title={mode === 'pricing' ? 'Pricing guidance' : mode === 'terms' ? 'Terms first' : 'Setu Guru'} body={mode === 'pricing' ? 'Change discount and freight only after product, variant, MOQ, and price list are locked.' : mode === 'terms' ? 'Set currency, FX, Pricing Type, and freight basis before pricing.' : 'Use the builder one step at a time. Each save preserves the current draft version.'} /></aside>; }
function GuruCard({ title, body }: { title: string; body: string }) { return <aside className="rounded-panel border border-emerald-200 bg-emerald-50 p-5 shadow-sm"><div className="flex items-center gap-2"><span className="rounded-xl bg-emerald-600 px-2 py-1 text-xs font-black text-white">G</span><h3 className="font-black text-slate-950">Setu Guru</h3></div><p className="mt-4 text-sm font-black text-slate-800">{title}</p><p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{body}</p><Link href="/training" className="mt-4 inline-flex text-sm font-black text-blue-600">View playbook</Link></aside>; }
export default async function CanonicalQuoteBuilder({ data, quoteId, step, quoteDraftError, quoteActionError, saved, packaging, quoteOptionalCharges = [], packagingStudioMode = false }: Props) { const lead = data.lead!; const selected = selectedQuote(data, quoteId); const locked = selected ? TERMINAL.has(String(selected.status || '').toLowerCase()) : false; const activeStep = Math.min(5, Math.max(1, Number(step || '1') || 1));
  const namedDiscountReview = selected && (selected as typeof selected & {organization_id?:string}).organization_id===STARK_PACKMATE_ID && !locked && activeStep>=4
    ? await getStarkNamedDiscountReview(selected.id,lead.id)
    : null;
  const quote = selected ? { ...selected, optionalCharges: quoteOptionalCharges, namedDiscountReview } : null;
  if (quote && !locked && activeStep>=4 && (selected as typeof selected & {organization_id?:string}).organization_id === STARK_PACKMATE_ID) {
    return <StarkReviewPanel data={data} quote={quote} quoteActionError={quoteActionError} saved={saved} />;
  }
  if(packagingStudioMode && quote && !locked){
  if(activeStep<3) return null;
  if(activeStep===3) return <div id="quote-commercial-review" className="pb-6"><div id="quote-commercial-terms"><TermsStep data={data} quote={quote} packaging={packaging} embedded /></div></div>;
  return <div id="quote-commercial-review" className="space-y-4 pb-6">{quoteActionError ? <p role="alert" className="rounded-card border border-warning-border bg-warning-bg p-3 text-sm text-warning-fg">{quoteActionError}</p> : null}<ReviewStep data={data} quote={quote} embedded /><SendGateStep data={data} quote={quote} embedded /></div>;
} return <div className="space-y-4 pb-20">{quoteDraftError ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-800">Quote action needs attention: {quoteDraftError}</div> : null}{quoteActionError ? <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">Action could not finish: {decodeURIComponent(quoteActionError)}</div> : null}{saved ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">Saved {saved}. Continue from the next step.</div> : null}<Hero data={data} quote={quote} /><Stepper activeStep={activeStep} locked={locked} leadId={lead.id} quoteId={quote?.id} />{locked && quote ? <section className="rounded-panel border border-emerald-200 bg-emerald-50 p-6"><h2 className="text-xl font-black text-slate-950">This quote is locked.</h2><p className="mt-1 text-sm font-bold text-emerald-800">Create a new quote to continue pricing.</p><div className="mt-5"><QuoteDraftForm leadId={lead.id} sourceQuoteId={quote.id} label="Create New Quote" /></div></section> : !quote ? <section className="rounded-panel border border-slate-200 bg-white p-8 shadow-sm"><h2 className="text-xl font-black text-slate-950">Create Quote Draft</h2><p className="mt-2 text-sm font-semibold text-slate-600">Start from this lead's mapped product interests and open the five-step builder.</p><div className="mt-5"><QuoteDraftForm leadId={lead.id} label="Create Quote Draft" /></div></section> : activeStep === 1 ? <ProductStep data={data} quote={quote} packaging={packaging} /> : activeStep === 2 ? <TermsStep data={data} quote={quote} packaging={packaging} /> : activeStep === 3 ? <PricingStep data={data} quote={quote} /> : activeStep === 4 ? <ReviewStep data={data} quote={quote} /> : <SendGateStep data={data} quote={quote} />}</div>; }
