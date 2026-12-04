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
    const now = Date.now(), end = Math.floor((now+IST)/DAY)*DAY-IST, start=end-28*DAY;
    const iso=(t:number)=>new Date(t).toISOString();
    const date=(t:number)=>iso(t+IST).slice(0,10);
    const index=(t:string|null)=>t ? Math.floor((Date.parse(t)-start)/(7*DAY)) : -1;
    const weeks=Array.from({length:4},(_,i)=>({from:date(start+i*7*DAY),to:date(start+(i+1)*7*DAY-DAY),inquiries:0,converted:0,other:0,leads:0,quotes:0,inboundWon:0,otherWon:0,incoming:0,outgoing:0,active:0}));
    async function rows(table:string,columns:string,configure?:(q:any)=>any,order='id'):Promise<any[]> {
      const out:any[]=[];
      for(let offset=0;offset<100000;offset+=1000){
        let q=db.from(table).select(columns).eq('organization_id',ORG);
        if(configure) q=configure(q);
        const {data,error}=await q.order(order).range(offset,offset+999);
        if(error) throw new Error(table);
        out.push(...(data??[])); if((data??[]).length<1000) return out;
      }
      throw new Error('Report row limit');
    }
    const window=(col:string)=>(q:any)=>q.gte(col,iso(start)).lt(col,iso(end));
    const [leads,links1,links2,history,pipelines,inquiries,quotes,audits,activities,members]=await Promise.all([
      rows('leads','id,created_at,created_by'),
      rows('lead_intake_staging','id,qualified_lead_id',q=>q.not('qualified_lead_id','is',null)),
      rows('lead_intake_inquiries','id,qualified_lead_id',q=>q.not('qualified_lead_id','is',null)),
      rows('lead_stage_history','id,lead_id,to_stage_id,changed_at,changed_by'),
      rows('pipelines','id'),
      rows('lead_intake_inquiries','id,started_at',window('started_at')),
      rows('quotes','id,created_at,created_by,status',window('created_at')),
      rows('audit_logs','id,actor_user_id,created_at',window('created_at')),
      rows('lead_activities','id,actor_user_id,occurred_at',window('occurred_at')),
      rows('organization_members','id,user_id,is_active,is_internal_support',q=>q.eq('is_active',true).eq('is_internal_support',false))
    ]);
    const {data:stages,error:stageError}=await db.from('pipeline_stages').select('id,is_won').in('pipeline_id',pipelines.map(x=>x.id));
    if(stageError) throw new Error('Stages');
    const wonStages=new Set((stages??[]).filter((x:any)=>x.is_won).map((x:any)=>x.id));
    const linked=new Set([...links1,...links2].map(x=>x.qualified_lead_id));
    const known=new Set(leads.map(x=>x.id));
    const activeMembers=new Set(members.map(x=>x.user_id)), active=weeks.map(()=>new Set<string>());
    function touch(t:string,u:string){const i=index(t);if(weeks[i]&&activeMembers.has(u))active[i].add(u);}
    for(const x of inquiries){const w=weeks[index(x.started_at)];if(w)w.inquiries++;}
    for(const x of leads){const w=weeks[index(x.created_at)];if(w){w.leads++;if(linked.has(x.id))w.converted++;else w.other++;touch(x.created_at,x.created_by);}}
    for(const x of quotes){const w=weeks[index(x.created_at)];if(w){w.quotes++;touch(x.created_at,x.created_by);}}
    const first=new Map<string,string>();
    for(const x of history){touch(x.changed_at,x.changed_by);if(known.has(x.lead_id)&&wonStages.has(x.to_stage_id)&&(!first.has(x.lead_id)||Date.parse(x.changed_at)<Date.parse(first.get(x.lead_id)!)))first.set(x.lead_id,x.changed_at);}
    for(const [id,t] of first){const w=weeks[index(t)];if(w){if(linked.has(id))w.inboundWon++;else w.otherWon++;}}
    for(const x of audits)touch(x.created_at,x.actor_user_id);
    for(const x of activities)touch(x.occurred_at,x.actor_user_id);
    await Promise.all(weeks.map(async(w,i)=>{
      w.active=active[i].size;
      for(const direction of ['inbound','outbound']){
        const col=direction==='inbound'?'received_at':'sent_at';
        const a=iso(start+i*7*DAY), b=iso(start+(i+1)*7*DAY);
        const {count,error}=await db.from('lead_intake_messages').select('id',{count:'exact',head:true}).eq('organization_id',ORG).eq('direction',direction).or('and('+col+'.gte.'+a+','+col+'.lt.'+b+'),and('+col+'.is.null,created_at.gte.'+a+',created_at.lt.'+b+')');
        if(error||count===null)throw new Error('Messages');
        if(direction==='inbound')w.incoming=count;else w.outgoing=count;
      }
    }));
    return reply({weeks,activeUsers:new Set(active.flatMap(s=>Array.from(s))).size,enabledUsers:members.length,updatedAt:iso(now),organization:'Stark Packmate'});
  } catch { return reply({error:'Live data could not be loaded. Retry or contact SETU support.'},500); }
}