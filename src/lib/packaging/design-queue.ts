import { createClient } from '@/lib/supabase/server';
import { readPackagingKpiPages } from '@/lib/reporting/packaging-kpis';
import {
  derivePackagingDesignReadiness,
  packagingProductNeedsDesign,
  type PackagingDesignProof,
  type PackagingDesignSource,
  type PackagingDesignStatus,
  type PackagingProofStatus,
} from '@/lib/packaging/design-proof';

export type PackagingDesignRequest = {
  requested?: boolean;
  requested_at?: string | null;
  requested_by?: string | null;
  due_date?: string | null;
  notes?: string | null;
  status?: string | null;
  assigned_to?: string | null;
  assigned_at?: string | null;
  assigned_by?: string | null;
} | null;

export type PackagingDesignQueueItem = {
  lineId: string;
  quoteId: string;
  quoteNumber: string | null;
  quoteStatus: string;
  leadId: string | null;
  companyName: string | null;
  quantity: number;
  unitPrice: number;
  currency: string;
  specSummary: string | null;
  artworkStatus: string | null;
  leadTime: string | null;
  updatedAt: string | null;
  sourceType: 'packaging_line' | 'design_service' | 'product_line';
  designStatus: PackagingDesignStatus;
  designSource: PackagingDesignSource | null;
  designProofStatus: PackagingProofStatus | null;
  designRequest: PackagingDesignRequest;
};

type QueryClient = Awaited<ReturnType<typeof createClient>>;
const CLOSED_QUOTE_STATUSES = ['rejected', 'expired', 'cancelled', 'declined'];

const DESIGN_ID_BATCH_SIZE = 80;
type IdRow = { id: string };
type DesignQuote = IdRow & { quote_number: string | null; lead_id: string | null; status: string | null; updated_at: string | null };
type DesignLine = IdRow & {
  quote_id: string; line_type: string; product_id: string | null; quantity: number | string | null;
  unit_price: number | string | null; currency: string | null; notes: string | null; updated_at: string | null;
  input_snapshot_json: { input?: { artwork_status?: string | null }; design_request?: PackagingDesignRequest; spec_summary?: string | null } | null;
  pricing_breakdown_json: { lead_time?: string | null } | null;
};
type DesignProduct = IdRow & { name: string | null; sku: string | null; product_family_code: string | null; enabled_capabilities: string[] | null };
type DesignQueueSource = 'quotations' | 'quote_line_items' | 'leads' | 'products' | 'packaging_proofs';
type ProofSummary = Pick<PackagingDesignProof, 'id' | 'organization_id' | 'quote_line_item_id' | 'version' | 'uploaded_at' | 'status' | 'design_source'>;

export class PackagingDesignQueueUnavailableError extends Error {
  constructor(readonly source: DesignQueueSource, readonly code: string) {
    super('The design queue source did not return a complete result.');
    this.name = 'PackagingDesignQueueUnavailableError';
  }
}

async function readDesignRows<Row extends IdRow>(source: DesignQueueSource, query: () => any) {
  try {
    return await readPackagingKpiPages<Row>(async (after, limit) => {
      let page = query().order('id', { ascending: true }).limit(limit);
      if (after !== null) page = page.gt('id', after);
      const { data, error } = await page;
      if (error || !Array.isArray(data)) throw new PackagingDesignQueueUnavailableError(source, error?.code ?? 'invalid_result');
      return data as Row[];
    });
  } catch (error) {
    if (error instanceof PackagingDesignQueueUnavailableError) throw error;
    // The cursor/row limit guard must never turn an incomplete queue into a false zero.
    throw new PackagingDesignQueueUnavailableError(source, 'incomplete_result');
  }
}

async function readDesignRowsByIdBatch<Row extends IdRow>(
  source: DesignQueueSource,
  inputIds: readonly string[],
  query: (ids: string[]) => any,
) {
  const ids = [...new Set(inputIds)];
  const result: Row[] = [];
  for (let offset = 0; offset < ids.length; offset += DESIGN_ID_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + DESIGN_ID_BATCH_SIZE);
    result.push(...await readDesignRows<Row>(source, () => query(batch)));
  }
  return result;
}

function latestProof(a: ProofSummary, b: ProofSummary) {
  return a.version - b.version
    || Date.parse(a.uploaded_at) - Date.parse(b.uploaded_at)
    || a.id.localeCompare(b.id);
}

function productArtworkStatus(product: DesignProduct | null | undefined): 'needs_prepress' | 'not_provided' {
  const family = String(product?.product_family_code ?? '').toLowerCase();
  const sku = String(product?.sku ?? '').toUpperCase();
  return family === 'prepress_artwork' || sku === 'SP-PREPRESS' ? 'needs_prepress' : 'not_provided';
}

