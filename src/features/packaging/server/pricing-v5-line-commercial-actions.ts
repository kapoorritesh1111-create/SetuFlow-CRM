'use server';

import { revalidatePath } from 'next/cache';
import { requireWorkspace } from '@/lib/workspace/auth';
import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/service-role';
import { canShareStarkCustomerQuote } from '@/lib/workspace/permissions';
import { STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { starkQuoteDiscountThreshold } from '@/lib/quotes/stark-discount-policy';

const LOCKED=new Set(['accepted','rejected','expired','cancelled','declined','sent','approval_pending','superseded']);
const APPROVAL_THRESHOLD_PERCENT=15;


async function context(quoteId:string,leadId:string){
  const workspace=await requireWorkspace();
  if(!workspace?.user||!workspace?.organization||!workspace?.membership) throw new Error('Not authenticated in an active workspace.');
  const supabase:any=await createClient();
  const {data:quote,error}=await supabase.from('quotes')
    .select('id,organization_id,lead_id,status,current_version_id')
    .eq('organization_id',workspace.organization.id)
    .eq('id',quoteId)
    .maybeSingle();
  if(error||!quote?.id) throw new Error('Quote not found in this workspace.');
  if(quote.lead_id&&quote.lead_id!==leadId) throw new Error('Quote does not belong to this lead.');
  if(LOCKED.has(String(quote.status??'').toLowerCase())) throw new Error('This quote is locked or pending approval.');
  if(!quote.current_version_id) throw new Error('A current quote version is required.');
  return {workspace,quote};
}

function refresh(leadId:string){
  revalidatePath('/quotes');
  revalidatePath('/leads');
  revalidatePath(`/leads/${leadId}`);
  revalidatePath(`/leads/${leadId}/quote`);
}

export async function removePackagingPricingV5QuoteLine(params:{quoteId:string;leadId:string;lineId:string}){
  try{
    const {workspace,quote}=await context(params.quoteId,params.leadId);
    const service:any=createServiceRoleClient();
    if(!service) return {ok:false,error:'Pricing persistence service is unavailable.'};
    const {data,error}=await service.rpc('app_delete_packaging_v5_quote_line_tx',{
      p_organization_id:workspace.organization!.id,
      p_quote_id:quote.id,
      p_lead_id:params.leadId,
      p_line_id:params.lineId,
    });
    if(error) return {ok:false,error:error.message??'Packaging quote line could not be removed.'};
    refresh(params.leadId);
    return {ok:true,lineId:params.lineId,quoteVersionId:Array.isArray(data)?data[0]?.quote_version_id:null};
  }catch(error){
    return {ok:false,error:error instanceof Error?error.message:'Packaging quote line remove failed.'};
  }
}

export async function adjustPackagingPricingV5QuoteLine(params:{
  quoteId:string;
  leadId:string;
  lineId:string;
  discountType:'none'|'percent'|'amount'|'customer_price';
  discountValue:number;
  reason?:string;
}){
  try{
    const {workspace,quote}=await context(params.quoteId,params.leadId);
    const type=params.discountType==='percent'||params.discountType==='amount'||params.discountType==='customer_price'?params.discountType:'none';
    const value=type==='none'?0:Number(params.discountValue??0);
    if(!Number.isFinite(value)||value<0) return {ok:false,error:'Discount must be zero or greater.'};
    if(type==='percent'&&value>=100) return {ok:false,error:'Percentage discount must be less than 100%.'};
    if(type==='customer_price'&&value<=0) return {ok:false,error:'Customer price must be greater than zero.'};
    const service:any=createServiceRoleClient();
    if(!service) return {ok:false,error:'Pricing persistence service is unavailable.'};
    let approvalThreshold=APPROVAL_THRESHOLD_PERCENT;
    let rpc='app_adjust_packaging_v5_quote_line_tx';
    const reason=String(params.reason??'').trim();
    if(workspace.organization!.id===STARK_PACKMATE_ID){
      if(!canShareStarkCustomerQuote(workspace.organization!.id,workspace.currentRoles)
        ||workspace.membership!.organization_id!==workspace.organization!.id
        ||workspace.membership!.user_id!==workspace.user!.id
        ||workspace.membership!.is_active!==true) {
        return {ok:false,error:'Your role cannot adjust Stark Packmate commercial quotes.'};
      }
      if(type!=='none'&&!reason) return {ok:false,error:'Enter a reason for this price adjustment.'};
      const caller=await createClient();
      const {data:lead,error:leadError}=await caller.from('leads').select('id')
        .eq('organization_id',STARK_PACKMATE_ID).eq('id',params.leadId).maybeSingle();
      if(leadError||!lead) return {ok:false,error:'Quote lead is not available.'};
      const {data:policy,error:policyError}=await service.from('stark_pricing_discount_policy')
        .select('approval_threshold_percent').eq('organization_id',STARK_PACKMATE_ID).maybeSingle();
      if(policyError)throw new Error('Discount policy could not be loaded: '+policyError.message);
      approvalThreshold=starkQuoteDiscountThreshold(policy?.approval_threshold_percent);
      const {data:line,error:lineError}=await service.from('quote_line_items')
        .select('calculation_version,input_snapshot_json').eq('quote_id',quote.id).eq('id',params.lineId)
        .eq('line_type','packaging').maybeSingle();
      if(lineError||!line) throw new Error('This pricing line could not be verified for the discount policy.');
      if(line.calculation_version!==5) {
        if(line.input_snapshot_json?.source!=='manual_packaging_price') {
          throw new Error('Reprice this item using an approved packaging service family before adjusting the price.');
        }
      }
      rpc='app_stark_adjust_packaging_quote_line_tx';
    }
    const {data,error}=await service.rpc(rpc,{
      p_organization_id:workspace.organization!.id,
      p_quote_id:quote.id,
      p_lead_id:params.leadId,
      p_line_id:params.lineId,
      p_discount_type:type,
      p_discount_value:value,
      p_reason:reason||null,
      p_actor_user_id:workspace.user!.id,
      p_approval_threshold_percent:approvalThreshold,
    });
    if(error) return {ok:false,error:error.message??'Packaging price adjustment could not be saved.'};
    const row=Array.isArray(data)?data[0]:data;
    refresh(params.leadId);
    return {
      ok:true,
      lineId:params.lineId,
      unitPrice:Number(row?.final_unit_price??0),
      discountPercent:Number(row?.discount_percent??0),
      approvalRequired:Boolean(row?.approval_required),
    };
  }catch(error){
    return {ok:false,error:error instanceof Error?error.message:'Packaging price adjustment failed.'};
  }
}
