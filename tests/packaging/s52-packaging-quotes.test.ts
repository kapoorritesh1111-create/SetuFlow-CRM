import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readStoredPackagingExtendedAmount,
  summarizePackagingQuotes,
  type PackagingQuoteCommunication,
  type PackagingQuoteRow,
  type PackagingQuoteVersion,
  type PackagingQuoteVersionLine,
} from '../../src/lib/reporting/packaging-quotes';

const org = 'fixture-org';
const inPeriod = '2026-11-09T11:00:00Z';
const before = '2026-11-05T18:29:59Z';
const period = { startUtc: '2026-11-06T00:00:00+05:30', endUtc: '2026-12-04T00:00:00+05:30' };
const after = '2026-12-03T18:30:00Z';
const base = {
  organizationId: org, period, nowUtc: '2026-12-04T06:00:00Z',
  quotes: [], versions: [], versionLines: [], communications: [], contracts: [], families: [],
};
const quote = (id: string, extra: Partial<PackagingQuoteRow> = {}): PackagingQuoteRow => ({
  id, organization_id: org, status: 'sent', created_at: inPeriod, current_version_id: `v-${id}`, ...extra,
});
const version = (quote_id: string, extra: Partial<PackagingQuoteVersion> = {}): PackagingQuoteVersion => ({
  id: `v-${quote_id}`, quote_id, status: 'sent', display_currency: 'INR', total_line_count: 1, created_at: inPeriod, ...extra,
});
const line = (quote_id: string, extra: Partial<PackagingQuoteVersionLine> = {}): PackagingQuoteVersionLine => ({
  id: `l-${quote_id}`, quote_version_id: `v-${quote_id}`, display_currency: 'INR',
  extended_amount: '12.01', line_type: 'packaging', ...extra,
});
const comm = (id: string, quote_id: string, extra: Partial<PackagingQuoteCommunication> = {}): PackagingQuoteCommunication => ({
  id, organization_id: org, quote_id, direction: 'outbound', channel: 'email', status: 'sent', sent_at: inPeriod, created_at: inPeriod, ...extra,
});

test('only stored extended selling amounts from supported frozen versions qualify', () => {
  assert.equal(readStoredPackagingExtendedAmount({ final_case_price: '0.51', calculation_meta: { source: 'packaging_pricing_v5_frame' } }), '0.51');
  assert.equal(readStoredPackagingExtendedAmount({ final_case_price: 20, calculation_meta: { source: 'packaging_pricing_v4_charge' } }), 20);
  assert.equal(readStoredPackagingExtendedAmount({ final_case_price: 30, calculation_meta: { source: 'canonical_quote_builder' } }), 30);
  assert.equal(readStoredPackagingExtendedAmount({ final_case_price: 4.99, calculation_meta: { source: 'unverified_producer' } }), null);
  assert.equal(readStoredPackagingExtendedAmount({ final_case_price: -1, calculation_meta: { source: 'packaging_pricing_v4' } }), null);
});

