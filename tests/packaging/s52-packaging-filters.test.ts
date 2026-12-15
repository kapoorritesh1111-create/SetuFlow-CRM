import assert from 'node:assert/strict';
import test from 'node:test';
import {
  supportsPackagingDetailFilters, matchesPackagingPipelineCohort, matchesPackagingCommercialCohort, applyPackagingFilters, packagingFilterParams, packagingFilterSummary, parsePackagingFilters, selectPackagingFilteredEvidenceIds, selectPackagingOutcomeEvidence, unavailablePackagingFilter,
  type FilterableFacts,
} from '../../src/lib/reporting/packaging-filters';
import { countPackagingKpis } from '../../src/lib/reporting/packaging-kpis';
import { packagingKpiCsv } from '../../src/lib/reporting/packaging-csv';
import { packagingKpiPdf, packagingKpiXlsx } from '../../src/lib/reporting/packaging-export-formats';

const actor = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const lead = '33333333-3333-4333-8333-333333333333';
const family = '44444444-4444-4444-8444-444444444444';
const crmStage = '55555555-5555-4555-8555-555555555555';
const date = '2026-12-01T08:00:00.000Z';
const range = { startUtc: '2026-12-01T00:00:00Z', endUtc: '2026-12-02T00:00:00Z' };
const rows: FilterableFacts = {
  inquiriesStarted: [
    { id: 'inquiry-1', occurredAt: date, provider: 'India Mart', customerRecordId: lead, stage: { kind: 'inquiry', value: 'qualified' } },
    { id: 'inquiry-2', occurredAt: date, provider: null, stage: { kind: 'inquiry', value: 'new' } },
    { id: 'inquiry-3', occurredAt: date, provider: 'Interakt', stage: { kind: 'inquiry', value: 'new' } },
  ],
  inboundQualified: [
    { id: lead, occurredAt: date, provider: 'indiamart', actorId: actor, customerRecordId: lead, stage: { kind: 'inquiry', value: 'qualified' } },
    { id: lead, occurredAt: date, provider: 'indiamart', actorId: actor, customerRecordId: lead, stage: { kind: 'inquiry', value: 'qualified' } },
    { id: 'independent', occurredAt: date, provider: 'indiamart', actorId: other, customerRecordId: 'independent', stage: { kind: 'inquiry', value: 'qualified' } },
  ],
  opportunitiesCreated: [
    { id: lead, occurredAt: date, actorId: actor, customerRecordId: lead, stage: { kind: 'crm', value: crmStage } },
    { id: 'unrelated', occurredAt: date, actorId: actor, customerRecordId: 'unrelated' },
  ],
  quotesCreated: [
    { id: 'quote-1', occurredAt: date, actorId: actor, customerRecordId: lead, productFamilyIds: [family], stage: { kind: 'quotation', value: 'sent' } },
    { id: 'quote-2', occurredAt: date, actorId: other, customerRecordId: lead, productFamilyIds: [], stage: { kind: 'quotation', value: 'draft' } },
  ],
  salesWon: [{ id: lead, occurredAt: date, actorId: other, customerRecordId: lead }],
  inboundSalesWon: [{ id: lead, occurredAt: date, actorId: other, customerRecordId: lead }],
};

function filtered(query: Record<string, string | string[] | undefined>) {
  return applyPackagingFilters(rows, parsePackagingFilters(query));
}

