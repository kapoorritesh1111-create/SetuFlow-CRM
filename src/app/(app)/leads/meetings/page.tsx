
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { requireWorkspace } from '@/lib/workspace/auth';
import { InboundCrmMeetingHandoff } from '@/features/sales-meetings/InboundCrmMeetingHandoff';
import { canSeeStarkMeetingTeam, starkMeetingQuery, starkWorkBounds, STARK_WORK_TIME_ZONE } from '@/features/sales-meetings/stark-work-queue';
export const dynamic='force-dynamic';
const STARK='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
function typeLabel(v:unknown){return String(v||'meeting').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());}
export default async function StarkMeetingsPage({searchParams}:{searchParams?:{view?:string; inbound?:string; page?:string}}){const workspace=await requireWorkspace();if(!workspace.membership||!workspace.organization||!workspace.user||workspace.organization.id!==STARK)redirect('/leads');const db=createAdminSupabaseClient() as any;if(!db)throw new Error('Database unavailable.');const access={orgId:STARK,userId:workspace.user.id,roles:workspace.currentRoles};
const canSeeTeam=canSeeStarkMeetingTeam(workspace.currentRoles);
const canWork=canSeeTeam||workspace.currentRoles.some(role=>['sales','field_sales'].includes(String(role)));
const now=new Date();
const bounds=starkWorkBounds(now);
const view=['today','awaiting','no-show','all'].includes(searchParams?.view??'')?searchParams!.view!:'upcoming';
const rawPage=Number(searchParams?.page);
const page=Number.isSafeInteger(rawPage)&&rawPage>0&&rawPage<=1_000_000?rawPage:1;
const offset=(page-1)*100;
const cols='id,owner_user_id,title,starts_at,ends_at,location,meeting_metadata,status';
const [list,today,upcoming,awaiting,monthResult]=await Promise.all([
  starkMeetingQuery(db,access,view,now,cols).order('starts_at',{ascending:view==='upcoming'||view==='today'}).order('id').range(offset,offset+99),
  starkMeetingQuery(db,access,'today',now,'id',true),
  starkMeetingQuery(db,access,'upcoming',now,'id',true),
  starkMeetingQuery(db,access,'awaiting',now,'id',true),
  starkMeetingQuery(db,access,'all',now,cols).gte('starts_at',bounds.monthStart).lt('starts_at',bounds.monthEnd)
    .order('starts_at').limit(1000),
]);
const displayed=list.error?[]:(list.data??[]);
const thisMonth=monthResult.error||monthResult.count>1000?null:(monthResult.data??[]);
const total=list.error?null:list.count;
const ownerIds=[...new Set([...displayed,...(thisMonth??[])].map((m:any)=>m.owner_user_id).filter(Boolean))];
const {data:profiles}=ownerIds.length?await db.from('profiles').select('id,full_name').in('id',ownerIds):{data:[]};
const names=new Map((profiles??[]).map((p:any)=>[p.id,p.full_name||'Sales user']));
const byOwner=new Map<string,{scheduled:number;completed:number;customer:number;office:number}>();
for(const m of thisMonth??[]){
  const key=m.owner_user_id,current=byOwner.get(key)||{scheduled:0,completed:0,customer:0,office:0};
  const status=m.meeting_metadata?.meeting_status||'scheduled';
  if(status==='completed')current.completed++;
  if(status==='scheduled')current.scheduled++;
  if(m.meeting_metadata?.meeting_type==='customer_visit')current.customer++;
  if(m.meeting_metadata?.meeting_type==='office_visit')current.office++;
  byOwner.set(key,current);
}
const safeCount=(r:any)=>r.error?null:r.count;
const cards=[
  ['Today',safeCount(today),'Meetings scheduled today'],
  ['Upcoming',safeCount(upcoming),'Future customer meetings'],
  ['Completed this month',thisMonth?.filter((m:any)=>m.meeting_metadata?.meeting_status==='completed').length,'Meetings held'],
  ['Awaiting outcome',safeCount(awaiting),'Past meetings still open'],
  ['No Shows',thisMonth?.filter((m:any)=>m.meeting_metadata?.meeting_status==='no_show').length,'Missed appointments'],
  ['Walk-ins',thisMonth?.filter((m:any)=>m.meeting_metadata?.booking_type==='walk_in').length,'Unscheduled visits'],
  ['Cancelled',thisMonth?.filter((m:any)=>m.meeting_metadata?.meeting_status==='cancelled').length,'Cancelled meetings'],
  ['Rescheduled',thisMonth?.reduce((n:number,m:any)=>n+(Number(m.meeting_metadata?.reschedule_count)||0),0),'Date changes'],
];
return <div className="mx-auto max-w-[1450px] space-y-4 px-4 pb-16 pt-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-[10px] font-black uppercase tracking-[.14em] text-violet-600">Stark Packmate · Sales activity</p><h1 className="text-2xl font-black text-slate-950">Customer Meetings</h1><p className="mt-1 text-xs text-slate-500">Meetings are tracked as conversion activity, not qualification stages.</p></div><div className="flex gap-2"><Link href="/leads/inbound" className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold">Inbound</Link><Link href="/leads" className="rounded-xl bg-slate-950 px-3 py-2 text-xs font-bold text-white">Lead pipeline</Link></div></div>{typeof searchParams?.inbound==='string' && searchParams.inbound ? <InboundCrmMeetingHandoff inquiryId={searchParams.inbound} canWork={canWork} /> : null}<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label,value,detail])=><div key={String(label)} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-3xl font-black text-slate-950">{value == null ? 'Unavailable' : String(value)}</p><p className="mt-1 text-[10px] text-slate-400">{detail}</p></div>)}</div>{canSeeTeam&&thisMonth?<section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-black">Team KPI · This month</h2></div><div className="overflow-x-auto"><table className="min-w-full text-left text-xs"><thead className="bg-slate-50 text-[10px] uppercase text-slate-500"><tr><th className="px-4 py-3">Salesperson</th><th className="px-4 py-3">Scheduled</th><th className="px-4 py-3">Completed</th><th className="px-4 py-3">Customer visits</th><th className="px-4 py-3">Office visits</th></tr></thead><tbody className="divide-y divide-slate-100">{[...byOwner.entries()].map(([id,k])=><tr key={id}><td className="px-4 py-3 font-bold">{String(names.get(id)||'Sales user')}</td><td className="px-4 py-3">{k.scheduled}</td><td className="px-4 py-3">{k.completed}</td><td className="px-4 py-3">{k.customer}</td><td className="px-4 py-3">{k.office}</td></tr>)}</tbody></table></div></section>:null}<section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="mb-3 flex flex-wrap gap-2">{[['upcoming','Upcoming'],['today','Today'],['awaiting','Awaiting outcome'],['no-show','No Shows'],['all','All']].map(([key,label])=><Link key={key} href={'/leads/meetings?view='+key} className={'rounded-lg px-3 py-2 text-xs font-semibold '+(view===key?'bg-violet-700 text-white':'bg-slate-100 text-slate-700')}>{label}</Link>)}</div><h2 className="text-sm font-black">{view==='upcoming'?'Upcoming meetings':view==='today'?'Today':view==='awaiting'?'Awaiting outcome':view==='no-show'?'No Shows':'All meetings'}</h2><div className="mt-3 space-y-2">{displayed.map((m:any)=>{const meta=m.meeting_metadata||{},href=meta.entity_type==='lead'?'/leads/'+meta.entity_id+'#tasks':'/leads/inbound?review='+meta.entity_id;return <Link key={m.id} href={href} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 px-3 py-3 hover:border-violet-200 hover:bg-violet-50/40"><div><p className="text-xs font-black">{meta.company_name||m.title}</p><p className="mt-1 text-[10px] text-slate-500">{typeLabel(meta.meeting_type)} · {meta.purpose||'Customer meeting'} · {String(names.get(m.owner_user_id)||'Sales user')}</p></div><div className="text-right"><p className="text-xs font-bold text-violet-700">{new Date(m.starts_at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:STARK_WORK_TIME_ZONE})}</p>{m.location?<p className="mt-1 text-[9px] text-slate-400">{m.location}</p>:null}</div></Link>})}{!displayed.length?<p className="rounded-xl bg-slate-50 px-3 py-4 text-xs text-slate-500">{list.error ? 'Could not load meetings. Please try again.' : 'No meetings on this page.'}</p>:null}</div>{total !== null && total > 100 ? <nav aria-label="Meeting pages" className="mt-3 flex gap-3 text-small">
{page>1?<Link href={`/leads/meetings?view=${view}&page=${page-1}`}>Previous</Link>:null}
<span>Page {page} of {Math.ceil(total/100)}</span>
{offset+100<total?<Link href={`/leads/meetings?view=${view}&page=${page+1}`}>Next</Link>:null}
</nav>:null}</section></div>;}
