type QuoteDate = {
  id: string;
  created_at?: string | null;
  updated_at?: string | null;
};

function quoteDate(quote: QuoteDate) {
  const created = Date.parse(quote.created_at ?? '');
  if (Number.isFinite(created)) return created;
  const updated = Date.parse(quote.updated_at ?? '');
  return Number.isFinite(updated) ? updated : Number.NEGATIVE_INFINITY;
}

/**
 * Show the latest offer created for the lead. A later delivery/status update
 * to an older offer must not supplant the newer revision.
 */
export function getStarkLeadCurrentQuote<T extends QuoteDate>(quotes: readonly T[]): T | null {
  return quotes.reduce<T | null>((current, quote) => {
    if (!current) return quote;
    const incomingDate = quoteDate(quote);
    const currentDate = quoteDate(current);
    if (incomingDate > currentDate || (incomingDate === currentDate && quote.id > current.id)) {
      return quote;
    }
    return current;
  }, null);
}
