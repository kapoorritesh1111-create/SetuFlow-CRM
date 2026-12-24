import { STARK_PROOF_ESTIMATE, STARK_PROOF_ESTIMATE_ROLES, isStarkProofEstimatePreview } from '@/lib/quotes/stark-proof-estimate';
import { hasCanonicalWorkspaceRole } from '@/lib/workspace/roles';
import StarkProofEstimateSummary from '@/features/packaging/components/stark-proof-estimate-summary';
import { quoteLineGst, STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { summarizeStarkQuotePreview, useStarkReference } from '@/lib/quotes/stark-reference-data';
import Link from 'next/link';
import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { EmptyState } from '@/components/ui/empty-state';
import { hasSupabaseEnv } from '@/lib/env';
import { getLeadProfileData } from '@/lib/queries/leads';
import { getWorkspaceRenderAccess } from '@/lib/workspace/render-access';
import { canShareStarkCustomerQuote } from '@/lib/workspace/permissions';
import WorkflowToast from '@/features/leads/canonical/WorkflowToast';
import { CHAT_CONVERSATION_ID } from '@/features/setu-chat/pilot';
import { DiscountApprovalReceiptLink } from '@/features/setu-chat/discount-approval-receipt-link';
import { getDiscountApprovalReceiptHref } from '@/features/setu-chat/discount-approval.server';
import CanonicalQuoteBuilderApprovalQueueV2 from '@/features/quotes/canonical/CanonicalQuoteBuilderApprovalQueueV2';
import PricingV4SalesConfigurator from '@/features/packaging/components/pricing-v4-sales-configurator';
import PremiumPackagingQuoteBuilderV5 from '@/features/packaging/components/premium-packaging-quote-builder-v5';
import { createClient } from '@/lib/supabase/server';
import { getOrganizationVerticals } from '@/lib/verticals/capability';
import { getPackagingFamilies, getPackagingTemplates, getQuoteOptionalCharges, getPackagingSavedSpecs } from '@/lib/packaging/queries';
import { isPackagingPricingV4EnabledForOrg, listSalesPackagingPricingV4Options } from '@/lib/packaging-pricing/sales-options';
import { isPackagingPricingV5EnabledForOrg, listSalesPackagingPricingV5Options } from '@/lib/packaging-pricing-v5/sales-options';
import { listSalesPackagingFramePricingV5Options } from '@/lib/packaging-pricing-v5/frame-sales-options';
import { listPricingV5SavedLineSummaries } from '@/lib/packaging-pricing-v5/saved-line';
import { listPricingV5FrameSavedLineSummaries } from '@/lib/packaging-pricing-v5/frame-saved-line';
import ManualPackagingQuoteSection from '@/features/packaging/components/manual-packaging-quote-section';
import QuoteDesignRequestLauncher from '@/features/packaging/components/quote-design-request-launcher';

// A temporary database outage should return a recoverable page, not a 300s Vercel timeout.
async function boundedQuoteRead<T>(operation: Promise<T>, description: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(description + ' timed out')), 15000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function readParam(value?: string | string[]) {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

function quoteFeedback(searchParams?: { quoteDraftError?: string | string[]; quoteActionError?: string | string[]; saved?: string | string[] }) {
  const actionError = readParam(searchParams?.quoteActionError).trim();
  const draftError = readParam(searchParams?.quoteDraftError).trim();
  const saved = readParam(searchParams?.saved).trim();
  if (actionError) return { kind: 'error' as const, message: `Action could not finish: ${decodeURIComponent(actionError)}` };
  if (draftError) return { kind: 'warning' as const, message: `Quote action needs attention: ${decodeURIComponent(draftError)}` };
  if (saved) return { kind: 'success' as const, message: `Saved ${saved}.` };
  return null;
}

export default async function QuotePage({
  params,
  searchParams,
}: {
  params: { leadId: string };
  searchParams?: { quoteId?: string | string[]; step?: string | string[]; editLine?: string | string[]; quoteDraftError?: string | string[]; quoteActionError?: string | string[]; saved?: string | string[]; start?: string | string[]; chatApproval?: string | string[] };
}) {
  let workspace: Awaited<ReturnType<typeof getWorkspaceRenderAccess>> | null = null;
  try {
    workspace = await boundedQuoteRead(getWorkspaceRenderAccess(), 'Quote workspace');
  } catch {
    return <EmptyState title="Workspace unavailable" description="We were unable to load your workspace. Please refresh or try again later." />;
  }

  if (!hasSupabaseEnv || workspace?.missingEnv) {
    return <EmptyState title="Configuration required" description="SETU Flow needs Supabase environment values in the current environment." />;
  }

  if (!workspace?.membership || !workspace?.organization) {
    return <EmptyState title="Workspace membership needed" description="Your account is signed in, but no active organization membership could be loaded." />;
  }

  let data: Awaited<ReturnType<typeof getLeadProfileData>>;
  try {
    data = await boundedQuoteRead(getLeadProfileData(workspace.organization.id, params.leadId), 'Lead profile');
  } catch {
    return <EmptyState title="Quotation temporarily unavailable" description="The pricing database is taking too long to respond. Your saved quote remains unchanged. Please reload shortly." />;
  }
  if (!data?.lead) {
    return <EmptyState title="Lead not found" description="The requested lead could not be loaded from the active workspace." />;
  }

  if (String(data.lead.lead_type || '').toLowerCase() === 'supplier') {
    redirect(`/leads/${params.leadId}?mode=suppliers&quoteDraftError=${encodeURIComponent('Supplier records use Cost Requests, not buyer quotes.')}`);
  }

  const quoteId = readParam(searchParams?.quoteId).trim() || null;
  const selectedQuote = quoteId ? data.quotes.find((quote: any) => quote.id === quoteId) : null;
  const starkShortFlow = workspace.organization.id === STARK_PACKMATE_ID;
  if (starkShortFlow && quoteId && !selectedQuote) {
    return <><EmptyState title="This quotation is no longer available" description="No other quotation has been opened. Return to the lead to choose a draft." />
      <Link className="inline-flex min-h-11 items-center rounded-ctl border border-line px-4 text-sm font-semibold" href={`/leads/${params.leadId}`}>Back to Lead Details</Link></>;
  }
  if (selectedQuote && String(selectedQuote.status || '').toLowerCase() === 'sent') {
    redirect(`/quotes?status=sent&mode=buyers&quoteId=${selectedQuote.id}`);
  }
  const feedback = quoteFeedback(searchParams);
  const sortedQuotes = [...data.quotes].sort((a: any, b: any) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));
  const activeQuote = (quoteId ? sortedQuotes.find((quote: any) => quote.id === quoteId) : null) ?? sortedQuotes[0] ?? null;

  const chatApproval = readParam(searchParams?.chatApproval);
  const chatApprovalReceipt = activeQuote && CHAT_CONVERSATION_ID.test(chatApproval)
    ? await getDiscountApprovalReceiptHref(chatApproval, activeQuote.id, params.leadId).catch(() => null) : null;

  if (workspace.organization.id === STARK_PACKMATE_ID &&
      (activeQuote as { industry_metadata?: Record<string, unknown> } | null)?.industry_metadata?.estimate_kind === STARK_PROOF_ESTIMATE) {
    const version = data.quoteVersions?.find(row => row.id === activeQuote.current_version_id);
    return <StarkProofEstimateSummary quote={activeQuote} version={version} leadId={params.leadId}
      canAdjust={isStarkProofEstimatePreview() && String(activeQuote.status).toLowerCase() === 'draft'
        && hasCanonicalWorkspaceRole(workspace.currentRoles, STARK_PROOF_ESTIMATE_ROLES)}/>;
  }

  // Pricing v5 is additive and has precedence only when its own flag is enabled,
  // a published/rated v5 model is available, and the quote is editable. If any
  // v5 gate fails, the existing v4 route is retained unchanged for rollback.
  let packaging: { enabled: boolean; families: any[]; templates: any[]; charges: any[]; savedSpecs: any[] } | null = null;
  let pricingV5Options: any | null = null;
  let pricingV5FrameOptions: any | null = null;
  let pricingV4Options: any | null = null;
  try {
    const supabase = await createClient();
    const verticals = await boundedQuoteRead(getOrganizationVerticals(workspace.organization.id, supabase), 'Packaging capability');
    if (verticals.packagingEnabled) {
      const [families, templates, charges, savedSpecs] = await boundedQuoteRead(Promise.all([
        getPackagingFamilies(workspace.organization.id, supabase),
        getPackagingTemplates(workspace.organization.id, supabase),
        activeQuote ? getQuoteOptionalCharges(workspace.organization.id, activeQuote.id, supabase) : Promise.resolve([]),
        getPackagingSavedSpecs(workspace.organization.id, params.leadId, supabase),
      ]), 'Packaging options');
      packaging = { enabled: true, families, templates, charges, savedSpecs };

      const editableQuote = Boolean(activeQuote && !['sent','accepted','rejected','expired','cancelled','declined'].includes(String(activeQuote.status ?? '').toLowerCase()));
      if (editableQuote) {
        const v5Enabled = await boundedQuoteRead(isPackagingPricingV5EnabledForOrg(workspace.organization.id), 'Pricing V5 availability');
        if (v5Enabled) {
          const [options,frameOptions] = await boundedQuoteRead(Promise.all([
            listSalesPackagingPricingV5Options(workspace.organization.id),
            listSalesPackagingFramePricingV5Options(workspace.organization.id),
          ]), 'Published pricing options');
          if (options.families.length && options.templates.length && options.sizes.length && options.constructions.length) pricingV5Options = options;
          if (frameOptions.families.length && frameOptions.templates.length) pricingV5FrameOptions = frameOptions;
        }

        if (!pricingV5Options && !pricingV5FrameOptions) {
          const v4Enabled = await isPackagingPricingV4EnabledForOrg(workspace.organization.id);
          if (v4Enabled) {
            const options = await listSalesPackagingPricingV4Options(workspace.organization.id);
            if (options.families.length && options.templates.length) pricingV4Options = options;
          }
        }
      }
    }
  } catch {
    // A v5 readiness/query failure cannot break quoting. Fall back to the
    // existing v4/legacy packaging behavior rather than exposing partial v5.
    pricingV5Options = null;
    pricingV5FrameOptions = null;
    pricingV4Options = null;
  }

  const canonicalPackaging = pricingV5Options || pricingV5FrameOptions || pricingV4Options ? null : packaging;
  // Quick Quote transfer lines do not yet have a governed V5 pricing snapshot.
  // Preserve every distinct product/size as a visible, unpriced requirement.
  const pendingQuickQuoteLines = activeQuote ? (activeQuote.lineItems as any[])
    .filter((line:any)=>line.input_snapshot_json?.source==='quick_quote_pending_reprice')
    .map((line:any,index:number)=>{
      const snapshot=line.input_snapshot_json??{};
      const input=snapshot.input??{};
      const dimensions=input.custom_size
        ? `${input.custom_size.width_mm} × ${input.custom_size.height_mm} mm (custom)`
        : input.width_mm&&input.height_mm ? `${input.width_mm} × ${input.height_mm} mm` : 'Selected standard size';
      return {id:String(line.id),index:index+1,engine:String(snapshot.engine??''),dimensions,
        quantity:Number(input.quantity??line.quantity??0),construction:String(input.construction_id??''),
        sizeId:String(input.size_profile_id??''),extras:Array.isArray(input.selected_charge_codes)?input.selected_charge_codes:[],
        templateId:String(line.packaging_template_id??''),notes:String(line.notes??'')};
    }) : [];
  const savedPricingV5Lines = activeQuote ? listPricingV5SavedLineSummaries(activeQuote.lineItems as any[]) : [];
  const savedFrameQuantities = new Map((activeQuote?.lineItems ?? []).map((line: any) => [String(line.id), Number(line.quantity)]));
  const savedPricingV5FrameLines = activeQuote ? listPricingV5FrameSavedLineSummaries(activeQuote.lineItems as any[])
    .map(line => ({ ...line, productionQuantity: savedFrameQuantities.get(line.lineId) })) : [];
  const savedLabelLines = activeQuote ? (activeQuote.lineItems as any[])
    .filter((line:any)=>String(line.input_snapshot_json?.calculation_engine_key??'')==='label_workbook_v5')
    .map((line:any)=>({
      lineId:String(line.id),label:'Labels · '+String(line.input_snapshot_json?.result?.specification??line.input_snapshot_json?.input?.code??''),
      familySlug:'labels',sizeLabel:String(line.input_snapshot_json?.input?.width_mm??'')+' × '+String(line.input_snapshot_json?.input?.height_mm??'')+' mm',
      quantity:Number(line.quantity??0),unitPrice:Number(line.unit_price??0),
      baseUnitPrice:Number(line.catalog_price_amount??line.unit_price??0),customerQuoteUnit:'pcs',
      input:line.input_snapshot_json?.input??{},
    })) : [];
  const usesStarkReference = Boolean(activeQuote && useStarkReference(workspace.organization.id, activeQuote.status ?? undefined));
  const quoteCurrency = String((usesStarkReference ? activeQuote?.display_currency : undefined) || activeQuote?.currency || data.lead?.deal_currency || 'INR').toUpperCase();
  const pricingLineTotal = activeQuote ? (activeQuote.lineItems as any[]).reduce((sum:number,line:any)=>sum+(Number(line.quantity||0)*Number(line.unit_price||line.catalog_price_amount||0)),0) : 0;
  const optionalChargeTotal = (packaging?.charges ?? []).reduce((sum:number,item:any)=>sum+Math.max(0,Number(item.amount??0)),0);
  const v5TaxTotal = activeQuote ? (activeQuote.lineItems as any[]).reduce((sum:number,line:any)=>sum+quoteLineGst(line,workspace.organization?.id),0) : 0;
  const commercialQuoteLines = activeQuote ? (activeQuote.lineItems as any[]).filter((line:any)=>
    !(line.input_snapshot_json?.source==='lead_requirement' && Number(line.unit_price??0)<=0)
  ) : [];
  const liveQuoteTotal = usesStarkReference
    ? summarizeStarkQuotePreview(quoteCurrency, commercialQuoteLines, packaging?.charges ?? [], v5TaxTotal)?.net ?? Number.NaN
    : pricingLineTotal + optionalChargeTotal + v5TaxTotal;
  const activeQuoteLineCount = commercialQuoteLines.length;
  const activeRequestedQuantity = commercialQuoteLines.reduce((sum:number,line:any)=>sum+Math.max(0,Number(line.quantity??0)),0);
  const workflowStep = Math.min(4,Math.max(1,Number(readParam(searchParams?.step).trim() || '1') || 1));
  const manualPricingFamilies = (packaging?.families ?? []).filter((family:any)=>family.is_quoteable===true && !family.pricing_engine_type && (workspace.organization?.id===STARK_PACKMATE_ID || family.slug==='spout-pouches'));
  const manualPackagingLines = activeQuote ? (activeQuote.lineItems as any[]).filter((line:any)=>line.line_type==='packaging' && manualPricingFamilies.some((family:any)=>family.id===line.packaging_family_id) && line.input_snapshot_json?.source==='manual_packaging_price') : [];
  const showStarkDesignHandoff = String((workspace.organization as any)?.slug ?? '').toLowerCase() === 'starkpackmate';

  const compactStarkReview = starkShortFlow && workflowStep >= 4 && Boolean(activeQuote && (pricingV5Options || pricingV5FrameOptions));
  const quoteStudio = (pricingV5Options || pricingV5FrameOptions) && activeQuote ? (
        <PremiumPackagingQuoteBuilderV5
          quoteId={activeQuote.id}
          leadId={params.leadId}
          buyerName={String(data.lead.company_name || data.lead.contact_name || 'Buyer quote')}
          quoteNumber={String(activeQuote.quote_number || ('Q-'+activeQuote.id.slice(0,8).toUpperCase()))}
          status={String(activeQuote.status || 'draft').replaceAll('_',' ')}
          currency={quoteCurrency}
          supOptions={pricingV5Options}
          starkLabelQuoteable={workspace.organization.id==='b97913cb-3b95-4247-8ced-ffdc0d392d2a'}
          frameOptions={pricingV5FrameOptions}
          supSavedLines={savedPricingV5Lines}
          frameSavedLines={savedPricingV5FrameLines}
          labelSavedLines={savedLabelLines}
          quoteTotal={liveQuoteTotal}
          quoteLineCount={activeQuoteLineCount}
          requestedQuantity={activeRequestedQuantity}
          initialStep={workflowStep}
          shortFlow={starkShortFlow}
          startFromRequirement={starkShortFlow && readParam(searchParams?.start) === 'requirements'}
          initialEditLine={readParam(searchParams?.editLine).trim() || null}
        />
      ) : null;

  return (
    <>
      {feedback ? <WorkflowToast kind={feedback.kind} message={feedback.message} /> : null}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-3 py-3 shadow-sm dark:border-slate-700 dark:bg-slate-900 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <Link href={`/leads/${params.leadId}`} className="inline-flex min-h-11 shrink-0 items-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100">
            ← Back to Lead Details
          </Link>
          <div className="min-w-0">
            <div className="truncate text-sm font-black text-slate-950 dark:text-white">{String(data.lead.company_name || data.lead.contact_name || 'Lead')}</div>
            <div className="mt-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-300">{activeQuote ? `${String(activeQuote.quote_number || ('Q-'+activeQuote.id.slice(0,8).toUpperCase()))} · ${String(activeQuote.status || 'draft').replaceAll('_',' ')}` : 'Quote workspace'}</div>
          </div>
        </div>
        <Link href="/leads" className="inline-flex min-h-11 items-center text-xs font-black text-blue-700 hover:underline dark:text-sky-300">All Leads</Link>
      </div>

      {activeQuote ? <nav aria-label="Quote steps" className="mb-4 flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-700 dark:bg-slate-900 sm:hidden">{[1,2,3,4].map((step) => <Link key={step} href={`/leads/${params.leadId}/quote?quoteId=${activeQuote.id}&step=${step}`} aria-current={workflowStep === step ? "step" : undefined} className={`flex min-h-11 min-w-[94px] shrink-0 items-center justify-center rounded-xl px-3 text-xs font-bold ${workflowStep === step ? "bg-blue-800 text-white" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-100"}`}>{["Requirements","Pricing","Commercials","Review"][step-1]}</Link>)}</nav> : null}
      {pendingQuickQuoteLines.length>0 ? (
        <section className="mb-5 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-slate-900">
          <h2 className="text-lg font-black">Quick Quote items awaiting commercial pricing ({pendingQuickQuoteLines.length})</h2>
          <p className="mt-1 text-sm">All selected products and sizes have transferred into this quote. Complete the published V5 calculation for each line before approval or customer delivery. No estimate price is approved yet.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {pendingQuickQuoteLines.map(line=>(
              <div key={line.id} className="rounded-xl border border-amber-200 bg-white p-3 text-sm">
                <p className="font-bold">Item {line.index} · {line.engine==='sup'?'Stand Up Pouch':line.engine==='frame'?'3SS / Center Seal':'Product'}</p>
                <p>{line.dimensions} · Quantity {line.quantity.toLocaleString()}</p>
                <p className="break-all text-xs text-slate-600">Construction: {line.construction||'Not specified'}</p>
                {line.extras.length>0?<p className="text-xs">Add-ons: {line.extras.join(', ')}</p>:null}
                {line.notes?<p className="mt-1 text-xs">{line.notes}</p>:null}
                <p className="mt-2 font-semibold text-amber-800">Not priced for customer</p>
                <Link className="mt-2 inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-3 py-2 text-xs font-bold text-white" href={`/leads/${params.leadId}/quote?quoteId=${activeQuote?.id}&step=2&editLine=${line.id}`}>Complete pricing for this item</Link>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {!compactStarkReview ? quoteStudio : null}

      {!pricingV5Options && !pricingV5FrameOptions && pricingV4Options && activeQuote ? (
        <div className="mb-4">
          <PricingV4SalesConfigurator quoteId={activeQuote.id} leadId={params.leadId} options={pricingV4Options} />
        </div>
      ) : null}
      <div id="quote-commercial-review">
      {chatApprovalReceipt ? <p role="status" className="rounded-card border border-success-border bg-success-bg p-3 text-sm text-success-fg">
        Approval requested in SETU Chat. <DiscountApprovalReceiptLink href={chatApprovalReceipt} cardId={chatApproval} />
      </p> : null}
      <CanonicalQuoteBuilderApprovalQueueV2
        data={data}
        quoteId={quoteId}
        step={readParam(searchParams?.step).trim() || null}
        quoteDraftError={readParam(searchParams?.quoteDraftError).trim() ? decodeURIComponent(readParam(searchParams?.quoteDraftError).trim()) : null}
        quoteActionError={readParam(searchParams?.quoteActionError).trim() ? decodeURIComponent(readParam(searchParams?.quoteActionError).trim()) : null}
        saved={readParam(searchParams?.saved).trim() || null}
        packaging={(pricingV5Options || pricingV5FrameOptions) && activeQuote ? packaging : canonicalPackaging}
        quoteOptionalCharges={packaging?.charges ?? []}
        packagingStudioMode={Boolean((pricingV5Options || pricingV5FrameOptions) && activeQuote)}
      />
      </div>

      {compactStarkReview ? <details id="packaging-quote-tools" className="scroll-mt-24 rounded-card border border-line bg-surface-1 p-3">
        <summary className="cursor-pointer py-2 text-sm font-semibold">Edit prices or manage quote items</summary>
        {quoteStudio}
      </details> : null}

      {(activeQuote && manualPricingFamilies.length) || showStarkDesignHandoff ? (
        <details className="mb-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <summary className="cursor-pointer list-none px-4 py-3 text-sm font-black text-slate-700">
            More quote tools
            <span className="ml-2 text-xs font-semibold text-slate-400">Spout Pouches · Design Collaboration</span>
          </summary>
          <div className="space-y-4 border-t border-slate-100 p-4">
            {activeQuote && manualPricingFamilies.length ? (
              <ManualPackagingQuoteSection
                quoteId={activeQuote.id}
                leadId={params.leadId}
                currency={quoteCurrency}
                families={manualPricingFamilies}
                canAdjustPrice={canShareStarkCustomerQuote(workspace.organization?.id, workspace.currentRoles)}
                lines={manualPackagingLines}
                starkQuote={starkShortFlow}
              />
            ) : null}
            {showStarkDesignHandoff ? (
              <Suspense fallback={null}>
                <QuoteDesignRequestLauncher leadId={params.leadId} />
              </Suspense>
            ) : null}
          </div>
        </details>
      ) : null}
    </>
  );
}