test('manual WhatsApp and prepared review links do not prove sending even when quote is marked sent', () => {
  const quotes = [
    quote('manual', { sent_at: inPeriod }),
    quote('review-manual', { sent_at: inPeriod }),
    quote('provider'),
    quote('provider-meta', { industry_metadata: { customer_review_provider_id: 'message-2', customer_review_sent_at: inPeriod } }),
    quote('external-user-claim', { sent_at: inPeriod }),
    quote('false-provider'),
    quote('bad-tenant'),
    quote('delivered-without-send-time'),
  ];
  const communications = [
    comm('wa-prep','manual', { channel:'whatsapp', provider_message_id:'not-proof', metadata: { manual_send_required: true } }),
    comm('review-prep','review-manual', { quote_id:null,related_entity:'quote',related_id:'review-manual',channel:'system',metadata:{delivery_mode:'manual_share'} }),
    comm('provider-id','provider', { provider_payload:{provider_id:'message-1'} }),
    comm('repeat-provider-id','provider', { provider_payload:{provider_id:'message-1'} }),
    comm('external','external-user-claim', { email_delivery_status:'external_unverified',email_message_id:'not-provider' }),
    comm('fake-provider-id','false-provider', { status:'queued', provider_message_id:'not-a-send' }),
    comm('foreign','bad-tenant', { organization_id:'other-org',provider_message_id:'foreign-transport-row' }),
    comm('only-delivered','delivered-without-send-time',{sent_at:null,email_delivered_at:inPeriod}),
  ];
  const result = summarizePackagingQuotes({ ...base, quotes, communications });
  assert.equal(result.lifecycle.created, 8);
  assert.equal(result.lifecycle.confirmedSent, 2);
  assert.equal(result.lifecycle.manualPrepared, 2);
  assert.equal(result.lifecycle.manualPreparedUnconfirmed, 2);
  assert.equal(result.lifecycle.markedSentWithoutProof, 3);
  assert.equal(result.lifecycle.openSinceConfirmedSend.unknown, 6);
  assert.equal(result.lifecycle.confirmedSendTimeUnavailable, 1);
});

test('accepted value comes only from evidenced immutable accepted version, not current draft', () => {
  const result = summarizePackagingQuotes({
    ...base,
    quotes: [
      quote('accepted', { status:'accepted',accepted_version_id:'accepted-a',current_version_id:'draft-b' }),
      quote('wrong-version', { status:'accepted',accepted_version_id:'wrong-owner' }),
      quote('missing-provenance', { status:'accepted',accepted_version_id:'missing-a' }),
      quote('valid-contract-missing-snapshot', { status:'accepted',accepted_version_id:'valid-but-missing-version' }),
    ],
    versions: [
      version('accepted',{id:'accepted-a',status:'accepted'}),
      version('accepted',{id:'draft-b',status:'draft'}),
      version('other-quote',{id:'wrong-owner',status:'accepted'}),
    ],
    versionLines: [
      line('accepted',{quote_version_id:'accepted-a',extended_amount:'123.47'}),
      line('accepted-draft',{quote_version_id:'draft-b',extended_amount:'99999'}),
      line('cross',{quote_version_id:'wrong-owner',extended_amount:'4444'}),
    ],
    contracts: [
      {id:'c1',organization_id:org,quote_id:'accepted',accepted_quote_version_id:'accepted-a',accepted_at:inPeriod},
      {id:'c2',organization_id:org,quote_id:'accepted',accepted_quote_version_id:'draft-b',accepted_at:before},
      {id:'c3',organization_id:org,quote_id:'wrong-version',accepted_quote_version_id:'wrong-owner',accepted_at:inPeriod},
      {id:'c4',organization_id:'foreign',quote_id:'missing-provenance',accepted_quote_version_id:'missing-a',accepted_at:inPeriod},
      {id:'c5',organization_id:org,quote_id:'valid-contract-missing-snapshot',accepted_quote_version_id:'valid-but-missing-version',accepted_at:inPeriod},
    ],
    lifecycleEvents: [
      {id:'l',organization_id:org,quote_id:'accepted',event_type:'quote_outcome',outcome:'accepted_handoff',created_at:inPeriod,
        metadata:{quote_version_id:'accepted-a',next_status:'accepted'}},
      {id:'backfill',organization_id:org,quote_id:'missing-provenance',event_type:'s24_lifecycle_backfill',outcome:'accepted_handoff',created_at:inPeriod,
        metadata:{quote_version_id:'missing-a',next_status:'accepted'}},
    ],
  });
  assert.equal(result.lifecycle.accepted, 2);
  assert.equal(result.lifecycle.acceptanceTimeUnavailable, 2);
  assert.deepEqual(result.values.accepted, {
    status:'partial',byCurrency:[{currency:'INR',amount:'123.47',records:1}],recordsWithValue:1,recordsWithoutValue:1,
  });
  assert.equal(result.values.quoted.status, 'unavailable');
  assert.equal(result.values.realized.status, 'unavailable');
});

