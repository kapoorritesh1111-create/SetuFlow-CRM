const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { require: loadTs } = require('tsx/cjs/api');
const { defaultStarkValidity } = loadTs('../../src/lib/quotes/stark-review-readiness.ts', __filename);

test('version-pinned server package blocks missing details before issuance or PDF rendering', async () => {
  let calls=0;
  const empty={quoteVersionId:'version',validUntil:defaultStarkValidity(),sourceFingerprint:'fixture',source:{version:{customer_message:''}}};
  const old=Module._load;
  let issue;
  let inputRead=empty;
  Module._load=function(name,...rest){
    if(name==='@/app/api/quotes/[quoteId]/pdf/route') return {GET:()=>{throw new Error('Mock must not render customer PDF');}};
    if(name==='./stark-quote-render-context.server') return {withFrozenStarkRender:()=>{throw new Error('Unexpected renderer');}};
    if(name==='./stark-quote-issuance') return {
      loadStarkQuoteIssueContext: async()=>inputRead,
      issueStarkQuote: async()=>{calls++;return {reviewToken:'fixture',issuanceId:'fixture',pdfSha256:'fixture'};},
      readStarkQuotePdf: async()=>({bytes:new Uint8Array([1]),pdfSha256:'fixture'}),
    };
    return old.call(this,name,...rest);
  };
  try { issue=loadTs('../../src/lib/quotes/stark-quote-package.server.ts',__filename).issueStarkQuoteCustomerPackage; }
  finally { Module._load=old; }
  const input={admin:{},organizationId:'stark',quoteId:'quote',leadId:'lead',actorId:'user',buyer:{company_name:'TEST - ready',email:'internal@example.com'}};
  await assert.rejects(issue(input),/payment terms, freight choice/);
  assert.equal(calls,0);
  inputRead={...empty,source:{version:{customer_message:'Payment terms: 50% advance, 50% before delivery\nFreight: At actuals'}}};
  await assert.rejects(issue({...input,buyer:{company_name:'TEST - ready'}}),/buyer contact/);
  assert.equal(calls,0);
  await assert.rejects(issue(input),/valid-until date/);
  assert.equal(calls,0,'Do not substitute legacy parent expiry for an unsaved terms date');
  inputRead={...inputRead,source:{version:{...inputRead.source.version,valid_until:defaultStarkValidity()}}};
  const result=await issue(input);
  assert.equal(result.issuanceId,'fixture');
  assert.equal(calls,1);
});
