/** Render a Stark quote amount without changing the calculation or saved rate. */
export const STARK_QUOTE_MONEY_DIGITS = { minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

export function formatStarkQuotePdfMoney(amount: number, currency: string) {
  const rupees = currency === 'INR';
  return (rupees ? '₹' : currency + ' ') +
    new Intl.NumberFormat(rupees ? 'en-IN' : 'en-GB', STARK_QUOTE_MONEY_DIGITS).format(amount);
}
