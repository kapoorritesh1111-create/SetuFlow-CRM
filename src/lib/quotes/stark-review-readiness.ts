export const STARK_DEFAULT_PAYMENT_TERMS = '50% advance, 50% before delivery';
export const STARK_SHIPPING_SAME_AS_BILLING = 'Same as billed to';
export const STARK_DEFAULT_FREIGHT = 'At actuals';
export const STARK_FREIGHT_OPTIONS = ['Included', 'At actuals', 'Customer pickup'] as const;
type Freight = typeof STARK_FREIGHT_OPTIONS[number];
export const STARK_FREIGHT_LABELS: Record<Freight, string> = {
  Included: 'Included in quoted price',
  'At actuals': 'As per actuals',
  'Customer pickup': 'Customer pickup',
};
export const starkCommercialDate = (now = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export function defaultStarkValidity(now = new Date()) {
  const date = new Date(starkCommercialDate(now) + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 30);
  return date.toISOString().slice(0, 10);
}
export function validStarkDate(value: string, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= starkCommercialDate(now);
}
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
function specific(value: string) {
  return value && !/^(?:n\/?a|tbd|unknown|not specified|to be (?:confirmed|determined)|confirm(?: place)? before sending)$/i.test(value);
}
function destination(value: string) {
  const place = value.replace(/^Domestic(?: \(India\))?\s*(?:[—–:-]\s*|$)/i, '').trim();
  if (!specific(place) || !/[\p{L}\p{N}]/u.test(place)
      || /^(?:(?:in|within|after|about|approx\.?)\s+)?\d+(?:\s*(?:[—–-]|to)\s*\d+)?\s+(?:(?:business|working|calendar)\s+)?(?:hours?|days?|weeks?|months?)(?:\s+(?:after|from|of)\b.*)?[. ]*$/i.test(place)
      || /^(?:tbd|unknown|n\/?a|to be confirmed|to be determined|pending)[. ]*$/i.test(place)) return '';
  return place;
}

const LABEL = /^(Payment terms|Shipping details|Delivery location|Freight|Freight charges|Shipping charges)\s*:/i;
const AT_ACTUALS = /^(?:(?:extra|additional)\s*[,;–—-]?\s*)?(?:(?:as per|at)\s+)?actuals?\.?$/i;
function values(message: string, labels: string[]) {
  return message.split(/\r?\n/).flatMap(line => {
    const at = line.indexOf(':');
    const key = line.slice(0, at).trim().toLowerCase();
    return at >= 0 && labels.includes(key) ? [line.slice(at+1).trim()] : [];
  });
}
function freightChoice(value: string): Freight | '' {
  if (AT_ACTUALS.test(value)) return 'At actuals';
  if (/^included(?: in (?:the )?(?:quote|price|total))?\.?$/i.test(value)) return 'Included';
  if (/^(?:customer|buyer|self|factory) pick[-_ ]?up\.?$/i.test(value)) return 'Customer pickup';
  return '';
}
export function readStarkCommercialTerms(customerMessage: unknown) {
  const message = clean(customerMessage);
  const freightLines = values(message, ['freight','freight charges','shipping charges']);
  const candidates = freightLines.length ? freightLines.map(freightChoice)
    : message.split(/\r?\n/).some(line => /^freight(?: charges)?\s+(?:as per|at) actuals?\.?$/i.test(line.trim())) ? ['At actuals' as const] : [];
  const dispatch = values(message, ['dispatch', 'dispatch mode'])[0] || '';
  const freight = candidates.length ? candidates[0] && candidates.every(choice => choice === candidates[0]) ? candidates[0] : ''
    : freightChoice(dispatch);
  const explicit = values(message,['shipping details','delivery location']);
  const shipping = (explicit.length ? explicit : values(message, ['delivery'])).map(destination).find(Boolean) || '';
  return {
    payment: values(message, ['payment terms']).find(specific) || '',
    shipping,
    freight: freight as Freight | '',
  };
}
export function starkReviewChecks(input: {
  company?: unknown; contact?: unknown; email?: unknown; phone?: unknown; customerMessage?: unknown; validUntil?: unknown;
}, now = new Date()) {
  const terms = readStarkCommercialTerms(input.customerMessage);
  const name = clean(input.contact) || clean(input.company);
  const email = clean(input.email);
  const phone = clean(input.phone);
  const hasChannel = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) || /^\+?[0-9 ().-]+$/.test(phone) && phone.replace(/\D/g,'').length >= 7;
  const validity = clean(input.validUntil);
  const missing = [
    !specific(name) || !hasChannel ? 'buyer contact' : '',
    !validStarkDate(validity, now) ? 'valid-until date' : '',
    !terms.payment ? 'payment terms' : '',
    !terms.freight ? 'freight choice' : '',
  ].filter(Boolean);
  return { ...terms, validity, missing, buyer: [name,[email,phone].filter(Boolean).join(' / ')].filter(Boolean).join(' · ') };
}
export function assembleStarkCommercialTerms(previous: unknown, input: { payment: string; shipping: string; freight: string }) {
  const payment = clean(input.payment);
  const shipping = clean(input.shipping);
  const freight = STARK_FREIGHT_OPTIONS.find(option => option === input.freight);
  if (!specific(payment) || payment.length > 280 || /[\r\n]/.test(payment)) throw new Error('Enter the payment terms on a single line.');
  if (!freight) throw new Error('Choose how freight will be charged.');
  if ((shipping && !destination(shipping)) || shipping.length > 480 || /[\r\n]/.test(shipping))
    throw new Error('Enter the buyer’s shipping address or leave it blank to use the billing address.');
  // Preserve existing lead time, export data, other commercial lines and free-text notes.
  // The explicit freight selection replaces unlabelled legacy freight-at-actuals notes.
  const notes = clean(previous).split(/\r?\n/).filter(line => {
    const value = line.trim();
    return value && !LABEL.test(value) && !/^freight(?: charges)?\s+(?:as per|at) actuals?\.?$/i.test(value);
  });
  return [...notes, 'Payment terms: '+payment, 'Shipping details: '+(shipping || STARK_SHIPPING_SAME_AS_BILLING), 'Freight: '+freight].join('\n');
}
