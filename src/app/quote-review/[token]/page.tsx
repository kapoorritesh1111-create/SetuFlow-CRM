import { packagingQuantityDisplay } from '@/features/quotes/logic/packaging-quantity-display';
import { quoteLineGst } from '@/lib/quotes/stark-label-gst';
import {resolveFrameQuotePresentation} from '@/lib/packaging-pricing-v5/customer-quote-unit';
import { notFound } from 'next/navigation';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import type { Metadata } from 'next';
import { isStarkQuoteIssuanceToken, readStarkIssuedQuoteReview } from '@/lib/quotes/stark-quote-issuance';
import QuoteDecisionForm from './quote-decision-form';
import QuoteVolumeOptionAction from './quote-volume-option-action';
import { customerVolumeSuggestions } from '@/lib/packaging-pricing-v5/volume-suggestions';
import { isStarkPackmateOrganization, STARK_PACKMATE_POLICY, STARK_PACKMATE_POLICY_TITLE, STARK_PACKMATE_POLICY_INTRO, STARK_PACKMATE_POLICY_ACKNOWLEDGEMENT } from '@/lib/quotes/stark-packmate-policy';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

function formatReviewMoney(value: unknown, currency: string, twoDecimals: boolean) {
  const amount = Number(value ?? 0);
  try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency || 'INR', ...(twoDecimals ? { minimumFractionDigits: 2 } : {}), maximumFractionDigits: 2 }).format(amount); }
  catch { return `${currency || ''} ${amount.toFixed(2)}`.trim(); }
}

