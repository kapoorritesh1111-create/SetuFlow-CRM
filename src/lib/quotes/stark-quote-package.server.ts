import { starkReviewChecks } from './stark-review-readiness';
import { createHash } from 'node:crypto';
import { GET as renderQuotePdf } from '@/app/api/quotes/[quoteId]/pdf/route';
import { withFrozenStarkRender, type StarkPrintedItemCodes } from './stark-quote-render-context.server';
import { loadStarkQuoteIssueContext, issueStarkQuote, readStarkQuotePdf } from './stark-quote-issuance';

const approvedPolicyRevision = 'stark-client-policy-2026-10-08-e6ade5a4';
const packageOrigin = () => {
  // Match the exact protected preview hostname used for approval testing.
  // Its share-link session is hostname-scoped; do not embed a bypass in the QR.
  const preview = process.env.VERCEL_ENV === 'preview' &&
    (process.env.VERCEL_URL || process.env.VERCEL_BRANCH_URL);
  const url = new URL(preview ? `https://${preview}` : process.env.NEXT_PUBLIC_APP_URL || 'https://setuflowcrm.com');
  if (url.protocol !== 'https:' && !(process.env.NODE_ENV === 'development' && url.hostname === 'localhost')) {
    throw new Error('A secure quotation review URL is required.');
  }
  return url.origin;
};

export async function issueStarkQuoteCustomerPackage(input: {
  admin: any; organizationId: string; quoteId: string; leadId: string; actorId: string;
  buyer: { company_name?: unknown; contact_name?: unknown; email?: unknown; phone?: unknown; whatsapp_number?: unknown };
}): Promise<{ token: string; reviewUrl: string; bytes: Uint8Array; issuanceId: string; quoteVersionId: string }> {
  const { admin, buyer, ...scope } = input;
  if (!admin) throw new Error('Quotation package service unavailable.');
  const context = await loadStarkQuoteIssueContext(admin, scope);
  if (!context) throw new Error('Quotation is not ready to share. Confirm pricing approval, valid-until date and saved quote lines.');
  const required = starkReviewChecks({
    company: buyer.company_name, contact: buyer.contact_name, email: buyer.email,
    phone: buyer.whatsapp_number || buyer.phone,
    customerMessage: context.source.version.customer_message, validUntil: context.source.version.valid_until,
  });
  if (required.missing.length) throw new Error('Before sharing, complete: ' + required.missing.join(', ') + '.');
  const origin = packageOrigin();
  // PDF bytes contain the online-review origin. Never reuse bytes rendered
  // for a different host (including a preview sharing the live database).
  const policyRevision = approvedPolicyRevision + '@' + createHash('sha256').update(origin).digest('hex').slice(0, 12);
  const reviewUrl = (token: string) => `${origin}/public/quote-review/${encodeURIComponent(token)}`;
  const itemCodes: StarkPrintedItemCodes = Object.create(null);
  const issued = await issueStarkQuote(admin, {
    ...scope, quoteVersionId: context.quoteVersionId, sourceFingerprint: context.sourceFingerprint, policyRevision, itemCodes,
    render: async (token) => {
      const request = new Request(`${origin}/api/quotes/${encodeURIComponent(scope.quoteId)}/pdf`);
      return withFrozenStarkRender(request, {admin,source:context.source,reviewUrl:reviewUrl(token),itemCodes}, async () => {
        const response = await renderQuotePdf(request, { params: { quoteId: scope.quoteId } });
        if (!response.ok) {
          const result=await response.json().catch(()=>null);
          if (response.status===409 && typeof result?.error==='string') throw new Error(result.error);
          if (response.status===503 && result?.code==='HSN_REGISTRY_UNAVAILABLE') {
            throw new Error('Unable to verify packaging HSN. Please try again.');
          }
          throw new Error('Quotation PDF could not be generated. Review the saved prices and settings.');
        }
        return new Uint8Array(await response.arrayBuffer());
      });
    },
  });
  const stored = await readStarkQuotePdf(admin, { quoteId: scope.quoteId, token: issued.reviewToken });
  if (!stored || stored.pdfSha256 !== issued.pdfSha256) throw new Error('Quotation PDF was not confirmed in version history.');
  return { token: issued.reviewToken, reviewUrl: reviewUrl(issued.reviewToken), bytes: stored.bytes, issuanceId: issued.issuanceId, quoteVersionId: issued.quoteVersionId };
}
