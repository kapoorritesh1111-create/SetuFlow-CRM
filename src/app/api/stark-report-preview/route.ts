import { NextResponse } from 'next/server';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
const ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const DAY = 86400000, IST = 19800000;
const reply = (body: unknown, status=200) => NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie'}});
export async function GET() {
  try {
    const ws = await getWorkspaceAccess();
    if (!ws.user) return reply({error:'Sign in to Setu Flow first.'},401);
    const db = createAdminSupabaseClient() as any;
    if (!db) return reply({error:'Reporting service unavailable.'},503);
    // This dedicated report targets Stark Packmate, regardless of the active workspace cookie.
    // Authorize against the signed-in user's actual, active target-organization membership.
    const {data:targetMember,error:membershipError}=await db.from('organization_members')
      .select('id,is_active,is_internal_support').eq('organization_id',ORG)
      .eq('user_id',ws.user.id).eq('is_active',true).maybeSingle();
    if(membershipError) return reply({error:'Unable to verify report access.'},503);
    if(!targetMember) return reply({error:'An active Stark Packmate membership is required.'},403);
    const {data:roleRows,error:roleError}=await db.from('user_roles')
      .select('roles(name)').eq('organization_member_id',targetMember.id);
    if(roleError) return reply({error:'Unable to verify report permissions.'},503);
    const allowed=(roleRows??[]).some((r:any)=>['owner','admin'].includes(String(r.roles?.name??'').toLowerCase()));
    if(!allowed && !targetMember.is_internal_support) return reply({error:'Stark Packmate owner, admin or assigned internal support access is required.'},403);
    async function rows(table:string,cols:string,configure?:(q:any)=>any,org=true):Promise<any[]>{
      const out:any[]=[];
      for(let offset=0;offset<100000;offset+=1000){
        let q=db.from(table).select(cols);if(org)q=q.eq('organization_id',ORG);if(configure)q=configure(q);
        const {data,error}=await q.order('id').range(offset,offset+999);
        if(error)throw new Error(table);out.push(...(data??[]));if((data??[]).length<1000)return out;
      }throw new Error('Report row limit');
    }
    const [leads,intakes,inquiries,quotes,history,pipelines,meetings,members,families,activities,followups,audits]=await Promise.all([
      rows('leads','id,created_at,created_by,owner_user_id,company_name,source_type,source_label,lead_type,stage_id,main_product_category,product_type,deal_value,deal_currency'),
      rows('lead_intake_staging','id,qualified_lead_id,qualified_at,qualified_by,company_name,person_name,contact_name,source_provider,channel_source,setu_assigned_user_id,setu_assigned_name,packaging_type,pouch_type'),
      rows('lead_intake_inquiries','id,intake_id,started_at,qualified_at,qualified_by,qualified_lead_id,provider,status'),
      rows('quotes','id,created_at,created_by,lead_id,quote_number,status,sent_at,source_type'),
      rows('lead_stage_history','id,lead_id,to_stage_id,changed_at,changed_by'),
      rows('pipelines','id'),
      rows('calendar_events','id,starts_at,created_at,created_by,owner_user_id,title,status,meeting_metadata',q=>q.eq('meeting_metadata->>sales_meeting','true')),
      rows('organization_members','id,user_id,display_name,is_active,is_internal_support'),
      rows('packaging_service_families','id,name'),
      rows('lead_activities','id,actor_user_id,lead_id,occurred_at,kind'),
      rows('lead_follow_ups','id,lead_id,assigned_user_id,created_at,scheduled_at,completed_at,status,created_by'),
      rows('audit_logs','id,actor_user_id,created_at')
    ]);
    const stageRows=await rows('pipeline_stages','id,name,is_won,is_lost',q=>q.in('pipeline_id',pipelines.map(x=>x.id)),false);
    const stages=new Map(stageRows.map(x=>[x.id,x]));
    const familyNames=new Map(families.map(x=>[x.id,x.name]));
    const quoteFamilies=new Map<string,Set<string>>();
    for(let i=0;i<quotes.length;i+=150){
      const batch=quotes.slice(i,i+150).map(x=>x.id);
      const lines=await rows('quote_line_items','id,quote_id,packaging_family_id',q=>q.in('quote_id',batch),false);
      for(const line of lines){const name=familyNames.get(line.packaging_family_id);if(name){if(!quoteFamilies.has(line.quote_id))quoteFamilies.set(line.quote_id,new Set());quoteFamilies.get(line.quote_id)!.add(name);}}
    }
    const memberMap=new Map(members.map(x=>[x.user_id,x]));
    const roles=members.length?await rows('user_roles','id,organization_member_id,roles(name)',q=>q.in('organization_member_id',members.map(x=>x.id)),false):[];
    const roleMap=new Map<string,string[]>();for(const x of roles){const name=x.roles?.name;if(name){const a=roleMap.get(x.organization_member_id)??[];a.push(name);roleMap.set(x.organization_member_id,a);}}
    const users=members.map(x=>({id:x.user_id,name:x.display_name||'Unnamed user',active:x.is_active,support:x.is_internal_support,roles:roleMap.get(x.id)??[]}));
    const intakeMap=new Map(intakes.map(x=>[x.id,x]));
    const linked=new Set([...intakes,...inquiries].map(x=>x.qualified_lead_id).filter(Boolean));
    const leadMap=new Map(leads.map(x=>[x.id,x]));
    const tidy=(v:any)=>String(v??'').trim();
    const source=(v:any)=>tidy(v)||'Unspecified';
    const ldim=(l:any)=>({customer:tidy(l?.company_name)||'Unnamed customer',source:source(l?.source_type),type:linked.has(l?.id)?'Inbound-linked':'Other CRM',product:[tidy(l?.main_product_category||l?.product_type)].filter(Boolean),stage:stages.get(l?.stage_id)?.name||'Unspecified'});
    const idim=(i:any,p:any)=>({customer:tidy(i?.company_name||i?.person_name||i?.contact_name)||'Unnamed inquiry',source:source(i?.source_provider||p),type:'Inbound-linked',product:[tidy(i?.pouch_type||i?.packaging_type)].filter(Boolean),stage:tidy(i?.status)||'Unspecified'});
    const events:any[]=[];
    const add=(metric:string,id:string,at:any,user:any,dim:any,extra:any={})=>{if(at&&Number.isFinite(Date.parse(at)))events.push({metric,id,at,user:user||'',...dim,...extra});};
    for(const x of inquiries){const i=intakeMap.get(x.intake_id);add('inquiries',x.id,x.started_at,i?.setu_assigned_user_id,idim(i,x.provider),{ref:x.intake_id,entity:'inbound',stage:x.status||'Unspecified'});}
    for(const l of leads){const dim=ldim(l);add('leads',l.id,l.created_at,l.created_by,dim,{ref:l.id,entity:'lead'});if(linked.has(l.id))add('converted',l.id,l.created_at,l.created_by,dim,{ref:l.id,entity:'lead'});}
    for(const q of quotes){const l=leadMap.get(q.lead_id),dim=ldim(l);add('quotes',q.id,q.created_at,q.created_by,{...dim,source:source(l?.source_type||q.source_type),product:Array.from(quoteFamilies.get(q.id)??new Set(dim.product)),stage:q.status||'Unspecified'},{ref:q.id,entity:'quote',number:q.quote_number||''});}
    const first=new Map<string,any>();for(const x of history){if(stages.get(x.to_stage_id)?.is_won&&leadMap.has(x.lead_id)&&(!first.has(x.lead_id)||Date.parse(x.changed_at)<Date.parse(first.get(x.lead_id).changed_at)))first.set(x.lead_id,x);}
    for(const [id,x] of first){const l=leadMap.get(id),dim=ldim(l);add('wins',id,x.changed_at,x.changed_by,{...dim,stage:'Won'},{ref:id,entity:'lead',value:Number(l?.deal_value)||0,currency:l?.deal_currency||''});}
    for(const x of activities){const l=leadMap.get(x.lead_id);add('activities',x.id,x.occurred_at,x.actor_user_id,ldim(l),{ref:x.lead_id,entity:'lead',number:x.kind||''});}
    for(const x of followups){const l=leadMap.get(x.lead_id);add('followups',x.id,x.created_at,x.created_by||x.assigned_user_id,{...ldim(l),stage:x.status||'Unspecified'},{ref:x.lead_id,entity:'lead',scheduled:x.scheduled_at,completed:x.completed_at});}
    const meetingList=meetings.map(x=>{const m=x.meeting_metadata??{},isInbound=m.entity_type==='inbound_lead',dim=isInbound?idim(intakeMap.get(m.entity_id),''):ldim(leadMap.get(m.entity_id));return {id:x.id,at:x.created_at,starts:x.starts_at,user:x.owner_user_id||x.created_by||'',...dim,customer:tidy(m.company_name)||dim.customer,stage:x.status==='cancelled'?'cancelled':m.meeting_status||'scheduled',booking:m.booking_type||'unspecified',ref:m.entity_id||'',entity:isInbound?'inbound':'lead',completed:m.completed_at||null};});
    for(const m of meetingList){if(m.booking!=='walk_in')add('meetings',m.id,m.at,m.user,m,{at:m.at});if(m.completed)add('meetingCompleted',m.id,m.completed,m.user,m,{at:m.completed});}
    const activityDays=new Map<string,{user:string,at:string}>();for(const x of [...audits.map(a=>({user:a.actor_user_id,at:a.created_at})),...events.filter(e=>['leads','quotes','wins','activities','followups'].includes(e.metric)),...meetings.map(m=>({user:m.created_by,at:m.created_at}))]){if(x.user&&x.at&&memberMap.has(x.user)){const day=new Date(Date.parse(x.at)+IST).toISOString().slice(0,10);activityDays.set(x.user+day,{user:x.user,at:day+'T00:00:00+05:30'});}}
    return reply({events,meetings:meetingList,users,activityDays:Array.from(activityDays.values()),updatedAt:new Date().toISOString(),organization:'Stark Packmate'});
  }catch(error){console.error('Stark report failed',error instanceof Error?error.message:'Unknown');return reply({error:'Live report could not load. Retry or contact SETU support.'},500);}
}