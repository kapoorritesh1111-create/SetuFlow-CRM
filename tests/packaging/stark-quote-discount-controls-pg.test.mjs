import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const modulePath = process.env.S52_PGLITE_MODULE;
test('Stark quote adjustments atomically persist exact approved-price discounts across priced line forms', {skip: !modulePath}, async () => {
  const { PGlite } = await import(modulePath);
  const db = new PGlite();
  const stark = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
  const id = (n) => '10000000-0000-4000-8000-' + n.toString(16).padStart(12,'0');
  const [actor, support, lead, quote, version, family, auto, manual, proof] = Array.from({length:9},(_,i)=>id(i+1));
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table organization_members(organization_id uuid, user_id uuid, is_active boolean);
      create table platform_support_users(user_id uuid, is_active boolean);
      create table stark_pricing_discount_policy(organization_id uuid primary key, approval_threshold_percent numeric);
      create table quotes(id uuid primary key, organization_id uuid, lead_id uuid, current_version_id uuid, status text, industry_metadata jsonb);
      create table quote_versions(id uuid primary key, quote_id uuid, status text, customer_message text, updated_at timestamptz);
      create table approval_requests(quote_version_id uuid, status text);
      create table packaging_service_families(id uuid primary key, organization_id uuid, is_active boolean, is_quoteable boolean, pricing_engine_type text);
      create table quote_line_items(id uuid primary key, quote_id uuid, line_type text, calculation_version int, input_snapshot_json jsonb, packaging_family_id uuid,
          catalog_price_amount numeric, unit_price numeric, pricing_breakdown_json jsonb, quantity numeric, is_price_overridden boolean,
          override_reason text, overridden_by uuid, overridden_at timestamptz, updated_at timestamptz);
      create table quote_version_line_items(id uuid primary key, quote_version_id uuid, line_type text, sku_code text, calculation_meta jsonb,
          catalog_price_snapshot jsonb, final_unit_price numeric, final_case_price numeric, is_overridden boolean, override_status text,
          override_reason text, overridden_by uuid, overridden_at timestamptz);
    `);
    const path='supabase/migrations/20261218081100_s52_stark_packaging_discount_policy.sql';
    await db.exec(readFileSync(path,'utf8'));
    await db.query('insert into organization_members values($1,$2,true),($1,$3,true)',[stark,actor,support]);
    await db.query('insert into platform_support_users values($1,true)',[support]);
    await db.query("insert into quotes values($1,$2,$3,$4,'draft','{\"estimate_kind\":\"stark_proof_estimate\"}')",[quote,stark,lead,version]);
    await db.query("insert into quote_versions(id,quote_id,status,customer_message) values($1,$2,'draft','Keep freight, delivery, and payment terms')",[version,quote]);
    await db.query('insert into packaging_service_families values($1,$2,true,true,null)',[family,stark]);
    await db.query('insert into stark_pricing_discount_policy values($1,15)',[stark]);
    const snapshots=[
      {calculation_engine_key:'label_workbook_v5'},
      {source:'manual_packaging_price',quantity:10},
      {source:'manual_packaging_price',kind:'stark_proof_estimate'},
    ];
    for(const [i,line] of [auto,manual,proof].entries()){
      const snapshot=snapshots[i];
      await db.query(
        "insert into quote_line_items(id,quote_id,line_type,calculation_version,input_snapshot_json,packaging_family_id,catalog_price_amount,unit_price,pricing_breakdown_json,quantity) values($1,$2,'packaging',$3,$4,$5,100,100,'{\"selling_price\":{\"gst_pct\":18,\"separate_charges_total\":20}}',10)",
        [line,quote,i===0?5:null,snapshot,i===2?null:family]);
      await db.query(
        "insert into quote_version_line_items(id,quote_version_id,line_type,sku_code,calculation_meta,final_unit_price,final_case_price) values($1,$2,'packaging',$3,$4,100,1000)",
        [id(i+11),version,'PKG-'+line.slice(0,8).toUpperCase(),i===1?{input_snapshot:snapshot}:{source_quote_line_id:line}]);
    }
    const adjustRaw=(line,type,value,actorId=actor, org=stark, threshold=15)=>db.query(
      'select * from app_stark_adjust_packaging_quote_line_tx($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [org,quote,lead,line,type,value,'Fixture discount reason',actorId,threshold]);
    const adjust=async (...args)=>(await adjustRaw(...args)).rows[0];
    assert.equal((await adjust(auto,'percent',5)).approval_required,false);
    assert.equal((await adjust(auto,'amount',5.000001)).approval_required,true);
    assert.equal((await adjust(manual,'percent',6)).approval_required,true);
    assert.equal((await adjust(proof,'customer_price',95)).approval_required,false);
    const row=(await db.query(
      "select unit_price,pricing_breakdown_json from quote_line_items where id=$1",[proof])).rows[0];
    assert.equal(Number(row.unit_price),95);
    assert.equal(row.pricing_breakdown_json.selling_price.gst,174.6);
    const [terms]=(await db.query('select customer_message from quote_versions where id=$1',[version])).rows;
    assert.equal(terms.customer_message,'Keep freight, delivery, and payment terms');
    assert.equal((await adjust(proof,'none',0)).approval_required,false);
    assert.equal(Number((await db.query('select unit_price from quote_line_items where id=$1',[proof])).rows[0].unit_price),100);
    await assert.rejects(adjustRaw(auto,'percent',1,support),/Stark quote access/);
    await assert.rejects(adjustRaw(auto,'percent',1,actor,id(34)),/Stark quote access/);
    await db.exec("set role authenticated");
    await assert.rejects(adjustRaw(auto,'percent',11),/permission denied/);
    await db.exec("reset role");
    await db.query("insert into approval_requests values($1,'approved')",[version]);
    await assert.rejects(adjustRaw(auto,'percent',1),/new revision/);
    await db.query('delete from approval_requests where quote_version_id=$1',[version]);
    await db.query("insert into quote_version_line_items(id,quote_version_id,line_type,calculation_meta) values($1,$2,'packaging',$3)",[id(80),version,{source_quote_line_id:auto}]);
    await assert.rejects(adjustRaw(auto,'percent',1),/not uniquely bound/);
  } finally {
    await db.close();
  }
});