test('currency rollups preserve exact decimals and reject incomplete or mixed-currency versions', () => {
  const result = summarizePackagingQuotes({
    ...base,
    quotes: [quote('inr1'),quote('inr2'),quote('usd'),quote('mixed'),quote('truncated'),quote('excluded',{created_at:after})],
    versions: [
      version('inr1'),version('inr2'),version('usd',{display_currency:'USD'}),
      version('mixed',{total_line_count:2}),version('truncated',{total_line_count:2}),version('excluded'),
    ],
    versionLines: [
      line('inr1',{extended_amount:0.1}),line('inr2',{extended_amount:0.2}),
      line('usd',{display_currency:'usd',extended_amount:'17.00'}),
      line('mixed'),line('mixed',{id:'different-currency',display_currency:'USD'}),
      line('truncated'),line('excluded',{extended_amount:1}),
    ],
  });
  assert.deepEqual(result.values.quoted, {
    status:'partial',byCurrency:[{currency:'INR',amount:'0.3',records:2},{currency:'USD',amount:'17',records:1}],
    recordsWithValue:3, recordsWithoutValue:2,
  });
  assert.equal(result.lifecycle.created, 5);
  assert.equal(result.values.won.status, 'unavailable');
});

test('product groups dedupe each quote within each actual family and keep kg, m, and pcs separate', () => {
  const result = summarizePackagingQuotes({
    ...base,
    quotes: [quote('one'),quote('two',{accepted_version_id:'v-two'})],
    versions:[version('one',{total_line_count:5}),version('two',{status:'accepted'})],
    versionLines:[
      line('one',{id:'sku-1',packaging_family_id:'sup',quantity:100,quantity_unit:'pcs',specification:{width:'230',height:310,supplyForm:'standup_pouch',construction:'PET + PE',minimumRunM:'250'}}),
      line('one',{id:'sku-2',packaging_family_id:'sup',quantity:1,quantity_unit:'kg'}),
      line('one',{id:'sku-2',packaging_family_id:'sup',quantity:1,quantity_unit:'kg'}),
      line('one',{id:'sku-3',packaging_family_id:'cs',quantity:'250.5',quantity_unit:'M'}),
      line('one',{id:'line-fee',packaging_family_id:'sup',line_role:'charge',quantity:90,quantity_unit:'pcs'}),
      line('one',{id:'unknown-fam',packaging_family_id:'unrecognized',quantity:10,quantity_unit:'pcs'}),
      line('two',{packaging_family_id:'sup',quantity:50,quantity_unit:'just-units'}),
    ],
    families:[{id:'sup',organization_id:org,name:'Stand-up pouch'},{id:'cs',organization_id:org,name:'Centre seal'},
      {id:'unrecognized',organization_id:'foreign',name:'Foreign family'}],
    contracts:[{id:'c',organization_id:org,quote_id:'two',accepted_quote_version_id:'v-two',accepted_at:inPeriod}],
  });
  assert.equal(result.products.status,'partial');
  assert.deepEqual(result.products.unmappedProductLines,{quoted:1,accepted:0});
  assert.deepEqual(result.products.rows, [
    {familyId:'sup',name:'Stand-up pouch',quotedQuotes:2,acceptedQuotes:1,
      quotedQuantityByUnit:[{unit:'kg',amount:'1'},{unit:'pcs',amount:'100'}],missingQuantityLines:1,recordedSpecifications:[{label:'Pouch · 230 × 310 mm · PET + PE · Minimum run 250 m',lines:1}]},
    {familyId:'cs',name:'Centre seal',quotedQuotes:1,acceptedQuotes:0,
      quotedQuantityByUnit:[{unit:'m',amount:'250.5'}],missingQuantityLines:0,recordedSpecifications:[]},
  ]);
});

