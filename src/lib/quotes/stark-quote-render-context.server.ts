import type { StarkQuoteIssueSource } from './stark-quote-issuance';

/** Server-internal context keyed by request identity. This context is never
 * populated from a query, route param, cookie, or header an HTTP client sends. */
export type StarkPrintedItemCodes = Record<string, { itemCode: string; hsn: string }>;
type FrozenRender = { admin: any; source: StarkQuoteIssueSource; reviewUrl: string; itemCodes?: StarkPrintedItemCodes };
const frozenRenderRequests = new WeakMap<Request, FrozenRender>();

export const getFrozenStarkRender = (request: Request) => frozenRenderRequests.get(request);

export async function withFrozenStarkRender<T>(request: Request, context: FrozenRender, render: () => Promise<T>): Promise<T> {
  frozenRenderRequests.set(request, context);
  try {
    return await render();
  } finally {
    frozenRenderRequests.delete(request);
  }
}
