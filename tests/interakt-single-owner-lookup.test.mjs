import assert from 'node:assert/strict';
import test from 'node:test';
import { runOneContactLookup, authorizeOneLookup, intakeId, orgId } from '../src/features/integrations/interakt/one-contact-lookup.ts';
const cid='9939271c-7e1f-4684-a8c2-ca60995b5503';
const row={id:intakeId,external_contact_id:cid,source_created_at:'2026-12-25T07:33:25.693Z',interakt_assignee_name:null,setu_assigned_name:null,setu_assigned_email:null,setu_assignment_origin:null};
const item=(externalContactId, chat_assignee)=>({externalContactId,traits:{chat_assignee}});
test('bounded exact UUID and owner presence only',async()=> {
 assert.equal(await runOneContactLookup(row,async f=>{
 assert.equal(Date.parse(f.createdBefore)-Date.parse(f.createdAfter),60000);assert.equal(f.limit,25);assert.equal(f.offset,0);
 return {contacts:[item('another',{email:'unrelated@example.test'}),item(cid,{email:'test@example.test'})],hasNextPage:false};
 }),'owner-present');
});
test('unknown vs nonmatching and empty object',async()=>{
 for(const traits of [{}, {chat_assignee:{}}, {chat_assignee:null}, {chat_assignee:{email:'   '}}]){
 assert.equal(await runOneContactLookup(row,async()=>({contacts:[{externalContactId:cid,traits}],hasNextPage:false})),'owner-not-returned');
 }
 assert.equal(await runOneContactLookup(row,async()=>({contacts:[item(cid,{first_name:'Example'})],hasNextPage:false})),'owner-name-only');
 assert.equal(await runOneContactLookup(row,async()=>({contacts:[item('other',{email:'test@example.test'})],hasNextPage:false})),'contact-not-returned');
});
test('pending guard and failure handling',async()=>{
 const forbid=async()=>{throw new Error('PII should never leave');};
 assert.equal(await runOneContactLookup({...row,setu_assigned_name:'test'},forbid),'not-pending');
 assert.equal(await runOneContactLookup({...row,external_contact_id:'wrong'},forbid),'not-pending');
 assert.equal(await runOneContactLookup(row,forbid),'unavailable');
});
test('pagination strict cap and ambiguous duplicate',async()=>{
 let calls=0;
 assert.equal(await runOneContactLookup(row,async()=>{calls++;return {contacts:[item(cid,{email:'test@example.test'})],hasNextPage:true}}),'incomplete');
 assert.equal(calls,2);
 assert.equal(await runOneContactLookup(row,async()=>({contacts:[item(cid,{}),item(cid,{email:'test@example.test'})],hasNextPage:false})),'incomplete');
});
test('auth denies cross org, nonadmin, inactive, unverified support; permits active owner or verified support', async()=>{
 const w={organization:{id:orgId},user:{id:'test'},membership:{organization_id:orgId,user_id:'test',is_active:true,is_internal_support:false},currentRoles:['owner']};
 const yes=async()=>true,no=async()=>false;
 assert.equal(await authorizeOneLookup(w, no),true);
 assert.equal(await authorizeOneLookup({...w,organization:{id:'wrong'}},yes),false);
 assert.equal(await authorizeOneLookup({...w,currentRoles:['sales']},yes),false);
 assert.equal(await authorizeOneLookup({...w,membership:{...w.membership,is_active:false}},yes),false);
 const support={...w,membership:{...w.membership,is_internal_support:true},currentRoles:['support']};
 assert.equal(await authorizeOneLookup(support,no),false);
 assert.equal(await authorizeOneLookup(support,yes),true);
});
