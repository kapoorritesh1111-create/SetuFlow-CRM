import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
import { isStarkResumableQuote, quoteWorkflowHref, starkResumeStep } from '../../src/features/quotes/logic/stark-quote-workflow';

test('only editable, unfrozen packaging drafts can be resumed',()=>{
  assert.equal(isStarkResumableQuote({id:'draft',status:'draft'}),true);
  for(const status of ['sent','approval_pending','approved','superseded','accepted']) assert.equal(isStarkResumableQuote({id:'q',status}),false);
  assert.equal(isStarkResumableQuote({id:'q',status:'draft',sent_version_id:'signed'}),false);
  assert.equal(isStarkResumableQuote({id:'q',status:'draft',industry_metadata:{customer_review_token:'prepared'}}),false);
  assert.equal(isStarkResumableQuote({id:'q',status:'draft',industry_metadata:{estimate_kind:'stark_proof_estimate'}}),false);
});
test('resume goes to exact saved draft; only sufficiently priced drafts go straight to review',()=>{
  assert.equal(quoteWorkflowHref('lead','q-&/#',4), '/leads/lead/quote?quoteId=q-%26%2F%23&step=4');
  assert.equal(starkResumeStep({id:'q',lineItems:[{unit_price:11},{input_snapshot_json:{source:'lead_requirement'}}]}),4);
  assert.equal(starkResumeStep({id:'q',lineItems:[{unit_price:11},{unit_price:0,input_snapshot_json:{source:'quick_quote_pending_reprice'}}]}),1);
  assert.equal(starkResumeStep({id:'q',lineItems:[]}),1);
});
const code = fs.readFileSync('src/features/quotes/server/quick-quote-conversion-actions.ts','utf8');
function fixture({drift=false,failOnce=false}={}) {
  const ids=['line-1','line-2'];
  const rows=ids.map(id=>({id,input_snapshot_json:{source:'quick_quote_pending_reprice',engine:'sup',input:{},template_id:'t',family_id:'f'},unit_price:0}));
  let calls=0; let converted=false; let pendingFailure=failOnce;
  const saves:string[]=[];
  const db={
    rpc:async()=>{calls++;converted=true;return {data:{lead_id:'lead-1',quote_id:'exact-quote'}}},
    from(table:string){
      let id='';const builder={
        select:()=>builder,eq:(key:string,value:string)=>{if(key==='id')id=value;return builder;},
        maybeSingle:async()=>({data:{id:'estimate',status:converted?'converted':'draft',items:ids.map(()=>({engine:'sup',input:{},templateId:'t',price:4}))}}),
        single:async()=>({data:{packaging_template_id:'t',packaging_family_id:'f'}}),
        then:(resolve:(result:unknown)=>unknown)=>resolve({data:rows.filter(row=>!id||row.id===id)}),
      };
      assert.ok(['quick_quote_estimates','quote_line_items'].includes(table));return builder;
    }
  };
  const deps:Record<string,unknown>={
    '@/lib/workspace/auth':{requireWorkspace:async()=>({user:{id:'user'},organization:{id:'stark'},membership:{}})},
    '@/lib/supabase/server':{createClient:async()=>db},
    '@/features/packaging/server/pricing-v5-actions':{
      previewPackagingPricingV5:async()=>({ok:true,result:{selling_price:{unit_price:drift?5:4}}}),
      savePackagingPricingV5QuoteLine:async ({lineId}:{lineId:string})=>{
        saves.push(lineId);
        if(lineId==='line-2'&&pendingFailure){pendingFailure=false;return {ok:false,error:'fixture interruption'};}
        const row=rows.find(r=>r.id===lineId)!;row.input_snapshot_json.source='validated';row.unit_price=4;return {ok:true};
      },
    },
    '@/features/packaging/server/pricing-v5-frame-actions':{},
    '@/features/packaging/server/stark-label-quote-actions':{},
  };
  const exports:{convertQuickQuoteDraft?:(params:{estimateId:string})=>Promise<any>}={};
  const js=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(js,{exports,require:(id:string)=>{if(!(id in deps))throw new Error(id);return deps[id];}});
  return {run:()=>exports.convertQuickQuoteDraft!({estimateId:'estimate'}),calls:()=>calls,saves,rows};
}
test('published price drift blocks conversion before creating a quote',async()=>{
  const x=fixture({drift:true});const r=await x.run();
  assert.equal(r.ok,false);assert.match(r.error,/recalculate and save/);assert.equal(x.calls(),0);
});
test('partial conversion stays off review; retry saves only the unfinished exact line',async()=>{
  const x=fixture({failOnce:true});const first=await x.run();
  assert.equal(first.ok,false);assert.match(first.error,/Draft retained/);
  const retry=await x.run();
  assert.equal(retry.ok,true);assert.equal(retry.quoteId,'exact-quote');assert.equal(retry.leadId,'lead-1');
  assert.deepEqual(x.saves,['line-1','line-2','line-2']);assert.deepEqual(x.rows.map(row=>[row.id,row.unit_price]),[['line-1',4],['line-2',4]]);
  const sql=fs.readFileSync('mitigation/supabase/sql/quick_quote_convert_draft_tx.sql','utf8');
  assert.match(sql,/v_est\.status\s*=\s*'converted'[\s\S]{0,400}v_est\.converted_quote_id/);
});
test('the exact approved gate is still rendered and stale Stark targets stop at the route',()=>{
  const route=fs.readFileSync('src/app/(app)/leads/[leadId]/quote/page.tsx','utf8');
  assert.match(route,/if \(starkShortFlow && quoteId && !selectedQuote\)/);
  const workbench=fs.readFileSync('src/features/quotes/components/quick-quote-workbench.tsx','utf8');
  assert.match(workbench,/if\(!result\.ok\)[^\n]+return;[^\n]*\n(?:[^\n]*\n)?\s*window\.location\.assign\(quoteWorkflowHref\(result\.leadId, result\.quoteId, starkSalesQuote \? 4/);
  const review=fs.readFileSync('src/features/quotes/canonical/CanonicalQuoteBuilder.tsx','utf8');
  assert.match(review,/<StarkReviewPanel data=/);
  assert.match(review,/<SendGateStep data=.*embedded commercialBlockers=/);
});
