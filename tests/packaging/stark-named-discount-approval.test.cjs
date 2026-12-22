const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const ts=require('typescript');
const org='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const quote='11111111-1111-1111-1111-111111111111', lead='22222222-2222-2222-2222-222222222222';
const actor='33333333-3333-3333-3333-333333333333', fingerprint='a'.repeat(64);
function load(opts={}) {
  const calls=[], chatCalls=[], role=opts.role??'sales';
  const member={organization_id:opts.org??org,user_id:actor,is_active:opts.active??true,is_internal_support:opts.support??false};
  const redirect=(href)=>{throw Object.assign(new Error('redirect'),{href});};
  const caller={from(table){
    return {select(){return this},eq(){return this},async maybeSingle(){
      return {data:(table==='quotes'?opts.quoteVisible!==false:opts.leadVisible!==false)?{id:table==='quotes'?quote:lead}:null};
    }};
  }};
  const modules={
    'next/cache':{revalidatePath(){}},'next/navigation':{redirect},
    '@/lib/quotes/stark-label-gst':{STARK_PACKMATE_ID:org},
    '@/lib/supabase/server':{createClient:async()=>caller},
    '@/lib/supabase/service-role':{createServiceRoleClient:()=>({rpc:async(name,args)=>{
      calls.push({name,args});
      return args.p_command==='approve'&&actor!==opts.approver
        ? {error:{message:'Not designated'}}
        : {data:[{review_status:opts.state??'pending',fingerprint,is_configured:true,is_approver:actor===opts.approver}]};
    }})},
    '@/lib/workspace/auth':{requireWorkspace:async()=>({user:{id:actor},membership:member,organization:{id:opts.org??org},currentRoles:[role]})},
    '@/lib/workspace/permissions':{canShareStarkCustomerQuote:(o,roles)=>o===org&&roles.some(r=>['owner','sales','field_sales'].includes(r))},
    '@/features/setu-chat/discount-approval.server':{requestDiscountCard:async(...args)=>{chatCalls.push(args);return opts.chatCard??null;}},
  };
  const source=fs.readFileSync('src/features/packaging/server/stark-named-discount-actions.ts','utf8');
  const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={}; new Function('require','exports',js)(name=>{if(!modules[name])throw Error(name);return modules[name];},exports);
  return {actions:exports,calls,chatCalls};
}
function form(command,hash=fingerprint) {
  const form=new FormData();
  form.set('quote_id',quote);form.set('lead_id',lead);form.set('expected_fingerprint',hash);
  form.set('discount_command',command);
  form.set('actor_id','client-injected-actor');
  form.set('organization_id','client-injected-tenant');
  return form;
}
test('quote and lead RLS, real active Stark membership, and support exclusion precede any service call',async()=>{
  for(const opts of [{quoteVisible:false},{leadVisible:false},{support:true},{active:false},{org:'other'}]){
    const h=load(opts);
    assert.equal(await h.actions.getStarkNamedDiscountReview(quote,lead),null);
    await assert.rejects(h.actions.submitStarkNamedDiscountReview(form('request')),e=>e.href.includes('quoteActionError'));
    assert.equal(h.calls.length,0);
  }
});
test('Field Sales requests a review of a valid fingerprint, not an impersonated user or quote org',async()=>{
  const h=load({role:'field_sales'});
  await assert.rejects(h.actions.submitStarkNamedDiscountReview(form('request')),e=>!e.href.includes('quoteActionError'));
  assert.deepEqual(h.calls,[{name:'app_stark_quote_discount_review',args:{
    p_org:org,p_quote:quote,p_lead:lead,p_actor:actor,p_command:'request',p_expected_fingerprint:fingerprint,
  }}]);
  const second=load({role:'reader'});
  await assert.rejects(second.actions.submitStarkNamedDiscountReview(form('request')),e=>e.href.includes('quoteActionError'));
  assert.equal(second.calls.length,0);
});
test('request-chat only links a saved Chat card, and never substitutes a plain CRM approval on failure',async()=>{
  const saved={id:'44444444-4444-4444-4444-444444444444'};
  const h=load({role:'field_sales',chatCard:saved});
  await assert.rejects(h.actions.submitStarkNamedDiscountReview(form('request-chat')),e=>e.href.includes('chatApproval='+saved.id));
  assert.deepEqual(h.chatCalls, [[quote,lead,fingerprint]]);
  assert.equal(h.calls.length,0);
  const unavailable=load({role:'field_sales'});
  await assert.rejects(unavailable.actions.submitStarkNamedDiscountReview(form('request-chat')),e=>e.href.includes('quoteActionError'));
  assert.equal(unavailable.calls.length,0);
});
test('a decision denied by the designated approver guard is not presented as success',async()=>{
  const h=load({role:'owner'});
  await assert.rejects(h.actions.submitStarkNamedDiscountReview(form('approve')),e=>e.href.includes('quoteActionError'));
  const named=load({role:'owner',approver:actor});
  await assert.rejects(named.actions.submitStarkNamedDiscountReview(form('approve')),e=>!e.href.includes('quoteActionError'));
  await assert.rejects(named.actions.submitStarkNamedDiscountReview(form('approve','bad')),e=>e.href.includes('quoteActionError'));
  assert.equal(named.calls.length,1);
});
test('DB gates existing PDF context using exact approved fingerprint and preserves unrelated approval blocks',()=>{
  const sql=fs.readFileSync('supabase/migrations/20261218133000_s52_stark_named_discount_approval.sql','utf8');
  assert.match(sql,/create or replace function public\.app_s52_stark_quote_issue_context/);
  assert.match(sql,/d\.quote_version_id=c\.quote_version_id and d\.source_fingerprint=c\.source_fingerprint/);
  assert.match(sql,/lower\(ar\.status\) in \('pending','rejected'\)/);
  assert.match(sql,/p_command in \('approve','reject'\) and not is_reviewer/);
  assert.match(sql,/c\.source_fingerprint is distinct from p_expected_fingerprint/);
  assert.match(sql,/revoke all on public\.stark_quote_discount_approvers, public\.stark_quote_discount_decisions from public, anon, authenticated, service_role/);
  assert.doesNotMatch(sql,/update public\.quote_(?:versions|line_items|version_line_items) /);
});
