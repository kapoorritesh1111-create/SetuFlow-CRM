import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const modulePath = process.env.S52_PGLITE_MODULE;
const migration = '20261221203000_s52_chat_discount_approval_cards.sql';
const file = path => readFileSync(path, 'utf8');

test('Postgres keeps the private Chat card, canonical approval, and exact snapshot in sync', { skip: !modulePath }, async () => {
  const { PGlite } = await import(modulePath);
  const db = new PGlite();
  try {
    const ids = ['11111111', '22222222', '33333333', '44444444', '55555555', '66666666', '77777777', '88888888'].map(n => n+'-1111-1111-1111-111111111111');
    const [sales, owner, lead, quote, version, line, mirror, manager] = ids;
    const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
    const outside = 'b1111111-1111-4111-8111-111111111111';
    await db.exec(file('tests/packaging/fixtures/stark-quote-issuance-schema.sql'));
    await db.exec(`
      alter table public.organization_members add column is_internal_support boolean not null default false;
      alter table public.quote_line_items add column pricing_breakdown_json jsonb;
      alter table public.quote_version_line_items add column product_name text;
      create table auth.users(id uuid primary key);
      create table public.leads(id uuid primary key, organization_id uuid);
      create table public.stark_pricing_discount_policy(organization_id uuid primary key,approval_threshold_percent numeric);
      create table public.stark_quote_issuances(organization_id uuid,quote_id uuid,quote_version_id uuid,source_fingerprint text);
    `);
    const base = file('supabase/migrations/20261207094000_s52_stark_quote_issuance_artifacts.sql');
    await db.exec(base.slice(base.indexOf('create function public.app_s52_stark_quote_issue_context'), base.indexOf('-- Lock quote')));
    await db.exec(file('supabase/migrations/20261218133000_s52_stark_named_discount_approval.sql'));
    await db.exec(file('supabase/migrations/'+migration));
    await db.exec(file('supabase/rollbacks/'+migration));
    await db.exec(file('supabase/migrations/'+migration));

    await db.query('insert into organizations values($1),($2)', [org, outside]);
    await db.query('insert into public.leads values($1,$2)', [lead,org]);
    await db.query('insert into auth.users values($1),($2),($3)', [sales,owner,manager]);
    await db.query('insert into organization_members(organization_id,user_id,is_active) values($1,$2,true),($1,$3,true),($1,$4,true)', [org,sales,owner,manager]);
    await db.query('insert into stark_quote_discount_approvers values ($1,$2)', [org,owner]);
    await db.query(`insert into quotes(id,organization_id,lead_id,status,current_version_id,approval_required,valid_until,currency,quote_number)
                     values($1,$2,$3,'draft',$4,false,current_date+30,'INR','Q52-PRIV')`, [quote,org,lead,version]);
    await db.query(`insert into quote_versions(id,quote_id,status,valid_until,display_currency,customer_message,version_no)
                     values($1,$2,'draft',current_date+30,'INR','Net 30',1)`, [version,quote]);
    await db.query(`insert into quote_line_items(id,quote_id,created_at,quantity,unit_price,currency,
                     line_type,calculation_version,catalog_price_amount,catalog_price_currency,pricing_breakdown_json)
                     values($1,$2,now(),100,90,'INR','packaging',5,100,'INR','{"price_adjustment":{"approval_required":true}}')`, [line,quote]);
    await db.query(`insert into quote_version_line_items(id,quote_version_id,final_unit_price,moq,calculation_meta,sort_order,display_currency,product_name)
                     values($1,$2,90,100,jsonb_build_object('source_quote_line_id',$3::text,'approval_required',true),0,'INR','3SS pouch')`, [mirror,version,line]);

    async function first(sql, args) { return (await db.query(sql,args)).rows[0]; }
    const review = (command, actor = sales, fingerprint = null) => first('select * from app_stark_quote_discount_review($1,$2,$3,$4,$5,$6)', [org,quote,lead,actor,command,fingerprint]);
    const post = (fingerprint, actor = sales, company = org) => first('select * from app_s52_post_stark_chat_discount_card($1,$2,$3,$4,$5)', [company,quote,lead,actor,fingerprint]);
    const decide = (id, command, actor = owner, company = org) => first('select app_s52_decide_stark_chat_discount_card($1,$2,$3,$4) as result', [company,id,actor,command]);
    const markRead = (id, actor) => db.query('select app_s52_mark_stark_chat_discount_card_read($1,$2,$3)', [org,id,actor]);
    const persisted = id => first('select * from stark_chat_discount_cards where id=$1', [id]);
    let pending = await review('status');
    await assert.rejects(post(pending.fingerprint, sales, outside), /unavailable/);
    await assert.rejects(post(pending.fingerprint, owner), /different team member/);
    assert.equal((await review('status')).review_status, 'required'); // rollback on rejected self-request
    const card = await post(pending.fingerprint);
    assert.equal(card.first_post, true);
    assert.equal(card.reviewer_user_id, owner);
    assert.deepEqual(await post(pending.fingerprint), { ...card, first_post: false });
    await assert.rejects(post(pending.fingerprint, manager), /Only the requester/);
    const frozen = await persisted(card.card_id);
    assert.deepEqual(frozen.snapshot.lines, [{ product: '3SS pouch', quantity: 100, currency: 'INR', unit_price: 90, discount_percent: 10 }]);
    assert.equal(frozen.snapshot.terms, 'Net 30');
    assert.equal(frozen.snapshot.quote_number, 'Q52-PRIV');
    assert.equal(frozen.read_at, null);
    await markRead(card.card_id, manager);
    assert.equal((await persisted(card.card_id)).read_at, null);
    await markRead(card.card_id, owner);
    assert.ok((await persisted(card.card_id)).read_at);
    await assert.rejects(decide(card.card_id, 'approve', manager), /unavailable/);
    await assert.rejects(decide(card.card_id, 'approve', owner, outside), /unavailable/);
    await assert.rejects(decide(card.card_id, 'Approved', owner), /unavailable/);
    assert.equal((await decide(card.card_id,'approve')).result, 'approved');
    assert.equal((await decide(card.card_id,'approve')).result, 'approved'); // repeat tap
    await assert.rejects(decide(card.card_id,'reject'), /already decided/i);
    await assert.rejects(post(pending.fingerprint), /no pending request/i);
    assert.equal((await review('status')).review_status,'approved');
    assert.equal((await first('select status from quotes where id=$1', [quote])).status,'draft');
    assert.equal((await first('select count(*)::int as n from stark_quote_issuances', [])).n,0);

    await db.query("update quote_versions set customer_message='Net 60' where id=$1", [version]);
    pending = await review('status');
    const next = await post(pending.fingerprint);
    await db.query("update quote_versions set customer_message='Net 90' where id=$1", [version]);
    await assert.rejects(decide(next.card_id,'approve'), /quote changed/i);
    assert.equal((await persisted(next.card_id)).snapshot.terms, 'Net 60');
    assert.equal((await first('select status from stark_quote_discount_decisions where id=$1',[next.card_id])).status, 'pending');

    // Same quote fingerprint can reach a new canonical request when policy cap changes.
    pending = await review('status');
    const priorCap = await post(pending.fingerprint);
    await db.query('insert into stark_pricing_discount_policy values($1,4)', [org]);
    const newCap = await post(pending.fingerprint);
    assert.notEqual(newCap.card_id, priorCap.card_id);
    await assert.rejects(decide(priorCap.card_id, 'approve'), /policy changed/i);
    assert.equal((await first('select status from stark_quote_discount_decisions where id=$1',[newCap.card_id])).status,'pending');
    await db.query('update stark_quote_discount_approvers set user_id=$1 where organization_id=$2',[manager,org]);
    await assert.rejects(decide(newCap.card_id,'approve',owner), /unavailable/);
    await assert.rejects(decide(newCap.card_id,'approve',manager), /unavailable/);
    await db.query('update stark_quote_discount_approvers set user_id=$1 where organization_id=$2',[owner,org]);
    assert.equal((await decide(newCap.card_id,'reject')).result,'rejected');
    assert.equal((await first('select status from stark_quote_discount_decisions where id=$1',[card.card_id])).status,'approved');
    assert.deepEqual(await first(`select has_table_privilege('authenticated','public.stark_chat_discount_cards','select') authenticated_read,
      has_function_privilege('authenticated','public.app_s52_decide_stark_chat_discount_card(uuid,uuid,uuid,text)','execute') authenticated_decide,
      has_function_privilege('service_role','public.app_s52_decide_stark_chat_discount_card(uuid,uuid,uuid,text)','execute') service_decide`),
      { authenticated_read: false, authenticated_decide: false, service_decide: true });
    await assert.rejects(db.exec(file('supabase/rollbacks/'+migration)), /retain used/i);
  } finally { await db.close(); }
});
