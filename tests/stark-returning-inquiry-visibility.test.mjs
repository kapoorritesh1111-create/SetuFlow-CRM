import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsxRuntime from 'react/jsx-runtime';

function load(file, deps) {
  const out = ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const module={exports:{}};
  new Function('require','module','exports',out)(name=>{assert.ok(name in deps,'Unexpected dependency '+name);return deps[name]},module,module.exports);
  return module.exports;
}
const org='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const anita='4898db58-98ec-487f-a11f-15e2ed30d102';
const simran='f5f75158-493a-4827-8b6c-721d440ebd85';
const other='00000000-0000-4000-8000-000000000001';
const inquiry='00000000-0000-4000-8000-000000000002';
const access=load('src/features/integrations/interakt/pending-assignment-access.ts',{});
const ws=(id,roles,orgId=org,active=true,internal=false)=>({organization:{id:orgId},user:{id},membership:{is_active:active,is_internal_support:internal},currentRoles:roles});
function lib(workingWorkspace, response={allowed:true,total:0,rows:[]}) {
  const calls=[];
  const mod=load('src/features/integrations/interakt/returning-inbound.ts',{
    'server-only':{},
    './pending-assignment-access':access,
    '@/lib/workspace/render-access':{getWorkspaceRenderAccess:async()=>workingWorkspace},
    '@/lib/supabase/admin':{createAdminSupabaseClient:()=>({rpc:async(name,args)=>{calls.push({name,args});return {data:response,error:null}}})}
  });
  return {mod,calls};
}
test('exact shared pair and managers allowed; unrelated, former, other tenants, inactive, non-owner support denied',async()=>{
  const {mod}=lib(ws(anita,['sales']));
  assert.equal(mod.canReadReturningInquiries(ws(anita,['sales'])),true);
  assert.equal(mod.canReadReturningInquiries(ws(simran,['sales'])),true);
  assert.equal(mod.canReadReturningInquiries(ws(other,['owner'],org,true,true)),true);
  for (const w of [
    ws(other,['sales']),ws(anita,['field_sales']),ws(anita,['sales','field_sales']),ws(anita,['sales'],other),
    ws(anita,['sales'],org,false),ws(anita,['sales'],org,true,true),
  ]) assert.equal(mod.canReadReturningInquiries(w),false);
});
test('only server-authenticated workspace identity enters service RPC, direct lookup is tightly scoped',async()=>{
  const {mod,calls}=lib(ws(anita,['sales']));
  await mod.readReturningInboundPage({q:'  sample ',inbox:'mine',page:2,pageSize:15});
  assert.equal(calls[0].name,'stark_returning_inquiry_page');
  assert.deepEqual(calls[0].args,{p_organization_id:org,p_viewer_id:anita,p_q:'sample',p_inbox:'mine',p_owner:null,p_limit:15,p_offset:15,p_inquiry_id:null});
  await mod.readReturningInboundPage({inquiryId:inquiry,page:99,pageSize:30});
  assert.equal(calls[1].args.p_limit,1);assert.equal(calls[1].args.p_offset,0);assert.equal(calls[1].args.p_inquiry_id,inquiry);
  await mod.readReturningInboundPage({inquiryId:'bad-id'});
  await mod.readReturningInboundPage({},ws(other,['field_sales']));
  assert.equal(calls.length,2);
});
test('unavailable database shape is explicit rather than a false empty list',async()=>{
  const {mod}=lib(ws(simran,['sales']),{});
  assert.deepEqual(await mod.readReturningInboundPage(),{allowed:true,total:0,rows:[],unavailable:true});
});
test('returning preview is wired to all regular inbox render paths and dedicated page never invokes conversion or send',()=>{
  const page=fs.readFileSync('src/app/(app)/leads/inbound/page.tsx','utf8');
  const detail=fs.readFileSync('src/app/(app)/leads/inbound/returning/page.tsx','utf8');
  const projection=fs.readFileSync('supabase/migrations/20261226110126_s54_returning_inquiry_visibility.sql','utf8');
  assert.match(page,/\{returningPreview\}<ListView/);
  assert.match(page,/\{returningPreview\}\{selectedQueue/);
  assert.match(page,/<ReturningInquiryPreview compact/);
  assert.match(detail,/selected\.crm_lead_id \?/);
  assert.doesNotMatch(detail,/createStark|qualifyStark|sendStark|claimStark|\.update\(|\.insert\(/);
  assert.match(projection,/m\.inquiry_id=l\.inquiry_id/);
  assert.match(projection,/i\.started_at>s\.qualified_at/);
  assert.match(projection,/security invoker/i);
  assert.match(projection,/revoke all.*from public,anon,authenticated/i);
});

test('actual returning preview and exact page show new inquiry without an unauthorized CRM link',async()=>{
  const row={inquiry_id:inquiry,started_at:'2026-05-01T12:00:00Z',last_activity_at:'2026-05-01T12:01:00Z',status:'new',contact_name:'Fixture Customer',phone:'+911234567890',crm_owner:'Test Owner',crm_lead_id:null,preview:'Fresh question',messages:[{id:'message',at:'2026-05-01T12:00:00Z',text:'Fresh question',type:'text'}]};
  const Link=({prefetch,children,...props})=>React.createElement('a',props,children);
  const deps={'react/jsx-runtime':jsxRuntime,'next/link':{default:Link}};
  const comp=load('src/features/integrations/interakt/components/returning-inquiry-preview.tsx',deps);
  const preview=renderToStaticMarkup(React.createElement(comp.ReturningInquiryPreview,{result:{allowed:true,total:1,rows:[row]},search:{q:'Fixture'},compact:true}));
  assert.ok(preview.includes('Fixture Customer'));assert.ok(preview.includes('Returning customers'));assert.ok(preview.includes('inquiry='+inquiry));
  let actualRow=row;
  const {default:page}=load('src/app/(app)/leads/inbound/returning/page.tsx',{
    ...deps,
    '@/components/ui/workspace-state':{WorkspaceState:({title})=>React.createElement('p',null,title)},
    '@/features/integrations/interakt/returning-inbound':{readReturningInboundPage:async()=>({allowed:true,total:1,rows:[actualRow]})},
    '@/features/integrations/interakt/components/returning-inquiry-preview':comp,
  });
  let html=renderToStaticMarkup(await page({searchParams:{inquiry}}));
  assert.ok(html.includes('Fresh question'));assert.ok(html.includes('Shared inquiry view only'));assert.ok(!html.includes('Open existing CRM lead'));
  actualRow={...row,crm_lead_id:other};
  html=renderToStaticMarkup(await page({searchParams:{inquiry}}));
  assert.ok(html.includes('Open existing CRM lead'));assert.ok(html.includes('/leads/'+other));
});
