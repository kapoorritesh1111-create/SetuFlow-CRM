/* Calls real package + PDF route code through synthetic PostgREST. No network. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const QRCode = require('qrcode');
const { createHash } = require('node:crypto');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.example.invalid';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.VERCEL_ENV;
process.env.NEXT_PUBLIC_APP_URL = 'https://crm.example.invalid';
globalThis.fetch = async () => { throw new Error('Outbound network blocked by test'); };
const { issueStarkQuoteCustomerPackage } = require('../../src/lib/quotes/stark-quote-package.server.ts');
const { GET } = require('../../src/app/api/quotes/[quoteId]/pdf/route.ts');
const { readStarkQuotePdf } = require('../../src/lib/quotes/stark-quote-issuance.ts');
const orgId = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const quoteId = '987a2b54-227c-43f8-832a-57fb6b932b8b';
const versionId = '44ef64d2-166d-4a15-859c-4b0aa78aa8f6';
const leadId = '3074f115-20fe-4db7-9bb9-335040eb67f9';
const actorId = 'afc35dc0-b3c6-4f05-b298-849ea1053235';
const issueId = 'd5329b51-8524-441d-839a-de6f4d043e0d';
const familyId = 'ceb0072e-5bed-4564-9d5c-4c1ca3d9f8a4';
const fingerprint = '1'.repeat(64);
const fakeDB = {
  leads:{data:{id:leadId,company_name:'TEST Buyer',contact_name:'TEST Contact',country:'India'}},
  profiles:{data:{id:actorId,full_name:process.env.S52_STARK_TEST_CREATOR || 'TEST Seller',email:process.env.S52_STARK_TEST_CREATOR_EMAIL || 'seller@example.invalid',
    avatar_url:process.env.S52_STARK_TEST_PHOTO ? 'https://supabase.example.invalid/storage/v1/object/public/avatars/'+actorId+'/avatar-123-photo.png' : null}},
  organization_members:{data:{user_id:actorId}},
  organizations:{data:{id:orgId,name:'Stark Packmate',legal_name:'Stark Packmate',default_currency:'INR',logo_storage_path:process.env.S52_STARK_TEST_LOGO ? 'test/stark.png' : null}},
  countries:{data:{name:'India'}},
  my_card_settings:{data:null},
  organization_brand_settings:{data:null},
  packaging_service_families:{data:[{id:familyId,name:'TEST Stand-Up Pouches'}]},
};
const source = {
  quote:{id:quoteId,organization_id:orgId,quote_number:'TEST-STARK-52',lead_id:leadId,created_by:actorId,
    status:'draft',current_version_id:versionId,created_at:'2026-12-07T08:00:00Z',display_currency:'INR',valid_until:'2099-12-31',
    industry_metadata:{billing_address:{address_line1:'TEST Bill Road'},shipping_address:{address_line1:'TEST Ship Road'}}},
  version:{id:versionId,valid_until:'2099-12-31',created_at:'2026-12-07T08:00:00Z',customer_message:'Payment terms: Net 15\nFreight: Additional, as per actual'},
  lines:[{id:'5a0524e7-4787-47ca-9df9-491d782f5176',quantity:3000,unit_price:15,currency:'INR',line_type:'packaging',calculation_version:5,packaging_family_id:familyId,
    input_snapshot_json:{hsn_code:'39239999',calculation_engine_key:'sup_formula_v5',input:{width_mm:160,height_mm:240,sku_count:6,quantity_per_sku:500}},
    pricing_breakdown_json:{construction:{name:'TEST Construction',structure_label:process.env.S52_STARK_TEST_AUTO_HSN?'60 LDPE':'18 BOPP / 12 PET / 60 PE',finish_type:'matte'},selling_price:{gst:8100},suggested_quantities:[{quantity:6000,unit_price:14,product_total:84000},{quantity:9000,unit_price:13,product_total:117000}]}},
    {id:'d5000ea7-b71e-4d87-b192-467f427c162b',quantity:2000,unit_price:18.5,currency:'INR',line_type:'packaging',calculation_version:5,
      input_snapshot_json:{calculation_engine_key:'frame_formula_v5',product_name:'TEST Centre Seal Roll',
        input:{width_mm:300,height_mm:200,supply_form:'centre_seal_roll'}},
      pricing_breakdown_json:{customer_quote_unit:'kg',roll_weight:{finished_weight_kg:200},construction:{structure_label:'20 BOPP / 12 MET PET / 75 PE',finish_type:'matte'},selling_price:{gst:6660}}}],
  charges:[{charge_type:'freight',label:'TEST Freight',amount:1000,currency:'INR'}],
  versionLines:[{id:'TEST-VER',final_unit_price:15,moq:3000}],
};
let saved;
let inProcessQuoteReads = 0;
let allowVerifiedCodes = false;
let registryUnavailable = false;
let pricingReady = true;
let issueWrites = 0;
const client = {
  from(table) {
    if (['quote_line_items','quote_versions','quote_optional_charges','quotes'].includes(table)) inProcessQuoteReads++;
    if (table==='stark_packaging_hsn_reviews') return {
      select(){return this}, eq(key, value){
        assert.equal(key,'organization_id');assert.equal(value,orgId);return this
      }, in(key, values){
        assert.equal(key,'identity_key');
        if (registryUnavailable) return Promise.resolve({data:null,error:{message:'TEST registry offline'}});
        return Promise.resolve({data:allowVerifiedCodes ? [{identity_key:values[0],hsn_code:'39232100'},{identity_key:values[1],hsn_code:'39219099'}] : [],error:null})
      }
    };
    if (!(table in fakeDB)) throw new Error('Unexpected commercial DB read: ' + table);
    const q={ select:()=>q,eq:()=>q,ilike:()=>q,in:()=>q,order:()=>q,maybeSingle:()=>q,
      then:(resolve,reject)=>Promise.resolve({...fakeDB[table],error:null}).then(resolve,reject) };
    return q;
  },
  storage:{from:(bucket)=>({download:async path=>{
    if (bucket === 'avatars') {
      assert.equal(path,actorId+'/avatar-123-photo.png');
      return {data:new Blob([fs.readFileSync(process.env.S52_STARK_TEST_PHOTO)],{type:'image/png'})};
    }
    assert.equal(bucket,'org-logos'); assert.equal(path,'test/stark.png');
    return {data:new Blob([fs.readFileSync(process.env.S52_STARK_TEST_LOGO)],{type:'image/png'})};
  }})},
  async rpc(name, args){
    if (name==='app_s52_stark_quote_issue_context') return {data:pricingReady?[{quote_version_id:versionId,valid_until:'2099-12-31',source_fingerprint:fingerprint,source_snapshot:source}]:[]};
    if (name==='app_stark_allocate_packaging_item_codes') {
      return {data:Object.entries(args.p_items).map(([identity_key,code],i)=>({identity_key,item_code:code+'-0'+(i+1)}))};
    }
    if (name==='app_s52_stark_quote_issue_pdf_with_item_codes') {
      issueWrites++;
      assert.equal(Object.keys(args.p_item_codes).length,2);
      assert.notEqual(args.p_item_codes[source.lines[0].id].itemCode,args.p_item_codes[source.lines[1].id].itemCode);
      assert.equal(args.p_item_codes[source.lines[0].id].hsn,allowVerifiedCodes||process.env.S52_STARK_TEST_AUTO_HSN?'39232100':'');
      assert.equal(args.p_item_codes[source.lines[1].id].hsn,allowVerifiedCodes?'39219099':'');
      assert.equal(args.p_source_fingerprint,fingerprint);
      assert.equal(args.p_quote_id,quoteId);
      assert.equal(args.p_organization_id,orgId);
      assert.equal(args.p_quote_version_id,versionId);
      assert.equal(args.p_actor_id,actorId);
      const pdfHex=args.p_pdf_bytes.slice(2);
      const hash=createHash('sha256').update(Buffer.from(pdfHex,'hex')).digest('hex');
      saved={issuance_id:issueId,quote_version_id:versionId,review_token:args.p_review_token,pdf_sha256:hash,
        policy_revision:args.p_policy_revision,valid_until:'2099-12-31',pdf_hex:pdfHex};
      return {data:[saved]};
    }
    if (name==='app_s52_stark_quote_read_issued_pdf') {
      assert.equal(args.p_review_token,saved.review_token);
      return {data:[saved]};
    }
    throw new Error('Unexpected RPC: '+name);
  },
};
(async()=>{
  const paymentPng = await QRCode.toBuffer('SETU QA ONLY - NOT A PAYMENT', {width:256,margin:4});
  fakeDB.stark_quote_document_settings = {data:{config:{
    bank:{bank_name:'TEST bank',account_name:'TEST seller',account_number:'TEST BANK TRANSFER',currency:'INR'},
    dispatch_lines:['TEST Seller Dispatch Road'],
    payment_qr_png:paymentPng.toString('base64'),
  }}};
  const packageInput={admin:client,organizationId:orgId,quoteId,leadId,actorId,
    buyer:{company_name:'TEST Buyer',email:'buyer@example.invalid'}};
  pricingReady=false;
  await assert.rejects(()=>issueStarkQuoteCustomerPackage(packageInput),/Confirm pricing approval/);
  assert.equal(issueWrites,0,'Missing HSN must not bypass the normal approval gate');
  pricingReady=true;
  registryUnavailable=true;
  await assert.rejects(()=>issueStarkQuoteCustomerPackage(packageInput),/Unable to verify packaging HSN/);
  assert.equal(saved,undefined,'Do not issue using fallback codes when the exact registry is down');
  registryUnavailable=false;
  const pending=await issueStarkQuoteCustomerPackage(packageInput);
  const pendingPdf=Buffer.from(pending.bytes).toString('latin1');
  assert.match(pendingPdf,/\/OnlineQuoteQR Do/,'A complete quote with a missing HSN still carries the online quote QR');
  assert.doesNotMatch(pendingPdf,/39219099|39239999|Unverified|INTERNAL DRAFT/,'No guessed roll code, stale default or warning on a quote with unresolved HSN');
  assert.equal(issueWrites,1);
  allowVerifiedCodes=true;
  const pkg=await issueStarkQuoteCustomerPackage(packageInput);
  assert.ok(pkg.reviewUrl.startsWith('https://crm.example.invalid/public/quote-review/starkq1_'));
  assert.equal(pkg.issuanceId,issueId);
  const pdf=Buffer.from(pkg.bytes).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.includes(pkg.reviewUrl));
  assert.match(pdf,/\/Logo Do/);
  if (process.env.S52_STARK_TEST_PHOTO) assert.match(pdf,/\/Creator Do/);
  else assert.doesNotMatch(pdf,/\/Creator Do/);
  assert.ok(/SUP-160X240-01/.test(pdf),'Stand-up pouch code includes family, dimensions and number');
  assert.ok(/ROL-300X200-02/.test(pdf),'Roll uses its saved dimensions and a different number');
  assert.doesNotMatch(pdf,/\(3923\*|\(Unverified\) Tj|INTERNAL DRAFT/,'No unverified HSN or draft markers on issued quote');
  assert.equal(pdf.includes('(39232100) Tj'),true);
  assert.doesNotMatch(pdf,/39239999/,'Never print the legacy line HSN in place of the verified registry code');
  assert.equal(pdf.includes('(39219099) Tj'),true);
  assert.match(pdf,/Client Order, Delivery & Rejection Policy follows/);
  assert.match(pdf,/Approve this quote in Setu/);
  assert.match(pdf,/\/PaymentQR Do/);
  assert.doesNotMatch(pdf,/TEST BANK TRANSFER|TEST Seller Dispatch Road/);
  assert.match(pdf,/TEST Buyer/,'The buyer name survives a saved billing address');
  assert.match(pdf,/TEST Bill Road/);
  assert.match(pdf,/TEST Ship Road/);
  assert.match(pdf,/200 kg/,'Saved roll weight is the billed quote quantity');
  assert.match(pdf,/Est\. 2,000 units/,'Saved production units are shown as an estimate, not a second billable quantity');
  assert.match(pdf,/roll repeats/,'Roll output is not presented as delivered finished pouches');
  assert.match(pdf,/185(?:\.00)?\/kg/,'The negotiated stored amount divided by the saved roll weight is the displayed rate');
  assert.match(pdf,/6,000 pcs/);
  assert.match(pdf,/9,000 pcs/);
  assert.ok(pdf.indexOf('Net Total') < pdf.indexOf('Suggested quantities'));
  assert.doesNotMatch(pdf,/\(Illustration\) Tj/);
  assert.match(pdf,/Printed Packaging for Modern Brands/);
  assert.equal((pdf.match(/\/OnlineQuoteQR Do/g)??[]).length, 1);
  assert.equal(inProcessQuoteReads,0,'Must render from captured lines/version/charges without re-reading mutable quote');
  const actuals = /Freight charges as per actuals/;
  assert.doesNotMatch(pdf, actuals, 'No second freight claim when freight is priced');
  assert.match(pdf, /TEST Freight/);
  const pricedCharges = source.charges;
  const pricedIssuance = saved;
  source.charges = [{...pricedCharges[0], label:'TEST Spot UV', charge_type:'spot_uv'}];
  const unpriced = await issueStarkQuoteCustomerPackage(packageInput);
  const unpricedPdf = Buffer.from(unpriced.bytes).toString('latin1');
  assert.equal((unpricedPdf.match(/Freight charges as per actuals/g) ?? []).length, 1);
  assert.equal((unpricedPdf.match(/\/OnlineQuoteQR Do/g) ?? []).length, 1);
  assert.match(unpricedPdf, /TEST Spot UV/);
  assert.match(unpricedPdf, /97,760/);
  assert.match(pdf, /97,760/, 'Freight note is not a separate charge and cannot change totals');
  source.charges = pricedCharges;
  // Use the earlier priced issuance for its immutable-bytes assertions below.
  saved = pricedIssuance;
  const originalWeight = source.lines[1].pricing_breakdown_json.roll_weight.finished_weight_kg;
  source.lines[1].pricing_breakdown_json.roll_weight.finished_weight_kg = 999;
  delete fakeDB.stark_quote_document_settings.data.config.payment_qr_png;
  const archived = await readStarkQuotePdf(client,{quoteId, token:saved.review_token});
  assert.deepEqual(Buffer.from(archived.bytes),Buffer.from(pkg.bytes),'An issued PDF still returns the original bytes after quote data changes');
  source.lines[1].pricing_breakdown_json.roll_weight.finished_weight_kg = originalWeight;
  // A request outside the trusted dispatcher cannot spoof local request identity.
  const unauth = new Request('https://crm.example.invalid/api/quotes/'+quoteId+'/pdf?token=not-authorized');
  const denied = await GET(unauth,{params:{quoteId}});
  assert.notEqual(denied.status,200);
  if (process.env.S52_STARK_TEST_PDF) fs.writeFileSync(process.env.S52_STARK_TEST_PDF, pkg.bytes);
  console.log('PASS: immutable source -> real route renderer -> verified persisted PDF, one pinned QR, unauthenticated spoof blocked, no network');
})().catch(error=>{console.error(error);process.exitCode=1;});
