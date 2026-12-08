import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { getPackagingDesignWork, PackagingDesignQueueUnavailableError } from '../../src/lib/packaging/design-queue';

const host = 'https://design-queue-fixture.invalid';
const id = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12,'0');
const org = id(800_000), otherOrg = id(900_000);
const stamp = '2026-12-08T09:00:00.000Z';
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

function fixture(opts: { empty?: boolean; failLaterProofPage?: boolean } = {}) {
  const quotes: Record<string, any>[] = [], quote_line_items: Record<string, any>[] = [];
  const leads: Record<string, any>[] = [], products: Record<string, any>[] = [], packaging_proofs: Record<string, any>[] = [];
  const tables = { quotes, quote_line_items, leads, products, packaging_proofs };
  const calls: { table: string; url: string; params: URLSearchParams }[] = [];
  for (let n = 1; n <= (opts.empty ? 0 : 1_112); n += 1) {
    const foreign = n === 3, hidden = n === 7;
    quotes.push({ id:id(n),organization_id:foreign?otherOrg:org,quote_number:'FIXTURE-Q'+n,
      status:n===9?'rejected':n===5?'draft':'accepted',lead_id:id(30_000+n),updated_at:stamp,session_hidden:hidden });
    leads.push({id:id(30_000+n),organization_id:foreign?otherOrg:org,company_name:'Synthetic Buyer '+n,session_hidden:n===13});
    products.push({id:id(40_000+n),organization_id:foreign?otherOrg:org,name:'Synthetic product '+n,
      sku:n===6?'SP-PREPRESS':'SAMPLE-NOT-DESIGN',product_family_code:n===6?'prepress_artwork':'ordinary',enabled_capabilities:[]});
    for (const alt of [0,1]) quote_line_items.push({
      id:id(10_000+n+alt*2000),quote_id:id(n),line_type:alt===1?'product':'packaging',
      product_id:alt===1?id(40_000+n):null,quantity:10+n,unit_price:1,currency:'INR',notes:'Synthetic job',
      updated_at:stamp,input_snapshot_json:n===5?{input:{artwork_status:'print_ready'}}:n===8?{design_request:{requested:true,due_date:'2026-12-09'}}:{},
    });
  }
  for (let n = 1; n <= (opts.empty ? 0 : 160); n += 1) {
    packaging_proofs.push({id:id(50_000+n),organization_id:org,quote_line_item_id:id(10_004),version:n,
      uploaded_at:stamp,status:n<160?'approved':'rejected',design_source:'design_team'});
  }
  if (!opts.empty) {
    packaging_proofs.push({id:id(54_000),organization_id:org,quote_line_item_id:id(10_002),version:1,
      uploaded_at:stamp,status:'approved',design_source:'customer_provided'});
    packaging_proofs.push({id:id(54_100),organization_id:otherOrg,quote_line_item_id:id(10_001),version:9999,
      uploaded_at:stamp,status:'approved',design_source:'design_team'});
  }
  let active = 0, maxConcurrent = 0;
  const client = createClient(host, 'fixture-session-token', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (request, init) => {
      const url = new URL(String(request));
      assert.equal(url.origin, host, 'the query only uses the isolated signed-in adapter');
      assert.equal(init?.method ?? 'GET','GET');
      assert.equal(new Headers(init?.headers).get('authorization'),'Bearer fixture-session-token');
      const table = url.pathname.replace('/rest/v1/','') as keyof typeof tables, params=url.searchParams;
      assert.ok(Object.hasOwn(tables,table),table);
      calls.push({table,url:url.href,params});
      if (url.href.length > 8_000) return response({code:'fixture_url_limit',message:'Bad Request'},400);
      if (table === 'packaging_proofs' && opts.failLaterProofPage && params.get('id')?.startsWith('gt.')) {
        return response({code:'57014',message:'Fixture later page timed out'},503);
      }
      const valueList = (value:string) => value.slice(value.indexOf('(')+1,value.lastIndexOf(')')).split(',').map(id => id.replaceAll('"',''));
      if (table !== 'quote_line_items') assert.equal(params.get('organization_id'),'eq.'+org,table);
      if (table === 'quote_line_items') {
        assert.ok(valueList(params.get('quote_id')!).every(input => quotes.some(q => q.id===input && q.organization_id===org && !q.session_hidden)));
      }
      if (table === 'packaging_proofs') {
        assert.doesNotMatch(params.get('select')!,/token|file_|review_comment/);
      }
      active++; maxConcurrent=Math.max(maxConcurrent,active);
      await Promise.resolve();
      let source = tables[table].filter(row => !row.session_hidden).filter(row => [...params].every(([key,value]) => {
        if (value.startsWith('eq.')) return row[key]===value.slice(3);
        if (value.startsWith('gt.')) return row[key]>value.slice(3);
        if (value.startsWith('in.')) return valueList(value).includes(row[key]);
        if (value.startsWith('not.in.')) return !valueList(value).includes(row[key]);
        return true;
      }));
      if(params.get('order')==='id.asc')source=source.sort((a,b)=>a.id.localeCompare(b.id));
      // Impose a smaller server-side cap than .limit(), as a gateway can.
      source=source.slice(0,Math.min(97,Number(params.get('limit')??97)));
      active--;
      return response(source);
    } },
  });
  return {client, calls, maxConcurrent: () => maxConcurrent};
}

