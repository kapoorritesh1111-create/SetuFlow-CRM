type OrderHandoffRow = { orderId?: string | null; quoteId: string };
type OrderHandoffParams = Pick<URLSearchParams, 'get'>;

// Keep each ID in its own namespace. The legacy acceptance flow sometimes only
// knows the quote ID, so support it when the link doesn't identify a specific order.
export function resolveOrderHandoff<T extends OrderHandoffRow>(orders: readonly T[], query: OrderHandoffParams): T | undefined {
  const orderId = query.get('openOrderId')?.trim();
  if (orderId) return orders.find((order) => order.orderId === orderId);

  const quoteId = query.get('sourceQuoteId')?.trim() || query.get('quoteId')?.trim();
  if (quoteId) return orders.find((order) => order.quoteId === quoteId);

  return undefined;
}