function label(value: unknown) {
  return String(value ?? '').replaceAll('_', ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function commercialValue(message: unknown, field: string) {
  const prefix = `${field}:`;
  return String(message ?? '').split(/\r?\n/).map((line) => line.trim()).find((line) => line.toLowerCase().startsWith(prefix.toLowerCase()))?.slice(prefix.length).trim() || '';
}

function formatDate(value: unknown) {
  const raw = String(value ?? '').trim();
  if (!raw) return 'As stated in quote';
  const date = new Date(raw.includes('T') ? raw : `${raw}T00:00:00`);
  return Number.isNaN(date.getTime()) ? raw : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

type IssuedReview = NonNullable<Awaited<ReturnType<typeof readStarkIssuedQuoteReview>>>;
const ISSUED_REVIEW_STATUS = {
  open: null,
  expired: 'This quotation has expired. Ask Stark Packmate for a current copy.',
  superseded: 'This version is no longer open for a decision. Ask Stark Packmate for the latest quotation.',
  approved: 'This quotation was approved and signed.',
  rejected: 'This quotation was rejected.',
  revision_requested: 'Your revision request was recorded. Stark Packmate will share a new version when it is ready.',
} as const;

function StarkIssuedQuoteReview({ token, issued }: { token: string; issued: IssuedReview }) {
  // Do not reconstruct totals, line details, product media or policy from live
  // CRM tables for issued links; the exact document is the offer the buyer saw.
  const pdf = `/api/public/stark-quote-pdf/${encodeURIComponent(issued.quoteId)}?token=${encodeURIComponent(token)}`;
  const status = ISSUED_REVIEW_STATUS[issued.state];
  const recordedAt = issued.decisionAt ? new Date(issued.decisionAt) : null;
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="rounded-3xl bg-slate-950 p-6 text-white sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-300">Stark Packmate</p>
          <h1 className="mt-2 text-3xl font-bold">Quotation {issued.quoteNumber || ''}</h1>
          <p className="mt-3 text-sm text-slate-200">
            {issued.versionNo ? `Version ${issued.versionNo} · ` : ''}Valid through {formatDate(issued.validUntil)}
          </p>
        </header>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm" aria-labelledby="quotation-package">
          <h2 id="quotation-package" className="text-xl font-bold">Quotation and Terms &amp; Conditions</h2>
          <p className="mt-2 text-sm text-slate-600">
            Open the issued PDF to review the product details, prices and Stark Packmate Terms &amp; Conditions for this version.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <a href={pdf} target="_blank" rel="noopener noreferrer" className="rounded-xl bg-slate-950 px-4 py-3 text-sm font-semibold text-white">Open quotation PDF</a>
            <a href={`${pdf}&download=1`} className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-800">Download PDF</a>
          </div>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm" aria-labelledby="quotation-decision">
          <h2 id="quotation-decision" className="text-xl font-bold">Your decision</h2>
          {issued.state === 'open' ? (
            <>
              <p className="mt-2 text-sm text-slate-600">
                Review the PDF and its Terms &amp; Conditions before approving and signing this version. You can also request a revision or reject the quotation.
              </p>
              <QuoteDecisionForm token={token} />
            </>
          ) : (
            <div className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
              <p className="font-semibold">{status}</p>
              {issued.state === 'approved' && issued.signerName ? <p className="mt-2">Signed by {issued.signerName}</p> : null}
              {recordedAt && !Number.isNaN(recordedAt.getTime()) ? (
                <time className="mt-1 block text-slate-600" dateTime={recordedAt.toISOString()}>
                  Recorded {recordedAt.toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })}
                </time>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

export default async function PublicQuoteReviewPage({ params }: { params: { token: string } }) {
  const token = String(params.token || '').trim();
  if (!token || token.length < 32) notFound();
  const admin = createAdminSupabaseClient();
  if (!admin) notFound();

  if (token.startsWith('starkq1_')) {
    if (!isStarkQuoteIssuanceToken(token)) notFound();
    const issued = await readStarkIssuedQuoteReview(admin, { token });
    if (!issued) notFound();
    return <StarkIssuedQuoteReview token={token} issued={issued} />;
  }

  const legacyAdmin = admin as any;
  const { data: quotes, error: quoteError } = await legacyAdmin
    .from('quotes')
    .select('id,organization_id,lead_id,current_version_id,quote_number,status,currency,display_currency,valid_until,notes_customer,industry_metadata')
    .contains('industry_metadata', { customer_review_token: token })
    .limit(1);
  if (quoteError || !quotes?.[0]) notFound();
  const quote = quotes[0];

  const [{ data: lead }, { data: lines }, { data: attachments }, { data: org }, { data: quoteVersion }] = await Promise.all([
    legacyAdmin.from('leads').select('company_name,contact_name').eq('id', quote.lead_id).eq('organization_id', quote.organization_id).maybeSingle(),
    legacyAdmin.from('quote_line_items').select('id,line_type,product_id,quantity,unit_price,currency,notes,input_snapshot_json,pricing_breakdown_json,calculation_version,packaging_family_id,packaging_product_variation_id,packaging_kld_file_id,packaging_size_profile_v5_id').eq('quote_id', quote.id).order('created_at'),
    legacyAdmin.from('lead_attachments').select('id,file_name,mime_type,attachment_type,created_at').eq('lead_id', quote.lead_id).eq('organization_id', quote.organization_id).order('created_at', { ascending: true }),
    legacyAdmin.from('organizations').select('id,name,legal_name,logo_url').eq('id', quote.organization_id).maybeSingle(),
    quote.current_version_id ? legacyAdmin.from('quote_versions').select('id,valid_until,pricing_basis,customer_message').eq('quote_id',quote.id).eq('id',quote.current_version_id).maybeSingle() : Promise.resolve({data:null}),
  ]);

  const lineIds = (lines ?? []).map((l:any)=>l.id).filter(Boolean);
  const { data: proofs } = lineIds.length ? await legacyAdmin.from('packaging_proofs').select('id,quote_line_item_id,version,file_path,file_name,mime_type,status,uploaded_at').eq('organization_id', quote.organization_id).in('quote_line_item_id', lineIds).order('version',{ascending:false}) : { data: [] };
  const latestProofByLine = new Map<string,any>();
  for (const proof of (proofs ?? []) as any[]) if (!latestProofByLine.has(String(proof.quote_line_item_id))) latestProofByLine.set(String(proof.quote_line_item_id),proof);
  const proofUrlByLine = new Map<string,string>();
  for (const [lineId,proof] of latestProofByLine.entries()) {
    if (!proof?.file_path) continue;
    const { data } = await legacyAdmin.storage.from('lead-attachments').createSignedUrl(proof.file_path,60*60);
    if (data?.signedUrl) proofUrlByLine.set(lineId,data.signedUrl);
  }

  const productIds = (lines ?? []).map((l: any) => l.product_id).filter(Boolean);
  const familyIds = (lines ?? []).map((l: any) => l.packaging_family_id).filter(Boolean);
  const variationIds = (lines ?? []).map((l: any) => l.packaging_product_variation_id).filter(Boolean);
  const kldIds = (lines ?? []).map((l: any) => l.packaging_kld_file_id).filter(Boolean);
  const constructionIds = [...new Set((lines ?? []).map((l:any)=>l.input_snapshot_json?.input?.construction_id ?? l.input_snapshot_json?.construction_id).filter(Boolean).map(String))];

  const [{ data: products }, { data: families }, { data: variations }, { data: klds }, { data: constructions }] = await Promise.all([
    productIds.length ? legacyAdmin.from('products').select('id,name,description,image_url,brand_name,pack_size').in('id', productIds) : Promise.resolve({ data: [] }),
    familyIds.length ? legacyAdmin.from('packaging_service_families').select('id,name,description').in('id', familyIds) : Promise.resolve({ data: [] }),
    variationIds.length ? legacyAdmin.from('packaging_product_variations').select('id,name,capacity_label,dimension_label,width_mm,height_mm,bottom_gusset_each_mm').in('id', variationIds) : Promise.resolve({ data: [] }),
    kldIds.length ? legacyAdmin.from('packaging_kld_files').select('id,file_name,public_token,spec_key').in('id', kldIds) : Promise.resolve({ data: [] }),
    constructionIds.length ? legacyAdmin.from('packaging_constructions_v5').select('id,name,finish_type,barrier_type,sealant_code,layer_count').eq('organization_id',quote.organization_id).in('id',constructionIds) : Promise.resolve({data:[]}),
  ]);

  // Customer brochures are served by the existing token-validated brochure route, never by raw storage paths.
  const uniqueFamilyIds=[...new Set(familyIds.map(String))];
  const {data:brochureMappings,error:brochureMappingError}=uniqueFamilyIds.length
    ? await legacyAdmin.from('catalog_brochure_families').select('packaging_family_id,brochure_id').in('packaging_family_id',uniqueFamilyIds)
    : {data:[],error:null};
  const brochureIds=[...new Set((brochureMappings??[]).map((m:any)=>String(m.brochure_id)))];
  const {data:activeBrochures,error:brochureError}=brochureIds.length
    ? await legacyAdmin.from('catalog_brochures').select('id,name').eq('organization_id',quote.organization_id).eq('is_active',true).in('id',brochureIds)
    : {data:[],error:null};
  // Fail closed: never show stale or unapproved brochures when either lookup fails.
  const approvedBrochureIds=new Set((brochureMappingError||brochureError?[]:activeBrochures??[]).map((b:any)=>String(b.id)));
  const mappedBrochureFamilies=new Set((brochureMappings??[]).filter((m:any)=>approvedBrochureIds.has(String(m.brochure_id))).map((m:any)=>String(m.packaging_family_id)));
  const byProduct = new Map<string, any>((products ?? []).map((r: any) => [String(r.id), r]));
  const byFamily = new Map<string, any>((families ?? []).map((r: any) => [String(r.id), r]));
  const byVariation = new Map<string, any>((variations ?? []).map((r: any) => [String(r.id), r]));
  const byKld = new Map<string, any>((klds ?? []).map((r: any) => [String(r.id), r]));
  const byConstruction = new Map<string, any>((constructions ?? []).map((r:any)=>[String(r.id),r]));
  const currency = quote.display_currency || quote.currency || 'INR';
  // Legacy inquiry placeholders remain lead context and cannot appear in the shared offer.
  // A public customer link must never expose an unpriced Quick Quote handoff.
  if((lines??[]).some((line:any)=>line.input_snapshot_json?.source==='quick_quote_pending_reprice'
    || (line.input_snapshot_json?.internal_estimate_id && !(Number(line.unit_price)>0)))){
    return <main className="mx-auto max-w-lg p-6"><h1 className="text-xl font-bold">Quote unavailable</h1><p>This quotation is still undergoing pricing review.</p></main>;
  }
  const displayLines=(lines ?? []).filter((line:any)=>
    !(line.input_snapshot_json?.source==='lead_requirement' && Number(line.unit_price??0)<=0)
  );
  const subtotal = displayLines.reduce((sum:number,line:any)=>sum+Number(line.quantity||0)*Number(line.unit_price||0),0);
  const taxTotal = displayLines.reduce((sum:number,line:any)=>sum+quoteLineGst(line,quote.organization_id),0);
  const total = subtotal + taxTotal;
  const meta = quote.industry_metadata ?? {};
  const artworkAttachments = (attachments ?? []).filter((a: any) => ['artwork', 'customer_artwork', 'design_in_progress', 'design', 'proof'].includes(String(a.attachment_type || '').toLowerCase()));
  const imageArtwork = artworkAttachments.find((a:any)=>String(a.mime_type||'').startsWith('image/')) ?? null;
  const sellerName = org?.legal_name || org?.name || 'Stark Packmate';
  const starkQuote = isStarkPackmateOrganization(org);
  const money = (value: unknown, currency: string) => formatReviewMoney(value, currency, starkQuote);
  const customerMessage = quoteVersion?.customer_message ?? '';
  const paymentTerms = commercialValue(customerMessage, 'Payment terms') || (starkQuote ? '50% Advance, 50% Before Dispatch' : 'As agreed');
  const leadTime = commercialValue(customerMessage, 'Lead time') || (starkQuote ? '15 working days after advance payment, final artwork approval and technical inputs' : 'As agreed');
  const deliveryTerms = [commercialValue(customerMessage, 'Delivery'), commercialValue(customerMessage, 'Dispatch')].filter(Boolean).join(' · ') || (starkQuote ? 'Domestic India · delivery/dispatch as agreed' : 'As agreed');
  const taxTerms = commercialValue(customerMessage, 'Tax') || commercialValue(customerMessage, 'GST') || (starkQuote ? 'GST as shown in quotation' : 'As applicable');
  const validUntil = quoteVersion?.valid_until ?? quote.valid_until;

  return (
    <main className="min-h-screen bg-[#f5f8fb] px-4 py-6 text-slate-950 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="overflow-hidden rounded-[28px] bg-[radial-gradient(circle_at_top_right,_rgba(34,197,94,.18),_transparent_30%),linear-gradient(135deg,#071b31_0%,#0b3150_55%,#0f4c5c_100%)] p-6 text-white shadow-xl sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-3">{org?.logo_url?<img src={org.logo_url} alt={sellerName} className="h-10 max-w-[170px] rounded bg-white/95 object-contain p-1.5"/>:<div className="rounded-xl bg-white/10 px-3 py-2 text-sm font-black">{sellerName}</div>}</div>
              <h1 className="mt-4 text-3xl font-black">Quotation</h1>
              <p className="mt-2 max-w-2xl text-sm font-semibold text-slate-300">Review your packaging specification, pricing options and artwork. Everything needed to approve this quotation is kept together here.</p>
            </div>
            <div className="flex flex-col items-end gap-2"><div className="rounded-2xl bg-white/10 px-4 py-3 text-right"><div className="text-xs font-bold uppercase tracking-wide text-slate-300">Quote</div><div className="text-lg font-black">{quote.quote_number || 'Current quote'}</div></div><a href={`/api/quotes/${quote.id}/pdf?token=${token}&download=1`} className="rounded-xl bg-white px-4 py-2 text-xs font-black text-slate-900 shadow-sm">Download PDF</a></div>
          </div>
        </header>

        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-xs font-black uppercase tracking-wide text-slate-400">Customer</div><div className="mt-1 font-black">{lead?.company_name || 'Customer'}</div><div className="text-sm text-slate-500">{lead?.contact_name || ''}</div></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-xs font-black uppercase tracking-wide text-slate-400">Quote total</div><div className="mt-1 text-xl font-black text-emerald-700">{money(total, currency)}</div></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-xs font-black uppercase tracking-wide text-slate-400">Valid until</div><div className="mt-1 font-black">{formatDate(validUntil)}</div><div className="text-sm text-slate-500">Status: {label(quote.status)}</div></div>
        </section>

        <section className="rounded-3xl border border-blue-200 bg-white p-5 shadow-sm sm:p-6">
          <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-700">Commercial Terms</p>
          <h2 className="mt-1 text-xl font-black">Terms applying to this quotation</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[['Payment terms',paymentTerms],['Lead time',leadTime],['Quote validity',formatDate(validUntil)],['Delivery',deliveryTerms],['Tax',taxTerms]].map(([term,value])=><div key={term} className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><div className="text-[10px] font-black uppercase tracking-wide text-slate-400">{term}</div><div className="mt-1 text-sm font-black leading-5 text-slate-800">{value}</div></div>)}
          </div>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4"><p className="text-xs font-black uppercase tracking-[0.16em] text-cyan-700">Packaging & Pricing</p><h2 className="mt-1 text-2xl font-black">Your quotation</h2></div>
          <div className="space-y-4">
            {displayLines.map((line: any, index: number) => {
              const snapshot = line.input_snapshot_json ?? {};
              const input = snapshot.input ?? {};
              const product = line.product_id ? byProduct.get(String(line.product_id)) : null;
              const family = line.packaging_family_id ? byFamily.get(String(line.packaging_family_id)) : null;
              const variation = line.packaging_product_variation_id ? byVariation.get(String(line.packaging_product_variation_id)) : null;
              const kld = line.packaging_kld_file_id ? byKld.get(String(line.packaging_kld_file_id)) : null;
              const proof = latestProofByLine.get(String(line.id)) ?? null;
              const proofUrl = proofUrlByLine.get(String(line.id)) ?? null;
              const proofIsImage = Boolean(proofUrl && String(proof?.mime_type||'').startsWith('image/'));
              const leadArtworkUrl = imageArtwork ? `/api/public/quote-attachment/${token}/${imageArtwork.id}` : null;
              const artworkUrl = proofUrl || leadArtworkUrl;
              const artworkIsImage = proofIsImage || Boolean(!proofUrl && imageArtwork);
              const constructionId = input.construction_id ?? snapshot.construction_id ?? line.pricing_breakdown_json?.construction?.id;
              const construction = constructionId ? byConstruction.get(String(constructionId)) : null;
              const pricedConstruction = line.pricing_breakdown_json?.construction ?? {};
              const constructionName = pricedConstruction.name || construction?.name || input.construction || input.substrate || snapshot.construction || '';
              const customSize = input.custom_size;
              const isCustomSize = Number(customSize?.width_mm)>0 && Number(customSize?.height_mm)>0 && Number(customSize?.bottom_gusset_each_mm)>0;
              const width = Number(isCustomSize ? customSize.width_mm : (input.width_mm ?? variation?.width_mm ?? 0));
              const height = Number(isCustomSize ? customSize.height_mm : (input.height_mm ?? variation?.height_mm ?? 0));
              const gusset = Number(isCustomSize ? customSize.bottom_gusset_each_mm : (input.bottom_gusset_each_mm ?? variation?.bottom_gusset_each_mm ?? 0));
              const dimensionText = isCustomSize
                ? `${width} × ${height} mm · BG ${gusset}+${gusset}`
                : variation?.dimension_label || (width>0&&height>0 ? [width,height,gusset>0?gusset:null].filter(Boolean).join(' × ')+' mm' : '');
              const supplyForm = input.supply_form ? label(input.supply_form) : '';
              const printSpec = input.print ?? input.print_colors ?? '';
              const finishSpec = construction?.finish_type ?? pricedConstruction.finish_type ?? input.finish ?? '';
              const name = product?.name || variation?.name || family?.name || line.notes || `Packaging item ${index + 1}`;
              const lineTotal = Number(line.quantity || 0) * Number(line.unit_price || 0);
              const view=resolveFrameQuotePresentation(line);
              const quantity = packagingQuantityDisplay({ unit: view.unit, quantity: view.displayQuantity,
                estimatedUnits: view.productionQuantity, supplyForm: input.supply_form, currency: line.currency || currency });
              const alternatives = customerVolumeSuggestions(
                line.quantity,
                line.unit_price,
                Array.isArray(line.pricing_breakdown_json?.suggested_quantities) ? line.pricing_breakdown_json.suggested_quantities : [],
                3,
              );
              const isRoll = view.isFrame && view.unit==='kg';
              const suppliedOnRoll = typeof input.supply_form==='string' && input.supply_form.endsWith('_roll');
              const isLabel = /label/i.test(String(family?.name??''));
              const exampleType=suppliedOnRoll?'Material illustration - supplied in roll form':isLabel?'Label example':'Packaging example';
              const suggestedRequests=[2,3,5].map(multiplier=>Math.ceil(Number(view.isFrame?view.displayQuantity:line.quantity||0)*multiplier)).filter((q,i,a)=>q>0&&a.indexOf(q)===i);
              return (
                <article key={line.id} className="overflow-hidden rounded-[26px] border border-slate-200 bg-white shadow-sm">
                  <div className="grid gap-0 lg:grid-cols-[220px_minmax(0,1fr)]">
                    <div className="relative min-h-[240px] border-b border-slate-200 bg-gradient-to-br from-slate-50 to-blue-50 p-5 lg:border-b-0 lg:border-r">
                      {artworkUrl&&artworkIsImage?<img src={artworkUrl} alt="Packaging artwork" className="h-full min-h-[190px] w-full rounded-2xl border border-slate-200 bg-white object-contain shadow-sm"/>:<div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-2xl border border-dashed border-cyan-300 bg-white p-5 text-center"><div className="relative w-full max-w-[205px] overflow-hidden rounded-xl shadow-sm"><img src={(() => { const n=String(family?.name||'').toLowerCase();const root='/packaging/quote-stock/';return root+(n.includes('flat bottom')?'stark-flat-bottom.png':n.includes('spout')?'stark-spout-pouch.png':n.includes('courier')?'stark-courier-bags.png':n.includes('digital shrink')?'stark-digital-shrink-sleeves.png':n.includes('shrink sleeve')?'stark-shrink-sleeves.png':n.includes('digital label')?'stark-digital-labels.png':n.includes('label')?'stark-labels.png':n.includes('digital flexible')?'stark-digital-flexible-packaging.png':n.includes('center')||n.includes('pillow')?'stark-center-seal.png':/3 side|three side/.test(n)?'stark-three-side-seal.png':'stark-stand-up.png');})()} alt={`${family?.name||'Stark Packmate'} packaging example`} className="w-full h-auto"/></div><div className="mt-3 text-sm font-black text-slate-800">{artworkUrl?'Artwork / proof attached':kld?'Artwork guide available' :exampleType}</div><div className="mt-1 text-xs font-semibold text-slate-500">{artworkUrl?'Open the attached artwork or proof below.':kld?'A technical artwork guide is available for this pouch.' :suppliedOnRoll?'Reference visual only; specifications define the supplied roll.':'Your artwork can be developed after quotation approval.'}</div></div>}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {artworkUrl?<a target="_blank" rel="noopener noreferrer" href={artworkUrl} className="rounded-xl bg-slate-950 px-3 py-2 text-xs font-black text-white">View artwork / proof ↗</a>:null}
                    {kld?.public_token?<a target="_blank" rel="noopener noreferrer" href={`/api/public/packaging-kld/${kld.public_token}`} className="rounded-xl border border-cyan-200 bg-cyan-50 px-3 py-2 text-xs font-black text-cyan-800">View KLD ↗</a>:null}
                      </div>
                    </div>
                    <div className="p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1"><h3 className="text-lg font-black">{name}</h3><p className="mt-1 text-sm font-semibold text-slate-500">{isCustomSize
                      ? `Stand Up Pouch · ${dimensionText}`
                      : (snapshot.spec_summary || line.notes || family?.description || product?.description || 'Packaging specification as quoted.').replace(/\s*[·|,-]?\s*Packaging pricing v\d+\b/gi, '')}</p><div className="mt-3 flex flex-wrap gap-2 text-xs font-bold text-slate-600">{variation?.capacity_label ? <span className="rounded-full bg-slate-100 px-3 py-1">{variation.capacity_label}</span> : null}{dimensionText ? <span className="rounded-full bg-slate-100 px-3 py-1">Size: {dimensionText}</span> : null}{constructionName ? <span className="rounded-full bg-slate-100 px-3 py-1">Construction: {constructionName}</span> : null}{finishSpec ? <span className="rounded-full bg-slate-100 px-3 py-1">Finish: {label(finishSpec)}</span> : null}{supplyForm ? <span className="rounded-full bg-slate-100 px-3 py-1">Form: {supplyForm}</span> : null}{printSpec ? <span className="rounded-full bg-slate-100 px-3 py-1">Print: {String(printSpec)}</span> : null}{input.zipper ? <span className="rounded-full bg-slate-100 px-3 py-1">Zipper</span> : null}</div></div>
                    <div className="text-right"><div className="text-sm font-bold text-slate-500">{quantity.quantityLabel} × {money(view.isFrame?view.displayPrice:line.unit_price, line.currency || currency)} / {view.unit==='kg'?'kg':'pc'}</div>{quantity.estimatedOutputLabel ? <div className="mt-1 text-xs font-semibold text-slate-500">{quantity.estimatedOutputLabel}</div> : null}<div className="mt-1 text-lg font-black">{money(lineTotal, line.currency || currency)}</div></div>
                  </div>

                  {alternatives.length && !isRoll ? <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                    <p className="text-xs font-black uppercase tracking-wide text-emerald-700">Save more at higher quantities</p>
                    <p className="mt-1 text-xs font-semibold text-slate-600">Your quoted quantity stays unchanged. If you increase the order quantity, these suggested prices show how the approved per-piece price can reduce.</p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {alternatives.map((row: any) => {
                        const saving = Number(row.savings_pct ?? 0);
                        return <div key={row.quantity} className="rounded-xl border border-emerald-200 bg-white p-3">
                          <div className="text-xs font-black text-slate-900">{Number(row.quantity).toLocaleString()} pcs</div>
                          <div className="mt-1 text-sm font-black text-emerald-700">{money(row.unit_price, line.currency || currency)} / pc</div>
                          <div className="mt-1 text-[11px] font-semibold text-slate-500">{money(row.product_total, line.currency || currency)} order</div>
                          {row.price_per_kg!=null?<div className="mt-1 text-[11px] font-semibold text-slate-600">{money(row.price_per_kg,line.currency||currency)} / kg{row.finished_weight_kg!=null?` · ${Number(row.finished_weight_kg).toFixed(2)} kg finished weight`:''}</div>:null}
                          {saving > 0 ? <div className="mt-1 text-[11px] font-black text-emerald-700">{saving.toFixed(1)}% lower / pc</div> : null}
                          <QuoteVolumeOptionAction token={token} lineLabel={name} quantity={Number(row.quantity)} unitPrice={Number(row.unit_price)} productTotal={Number(row.product_total)} pricePerKg={row.price_per_kg} currency={line.currency||currency}/>
                        </div>;
                      })}
                    </div>
                  </div> : null}

                  {alternatives.length===0 || isRoll ? <div className="mt-4 rounded-2xl border border-teal-200 bg-teal-50 p-4">
                    <p className="text-xs font-black uppercase tracking-wide text-teal-800">Explore better pricing at higher volumes</p>
                    <p className="mt-1 text-xs text-slate-700">Choose a volume to request an updated price from Stark Packmate. Your current quotation stays unchanged until a revised offer is approved.</p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-3">
                      {suggestedRequests.map(quantity=><div key={quantity} className="rounded-xl border border-teal-200 bg-white p-3">
                        <p className="text-sm font-black text-slate-900">{quantity.toLocaleString('en-IN')} {isRoll?'kg':'pcs'}</p>
                        <p className="mt-1 text-[11px] text-slate-600">Volume pricing on request</p>
                        <QuoteVolumeOptionAction token={token} lineLabel={name} quantity={quantity} unitPrice={null} productTotal={null} currency={line.currency||currency} quantityUnit={isRoll?'kg':'pcs'}/>
                      </div>)}
                    </div>
                  </div>:null}
                  <div className="mt-4 flex flex-wrap gap-2">
                    {!isRoll&&!kld?.public_token&&/center seal|3 side seal|three side seal/i.test(String(family?.name??''))?<a target="_blank" rel="noopener noreferrer" className="inline-flex rounded-xl border border-cyan-200 bg-cyan-50 px-3 py-2 text-xs font-black text-cyan-800" href={`/api/public/quote-kld/${token}/${line.id}`}>View pouch KLD ↗</a>:null}
                    {kld?.public_token?<a target="_blank" rel="noopener noreferrer" className="inline-flex rounded-xl border border-cyan-200 bg-cyan-50 px-3 py-2 text-xs font-black text-cyan-800" href={`/api/public/packaging-kld/${kld.public_token}`}>View KLD / dieline ↗</a>:null}
                    <a target="_blank" rel="noopener noreferrer" className="inline-flex rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-800" href={`/quote-review/${token}/brochure/${line.id}`}>View product details ↗</a>
                    {mappedBrochureFamilies.has(String(line.packaging_family_id))?<a target="_blank" rel="noopener noreferrer" className="inline-flex rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-black text-blue-800" href={`/public/quote-review/${token}/brochure/${line.id}`}>View approved product brochure ↗</a>:null}
                  </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {taxTotal>0?<div className="mt-4 flex items-center justify-between rounded-2xl bg-slate-50 p-4 text-sm font-bold text-slate-700"><span>GST</span><span>{money(taxTotal,currency)}</span></div>:null}
          <div className="mt-3 flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4"><span className="font-black text-slate-900">Total incl. GST</span><span className="text-xl font-black text-emerald-700">{money(total,currency)}</span></div>
          {quote.notes_customer ? <div className="mt-4 rounded-2xl bg-slate-50 p-4 text-sm font-semibold text-slate-600">{quote.notes_customer}</div> : null}
        </section>

        <section className="rounded-3xl border border-violet-200 bg-white p-5 shadow-sm sm:p-6">
          <p className="text-xs font-black uppercase tracking-[0.16em] text-violet-700">Artwork & Files</p>
          <h2 className="mt-1 text-xl font-black">Your artwork and design files</h2>
          <p className="mt-2 text-sm font-semibold text-slate-600">Open any artwork or proof associated with this quotation. If artwork has not been supplied yet, use the KLD shown with the product above.</p>
          {artworkAttachments.length ? <div className="mt-4 grid gap-3 md:grid-cols-2">{artworkAttachments.map((attachment: any) => <a key={attachment.id} target="_blank" rel="noopener noreferrer" href={`/api/public/quote-attachment/${token}/${attachment.id}`} className="rounded-2xl border border-slate-200 bg-slate-50 p-4 transition hover:border-violet-300 hover:bg-violet-50"><div className="text-[10px] font-black uppercase tracking-wide text-violet-600">{label(attachment.attachment_type || 'Artwork')}</div><div className="mt-1 text-sm font-black text-slate-900">{attachment.file_name}</div><div className="mt-2 text-xs font-bold text-slate-500">Open attachment ↗</div></a>)}</div> : <div className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm font-semibold text-slate-500">No customer artwork or in-progress design file has been attached to this lead yet.</div>}
        </section>

        {isStarkPackmateOrganization(org) ? (
          <section className="rounded-3xl border border-blue-200 bg-white p-5 shadow-sm sm:p-6">
            <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-700">Terms & Conditions</p>
            <h2 className="mt-1 text-xl font-black">{STARK_PACKMATE_POLICY_TITLE}</h2>
            <p className="mt-2 text-sm font-semibold text-slate-600">{STARK_PACKMATE_POLICY_INTRO}</p>
            <a target="_blank" rel="noopener noreferrer" href={`/api/quotes/${quote.id}/pdf?token=${token}&download=1`} className="mt-3 inline-flex rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white">Download quotation with complete policy (PDF)</a>
            <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <summary className="cursor-pointer text-sm font-bold text-slate-900">Read all 12 policy sections</summary>
              <div className="mt-4 space-y-4">
                {STARK_PACKMATE_POLICY.map(section => (
                  <div key={section.title}><h3 className="text-sm font-black">{section.title}</h3><ul className="mt-2 list-disc space-y-1 pl-5">{section.points.map(point=><li key={point} className="text-sm text-slate-700">{point}</li>)}</ul></div>
                ))}
                <p className="text-sm font-semibold text-slate-700">{STARK_PACKMATE_POLICY_ACKNOWLEDGEMENT}</p>
              </div>
            </details>
          </section>
        ) : null}

        <section className="rounded-3xl border border-emerald-200 bg-white p-5 shadow-sm sm:p-6">
          <p className="text-xs font-black uppercase tracking-[0.16em] text-emerald-700">Your Decision</p>
          <h2 className="mt-1 text-xl font-black">Approve & sign, request a revision, or reject</h2>
          <p className="mt-2 text-sm font-semibold text-slate-600">Approve the commercial quote by typing the authorized signer name. If anything needs to change before approval, send Sales a revision request instead. You can also reject the quote and provide the reason. Your response is recorded against this quote and Sales is notified.</p>
          <QuoteDecisionForm token={token} initialDecision={meta.customer_quote_decision ?? null} initialSigner={meta.customer_quote_signer_name ?? null} initialComment={meta.customer_quote_revision_comment ?? meta.customer_quote_rejection_comment ?? null} initialReviewedAt={meta.customer_quote_decision_at ?? null} />
        </section>

        <section className="rounded-3xl border border-cyan-200 bg-cyan-50 p-5 sm:p-6"><p className="text-xs font-black uppercase tracking-[0.16em] text-cyan-700">Next Step</p><h2 className="mt-1 text-xl font-black">Artwork approval follows quotation approval</h2><p className="mt-2 text-sm font-semibold text-slate-600">Once the quotation is approved, the final artwork is prepared on the selected KLD and shared for your approval before production.</p></section>
      </div>
    </main>
  );
}