test('filter query round-trips only validated dimensions and rejects tampered or duplicate values', () => {
  const request = parsePackagingFilters({
    biProvider: 'indiamart', biCustomer: lead, biEmployee: actor, biProductFamily: family, biStage: 'crm:' + crmStage,
    organizationId: other,
  });
  assert.equal(request.ok, true);
  assert.equal(request.active, true);
  assert.deepEqual(Object.fromEntries(packagingFilterParams(request.filters)), {
    biProvider: 'indiamart', biCustomer: lead, biEmployee: actor, biProductFamily: family, biStage: 'crm:' + crmStage,
  });
  for (const query of [
    { biProvider: 'whatsapp' }, { biProvider: ['interakt', 'indiamart'] }, { biCustomer: lead + ',x' },
    { biEmployee: [''] }, { biProductFamily: 'bad' }, { biStage: 'other:sent' }, { biStage: 'crm:' + crmStage + ':new' },
  ]) assert.equal(parsePackagingFilters(query).ok, false);
  assert.equal(parsePackagingFilters({ biStage: 'inquiry:needs_info' }).ok, true);
  assert.equal(parsePackagingFilters({ biStage: 'quotation:in_review' }).ok, true);
  assert.deepEqual(parsePackagingFilters({ biProvider: '', biStage: '' }), { ok: true, active: false, filters: {} });
});

test('provider matches actual inquiry feed only and leaves unrelated metrics unavailable', () => {
  const facts = filtered({ biProvider: 'indiamart' });
  assert.deepEqual(facts.inquiriesStarted?.map(row => row.id), ['inquiry-1']);
  assert.equal(facts.opportunitiesCreated, null);
  assert.equal(facts.salesWon, null);
  assert.deepEqual(filtered({ biProvider: 'unknown' }).inquiriesStarted?.map(row => row.id), ['inquiry-2']);
  const kpis = countPackagingKpis(facts, range);
  assert.deepEqual(kpis.inboundQualified, { status: 'available', count: 2 });
  assert.deepEqual(kpis.inboundSalesWon, { status: 'unavailable', reason: 'source' });
});

test('employee and customer use recorded actor and linked CRM record, not mutable assignment', () => {
  const facts = filtered({ biEmployee: actor, biCustomer: lead });
  assert.equal(facts.inquiriesStarted, null);
  assert.deepEqual(facts.opportunitiesCreated?.map(row => row.id), [lead]);
  assert.deepEqual(facts.quotesCreated?.map(row => row.id), ['quote-1']);
  assert.deepEqual(countPackagingKpis(facts, range).inboundQualified, { status: 'available', count: 1 });
  assert.deepEqual(facts.salesWon, []);
  const customerOnly = filtered({ biCustomer: lead });
  assert.deepEqual(customerOnly.inquiriesStarted?.map(row => row.id), ['inquiry-1']);
  assert.deepEqual(customerOnly.quotesCreated?.map(row => row.id), ['quote-1', 'quote-2']);
});

test('product family is proven by the frozen quote version; stages are typed by their domain', () => {
  const productQuotes = filtered({ biProductFamily: family, biStage: 'quotation:sent' });
  assert.deepEqual(productQuotes.quotesCreated?.map(row => row.id), ['quote-1']);
  assert.equal(productQuotes.inquiriesStarted, null);
  assert.equal(productQuotes.opportunitiesCreated, null);
  const crm = filtered({ biStage: 'crm:' + crmStage });
  assert.deepEqual(crm.opportunitiesCreated?.map(row => row.id), [lead]);
  assert.equal(crm.quotesCreated, null);
  assert.equal(crm.salesWon, null);
  const inquiry = filtered({ biStage: 'inquiry:new' });
  assert.deepEqual(inquiry.inquiriesStarted?.map(row => row.id), ['inquiry-2', 'inquiry-3']);
  assert.deepEqual(inquiry.inboundQualified, []);
  assert.equal(inquiry.quotesCreated, null);
});

