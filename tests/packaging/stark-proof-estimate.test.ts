import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  decimalToHundredths,
  starkProofEstimateInput,
  starkProofEstimateTotals,
} from '../../src/lib/quotes/stark-proof-estimate';
import { quoteLineGst, STARK_PACKMATE_ID } from '../../src/lib/quotes/stark-label-gst';
import { renderStarkReferencePdf } from '../../src/lib/quotes/stark-packmate-reference-pdf';

const fixture = {
  leadId: '90bd199e-c952-488f-96d1-20ee79fc70ed',
  requestKey: 'c9b2ce75-aee9-4b4e-9db7-c8ef672ec3ea',
  name: 'Synthetic label proof',
  designOptions: 2, samplesPerOption: 4,
  paymentTerms: 'On written confirmation', leadTime: 'Two days', dispatch: 'Courier',
  poTerms: 'PO required', validityDays: 10,
  rows: [
    { kind: 'proof_a2', detail: 'Sample art', quantity: 2, ratePaise: 1000, gstBasisPoints: 1800 },
    { kind: 'mockup', detail: 'Extra reference copy', quantity: 9, ratePaise: 250, gstBasisPoints: 1800 },
    { kind: 'courier', detail: '', quantity: 1, ratePaise: 570, gstBasisPoints: 0 },
  ],
};
test('physical samples, sheet count, billed mock-ups and courier stay independent', () => {
  const result = starkProofEstimateInput.parse(fixture);
  assert.equal(result.designOptions * result.samplesPerOption, 8);
  assert.deepEqual(result.rows.map(row => row.quantity), [2,9,1]);
  assert.deepEqual(starkProofEstimateTotals(result.rows), { net: 4820, gst: 765, total: 5585 });
});

test('rates and taxes are explicit, not rounded guesses or defaulted', () => {
  assert.equal(decimalToHundredths('1.25'),125);
  assert.equal(decimalToHundredths('0'),0);
  assert.ok(Number.isNaN(decimalToHundredths('')));
  assert.ok(Number.isNaN(decimalToHundredths('10.012')));
  assert.ok(Number.isNaN(decimalToHundredths('1e3')));
  for (const badRate of [0,NaN,10.003,100000001]) {
    assert.equal(starkProofEstimateInput.safeParse({ ...fixture, rows: [{...fixture.rows[0], ratePaise: badRate}] }).success,false);
  }
  assert.equal(starkProofEstimateInput.safeParse({ ...fixture, rows: [{...fixture.rows[0], gstBasisPoints: undefined}] }).success,false);
  assert.equal(starkProofEstimateInput.safeParse({ ...fixture, name: 'a\nAdditional terms: b' }).success,false);
});

test('proof service GST display does not leak to other organizations or ordinary manual lines', () => {
  const line = {
    line_type:'packaging', calculation_version:null,
    input_snapshot_json:{ source:'manual_packaging_price', kind:'stark_proof_estimate' },
    pricing_breakdown_json:{ selling_price: { gst: 18.17 } },
  };
  assert.equal(quoteLineGst(line,STARK_PACKMATE_ID),18.17);
  assert.equal(quoteLineGst(line,'other-organization'),0);
  assert.equal(quoteLineGst({...line,input_snapshot_json:{source:'manual_packaging_price'}},STARK_PACKMATE_ID),0);
});

test('proof estimate migration preserves atomic retry, quote-version lines and no production handoff', () => {
  const migration = readFileSync('supabase/migrations/20261218131500_s52_stark_proof_estimate_drafts.sql','utf8');
  assert.match(migration,/from public\.leads d where d\.id=p_lead_id and d\.organization_id=p_organization_id for update/);
  assert.match(migration,/q\.created_by=p_actor and q\.quote_creation_request_key=v_request_key/);
  assert.match(migration,/insert into public\.quote_line_items[\s\S]+insert into public\.quote_version_line_items[\s\S]+update public\.quotes set current_version_id=v_version/);
  assert.match(migration,/revoke all on function public\.app_s52_stark_create_proof_draft_tx\([^\)]+\) from public,anon,authenticated,service_role/);
  assert.match(migration,/grant execute on function public\.app_s52_stark_create_proof_draft_tx\([^\)]+\) to service_role/);
  assert.match(migration,/before insert on public\.stark_quote_issuances/);
  assert.match(migration,/before update on public\.quotes/);
  assert.doesNotMatch(migration,/insert into public\.(?:orders|contracts|communications)/);
});

test('branded proof draft PDF keeps terms, quantities and net while omitting packaging policy', (t) => {
  if (spawnSync('pdftotext',['-v']).error) return t.skip('pdftotext not installed');
  const root = join(tmpdir(), 'stark-proof-pdf-fixtures');
  mkdirSync(root, { recursive:true });
  const dir = mkdtempSync(join(root, 'run-'));
  try {
    const pdf = join(dir,'draft.pdf');
    const body = renderStarkReferencePdf({
      proofEstimate:true, internalDraft:true, quoteNo:'TEST-PROOF', quoteDate:'12/18/2026', createdAt:'12/18/2026',
      seller:['Synthetic seller'],creator:[],billedTo:['Synthetic buyer'],shippedTo:[],shippingDetails:[],
      rows:[{ product:'A2 proof', details:['Synthetic internal-only artwork'], quantity:'2 sheet', rate:'₹10/sheet', total:'₹20' }],
      totals:[{label:'Net Total',value:'₹20',emphasis:true}], commercialNote:'Payment terms: On written confirmation | PO required',
    });
    writeFileSync(pdf, body);
    const extracted = spawnSync('pdftotext',['-layout',pdf,'-'],{encoding:'utf8'});
    assert.equal(extracted.status,0,extracted.stderr);
    assert.match(extracted.stdout,/Proofing & Mock-up Estimate/);
    assert.match(extracted.stdout,/INTERNAL DRAFT/);
    assert.match(extracted.stdout,/2 sheet/);
    assert.match(extracted.stdout,/On written confirmation/);
    assert.doesNotMatch(extracted.stdout,/Review and approve|Client Order, Delivery & Rejection Policy/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
