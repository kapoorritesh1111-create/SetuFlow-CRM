import { GET as getQuotePdf } from '@/app/api/quotes/[quoteId]/pdf/route';
import { isStarkQuoteIssuanceToken } from '@/lib/quotes/stark-quote-issuance';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
};

export async function GET(request: Request, { params }: { params: { quoteId: string } }) {
  const query = new URL(request.url).searchParams;
  const tokens = query.getAll('token');
  // Only exact, version-pinned tokens reach the shared PDF endpoint. Never
  // permit legacy tokens, bare document IDs, or authenticated draft rendering.
  if (!uuid.test(params.quoteId) || tokens.length !== 1 || !isStarkQuoteIssuanceToken(tokens[0])) {
    return Response.json({ error: 'Quote link not found.' }, { status: 404, headers: privateHeaders });
  }
  const response = await getQuotePdf(request, { params });
  for (const [key, value] of Object.entries(privateHeaders)) response.headers.set(key, value);
  return response;
}
