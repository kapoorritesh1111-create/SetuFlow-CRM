import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { require as loadTs } from 'tsx/cjs/api';

const currentFile = fileURLToPath(import.meta.url);
const { renderStarkReferencePdf } = loadTs('../../src/lib/quotes/stark-packmate-reference-pdf.ts', currentFile);
const { useStarkReference } = loadTs('../../src/lib/quotes/stark-reference-data.ts', currentFile);
const { STARK_PACKMATE_POLICY, STARK_PACKMATE_POLICY_TITLE, STARK_PACKMATE_POLICY_INTRO, STARK_PACKMATE_POLICY_ACKNOWLEDGEMENT } =
  loadTs('../../src/lib/quotes/stark-packmate-policy.ts', currentFile);

const data = {
  quoteNo:'TEST-S52-TERMS', quoteDate:'08/12/2026', createdAt:'08/12/2026, 15:00 IST',
  seller:['Stark Packmate'], creator:['TEST Sales'], billedTo:['TEST Buyer'], shippedTo:[], shippingDetails:[],
  rows:[{product:'TEST packaging',details:['TEST saved construction'],quantity:'3,000 pcs',rate:'INR 11.00/pc',total:'INR 33,000.00'}],
  totals:[{label:'Net Total',value:'INR 33,000.00',emphasis:true}],
};
const decoder = new TextDecoder('windows-1252');
function readTextStreams(pdf) {
  return [...pdf.toString('latin1').matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)]
    .map((stream) => [...stream[1].matchAll(/\(((?:\\[0-7]{3}|[^()\\])*)\) Tj/g)].map((m) =>
      decoder.decode(Buffer.from(m[1].replace(/\\([0-7]{3})/g, (_match, n) => String.fromCharCode(parseInt(n, 8))), 'latin1'))).join(' '))
    .filter(Boolean);
}

test('approved Option C PDF contains all policy clauses and consistent page numbers', () => {
  const pages = readTextStreams(renderStarkReferencePdf(data));
  const policy = pages.slice(1).join(' ');
  assert.ok(pages.length >= 3, 'all commercial contents and paginated policy are in one PDF');
  assert.match(pages[0], /TEST packaging/);
  assert.doesNotMatch(pages[0], /Client Acknowledgement:/);
  for (const line of [STARK_PACKMATE_POLICY_TITLE,STARK_PACKMATE_POLICY_INTRO, ...STARK_PACKMATE_POLICY.flatMap(({title,points})=>[title,...points]), STARK_PACKMATE_POLICY_ACKNOWLEDGEMENT]) {
    assert.ok(policy.includes(line), 'missing approved clause: ' + line);
  }
  pages.forEach((page,index)=>assert.ok(page.includes(`Page ${index+1} of ${pages.length}`)));
});

test('policy follows rather than changing saved quote totals and is Stark-only', () => {
  const pages = readTextStreams(renderStarkReferencePdf(data));
  assert.match(pages[0], /Net Total INR 33,000.00/);
  assert.equal(pages.slice(1).some(page => page.includes('Net Total')), false);
  assert.equal(useStarkReference('b97913cb-3b95-4247-8ced-ffdc0d392d2a','draft'),true);
  assert.equal(useStarkReference('3327b9a7-aadb-44b0-9793-30c4045d3c92','draft'),false);
});
