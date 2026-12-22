import { readStarkCommercialTerms, STARK_SHIPPING_SAME_AS_BILLING } from './stark-review-readiness';

export function starkPdfDelivery(message: string, buyerAddress: string[], dispatchAddress: string[], billingAddress: string[] = [], exportDestination = '') {
  const terms = readStarkCommercialTerms(message);
  if (terms.freight === 'Customer pickup') {
    return { buyer: [], shipping: ['Customer pickup', ...dispatchAddress], pickup: true };
  }
  if (!terms.shipping && buyerAddress.length) return { buyer: buyerAddress, shipping: [], pickup: false };
  if (!terms.shipping && exportDestination) return { buyer: [exportDestination], shipping: [], pickup: false };
  if (!terms.shipping || terms.shipping === STARK_SHIPPING_SAME_AS_BILLING) {
    return { buyer: [STARK_SHIPPING_SAME_AS_BILLING, ...billingAddress], shipping: [], pickup: false };
  }
  return { buyer: [terms.shipping], shipping: [], pickup: false };
}
