'use server';
import {revalidatePath} from 'next/cache';
import {requireAdminWorkspace} from '@/lib/workspace/auth';
import {createServiceRoleClient} from '@/lib/supabase/service-role';
import {STARK_QUOTE_MAX_SELF_DISCOUNT_PERCENT} from '@/lib/quotes/stark-discount-policy';
const ORG='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
export async function saveStarkDiscountPolicy(formData:FormData){
 try{
   const workspace=await requireAdminWorkspace();
   if(workspace?.organization?.id!==ORG||!workspace.user?.id)throw new Error('Stark Packmate pricing administrator required.');
   const entered=String(formData.get('approval_threshold_percent')??'').trim();
   const threshold=Number(entered);
   if(!entered||!Number.isFinite(threshold)||threshold<0||threshold>STARK_QUOTE_MAX_SELF_DISCOUNT_PERCENT)throw new Error('Approval threshold must be from 0% to 5%.');
   const service:any=createServiceRoleClient();
   if(!service)throw new Error('Pricing configuration service unavailable.');
   const {error}=await service.from('stark_pricing_discount_policy').upsert({
    organization_id:ORG,approval_threshold_percent:threshold,updated_by:workspace.user.id,updated_at:new Date().toISOString(),
   },{onConflict:'organization_id'});
   if(error)throw new Error(error.message);
   revalidatePath('/admin/stark-pricing-discounts');
   return {ok:true,threshold};
 }catch(e){return {ok:false,error:e instanceof Error?e.message:'Discount policy update failed.'};}
}
