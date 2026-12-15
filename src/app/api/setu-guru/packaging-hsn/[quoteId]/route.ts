import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { useStarkReference } from '@/lib/quotes/stark-reference-data';
import { GST_HSN_SEARCH, isStarkHsnCompatibleWithSaleForm, normalizeIndianHsn, resolveStarkPackagingIdentity, resolveVerifiedStarkPackagingHsn } from '@/lib/quotes/stark-item-identity';
import { allocateStarkItemCodes, readStarkHsnReviews, starkHsnReviewTable } from '@/lib/quotes/stark-hsn-reviews.server';

export const dynamic = 'force-dynamic';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const fail = (error: string, status: number) => NextResponse.json({error},{status});

async function readQuote(quoteId: string) {
  const workspace = await getWorkspaceAccess();
  if (!workspace.user) return {error: fail('Sign in to review packaging HSN.',401)} as const;
  if (workspace.organization?.id !== STARK_PACKMATE_ID || !uuid.test(quoteId)) return {error: fail('Quote not found.',404)} as const;
  const db = await createClient() as any;
  const quote = await db.from('quotes').select('id,status').eq('organization_id',STARK_PACKMATE_ID).eq('id',quoteId).maybeSingle();
  if (quote.error) return {error:fail('Could not load quote.',503)} as const;
  if (!quote.data || !useStarkReference(STARK_PACKMATE_ID, quote.data.status)) return {error:fail('Only current editable Stark quotes can be classified.',404)} as const;
  const member = workspace.membership as (NonNullable<typeof workspace.membership> & {is_internal_support?: boolean}) | null;
  const canApprove = member?.organization_id === STARK_PACKMATE_ID && member.user_id === workspace.user.id &&
    member.is_active && member.is_internal_support === false && workspace.currentRoles.some(role=>role==='owner'||role==='admin');
  const lines = await db.from('quote_line_items')
    .select('id,line_type,product_id,product_variant_id,packaging_family_id,packaging_product_variation_id,packaging_size_profile_v5_id,input_snapshot_json,pricing_breakdown_json')
    .eq('quote_id',quoteId).eq('line_type','packaging').order('created_at').limit(200);
  if (lines.error) return {error: fail('Could not load the saved packaging lines.',503)} as const;
  const ids = (field:string) => [...new Set((lines.data??[]).map((line:any)=>line[field]).filter(Boolean))];
  const read = (table:string, fields:string, matches:unknown[]) => matches.length ? db.from(table).select(fields)
    .eq('organization_id',STARK_PACKMATE_ID).in('id',matches) : Promise.resolve({data:[],error:null});
  const [families, variations, variants, products, sizes] = await Promise.all([
    read('packaging_service_families','id,name',ids('packaging_family_id')),
    read('packaging_product_variations','id,sku_code,metadata,width_mm,height_mm,bottom_gusset_each_mm',ids('packaging_product_variation_id')),
    read('product_variants','id,product_id,sku_code,hsn_code,hsn_review_status',ids('product_variant_id')),
    read('products','id,sku,sku_code,hsn_code,hsn_review_status',ids('product_id')),
    read('packaging_size_profiles_v5','id,width_mm,height_mm,bottom_gusset_each_mm',
      [...new Set((lines.data??[]).map((line:any)=>line.packaging_size_profile_v5_id ?? line.input_snapshot_json?.input?.size_profile_id).filter(Boolean))]),
  ]);
  if ([families,variations,variants,products,sizes].some(result=>result.error)) return {error:fail('Could not verify existing catalog codes.',503)} as const;
  const find = (source:any,id:string) => source.data?.find((row:any)=>row.id===id);
  const rows = (lines.data??[]).flatMap((line:any)=>{
    const snap = line.input_snapshot_json ?? {};
    const variation = find(variations,line.packaging_product_variation_id);
    const size = find(sizes,line.packaging_size_profile_v5_id??snap.input?.size_profile_id) ?? variation;
    const identity = resolveStarkPackagingIdentity(line,find(families,line.packaging_family_id??snap.family_id)?.name,size);
    if (!identity) return [];
    const possibleVariant = find(variants,line.product_variant_id);
    const variant = possibleVariant?.product_id === line.product_id ? possibleVariant : null;
    const product = find(products,line.product_id);
    const savedItemCode = [snap.item_code,variant?.sku_code,variation?.sku_code,product?.sku_code,product?.sku]
      .find(code=>typeof code==='string'&&code.trim());
    const catalog = line.product_variant_id ? variant : product;
    const s = snap.input?.custom_size ?? snap.dimensions_structured ?? snap.input ?? {};
    const dimensions = [s.width_mm,s.height_mm].map(Number);
    const label = identity.label + (dimensions.every(v=>Number.isFinite(v)&&v>0) ? ' · '+dimensions.join(' × ')+' mm' : '');
    return [{ ...identity, label, lineId:line.id, itemCode:savedItemCode ?? '', catalog }];
  }) as Array<NonNullable<ReturnType<typeof resolveStarkPackagingIdentity>> & {lineId:string;itemCode:string;catalog:{hsn_code?:unknown;hsn_review_status?:unknown}|null|undefined}>;
  let numbers: Map<string,string>;
  try { numbers=await allocateStarkItemCodes(rows.filter(row=>!row.itemCode)); }
  catch { return {error:fail('Packaging item numbering is unavailable.',503)} as const; }
  rows.forEach(row=>{row.itemCode ||= numbers.get(row.key) || '';});
  const review = await readStarkHsnReviews(rows.map(row=>row.key));
  return {workspace,canApprove,rows,review} as const;
}

