import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source = fs.readFileSync('src/features/integrations/interakt/pending-assignment-access.ts','utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {canReadPendingInteraktAssignment:canRead,canReadSharedStarkInbound:canShare}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const org='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const anita='4898db58-98ec-487f-a11f-15e2ed30d102';
const simran='f5f75158-493a-4827-8b6c-721d440ebd85';
const jivij='1934b1d7-af8e-4f0a-9bf2-b74fc7345c8b';
const workspace=(id,roles=['sales'],organization=org,active=true,support=false)=>({organization:{id:organization},user:{id},membership:{is_active:active,is_internal_support:support},currentRoles:roles});
test('actual inbound sales identities and active managers are eligible',()=>{
  assert.equal(canRead(workspace(anita)),true);
  assert.equal(canRead(workspace(simran)),true);
  assert.equal(canRead(workspace(jivij,['owner'])),true);
});
test('unrelated sales, other tenant, inactive and support viewers denied',()=>{
  assert.equal(canRead(workspace(jivij)),false);
  assert.equal(canRead(workspace(anita,['sales'],'different-org')),false);
  assert.equal(canRead(workspace(anita,['sales'],org,false)),false);
  assert.equal(canRead(workspace(anita,['sales'],org,true,true)),false);
  assert.equal(canRead(workspace(anita,['field_sales'])),false);
  assert.equal(canRead({...workspace(anita),user:null}),false);
});
test('server page requires viewer auth for list and detail and has no send or conversion controls',()=>{
  const page=fs.readFileSync('src/app/(app)/leads/inbound/pending-assignment/page.tsx','utf8');
  assert.match(page,/if \(!canReadPendingInteraktAssignment\(workspace\)\) notFound/);
  assert.match(page,/p_viewer_id:workspace\.user!\.id/);
  assert.match(page,/p_intake_id:requested\|\|null/);
  assert.match(page,/requested && rows\.length !== 1/);
  assert.doesNotMatch(page,/SalesMessageComposer|Convert to lead|\.update\(/);
  const migration=fs.readFileSync('supabase/migrations/20261225065030_s54_stark_interakt_pending_recent_scope.sql','utf8');
  assert.match(migration,/s\.qualified_lead_id IS NULL/);
  assert.match(migration,/s\.id=p_intake_id/);
  assert.match(migration,/JOIN page ON page\.id=msg\.intake_id/);
  assert.match(migration,/FROM PUBLIC,anon,authenticated/);
  assert.match(migration,/inbound_lead_reassigned/);
});

test('workflow prompts use the existing database automation actor and cannot fail the actor check',()=>{
  const webhook=fs.readFileSync('src/features/integrations/interakt/webhook.ts','utf8');
  const schema=fs.readFileSync('supabase/migrations/20260811112500_interakt_inbound_sales_desk.sql','utf8');
  assert.match(webhook,/event_type: 'workflow_prompt',[\s\S]*?actor_type: 'automation'/);
  assert.doesNotMatch(webhook,/actor_type: 'bot'/);
  assert.match(schema,/actor_type in \('customer','automation','agent','system'\)/);
});

test('shared active inbox is restricted to the two current Sales identities',()=>{
 assert.equal(canShare(workspace(anita)),true); assert.equal(canShare(workspace(simran)),true);
 assert.equal(canShare(workspace(jivij)),false); assert.equal(canShare(workspace(anita,['sales','field_sales'])),false);
 assert.equal(canShare(workspace(anita,['sales'],org,false)),false);
 assert.equal(canShare(workspace(anita,['sales'],org,true,true)),false);
 assert.equal(canShare(workspace(anita,['sales'],'different-org')),false);
});
test('shared list and exact active detail expand scope, but converted history and personal statistics do not',()=>{
 const workspaceSource=fs.readFileSync('src/features/integrations/interakt/inbound-workspace.ts','utf8');
 assert.match(workspaceSource,/const scopedUserId = inboundAssignmentScope\(workspace, true\)/);
 assert.match(workspaceSource,/readExactActiveInboundInquiry[\s\S]*?inboundAssignmentScope\(workspace, true\)/);
 assert.match(workspaceSource,/readLinkedInboundHistory[\s\S]*?inboundAssignmentScope\(workspace\)/);
 assert.match(workspaceSource,/if \(linked.error \|\| visible\?\.id !== row.qualified_lead_id\) return null/);
 const page=fs.readFileSync('src/app/(app)/leads/inbound/page.tsx','utf8');
 assert.match(page,/canWorkSelected = canWorkInbound && canWorkRow\(selected\)/);
 assert.match(page,/canSend=\{canWorkSelected\}/);
 assert.match(page,/claimStarkSharedInboundInquiry/);
 assert.match(page,/All inbound/);
});
test('converted notification goes only to current CRM owner, not the retired staging assignee',async()=>{
 const raw=fs.readFileSync('src/features/integrations/interakt/webhook.ts','utf8');
 const fn=raw.slice(raw.indexOf('async function notifyInboundLeadRecipients('),raw.indexOf('async function processMessageEvent('));
 const compiled=ts.transpileModule(fn+'\nexport {notifyInboundLeadRecipients}',{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 let result;
 globalThis.STARK_PACKMATE_ORG_ID=org;
 globalThis.dispatchLeadNotification=async(_,input)=>{result=input};
 const {notifyInboundLeadRecipients: notify}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
 const db={from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{owner_user_id:simran}})})};
 const body={messageId:'test',customerName:'Synthetic',visibleText:'Test',mediaUrl:null};
 await notify(db,{...body,intake:{id:'test',setu_assigned_user_id:jivij}}); assert.deepEqual(result.assignedUserIds,[]);
 await notify(db,{...body,intake:{id:'test',setu_assigned_user_id:anita}}); assert.deepEqual(result.assignedUserIds,[anita]);
 await notify(db,{...body,intake:{id:'test',setu_assigned_user_id:jivij,qualified_lead_id:'crm-id'}}); assert.deepEqual(result.assignedUserIds,[simran]); assert.equal(result.actionUrl,'/leads/crm-id');
 delete globalThis.STARK_PACKMATE_ORG_ID; delete globalThis.dispatchLeadNotification;
});