test('explicit won/realized evidence is separate; booked or untyped order amounts cannot masquerade as revenue', () => {
  const won = { id:'lead-1',organization_id:org,currency:'INR',amount:'10.05',occurred_at:inPeriod,evidence_kind:'won_deal' as const };
  const received = { id:'receipt-1',organization_id:org,currency:'INR',amount:'8',occurred_at:inPeriod,evidence_kind:'cash_received' as const };
  const result = summarizePackagingQuotes({ ...base, wonValues:[won,won],realizedValues:[received,won] });
  assert.deepEqual(result.values.won.byCurrency,[{currency:'INR',amount:'10.05',records:1}]);
  assert.deepEqual(result.values.realized.byCurrency,[{currency:'INR',amount:'8',records:1}]);
  assert.equal(result.values.realized.status,'partial');
  assert.equal(result.values.realized.recordsWithoutValue,1);
  const missing = summarizePackagingQuotes({ ...base, versions:null,versionLines:null,communications:null,contracts:null,families:null });
  assert.equal(missing.values.quoted.status,'unavailable');
  assert.equal(missing.values.accepted.status,'unavailable');
  assert.equal(missing.products.status,'unavailable');
  assert.equal(missing.lifecycle.sendingEvidence,'partial');
  assert.equal(missing.lifecycle.acceptanceEvidence,'unavailable');
});

test('aging uses actual elapsed dates and unknown status stays outside open reporting', () => {
  const result = summarizePackagingQuotes({ ...base, quotes:[
    quote('under7',{created_at:'2026-12-01T06:00:00Z'}),
    quote('under30',{created_at:'2026-11-15T06:00:00Z'}),
    quote('over30',{created_at:'2026-10-15T06:00:00Z'}),
    quote('date-missing',{created_at:'2026-11-15T06:00:00'}),
    quote('status-missing',{status:null}),
    quote('archived',{archived_at:inPeriod}),
  ]});
  assert.equal(result.lifecycle.open,4);
  assert.equal(result.lifecycle.unknownCurrentStatus,1);
  assert.deepEqual(result.lifecycle.openQuoteAge,{days0To6:1,days7To29:1,days30Plus:1,unknown:1});
});

test('confirmed send drill-through reconciles with the Kolkata day and never counts approved or prepared quotes', () => {
  const input = {
    ...base,
    nowUtc: '2026-12-09T18:29:58Z',
    quotes: [quote('pending', { status: 'pending_approval' }), quote('approved', { status: 'approved' }),
      quote('prepared', { status: 'sent', sent_at: '2026-12-08T18:30:01Z' }),
      quote('today-confirmed', { status: 'approved' }), quote('yesterday-confirmed')],
    communications: [
      comm('preview', 'approved', { channel:'system', sent_at:'2026-12-08T19:00:00Z' }),
      comm('wa-prepare', 'prepared', { channel:'whatsapp', sent_at:'2026-12-08T19:00:00Z',
        created_at:'2026-12-08T19:00:00Z', metadata:{manual_send_required:true}, provider_message_id:'not-provider-proof' }),
      comm('sent', 'today-confirmed', { sent_at:'2026-12-08T18:30:00Z', provider_message_id:'message-today' }),
      comm('delivered', 'today-confirmed', { sent_at:'2026-12-08T18:31:00Z', provider_message_id:'message-today', status:'delivered' }),
      comm('yesterday', 'yesterday-confirmed', { sent_at:'2026-12-08T18:29:59Z', provider_message_id:'message-yesterday' }),
    ],
  };
  const today = summarizePackagingQuotes({ ...input, period:{ startUtc:'2026-12-09T00:00:00+05:30', endUtc:'2026-12-10T00:00:00+05:30' } });
  const yesterday = summarizePackagingQuotes({ ...input, period:{ startUtc:'2026-12-08T00:00:00+05:30', endUtc:'2026-12-09T00:00:00+05:30' } });
  assert.equal(today.lifecycle.confirmedSent, 1);
  assert.equal(today.lifecycle.manualPreparedUnconfirmed, 1);
  assert.deepEqual(today.confirmedSendFacts, [{id:'today-confirmed',occurredAt:'2026-12-08T18:30:00.000Z'}]);
  assert.equal(yesterday.lifecycle.confirmedSent, 1);
  assert.deepEqual(yesterday.confirmedSendFacts, [{id:'yesterday-confirmed',occurredAt:'2026-12-08T18:29:59.000Z'}]);
  assert.equal(summarizePackagingQuotes({...input,communications:null}).confirmedSendFacts, null);
});

