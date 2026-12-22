// Navigation only. The existing server actions remain responsible for pricing,
// buyer access, approval, and issuing the exact reviewed offer.
type Draft = {
  id: string;
  status?: string | null;
  sent_version_id?: unknown;
  industry_metadata?: unknown;
  lineItems?: Array<{ unit_price?: unknown; input_snapshot_json?: unknown }>;
};

function metadata(value: unknown) {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

export function isStarkResumableQuote(quote: Draft) {
  const status = String(quote.status ?? '').toLowerCase();
  const meta = metadata(quote.industry_metadata);
  return ['draft', 'compiled'].includes(status) && !quote.sent_version_id
    && !meta.customer_review_token && meta.estimate_kind !== 'stark_proof_estimate';
}

export function starkResumeStep(quote: Draft) {
  return quote.lineItems?.some(line => Number(line.unit_price) > 0
    && metadata(line.input_snapshot_json).source !== 'quick_quote_pending_reprice')
    && !quote.lineItems?.some(line => metadata(line.input_snapshot_json).source === 'quick_quote_pending_reprice'
      || (metadata(line.input_snapshot_json).source !== 'lead_requirement' && !(Number(line.unit_price) > 0)))
    ? 4 : 1;
}

export function quoteWorkflowHref(leadId: string, quoteId: string, step?: number, start = false) {
  const params = new URLSearchParams({ quoteId });
  if (step !== undefined) params.set('step', String(step));
  if (start) params.set('start', 'requirements');
  return '/leads/' + encodeURIComponent(leadId) + '/quote?' + params.toString();
}
