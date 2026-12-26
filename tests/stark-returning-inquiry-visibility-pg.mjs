// From repo root: S52_PGLITE_MODULE=/absolute/pglite/dist/index.js node tests/stark-returning-inquiry-visibility-pg.mjs
const modulePath=process.env.S52_PGLITE_MODULE;
if(!modulePath)throw new Error('Set S52_PGLITE_MODULE to the installed PGlite module path.');
const {PGlite}=await import(modulePath);
import assert from 'node:assert/strict';
import fs from 'node:fs';
const db=new PGlite();
const org='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const anita='4898db58-98ec-487f-a11f-15e2ed30d102';
const simran='f5f75158-493a-4827-8b6c-721d440ebd85';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const field=uuid(1),manager=uuid(2),other=uuid(3),otherOrg=uuid(4),inactive=uuid(5),support=uuid(6),multi=uuid(7);
const lead=uuid(10), parent=uuid(11), inquiry=uuid(12), closed=uuid(13), older=uuid(14), linked=uuid(15), bot=uuid(16),otherInquiry=uuid(17),crossLead=uuid(18),crossParent=uuid(19),crossInquiry=uuid(20),unassignedLead=uuid(21),unassignedParent=uuid(22),unassignedInquiry=uuid(23);
await db.exec(`
create role service_role; create role anon; create role authenticated;
create table public.organization_members(id uuid,organization_id uuid,user_id uuid,is_active boolean,is_internal_support boolean);
create table public.user_roles(organization_member_id uuid,role_id uuid);
create table public.roles(id uuid,organization_id uuid,name text);
create table public.profiles(id uuid,full_name text,email text);
create table public.leads(id uuid,organization_id uuid,owner_user_id uuid,notes text);
create table public.lead_intake_staging(id uuid,organization_id uuid,source_provider text,qualified_lead_id uuid,qualified_at timestamptz,contact_name text,person_name text,full_phone_number text,phone_number text,company_name text);
create table public.lead_intake_inquiries(id uuid,organization_id uuid,intake_id uuid,provider text,source_kind text,started_at timestamptz,last_activity_at timestamptz,status text,qualified_lead_id uuid,ended_at timestamptz);
create table public.lead_intake_messages(id uuid,organization_id uuid,intake_id uuid,inquiry_id uuid,provider text,direction text,actor_type text,event_type text,received_at timestamptz,created_at timestamptz,message_text text,message_type text);
grant usage on schema public to service_role; grant select on all tables in schema public to service_role;
`);
const roles=[['sales',uuid(30)],['field_sales',uuid(31)],['owner',uuid(32)]];
for(const [name,id] of roles)await db.query('insert into roles values($1,null,$2)',[id,name]);
const members=[[anita,'sales',true,false,org],[simran,'sales',true,false,org],[field,'field_sales',true,false,org],[manager,'owner',true,true,org],[other,'sales',true,false,otherOrg],[inactive,'sales',false,false,org],[support,'sales',true,true,org],[multi,'sales',true,false,org]];
for(const [idx,[id,role,active,internal,orgId]] of members.entries()){
 const member=uuid(idx+50);
 await db.query('insert into organization_members values($1,$2,$3,$4,$5)',[member,orgId,id,active,internal]);
 await db.query('insert into user_roles values($1,$2)',[member,roles.find(r=>r[0]===role)[1]]);
 await db.query('insert into profiles values($1,$2,$3)',[id,id===simran?'Synthetic Sales Owner':'Other',['fixture',idx].join('')+'@qa.invalid']);
}
await db.query('insert into user_roles values($1,$2)',[uuid(57),uuid(31)]);
await db.query('insert into leads values($1,$2,$3,$4),($5,$6,$7,$8),($9,$2,null,$10)',[lead,org,simran,'private CRM notes',crossLead,otherOrg,other,'foreign private notes',unassignedLead,'private unassigned notes']);
await db.query("insert into lead_intake_staging values($1,$2,'interakt',$3,'2026-01-01','Fixture Buyer','Fixture Buyer','+911234567890',null,'Secret historical company'),($4,$2,'interakt',$5,'2026-01-01','Cross Contact',null,'+919999999999',null,'foreign'),($6,$2,'interakt',$7,'2026-01-01','Unassigned Buyer',null,'+919888888888',null,null)",[parent,org,lead,crossParent,crossLead,unassignedParent,unassignedLead]);
const examples=[
 [inquiry,parent,org,'new','2026-01-05',null,null,'live'],
 [closed,parent,org,'new','2026-01-06',null,'2026-01-07','live'],
 [older,parent,org,'new','2025-12-20',null,null,'live'],
 [linked,parent,org,'qualified','2026-01-06',lead,null,'live'],
 [bot,parent,org,'new','2026-01-06',null,null,'live'],
 [otherInquiry,parent,otherOrg,'new','2026-01-06',null,null,'live'],
 [crossInquiry,crossParent,org,'new','2026-01-06',null,null,'live'],
 [unassignedInquiry,unassignedParent,org,'new','2026-01-04',null,null,'live'],
];
for(const [id,p,o,status,started,qualified,ended,kind] of examples){
 await db.query("insert into lead_intake_inquiries values($1,$2,$3,'interakt',$4,$5,$5,$6,$7,$8)",[id,o,p,kind,started,status,qualified,ended]);
}
async function message(index,o,p,i,dir,actor,event,body) {
 await db.query("insert into lead_intake_messages values($1,$2,$3,$4,'interakt',$5,$6,$7,'2026-01-05','2026-01-05',$8,'text')",[uuid(100+index),o,p,i,dir,actor,event,body]);
}
for(const [n,[i,p,o]] of examples.entries()) await message(n,o,p,i,'inbound',i===bot?'automation':'customer','message_received',i===inquiry?'Fresh question':i===unassignedInquiry?'Unassigned question':'Not the current authorized inquiry');
await message(20,org,parent,inquiry,'outbound','agent','internal_note','Private internal note');
await message(21,org,parent,older,'inbound','customer','message_received','Old converted history');
await message(22,otherOrg,parent,inquiry,'inbound','customer','message_received','Foreign org message with spoofed inquiry ID');
await message(23,org,crossParent,inquiry,'inbound','customer','message_received','Wrong parent message with spoofed inquiry ID');
await db.exec(fs.readFileSync('supabase/migrations/20261226110126_s54_returning_inquiry_visibility.sql','utf8'));
await db.exec('set role service_role');
async function call(viewer,{o=org,q=null,scope='team',owner=null,limit=15,offset=0,id=null}={}){
 const r=await db.query('select public.stark_returning_inquiry_page($1,$2,$3,$4,$5,$6,$7,$8) result',[o,viewer,q,scope,owner,limit,offset,id]);return r.rows[0].result;
}
const a=await call(anita);
assert.equal(a.allowed,true);assert.equal(a.total,2);assert.deepEqual(a.rows.map(x=>x.inquiry_id),[inquiry,unassignedInquiry]);
assert.equal(a.rows[0].crm_lead_id,null);assert.equal(a.rows[0].crm_owner,'Synthetic Sales Owner');
assert.equal(a.rows[0].preview,'Fresh question');assert.deepEqual(a.rows[0].messages,[]);
assert.equal((await call(anita,{q:'1234567890'})).total,1);
assert.equal((await call(anita,{q:'Fixture Buyer'})).total,1);
assert.equal((await call(anita,{q:'Secret historical company'})).total,0);
assert.equal((await call(anita,{scope:'mine'})).total,0);
assert.equal((await call(simran,{scope:'mine'})).total,1);
assert.equal((await call(anita,{scope:'unassigned'})).total,1);
assert.equal((await call(simran,{owner:simran})).total,1);
assert.equal((await call(anita,{limit:1,offset:1})).rows[0].inquiry_id,unassignedInquiry);
const exactA=await call(anita,{id:inquiry});
assert.equal(exactA.rows[0].crm_lead_id,null);assert.equal(exactA.rows[0].messages.length,1);assert.equal(exactA.rows[0].messages[0].text,'Fresh question');
assert.equal((await call(simran,{id:inquiry})).rows[0].crm_lead_id,lead);
assert.equal((await call(manager,{id:inquiry})).rows[0].crm_lead_id,lead);
for(const id of [closed,older,linked,bot,otherInquiry,crossInquiry])assert.equal((await call(anita,{id})).total,0);
for(const who of [field,other,inactive,support,multi])assert.deepEqual(await call(who),{allowed:false,total:0,rows:[]});
assert.deepEqual(await call(anita,{o:otherOrg}),{allowed:false,total:0,rows:[]});
await db.exec('reset role; set role authenticated');await assert.rejects(call(anita),/permission denied/);
await db.exec('reset role; set role anon');await assert.rejects(call(anita),/permission denied/);
await db.close();
console.log('PASS: Returning inquiry projection, 2 authorized rows, no CRM ID to other sales, current customer-only exact messages, search/filter/paging, cross-org/old/closed/qualified/bot exclusion, former/inactive/support denial, anon/auth denied.');