test('loads designs past oversized URLs and upstream row caps with the session’s parent/tenant scope', async () => {
  const { client, calls, maxConcurrent } = fixture();
  const oldShape = await client.from('quote_line_items').select('id').in('quote_id',Array.from({length:400},(_,i)=>id(i+1)));
  assert.equal(oldShape.error?.message,'Bad Request','the old unbounded shape fails the in-process gateway');
  calls.length=0;
  const items = await getPackagingDesignWork(org,client as Parameters<typeof getPackagingDesignWork>[1]);
  assert.equal(items.length,1_108,'all pages, approved/closed/foreign/hidden exclusions, and the design product are reflected');
  const latest = items.find(item=>item.lineId===id(11_112));
  assert.equal(latest?.quoteNumber,'FIXTURE-Q1112'); assert.equal(latest?.companyName,'Synthetic Buyer 1112');
  assert.equal(items[0]?.lineId,id(10_004)); assert.equal(items[0]?.designStatus,'revision_required');
  assert.equal(items[1]?.lineId,id(10_008)); assert.equal(items[1]?.designRequest?.requested,true);
  assert.equal(items.find(item=>item.lineId===id(10_001))?.designStatus,'required','foreign proof cannot mark the current job ready');
  assert.equal(items.find(item=>item.lineId===id(12_006))?.sourceType,'design_service');
  assert.equal(items.find(item=>item.lineId===id(10_013))?.companyName,null,'RLS-hidden related row does not leak');
  assert.ok(!items.some(item=>[id(10_002),id(10_003),id(10_005),id(10_007),id(10_009)].includes(item.lineId)));
  assert.ok(calls.every(call=>call.url.length<8_000));
  for (const table of ['quotes','quote_line_items','packaging_proofs']) {
    assert.ok(calls.some(call=>call.table===table && call.params.get('id')?.startsWith('gt.')),table);
  }
  assert.ok(maxConcurrent()<=3,'no unbounded fetch fanout');
});

test('a later failed proof page reports unavailable instead of a partial or empty queue', async () => {
  const { client } = fixture({failLaterProofPage:true});
  await assert.rejects(getPackagingDesignWork(org,client as Parameters<typeof getPackagingDesignWork>[1]),
    (error: unknown) => error instanceof PackagingDesignQueueUnavailableError && error.source==='packaging_proofs' && error.code==='57014');
});

test('all authorized quotes truly empty is an empty queue without child queries', async () => {
  const { client,calls } = fixture({empty:true});
  assert.deepEqual(await getPackagingDesignWork(org,client as Parameters<typeof getPackagingDesignWork>[1]),[]);
  assert.deepEqual(calls.map(call=>call.table),['quotes']);
});