export async function getPackagingDesignWork(organizationId: string, client?: QueryClient): Promise<PackagingDesignQueueItem[]> {
  const supabase = ((client ?? (await createClient())) as any);

  const quotes = await readDesignRows<DesignQuote>('quotations', () => supabase
    .from('quotes')
    .select('id, quote_number, lead_id, status, updated_at')
    .eq('organization_id', organizationId)
    .not('status', 'in', `(${CLOSED_QUOTE_STATUSES.join(',')})`));
  if (!quotes.length) return [];

  // Quote line items use the quote relation for tenancy and have no
  // organization_id of their own. Only IDs already visible in this session
  // and belonging to the selected organization are used here.
  const lines = await readDesignRowsByIdBatch<DesignLine>('quote_line_items', quotes.map(quote => quote.id), ids => supabase
    .from('quote_line_items')
    .select('id, quote_id, line_type, product_id, quantity, unit_price, currency, notes, input_snapshot_json, pricing_breakdown_json, updated_at')
    .in('quote_id', ids)
    .in('line_type', ['packaging', 'product']));
  if (!lines.length) return [];

  const quoteById = new Map(quotes.map(quote => [quote.id, quote]));
  const leadIds = lines.flatMap(line => { const leadId = quoteById.get(line.quote_id)?.lead_id; return leadId ? [leadId] : []; });
  const productIds = lines.flatMap(line => line.product_id ? [line.product_id] : []);
  const [leadRows, productRows, proofRows] = await Promise.all([
    readDesignRowsByIdBatch<IdRow & { company_name: string | null }>('leads', leadIds, ids => supabase
      .from('leads').select('id, company_name').eq('organization_id', organizationId).in('id', ids)),
    readDesignRowsByIdBatch<DesignProduct>('products', productIds, ids => supabase
      .from('products').select('id, name, sku, product_family_code, enabled_capabilities').eq('organization_id', organizationId).in('id', ids)),
    readDesignRowsByIdBatch<ProofSummary>('packaging_proofs', lines.map(line => line.id), ids => supabase
      .from('packaging_proofs').select('id, organization_id, quote_line_item_id, version, uploaded_at, status, design_source')
      .eq('organization_id', organizationId).in('quote_line_item_id', ids)),
  ]);

  const companyByLeadId = new Map(leadRows.map(lead => [lead.id, lead.company_name]));
  const productById = new Map(productRows.map(product => [product.id, product]));
  const latestProofByLineId = new Map<string, ProofSummary>();
  for (const proof of proofRows) {
    const prior = latestProofByLineId.get(proof.quote_line_item_id);
    if (!prior || latestProof(proof, prior) > 0) latestProofByLineId.set(proof.quote_line_item_id, proof);
  }

  const queue: PackagingDesignQueueItem[] = lines.flatMap((line): PackagingDesignQueueItem[] => {
    const quote = quoteById.get(line.quote_id);
    if (!quote) return [];

    const isPackagingLine = line.line_type === 'packaging';
    const product = line.product_id ? productById.get(line.product_id) : null;
    const isDesignService = line.line_type === 'product' && packagingProductNeedsDesign(product);
    const isAccepted = String(quote.status ?? '').toLowerCase() === 'accepted';
    const isProductionDesignLine = isPackagingLine || isDesignService;
    const snapshot = line.input_snapshot_json ?? {};
    const snapshotArtworkStatus = snapshot?.input?.artwork_status ?? null;
    const designRequest = snapshot?.design_request ?? null;
    const explicitlyRequested = Boolean(designRequest?.requested);
    const preAcceptanceNeedsDesign = explicitlyRequested || (isPackagingLine ? snapshotArtworkStatus !== 'print_ready' : isDesignService);
    const readiness = derivePackagingDesignReadiness(latestProofByLineId.get(line.id));

    if (!isProductionDesignLine || readiness.ready || (!isAccepted && !preAcceptanceNeedsDesign)) return [];

    const sourceType: PackagingDesignQueueItem['sourceType'] = isPackagingLine ? 'packaging_line' : isDesignService ? 'design_service' : 'product_line';
    const artworkStatus = readiness.status === 'revision_required' ? 'needs_prepress' : (snapshotArtworkStatus ?? productArtworkStatus(product));
    const productSummary = product?.name ? `${product.name}${line.notes ? ` — ${line.notes}` : ''}` : line.notes;

    return [{
      lineId: line.id,
      quoteId: line.quote_id,
      quoteNumber: quote.quote_number ?? null,
      quoteStatus: quote.status ?? 'draft',
      leadId: quote.lead_id ?? null,
      companyName: quote.lead_id ? (companyByLeadId.get(quote.lead_id) ?? null) : null,
      quantity: Number(line.quantity ?? 0),
      unitPrice: Number(line.unit_price ?? 0),
      currency: line.currency ?? 'INR',
      specSummary: isPackagingLine ? (snapshot?.spec_summary ?? line.notes ?? 'Packaging line') : (productSummary ?? 'Quoted product'),
      artworkStatus,
      leadTime: line.pricing_breakdown_json?.lead_time ?? null,
      updatedAt: line.updated_at ?? quote.updated_at ?? null,
      sourceType,
      designStatus: readiness.status,
      designSource: readiness.source,
      designProofStatus: readiness.proofStatus,
      designRequest,
    }];
  });

  return queue.sort((a, b) => {
    const aPriority = a.designStatus === 'revision_required' ? 0 : a.designRequest?.requested ? 1 : 2;
    const bPriority = b.designStatus === 'revision_required' ? 0 : b.designRequest?.requested ? 1 : 2;
    if (aPriority !== bPriority) return aPriority - bPriority;
    const aDue = a.designRequest?.due_date ?? '9999-12-31';
    const bDue = b.designRequest?.due_date ?? '9999-12-31';
    if (aDue !== bDue) return aDue.localeCompare(bDue);
    return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.lineId.localeCompare(b.lineId);
  });
}
