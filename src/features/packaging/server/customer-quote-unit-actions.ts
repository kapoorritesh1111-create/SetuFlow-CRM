'use server';
import {requireWorkspace} from '@/lib/workspace/auth';
import {createClient} from '@/lib/supabase/server';
import {revalidatePath} from 'next/cache';
export async function setStarkFrameCustomerQuoteUnit(args:{quoteId:string;leadId:string;lineId:string;unit:'kg'|'pcs'}){
 try{
  const workspace=await requireWorkspace();
  if(!workspace?.organization||!workspace?.user||!workspace?.membership) throw new Error('Workspace access required');
  if(workspace.organization.id!=='b97913cb-3b95-4247-8ced-ffdc0d392d2a') throw new Error('This option is only available for Stark Packmate');
  const db:any=await createClient();
  if(args.unit==='kg'){
   const {data:line,error:readError}=await db.from('quote_line_items')
    .select('input_snapshot_json').eq('quote_id',args.quoteId).eq('id',args.lineId).maybeSingle();
   if(readError||!line) throw new Error('Packaging quote line was not found.');
   const form=line.input_snapshot_json?.input?.supply_form;
   if(form!=='center_seal_roll'&&form!=='three_side_seal_roll') throw new Error('Finished pouches are quoted per piece.');
  }
  const {error}=await db.rpc('app_set_stark_frame_quote_unit_tx',{
   p_organization_id:workspace.organization.id,p_quote_id:args.quoteId,p_lead_id:args.leadId,
   p_line_id:args.lineId,p_unit:args.unit,p_actor_user_id:workspace.user.id
  });
  if(error) throw new Error(error.message);
  revalidatePath(`/leads/${args.leadId}/quote`);
  return {ok:true as const};
 }catch(e){return {ok:false as const,error:e instanceof Error?e.message:'Could not update quotation unit'};}
}
