/* Local-only test. No socket, real credentials, real customer records or notifications. */
const {createRequire} = require('node:module');
const assert = require('node:assert/strict');
const {randomUUID,createHmac} = require('node:crypto');
const {join,resolve} = require('node:path');
// Run from the repository root; a caller in another directory may set SETU_QA_REPO.
const repo = resolve(process.env.SETU_QA_REPO ?? process.cwd());
const rq = createRequire(join(repo, 'package.json'));
const load = path => rq(join(repo, 'src', path));
const base = 'http://127.0.0.1:54321';
for (const k of Object.keys(process.env)) if (/^(?:RESEND|MAILTRAP|SMTP|WEB_PUSH|VAPID|INTERAKT|INDIAMART|SUPABASE|NEXT_PUBLIC_SUPABASE|SETU_NOTIFICATION)/.test(k)) delete process.env[k];
Object.assign(process.env, {NEXT_PUBLIC_SUPABASE_URL:base,NEXT_PUBLIC_SUPABASE_ANON_KEY:'local-fictional-anon',SUPABASE_SERVICE_ROLE_KEY:'local-fictional-service',NODE_ENV:'test'});
const org='b97913cb-3b95-4247-8ced-ffdc0d392d2a', sale='00000000-0000-4000-8000-000000000001', peer='00000000-0000-4000-8000-000000000002', support='00000000-0000-4000-8000-000000000003';
const ids={ownedSpare:'00000000-0000-4000-8000-000000000110',own:'00000000-0000-4000-8000-000000000101',peer:'00000000-0000-4000-8000-000000000102',duplicate:'00000000-0000-4000-8000-000000000103',support:'00000000-0000-4000-8000-000000000104',notice:'00000000-0000-4000-8000-000000000105',unassigned:'00000000-0000-4000-8000-000000000106'};
process.env.SETU_PACKAGING_BI_ORGANIZATIONS=org;
process.env.SETU_PACKAGING_BI_REPORTING_CONFIG=JSON.stringify({[org]:{timeZone:'Asia/Kolkata',fiscalYearStartMonth:4}});
const future = days=>new Date(Date.now()+days*86400000).toISOString();
const cookiesMap = new Map();
const jar={get(n){const x=cookiesMap.get(n); return x===undefined?undefined:{name:n,value:x}}, set(n,v){cookiesMap.set(n,v)},delete(n){cookiesMap.delete(n)},getAll(){return [...cookiesMap].map(([name,value])=>({name,value}))}};
function override(name, data) {const p=rq.resolve(name), prior=rq(name); require.cache[p].exports={...prior,...data};}
override('next/headers',{cookies:()=>jar});
const invalidatedTags=[];
override('next/cache',{revalidatePath:()=>{},revalidateTag:tag=>invalidatedTags.push(tag),unstable_noStore:()=>{}});
const Module = rq('node:module');
const originalLoad = Module._load;
Module._load = function(request,...args){return request==='server-only'?{}:originalLoad.call(this,request,...args)};
const users=Object.fromEntries([[sale,'sales-local'],[peer,'peer-local'],[support,'support']].map(([id,name])=>[`${name}@qa.invalid`,{id,email:`${name}@qa.invalid`,aud:'authenticated',role:'authenticated',app_metadata:{provider:'email'},user_metadata:{active_organization_id:org},created_at:future(-1)}]));
const roles=[{id:'sales-role',name:'sales'}];
const peers=[sale,peer,support];
const assigned=[sale,sale,peer,peer,peer,peer,null];
const intake=Object.values(ids).map((id,i)=>({id,organization_id:org,source_provider:[ids.support,ids.notice,ids.unassigned].includes(id)?'interakt':'indiamart',external_contact_id:'qa-'+i,person_name:'Synthetic buyer '+i,company_name:'Synthetic Packaging QA '+i,email:id===ids.duplicate?'duplicate@qa.invalid':null,packaging_type:'Pouch',pouch_type:'Stand-Up',quantity_text:'5000',setu_assigned_user_id:assigned[i],setu_assigned_name:'Fixture sales '+i,traits:{query_product_name:'Stand-Up Pouch',query_message:'Synthetic buyer inquiry requiring quotation.'},raw_payload:{},intake_status:'new',first_inquiry_at:future(-0.02),last_inbound_at:future(-0.01),created_at:future(-0.02)}));
const duplicateLead='00000000-0000-4000-8000-000000000500';
const rows = {
 profiles:Object.values(users).map(u=>({id:u.id,email:u.email,full_name:u.email})),
 organization_members:peers.map((id,i)=>({id:'sales-membership-'+i,user_id:id,is_active:true,is_internal_support:id===support,organization_id:org,updated_at:future(-1)})),
 organizations:[{id:org,slug:'starkpackmate',name:'Synthetic Packaging QA'}], roles,
 user_roles:peers.map((_,i)=>({organization_member_id:'sales-membership-'+i,role_id:'sales-role',roles:{name:i===2?'owner':'sales'}})),
 org_module_grants:[{organization_id:org,module_key:'analytics',enabled:true},{organization_id:org,module_key:'full_crm',enabled:true}],
 client_entitlement_profiles:[{organization_id:org,allow_exports:true,vertical_key:'packaging'}],
 lead_intake_staging:intake,
 lead_intake_inquiries:intake.map(x=>({id:randomUUID(),organization_id:org,intake_id:x.id,provider:x.source_provider,started_at:x.first_inquiry_at,ended_at:null,status:'new'})),
 leads:[{id:duplicateLead,organization_id:org,owner_user_id:peer,created_by:peer,email:'duplicate@qa.invalid'}],
 pipelines:[{id:'sales-pipe',organization_id:org,lead_type:'buyer',is_default:true,pipeline_stages:[{id:'sales-stage',name:'New',sort_order:1}]}],
};
const calls=[]; const forbidden=[]; const tokenMap=new Map();
let reassignBeforeDuplicateClaim=false;
let captureInApp=false;
const noticePreferences=[];
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}});
const suff=(x)=> x==='true'?true:x==='false'?false:x==='null'?null:x;
const normalize=(x)=>x??null;
const scalar=(item,col,tok)=>{
 const i=tok.indexOf('.'); const op=tok.slice(0,i), val=tok.slice(i+1), a=normalize(item[col]), b=suff(val);
 if(op==='eq'||op==='is') return a===b;
 if(op==='ilike') return String(a).toLowerCase()===String(b).toLowerCase();
 if(op==='in') return val.slice(1,-1).split(',').map(x=>x.replace(/^"|"$/g,'')).includes(String(a));
 if(op==='not') return !scalar(item,col,val);
 if(a===null) return false;
 if(op==='gt') return String(a)>val;
 if(op==='gte') return String(a)>=val;
 if(op==='lt') return String(a)<val;
 if(op==='lte') return String(a)<=val;
 throw new Error('Unexpected fixture filter '+op);
};
const query=(items, params)=>{
 let matched=items.filter(item=>[...params].every(([key,v])=>{
  if(['select','order','limit','offset','on_conflict'].includes(key)||key.endsWith('.order'))return true;
  if(key==='or')return v.slice(1,-1).split(',').some(part=>{const i=part.indexOf('.');return scalar(item,part.slice(0,i),part.slice(i+1));});
  return scalar(item,key,v);
 }));
 if(params.has('order')) {
   const cols=params.get('order').split(',').map(part=>part.split('.'));
   matched.sort((a,b)=>{for(const [c,d] of cols){const n=String(a[c]??'').localeCompare(String(b[c]??''));if(n)return d==='desc'?-n:n;}return 0;});
 }
 return matched.slice(+params.get('offset')||0,params.has('limit')?(+params.get('offset')||0)+Number(params.get('limit')):undefined);
};
globalThis.fetch=async (input,init={})=>{
 const u=new URL(typeof input==='string'?input:input.url??input.href);
 const method=init.method??input.method??'GET', hdr=new Headers(init.headers??input.headers), body=typeof init.body==='string'?JSON.parse(init.body):null;
 if(u.origin!==base){forbidden.push(u.origin);throw Error('Outbound denied by QA fixture');}
 calls.push([method,u.pathname]);
 if(u.pathname==='/auth/v1/token') {
   const user=users[body?.email];
   if(!user || body?.password!=='local-fictional-password') return json({error:'invalid_grant',error_description:'Invalid fixture account'},400);
   const token=[Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'),Buffer.from(JSON.stringify({sub:user.id,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated',aud:'authenticated'})).toString('base64url'),'local-only-signature'].join('.');
   tokenMap.set(token,user);
   return json({access_token:token,token_type:'bearer',expires_in:3600,refresh_token:'local-only-refresh',user});
 }
 if(u.pathname==='/auth/v1/user') {
   const user=tokenMap.get(hdr.get('authorization')?.replace(/^Bearer /i,''));
   return user?json(user):json({error:'invalid_token',message:'Not signed in to fixture'},401);
 }
 if (u.pathname==='/rest/v1/rpc/record_stark_inbound_internal_action') {
   const item=rows.lead_intake_staging.find(r=>r.id===body.p_intake_id && r.organization_id===body.p_organization_id);
   if(!item) return json({code:'P0002',message:'Inbound inquiry not found'},404);
   if(!body.p_manager && item.setu_assigned_user_id!==body.p_actor_user_id) return json({code:'42501',message:'Not assigned'},403);
   const action=body.p_action;
   if(action!=='note' && (item.qualified_lead_id || item.bad_inquiry_at || item.sales_queue_suppressed)) return json({code:'22023',message:'Inactive'},400);
   const now = future(0);
   const eventType = action==='note'?'internal_note':action==='review'?'inbound_manual_review':'inbound_manual_review_cleared';
   if(action==='review') { item.action_review_at=now; item.action_review_reason=body.p_body; }
   else if(action==='clear_review') { item.action_review_at=null; item.action_review_reason=null; }
   const entry={id:randomUUID(),intake_id:item.id,organization_id:item.organization_id,event_type:eventType,actor_name:body.p_actor_name,actor_type:'agent',message_type:'Internal note',message_text:body.p_body,message_payload:{actor_user_id:body.p_actor_user_id},sent_at:now};
   (rows.lead_intake_messages??=[]).push(entry);
   if(action==='note' && item.qualified_lead_id) (rows.lead_activities??=[]).push({organization_id:item.organization_id,lead_id:item.qualified_lead_id,kind:'crm_note',message:body.p_body});
   return json(entry.id);
 }
 if(u.pathname==='/rest/v1/rpc/get_effective_notif_pref') {
   if (captureInApp) noticePreferences.push(body.p_channel);
   return json(captureInApp && body.p_channel === 'in_app');
 }
 if(!u.pathname.startsWith('/rest/v1/')) throw Error('Unexpected fixture endpoint '+u.pathname);
 const table=u.pathname.slice('/rest/v1/'.length);
 if(process.env.FIXTURE_FAIL_INSERT===table && method==='POST'){
   delete process.env.FIXTURE_FAIL_INSERT;
   return json({code:'QA_FAIL',message:'Synthetic related insert failed'},500);
 }
 if(table.includes('/'))throw Error('Unexpected fixture endpoint '+u.pathname);
 rows[table]??=[];
 if(reassignBeforeDuplicateClaim && table==='lead_intake_staging' && method==='PATCH' && body?.intake_status==='duplicate') {
   reassignBeforeDuplicateClaim=false;
   intake.find(row=>row.id===ids.duplicate).setu_assigned_user_id=peer;
 }
 let matched=query(rows[table],u.searchParams);
 if(method==='POST') {
   const items=Array.isArray(body)?body:[body];
   matched=items.map(row=>({id:randomUUID(),created_at:future(0),...row}));
   rows[table].push(...matched);
 } else if(method==='PATCH') matched.forEach(row=>Object.assign(row,body));
 else if(method==='DELETE') {
   rows[table]=rows[table].filter(x=>!matched.includes(x));
   if(table==='calendar_events'){
     const deleted=new Set(matched.map(x=>x.id));
     for(const child of ['calendar_event_links','calendar_reminders','calendar_attendees'])rows[child]=(rows[child]??[]).filter(x=>!deleted.has(x.event_id));
   }
 }
 else if(method!=='GET'&&method!=='HEAD') throw Error('Unexpected fixture request method '+method);
 if(table==='calendar_events' && /calendar_attendees/.test(u.search)) matched=matched.map(row=>({...row,calendar_attendees:[]}));
 if(method!=='GET'&&!hdr.get('prefer')?.includes('return=representation'))return new Response(null,{status:204});
 if(hdr.get('accept')?.includes('vnd.pgrst.object+json')) {
   if(matched.length===1)return json(matched[0]);
   return json({code:'PGRST116',details:`The result contains ${matched.length} rows`,message:'JSON object requested, multiple (or no) rows returned'},406);
 }
 return json(matched);
};
const {createServerClient}=rq('@supabase/ssr');
const {NextRequest}=rq('next/server');
const mkform=o=>{const v=new FormData();for(const [k,x] of Object.entries(o))v.set(k,x);return v;};
const redirectTo=async fn=>{try{await fn();return null;}catch(err){if(err.digest?.startsWith('NEXT_REDIRECT'))return err.digest.split(';')[2];throw err;}};
const payload=async (r,exp)=>{const t=await r.text();assert.equal(r.status,exp,t);return JSON.parse(t);};
const check=async ()=>{
 const login=createServerClient(base,'local-fictional-anon',{cookies:{getAll:jar.getAll,setAll:(list)=>list.forEach(({name,value})=>jar.set(name,value))}});
 const signIn=email=>login.auth.signInWithPassword({email,password:'local-fictional-password'});
 const valid=await signIn('sales-local@qa.invalid');
 assert.ifError(valid.error);assert.equal(valid.data.user.id,sale);assert.ok(cookiesMap.size);
 const workspace=await load('lib/workspace/auth.ts').requireWorkspace();
 assert.equal(workspace.user.id,sale);assert.deepEqual(workspace.currentRoles,['sales']);
 const intakeActions=load('features/integrations/interakt/inbound-actions.ts');
 const review=load('features/integrations/interakt/review-actions.ts');
 const meetings=load('app/api/stark/meetings/route.ts');
 await assert.rejects(review.logStarkInteraktCall(mkform({rowId:ids.peer,disposition:'Connected'})),/another Sales user/);
 await review.logStarkInteraktCall(mkform({rowId:ids.own,disposition:'Connected',duration:'3 min',notes:'Synthetic call record'}));
 await intakeActions.addStarkInboundQuickNote(mkform({rowId:ids.own,note:'Synthetic note to carry'}));
 const followDate=future(1), movedDate=future(3);
 await review.createOrRescheduleInboundFollowUp(mkform({rowId:ids.own,scheduledAt:followDate,reason:'Review specs'}));
 const original=rows.inbound_follow_ups[0]; original.reminder_sent_at=future(-1);
 await review.createOrRescheduleInboundFollowUp(mkform({rowId:ids.own,followUpId:original.id,previousScheduledAt:followDate,scheduledAt:movedDate,reason:'Revised specs'}));
 await assert.rejects(review.completeInboundFollowUp(mkform({rowId:ids.own,followUpId:original.id,previousScheduledAt:followDate})),/could not be completed/);
 assert.deepEqual(rows.inbound_follow_ups.map(x=>x.status),['scheduled']);
 assert.equal(rows.inbound_follow_ups[0].id,original.id); assert.equal(original.scheduled_at,movedDate); assert.equal(original.reminder_sent_at,null);
 assert.ok(invalidatedTags.includes('stark-inbound-work:'+org));
 assert.ok(rows.lead_intake_messages.some(x=>x.intake_id===ids.own&&x.event_type==='call_logged'&&x.message_payload.actor_user_id===sale));
 const unauthMeeting=await meetings.GET(new NextRequest(`http://qa.invalid/api/stark/meetings?entityType=inbound_lead&entityId=${ids.peer}`));
 assert.equal(unauthMeeting.status,404);
 const to=await redirectTo(()=>intakeActions.createStarkInteraktLeadOverride(mkform({rowId:ids.own,overrideReason:'Fictional QA'})));
 assert.match(to,/^\/leads\/[-0-9a-f]+\?source=inbound-qualified$/);
 const lead=rows.leads.find(x=>x.industry_metadata?.intake_id===ids.own);
 assert.equal(lead.owner_user_id,sale);assert.match(lead.notes,/Synthetic note to carry/);assert.ok(lead.next_follow_up_at);
 assert.equal(rows.lead_follow_ups[0].lead_id,lead.id);
 assert.deepEqual(rows.inbound_follow_ups.map(x=>x.status),['transferred']);
 await assert.rejects(review.createOrRescheduleInboundFollowUp(mkform({rowId:ids.own,scheduledAt:future(4),reason:'Stale inbound form'})),/no longer active/);
 assert.ok(rows.lead_product_interests.some(x=>x.lead_id===lead.id&&x.label==='Stand-Up'));
 assert.ok(rows.lead_intake_inquiries.some(x=>x.intake_id===ids.own&&x.qualified_lead_id===lead.id&&x.status==='qualified'));
 console.log('PASS fixture sign-in and Sales role; owned call, note, follow-up reschedule and transfer, permanent CRM lead, product requirement, notes, inquiry qualification.');
 const resp=async (method, body, expected)=>payload(await meetings[method](new NextRequest('http://qa.invalid/api/stark/meetings',{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)})),expected);
 const context={entityType:'lead',entityId:lead.id};
 await resp('POST',{...context,entityId:duplicateLead,bookingType:'scheduled',startsAt:future(2),purpose:'Invalid cross-owner action'},403);
 for(const table of ['calendar_event_links','calendar_reminders','calendar_attendees']){
   process.env.FIXTURE_FAIL_INSERT=table;
   const failed=await resp('POST',{...context,bookingType:'scheduled',startsAt:future(2),purpose:'Synthetic partial failure',attendeeEmails:['fictional@qa.invalid']},502);
   assert.match(failed.error,/not saved/);
   for(const affected of ['calendar_events','calendar_event_links','calendar_reminders','calendar_attendees','notifications'])assert.equal(rows[affected]?.length??0,0,affected);
   assert.deepEqual(forbidden,[]);
 }
 console.log('PASS link/reminder/attendee failures compensate for the exact new event, with no outbound traffic.');
 const event=await resp('POST',{...context,bookingType:'scheduled',startsAt:future(2),purpose:'Synthetic CRM visit',customerName:'Fixture buyer',inviteCustomer:false},200);
 assert.equal(rows.calendar_event_links[0].entity_id,lead.id);
 await resp('PATCH',{...context,eventId:event.eventId,action:'rescheduled',startsAt:future(4)},200);
 await resp('PATCH',{...context,eventId:event.eventId,action:'completed',outcome:'positive'},200);
 await resp('PATCH',{...context,eventId:event.eventId,action:'completed',outcome:'positive'},409);
 const actual=await payload(await meetings.GET(new NextRequest(`http://qa.invalid/api/stark/meetings?entityType=lead&entityId=${lead.id}`)),200);
 assert.equal(actual.meetings[0].meeting_metadata.meeting_status,'completed');
 assert.deepEqual(actual.meetings[0].meeting_metadata.history.map(x=>x.action),['rescheduled','completed']);
 assert.equal(rows.notifications?.length??0,0);assert.deepEqual(forbidden,[]);
 console.log('PASS CRM meeting scheduling, rescheduling, completion, duplicate close block, cross-owner meeting access block; no notification or outbound network.');
 const accessCheck=await redirectTo(()=>intakeActions.createStarkInteraktLeadOverride(mkform({rowId:ids.peer})));
 assert.match(accessCheck,/assignmentChanged=1/);

 const supportLogin=await signIn('support@qa.invalid');assert.ifError(supportLogin.error);assert.equal(supportLogin.data.user.id,support);
 // The team owner can act on an exact scheduled task without taking ownership.
 const existingPeerDate=future(-1), newPeerDate=future(2), peerFollowId=randomUUID();
 rows.inbound_follow_ups.push({id:peerFollowId,organization_id:org,inbound_staging_id:ids.peer,assigned_user_id:peer,scheduled_at:existingPeerDate,status:'scheduled',reminder_sent_at:existingPeerDate});
 await assert.rejects(review.createOrRescheduleInboundFollowUp(mkform({rowId:ids.ownedSpare,followUpId:peerFollowId,previousScheduledAt:existingPeerDate,scheduledAt:newPeerDate})),/could not be rescheduled/);
 await review.createOrRescheduleInboundFollowUp(mkform({rowId:ids.peer,followUpId:peerFollowId,previousScheduledAt:existingPeerDate,scheduledAt:newPeerDate}));
 const peerFollow=rows.inbound_follow_ups.find(x=>x.id===peerFollowId);
 assert.equal(peerFollow.assigned_user_id,peer); assert.equal(peerFollow.scheduled_at,newPeerDate); assert.equal(peerFollow.reminder_sent_at,null);
 assert.equal(intake.find(x=>x.id===ids.peer).setu_assigned_user_id,peer);
 await review.completeInboundFollowUp(mkform({rowId:ids.peer,followUpId:peerFollowId,previousScheduledAt:newPeerDate}));
 assert.equal(peerFollow.status,'completed'); assert.equal(peerFollow.assigned_user_id,peer);
 console.log('PASS owner reschedules and completes the existing Sales follow-up without duplicate tasks or reassignment; stale and wrong-inquiry targets rejected.');
 const supportIntake=intake.find(row=>row.id===ids.support);
 const supportNote='Support note on a Sales-owned inquiry';
 await intakeActions.addStarkInboundQuickNote(mkform({rowId:ids.support,note:supportNote}));
 await intakeActions.setStarkInboundReview(mkform({rowId:ids.support,reason:'Support review without reassignment'}));
 await intakeActions.clearStarkInboundReview(mkform({rowId:ids.support}));
 await assert.rejects(intakeActions.createStarkInteraktLeadOverride(mkform({rowId:ids.unassigned})),/Assign this inbound inquiry to an active Sales or Field Sales user/);
 // A legacy assignment must not confer ownership; the normal fixture stays Sales-owned.
 const unrouted=intake.find(row=>row.id===ids.unassigned);
 unrouted.setu_assigned_user_id=support;
 await assert.rejects(intakeActions.createStarkInteraktLeadOverride(mkform({rowId:ids.unassigned})),/Support accounts cannot own converted leads/);
 assert.equal(unrouted.qualified_lead_id,undefined);
 unrouted.setu_assigned_user_id=null;
 const supportResult=await redirectTo(()=>intakeActions.createStarkInteraktLeadOverride(mkform({rowId:ids.support})));
 const supportLead=rows.leads.find(row=>row.id===supportIntake.qualified_lead_id);
 assert.equal(supportResult,`/leads/${supportLead.id}?source=inbound-qualified`);
 assert.equal(supportLead.owner_user_id,peer);
 assert.equal(supportLead.created_by,support);
 assert.equal(supportIntake.setu_assigned_user_id,peer);
 assert.equal(supportIntake.qualified_by,support);
 assert.ok(rows.lead_activities.some(x=>x.lead_id===supportLead.id&&x.actor_user_id===support&&x.message===supportNote));
 assert.ok(rows.lead_intake_inquiries.some(x=>x.intake_id===ids.support&&x.qualified_by===support));
 assert.equal(await redirectTo(()=>intakeActions.createStarkInteraktLeadOverride(mkform({rowId:ids.support}))),`/leads/${supportLead.id}`);
 assert.equal(rows.leads.filter(x=>x.industry_metadata?.intake_id===ids.support).length,1);
 assert.ifError((await signIn('sales-local@qa.invalid')).error);
 console.log('PASS Support acts under its workspace role; conversion and notes attributed to Support, Sales ownership preserved, unassigned or legacy Support ownership blocked.');

 await assert.rejects(intakeActions.addStarkInboundQuickNote(mkform({rowId:ids.peer,note:'Fixture authorization expectation'})),/not assigned to you/);
 assert.ok(!rows.lead_intake_messages.some(x=>x.intake_id===ids.peer&&x.event_type==='internal_note'));
 await assert.rejects(intakeActions.markStarkInboundBadInquiry(mkform({rowId:ids.peer,confirmBadInquiry:'yes'})),/not assigned to you/);
 assert.equal(intake.find(x=>x.id===ids.peer).bad_inquiry_at,undefined);
 const duplicateAttempt=await redirectTo(()=>intakeActions.createStarkInteraktLeadOverride(mkform({rowId:ids.duplicate})));
 assert.match(duplicateAttempt,/assignmentChanged=1/);
 assert.equal(intake.find(x=>x.id===ids.duplicate).qualified_lead_id,undefined);
 assert.equal(rows.leads.find(x=>x.id===duplicateLead).notes,undefined);
 console.log('PASS no other-owner writes for Quick Note, Bad Inquiry or duplicate conversion.');
 const fixtureDuplicate=intake.find(x=>x.id===ids.duplicate);
 fixtureDuplicate.setu_assigned_user_id=sale;
 const existingDuplicate=rows.leads.find(x=>x.id===duplicateLead);
 existingDuplicate.owner_user_id=sale;
 await intakeActions.addStarkInboundQuickNote(mkform({rowId:ids.duplicate,note:'Preserve this legitimate duplicate note'}));
 reassignBeforeDuplicateClaim=true;
 await assert.rejects(intakeActions.createStarkInteraktLeadOverride(mkform({rowId:ids.duplicate})),/inquiry changed/i);
 assert.equal(fixtureDuplicate.qualified_lead_id,undefined);
 assert.equal(existingDuplicate.notes,undefined);
 assert.ok(!rows.lead_activities.some(x=>x.lead_id===duplicateLead));
 const priorLeadCount=rows.leads.length;
 fixtureDuplicate.setu_assigned_user_id=sale;
 const allowedDuplicate=await redirectTo(()=>intakeActions.createStarkInteraktLeadOverride(mkform({rowId:ids.duplicate})));
 assert.equal(allowedDuplicate,`/leads/${duplicateLead}?source=inbound-duplicate`);
 assert.equal(rows.leads.length,priorLeadCount);
 assert.equal(fixtureDuplicate.qualified_lead_id,duplicateLead);
 assert.match(existingDuplicate.notes,/Preserve this legitimate duplicate note/);
 console.log('PASS reassignment prevents a duplicate link and note write; unchanged authorized duplicate reuses its lead and carries notes.');


 await intakeActions.setStarkInboundReview(mkform({rowId:ids.ownedSpare,reason:'Inspect the fictional conversation'}));
 assert.equal(intake.find(x=>x.id===ids.ownedSpare).action_review_reason,'Inspect the fictional conversation');
 await intakeActions.clearStarkInboundReview(mkform({rowId:ids.ownedSpare}));
 assert.equal(intake.find(x=>x.id===ids.ownedSpare).action_review_at,null);
 const ownedBad=await redirectTo(()=>intakeActions.markStarkInboundBadInquiry(mkform({rowId:ids.ownedSpare,confirmBadInquiry:'yes'})));
 assert.match(ownedBad,/badInquiry=1/);
 assert.equal(intake.find(x=>x.id===ids.ownedSpare).bad_inquiry_by,sale);
 for(const role of ['manager','admin','owner']){
   rows.user_roles[0].roles.name=role;
   await intakeActions.addStarkInboundQuickNote(mkform({rowId:ids.peer,note:'Permitted '+role+' note'}));
 }
 rows.user_roles[0].roles.name='sales';
 await intakeActions.setStarkInboundReview(mkform({rowId:ids.duplicate,reason:'Converted should reject'})).then(()=>assert.fail('Converted appeared in review'),e=>assert.match(String(e),/does not accept/));
 await intakeActions.setStarkInboundReview(mkform({rowId:ids.peer,reason:'Must not change another owner'})).then(()=>assert.fail('Other owner marked'),e=>assert.match(String(e),/not assigned/));
 await intakeActions.setStarkInboundReview(mkform({rowId:ids.notice,reason:'Wrong assignment'})).then(()=>assert.fail('Other owner marked'),e=>assert.match(String(e),/not assigned/));
 console.log('PASS Sales may hide its own inquiry; Manager, Admin and Owner keep operational note access.');

 const fixture = intake.find(row => row.id === ids.notice);
 Object.assign(fixture, {contact_name:'TEST | Sprint 52 Support QA 01', company_name:null, external_contact_id:'s52-test-20261205-support-01'});
 rows.user_roles[0].roles.name = 'owner';
 const testMeeting = {
   entityType:'inbound_lead', entityId:ids.notice, bookingType:'scheduled', startsAt:future(2),
   purpose:'Workflow validation', companyName:'Caller-supplied label', inviteCustomer:true,
   customerEmail:'unused-customer@qa.invalid', attendeeEmails:['unused-attendee@qa.invalid'],
 };
 process.env.VERCEL_ENV='production';
 await resp('POST',testMeeting,403);
 const counts = Object.fromEntries(['calendar_events','calendar_reminders','calendar_attendees','notifications'].map(key=>[key,rows[key]?.length??0]));
 process.env.VERCEL_ENV='preview';
 process.env.RESEND_API_KEY='fake-key';
 process.env.RESEND_FROM_EMAIL='fake-sender@qa.invalid';
 captureInApp = true;
 const test = await resp('POST',testMeeting,200);
 assert.equal(test.testNotification,true);
 assert.equal(test.warning,null);
 const testEvent=rows.calendar_events.find(row=>row.id===test.eventId);
 assert.match(testEvent.title,/^TEST \| Sprint 52 Support QA 01/);
 assert.equal(testEvent.show_as,'free');
 assert.equal(testEvent.visibility,'private');
 assert.equal(rows.calendar_events.length,counts.calendar_events+1);
 assert.equal(rows.calendar_reminders.length,counts.calendar_reminders);
 assert.equal(rows.calendar_attendees.length,counts.calendar_attendees);
 assert.equal(rows.notifications.length,counts.notifications+2);
 await resp('PATCH',{entityType:'inbound_lead',entityId:ids.notice,eventId:test.eventId,action:'rescheduled',startsAt:future(3)},200);
 await resp('PATCH',{entityType:'inbound_lead',entityId:ids.notice,eventId:test.eventId,action:'completed',outcome:'positive'},200);
 assert.equal(rows.notifications.length,counts.notifications+4);
 assert.equal(new Set(rows.notifications.map(n=>n.entity_ref)).size,2,'schedule and reschedule must have separate notice identities');
 for(const note of rows.notifications){
   assert.match(note.title,/^TEST \| /);
   assert.match(note.body,/^TEST only\. No action needed\./);
   assert.equal(note.organization_id,org);
   assert.ok([sale,'943af304-2c94-4709-8ac6-4e2a4875ab1a'].includes(note.user_id));
   assert.deepEqual(note.channels_sent,['in_app']);
 }
 assert.ok(noticePreferences.length && noticePreferences.every(channel=>channel==='in_app'));
 captureInApp = false;
 delete process.env.RESEND_API_KEY;
 delete process.env.RESEND_FROM_EMAIL;
 delete process.env.VERCEL_ENV;
 rows.user_roles[0].roles.name = 'sales';
 assert.deepEqual(forbidden,[]);
 console.log('PASS preview TEST meeting schedule and reschedule notification, two internal recipients only, no invitation, push, reminder, or outbound network.');

 // Drive the actual reminder processor at a due time, with three otherwise identical events.
 const reminderRoute=load('app/api/calendar/reminders/process/route.ts');
 process.env.CRON_SECRET='local-fixture-cron';
 const dueStart=new Date(Date.now()+14*60_000).toISOString();
 const dueEventIds=['scheduled','completed','no_show'].map((status)=>{
   const id=randomUUID();
   rows.calendar_events.push({id,organization_id:org,owner_user_id:sale,status:'confirmed',starts_at:dueStart,
     timezone:'UTC', title:'Synthetic calendar event', meeting_metadata:{sales_meeting:true,meeting_status:status}});
   rows.calendar_reminders.push({id:randomUUID(),organization_id:org,event_id:id,channel:'in_app',minutes_before:15});
   return id;
 });
 const dueResult=await payload(await reminderRoute.GET(new NextRequest('http://qa.invalid/api/calendar/reminders/process',{
   headers:{authorization:'Bearer local-fixture-cron'}
 })),200);
 assert.equal(dueResult.failed,0);
 assert.deepEqual(rows.calendar_reminder_deliveries.map(x=>x.event_id),[dueEventIds[0]]);
 assert.equal(rows.calendar_reminders.filter(x=>dueEventIds.includes(x.event_id)&&x.sent_at).length,1);
 console.log('PASS due cron delivers scheduled reminders only, not completed or no-show sales meetings.');
 // Same inbound task gets a new occurrence reminder after a real reschedule,
 // not a duplicate when the processor re-runs for the same occurrence.
 const reminderIntake=randomUUID();
 rows.lead_intake_staging.push({id:reminderIntake,organization_id:org,source_provider:'interakt',intake_status:'new',setu_assigned_user_id:sale});
 const followUpDue=new Date(Date.now()+8*60_000).toISOString(), followUpMoved=new Date(Date.now()+12*60_000).toISOString();
 const workReminder=()=>reminderRoute.GET(new NextRequest('http://qa.invalid/api/calendar/reminders/process',{
   headers:{authorization:'Bearer local-fixture-cron'}
 }));
 await review.createOrRescheduleInboundFollowUp(mkform({rowId:reminderIntake,scheduledAt:followUpDue,reason:'Synthetic inbound reminder'}));
 const dueTask=rows.inbound_follow_ups.find(x=>x.inbound_staging_id===reminderIntake);
 const beforeDueNotices=rows.notifications.length;
 captureInApp=true;
 const firstReminder=await payload(await workReminder(),200);
 assert.equal(firstReminder.inboundFollowUps.processed,1);
 assert.equal(dueTask.reminder_sent_at != null,true);
 assert.equal((await payload(await workReminder(),200)).inboundFollowUps.processed,0);
 await review.createOrRescheduleInboundFollowUp(mkform({rowId:reminderIntake,followUpId:dueTask.id,previousScheduledAt:followUpDue,scheduledAt:followUpMoved}));
 assert.equal((await payload(await workReminder(),200)).inboundFollowUps.processed,1);
 const taskNotices=rows.notifications.slice(beforeDueNotices);
 assert.deepEqual(taskNotices.map(x=>x.entity_ref),[followUpDue,followUpMoved].map(at=>'inbound-follow-up:'+dueTask.id+':'+at));
 assert.ok(taskNotices.every(x=>x.user_id===sale));
 captureInApp=false;
 console.log('PASS inbox reminder sends once per exact scheduled occurrence and a reschedule retains the original owner.');
 delete process.env.CRON_SECRET;


 // Sales cannot export corporate reporting solely by having a valid sign-in.
 const report=load('app/api/reports/packaging/route.ts');
 assert.equal((await report.GET(new NextRequest('http://qa.invalid/api/reports/packaging?biProvider=indiamart'))).status,404);
 rows.user_roles[0].roles.name='owner';
 for (const format of ['csv','xlsx','pdf']) {
   const malformed = await report.GET(new NextRequest(`http://qa.invalid/api/reports/packaging?biPeriod=custom&biCompare=none&biStart=2026-12-03&biEnd=2026-11-06&format=${format}`));
   assert.equal(malformed.status,400);
   assert.equal(malformed.headers.get('content-disposition'),null);
 }
 rows.lead_intake_inquiries.push({id:randomUUID(),organization_id:org,intake_id:randomUUID(),provider:'interakt',started_at:future(-0.015),status:'new'});
 const exported=await report.GET(new NextRequest('http://qa.invalid/api/reports/packaging?biProvider=indiamart'));
 assert.equal(exported.status,200,await exported.clone().text());
 const bytes=await exported.text();
 const csvCount=csv=>Number(csv.split('\r\n').find(line=>line.startsWith('"Inbound inquiries",')).split(',')[2]);
 assert.match(bytes,/Filtered by Inbound provider/);
 assert.equal(csvCount(bytes),4);
 const alternative=await report.GET(new NextRequest('http://qa.invalid/api/reports/packaging?biProvider=interakt'));
 assert.equal(alternative.status,200);
 assert.equal(csvCount(await alternative.text()),4);
 const invalid=await report.GET(new NextRequest('http://qa.invalid/api/reports/packaging?biProvider=fake-provider'));
 assert.equal(invalid.status,400);
 console.log('PASS authenticated Sales corporate-export denial; Owner CSV honors provider selection and rejects an invalid filter.');
 // All-time reporting has no finite chart buckets, but people and workload still load.
 const {loadPackagingReport}=load('lib/reporting/packaging-kpi-source.ts');
 const reportTime=future(-0.02);
 const reply=queued=>({
   id:randomUUID(),organization_id:org,intake_id:ids.own,provider:'interakt',
   event_type:'message_api_send_requested',direction:'outbound',actor_type:'agent',
   sent_at:reportTime,status:queued?'queued':'sent',external_message_id:'fixture-'+(queued?'queued':'accepted'),
   callback_data:{source:'setu_flow_inbound_sales',intake_id:ids.own,actor_user_id:sale},
 });
 rows.lead_intake_messages.push(reply(false),reply(true));
 const allTime=await loadPackagingReport({biPeriod:'all_time',biCompare:'none'});
 assert.equal(allTime.summary.trend,null);
 assert.ok(allTime.summary.inboundScorecard);
 assert.equal(allTime.summary.inboundScorecard.totals.outboundMessage,1);
 const {recordedInboundOperatorReply}=load('features/integrations/interakt/actionable-queue.ts');
 assert.ok(recordedInboundOperatorReply(reply(false)));
 assert.equal(recordedInboundOperatorReply(reply(true)),null);
 const recordIds=[randomUUID(),randomUUID(),randomUUID()];
 rows.quotes=recordIds.map((id,i)=>({id,organization_id:org,status:['approved','sent','approved'][i],created_at:future(-1),quote_number:'FIXTURE-Q'+i}));
 rows.communications=[
   {id:randomUUID(),organization_id:org,quote_id:recordIds[1],channel:'whatsapp',direction:'outbound',status:'sent',manual:'true',sent_at:reportTime,created_at:reportTime,provider_message_id:'manual-placeholder'},
   {id:randomUUID(),organization_id:org,quote_id:recordIds[2],channel:'email',direction:'outbound',status:'sent',sent_at:reportTime,created_at:reportTime,provider_message_id:'confirmed-email'},
 ];
 const exact=await loadPackagingReport({biPeriod:'all_time',biCompare:'none',biSection:'evidence',biEvidence:'quoteSends'},'view','evidence');
 assert.deepEqual(exact.evidence.rows.map(row=>[row.reference,row.target,row.timestamp]),[['FIXTURE-Q2','/quotes?quoteId='+recordIds[2],reportTime]]);
 const invalidSendFilter=await loadPackagingReport({biPeriod:'all_time',biCompare:'none',biEvidence:'quoteSends',biProvider:'indiamart'},'view','evidence');
 assert.equal(invalidSendFilter.evidence.rows,null);
 rows.orders=[{id:randomUUID(),organization_id:org,created_at:reportTime,completed_at:null},
   {id:randomUUID(),organization_id:randomUUID(),created_at:reportTime,completed_at:null}];
 const notEntitled=await loadPackagingReport({biPeriod:'all_time',biCompare:'none'},'view','mobile-dashboard');
 assert.equal(notEntitled.operations,null);
 rows.org_module_grants.push({organization_id:org,module_key:'orders_compliance',enabled:true});
 const entitled=await loadPackagingReport({biPeriod:'all_time',biCompare:'none'},'view','mobile-dashboard');
 assert.equal(entitled.operations.production.opened,1);
 assert.equal(entitled.operations.enabledTrade,false);
 assert.equal(entitled.commercial.confirmedSendFacts.length,1);

 console.log('PASS all-time keeps the inbound scorecard; confirmed quote evidence opens only the exact provider-confirmed record and rejects incompatible filters.');
 // Replay ordinary signed provider callbacks against the real webhook handler
 // and fictional records. No provider connection or customer messages.
 process.env.INTERAKT_STARK_PACKMATE_WEBHOOK_SECRET='local-only-fixture-secret';
 const {processInteraktWebhook}=load('features/integrations/interakt/webhook.ts');
 const originallySent=rows.lead_intake_messages.find(row=>row.external_message_id==='fixture-accepted');
 originallySent.actor_name='Synthetic Sales';originallySent.message_text='Synthetic conversation';
 originallySent.updated_at=reportTime;
 const contactCount = rows.lead_intake_staging.length;
 const webhook = async (type, message) => {
   const raw = JSON.stringify({type,data:{message}});
   const signature = 'sha256='+createHmac('sha256',process.env.INTERAKT_STARK_PACKMATE_WEBHOOK_SECRET).update(raw,'utf8').digest('hex');
   return processInteraktWebhook(raw,signature);
 };
 assert.equal((await webhook('message_api_read',{id:'fixture-accepted',seen_at_utc:future(-0.001)})).ok,true);
 assert.equal((await webhook('message_api_delivered',{id:'fixture-accepted',delivered_at_utc:future(-0.002)})).ok,true);
 assert.equal((await webhook('message_api_sent',{id:'fixture-accepted',received_at_utc:future(-0.01)})).ok,true);
 assert.equal((await webhook('message_api_read',{id:'fixture-accepted',seen_at_utc:future(-0.001)})).duplicate,true);
 assert.equal(originallySent.status,'read');assert.equal(originallySent.sent_at,reportTime);assert.equal(originallySent.actor_name,'Synthetic Sales');
 assert.equal(originallySent.message_text,'Synthetic conversation');assert.ok(recordedInboundOperatorReply(originallySent));
 assert.equal((await webhook('message_api_delivered',{id:'unrecognized-sparse-receipt'})).ok,false);
 assert.equal(rows.lead_intake_staging.length,contactCount);
 console.log('PASS real webhook handler keeps one conversation event with its authored content and first send time through sparse and late receipts, and never creates ghost inquiries without a customer.');


 assert.deepEqual(forbidden,[]);assert.equal(rows.notifications?.length??0,6);
 console.log('Fixture only: real app server actions and route handlers, synthetic Auth/PostgREST, no hosted browser, DB, mail, or network.');
};
check().catch(error=>{console.error(error);console.error('Last fixture HTTP calls:',calls.slice(-12));process.exitCode=1;});
