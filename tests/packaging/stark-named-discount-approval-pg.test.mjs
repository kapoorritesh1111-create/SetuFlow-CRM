import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const modulePath=process.env.S52_PGLITE_MODULE;
test('Postgres binds Stark discount review to a designated approver and unchanged issue context', {skip:!modulePath}, async()=>{
  const {PGlite}=await import(modulePath);
  const db=new PGlite();
  try {
    const ids=['11111111','22222222','33333333','44444444','55555555','66666666','77777777','88888888'].map(n=>n+'-1111-1111-1111-111111111111');
    const [sales,owner,lead,quote,version,line,mirror,manager]=ids;
    const org='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
    await db.exec(readFileSync('tests/packaging/fixtures/stark-quote-issuance-schema.sql','utf8'));
    await db.exec(`
      alter table public.organization_members add column is_internal_support boolean not null default false;
      alter table public.quote_line_items add column pricing_breakdown_json jsonb;
      create table auth.users(id uuid primary key);
      create table public.stark_pricing_discount_policy(organization_id uuid primary key,approval_threshold_percent numeric);
      create table public.stark_quote_issuances(organization_id uuid,quote_id uuid,quote_version_id uuid,source_fingerprint text);
    `);
    const base=readFileSync('supabase/migrations/20261207094000_s52_stark_quote_issuance_artifacts.sql','utf8');
    await db.exec(base.slice(base.indexOf('create function public.app_s52_stark_quote_issue_context'),base.indexOf('-- Lock quote')));
    const path='20261218133000_s52_stark_named_discount_approval.sql';
    await db.exec(readFileSync('supabase/migrations/'+path,'utf8'));
    await db.query('insert into organizations values($1)',[org]);
    await db.query('insert into auth.users values($1),($2),($3)',[sales,owner,manager]);
    await db.query('insert into organization_members(organization_id,user_id,is_active) values($1,$2,true),($1,$3,true),($1,$4,true)',[org,sales,owner,manager]);
    await db.query('insert into stark_quote_discount_approvers values ($1,$2)',[org,owner]);
    await db.query(`insert into quotes(id,organization_id,lead_id,status,current_version_id,approval_required,valid_until,currency)
                     values($1,$2,$3,'draft',$4,false,current_date+30,'INR')`,[quote,org,lead,version]);
    await db.query(`insert into quote_versions(id,quote_id,status,valid_until,display_currency,customer_message)
                     values($1,$2,'draft',current_date+30,'INR','Net 30')`,[version,quote]);
    await db.query(`insert into quote_line_items(id,quote_id,created_at,quantity,unit_price,currency,
                     line_type,calculation_version,catalog_price_amount,pricing_breakdown_json)
                     values($1,$2,now(),100,90,'INR','packaging',5,100,'{"price_adjustment":{"approval_required":true}}')`,[line,quote]);
    await db.query(`insert into quote_version_line_items(id,quote_version_id,final_unit_price,moq,calculation_meta,sort_order,display_currency)
                     values($1,$2,90,100,jsonb_build_object('source_quote_line_id',$3::text,'approval_required',true),0,'INR')`,[mirror,version,line]);
    const issue=async()=> (await db.query('select * from public.app_s52_stark_quote_issue_context($1,$2,$3)',[org,quote,lead])).rows[0];
    const review=async(action,by=sales,hash=null)=>(await db.query('select * from public.app_stark_quote_discount_review($1,$2,$3,$4,$5,$6)',[org,quote,lead,by,action,hash])).rows[0];

    assert.equal(await issue(),undefined);
    const initial=await review('status');
    assert.equal(initial.review_status,'required');
    assert.match(initial.fingerprint,/^[a-f0-9]{64}$/);
    assert.equal((await review('request',sales,initial.fingerprint)).review_status,'pending');
    await assert.rejects(review('approve',manager,initial.fingerprint),/Only the designated/);
    assert.equal(await issue(),undefined);
    assert.equal((await review('approve',owner,initial.fingerprint)).review_status,'approved');
    assert.equal((await issue()).source_fingerprint,initial.fingerprint);

    await db.query("update quote_versions set customer_message='Net 90' where id=$1",[version]);
    assert.equal(await issue(),undefined);
    await assert.rejects(review('approve',owner,initial.fingerprint),/quote changed/);
    const next=await review('status');
    assert.notEqual(next.fingerprint,initial.fingerprint);
    assert.equal((await review('request',sales,next.fingerprint)).review_status,'pending');
    assert.equal((await review('reject',owner,next.fingerprint)).review_status,'rejected');
    assert.equal((await review('request',sales,next.fingerprint)).review_status,'rejected');
    assert.equal(await issue(),undefined);

    await db.query(`update quote_line_items set unit_price=95,pricing_breakdown_json='{}' where id=$1`,[line]);
    await db.query("update quote_version_line_items set final_unit_price=95,calculation_meta=calculation_meta-'approval_required' where id=$1",[mirror]);
    assert.equal((await review('status')).review_status,'not_required');
    assert.ok(await issue());
    await db.query('insert into stark_pricing_discount_policy values($1,4)',[org]);
    assert.equal((await review('status')).review_status,'required');
    assert.equal(await issue(),undefined);

    // A different approval blocker remains independent of the named discount.
    await db.query("insert into approval_requests values($1,$2,'pending')",[version,org]);
    assert.equal((await review('status')).review_status,'blocked');
    assert.equal(await issue(),undefined);
    const privileges=(await db.query(`select has_function_privilege('authenticated','public.app_stark_quote_discount_review(uuid,uuid,uuid,uuid,text,text)','execute') direct_rpc,
      has_table_privilege('authenticated','public.stark_quote_discount_decisions','insert') direct_write,
      has_table_privilege('anon','public.stark_quote_discount_decisions','select') public_read`)).rows[0];
    assert.deepEqual(privileges,{direct_rpc:false,direct_write:false,public_read:false});
    await db.exec(readFileSync('supabase/rollbacks/'+path,'utf8'));
    // Rolling back only the named workflow must never remove the ordinary
    // CRM approval gate. The stock issuer can resume once that gate is cleared.
    assert.equal(await issue(),undefined);
    await db.query('delete from approval_requests where quote_version_id=$1 and organization_id=$2',[version,org]);
    assert.ok(await issue());
  } finally { await db.close(); }
});