test('malformed or unauthorized filters never fall back to broader summaries or exports', () => {
  const malformed = filtered({ biProvider: ['indiamart', 'interakt'] });
  const notAuthorized = applyPackagingFilters(rows, unavailablePackagingFilter(parsePackagingFilters({ biEmployee: actor })));
  for (const facts of [malformed, notAuthorized]) assert.ok(Object.values(facts).every(value => value === null));

  const selection = parsePackagingFilters({ biProductFamily: family });
  const current = countPackagingKpis(applyPackagingFilters(rows, selection), range);
  assert.deepEqual(current.quotesCreated, { status: 'available', count: 1 });
  assert.deepEqual(current.opportunitiesCreated, { status: 'unavailable', reason: 'source' });
  const scope = packagingFilterSummary(selection.filters).join(', ');
  const payload = { current, comparison: null, periodLabel: 'Synthetic period · Filtered by ' + scope, comparisonLabel: null };
  const csv = packagingKpiCsv(payload);
  const excel = Buffer.from(packagingKpiXlsx(payload)).toString('utf8');
  const pdf = Buffer.from(packagingKpiPdf(payload)).toString('utf8');
  for (const data of [csv, excel, pdf]) {
    assert.match(data, /Filtered by Product family/);
    assert.doesNotMatch(data, new RegExp(family));
  }
  assert.match(csv, /Quotations created.*?,1,"available"/);
  assert.match(pdf, /\(Unavailable\)/);
});

test('filtered evidence pagination retains KPI boundaries and stable unique records', () => {
  const base = [...rows.inquiriesStarted!,
    { id: 'inquiry-1', occurredAt: '2026-12-01T09:00:00Z' },
    { id: 'exclusive-end', occurredAt: range.endUtc },
    { id: 'outside-start', occurredAt: '2026-11-30T23:59:59Z' },
  ];
  assert.deepEqual(selectPackagingFilteredEvidenceIds(base, range, 1, 2), { ids: ['inquiry-1', 'inquiry-3'], hasMore: true });
  assert.deepEqual(selectPackagingFilteredEvidenceIds(base, range, 2, 2), { ids: ['inquiry-2'], hasMore: false });
  assert.equal(selectPackagingFilteredEvidenceIds(filtered({ biProvider: 'interakt' }).salesWon, range, 1, 2), null);
  assert.deepEqual(selectPackagingFilteredEvidenceIds(filtered({ biProvider: 'interakt' }).inquiriesStarted, range, 1, 2), { ids: ['inquiry-3'], hasMore: false });
});

test('detailed UI and exports permit only evidenced cohorts', () => {
  const pipeline = parsePackagingFilters({biCustomer:lead,biStage:'crm:'+crmStage});
  assert.equal(supportsPackagingDetailFilters('pipeline',pipeline),true);
  assert.equal(supportsPackagingDetailFilters('commercial',pipeline),false);
  assert.equal(matchesPackagingPipelineCohort({id:lead,stage_id:crmStage},pipeline.filters),true);
  assert.equal(matchesPackagingPipelineCohort({id:lead,stage_id:null},pipeline.filters),false);
  const commercial = parsePackagingFilters({biCustomer:lead,biProductFamily:family,biStage:'quotation:accepted'});
  assert.equal(supportsPackagingDetailFilters('commercial',commercial),true);
  assert.equal(supportsPackagingDetailFilters('pipeline',commercial),false);
  assert.equal(matchesPackagingCommercialCohort({lead_id:lead,status:'Accepted'},commercial.filters),true);
  assert.equal(matchesPackagingCommercialCohort({lead_id:lead,status:'sent'},commercial.filters),false);
  assert.equal(supportsPackagingDetailFilters('commercial',parsePackagingFilters({biEmployee:actor})),false);
  assert.equal(supportsPackagingDetailFilters('operations',pipeline),false);
});

test('qualification and win drilldowns use the KPI event date and half-open period', () => {
  const window = { startUtc:'2026-11-01T00:00:00Z', endUtc:'2026-12-01T00:00:00Z' };
  const rows = [{id:lead,occurredAt:'2026-11-20T01:00:00Z'},
    {id:lead,occurredAt:'2026-11-24T01:00:00Z'}, {id:other,occurredAt:window.endUtc}];
  const evidence = selectPackagingOutcomeEvidence(rows,window,1,20);
  assert.deepEqual(evidence?.ids,[lead]);
  assert.equal(evidence?.dates.get(lead),'2026-11-24T01:00:00Z');
  assert.equal(selectPackagingOutcomeEvidence(null,window,1,20),null);
});