test('a single provider email receipt crossing Kolkata midnight counts on its original send day only', () => {
  const beforeMidnight = '2026-12-08T18:29:59.900Z';
  const afterMidnight = '2026-12-08T18:30:00.100Z';
  const afterReceipt = '2026-12-08T18:30:01.000Z';
  const input = {
    ...base, nowUtc: '2026-12-09T12:00:00Z',
    quotes: [quote('one-email', { industry_metadata: {
      customer_review_provider_id: 'receipt-1', customer_review_sent_at: afterMidnight,
    } })],
    communications: [
      comm('original', 'one-email', { sent_at: beforeMidnight, provider_payload: { provider_id: 'receipt-1' } }),
      comm('late-projection', 'one-email', { status: 'delivered', sent_at: afterReceipt, email_message_id: 'receipt-1' }),
    ],
  };
  const yesterday = { startUtc: '2026-12-08T00:00:00+05:30', endUtc: '2026-12-09T00:00:00+05:30' };
  const today = { startUtc: yesterday.endUtc, endUtc: '2026-12-10T00:00:00+05:30' };
  const before = summarizePackagingQuotes({ ...input, period: yesterday });
  assert.equal(before.lifecycle.confirmedSent, 1);
  assert.deepEqual(before.confirmedSendFacts, [{ id: 'one-email', occurredAt: beforeMidnight }]);
  const after = summarizePackagingQuotes({ ...input, period: today });
  assert.equal(after.lifecycle.confirmedSent, 0);
  assert.deepEqual(after.confirmedSendFacts, []);
  const reSentToday = summarizePackagingQuotes({ ...input, period: today,
    communications: [...input.communications, comm('resend', 'one-email', { sent_at: afterReceipt, provider_message_id: 'receipt-2' })],
  });
  assert.deepEqual(reSentToday.confirmedSendFacts, [{ id: 'one-email', occurredAt: afterReceipt }]);
  const differentChannel = summarizePackagingQuotes({ ...input, period: today,
    communications: [...input.communications, comm('whatsapp', 'one-email', { channel: 'whatsapp', sent_at: afterReceipt, provider_message_id: 'receipt-1' })],
  });
  assert.deepEqual(differentChannel.confirmedSendFacts, [{ id: 'one-email', occurredAt: afterReceipt }]);
});

test('explicit design and proof email packages do not count as commercially confirmed quote sends', () => {
  const result = summarizePackagingQuotes({
    ...base,
    quotes: [quote('design-only'), quote('proof-only'), quote('commercial'), quote('legacy'), quote('unknown-tag')],
    communications: [
      comm('design', 'design-only', { provider_message_id: 'receipt-design', metadata: { package_type: 'packaging_design_collaboration' } }),
      comm('proof', 'proof-only', { provider_message_id: 'receipt-proof', metadata: { package_type: 'packaging_proof_review' } }),
      comm('commercial', 'commercial', { provider_message_id: 'receipt-commercial', metadata: { package_type: 'stark_issued_quote' } }),
      comm('legacy', 'legacy', { provider_message_id: 'receipt-legacy' }),
      comm('unknown-tag', 'unknown-tag', { provider_message_id: 'receipt-unknown', metadata: { package_type: 'older-unknown-tag' } }),
    ],
  });
  assert.equal(result.lifecycle.confirmedSent, 3);
  assert.deepEqual(result.confirmedSendFacts?.map(row => row.id), ['commercial', 'legacy', 'unknown-tag']);
});