export async function GET(_request:Request,{params}:{params:{quoteId:string}}) {
  const r = await readQuote(params.quoteId);
  if (r.error) return r.error;
  return NextResponse.json({canApprove:r.canApprove && r.review.available, available:r.review.available, searchUrl:GST_HSN_SEARCH,
    lines:r.rows.map(({key,catalog,...row})=>({...row,identityToken:key,hsn:resolveVerifiedStarkPackagingHsn(row,r.review.codes.get(key),catalog)||null}))},
    {headers:{'Cache-Control':'private, no-store'}});
}

export async function POST(request:Request,{params}:{params:{quoteId:string}}) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return fail('Cross-origin approval is not allowed.',403);
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return fail('Expected an application/json review.',415);
  const body = await request.json().catch(()=>null);
  const hsn = normalizeIndianHsn(body?.hsn);
  if (body?.confirmed !== true || !/^(?:\d{6}|\d{8})$/.test(hsn) || !uuid.test(String(body?.lineId??''))) return fail('Enter a verified 6- or 8-digit Indian HSN and confirm the tariff check.',400);
  const r = await readQuote(params.quoteId);
  if (r.error) return r.error;
  if (!r.canApprove) return fail('A direct Stark Packmate owner or admin must approve HSN.',403);
  if (!r.review.available) return fail('HSN approval storage is unavailable.',503);
  const row = r.rows.find(line=>line.lineId===body.lineId);
  if (!row || row.itemCode!==body.itemCode || row.key!==body.identityToken) return fail('The packaging line changed. Reload it before approving.',409);
  if (!isStarkHsnCompatibleWithSaleForm(row,hsn)) {
    return fail('This HSN does not match the recorded supply form. Use a verified finished-pouch or roll classification, as applicable.',400);
  }
  const previous = resolveVerifiedStarkPackagingHsn(row,r.review.codes.get(row.key),row.catalog);
  if (previous) return previous === hsn ? NextResponse.json({hsn}) : fail('A verified code already exists. No code was overwritten.',409);
  const table = starkHsnReviewTable();
  if (!table) return fail('HSN approval storage is unavailable.',503);
  const {error} = await table.insert({organization_id:STARK_PACKMATE_ID,identity_key:row.key,hsn_code:hsn,verified_by:r.workspace.user!.id});
  if (error?.code==='23505') return fail('Another reviewer saved this item first. Reload to see their code.',409);
  if (error) return fail('HSN was not saved.',503);
  return NextResponse.json({hsn});
}
